// 日程判定与相关接口
import { beforeAll, describe, expect, it } from 'vitest';
import { dayKind, isoWeekday, monthDays, nextTrainingDate, shiftDate } from '../src/lib/schedule.ts';

describe('日程纯函数', () => {
	const ov = (list: [string, 'train' | 'rest', string?][]) =>
		new Map(list.map(([date, kind, template_id]) => [date, { date, kind, template_id: template_id ?? null }]));

	it('ISO 星期：周一=1，周日=7', () => {
		expect(isoWeekday('2026-11-23')).toBe(1); // 周一
		expect(isoWeekday('2026-11-25')).toBe(3); // 周三
		expect(isoWeekday('2026-11-29')).toBe(7); // 周日
	});

	it('按周模式判训练/休息', () => {
		const wd = [1, 3, 5];
		expect(dayKind('2026-11-23', wd, new Map())).toBe('train');
		expect(dayKind('2026-11-24', wd, new Map())).toBe('rest');
	});

	it('单日覆盖优先于周模式', () => {
		const wd = [1, 3, 5];
		expect(dayKind('2026-11-24', wd, ov([['2026-11-24', 'train']]))).toBe('train');
		expect(dayKind('2026-11-25', wd, ov([['2026-11-25', 'rest']]))).toBe('rest');
	});

	it('下一个训练日跳过休息与覆盖', () => {
		const wd = [1, 3, 5];
		// 周四 → 周五
		expect(nextTrainingDate('2026-11-26', wd, new Map())).toBe('2026-11-27');
		// 周五被改成休息 → 下周一
		expect(nextTrainingDate('2026-11-26', wd, ov([['2026-11-27', 'rest']]))).toBe('2026-11-30');
		// 周日临时加练
		expect(nextTrainingDate('2026-11-29', wd, ov([['2026-11-29', 'train']]))).toBe('2026-11-29');
	});

	it('整月展开天数正确（含闰月）', () => {
		expect(monthDays('2026-11', [1, 3, 5], new Map())).toHaveLength(30);
		expect(monthDays('2028-02', [1, 3, 5], new Map())).toHaveLength(29);
		expect(shiftDate('2026-11-30', 1)).toBe('2026-12-01');
	});
});

process.env.RESHAPE_PASSWORD_HASH = await (await import('../src/auth.ts')).hashPassword('test-pass');
const { openDb } = await import('../src/db.ts');
const { createApp } = await import('../src/app.ts');
const { today } = await import('../src/lib/time.ts');

const db = openDb(':memory:');
const app = createApp(db);
let cookie = '';
const call = (path: string, init: RequestInit = {}) =>
	app.request(path, { ...init, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } });
const json = async (r: Response) => (await r.json()) as any;

const T = today();
/** 只要不是今天星期几的某一天，用来把今天变成休息日 */
const OTHER = (() => {
	const w = isoWeekday(T);
	return w === 1 ? 2 : 1;
})();
const setWeek = (weekdays: number[], overrides: unknown[] = []) =>
	call('/api/schedule', { method: 'PUT', body: JSON.stringify({ weekdays, overrides }) });

beforeAll(async () => {
	const res = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'test-pass' }) });
	cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});

