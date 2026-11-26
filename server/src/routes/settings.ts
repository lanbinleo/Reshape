// 提醒设置与 Web Push 订阅（docs/05-schedule-notify.md §5）
import { Hono } from 'hono';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { badRequest } from '../lib/errors.ts';
import { nowISO } from '../lib/time.ts';
import { removeSubscription, saveSubscription, sendToAll, subscriptionCount, vapidKeys, tick } from '../push.ts';

type Row = Record<string, any>;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function settingsRoutes(db: DatabaseSync) {
	const r = new Hono();

	const read = () => {
		const s = db.prepare('SELECT * FROM settings WHERE id = 1').get() as Row;
		return {
			weight_reminder_at: s.weight_reminder_at,
			workout_reminder_at: s.workout_reminder_at,
			notify_enabled: !!s.notify_enabled,
			subscriptions: subscriptionCount(db)
		};
	};

	r.get('/settings', (c) => c.json(read()));

	r.put('/settings', async (c) => {
		const parsed = z
			.object({
				weight_reminder_at: z.string().regex(TIME).optional(),
				workout_reminder_at: z.string().regex(TIME).optional(),
				notify_enabled: z.boolean().optional()
			})
			.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('提醒设置不合法（时间格式 HH:MM）', parsed.error.issues);
		const cur = read();
		db.prepare(
			`INSERT INTO settings (id, weight_reminder_at, workout_reminder_at, notify_enabled, updated_at)
			 VALUES (1, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET weight_reminder_at=excluded.weight_reminder_at,
			   workout_reminder_at=excluded.workout_reminder_at, notify_enabled=excluded.notify_enabled, updated_at=excluded.updated_at`
		).run(
			parsed.data.weight_reminder_at ?? cur.weight_reminder_at,
			parsed.data.workout_reminder_at ?? cur.workout_reminder_at,
			(parsed.data.notify_enabled ?? cur.notify_enabled) ? 1 : 0,
			nowISO()
		);
		return c.json(read());
	});

	r.get('/push/key', (c) => {
		const { publicKey } = vapidKeys(db);
		return c.json({ public_key: publicKey });
	});

	r.post('/push/subscribe', async (c) => {
		const parsed = z
			.object({
				endpoint: z.string().url().max(1000),
				keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(5).max(100) })
			})
			.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('订阅数据不合法', parsed.error.issues);
		saveSubscription(db, parsed.data, c.req.header('user-agent') ?? null);
		return c.json({ ok: true, subscriptions: subscriptionCount(db) });
	});

	r.delete('/push/subscribe', async (c) => {
		const parsed = z.object({ endpoint: z.string().url() }).safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('缺少 endpoint');
		removeSubscription(db, parsed.data.endpoint);
		return c.body(null, 204);
	});

	/** 立刻发一条测试通知，方便验证整条链路 */
	r.post('/push/test', async (c) => {
		if (subscriptionCount(db) === 0) throw badRequest('还没有订阅设备，先在设置页开启通知');
		const r2 = await sendToAll(db, { title: 'Reshape 测试通知', body: '看到这条说明推送链路是通的。', url: '/' });
		if (r2.sent === 0) throw badRequest(r2.error ? `测试推送失败（${r2.error}）` : '订阅已失效，请关闭后重新开启通知');
		return c.json(r2);
	});

	/** 手动触发一次检查（调试用）：?force=1 忽略开关 */
	r.post('/push/tick', async (c) => {
		const sent = await tick(db, c.req.query('force') === '1');
		return c.json({ sent });
	});

	return r;
}
