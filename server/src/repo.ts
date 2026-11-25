// 共用查询与行映射：把 SQL 行为转成 API 契约里的对象
import type { DatabaseSync } from 'node:sqlite';
import type { Exercise, SetLog, Template, Workout, WorkoutExercise } from './types.ts';

type Row = Record<string, any>;

export const EX_SELECT = `SELECT e.*, p.load_kg, p.target_low, p.target_high, p.in_transition, p.miss_streak
	FROM exercise e JOIN progression_state p ON p.exercise_id = e.id`;

export function toExercise(r: Row): Exercise {
	return {
		id: r.id,
		name: r.name,
		kind: r.kind,
		muscle: r.muscle,
		load_type: r.load_type,
		load_steps: r.load_steps ? JSON.parse(r.load_steps) : null,
		sets: r.sets,
		rep_low: r.rep_low,
		rep_high: r.rep_high,
		rest_sec: r.rest_sec,
		substitute_id: r.substitute_id ?? null,
		paused: !!r.paused,
		cue: r.cue ?? null,
		progression: {
			load_kg: r.load_kg ?? null,
			target_low: r.target_low,
			target_high: r.target_high,
			in_transition: !!r.in_transition,
			miss_streak: r.miss_streak ?? 0
		}
	};
}

export function listExercises(db: DatabaseSync): Exercise[] {
	return (db.prepare(`${EX_SELECT} ORDER BY e.rowid`).all() as Row[]).map(toExercise);
}

export function getExercise(db: DatabaseSync, id: string): Exercise | null {
	const r = db.prepare(`${EX_SELECT} WHERE e.id = ?`).get(id) as Row | undefined;
	return r ? toExercise(r) : null;
}

export function listTemplates(db: DatabaseSync): Template[] {
	const rows = db
		.prepare(
			`SELECT t.id, t.name, s.exercise_id FROM template t
			 LEFT JOIN template_slot s ON s.template_id = t.id
			 ORDER BY t.sort, t.rowid, s.position`
		)
		.all() as Row[];
	const out: Template[] = [];
	for (const r of rows) {
		let t = out.find((x) => x.id === r.id);
		if (!t) out.push((t = { id: r.id, name: r.name, exercise_ids: [] }));
		if (r.exercise_id) t.exercise_ids.push(r.exercise_id);
	}
	return out;
}

/** 轮换：最近一次 finished 的下一门；无历史或已删则第一门 */
export function nextTemplateId(db: DatabaseSync): string | null {
	const templates = listTemplates(db);
	if (!templates.length) return null;
	const last = db
		.prepare(`SELECT day FROM workout WHERE status = 'finished' ORDER BY finished_at DESC, rowid DESC LIMIT 1`)
		.get() as { day: string } | undefined;
	const i = templates.findIndex((t) => t.id === last?.day);
	return templates[(i + 1) % templates.length]!.id;
}

export function getWorkout(db: DatabaseSync, id: string): Workout | null {
	const w = db.prepare('SELECT * FROM workout WHERE id = ?').get(id) as Row | undefined;
	if (!w) return null;
	const exercises = (db.prepare('SELECT * FROM workout_exercise WHERE workout_id = ? ORDER BY position').all(id) as Row[]).map(
		(r): WorkoutExercise => ({
			position: r.position,
			exercise_id: r.exercise_id,
			discomfort: !!r.discomfort,
			skipped: !!r.skipped,
			note: r.note ?? null,
			suggestion: JSON.parse(r.suggestion_json)
		})
	);
	const sets = (db.prepare('SELECT * FROM set_log WHERE workout_id = ? ORDER BY position, set_index').all(id) as Row[]).map(
		(r): SetLog => ({
			position: r.position,
			set_index: r.set_index,
			load_kg: r.load_kg ?? null,
			reps: r.reps,
			rpe: r.rpe ?? null,
			logged_at: r.logged_at
		})
	);
	return {
		id: w.id,
		date: w.date,
		day: w.day,
		status: w.status,
		started_at: w.started_at,
		finished_at: w.finished_at ?? null,
		exercises,
		sets
	};
}
