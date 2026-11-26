// 动作库与课程模板（docs/03-backend-spec.md §4.3）
import { Hono } from 'hono';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { tx } from '../db.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { nowISO } from '../lib/time.ts';
import { getExercise, listExercises, listTemplates } from '../repo.ts';

const kind = z.enum(['compound', 'isolation', 'lower_light', 'core_timed', 'cardio']);
const muscle = z.enum(['back', 'chest', 'shoulder', 'legs', 'glutes', 'arms', 'core', 'cardio']);
const loadType = z.enum(['machine', 'dumbbell', 'bodyweight', 'timed', 'minutes']);

const base = {
	name: z.string().trim().min(1).max(40),
	kind,
	muscle,
	load_type: loadType,
	load_steps: z.array(z.number().positive()).max(40).nullable().optional(),
	sets: z.number().int().min(1).max(10),
	rep_low: z.number().int().min(1).max(600),
	rep_high: z.number().int().min(1).max(600),
	rest_sec: z.number().int().min(0).max(900),
	substitute_id: z.string().nullable().optional(),
	paused: z.boolean().optional(),
	cue: z.string().max(300).nullable().optional(),
	/** 只接受手动指定当前重量；区间与过渡状态由算法拥有 */
	progression: z.object({ load_kg: z.number().min(0).max(500).nullable() }).partial().optional()
};

const createSchema = z.object({ ...base, id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, 'id 只能是小写字母/数字/连字符') });
const patchSchema = z.object({ ...base, name: base.name.optional(), kind: kind.optional(), muscle: muscle.optional(), load_type: loadType.optional(), sets: base.sets.optional(), rep_low: base.rep_low.optional(), rep_high: base.rep_high.optional(), rest_sec: base.rest_sec.optional() }).partial();
const stepSort = (a: number[]) => [...a].sort((x, y) => x - y);

