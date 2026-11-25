// 训练日程判定（docs/05-schedule-notify.md §4）。纯函数，便于单测
import type { ISODate } from '../types.ts';

export type DayKind = 'train' | 'rest';
export interface Override {
	date: ISODate;
	kind: DayKind;
	template_id: string | null;
	note?: string | null;
}

/** ISO 星期：周一=1 … 周日=7 */
export function isoWeekday(date: ISODate): number {
	const d = new Date(date + 'T00:00:00Z').getUTCDay();
	return d === 0 ? 7 : d;
}

export function shiftDate(date: ISODate, days: number): ISODate {
	const d = new Date(date + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** 某天是训练日还是休息日；override 优先于周模式 */
export function dayKind(date: ISODate, weekdays: number[], overrides: Map<ISODate, Override>): DayKind {
	const o = overrides.get(date);
	if (o) return o.kind;
	return weekdays.includes(isoWeekday(date)) ? 'train' : 'rest';
}

/** 某天用哪门课：覆盖指定优先，否则 null（由调用方按轮换决定） */
export function overrideTemplate(date: ISODate, overrides: Map<ISODate, Override>): string | null {
	const o = overrides.get(date);
	return o?.kind === 'train' ? (o.template_id ?? null) : null;
}

/** 从某天（含当天）起最近的一个训练日 */
export function nextTrainingDate(from: ISODate, weekdays: number[], overrides: Map<ISODate, Override>, lookAhead = 60): ISODate | null {
	for (let i = 0; i < lookAhead; i++) {
		const d = shiftDate(from, i);
		if (dayKind(d, weekdays, overrides) === 'train') return d;
	}
	return null;
}

/** 某月的日历：每天是训练还是休息 */
export function monthDays(month: string, weekdays: number[], overrides: Map<ISODate, Override>) {
	const [y, m] = month.split('-').map(Number);
	if (!y || !m) return [];
	const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return Array.from({ length: days }, (_, i) => {
		const date = `${month}-${String(i + 1).padStart(2, '0')}`;
		return { date, kind: dayKind(date, weekdays, overrides), override: overrides.get(date) ?? null };
	});
}
