// Web Push：VAPID、订阅管理、定时提醒
import { generateVAPIDKeys, setVapidDetails, sendNotification } from 'web-push';
import type { DatabaseSync } from 'node:sqlite';
import { TZ_APP } from './config.ts';
import { nowISO } from './lib/time.ts';
import { dayKind, overrideTemplate, type Override } from './lib/schedule.ts';
import { listTemplates, nextTemplateId } from './repo.ts';

type Row = Record<string, any>;

const VAPID_PUBLIC = 'vapid_public';
const VAPID_PRIVATE = 'vapid_private';

function meta(db: DatabaseSync, key: string): string | null {
	const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
	return r?.value ?? null;
}
function setMeta(db: DatabaseSync, key: string, value: string) {
	db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** 首次调用时生成并持久化 VAPID 密钥；环境变量优先 */
export function vapidKeys(db: DatabaseSync): { publicKey: string; privateKey: string } {
	const envPub = process.env.RESHAPE_VAPID_PUBLIC;
	const envPriv = process.env.RESHAPE_VAPID_PRIVATE;
	if (envPub && envPriv) return { publicKey: envPub, privateKey: envPriv };
	let pub: string | null = meta(db, VAPID_PUBLIC);
	let priv: string | null = meta(db, VAPID_PRIVATE);
	if (!pub || !priv) {
		const k = generateVAPIDKeys();
		pub = k.publicKey;
		priv = k.privateKey;
		setMeta(db, VAPID_PUBLIC, pub);
		setMeta(db, VAPID_PRIVATE, priv);
	}
	return { publicKey: pub, privateKey: priv };
}

export function configureWebPush(db: DatabaseSync) {
	const { publicKey, privateKey } = vapidKeys(db);
	setVapidDetails(process.env.RESHAPE_VAPID_SUBJECT ?? 'mailto:leo@localhost', publicKey, privateKey);
}

export function saveSubscription(db: DatabaseSync, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, ua: string | null) {
	db.prepare(
		`INSERT INTO push_subscription (endpoint,p256dh,auth,user_agent,created_at) VALUES (?,?,?,?,?)
		 ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, user_agent=excluded.user_agent`
	).run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, ua, nowISO());
}

export function removeSubscription(db: DatabaseSync, endpoint: string) {
	db.prepare('DELETE FROM push_subscription WHERE endpoint = ?').run(endpoint);
}

export function subscriptionCount(db: DatabaseSync): number {
	return (db.prepare('SELECT COUNT(*) AS n FROM push_subscription').get() as { n: number }).n;
}

