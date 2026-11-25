// 身体数据与看板（docs/03-backend-spec.md §4.2 / §5）
import { Hono } from 'hono';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { dashboard, parseCsv } from '../lib/compute.ts';
import { ApiError, badRequest } from '../lib/errors.ts';
import { isFuture, isISODate, nowISO, today } from '../lib/time.ts';
import type { BodyEntry } from '../types.ts';
import { tx } from '../db.ts';

const entrySchema = z.object({
	date: z.string().refine(isISODate, '日期格式应为 YYYY-MM-DD'),
	weight_kg: z.number().min(20).max(300),
	body_fat_pct: z.number().min(2).max(70).nullable().optional(),
	skeletal_muscle_kg: z.number().min(5).max(100).nullable().optional(),
	note: z.string().max(500).nullable().optional()
});

type Row = Record<string, any>;
const toEntry = (r: Row): BodyEntry => ({
	date: r.date,
	weight_kg: r.weight_kg,
	body_fat_pct: r.body_fat_pct ?? null,
	skeletal_muscle_kg: r.skeletal_muscle_kg ?? null,
	note: r.note ?? null
});

const MAX_ROWS = 5000;
const MAX_BYTES = 1024 * 1024;

export function bodyRoutes(db: DatabaseSync) {
	const r = new Hono();

	r.get('/body', (c) => {
		const from = c.req.query('from');
		const to = c.req.query('to');
		const rows = db.prepare('SELECT * FROM body_entry ORDER BY date').all() as Row[];
		const list = rows
			.filter((x) => (!from || x.date >= from) && (!to || x.date <= to))
			.map(toEntry);
		return c.json(list);
	});

	r.put('/body/:date', async (c) => {
		const date = c.req.param('date');
		if (!isISODate(date)) throw badRequest('日期无效（需为真实存在的 YYYY-MM-DD）');
		if (isFuture(date)) throw badRequest('不能记录未来的日期');
		const parsed = entrySchema.safeParse({ ...(await c.req.json().catch(() => ({}))), date });
		if (!parsed.success) throw badRequest('数据不合法', parsed.error.issues);
		const e = parsed.data;
		db.prepare(
			`INSERT INTO body_entry (date, weight_kg, body_fat_pct, skeletal_muscle_kg, note, updated_at)
			 VALUES (?,?,?,?,?,?)
			 ON CONFLICT(date) DO UPDATE SET weight_kg=excluded.weight_kg, body_fat_pct=excluded.body_fat_pct,
			   skeletal_muscle_kg=excluded.skeletal_muscle_kg, note=excluded.note, updated_at=excluded.updated_at`
		).run(e.date, e.weight_kg, e.body_fat_pct ?? null, e.skeletal_muscle_kg ?? null, e.note ?? null, nowISO());
		return c.json(toEntry(db.prepare('SELECT * FROM body_entry WHERE date = ?').get(date) as Row));
	});

	r.delete('/body/:date', (c) => {
		db.prepare('DELETE FROM body_entry WHERE date = ?').run(c.req.param('date'));
		return c.body(null, 204);
	});

	r.post('/body/import', async (c) => {
		const dry = c.req.query('dry_run') === '1';
		const ctype = c.req.header('content-type') ?? '';
		if (!ctype.includes('text/csv') && !ctype.includes('text/plain')) throw new ApiError(415, 'UNSUPPORTED_TYPE', '请以 text/csv 提交');
		const text = await c.req.text();
		// 按字节而不是字符数计算大小（中文 1 字符 = 3 字节）
		if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw badRequest('文件超过 1MB');
		const firstLine = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
		if (!/^\uFEFF?date\s*,/i.test(firstLine.trim())) throw badRequest('缺少表头，第一行应为 date,weight_kg,body_fat_pct,skeletal_muscle_kg,note');
		const existing = new Set((db.prepare('SELECT date FROM body_entry').all() as Row[]).map((x) => x.date as string));
		const { preview, rows } = parseCsv(text, existing);
		if (preview.total > MAX_ROWS) throw badRequest(`单次最多导入 ${MAX_ROWS} 行`);
		const tooLong = rows.filter((r) => (r.note ?? '').length > 500);
		if (tooLong.length) throw badRequest(`${tooLong.length} 行备注超过 500 字`, tooLong.slice(0, 5).map((r) => r.date));
		const future = rows.filter((r) => r.date > today());
		if (future.length) throw badRequest(`${future.length} 行日期在未来`, future.slice(0, 5).map((r) => r.date));
		if (!dry && rows.length) {
			tx(db, () => {
				const up = db.prepare(
					`INSERT INTO body_entry (date, weight_kg, body_fat_pct, skeletal_muscle_kg, note, updated_at)
					 VALUES (?,?,?,?,?,?)
					 ON CONFLICT(date) DO UPDATE SET weight_kg=excluded.weight_kg, body_fat_pct=excluded.body_fat_pct,
					   skeletal_muscle_kg=excluded.skeletal_muscle_kg, note=excluded.note, updated_at=excluded.updated_at`
				);
				for (const e of rows) up.run(e.date, e.weight_kg, e.body_fat_pct, e.skeletal_muscle_kg, e.note, nowISO());
			});
		}
		return c.json(preview);
	});

	r.get('/dashboard', (c) => {
		// 忽略未来日期：可能是历史脏数据，也可能是手滑，不能让它们顶掉「当前周」
		const rows = (db.prepare('SELECT * FROM body_entry WHERE date <= ? ORDER BY date').all(today()) as Row[]).map(toEntry);
		return c.json(dashboard(rows));
	});

	return r;
}
