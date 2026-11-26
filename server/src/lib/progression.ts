// 双轨渐进算法（docs/03-backend-spec.md §6）。纯函数，后端可直接移植。
import type { Exercise, ProgressionChange, SetLog, Suggestion } from '../types.ts';

export interface State extends Suggestion {
	miss_streak: number;
}

function step(steps: number[] | null, cur: number | null, dir: 1 | -1): number | null {
	if (!steps || cur == null) return null;
	if (dir === 1) return steps.find((s) => s > cur) ?? null;
	return [...steps].reverse().find((s) => s < cur) ?? null;
}

export function progress(
	ex: Exercise,
	state: State,
	setsIn: SetLog[],
	discomfort: boolean
): { next: State; change: ProgressionChange } {
	const sets = setsIn.filter((s) => s.set_index <= ex.sets).sort((a, b) => a.set_index - b.set_index);
	const from: Suggestion = {
		load_kg: state.load_kg,
		target_low: state.target_low,
		target_high: state.target_high,
		in_transition: state.in_transition
	};
	const done = (next: State, change: ProgressionChange['change'], reason: string) => ({
		next,
		change: {
			exercise_id: ex.id,
			change,
			from,
			to: { load_kg: next.load_kg, target_low: next.target_low, target_high: next.target_high, in_transition: next.in_transition },
			reason
		}
	});

	if (sets.length === 0) return done({ ...state }, 'hold', '没有工作组记录');
	// 有氧只记录时长，不做自动进阶
	if (ex.load_type === 'minutes') return done({ ...state, miss_streak: 0 }, 'hold', '有氧按实际时长记录，不自动调整');

	// 以最后一组实际重量为当前重量
	const cur = sets[sets.length - 1].load_kg ?? state.load_kg;
	const s: State = { ...state, load_kg: cur };
	const allTop = sets.length >= ex.sets && sets.every((x) => x.reps >= s.target_high);
	const anyMiss = sets.some((x) => x.reps < s.target_low);
	const rpes = sets.map((x) => x.rpe).filter((r): r is number => r != null);
	const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : null;
	const reset = { target_low: ex.rep_low, target_high: ex.rep_high, in_transition: false };

	if (allTop && (avgRpe == null || avgRpe <= 9) && !discomfort) {
		if (ex.load_type === 'bodyweight') {
			const hi = Math.min(s.target_high + 5, 30);
			if (hi === s.target_high) return done({ ...s, miss_streak: 0 }, 'capped', '已到 30 次上限，建议改单腿或负重');
			// 下限不能越过上限
			const lo = Math.min(s.target_low + 3, hi);
			return done({ ...s, target_low: lo, target_high: hi, miss_streak: 0 }, 'up', '全部组达上限，次数区间上移');
		}
		if (ex.load_type === 'timed') {
			const hi = Math.min(s.target_high + 10, 60);
			if (hi === s.target_high) return done({ ...s, miss_streak: 0 }, 'capped', '已到 60 秒上限');
			return done({ ...s, target_high: hi, miss_streak: 0 }, 'up', '全部组达上限，时长 +10 秒');
		}
		const up = step(ex.load_steps, cur, 1);
		if (up == null) return done({ ...s, miss_streak: 0 }, 'capped', '已到最高档');
		return done(
			{ load_kg: up, target_low: Math.max(1, ex.rep_low - 2), target_high: ex.rep_high, in_transition: true, miss_streak: 0 },
			'up',
			`全部组做到 ${s.target_high} 次，升到 ${up}kg，次数下限临时降 2`
		);
	}
	if (allTop && discomfort) return done({ ...s, miss_streak: 0 }, 'hold', '已达标，但标记了不适，暂不加重');
	if (allTop) return done({ ...s, miss_streak: 0 }, 'hold', '已达标，但 RPE 过高，再巩固一次');

	if (anyMiss) {
		const streak = s.miss_streak + 1;
		if (streak >= 2) {
			const down = step(ex.load_steps, cur, -1);
			if (down == null) return done({ ...s, ...reset, miss_streak: 0 }, 'capped', '连续两次未达下限，已是最低档');
			return done({ ...s, ...reset, load_kg: down, miss_streak: 0 }, 'down', `连续两次未达 ${s.target_low} 次，降到 ${down}kg`);
		}
		return done({ ...s, miss_streak: streak }, 'hold', `有组未达 ${s.target_low} 次，保持重量（再一次将降档）`);
	}

	if (s.in_transition && sets.every((x) => x.reps >= ex.rep_low)) {
		return done({ ...s, ...reset, miss_streak: 0 }, 'hold', '过渡期结束，恢复正常次数区间');
	}
	return done({ ...s, miss_streak: 0 }, 'hold', '保持重量，每组争取 +1 次');
}
