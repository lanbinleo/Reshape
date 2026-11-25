// 鉴权：argon2id 密码、会话（库中只存 sha256）、登录限速
import { createHash, randomBytes } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';
import { getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { INSECURE_COOKIE, PASSWORD_HASH, SESSION_DAYS, SESSION_SLIDE_DAYS, TRUST_PROXY } from './config.ts';
import { nowISO } from './lib/time.ts';
import { ApiError, unauthorized } from './lib/errors.ts';

export const COOKIE = 'rs_session';
const DAY = 86_400_000;

export async function hashPassword(password: string): Promise<string> {
	return argon2id({
		password,
		salt: new Uint8Array(randomBytes(16)),
		parallelism: 1,
		iterations: 3,
		memorySize: 65536,
		hashLength: 32,
		outputType: 'encoded'
	});
}

export async function verifyPassword(password: string): Promise<boolean> {
	// 每次读环境变量：便于测试与容器内热更新，不依赖模块加载顺序
	const hash = process.env.RESHAPE_PASSWORD_HASH ?? PASSWORD_HASH;
	if (!hash) throw new ApiError(503, 'NOT_CONFIGURED', '服务端未配置密码（RESHAPE_PASSWORD_HASH）');
	try {
		return await argon2Verify({ password, hash });
	} catch {
		return false;
	}
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface SessionInfo {
	token: string;
	expires_at: string;
}

export function createSession(db: DatabaseSync, userAgent: string | null): SessionInfo {
	const token = randomBytes(32).toString('base64url');
	const now = Date.now();
	const expires = new Date(now + SESSION_DAYS * DAY).toISOString();
	db.prepare('INSERT INTO session (id_hash, created_at, expires_at, user_agent) VALUES (?,?,?,?)').run(
		sha256(token),
		new Date(now).toISOString(),
		expires,
		userAgent
	);
	return { token, expires_at: expires };
}

export function destroySession(db: DatabaseSync, token: string) {
	db.prepare('DELETE FROM session WHERE id_hash = ?').run(sha256(token));
}

/** 校验会话；快过期时滑动续期（同时要重发浏览器 cookie，见 authMiddleware） */
export function lookupSession(db: DatabaseSync, token: string): { hash: string; renewed: boolean } | null {
	const hash = sha256(token);
	const row = db.prepare('SELECT id_hash, expires_at FROM session WHERE id_hash = ?').get(hash) as
		| { id_hash: string; expires_at: string }
		| undefined;
	if (!row) return null;
	const left = Date.parse(row.expires_at) - Date.now();
	if (left <= 0) {
		db.prepare('DELETE FROM session WHERE id_hash = ?').run(hash);
		return null;
	}
	let renewed = false;
	if (left < SESSION_SLIDE_DAYS * DAY) {
		db.prepare('UPDATE session SET expires_at = ? WHERE id_hash = ?').run(new Date(Date.now() + SESSION_DAYS * DAY).toISOString(), hash);
		renewed = true;
	}
	return { hash, renewed };
}

export function sessionCookie(token: string, maxAgeSec = SESSION_DAYS * 86400) {
	return {
		name: COOKIE,
		value: token,
		opts: {
			httpOnly: true,
			secure: !INSECURE_COOKIE,
			sameSite: 'Lax' as const,
			path: '/',
			maxAge: maxAgeSec
		}
	};
}

export function authMiddleware(db: DatabaseSync): MiddlewareHandler {
	return async (c, next) => {
		const token = getCookie(c, COOKIE);
		const s = token ? lookupSession(db, token) : null;
		if (!token || !s) throw unauthorized();
		// 续期后把 cookie 一起续上，否则浏览器到原 Max-Age 仍会掉线
		if (s.renewed) {
			const { name, value, opts } = sessionCookie(token);
			setCookie(c, name, value, opts);
		}
		await next();
	};
}

// —— 登录限速：同 IP 15 分钟内 5 次失败 → 锁 15 分钟（内存实现，单实例足够）
const WINDOW = 15 * 60_000;
const MAX_FAILS = 5;
const fails = new Map<string, { n: number; until: number }>();

/**
 * 客户端 IP：默认取 TCP 连接地址，避免伪造 X-Forwarded-For 绕过登录限速。
 * 只有在可信反代后面（RESHAPE_TRUST_PROXY=1）才采信代理头。
 */
export function clientIp(c: Context): string {
	if (TRUST_PROXY) {
		const real = c.req.header('x-real-ip');
		if (real) return real.trim();
		const xff = c.req.header('x-forwarded-for');
		if (xff) {
			const parts = xff.split(',').map((x) => x.trim()).filter(Boolean);
			// 取最右一跳：那是我们信任的反代追加的地址，最左侧可被客户端伪造
			if (parts.length) return parts[parts.length - 1]!;
		}
	}
	try {
		return getConnInfo(c).remote.address ?? 'unknown';
	} catch {
		return 'unknown';
	}
}

export function assertNotLocked(ip: string) {
	const rec = fails.get(ip);
	if (!rec) return;
	if (Date.now() > rec.until) return void fails.delete(ip);
	if (rec.n >= MAX_FAILS) {
		const mins = Math.ceil((rec.until - Date.now()) / 60_000);
		throw new ApiError(429, 'TOO_MANY_REQUESTS', `尝试次数过多，请 ${mins} 分钟后再试`);
	}
}

export function noteFail(ip: string) {
	const now = Date.now();
	const rec = fails.get(ip);
	if (!rec || now > rec.until) {
		fails.set(ip, { n: 1, until: now + WINDOW });
		return;
	}
	rec.n += 1;
	// 触发阈值时从现在起重新计 15 分钟，而不是从第一次失败算
	if (rec.n === MAX_FAILS) rec.until = now + WINDOW;
	if (fails.size > 10_000) {
		for (const [k, v] of fails) if (v.until < now) fails.delete(k);
	}
}

export function noteSuccess(ip: string) {
	fails.delete(ip);
}
