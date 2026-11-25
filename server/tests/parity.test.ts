// 一致性守卫：后端移植的两份算法必须和前端的同一份保持相同结果
import { describe, expect, it } from 'vitest';
import { progress as serverProgress } from '../src/lib/progression.ts';
import { progress as webProgress } from '../../web/src/lib/api/progression.ts';
import { dashboard as serverDash, parseCsv as serverCsv } from '../src/lib/compute.ts';
import { dashboard as webDash, parseCsv as webCsv } from '../../web/src/lib/api/compute.ts';
import { SEED_EXERCISES } from '../src/seed.ts';
import type { BodyEntry, SetLog } from '../src/types.ts';

const scenarios = () =>
	SEED_EXERCISES.flatMap((ex) => {
		const base = { ...ex.progression };
		const mk = (reps: number[], rpe: number | null): SetLog[] =>
			reps.map((r, i) => ({ position: 1, set_index: i + 1, load_kg: base.load_kg, reps: r, rpe, logged_at: '' }));
		return [
			{ ex, state: base, sets: mk(Array(ex.sets).fill(ex.rep_high), 8), discomfort: false },
			{ ex, state: base, sets: mk(Array(ex.sets).fill(ex.rep_high), 10), discomfort: false },
			{ ex, state: base, sets: mk(Array(ex.sets).fill(ex.rep_high), 8), discomfort: true },
			{ ex, state: { ...base, miss_streak: 1 }, sets: mk(Array(ex.sets).fill(1), 8), discomfort: false },
			{ ex, state: { ...base, in_transition: true, target_low: Math.max(1, ex.rep_low - 2) }, sets: mk(Array(ex.sets).fill(ex.rep_low), 8), discomfort: false },
			{ ex, state: base, sets: mk(Array(ex.sets - 1).fill(ex.rep_high), 8), discomfort: false },
			{ ex, state: base, sets: [], discomfort: false }
		];
	});

describe('progression 移植一致性', () => {
	it('所有种子动作 × 7 种情形，结果与前端完全一致', () => {
		for (const s of scenarios()) {
			const a = serverProgress(s.ex as never, s.state as never, s.sets, s.discomfort);
			const b = webProgress(s.ex as never, s.state as never, s.sets, s.discomfort);
			expect(a).toEqual(b);
		}
	});
});

describe('compute 移植一致性', () => {
	const entries: BodyEntry[] = Array.from({ length: 40 }, (_, i) => {
		const d = new Date(Date.UTC(2026, 4, 1 + i * 4));
		return {
			date: d.toISOString().slice(0, 10),
			weight_kg: 82 - i * 0.15,
			body_fat_pct: i % 7 === 0 ? null : 26 - i * 0.08,
			skeletal_muscle_kg: i % 7 === 0 ? null : 31.2 - i * 0.005,
			note: null
		};
	});

	it('看板结构与数值一致', () => {
		expect(serverDash(entries)).toEqual(webDash(entries));
	});

	it('CSV 解析一致', () => {
		const csv = 'date,weight_kg,body_fat_pct\n2026-05-01,80,26\nbad,1,2\n2026-05-03,79.5,\n';
		const a = serverCsv(csv, new Set(['2026-05-01']));
		const b = webCsv(csv, new Set(['2026-05-01']));
		expect(a).toEqual(b);
	});
});
