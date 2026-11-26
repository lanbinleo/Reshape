// 真实后端客户端：与 mockApi 同签名（docs/03-backend-spec.md §4）
import type { Api } from './mock';
import { ApiError } from './mock';

async function req<T>(method: string, path: string, body?: unknown, type = 'application/json'): Promise<T> {
	// 只有 fetch 本身失败才算「连不上服务器」；其他 TypeError（如推送订阅失败）保留原始信息
	const res = await fetch('/api' + path, {
		method,
		credentials: 'same-origin',
		headers: body === undefined ? {} : { 'Content-Type': type },
		body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : (body as string)
	}).catch(() => {
		throw new ApiError(0, 'NETWORK', '连不上服务器，检查网络后重试');
	});
	if (!res.ok) {
		const j = await res.json().catch(() => null);
		throw new ApiError(res.status, j?.error?.code ?? 'HTTP', j?.error?.message ?? res.statusText);
	}
	return (res.status === 204 ? undefined : await res.json()) as T;
}

export const realApi: Api = {
	login: (password) => req('POST', '/auth/login', { password }),
	logout: () => req('POST', '/auth/logout'),
	me: () => req<void>('GET', '/auth/me').then(() => true),
	listBody: () => req('GET', '/body'),
	putBody: (e) => req('PUT', `/body/${e.date}`, e),
	deleteBody: (d) => req('DELETE', `/body/${d}`),
	importBody: (csv, dry) => req('POST', `/body/import${dry ? '?dry_run=1' : ''}`, csv, 'text/csv'),
	dashboard: () => req('GET', '/dashboard'),
	exercises: () => req('GET', '/exercises'),
	patchExercise: (id, p) => req('PATCH', `/exercises/${id}`, p),
	createExercise: (e) => req('POST', '/exercises', e),
	deleteExercise: (id) => req('DELETE', `/exercises/${id}`),
	templates: () => req('GET', '/templates'),
	saveTemplates: (l) => req('PUT', '/templates', l),
	today: (day) => req('GET', `/today${day ? '?day=' + encodeURIComponent(day) : ''}`),
	startWorkout: (day) => req('POST', '/workouts', { day }),
	listWorkouts: (limit?: number) => req('GET', `/workouts${limit !== undefined ? '?limit=' + limit : ''}`),
	getWorkout: (id) => req('GET', `/workouts/${id}`),
	putSet: (id, s) => req('PUT', `/workouts/${id}/sets`, s),
	deleteSet: (id, p, i) => req('DELETE', `/workouts/${id}/sets/${p}/${i}`),
	patchWorkoutExercise: (id, p, patch) => req('PATCH', `/workouts/${id}/exercises/${p}`, patch),
	finishWorkout: (id) => req('POST', `/workouts/${id}/finish`),
	schedule: () => req('GET', '/schedule'),
	saveSchedule: (s) => req('PUT', '/schedule', s),
	calendar: (month) => req('GET', `/calendar${month ? '?month=' + month : ''}`),
	settings: () => req('GET', '/settings'),
	saveSettings: (p) => req('PUT', '/settings', p),
	pushKey: () => req('GET', '/push/key'),
	subscribePush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
		req<{ ok: boolean; subscriptions: number }>('POST', '/push/subscribe', sub),
	unsubscribePush: (endpoint: string) => req<void>('DELETE', '/push/subscribe', { endpoint }),
	testPush: () => req<{ sent: number; removed: number }>('POST', '/push/test'),
	abandonWorkout: (id) => req('POST', `/workouts/${id}/abandon`),
	reset: () => {}
};
