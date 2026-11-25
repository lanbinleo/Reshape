// Mock 后端：数据存 localStorage，接口与 docs/03-backend-spec.md §4 一致
import { dashboard, parseCsv } from './compute';
import { progress } from './progression';
import { SEED_EXERCISES, SEED_TEMPLATES } from './seed';
import type { BodyEntry, Day, Exercise, ProgressionChange, SetInput, Template, TodayPlan, Workout } from './types';

const KEY = 'reshape-mock-v3';
const PASSWORD = 'reshape';

interface Override {
	date: string;
	kind: 'train' | 'rest';
	template_id: string | null;
}

interface DB {
	authed: boolean;
	body: Record<string, BodyEntry>;
	exercises: Exercise[];
	templates: Template[];
	workouts: Workout[];
	weekdays: number[];
	overrides: Record<string, Override>;
	settings: { weight_reminder_at: string; workout_reminder_at: string; notify_enabled: boolean };
}

const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => {
	const x = new Date(d + 'T00:00:00Z');
	x.setUTCDate(x.getUTCDate() + n);
	return x.toISOString().slice(0, 10);
};

// 生成半年假数据：82kg → ~76kg，体脂 26% → 22%，骨骼肌基本稳定
function fakeBody(): Record<string, BodyEntry> {
	const out: Record<string, BodyEntry> = {};
	let seed = 42;
	const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
	const end = today();
	for (let i = 180; i >= 1; i--) {
		if (i % 9 === 0) continue; // 偶尔漏称
		const t = (180 - i) / 180;
		const date = addDays(end, -i);
		const w = 82 - 6 * t + rnd() * 0.9;
		out[date] = {
			date,
			weight_kg: +w.toFixed(1),
			body_fat_pct: i % 13 === 0 ? null : +(26 - 4 * t + rnd() * 1.2).toFixed(1),
			skeletal_muscle_kg: i % 13 === 0 ? null : +(31.4 - 0.3 * t + rnd() * 0.4).toFixed(1),
			note: null
		};
	}
	return out;
}

function fresh(): DB {
	return {
		authed: false,
		body: fakeBody(),
		exercises: structuredClone(SEED_EXERCISES),
		templates: structuredClone(SEED_TEMPLATES),
		workouts: [],
		weekdays: [1, 3, 5],
		overrides: {},
		settings: { weight_reminder_at: '07:10', workout_reminder_at: '19:00', notify_enabled: false }
	};
}

function load(): DB {
	const raw = localStorage.getItem(KEY);
	if (raw) return JSON.parse(raw);
	const db = fresh();
	save(db);
	return db;
}
function save(db: DB) {
	localStorage.setItem(KEY, JSON.stringify(db));
}

export class ApiError extends Error {
	constructor(public status: number, public code: string, message: string) {
		super(message);
	}
}

const delay = () => new Promise((r) => setTimeout(r, 120));

async function tx<T>(fn: (db: DB) => T, auth = true): Promise<T> {
	await delay();
	const db = load();
	if (auth && !db.authed) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
	const r = fn(db);
	save(db);
	// 用 JSON 深拷贝而不是 structuredClone：调用方可能传进来 Svelte 的 $state 代理对象，
	// structuredClone 对 Proxy 会直接抛 DataCloneError
	return r === undefined ? r : (JSON.parse(JSON.stringify(r)) as T);
}

const isoWeekday = (d: string) => {
	const w = new Date(d + 'T00:00:00Z').getUTCDay();
	return w === 0 ? 7 : w;
};
const dayKind = (db: DB, d: string): 'train' | 'rest' =>
	db.overrides[d]?.kind ?? (db.weekdays.includes(isoWeekday(d)) ? 'train' : 'rest');
const nextTraining = (db: DB, from: string): string | null => {
	for (let i = 0; i < 60; i++) {
		const d = addDays(from, i);
		if (dayKind(db, d) === 'train') return d;
	}
	return null;
};

/** 按模板顺序轮换：上次完成的下一个 */
const nextDay = (db: DB): Day => {
	const last = [...db.workouts].reverse().find((w) => w.status === 'finished');
	const i = db.templates.findIndex((t) => t.id === last?.day);
	return db.templates[(i + 1) % db.templates.length]?.id ?? '';
};
const tpl = (db: DB, id: Day) => {
	const t = db.templates.find((x) => x.id === id);
	if (!t) throw new ApiError(404, 'NOT_FOUND', '课程不存在');
	return t;
};
const findW = (db: DB, id: string) => {
	const w = db.workouts.find((x) => x.id === id);
	if (!w) throw new ApiError(404, 'NOT_FOUND', '训练不存在');
	return w;
};
const exById = (db: DB, id: string) => db.exercises.find((e) => e.id === id)!;

