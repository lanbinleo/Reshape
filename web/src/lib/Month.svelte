<script lang="ts">
	import type { Calendar, CalendarDay } from '#lib/api';

	let { cal, onpick }: { cal: Calendar; onpick: (d: CalendarDay) => void } = $props();

	// 月初是周几（周一=0）
	const lead = $derived(cal.days.length ? (new Date(cal.days[0].date + 'T00:00:00Z').getUTCDay() + 6) % 7 : 0);
	const cells = $derived([...Array(lead).fill(null), ...cal.days]);
</script>

<div class="grid head">
	{#each ['一', '二', '三', '四', '五', '六', '日'] as w}<div class="wd">{w}</div>{/each}
</div>
<div class="grid days">
	{#each cells as d}
		{#if d}
			<button
				class="cell"
				class:train={d.kind === 'train'}
				class:rest={d.kind === 'rest'}
				class:past={d.is_past}
				class:today={d.is_today}
				disabled={d.is_past}
				onclick={() => !d.is_past && onpick(d)}
				aria-current={d.is_today ? 'date' : undefined}
				aria-label={`${d.date} ${d.kind === 'train' ? '训练日' : '休息日'}${d.template_name ? '，' + d.template_name : ''}${d.is_override ? '，已临时调整' : ''}${d.is_past ? '，已过去（按记录）' : ''}${d.is_today ? '，今天' : ''}`}
			>
				<span class="num">{+d.date.slice(8)}</span>
				{#if d.kind === 'train'}<span class="mark"></span>{/if}
			</button>
		{:else}
			<div></div>
		{/if}
	{/each}
</div>

<style>
	.grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; }
	.head { margin-bottom: 8px; }
	.wd { text-align: center; font-size: 12px; color: var(--muted); padding-bottom: 2px; }
	.cell {
		aspect-ratio: 1 / 1.06; min-height: 44px; border-radius: 14px; border: 1px solid var(--line); background: var(--card);
		display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
		font-variant-numeric: tabular-nums; color: var(--ink); position: relative;
	}
	.cell.train { background: var(--green-soft); border-color: #cdeec4; }
	.cell.past { color: var(--muted); background: var(--soft); border-color: transparent; cursor: default; }
	.cell:disabled { pointer-events: none; }
	.cell.today { box-shadow: inset 0 0 0 2px var(--ink); }
	.num { font-size: 15px; }
	.mark { width: 5px; height: 5px; border-radius: 50%; background: var(--green-ink); }
	.cell.rest .mark { display: none; }
</style>