export async function sendToAll(db: DatabaseSync, payload: { title: string; body: string; url?: string }): Promise<{ sent: number; removed: number; error?: string }> {
	const subs = db.prepare('SELECT * FROM push_subscription').all() as Row[];
	let sent = 0;
	let removed = 0;
	let error: string | undefined;
	for (const s of subs) {
		try {
			await sendNotification(
				{ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
				JSON.stringify(payload),
				// 推送服务（FCM/APNs）不通时别一直挂着，否则请求会被反代掐断，前端只看到「连不上服务器」
				{ TTL: 3600, timeout: 10_000 }
			);
			sent++;
		} catch (e: any) {
			// 410/404：订阅已失效，清掉
			if (e?.statusCode === 404 || e?.statusCode === 410) {
				removeSubscription(db, s.endpoint);
				removed++;
			} else {
				error = e?.statusCode ? `推送服务返回 ${e.statusCode}` : `推送服务不可达：${e?.code ?? e?.message ?? '未知错误'}`;
				console.warn('[push] 发送失败', error);
			}
		}
	}
	return { sent, removed, error };
}

// —— 定时检查
const localParts = new Intl.DateTimeFormat('en-CA', {
	timeZone: TZ_APP,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hour12: false
});

function localNow(): { date: string; hhmm: string } {
	const parts = Object.fromEntries(localParts.formatToParts(new Date()).map((p) => [p.type, p.value]));
	return { date: `${parts.year}-${parts.month}-${parts.day}`, hhmm: `${parts.hour}:${parts.minute}` };
}

function weekdayList(db: DatabaseSync): number[] {
	const r = db.prepare('SELECT weekdays FROM schedule WHERE id = 1').get() as { weekdays: string } | undefined;
	try {
		return r ? (JSON.parse(r.weekdays) as number[]) : [1, 3, 5];
	} catch {
		return [1, 3, 5];
	}
}

function overrideMap(db: DatabaseSync): Map<string, Override> {
	const rows = db.prepare('SELECT * FROM schedule_override').all() as Row[];
	return new Map(rows.map((r) => [r.date as string, { date: r.date, kind: r.kind, template_id: r.template_id ?? null }]));
}

/** 先抢占再发送：并发/多实例下同一天同一类只会有一个执行者 */
function claim(db: DatabaseSync, date: string, kind: string): boolean {
	const r = db.prepare('INSERT OR IGNORE INTO notification_log (date, kind, sent_at) VALUES (?,?,?)').run(date, kind, nowISO());
	return Number(r.changes) === 1;
}
function unclaim(db: DatabaseSync, date: string, kind: string) {
	db.prepare('DELETE FROM notification_log WHERE date = ? AND kind = ?').run(date, kind);
}

/** 检查一次该不该发；返回发了什么（供测试/日志用） */
export async function tick(db: DatabaseSync, force = false): Promise<string[]> {
	const { date, hhmm } = localNow();
	const st = db.prepare('SELECT * FROM settings WHERE id = 1').get() as Row | undefined;
	if (!st) return [];
	if (!st.notify_enabled && !force) return [];
	if (subscriptionCount(db) === 0) return [];

	// 到点后的 10 分钟窗口内补发（服务重启/机器休眠后仍能发出去）
	const within = (target: string) => {
		if (!/^\d{2}:\d{2}$/.test(target)) return false;
		const [th, tm] = target.split(':').map(Number);
		const [ch, cm] = hhmm.split(':').map(Number);
		const diff = ch * 60 + cm - (th * 60 + tm);
		return diff >= 0 && diff <= 10;
	};

	const sent: string[] = [];
	const recordedToday = !!db.prepare('SELECT 1 FROM body_entry WHERE date = ?').get(date);
	if (within(st.weight_reminder_at) && !recordedToday && claim(db, date, 'weight')) {
		const r = await sendToAll(db, { title: '该称体重了', body: '今天还没记录，称完点一下就好。', url: '/body' });
		if (!r.sent) unclaim(db, date, 'weight'); // 一条都没发出去，允许下个 tick 重试
		else sent.push('weight');
	}

	if (within(st.workout_reminder_at)) {
		const ov = overrideMap(db);
		const kind = dayKind(date, weekdayList(db), ov);
		if (kind === 'train' && claim(db, date, 'workout')) {
			const tplId = overrideTemplate(date, ov) ?? nextTemplateId(db);
			const name = listTemplates(db).find((t) => t.id === tplId)?.name ?? '今天的课';
			const r = await sendToAll(db, { title: '今天有训练', body: `${name}，别忘了带水。`, url: '/train' });
			if (!r.sent) unclaim(db, date, 'workout');
			else sent.push('workout');
		}
	}
	return sent;
}

export function startScheduler(db: DatabaseSync) {
	configureWebPush(db);
	let running = false;
	// 启动时先跑一次，避免在提醒那一分钟的 30–59 秒重启导致当天漏发
	void tick(db).catch(() => {});
	const timer = setInterval(async () => {
		if (running) return;
		running = true;
		try {
			const sent = await tick(db);
			if (sent.length) console.log('[push] sent', sent.join(','));
		} catch (e) {
			console.warn('[push] tick 失败', e);
		} finally {
			running = false;
		}
	}, 30_000);
	timer.unref?.();
	return timer;
}
