// 训练：今日建议、开始/记录/结束（docs/03-backend-spec.md §4.3、§6）
import { Hono } from 'hono';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { tx } from '../db.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { progress } from '../lib/progression.ts';
import { getExercise, getWorkout, listTemplates, nextTemplateId } from '../repo.ts';
import { dayKind, nextTrainingDate, overrideTemplate, shiftDate, type Override } from '../lib/schedule.ts';
import type { ProgressionChange, SetLog, TodayPlan, Workout } from '../types.ts';

const setSchema = z.object({
	position: z.number().int().min(1).max(30),
	set_index: z.number().int().min(1).max(30),
	load_kg: z.number().min(0).max(500).nullable(),
	reps: z.number().int().min(0).max(600),
	rpe: z.number().int().min(6).max(10).nullable()
});

const patchWeSchema = z
	.object({
		discomfort: z.boolean().optional(),
		skipped: z.boolean().optional(),
		note: z.string().max(300).nullable().optional(),
		exercise_id: z.string().min(1).optional()
	})
	.strict();

type Row = Record<string, any>;

export function workoutRoutes(db: DatabaseSync) {
	const r = new Hono();

	const inProgressId = () =>
		(db.prepare(`SELECT id FROM workout WHERE status='in_progress' ORDER BY started_at DESC LIMIT 1`).get() as { id: string } | undefined)?.id ?? null;

	const requireOpen = (id: string): Workout => {
		const w = getWorkout(db, id);
		if (!w) throw notFound('训练');
		if (w.status !== 'in_progress') throw conflict('NOT_EDITABLE', '训练已结束，不能再修改');
		return w;
	};

	/** 周模式与单日覆盖 */
	const schedule = () => {
		const row = db.prepare('SELECT weekdays FROM schedule WHERE id = 1').get() as { weekdays: string } | undefined;
		let wd: number[] = [1, 3, 5];
		try {
			const v = row ? (JSON.parse(row.weekdays) as number[]) : [];
			if (v.length) wd = v;
		} catch {}
		const rows = db.prepare('SELECT * FROM schedule_override').all() as Row[];
		const ov = new Map<string, Override>(rows.map((x) => [x.date as string, { date: x.date, kind: x.kind, template_id: x.template_id ?? null }]));
		return { wd, ov };
	};

	r.get('/today', (c) => {
		const want = c.req.query('day');
		const open = inProgressId();
		const openWorkout = open ? getWorkout(db, open) : null;
		const templates = listTemplates(db);
		const { wd, ov } = schedule();
		const t = today();
		if (want && !templates.some((x) => x.id === want)) throw notFound('课程');
		let day = openWorkout?.day ?? want ?? overrideTemplate(t, ov) ?? nextTemplateId(db);
		if (openWorkout) day = openWorkout.day;
		const tpl = templates.find((x) => x.id === day);
		const items = (tpl?.exercise_ids ?? []).map((id, i) => ({ position: i + 1, exercise: getExercise(db, id)! })).filter((x) => x.exercise);
		const kind = dayKind(t, wd, ov);
		const rest = kind === 'rest' && !open;
		const body: TodayPlan = {
			date: t,
			day: rest ? '' : (day ?? ''),
			day_name: rest ? '休息日' : (tpl?.name ?? '无课程'),
			in_progress_workout_id: open,
			items: rest ? [] : items,
			is_rest_day: rest,
			day_kind: kind,
			next_training_date: rest ? nextTrainingDate(t, wd, ov) : nextTrainingDate(shiftDate(t, 1), wd, ov)
		};
		return c.json(body);
	});

	r.post('/workouts', async (c) => {
		const parsed = z.object({ day: z.string().min(1) }).safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('缺少 day');
		const day = parsed.data.day;
		if (inProgressId()) throw conflict('CONFLICT', '已有进行中的训练');
		const tpl = listTemplates(db).find((t) => t.id === day);
		if (!tpl) throw notFound('课程');
		if (!tpl.exercise_ids.length) throw badRequest('这门课还没有动作');
		// 休息日直接开练 = 临时加练：记一条覆盖（日历可见），并把原有覆盖备份起来
		const { wd, ov } = schedule();
		if (dayKind(today(), wd, ov) === 'rest') {
			const prev = ov.get(today()) ?? null;
			db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`ov_backup:${today()}`, JSON.stringify(prev));
			db.prepare('INSERT OR REPLACE INTO schedule_override (date,kind,template_id,note) VALUES (?,?,?,?)').run(today(), 'train', tpl.id, '临时加练');
		}

		const id = randomUUID();
		tx(db, () => {
			db.prepare(`INSERT INTO workout (id,date,day,status,started_at) VALUES (?,?,?,'in_progress',?)`).run(id, today(), day, nowISO());
			const ins = db.prepare(
				`INSERT INTO workout_exercise (workout_id,position,exercise_id,discomfort,skipped,suggestion_json) VALUES (?,?,?,0,0,?)`
			);
			tpl.exercise_ids.forEach((exId, i) => {
				const ex = getExercise(db, exId)!;
				const { miss_streak, ...sug } = ex.progression;
				ins.run(id, i + 1, exId, JSON.stringify(sug));
			});
		});
		return c.json(getWorkout(db, id), 201);
	});

	r.get('/workouts', (c) => {
		const raw = c.req.query('limit');
		let limit = 50;
		if (raw !== undefined) {
			if (!/^\d+$/.test(raw)) throw badRequest('limit 需为非负整数');
			const n = Number(raw);
			limit = n === 0 ? 1_000_000 : Math.min(n, 200); // 0 = 全部（备份用）
		}
		const ids = (db.prepare('SELECT id FROM workout ORDER BY started_at DESC, rowid DESC LIMIT ?').all(limit) as Row[]).map((x) => x.id as string);
		return c.json(ids.map((id) => getWorkout(db, id)));
	});

	r.get('/workouts/:id', (c) => {
		const w = getWorkout(db, c.req.param('id'));
		if (!w) throw notFound('训练');
		return c.json(w);
	});

	r.put('/workouts/:id/sets', async (c) => {
		const w = requireOpen(c.req.param('id'));
		const parsed = setSchema.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('组数据不合法', parsed.error.issues);
		const s = parsed.data;
		if (!w.exercises.some((e) => e.position === s.position)) throw badRequest('动作位置不存在');
		db.prepare(
			`INSERT INTO set_log (id,workout_id,position,set_index,load_kg,reps,rpe,logged_at) VALUES (?,?,?,?,?,?,?,?)
			 ON CONFLICT(workout_id,position,set_index) DO UPDATE SET load_kg=excluded.load_kg, reps=excluded.reps,
			   rpe=excluded.rpe, logged_at=excluded.logged_at`
		).run(randomUUID(), w.id, s.position, s.set_index, s.load_kg, s.reps, s.rpe, nowISO());
		return c.json(getWorkout(db, w.id));
	});

	r.delete('/workouts/:id/sets/:position/:setIndex', (c) => {
		const w = requireOpen(c.req.param('id'));
		const pos = Number(c.req.param('position'));
		const idx = Number(c.req.param('setIndex'));
		if (!Number.isInteger(pos) || !Number.isInteger(idx)) throw badRequest('position / set_index 必须是整数');
		db.prepare('DELETE FROM set_log WHERE workout_id=? AND position=? AND set_index=?').run(w.id, pos, idx);
		return c.json(getWorkout(db, w.id));
	});

	r.patch('/workouts/:id/exercises/:position', async (c) => {
		const w = requireOpen(c.req.param('id'));
		const position = Number(c.req.param('position'));
		const we = w.exercises.find((x) => x.position === position);
		if (!we) throw notFound('动作位置');
		const parsed = patchWeSchema.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('参数不合法', parsed.error.issues);
		const p = parsed.data;

		tx(db, () => {
			const fields: string[] = [];
			const values: unknown[] = [];
			if (p.discomfort !== undefined) { fields.push('discomfort=?'); values.push(p.discomfort ? 1 : 0); }
			if (p.skipped !== undefined) { fields.push('skipped=?'); values.push(p.skipped ? 1 : 0); }
			if (p.note !== undefined) { fields.push('note=?'); values.push(p.note); }
			if (p.exercise_id !== undefined && p.exercise_id !== we.exercise_id) {
				const alt = getExercise(db, p.exercise_id);
				if (!alt) throw badRequest('替代动作不存在');
				if (w.exercises.some((x) => x.position !== position && x.exercise_id === alt.id)) throw badRequest('这门训练里已经有这个动作了');
				const { miss_streak, ...sug } = alt.progression;
				fields.push('exercise_id=?', 'suggestion_json=?');
				values.push(alt.id, JSON.stringify(sug));
				db.prepare('DELETE FROM set_log WHERE workout_id=? AND position=?').run(w.id, position);
			}
			if (fields.length) {
				db.prepare(`UPDATE workout_exercise SET ${fields.join(', ')} WHERE workout_id=? AND position=?`).run(...(values as never[]), w.id, position);
			}
		});
		return c.json(getWorkout(db, w.id));
	});

	r.post('/workouts/:id/finish', (c) => {
		const existing = getWorkout(db, c.req.param('id'));
		if (!existing) throw notFound('训练');
		if (existing.status === 'abandoned') throw conflict('NOT_EDITABLE', '这次训练已放弃，不能结算');
		if (existing.status === 'finished') {
			const row = db.prepare('SELECT result_json FROM workout WHERE id = ?').get(existing.id) as { result_json: string | null };
			return c.json({ workout: existing, changes: row.result_json ? JSON.parse(row.result_json) : [] });
		}
		const changes: ProgressionChange[] = [];
		tx(db, () => {
			// 抢占：只有把 in_progress 改掉的那一方才结算，保证多进程/多副本下幂等
			const claim = db
				.prepare(`UPDATE workout SET status='finished', finished_at=? WHERE id=? AND status='in_progress'`)
				.run(nowISO(), existing.id);
			if (Number(claim.changes) === 0) return;
			for (const we of existing.exercises) {
				if (we.skipped) continue;
				const ex = getExercise(db, we.exercise_id);
				if (!ex) continue;
				const sets = existing.sets.filter((s) => s.position === we.position) as SetLog[];
				const res = progress(ex, ex.progression, sets, we.discomfort);
				db.prepare(
					`UPDATE progression_state SET load_kg=?,target_low=?,target_high=?,in_transition=?,miss_streak=?,updated_at=? WHERE exercise_id=?`
				).run(
					res.next.load_kg,
					res.next.target_low,
					res.next.target_high,
					res.next.in_transition ? 1 : 0,
					res.next.miss_streak,
					nowISO(),
					ex.id
				);
				changes.push(res.change);
			}
			db.prepare(`UPDATE workout SET result_json=? WHERE id=?`).run(JSON.stringify(changes), existing.id);
		});
		const final = db.prepare('SELECT result_json FROM workout WHERE id = ?').get(existing.id) as { result_json: string | null };
		return c.json({ workout: getWorkout(db, existing.id), changes: final.result_json ? JSON.parse(final.result_json) : changes });
	});

	r.post('/workouts/:id/abandon', (c) => {
		const w = getWorkout(db, c.req.param('id'));
		if (!w) throw notFound('训练');
		if (w.status === 'in_progress') {
			tx(db, () => {
				db.prepare(`UPDATE workout SET status='abandoned' WHERE id=?`).run(w.id);
				// 如果是「休息日临时加练」自动写的覆盖，放弃时还原成原来的状态
				const key = `ov_backup:${w.date}`;
				const bak = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
				if (bak) {
					db.prepare('DELETE FROM meta WHERE key = ?').run(key);
					const cur = db.prepare('SELECT note FROM schedule_override WHERE date = ?').get(w.date) as { note: string } | undefined;
					if (cur?.note === '临时加练') {
						const prev = JSON.parse(bak.value) as Override | null;
						db.prepare('DELETE FROM schedule_override WHERE date = ?').run(w.date);
						if (prev) {
							db.prepare('INSERT INTO schedule_override (date,kind,template_id,note) VALUES (?,?,?,?)').run(prev.date, prev.kind, prev.template_id, prev.note ?? null);
						}
					}
				}
			});
		}
		return c.body(null, 204);
	});

	return r;
}