export function exerciseRoutes(db: DatabaseSync) {
	const r = new Hono();

	r.get('/exercises', (c) => c.json(listExercises(db)));

	r.post('/exercises', async (c) => {
		const parsed = createSchema.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('动作数据不合法', parsed.error.issues);
		const e = parsed.data;
		if (e.rep_high < e.rep_low) throw badRequest('次数上限不能小于下限');
		if (getExercise(db, e.id)) throw conflict('CONFLICT', '动作 id 已存在');
		if (e.substitute_id && !getExercise(db, e.substitute_id)) throw badRequest('替代动作不存在');
		const prog = e.progression;
		tx(db, () => {
			db.prepare(
				`INSERT INTO exercise (id,name,kind,muscle,load_type,load_steps,sets,rep_low,rep_high,rest_sec,substitute_id,paused,cue)
				 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
			).run(
				e.id, e.name, e.kind, e.muscle, e.load_type,
				e.load_steps ? JSON.stringify(stepSort(e.load_steps)) : null,
				e.sets, e.rep_low, e.rep_high, e.rest_sec, e.substitute_id ?? null, e.paused ? 1 : 0, e.cue ?? null
			);
			db.prepare(
				`INSERT INTO progression_state (exercise_id,load_kg,target_low,target_high,in_transition,miss_streak,updated_at)
				 VALUES (?,?,?,?,?,?,?)`
			).run(
				e.id,
				e.load_type === 'machine' || e.load_type === 'dumbbell' ? (prog?.load_kg ?? null) : null,
				e.rep_low,
				e.rep_high,
				0,
				0,
				nowISO()
			);
		});
		return c.json(getExercise(db, e.id), 201);
	});

	r.patch('/exercises/:id', async (c) => {
		const cur = getExercise(db, c.req.param('id'));
		if (!cur) throw notFound('动作');
		const parsed = patchSchema.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('动作数据不合法', parsed.error.issues);
		const p = parsed.data;
		if (p.substitute_id && !getExercise(db, p.substitute_id)) throw badRequest('替代动作不存在');
		if (p.substitute_id === cur.id) throw badRequest('替代动作不能是自己');
		const rep_low = p.rep_low ?? cur.rep_low;
		const rep_high = p.rep_high ?? cur.rep_high;
		if (rep_high < rep_low) throw badRequest('次数上限不能小于下限');
		const loadType = p.load_type ?? cur.load_type;
		const keepsLoad = loadType === 'machine' || loadType === 'dumbbell';

		tx(db, () => {
			db.prepare(
				`UPDATE exercise SET name=?, kind=?, muscle=?, load_type=?, load_steps=?, sets=?, rep_low=?, rep_high=?,
				 rest_sec=?, substitute_id=?, paused=?, cue=? WHERE id=?`
			).run(
				p.name ?? cur.name,
				p.kind ?? cur.kind,
				p.muscle ?? cur.muscle,
				p.load_type ?? cur.load_type,
				!keepsLoad
					? null
					: p.load_steps === undefined
						? cur.load_steps ? JSON.stringify(cur.load_steps) : null
						: p.load_steps ? JSON.stringify(stepSort(p.load_steps)) : null,
				p.sets ?? cur.sets,
				rep_low,
				rep_high,
				p.rest_sec ?? cur.rest_sec,
				p.substitute_id === undefined ? cur.substitute_id : p.substitute_id,
				(p.paused ?? cur.paused) ? 1 : 0,
				p.cue === undefined ? cur.cue : p.cue,
				cur.id
			);
			// 渐进状态：重量可手动改；区间边界只在非过渡期跟随动作区间
			const next = {
				load_kg: keepsLoad ? (p.progression?.load_kg !== undefined ? p.progression.load_kg : cur.progression.load_kg) : null,
				target_low: cur.progression.in_transition ? Math.max(1, rep_low - 2) : rep_low,
				target_high: rep_high,
				in_transition: cur.progression.in_transition,
				miss_streak: cur.progression.miss_streak
			};
			db.prepare(
				`UPDATE progression_state SET load_kg=?,target_low=?,target_high=?,in_transition=?,miss_streak=?,updated_at=? WHERE exercise_id=?`
			).run(next.load_kg, next.target_low, next.target_high, next.in_transition ? 1 : 0, next.miss_streak, nowISO(), cur.id);
		});
		return c.json(getExercise(db, cur.id));
	});

	r.delete('/exercises/:id', (c) => {
		const id = c.req.param('id');
		if (!getExercise(db, id)) throw notFound('动作');
		const inTpl = db.prepare('SELECT COUNT(*) AS n FROM template_slot WHERE exercise_id = ?').get(id) as { n: number };
		if (inTpl.n > 0) throw conflict('IN_USE', '动作还在课程里，先从课程中移除');
		const inHistory = db.prepare('SELECT COUNT(*) AS n FROM workout_exercise WHERE exercise_id = ?').get(id) as { n: number };
		if (inHistory.n > 0) throw conflict('IN_USE', '动作已有训练记录，不能删除（可改为「暂停」）');
		const asSub = db.prepare('SELECT COUNT(*) AS n FROM exercise WHERE substitute_id = ?').get(id) as { n: number };
		if (asSub.n > 0) throw conflict('IN_USE', '有动作把它当作替代动作，先解除引用');
		tx(db, () => {
			db.prepare('DELETE FROM progression_state WHERE exercise_id = ?').run(id);
			db.prepare('DELETE FROM exercise WHERE id = ?').run(id);
		});
		return c.body(null, 204);
	});

	// —— 课程模板
	r.get('/templates', (c) => c.json(listTemplates(db)));

	r.put('/templates', async (c) => {
		const body = await c.req.json().catch(() => null);
		const parsed = z
			.array(z.object({ id: z.string().min(1).max(40), name: z.string().trim().min(1).max(40), exercise_ids: z.array(z.string()).max(30) }))
			.max(20)
			.safeParse(body);
		if (!parsed.success) throw badRequest('课程数据不合法', parsed.error.issues);
		const list = parsed.data;
		if (new Set(list.map((t) => t.id)).size !== list.length) throw badRequest('课程 id 重复');
		for (const t of list) {
			for (const id of t.exercise_ids) if (!getExercise(db, id)) throw badRequest(`未知动作 ${id}`);
			if (new Set(t.exercise_ids).size !== t.exercise_ids.length) throw badRequest(`课程「${t.name}」里有重复动作`);
		}
		tx(db, () => {
			db.prepare('DELETE FROM template_slot').run();
			db.prepare('DELETE FROM template').run();
			const insT = db.prepare('INSERT INTO template (id,name,sort) VALUES (?,?,?)');
			const insS = db.prepare('INSERT INTO template_slot (template_id,position,exercise_id) VALUES (?,?,?)');
			list.forEach((t, i) => {
				insT.run(t.id, t.name, i);
				t.exercise_ids.forEach((id, pos) => insS.run(t.id, pos + 1, id));
			});
		});
		return c.json(listTemplates(db));
	});

	return r;
}

