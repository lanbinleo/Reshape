// 业务日期：按 TZ_APP 取本地日期（不能用 UTC，否则凌晨记录会串天）
import { TZ_APP } from '../config.ts';

const fmt = new Intl.DateTimeFormat('en-CA', {
	timeZone: TZ_APP,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/** YYYY-MM-DD（业务时区的今天） */
export function today(): string {
	return fmt.format(new Date());
}

/** 严格校验真实存在的日历日期（Date.parse 会把 2026-02-30 归一化成 3 月） */
export function isISODate(s: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(s + 'T00:00:00Z');
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 是否晚于业务时区的今天 */
export function isFuture(s: string): boolean {
	return s > today();
}

export const nowISO = () => new Date().toISOString();