describe('日程接口', () => {
	it('默认周一周三周五', async () => {
		const s = await json(await call('/api/schedule'));
		expect(s.weekdays).toEqual([1, 3, 5]);
		expect(s.overrides).toEqual([]);
	});

	it('可以改周模式并写入单日覆盖', async () => {
		const r = await setWeek([2, 4, 6, 4], [{ date: shiftDate(T, 1), kind: 'rest' }]);
		expect(r.status).toBe(200);
		const s = await json(r);
		expect(s.weekdays).toEqual([2, 4, 6]);
		expect(s.overrides).toEqual([{ date: shiftDate(T, 1), kind: 'rest', template_id: null, note: null }]);
	});

	it('一天都不选 → 400', async () => {
		expect((await setWeek([], [])).status).toBe(400);
	});

	it('课程引用不存在 → 400', async () => {
		const r = await setWeek([1], [{ date: shiftDate(T, 1), kind: 'train', template_id: 'nope' }]);
		expect(r.status).toBe(400);
	});

	it('非法的月份 → 400（不是造一堆假日期）', async () => {
		for (const m of ['2026-13', '2026-00', '26-1', 'abc']) {
			expect((await call(`/api/calendar?month=${m}`)).status).toBe(400);
		}
	});

	it('日历：天数正确、未来按规则、过去按历史', async () => {
		await setWeek([1, 3, 5], []);
		const c = await json(await call('/api/calendar?month=2026-11'));
		expect(c.days).toHaveLength(30);
		const future = c.days.find((d: any) => d.date > T);
		if (future) expect(future.source).toBe('schedule');
		const past = c.days.filter((d: any) => d.date < T);
		expect(past.length).toBeGreaterThan(0);
		expect(past.every((d: any) => d.source === 'history' && d.is_override === false)).toBe(true);
		// 没有训练记录的过去日期一律是休息日
		expect(past.every((d: any) => d.kind === 'rest')).toBe(true);
	});

	it('休息日 /today 明确返回休息状态', async () => {
		await setWeek([OTHER], []);
		const t = await json(await call('/api/today'));
		expect(t.day_kind).toBe('rest');
		expect(t.is_rest_day).toBe(true);
		expect(t.day_name).toBe('休息日');
		expect(t.items).toEqual([]);
		// 周模式只有 OTHER，下一个训练日必须晚于今天且落在 OTHER
		expect(t.next_training_date > T).toBe(true);
		expect(isoWeekday(t.next_training_date)).toBe(OTHER);
	});

	it('单日覆盖指定课程后，/today 用那门课（不是轮换）', async () => {
		await setWeek([1, 3, 5], [{ date: T, kind: 'train', template_id: 'B' }]);
		const t = await json(await call('/api/today'));
		expect(t.is_rest_day).toBe(false);
		expect(t.day).toBe('B');
		expect(t.day_name).toContain('B 课');
	});

	it('休息日开练写「临时加练」覆盖，放弃后还原', async () => {
		await setWeek([OTHER], []);
		const before = await json(await call('/api/today'));
		expect(before.is_rest_day).toBe(true);

		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'A' }) }));
		expect(w.status).toBe('in_progress');
		let s = await json(await call('/api/schedule'));
		expect(s.overrides).toEqual([{ date: T, kind: 'train', template_id: 'A', note: '临时加练' }]);

		await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' });
		s = await json(await call('/api/schedule'));
		expect(s.overrides).toEqual([]);
		const after = await json(await call('/api/today'));
		expect(after.is_rest_day).toBe(true);
	});

	it('休息日开练原本是「休息」覆盖时，放弃后恢复那条覆盖', async () => {
		await setWeek([1, 3, 5], [{ date: T, kind: 'rest', template_id: null }]);
		const w = await json(await call('/api/workouts', { method: 'POST', body: JSON.stringify({ day: 'B' }) }));
		await call(`/api/workouts/${w.id}/abandon`, { method: 'POST' });
		const s = await json(await call('/api/schedule'));
		expect(s.overrides).toEqual([{ date: T, kind: 'rest', template_id: null, note: null }]);
	});
});

describe('提醒设置接口', () => {
	it('默认 07:10 / 19:00，未开启', async () => {
		const s = await json(await call('/api/settings'));
		expect(s.weight_reminder_at).toBe('07:10');
		expect(s.workout_reminder_at).toBe('19:00');
		expect(s.notify_enabled).toBe(false);
	});

	it('可以改时间，非法格式 400', async () => {
		const ok = await call('/api/settings', { method: 'PUT', body: JSON.stringify({ weight_reminder_at: '06:45' }) });
		expect((await json(ok)).weight_reminder_at).toBe('06:45');
		expect((await call('/api/settings', { method: 'PUT', body: JSON.stringify({ weight_reminder_at: '25:00' }) })).status).toBe(400);
	});

	it('VAPID 公钥可获取，且保持稳定', async () => {
		const a = await json(await call('/api/push/key'));
		const b = await json(await call('/api/push/key'));
		expect(a.public_key).toBeTruthy();
		expect(a.public_key).toBe(b.public_key);
	});

	it('没有订阅时测试推送 → 400', async () => {
		expect((await call('/api/push/test', { method: 'POST' })).status).toBe(400);
	});

	it('可以登记订阅并按 endpoint 去重、可退订', async () => {
		const sub = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'BExampleKeyMaterial1234567890', auth: 'authsecret123' } };
		expect((await call('/api/push/subscribe', { method: 'POST', body: JSON.stringify(sub) })).status).toBe(200);
		expect((await call('/api/push/subscribe', { method: 'POST', body: JSON.stringify(sub) })).status).toBe(200);
		expect((await json(await call('/api/settings'))).subscriptions).toBe(1);
		expect((await call('/api/push/subscribe', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) })).status).toBe(204);
		expect((await json(await call('/api/settings'))).subscriptions).toBe(0);
	});
});
