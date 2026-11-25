// 页头用的日期与问候语（固定东八区）
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const cn = () => new Date(Date.now() + 8 * 3600e3);

export function greeting(): string {
	const h = cn().getUTCHours();
	if (h < 5) return '夜深了';
	if (h < 11) return '早上好';
	if (h < 13) return '中午好';
	if (h < 18) return '下午好';
	return '晚上好';
}

/** 2026-11-25 → 11月25日 周三；不传则为今天 */
export function niceDate(iso?: string): string {
	const d = iso ? new Date(iso + 'T00:00:00Z') : cn();
	return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEK[d.getUTCDay()]}`;
}
