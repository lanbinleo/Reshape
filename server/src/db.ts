// 数据库：建表、迁移、种子数据（schema 见 docs/03-backend-spec.md §3）
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SEED_EXERCISES, SEED_TEMPLATES } from './seed.ts';
import { nowISO } from './lib/time.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS body_entry (
  date TEXT PRIMARY KEY,
  weight_kg REAL NOT NULL CHECK (weight_kg BETWEEN 20 AND 300),
  body_fat_pct REAL CHECK (body_fat_pct BETWEEN 2 AND 70),
  skeletal_muscle_kg REAL CHECK (skeletal_muscle_kg BETWEEN 5 AND 100),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exercise (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('compound','isolation','lower_light','core_timed','cardio')),
  muscle TEXT NOT NULL CHECK (muscle IN ('back','chest','shoulder','legs','glutes','arms','core','cardio')),
  load_type TEXT NOT NULL CHECK (load_type IN ('machine','dumbbell','bodyweight','timed','minutes')),
  load_steps TEXT,
  sets INTEGER NOT NULL,
  rep_low INTEGER NOT NULL,
  rep_high INTEGER NOT NULL,
  rest_sec INTEGER NOT NULL,
  substitute_id TEXT REFERENCES exercise(id),
  paused INTEGER NOT NULL DEFAULT 0,
  cue TEXT
);

