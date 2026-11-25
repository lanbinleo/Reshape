// 运行时配置（全部来自环境变量，见 docs/04-runbook.md）
const env = (k: string, d?: string) => (process.env[k] ?? d) as string;

export const PORT = Number(env('PORT', '3000'));
export const HOST = env('HOST', '0.0.0.0');
/** 业务时区：date 字段一律按这个时区取本地日期 */
export const TZ_APP = env('TZ_APP', 'Asia/Shanghai');
export const DB_PATH = env('RESHAPE_DB', '/data/reshape.db');
export const INSECURE_COOKIE = env('RESHAPE_INSECURE_COOKIE', '0') === '1';
export const PASSWORD_HASH = env('RESHAPE_PASSWORD_HASH', '');
export const PUBLIC_DIR = env('RESHAPE_PUBLIC', './public');
/** 会话有效期与滑动续期阈值（天） */
export const SESSION_DAYS = 30;
export const SESSION_SLIDE_DAYS = 15;

/** 是否信任反代传来的 X-Forwarded-For（默认不信，防止伪造 IP 绕过登录限速） */
export const TRUST_PROXY = env('RESHAPE_TRUST_PROXY', '0') === '1';
