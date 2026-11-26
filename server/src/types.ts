// API 契约类型：前后端单一事实来源（见 docs/03-backend-spec.md）

export type ISODate = string; // YYYY-MM-DD
/** 课程模板 id（用户自定义，如 A / B / 上肢日） */
export type Day = string;

export interface Template {
	id: string;
	name: string;
	exercise_ids: string[];
}

export interface BodyEntry {
	date: ISODate;
	weight_kg: number;
	body_fat_pct: number | null;
	skeletal_muscle_kg: number | null;
	note: string | null;
}

export interface ImportPreview {
	total: number;
	valid: number;
	conflicts: ISODate[];
	errors: { line: number; message: string }[];
}

export interface WeekPoint {
	week_start: ISODate; // 周一
	weight_kg: number;
	fat_kg: number | null;
	lean_kg: number | null;
	body_fat_pct: number | null;
	skeletal_muscle_kg: number | null;
}

export interface Dashboard {
	latest: BodyEntry | null;
	weeks: WeekPoint[];
	start: WeekPoint | null;
	current: WeekPoint | null;
	/** 减掉的体重中脂肪占比 0–1；体重未下降为 null */
	fat_loss_ratio: number | null;
	/** 近 4 周周均斜率，kg/周（负数=下降） */
	rate_kg_per_week: number | null;
	rate_pct_per_week: number | null;
	warnings: ('fast_loss' | 'muscle_drop')[];
}

export type ExerciseKind = 'compound' | 'isolation' | 'lower_light' | 'core_timed' | 'cardio';
export type Muscle = 'back' | 'chest' | 'shoulder' | 'legs' | 'glutes' | 'arms' | 'core' | 'cardio';

export type LoadType = 'machine' | 'dumbbell' | 'bodyweight' | 'timed' | 'minutes';

export interface Suggestion {
	load_kg: number | null;
	target_low: number;
	target_high: number;
	in_transition: boolean;
}

export interface Exercise {
	id: string;
	name: string;
	kind: ExerciseKind;
	muscle: Muscle;
	load_type: LoadType;
	load_steps: number[] | null;
	sets: number;
	rep_low: number;
	rep_high: number;
	rest_sec: number;
	substitute_id: string | null;
	paused: boolean;
	cue: string | null;
	progression: Suggestion & { miss_streak: number };
}

export interface TodayPlan {
	date: ISODate;
	day: Day;
	day_name: string;
	in_progress_workout_id: string | null;
	items: { position: number; exercise: Exercise }[];
	/** 今天是休息日（且没有进行中的训练） */
	is_rest_day: boolean;
	day_kind: 'train' | 'rest';
	next_training_date: ISODate | null;
}

export interface Schedule {
	weekdays: number[]; // 1=周一 … 7=周日
	overrides: { date: ISODate; kind: 'train' | 'rest'; template_id: string | null; note?: string | null }[];
}

export interface CalendarDay {
	date: ISODate;
	kind: 'train' | 'rest';
	template_id: string | null;
	template_name: string | null;
	is_past: boolean;
	is_today: boolean;
	/** 这一天是否有临时覆盖 */
	is_override: boolean;
	/** history=按真实训练记录回看；schedule=按周模式生成 */
	source: 'history' | 'schedule';
}

export interface Calendar {
	month: string;
	weekdays: number[];
	today: ISODate;
	next_training_date: ISODate | null;
	days: CalendarDay[];
}

export interface ReminderSettings {
	weight_reminder_at: string;
	workout_reminder_at: string;
	notify_enabled: boolean;
	subscriptions: number;
}

export interface SetLog {
	position: number;
	set_index: number;
	load_kg: number | null;
	reps: number;
	rpe: number | null;
	logged_at: string;
}

export interface WorkoutExercise {
	position: number;
	exercise_id: string;
	discomfort: boolean;
	skipped: boolean;
	note: string | null;
	/** 开始时的建议快照 */
	suggestion: Suggestion;
}

export interface Workout {
	id: string;
	date: ISODate;
	day: Day;
	status: 'in_progress' | 'finished' | 'abandoned';
	started_at: string;
	finished_at: string | null;
	exercises: WorkoutExercise[];
	sets: SetLog[];
}

export interface ProgressionChange {
	exercise_id: string;
	change: 'up' | 'hold' | 'down' | 'capped';
	from: Suggestion;
	to: Suggestion;
	reason: string;
}

export interface SetInput {
	position: number;
	set_index: number;
	load_kg: number | null;
	reps: number;
	rpe: number | null;
}
