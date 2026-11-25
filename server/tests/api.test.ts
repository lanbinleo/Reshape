// 接口集成测试：用 app.request() 跑完整请求链，不占端口
import { beforeAll, describe, expect, it } from 'vitest';

process.env.RESHAPE_PASSWORD_HASH = await (await import('../src/auth.ts')).hashPassword('test-pass');

const { openDb } = await import('../src/db.ts');
const { createApp } = await import('../src/app.ts');

const db = openDb(':memory:');
const app = createApp(db);
let cookie = '';

const call = (path: string, init: RequestInit = {}) =>
	app.request(path, { ...init, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } });

const json = async (r: Response) => (await r.json()) as any;

beforeAll(async () => {
	const bad = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'wrong' }) });
	expect(bad.status).toBe(401);
	const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'test-pass' }) });
	expect(res.status).toBe(204);
	cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});

describe('鉴权', () => {
	it('未登录访问 /api/body → 401', async () => {
		const r = await app.request('/api/body');
		expect(r.status).toBe(401);
		expect((await json(r)).error.code).toBe('UNAUTHORIZED');
	});

	it('/api/auth/me 已登录 → 204', async () => {
		expect((await call('/api/auth/me')).status).toBe(204);
	});

	it('跨站 Origin 的写请求被拒', async () => {
		const r = await call('/api/workouts', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ day: 'A' }) });
		expect(r.status).toBe(403);
	});

	it('同源 Origin 放行', async () => {
		const r = await call('/api/auth/me', { headers: { origin: 'http://localhost' } });
		expect(r.status).toBe(204);
	});
});

describe('身体数据', () => {
	it('PUT 新增 → GET 能读到', async () => {
		const put = await call('/api/body/2026-10-05', {
			method: 'PUT',
			body: JSON.stringify({ weight_kg: 82, body_fat_pct: 26, skeletal_muscle_kg: 31 })
		});
		expect(put.status).toBe(200);
		expect((await json(put)).date).toBe('2026-10-05');
		const list = await json(await call('/api/body'));
		expect(list).toHaveLength(1);
		expect(list[0].weight_kg).toBe(82);
	});

	it('同日重复 PUT 覆盖而不是报错', async () => {
		await call('/api/body/2026-10-05', { method: 'PUT', body: JSON.stringify({ weight_kg: 81.5, body_fat_pct: 25.8, skeletal_muscle_kg: 31.1 }) });
		const list = await json(await call('/api/body'));
		expect(list).toHaveLength(1);
		expect(list[0].weight_kg).toBe(81.5);
	});

	it('非法数据 → 400', async () => {
		const r = await call('/api/body/2026-10-06', { method: 'PUT', body: JSON.stringify({ weight_kg: 999 }) });
		expect(r.status).toBe(400);
		expect((await json(r)).error.code).toBe('VALIDATION');
	});

	it('CSV 导入：预览不落库，正式导入才写入', async () => {
		const csv = 'date,weight_kg,body_fat_pct,skeletal_muscle_kg,note\n2026-10-12,80.9,25.2,31.1,\n2026-10-19,80.1,24.8,,膝盖不适\n2026-13-01,80,24,,\n';
		const preview = await json(await call('/api/body/import?dry_run=1', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv }));
		expect(preview).toMatchObject({ total: 3, valid: 2 });
		expect(preview.errors).toHaveLength(1);
		expect(await json(await call('/api/body'))).toHaveLength(1);

		const real = await json(await call('/api/body/import', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv }));
		expect(real.valid).toBe(2);
		expect(await json(await call('/api/body'))).toHaveLength(3);
	});

	it('看板按周聚合', async () => {
		const d = await json(await call('/api/dashboard'));
		expect(d.weeks.length).toBeGreaterThanOrEqual(2);
		expect(d.current.weight_kg).toBeGreaterThan(0);
	});
});