CREATE TABLE IF NOT EXISTS template (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS template_slot (
  template_id TEXT NOT NULL REFERENCES template(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  PRIMARY KEY (template_id, position)
);

CREATE TABLE IF NOT EXISTS progression_state (
  exercise_id TEXT PRIMARY KEY REFERENCES exercise(id),
  load_kg REAL,
  target_low INTEGER NOT NULL,
  target_high INTEGER NOT NULL,
  in_transition INTEGER NOT NULL DEFAULT 0,
  miss_streak INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workout (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  day TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress','finished','abandoned')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  note TEXT,
  result_json TEXT
);

CREATE TABLE IF NOT EXISTS workout_exercise (
  workout_id TEXT NOT NULL REFERENCES workout(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  discomfort INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  suggestion_json TEXT NOT NULL,
  PRIMARY KEY (workout_id, position)
);

CREATE TABLE IF NOT EXISTS set_log (
  id TEXT PRIMARY KEY,
  workout_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  set_index INTEGER NOT NULL,
  load_kg REAL,
  reps INTEGER NOT NULL,
  rpe INTEGER CHECK (rpe BETWEEN 6 AND 10),
  logged_at TEXT NOT NULL,
  FOREIGN KEY (workout_id, position) REFERENCES workout_exercise(workout_id, position) ON DELETE CASCADE,
  UNIQUE (workout_id, position, set_index)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  weekdays TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_override (
  date TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('rest','train')),
  template_id TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  weight_reminder_at TEXT NOT NULL DEFAULT '07:10',
  workout_reminder_at TEXT NOT NULL DEFAULT '19:00',
  notify_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscription (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_log (
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('weight','workout')),
  sent_at TEXT NOT NULL,
  PRIMARY KEY (date, kind)
);

CREATE TABLE IF NOT EXISTS session (
  id_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_body_date ON body_entry(date);
CREATE INDEX IF NOT EXISTS idx_workout_started ON workout(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_workout_status ON workout(status);
CREATE INDEX IF NOT EXISTS idx_set_workout ON set_log(workout_id);
`;

/** 简单迁移：靠 user_version 递进，每个版本一段 SQL */
const MIGRATIONS: { version: number; sql: string }[] = [];

export function openDb(path: string): DatabaseSync {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec('PRAGMA journal_mode = WAL');
	db.exec('PRAGMA foreign_keys = ON');
	db.exec('PRAGMA busy_timeout = 5000');
	db.exec(SCHEMA);
	// 基线：当前 SCHEMA 即 v1。以后加字段走 MIGRATIONS，不要只改 SCHEMA（IF NOT EXISTS 不会升级旧库）
	if (Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version ?? 0) === 0) {
		// 全新空库直接按当前 SCHEMA（v2）建好；有数据的老库从 v1 起迁移
		const { n } = db.prepare('SELECT COUNT(*) AS n FROM exercise').get() as { n: number };
		db.exec(`PRAGMA user_version = ${n === 0 ? 2 : 1}`);
	}
	migrate(db);
	seed(db);
	ensureDefaults(db);
	return db;
}

/** 单行配置表必须有默认值：老库（种子已跑过）不会再进 seed()，所以单独保证 */
function ensureDefaults(db: DatabaseSync) {
	db.prepare('INSERT OR IGNORE INTO schedule (id, weekdays, updated_at) VALUES (1, ?, ?)').run('[1,3,5]', nowISO());
	db.prepare(
		`INSERT OR IGNORE INTO settings (id, weight_reminder_at, workout_reminder_at, notify_enabled, updated_at)
		 VALUES (1, '07:10', '19:00', 0, ?)`
	).run(nowISO());
}

/** v2：exercise 的 CHECK 约束加入有氧（cardio / minutes），并给老库补上有氧种子动作 */
function migrateV2(db: DatabaseSync) {
	const cur = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version ?? 0);
	if (cur >= 2) return;
	const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='exercise'").get() as { sql: string };
	// SQLite 改不了 CHECK，只能重建表；重建期间必须关外键（事务内 PRAGMA 无效，所以放在事务外）
	db.exec('PRAGMA foreign_keys = OFF');
	try {
		tx(db, () => {
			if (!row.sql.includes("'cardio'")) {
				const sql = row.sql
					.replace(/CREATE TABLE "?exercise"?/, 'CREATE TABLE exercise_v2')
					.replace("'core_timed')", "'core_timed','cardio')")
					.replace("'core')", "'core','cardio')")
					.replace("'timed')", "'timed','minutes')");
				db.exec(sql);
				db.exec('INSERT INTO exercise_v2 SELECT * FROM exercise');
				db.exec('DROP TABLE exercise');
				db.exec('ALTER TABLE exercise_v2 RENAME TO exercise');
			}
			const insEx = db.prepare(
				`INSERT OR IGNORE INTO exercise (id,name,kind,muscle,load_type,load_steps,sets,rep_low,rep_high,rest_sec,substitute_id,paused,cue)
				 VALUES (?,?,?,?,?,NULL,?,?,?,?,NULL,0,?)`
			);
			const insProg = db.prepare(
				`INSERT OR IGNORE INTO progression_state (exercise_id,load_kg,target_low,target_high,in_transition,miss_streak,updated_at)
				 VALUES (?,NULL,?,?,0,0,?)`
			);
			for (const e of SEED_EXERCISES.filter((e) => e.kind === 'cardio')) {
				insEx.run(e.id, e.name, e.kind, e.muscle, e.load_type, e.sets, e.rep_low, e.rep_high, e.rest_sec, e.cue);
				insProg.run(e.id, e.rep_low, e.rep_high, nowISO());
			}
			const bad = db.prepare('PRAGMA foreign_key_check').all();
			if (bad.length) throw new Error('迁移 v2 外键校验失败');
			db.exec('PRAGMA user_version = 2');
		});
	} finally {
		db.exec('PRAGMA foreign_keys = ON');
	}
}

function migrate(db: DatabaseSync) {
	migrateV2(db);
	const cur = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version ?? 0);
	for (const m of MIGRATIONS.filter((m) => m.version > cur).sort((a, b) => a.version - b.version)) {
		tx(db, () => {
			db.exec(m.sql);
			db.exec(`PRAGMA user_version = ${m.version}`);
		});
	}
}

/** 单进程单连接，用自管事务即可 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
	db.exec('BEGIN IMMEDIATE');
	try {
		const r = fn();
		db.exec('COMMIT');
		return r;
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

function seed(db: DatabaseSync) {
	const { n } = db.prepare('SELECT COUNT(*) AS n FROM exercise').get() as { n: number };
	if (n > 0) return;
	tx(db, () => {
		const insEx = db.prepare(
			`INSERT INTO exercise (id,name,kind,muscle,load_type,load_steps,sets,rep_low,rep_high,rest_sec,substitute_id,paused,cue)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
		);
		const insProg = db.prepare(
			`INSERT INTO progression_state (exercise_id,load_kg,target_low,target_high,in_transition,miss_streak,updated_at)
			 VALUES (?,?,?,?,?,?,?)`
		);
		for (const e of SEED_EXERCISES) {
			insEx.run(
				e.id, e.name, e.kind, e.muscle, e.load_type,
				e.load_steps ? JSON.stringify(e.load_steps) : null,
				e.sets, e.rep_low, e.rep_high, e.rest_sec,
				null, e.paused ? 1 : 0, e.cue
			);
			insProg.run(e.id, e.progression.load_kg, e.progression.target_low, e.progression.target_high, 0, 0, nowISO());
		}
		// 替代动作可能指向后面才插入的动作，第二遍回填
		const setSub = db.prepare('UPDATE exercise SET substitute_id = ? WHERE id = ?');
		for (const e of SEED_EXERCISES) if (e.substitute_id) setSub.run(e.substitute_id, e.id);
		const insTpl = db.prepare('INSERT INTO template (id,name,sort) VALUES (?,?,?)');
		const insSlot = db.prepare('INSERT INTO template_slot (template_id,position,exercise_id) VALUES (?,?,?)');
		SEED_TEMPLATES.forEach((t, i) => {
			insTpl.run(t.id, t.name, i);
			t.exercise_ids.forEach((id, pos) => insSlot.run(t.id, pos + 1, id));
		});
	});
}
