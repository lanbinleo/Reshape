// 看板计算与 CSV 解析
import { describe, expect, it } from 'vitest';
import { dashboard, mondayOf, parseCsv, weekly } from '../src/lib/compute.ts';
import type { BodyEntry } from '../src/types.ts';

const e = (date: string, w: number, bf: number | null = null, sm: number | null = null): BodyEntry => ({
	date,
	weight_kg: w,
	body_fat_pct: bf,
	skeletal_muscle_kg: sm,
	note: null
});

describe('weekly()', () => {
	it('ISO 周一为周起点，周内取算术平均，空值不参与', () => {
		expect(mondayOf('2026-11-25')).toBe('2026-11-23'); // 周三
		expect(mondayOf('2026-11-23')).toBe('2026-11-23'); // 周一
		expect(mondayOf('2026-11-29')).toBe('2026-11-23'); // 周日
		const w = weekly([e('2026-11-23', 80, 26), e('2026-11-25', 78, 24), e('2026-11-26', 79, null)]);
		expect(w).toHaveLength(1);
		expect(w[0]!.weight_kg).toBeCloseTo(79, 5);
		expect(w[0]!.body_fat_pct).toBeCloseTo(25, 5);
		expect(w[0]!.fat_kg).toBeCloseTo((79 * 25) / 100, 5);
		expect(w[0]!.lean_kg).toBeCloseTo(79 - (79 * 25) / 100, 5);
	});
});

describe('dashboard()', () => {
	const entries = [
		e('2026-10-05', 82, 26, 31),
		e('2026-10-12', 81, 25, 31),
		e('2026-10-19', 80, 24, 30.8),
		e('2026-10-26', 79, 23, 30.6),
		e('2026-11-02', 78, 22, 30.4),
		e('2026-11-09', 77, 21, 30.2),
		e('2026-11-16', 76, 20, 30)
	];

	it('减脂占比 = 脂肪减少 / 体重减少', () => {
		const d = dashboard(entries);
		const startFat = (82 * 26) / 100;
		const curFat = (76 * 20) / 100;
		expect(d.fat_loss_ratio).toBeCloseTo((startFat - curFat) / (82 - 76), 6);
	});

	it('近 4 周斜率为负（体重下降），并给出百分比', () => {
		const d = dashboard(entries);
		expect(d.rate_kg_per_week).toBeCloseTo(-1, 6);
		expect(d.rate_pct_per_week).toBeCloseTo((-1 / 76) * 100, 6);
		expect(d.warnings).toContain('fast_loss');
	});

	it('骨骼肌明显下降 → muscle_drop', () => {
		const d = dashboard([e('2026-10-05', 82, 26, 33), e('2026-10-12', 81, 25, 32), e('2026-10-19', 80, 24, 31), e('2026-10-26', 79, 23, 30)]);
		expect(d.warnings).toContain('muscle_drop');
	});

	it('体重未下降时减脂占比为 null', () => {
		expect(dashboard([e('2026-10-05', 80, 24), e('2026-10-12', 80, 24)]).fat_loss_ratio).toBeNull();
	});

	it('空数据不抛错', () => {
		const d = dashboard([]);
		expect(d.weeks).toEqual([]);
		expect(d.latest).toBeNull();
		expect(d.rate_kg_per_week).toBeNull();
	});
});

describe('parseCsv()', () => {
	const csv = `date,weight_kg,body_fat_pct,skeletal_muscle_kg,note
2026-05-25,78.4,24.6,31.2,
2026-05-26,78.1,24.5,,没测体脂
`;

	it('解析正常文件（含 BOM 与 CRLF）', () => {
		const { preview, rows } = parseCsv('\uFEFF' + csv.replace(/\n/g, '\r\n'), new Set());
		expect(preview.total).toBe(2);
		expect(preview.valid).toBe(2);
		expect(preview.errors).toEqual([]);
		expect(rows[1]).toMatchObject({ date: '2026-05-26', body_fat_pct: 24.5, skeletal_muscle_kg: null, note: '没测体脂' });
	});

	it('坏行只报错不阻断其它行', () => {
		const bad = `date,weight_kg\n2026-05-25,78\n2026-5-26,78\n2026-05-27,abc\n2026-05-28,999\n`;
		const { preview, rows } = parseCsv(bad, new Set());
		expect(rows).toHaveLength(1);
		expect(preview.errors).toHaveLength(3);
		expect(preview.errors[0]!.line).toBe(3);
	});

	it('识别冲突日期（已存在的会被覆盖）', () => {
		const { preview } = parseCsv(csv, new Set(['2026-05-25']));
		expect(preview.conflicts).toEqual(['2026-05-25']);
	});

	it('空行与表头被忽略', () => {
		const { preview } = parseCsv('\n\n' + csv + '\n\n', new Set());
		expect(preview.total).toBe(2);
	});
});
