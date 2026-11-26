// 常见动作库 + 默认课程（对应 docs/02-program.md），后端可直接复用
import type { Exercise, ExerciseKind, LoadType, Muscle, Template } from './types.ts';

export const MACHINE = [7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77, 84];
export const DUMBBELL = [2, 4, 5, 6, 7.5, 8, 10, 12.5, 15, 17.5, 20, 22.5, 25];

/** 按动作类型的默认参数 */
export const KIND_DEFAULTS: Record<ExerciseKind, { sets: number; rep_low: number; rep_high: number; rest_sec: number }> = {
	compound: { sets: 3, rep_low: 8, rep_high: 12, rest_sec: 120 },
	isolation: { sets: 2, rep_low: 10, rep_high: 15, rest_sec: 75 },
	lower_light: { sets: 3, rep_low: 12, rep_high: 20, rest_sec: 90 },
	core_timed: { sets: 2, rep_low: 20, rep_high: 40, rest_sec: 60 },
	cardio: { sets: 1, rep_low: 20, rep_high: 40, rest_sec: 0 }
};

export function makeExercise(o: {
	id: string; name: string; kind: ExerciseKind; muscle: Muscle; load_type: LoadType;
	start?: number | null; cue?: string | null; substitute_id?: string | null; paused?: boolean;
	sets?: number; rep_low?: number; rep_high?: number; rest_sec?: number;
}): Exercise {
	const d = KIND_DEFAULTS[o.kind];
	const rep_low = o.rep_low ?? d.rep_low, rep_high = o.rep_high ?? d.rep_high;
	return {
		id: o.id, name: o.name, kind: o.kind, muscle: o.muscle, load_type: o.load_type,
		load_steps: o.load_type === 'machine' ? MACHINE : o.load_type === 'dumbbell' ? DUMBBELL : null,
		sets: o.sets ?? d.sets, rep_low, rep_high, rest_sec: o.rest_sec ?? d.rest_sec,
		substitute_id: o.substitute_id ?? null, paused: o.paused ?? false, cue: o.cue ?? null,
		progression: { load_kg: o.start ?? null, target_low: rep_low, target_high: rep_high, in_transition: false, miss_streak: 0 }
	};
}

const E = makeExercise;

