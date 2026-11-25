// 回归测试：审核发现的边界问题（每条对应一个曾经的 bug）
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
	const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'test-pass' }) });
	cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});

describe('日期校验', () => {
	it('不存在的日历日期（2026-02-30）被拒绝', async () => {
		const r = await call('/api/body/2026-02-30', { method: 'PUT', body: JSON.stringify({ weight_kg: 80 }) });
		expect(r.status).toBe(400);
	});

	it('未来日期被拒绝', async () => {
		const r = await call('/api/body/2099-01-01', { method: 'PUT', body: JSON.stringify({ weight_kg: 80 }) });
		expect(r.status).toBe(400);
	});

	it('CSV 里的非法日期只报错该行', async () => {
		const csv = 'date,weight_kg\n2026-02-30,80\n2026-03-01,79.5\n';
		const p = await json(await call('/api/body/import?dry_run=1', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv }));
		expect(p.valid).toBe(1);
		expect(p.errors).toHaveLength(1);
	});
});

describe('CSV 导入约束', () => {
	it('非 CSV 的 Content-Type 返回 415', async () => {
		const r = await call('/api/body/import', { method: 'POST', body: JSON.stringify({ a: 1 }) });
		expect(r.status).toBe(415);
	});

	it('按字节判断 1MB 上限（中文 3 字节/字）', async () => {
		const big = 'note\n' + '测'.repeat(400_000); // ≈1.2MB
		const r = await call('/api/body/import', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'date,weight_kg\n2026-03-01,80\n' + big });
		expect([400, 413]).toContain(r.status);
	});

	it('行数上限对 dry_run 同样生效', async () => {
		const rows = Array.from({ length: 5010 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, '0')},80`).join('\n');
		const r = await call('/api/body/import?dry_run=1', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'date,weight_kg\n' + rows });
		expect(r.status).toBe(400);
	});
});

describe('课程与动作约束', () => {
	it('同一门课里重复动作 → 400', async () => {
		const r = await call('/api/templates', {
			method: 'PUT',
			body: JSON.stringify([{ id: 'dup', name: '重复', exercise_ids: ['lat-pulldown', 'lat-pulldown'] }])
		});
		expect(r.status).toBe(400);
	});

	it('被当作替代动作引用的动作不能删（409 而不是 500）', async () => {
		const r = await call('/api/exercises/assisted-pullup', { method: 'DELETE' });
		expect(r.status).toBe(409);
		expect((await json(r)).error.code).toBe('IN_USE');
	});

	it('切到自重后不再保留器械档位与重量', async () => {
		const patched = await json(
			await call('/api/exercises/lat-pulldown', { method: 'PATCH', body: JSON.stringify({ load_type: 'bodyweight' }) })
		);
		expect(patched.load_steps).toBeNull();
		expect(patched.progression.load_kg).toBeNull();
		await call('/api/exercises/lat-pulldown', { method: 'PATCH', body: JSON.stringify({ load_type: 'machine' }) });
	});
});

describe('训练接口边界', () => {
	it('limit 非整数/负数 → 400；limit=0 表示全部', async () => {
		expect((await call('/api/workouts?limit=-1')).status).toBe(400);
		expect((await call('/api/workouts?limit=1.5')).status).toBe(400);
		expect((await call('/api/workouts?limit=0')).status).toBe(200);
	});

	it('进行中的训练存在时，未知 day 仍返回 404', async () => {
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) }));
		expect((await call('/api/today?day=NOPE')).status).toBe(404);
		// 放弃后可以重新开始
		expect((await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' })).status).toBe(204);
	});

	it('已放弃的训练不能结算', async () => {
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) }));
		await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' });
		expect((await call(`/api/workouts/${w.id}/finish`, { method: 'POST' })).status).toBe(409);
	});

	it('重复 finish 只结算一次（结果与状态都不变）', async () => {
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) }));
		for (let i = 1; i <= 3; i++) {
			await call(`/api/workouts/${w.id}/sets`, { method: 'PUT', body: JSON.stringify({ position: 1, set_index: i, load_kg: 35, reps: 12, rpe: 8 }) });
		}
		const first = await json(await call(`/api/workouts/${w.id}/finish`, { method: 'POST' }));
		const mid = await json(await call('/api/exercises'));
		const second = await json(await call(`/api/workouts/${w.id}/finish`, { method: 'POST' }));
		const after = await json(await call('/api/exercises'));
		expect(second.changes).toEqual(first.changes);
		expect(JSON.stringify(after)).toBe(JSON.stringify(mid));
	});

	it('删除组的参数必须是整数', async () => {
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'B' }) }));
		const r = await call(`/api/workouts/${w.id}/sets/abc/1`, { method: 'DELETE' });
		expect(r.status).toBe(400);
		await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' });
	});
});

describe('请求体上限', () => {
	it('登录接口超过 10KB → 413', async () => {
		const r = await app.request('/api/auth/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ password: 'x'.repeat(20_000) })
		});
		expect(r.status).toBe(413);
	});
});

describe('CSRF', () => {
	it('写请求里协议不一致的 Origin 被拒绝', async () => {
		const r = await call('/api/auth/logout', { method: 'POST', headers: { origin: 'https://localhost' } });
		expect(r.status).toBe(403);
	});
});