export const mockApi = {
	login: (password: string) =>
		tx((db) => {
			if (password !== PASSWORD) throw new ApiError(401, 'BAD_PASSWORD', '密码错误');
			db.authed = true;
		}, false),
	logout: () => tx((db) => void (db.authed = false), false),
	me: () => tx(() => true),

	listBody: () => tx((db) => Object.values(db.body).sort((a, b) => a.date.localeCompare(b.date))),
	putBody: (e: BodyEntry) => tx((db) => (db.body[e.date] = e)),
	deleteBody: (date: string) => tx((db) => void delete db.body[date]),
	importBody: (csv: string, dryRun: boolean) =>
		tx((db) => {
			const { preview, rows } = parseCsv(csv, new Set(Object.keys(db.body)));
			if (!dryRun) for (const r of rows) db.body[r.date] = r;
			return preview;
		}),
	dashboard: () => tx((db) => dashboard(Object.values(db.body).filter((e) => e.date <= today()))),

	exercises: () => tx((db) => db.exercises),
	patchExercise: (id: string, patch: Partial<Exercise>) => tx((db) => Object.assign(exById(db, id), patch)),
	createExercise: (e: Exercise) =>
		tx((db) => {
			if (db.exercises.some((x) => x.id === e.id)) throw new ApiError(409, 'CONFLICT', '动作 id 已存在');
			db.exercises.push(e);
			return e;
		}),
	deleteExercise: (id: string) =>
		tx((db) => {
			if (db.templates.some((t) => t.exercise_ids.includes(id))) throw new ApiError(409, 'IN_USE', '动作还在课程里，先移出');
			db.exercises = db.exercises.filter((x) => x.id !== id);
		}),

	templates: () => tx((db) => db.templates),
	/** 整体替换课程列表（顺序即轮换顺序） */
	saveTemplates: (list: Template[]) =>
		tx((db) => {
			for (const t of list) for (const id of t.exercise_ids) exById(db, id) ?? (() => { throw new ApiError(400, 'VALIDATION', `未知动作 ${id}`); })();
			db.templates = list;
			return list;
		}),

	/** day 不传时按轮换给出推荐；休息日返回空计划 */
	today: (day?: Day) =>
		tx((db): TodayPlan => {
			const inProg = db.workouts.find((w) => w.status === 'in_progress');
			const t0 = today();
			const kind = dayKind(db, t0);
			const rest = kind === 'rest' && !inProg;
			if (day && !db.templates.some((t) => t.id === day)) throw new ApiError(404, 'NOT_FOUND', '课程不存在');
			const d = inProg?.day ?? day ?? nextDay(db);
			const t = rest ? undefined : db.templates.find((x) => x.id === d);
			return {
				date: t0,
				day: rest ? '' : d,
				day_name: rest ? '休息日' : (t?.name ?? '无课程'),
				in_progress_workout_id: inProg?.id ?? null,
				items: rest ? [] : (t?.exercise_ids ?? []).map((id, i) => ({ position: i + 1, exercise: exById(db, id) })),
				is_rest_day: rest,
				day_kind: kind,
				next_training_date: rest ? nextTraining(db, t0) : nextTraining(db, addDays(t0, 1))
			};
		}),
	startWorkout: (day: Day) =>
		tx((db) => {
			if (db.workouts.some((w) => w.status === 'in_progress')) throw new ApiError(409, 'CONFLICT', '已有进行中的训练');
			const tpl0 = tpl(db, day);
			if (!tpl0.exercise_ids.length) throw new ApiError(400, 'VALIDATION', '这门课还没有动作');
			if (dayKind(db, today()) === 'rest') db.overrides[today()] = { date: today(), kind: 'train', template_id: day };
			const w: Workout = {
				id: crypto.randomUUID(),
				date: today(),
				day,
				status: 'in_progress',
				started_at: new Date().toISOString(),
				finished_at: null,
				exercises: tpl(db, day).exercise_ids.map((id, i) => {
					const { miss_streak, ...suggestion } = exById(db, id).progression;
					return { position: i + 1, exercise_id: id, discomfort: false, skipped: false, note: null, suggestion };
				}),
				sets: []
			};
			db.workouts.push(w);
			return w;
		}),
	listWorkouts: (limit?: number) => tx((db) => (limit ? [...db.workouts].reverse().slice(0, limit) : [...db.workouts].reverse())),
	getWorkout: (id: string) => tx((db) => findW(db, id)),
	putSet: (id: string, s: SetInput) =>
		tx((db) => {
			const w = findW(db, id);
			w.sets = w.sets.filter((x) => !(x.position === s.position && x.set_index === s.set_index));
			w.sets.push({ ...s, logged_at: new Date().toISOString() });
			return w;
		}),
	deleteSet: (id: string, position: number, setIndex: number) =>
		tx((db) => {
			const w = findW(db, id);
			w.sets = w.sets.filter((x) => !(x.position === position && x.set_index === setIndex));
			return w;
		}),
	patchWorkoutExercise: (id: string, position: number, patch: { discomfort?: boolean; skipped?: boolean; note?: string; exercise_id?: string }) =>
		tx((db) => {
			const w = findW(db, id);
			const we = w.exercises.find((x) => x.position === position)!;
			Object.assign(we, patch);
			if (patch.exercise_id) {
				const { miss_streak, ...sug } = exById(db, patch.exercise_id).progression;
				we.suggestion = sug;
				w.sets = w.sets.filter((x) => x.position !== position);
			}
			return w;
		}),
	finishWorkout: (id: string) =>
		tx((db) => {
			const w = findW(db, id);
			const changes: ProgressionChange[] = [];
			if (w.status === 'in_progress') {
				for (const we of w.exercises) {
					if (we.skipped) continue;
					const ex = exById(db, we.exercise_id);
					const r = progress(ex, ex.progression, w.sets.filter((s) => s.position === we.position), we.discomfort);
					ex.progression = r.next;
					changes.push(r.change);
				}
				w.status = 'finished';
				w.finished_at = new Date().toISOString();
				(w as Workout & { changes?: ProgressionChange[] }).changes = changes;
			}
			return { workout: w, changes: (w as Workout & { changes?: ProgressionChange[] }).changes ?? changes };
		}),
	abandonWorkout: (id: string) => tx((db) => void (findW(db, id).status = 'abandoned')),

	// —— 日程
	schedule: () => tx((db) => ({ weekdays: [...db.weekdays].sort((a, b) => a - b), overrides: Object.values(db.overrides) })),
	saveSchedule: (s: { weekdays: number[]; overrides: Override[] }) =>
		tx((db) => {
			const wd = [...new Set(s.weekdays)].sort((a, b) => a - b);
			if (!wd.length) throw new ApiError(400, 'VALIDATION', '至少要选一天训练');
			for (const o of s.overrides) {
				if (!/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw new ApiError(400, 'VALIDATION', `日期无效：${o.date}`);
				if (o.kind === 'train' && o.template_id && !db.templates.some((t) => t.id === o.template_id)) throw new ApiError(400, 'VALIDATION', '未知课程');
			}
			db.weekdays = wd;
			db.overrides = Object.fromEntries(s.overrides.map((o) => [o.date, o]));
			return { weekdays: wd, overrides: Object.values(db.overrides) };
		}),
	calendar: (month?: string) =>
		tx((db) => {
			const m = month ?? today().slice(0, 7);
			const mm = Number(m.slice(5));
			if (!/^\d{4}-\d{2}$/.test(m) || !(mm >= 1 && mm <= 12)) throw new ApiError(400, 'VALIDATION', 'month 格式应为 YYYY-MM');
			const [y, mo] = m.split('-').map(Number);
			const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
			const t = today();
			return {
				month: m,
				weekdays: db.weekdays,
				today: t,
				next_training_date: nextTraining(db, t),
				days: Array.from({ length: n }, (_, i) => {
					const date = `${m}-${String(i + 1).padStart(2, '0')}`;
					const isPast = date < t;
					if (isPast) {
						const w = db.workouts.find((x) => x.status === 'finished' && x.date === date);
						return {
							date,
							kind: (w ? 'train' : 'rest') as 'train' | 'rest',
							template_id: w?.day ?? null,
							template_name: w ? (db.templates.find((x) => x.id === w.day)?.name ?? null) : null,
							is_past: true,
							is_today: false,
							is_override: false,
							source: 'history' as const
						};
					}
					const tid = db.overrides[date]?.kind === 'train' ? db.overrides[date].template_id : null;
					return {
						date,
						kind: dayKind(db, date),
						template_id: tid,
						template_name: tid ? (db.templates.find((x) => x.id === tid)?.name ?? null) : null,
						is_past: false,
						is_today: date === t,
						is_override: !!db.overrides[date],
						source: 'schedule' as const
					};
				})
			};
		}),

	// —— 提醒设置
	settings: () => tx((db) => ({ ...db.settings, subscriptions: 0 })),
	saveSettings: (p: Partial<{ weight_reminder_at: string; workout_reminder_at: string; notify_enabled: boolean }>) =>
		tx((db) => {
			db.settings = { ...db.settings, ...p };
			return { ...db.settings, subscriptions: 0 };
		}),
	pushKey: () => tx(() => ({ public_key: 'mock-public-key' })),
	subscribePush: (_sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
		tx(() => ({ ok: true, subscriptions: 0 })),
	unsubscribePush: (_endpoint: string) => tx<void>(() => undefined),
	testPush: async (): Promise<{ sent: number; removed: number }> => {
		throw new ApiError(400, 'NO_SUBSCRIBER', 'mock 模式不会真的发通知');
	},

	/** 仅 mock：重置所有数据 */
	reset: () => {
		localStorage.removeItem(KEY);
	}
};

export type Api = typeof mockApi;