export const SEED_EXERCISES: Exercise[] = [
	// 背
	E({ id: 'lat-pulldown', name: '高位下拉', kind: 'compound', muscle: 'back', load_type: 'machine', start: 35, substitute_id: 'assisted-pullup', cue: '挺胸，拉到锁骨，不后仰借力' }),
	E({ id: 'seated-row', name: '坐姿器械划船', kind: 'compound', muscle: 'back', load_type: 'machine', start: 21, substitute_id: 'db-row', cue: '先沉肩再拉，肩胛收紧' }),
	E({ id: 'assisted-pullup', name: '辅助引体', kind: 'compound', muscle: 'back', load_type: 'machine', start: 35, rep_low: 6, rep_high: 10 }),
	E({ id: 'db-row', name: '单臂哑铃划船', kind: 'compound', muscle: 'back', load_type: 'dumbbell', start: 10, rest_sec: 90 }),
	E({ id: 'cable-row', name: '绳索坐姿划船', kind: 'compound', muscle: 'back', load_type: 'machine', start: 21 }),
	E({ id: 'back-ext', name: '山羊挺身', kind: 'lower_light', muscle: 'back', load_type: 'bodyweight', rep_low: 10, rep_high: 15, cue: '腰不适时跳过' }),
	// 胸
	E({ id: 'chest-press', name: '坐姿推胸机', kind: 'compound', muscle: 'chest', load_type: 'machine', start: 21, substitute_id: 'db-bench', cue: '左右同速，别耸肩憋气' }),
	E({ id: 'db-bench', name: '哑铃卧推', kind: 'compound', muscle: 'chest', load_type: 'dumbbell', start: 8 }),
	E({ id: 'incline-db', name: '上斜哑铃卧推', kind: 'compound', muscle: 'chest', load_type: 'dumbbell', start: 6 }),
	E({ id: 'pec-deck', name: '蝴蝶机夹胸', kind: 'isolation', muscle: 'chest', load_type: 'machine', start: 14 }),
	E({ id: 'pushup', name: '俯卧撑', kind: 'lower_light', muscle: 'chest', load_type: 'bodyweight', rep_low: 8, rep_high: 15 }),
	// 肩
	E({ id: 'shoulder-press', name: '器械肩推', kind: 'compound', muscle: 'shoulder', load_type: 'machine', start: 14, substitute_id: 'db-shoulder-press' }),
	E({ id: 'db-shoulder-press', name: '哑铃坐姿推举', kind: 'compound', muscle: 'shoulder', load_type: 'dumbbell', start: 6 }),
	E({ id: 'lateral-raise', name: '哑铃侧平举', kind: 'isolation', muscle: 'shoulder', load_type: 'dumbbell', start: 4, rep_low: 12, rep_high: 20 }),
	E({ id: 'reverse-fly', name: '反向飞鸟机', kind: 'isolation', muscle: 'shoulder', load_type: 'machine', start: 14 }),
	E({ id: 'face-pull', name: '绳索面拉', kind: 'isolation', muscle: 'shoulder', load_type: 'machine', start: 14, rep_low: 12, rep_high: 20 }),
	// 腿
	E({ id: 'leg-press', name: '腿举机', kind: 'compound', muscle: 'legs', load_type: 'machine', start: 35, rep_low: 10, rep_high: 15, substitute_id: 'goblet-squat', cue: '膝盖跟脚尖同向，不锁膝' }),
	E({ id: 'box-squat', name: '哑铃箱式深蹲', kind: 'lower_light', muscle: 'legs', load_type: 'dumbbell', start: 8, cue: '坐到箱上再起，腰背中立' }),
	E({ id: 'goblet-squat', name: '高脚杯深蹲', kind: 'compound', muscle: 'legs', load_type: 'dumbbell', start: 10, rep_low: 10, rep_high: 15 }),
	E({ id: 'leg-ext', name: '坐姿腿屈伸', kind: 'isolation', muscle: 'legs', load_type: 'machine', start: 21 }),
	E({ id: 'leg-curl', name: '俯卧/坐姿腿弯举', kind: 'isolation', muscle: 'legs', load_type: 'machine', start: 21 }),
	E({ id: 'split-squat', name: '哑铃分腿蹲', kind: 'compound', muscle: 'legs', load_type: 'dumbbell', start: 4, rep_low: 8, rep_high: 12, cue: '每侧计次' }),
	E({ id: 'calf-raise', name: '提踵', kind: 'isolation', muscle: 'legs', load_type: 'bodyweight', rep_low: 15, rep_high: 25 }),
	// 臀
	E({ id: 'glute-bridge', name: '臀桥', kind: 'lower_light', muscle: 'glutes', load_type: 'bodyweight', rep_low: 15, rep_high: 20, rest_sec: 60, cue: '臀部发力，不过伸腰' }),
	E({ id: 'hip-abduction', name: '坐姿髋外展', kind: 'isolation', muscle: 'glutes', load_type: 'machine', start: 21, rep_low: 12, rep_high: 20 }),
	E({ id: 'romanian-dl', name: '哑铃罗马尼亚硬拉', kind: 'compound', muscle: 'glutes', load_type: 'dumbbell', start: 6, paused: true, cue: '有人指导前暂停' }),
	// 手臂
	E({ id: 'oh-triceps', name: '颈后臂屈伸', kind: 'isolation', muscle: 'arms', load_type: 'dumbbell', start: 10 }),
	E({ id: 'triceps-pushdown', name: '绳索下压', kind: 'isolation', muscle: 'arms', load_type: 'machine', start: 14 }),
	E({ id: 'db-curl', name: '哑铃弯举', kind: 'isolation', muscle: 'arms', load_type: 'dumbbell', start: 5 }),
	E({ id: 'hammer-curl', name: '锤式弯举', kind: 'isolation', muscle: 'arms', load_type: 'dumbbell', start: 5 }),
	// 核心
	E({ id: 'dead-bug', name: '死虫', kind: 'core_timed', muscle: 'core', load_type: 'timed', cue: '腰贴地，慢呼吸' }),
	E({ id: 'plank', name: '平板支撑', kind: 'core_timed', muscle: 'core', load_type: 'timed', cue: '腰不适时换死虫' }),
	E({ id: 'side-plank', name: '侧桥', kind: 'core_timed', muscle: 'core', load_type: 'timed', rep_low: 15, rep_high: 30, cue: '每侧计时' }),
	// 有氧（按分钟记录，每次 1 组）
	E({ id: 'treadmill', name: '跑步机快走/慢跑', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', cue: '能说话但不能唱歌的强度' }),
	E({ id: 'bike', name: '动感单车/固定单车', kind: 'cardio', muscle: 'cardio', load_type: 'minutes' }),
	E({ id: 'elliptical', name: '椭圆机', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', cue: '对膝盖友好' }),
	E({ id: 'rower', name: '划船机', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', rep_low: 10, rep_high: 20, cue: '腿先发力，再后仰拉手' }),
	E({ id: 'stair-climber', name: '爬楼机', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', rep_low: 10, rep_high: 20 }),
	E({ id: 'jump-rope', name: '跳绳', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', rep_low: 5, rep_high: 15 }),
	E({ id: 'swim', name: '游泳', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', rep_low: 20, rep_high: 45 }),
	E({ id: 'frisbee', name: '飞盘', kind: 'cardio', muscle: 'cardio', load_type: 'minutes', rep_low: 30, rep_high: 90, cue: '记录实际上场分钟数，先热身再冲刺' })
];

export const SEED_TEMPLATES: Template[] = [
	{ id: 'A', name: 'A 课 · 下拉推胸', exercise_ids: ['lat-pulldown', 'chest-press', 'box-squat', 'glute-bridge', 'oh-triceps'] },
	{ id: 'B', name: 'B 课 · 划船肩推', exercise_ids: ['seated-row', 'shoulder-press', 'leg-press', 'db-curl', 'dead-bug'] }
];

export const MUSCLE_LABEL: Record<Muscle, string> = {
	back: '背', chest: '胸', shoulder: '肩', legs: '腿', glutes: '臀', arms: '手臂', core: '核心', cardio: '有氧'
};
export const KIND_LABEL: Record<ExerciseKind, string> = {
	compound: '复合', isolation: '孤立', lower_light: '轻负重/自重', core_timed: '计时', cardio: '有氧'
};
export const LOAD_LABEL: Record<LoadType, string> = {
	machine: '器械', dumbbell: '哑铃', bodyweight: '自重', timed: '计时', minutes: '分钟'
};
