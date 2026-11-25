// 看板计算与 CSV 解析（docs/03-backend-spec.md §4.2 / §5），后端可直接移植
import type { BodyEntry, Dashboard, ImportPreview, WeekPoint } from '../types.ts';

/** 真实日历日期：2026-02-30 这类会被 Date 归一化的值要判掉 */
function isRealDate(s: string | undefined): s is string {
	if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(s + 'T00:00:00Z');
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function mondayOf(date: string): string {
	const d = new Date(date + 'T00:00:00Z');
	const wd = (d.getUTCDay() + 6) % 7;
	d.setUTCDate(d.getUTCDate() - wd);
	return d.toISOString().slice(0, 10);
}

const avg = (xs: (number | null)[]) => {
	const v = xs.filter((x): x is number => x != null);
	return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

export function weekly(entries: BodyEntry[]): WeekPoint[] {
	const groups = new Map<string, BodyEntry[]>();
	for (const e of entries) {
		const k = mondayOf(e.date);
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k)!.push(e);
	}
	return [...groups.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([week_start, es]) => {
			const w = avg(es.map((e) => e.weight_kg))!;
			const bf = avg(es.map((e) => e.body_fat_pct));
			const fat = bf == null ? null : (w * bf) / 100;
			return {
				week_start,
				weight_kg: w,
				body_fat_pct: bf,
				fat_kg: fat,
				lean_kg: fat == null ? null : w - fat,
				skeletal_muscle_kg: avg(es.map((e) => e.skeletal_muscle_kg))
			};
		});
}

function slope(ys: number[]): number {
	const n = ys.length;
	const mx = (n - 1) / 2;
	const my = ys.reduce((a, b) => a + b, 0) / n;
	let num = 0, den = 0;
	ys.forEach((y, i) => { num += (i - mx) * (y - my); den += (i - mx) ** 2; });
	return den ? num / den : 0;
}

export function dashboard(entries: BodyEntry[]): Dashboard {
	const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
	const weeks = weekly(sorted);
	const start = weeks[0] ?? null;
	const current = weeks.at(-1) ?? null;
	let ratio: number | null = null;
	if (start && current && start.fat_kg != null && current.fat_kg != null) {
		const dw = start.weight_kg - current.weight_kg;
		if (dw > 0) ratio = (start.fat_kg - current.fat_kg) / dw;
	}
	const last4 = weeks.slice(-4);
	let rate: number | null = null, ratePct: number | null = null;
	const warnings: Dashboard['warnings'] = [];
	if (last4.length >= 2 && current) {
		rate = slope(last4.map((w) => w.weight_kg));
		ratePct = (rate / current.weight_kg) * 100;
		if (ratePct < -1) warnings.push('fast_loss');
		const m0 = last4[0].skeletal_muscle_kg, m1 = current.skeletal_muscle_kg;
		if (m0 != null && m1 != null && m0 - m1 > 0.5) warnings.push('muscle_drop');
	}
	return { latest: sorted.at(-1) ?? null, weeks, start, current, fat_loss_ratio: ratio, rate_kg_per_week: rate, rate_pct_per_week: ratePct, warnings };
}

export function parseCsv(text: string, existing: Set<string>): { preview: ImportPreview; rows: BodyEntry[] } {
	const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
	const rows: BodyEntry[] = [];
	const errors: ImportPreview['errors'] = [];
	const conflicts: string[] = [];
	let total = 0;
	const num = (s: string | undefined) => (s == null || s.trim() === '' ? null : Number(s));
	let headerSeen = false;
	lines.forEach((raw, i) => {
		if (raw.trim() === '') return;
		if (!headerSeen) { headerSeen = true; return; } // 第一个非空行是表头
		total++;
		const [date, w, bf, sm, ...note] = raw.split(',').map((x) => x.trim());
		const line = i + 1;
		if (!isRealDate(date)) return void errors.push({ line, message: `日期无效：${String(date).slice(0, 20)}` });
		const weight = num(w), fat = num(bf), mus = num(sm);
		if (weight == null || isNaN(weight) || weight < 20 || weight > 300) return void errors.push({ line, message: `体重无效：${w}` });
		if (fat != null && (isNaN(fat) || fat < 2 || fat > 70)) return void errors.push({ line, message: `体脂率无效：${bf}` });
		if (mus != null && (isNaN(mus) || mus < 5 || mus > 100)) return void errors.push({ line, message: `骨骼肌无效：${sm}` });
		if (existing.has(date)) conflicts.push(date);
		rows.push({ date, weight_kg: weight, body_fat_pct: fat, skeletal_muscle_kg: mus, note: note.join(',') || null });
	});
	return { preview: { total, valid: rows.length, conflicts, errors }, rows };
}
