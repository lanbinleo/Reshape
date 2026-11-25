// 训练日程与日历（docs/05-schedule-notify.md §5）
import { Hono } from 'hono';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { tx } from '../db.ts';
import { badRequest } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { dayKind, monthDays, nextTrainingDate, shiftDate, type Override } from '../lib/schedule.ts';
import { listTemplates } from '../repo.ts';

type Row = Record<string, any>;

export function scheduleRoutes(db: DatabaseSync) {
	const r = new Hono();

	const weekdays = (): number[] => {
		const row = db.prepare('SELECT weekdays FROM schedule WHERE id = 1').get() as { weekdays: string } | undefined;
		try {
			const v = row ? (JSON.parse(row.weekdays) as number[]) : [1, 3, 5];
			return v.length ? v : [1, 3, 5];
		} catch {
			return [1, 3, 5];
		}
	};
	const overrides = (): Map<string, Override> => {
		const rows = db.prepare('SELECT * FROM schedule_override ORDER BY date').all() as Row[];
		return new Map(rows.map((x) => [x.date as string, { date: x.date, kind: x.kind, template_id: x.template_id ?? null, note: x.note ?? null }]));
	};

	r.get('/schedule', (c) =>
		c.json({
			weekdays: weekdays(),
			overrides: [...overrides().values()]
		})
	);

	r.put('/schedule', async (c) => {
		const parsed = z
			.object({
				weekdays: z.array(z.number().int().min(1).max(7)).max(7),
				overrides: z
					.array(
						z.object({
							date: z.string(),
							kind: z.enum(['rest', 'train']),
							template_id: z.string().nullable().optional(),
							note: z.string().max(200).nullable().optional()
						})
					)
					.max(400)
			})
			.safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) throw badRequest('日程数据不合法', parsed.error.issues);
		const uniq = [...new Set(parsed.data.weekdays)].sort((a, b) => a - b);
		if (!uniq.length) throw badRequest('至少要选一天训练');
		const tplIds = new Set(listTemplates(db).map((t) => t.id));
		for (const o of parsed.data.overrides) {
			if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw badRequest(`日期无效：${o.date}`);
			if (o.kind === 'train' && o.template_id && !tplIds.has(o.template_id)) throw badRequest(`未知课程 ${o.template_id}`);
		}
		tx(db, () => {
			db.prepare(
				'INSERT INTO schedule (id, weekdays, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET weekdays = excluded.weekdays, updated_at = excluded.updated_at'
			).run(JSON.stringify(uniq), nowISO());
			db.prepare('DELETE FROM schedule_override').run();
			const ins = db.prepare('INSERT INTO schedule_override (date,kind,template_id,note) VALUES (?,?,?,?)');
			for (const o of parsed.data.overrides) ins.run(o.date, o.kind, o.template_id ?? null, o.note ?? null);
		});
		return c.json({ weekdays: uniq, overrides: [...overrides().values()] });
	});

	r.get('/calendar', (c) => {
		const month = c.req.query('month') ?? today().slice(0, 7);
		const mm = Number(month.slice(5));
		if (!/^\d{4}-\d{2}$/.test(month) || !(mm >= 1 && mm <= 12)) throw badRequest('month 格式应为 YYYY-MM，且月份在 1–12');
		const wd = weekdays();
		const ov = overrides();
		const tpls = listTemplates(db);
		const t = today();
		// 过去的日期按真实训练记录回看，未来的日期才按周模式生成
		const done = new Map<string, string>();
		for (const r of db
			.prepare(`SELECT date, day FROM workout WHERE status = 'finished' AND date >= ? AND date <= ? GROUP BY date`)
			.all(`${month}-01`, `${month}-31`) as Row[]) {
			done.set(r.date as string, r.day as string);
		}
		const days = monthDays(month, wd, ov).map((d) => {
			const isPast = d.date < t;
			if (isPast) {
				const tplId = done.get(d.date) ?? null;
				return {
					date: d.date,
					kind: (done.has(d.date) ? 'train' : 'rest') as 'train' | 'rest',
					template_id: tplId,
					template_name: tplId ? (tpls.find((x) => x.id === tplId)?.name ?? null) : null,
					is_past: true,
					is_today: false,
					is_override: false,
					source: 'history' as const
				};
			}
			const tid = d.override?.kind === 'train' ? (d.override.template_id ?? null) : null;
			return {
				date: d.date,
				kind: d.kind,
				template_id: tid,
				template_name: tid ? (tpls.find((x) => x.id === tid)?.name ?? null) : null,
				is_past: false,
				is_today: d.date === t,
				is_override: !!d.override,
				source: 'schedule' as const
			};
		});
		const next = nextTrainingDate(shiftDate(t, 1), wd, ov); // 严格晚于今天，与 /today 一致
		return c.json({ month, weekdays: wd, today: t, next_training_date: next, days });
	});

	/** 给 /today 复用 */
	return { routes: r, weekdays, overrides, dayKindFor: (date: string) => dayKind(date, weekdays(), overrides()) };
}

export const shift = shiftDate;
