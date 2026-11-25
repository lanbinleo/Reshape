// 双轨渐进算法：docs/03-backend-spec.md §6 要求的用例
import { describe, expect, it } from 'vitest';
import { progress, type State } from '../src/lib/progression.ts';
import { makeExercise } from '../src/seed.ts';
import type { SetLog } from '../src/types.ts';

const bench = makeExercise({ id: 'bench', name: '推胸', kind: 'compound', muscle: 'chest', load_type: 'machine', start: 21 });
const state = (o: Partial<State> = {}): State => ({
	load_kg: 21,
	target_low: 8,
	target_high: 12,
	in_transition: false,
	miss_streak: 0,
	...o
});
const sets = (...reps: number[]): SetLog[] =>
	reps.map((r, i) => ({ position: 1, set_index: i + 1, load_kg: 21, reps: r, rpe: 8, logged_at: '' }));
/** 指定重量的一组记录（升/降档用例要带对重量，算法以最后一组实际重量为准） */
const setsAt = (load: number, ...reps: number[]): SetLog[] =>
	reps.map((r, i) => ({ position: 1, set_index: i + 1, load_kg: load, reps: r, rpe: 8, logged_at: '' }));

describe('progress()', () => {
	it('三组都到上限 → 升一档，次数下限临时降 2', () => {
		const { next, change } = progress(bench, state(), sets(12, 12, 12), false);
		expect(change.change).toBe('up');
		expect(next.load_kg).toBe(28);
		expect(next.target_low).toBe(6);
		expect(next.target_high).toBe(12);
		expect(next.in_transition).toBe(true);
		expect(change.from.load_kg).toBe(21);
		expect(change.to.load_kg).toBe(28);
	});

	it('过渡期内做到原下限 → 过渡结束，区间复原', () => {
		const s = state({ load_kg: 28, target_low: 6, target_high: 12, in_transition: true });
		const { next, change } = progress(bench, s, setsAt(28, 8, 8, 9), false);
		expect(change.change).toBe('hold');
		expect(next.in_transition).toBe(false);
		expect(next.target_low).toBe(8);
		expect(next.target_high).toBe(12);
		expect(next.load_kg).toBe(28);
	});

	it('连续两次未达下限 → 降一档', () => {
		const first = progress(bench, state({ miss_streak: 0 }), sets(6, 6, 7), false);
		expect(first.change.change).toBe('hold');
		expect(first.next.miss_streak).toBe(1);
		const second = progress(bench, first.next, sets(6, 7, 7), false);
		expect(second.change.change).toBe('down');
		expect(second.next.load_kg).toBe(14);
		expect(second.next.miss_streak).toBe(0);
	});

	it('标记不适 → 达标也不加重', () => {
		const { next, change } = progress(bench, state(), sets(12, 12, 12), true);
		expect(change.change).toBe('hold');
		expect(next.load_kg).toBe(21);
		expect(change.reason).toContain('不适');
	});

	it('已到最高档 → capped，重量不变', () => {
		const top = state({ load_kg: 84 });
		const { next, change } = progress(bench, top, setsAt(84, 12, 12, 12), false);
		expect(change.change).toBe('capped');
		expect(next.load_kg).toBe(84);
	});

	it('RPE 10 → 不加重，巩固一次', () => {
		const rpes: SetLog[] = sets(12, 12, 12).map((s) => ({ ...s, rpe: 10 }));
		const { next, change } = progress(bench, state(), rpes, false);
		expect(change.change).toBe('hold');
		expect(next.load_kg).toBe(21);
	});

	it('额外组（set_index 超过动作组数）被忽略', () => {
		const extra: SetLog[] = [...sets(12, 12, 12), { position: 1, set_index: 4, load_kg: 21, reps: 5, rpe: 10, logged_at: '' }];
		const { change, next } = progress(bench, state(), extra, false);
		expect(change.change).toBe('up');
		expect(next.load_kg).toBe(28);
	});

	it('组数没做够 → 不算达标', () => {
		const { change } = progress(bench, state(), sets(12, 12), false);
		expect(change.change).toBe('hold');
	});

	it('没有记录 → 不变', () => {
		const { next, change } = progress(bench, state(), [], false);
		expect(change.change).toBe('hold');
		expect(next.load_kg).toBe(21);
	});

	it('自重动作达标 → 区间上移，封顶 30 次', () => {
		const bridge = makeExercise({ id: 'br', name: '臀桥', kind: 'lower_light', muscle: 'glutes', load_type: 'bodyweight' });
		const s: State = { load_kg: null, target_low: 15, target_high: 20, in_transition: false, miss_streak: 0 };
		const bw = sets(20, 20, 20).map((x) => ({ ...x, load_kg: null }));
		const { next, change } = progress(bridge, s, bw, false);
		expect(change.change).toBe('up');
		expect(next.target_high).toBe(25);
		expect(next.target_low).toBe(18);
	});

	it('计时动作达标 → 时长 +10 秒，封顶 60', () => {
		const plank = makeExercise({ id: 'pl', name: '平板', kind: 'core_timed', muscle: 'core', load_type: 'timed' });
		const s: State = { load_kg: null, target_low: 20, target_high: 40, in_transition: false, miss_streak: 0 };
		const secs = sets(40, 40).map((x) => ({ ...x, load_kg: null }));
		const { next, change } = progress(plank, s, secs, false);
		expect(change.change).toBe('up');
		expect(next.target_high).toBe(50);
		const capped = progress(plank, { ...s, target_high: 60 }, secs.map((x) => ({ ...x, reps: 60 })), false);
		expect(capped.change.change).toBe('capped');
	});

	it('自重动作到顶后下限不会超过上限', () => {
		const bridge = makeExercise({ id: 'br2', name: '臀桥', kind: 'lower_light', muscle: 'glutes', load_type: 'bodyweight' });
		const bw = sets(30, 30, 30).map((x) => ({ ...x, load_kg: null }));
		const { next, change } = progress(bridge, { load_kg: null, target_low: 27, target_high: 30, in_transition: false, miss_streak: 0 }, bw, false);
		expect(change.change).toBe('capped');
		expect(next.target_low).toBe(27);
		expect(next.target_low).toBeLessThanOrEqual(next.target_high);
	});

	it('自定义区间已经顶格（28–28）时不会算出 31–30', () => {
		const bridge = makeExercise({ id: 'br3', name: '臀桥', kind: 'lower_light', muscle: 'glutes', load_type: 'bodyweight' });
		const bw = sets(28, 28, 28).map((x) => ({ ...x, load_kg: null }));
		const { next } = progress(bridge, { load_kg: null, target_low: 28, target_high: 28, in_transition: false, miss_streak: 0 }, bw, false);
		expect(next.target_low).toBeLessThanOrEqual(next.target_high);
	});
});
