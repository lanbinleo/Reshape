// 错误类型与 HTTP 映射。统一错误体：{ error: { code, message, details? } }
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

export class ApiError extends Error {
	status: number;
	code: string;
	details?: unknown;
	// 注意：不能用 TS 参数属性，Node 的 type-stripping 不支持
	constructor(status: number, code: string, message: string, details?: unknown) {
		super(message);
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

export const notFound = (what = '资源') => new ApiError(404, 'NOT_FOUND', `${what}不存在`);
export const badRequest = (message: string, details?: unknown) => new ApiError(400, 'VALIDATION', message, details);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const unauthorized = (message = '未登录') => new ApiError(401, 'UNAUTHORIZED', message);

export function errorResponse(c: Context, err: unknown) {
	if (err instanceof ApiError) {
		return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
	}
	if (err instanceof HTTPException) {
		return c.json({ error: { code: 'HTTP', message: err.message } }, err.status);
	}
	// SQLite 约束冲突（外键/唯一/检查）属于客户端可理解的错误，不当作 500
	const msg = err instanceof Error ? err.message : '';
	if (/FOREIGN KEY constraint failed|UNIQUE constraint failed|CHECK constraint failed/i.test(msg)) {
		return c.json({ error: { code: 'CONSTRAINT', message: '违反数据约束（可能仍被其它记录引用）' } }, 409);
	}
	// 未预期错误：日志留栈，对外不泄露细节
	console.error('[unhandled]', err);
	return c.json({ error: { code: 'INTERNAL', message: '服务器内部错误' } }, 500);
}
