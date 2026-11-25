// 统一把 API 异常转成可展示的中文提示；401 直接回登录页
import { goto } from '$app/navigation';
import { ApiError } from '#lib/api';

export function errorText(e: unknown): string {
	if (e instanceof ApiError) {
		if (e.status === 401) {
			goto('/login');
			return '登录已过期，请重新登录';
		}
		if (e.status === 409 && e.code === 'CONFLICT') return '已有一场训练没结束，先去训练页处理';
		return e.message || '请求失败';
	}
	if (e instanceof TypeError) return '连不上服务器，检查网络后重试';
	return (e as Error)?.message || '出错了，请重试';
}