describe('训练流程', () => {
	let workoutId = '';
	let latBefore = 0;

	beforeAll(async () => {
		const exs = await json(await call('/api/exercises'));
		latBefore = exs.find((e: any) => e.id === 'lat-pulldown').progression.load_kg;
	});

	it('动作库与课程种子齐全', async () => {
		const exs = await json(await call('/api/exercises'));
		expect(exs.length).toBeGreaterThan(20);
		expect(exs[0]).toHaveProperty('progression.target_high');
		const tpls = await json(await call('/api/templates'));
		expect(tpls.map((t: any) => t.id)).toEqual(['A', 'B']);
		expect(tpls[0].exercise_ids).toContain('lat-pulldown');
	});

	it('今日建议给出 A 课与动作序号', async () => {
		const t = await json(await call('/api/today'));
		expect(t.day).toBe('A');
		expect(t.day_name).toContain('A 课');
		expect(t.items).toHaveLength(5);
		expect(t.items[0].position).toBe(1);
		expect(t.in_progress_workout_id).toBeNull();
	});

	it('开始训练 → 重复开始 409', async () => {
		const r = await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) });
		expect(r.status).toBe(201);
		const w = await json(r);
		workoutId = w.id;
		expect(w.status).toBe('in_progress');
		expect(w.exercises[0].suggestion.target_high).toBe(12);
		const again = await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) });
		expect(again.status).toBe(409);
		const t = await json(await call('/api/today'));
		expect(t.in_progress_workout_id).toBe(workoutId);
	});

	it('记录三组（幂等 upsert）', async () => {
		for (let i = 1; i <= 3; i++) {
			const r = await call(`/api/workouts/${workoutId}/sets`, {
				method: 'PUT',
				body: JSON.stringify({ position: 1, set_index: i, load_kg: 35, reps: 12, rpe: 8 })
			});
			expect(r.status).toBe(200);
		}
		// 重发同一组不会重复计数
		await call(`/api/workouts/${workoutId}/sets`, { method: 'PUT', body: JSON.stringify({ position: 1, set_index: 3, load_kg: 35, reps: 11, rpe: 9 }) });
		const w = await json(await call(`/api/workouts/${workoutId}`));
		expect(w.sets).toHaveLength(3);
		expect(w.sets.find((s: any) => s.set_index === 3).reps).toBe(11);
		// 复原成 12 次，供后面的结算用例使用
		await call(`/api/workouts/${workoutId}/sets`, { method: 'PUT', body: JSON.stringify({ position: 1, set_index: 3, load_kg: 35, reps: 12, rpe: 9 }) });
	});

	it('RPE 越界 → 400', async () => {
		const r = await call(`/api/workouts/${workoutId}/sets`, {
			method: 'PUT',
			body: JSON.stringify({ position: 1, set_index: 4, load_kg: 35, reps: 12, rpe: 11 })
		});
		expect(r.status).toBe(400);
	});

	it('结束训练 → 推进并返回 changes', async () => {
		const r = await call(`/api/workouts/${workoutId}/finish`, { method: 'POST' });
		expect(r.status).toBe(200);
		const { workout, changes } = await json(r);
		expect(workout.status).toBe('finished');
		const lat = changes.find((c: any) => c.exercise_id === 'lat-pulldown');
		expect(lat.change).toBe('up');
		const exs = await json(await call('/api/exercises'));
		const latNow = exs.find((e: any) => e.id === 'lat-pulldown').progression;
		expect(latNow.load_kg).toBeGreaterThan(latBefore);
		expect(latNow.in_transition).toBe(true);
	});

	it('重复 finish 幂等：结果相同且不重复推进', async () => {
		const first = await json(await call(`/api/workouts/${workoutId}/finish`, { method: 'POST' }));
		const before = await json(await call('/api/exercises'));
		const second = await json(await call(`/api/workouts/${workoutId}/finish`, { method: 'POST' }));
		const after = await json(await call('/api/exercises'));
		expect(second.changes).toEqual(first.changes);
		expect(JSON.stringify(after)).toBe(JSON.stringify(before));
	});

	it('结束后的训练不可再改动', async () => {
		const r = await call(`/api/workouts/${workoutId}/sets`, {
			method: 'PUT',
			body: JSON.stringify({ position: 1, set_index: 5, load_kg: 35, reps: 12, rpe: 8 })
		});
		expect(r.status).toBe(409);
	});

	it('轮换到下一门课（A → B）', async () => {
		const t = await json(await call('/api/today'));
		expect(t.day).toBe('B');
	});

	it('可指定当天练哪门课', async () => {
		const t = await json(await call('/api/today?day=A'));
		expect(t.day).toBe('A');
		const bad = await call('/api/today?day=NOPE');
		expect(bad.status).toBe(404);
	});

	it('跳过与不适写入训练记录', async () => {
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'B' }) }));
		const r = await call(`/api/workouts/${w.id}/exercises/2`, { method: 'PATCH', body: JSON.stringify({ discomfort: true, skipped: true, note: '右腰紧' }) });
		const got = await json(r);
		expect(got.exercises[1]).toMatchObject({ discomfort: true, skipped: true, note: '右腰紧' });
		await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' });
	});
});

describe('动作与课程管理', () => {
	it('自定义动作 → 可改可删', async () => {
		const created = await call('/api/exercises', {
			method: 'POST',
			body: JSON.stringify({
				id: 'cable-fly', name: '绳索夹胸', kind: 'isolation', muscle: 'chest', load_type: 'machine',
				load_steps: [21, 14], sets: 2, rep_low: 12, rep_high: 15, rest_sec: 60
			})
		});
		expect(created.status).toBe(201);
		const ex = await json(created);
		expect(ex.load_steps).toEqual([14, 21]); // 自动排序
		const patched = await json(await call('/api/exercises/cable-fly', { method: 'PATCH', body: JSON.stringify({ sets: 3, progression: { load_kg: 14 } }) }));
		expect(patched.sets).toBe(3);
		expect(patched.progression.load_kg).toBe(14);
		expect((await call('/api/exercises/cable-fly', { method: 'DELETE' })).status).toBe(204);
	});

	it('课程里的动作不能删（IN_USE）', async () => {
		const r = await call('/api/exercises/lat-pulldown', { method: 'DELETE' });
		expect(r.status).toBe(409);
		expect((await json(r)).error.code).toBe('IN_USE');
	});

	it('替换课程列表后顺序生效', async () => {
		const tpls = [
			{ id: 'upper', name: '上肢日', exercise_ids: ['chest-press', 'seated-row'] },
			{ id: 'lower', name: '下肢日', exercise_ids: ['box-squat', 'glute-bridge'] }
		];
		const r = await call('/api/templates', { method: 'PUT', body: JSON.stringify(tpls) });
		expect(r.status).toBe(200);
		const got = await json(await call('/api/templates'));
		expect(got).toEqual(tpls);
		const t = await json(await call('/api/today?day=lower'));
		expect(t.day_name).toBe('下肢日');
		expect(t.items.map((i: any) => i.exercise.id)).toEqual(['box-squat', 'glute-bridge']);
	});

	it('引用未知动作 → 400', async () => {
		const r = await call('/api/templates', { method: 'PUT', body: JSON.stringify([{ id: 'x', name: 'x', exercise_ids: ['nope'] }]) });
		expect(r.status).toBe(400);
	});
});

describe('退出登录', () => {
	it('logout 后会话失效', async () => {
		const out = await call('/api/auth/logout', { method: 'POST' });
		expect(out.status).toBe(204);
		// 用旧 cookie 再访问
		const r = await app.request('/api/body', { headers: { cookie } });
		expect(r.status).toBe(401);
	});
});
