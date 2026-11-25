// 应用组装：中间件、鉴权、API 路由、静态托管（SPA）
import { Hono } from 'hono';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
	assertNotLocked,
	authMiddleware,
	clientIp,
	createSession,
	destroySession,
	noteFail,
	noteSuccess,
	sessionCookie,
	verifyPassword,
	COOKIE
} from './auth.ts';
import { PUBLIC_DIR } from './config.ts';
import { errorResponse } from './lib/errors.ts';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyRoutes } from './routes/body.ts';
import { exerciseRoutes } from './routes/exercises.ts';
import { workoutRoutes } from './routes/workouts.ts';
import { scheduleRoutes } from './routes/schedule.ts';
import { settingsRoutes } from './routes/settings.ts';

const CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"font-src 'self'",
	"connect-src 'self'",
	"base-uri 'none'",
	"form-action 'self'",
	"frame-ancestors 'none'"
].join('; ');

export function createApp(db: DatabaseSync) {
	const app = new Hono();

	app.onError((err, c) => errorResponse(c, err));

	app.use('*', async (c, next) => {
		await next();
		c.header('X-Content-Type-Options', 'nosniff');
		c.header('Referrer-Policy', 'same-origin');
		c.header('X-Frame-Options', 'DENY');
		if ((c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '')) === 'https') {
			c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
		}
		// 页面（HTML）的 CSP 由 SvelteKit 生成的 meta 标签负责（含内联脚本 hash）；
		// 这里只给 API 响应补一份，避免两套策略取交集
		if (c.req.path.startsWith('/api/')) {
			c.header('Content-Security-Policy', CSP);
			c.header('Cache-Control', 'no-store');
		}
	});

	// 请求体上限：登录接口最严，其余 API 1MB（CSV 导入自己再按字节复核）
	const tooLarge = (c: any) => c.json({ error: { code: 'TOO_LARGE', message: '请求体过大' } }, 413);
	app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge }));
	app.use('/api/auth/login', bodyLimit({ maxSize: 10 * 1024, onError: tooLarge }));

	// CSRF：同源检查（有 Origin 时必须与请求 Host 一致）
	app.use('/api/*', async (c, next) => {
		if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
			const origin = c.req.header('origin');
			if (origin) {
				const host = c.req.header('host');
				const proto = c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '');
				let ok = false;
				try {
					const u = new URL(origin);
					ok = u.host === host && u.protocol === `${proto}:`;
				} catch {
					ok = false;
				}
				if (!ok) return c.json({ error: { code: 'CSRF', message: '跨站请求被拒绝' } }, 403);
			}
		}
		await next();
	});

	app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

	// —— 鉴权
	app.post('/api/auth/login', async (c) => {
		const ip = clientIp(c);
		assertNotLocked(ip);
		const parsed = z.object({ password: z.string().min(1).max(200) }).safeParse(await c.req.json().catch(() => ({})));
		if (!parsed.success) return c.json({ error: { code: 'VALIDATION', message: '缺少密码' } }, 400);
		if (!(await verifyPassword(parsed.data.password))) {
			noteFail(ip);
			return c.json({ error: { code: 'BAD_PASSWORD', message: '密码错误' } }, 401);
		}
		noteSuccess(ip);
		const s = createSession(db, c.req.header('user-agent') ?? null);
		const { name, value, opts } = sessionCookie(s.token);
		setCookie(c, name, value, opts);
		return c.body(null, 204);
	});

	app.post('/api/auth/logout', (c) => {
		const token = getCookie(c, COOKIE);
		if (token) destroySession(db, token);
		deleteCookie(c, COOKIE, { path: '/' });
		return c.body(null, 204);
	});

	// 其余 /api 全部需要会话
	app.use('/api/*', authMiddleware(db));
	app.get('/api/auth/me', (c) => c.body(null, 204));

	app.route('/api', bodyRoutes(db));
	app.route('/api', exerciseRoutes(db));
	app.route('/api', workoutRoutes(db));
	app.route('/api', scheduleRoutes(db).routes);
	app.route('/api', settingsRoutes(db));
	// 未命中的 API 路径返回 JSON 404，不要落到静态托管去返回 index.html
	app.all('/api/*', (c) => c.json({ error: { code: 'NOT_FOUND', message: '接口不存在' } }, 404));

	// —— 静态资源（前端构建产物），未命中的路径回落 index.html
	const root = resolve(PUBLIC_DIR);
	if (existsSync(join(root, 'index.html'))) {
		app.use('*', async (c, next) => {
			await next();
			if (c.res.status === 200 && c.req.path.startsWith('/_app/')) c.header('Cache-Control', 'public, max-age=31536000, immutable');
			else if (c.res.headers.get('content-type')?.includes('text/html')) c.header('Cache-Control', 'no-cache');
		});
		app.use('*', serveStatic({ root }));
		app.get('*', serveStatic({ root, path: 'index.html' }));
	} else {
		app.get('/', (c) => c.text('前端未构建：请先 pnpm --dir web build，或设置 RESHAPE_PUBLIC 指向构建目录。'));
	}

	return app;
}
