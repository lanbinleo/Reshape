<script lang="ts">
	// 交互折线图：Y 轴刻度、手指/鼠标拖动查看数值、面积渐变、入场描线动画
	interface P { x: number; y: number }
	let {
		line,
		dots = [],
		color = 'var(--ink)',
		height = 200,
		unit = '',
		digits = 1,
		goal = null
	}: { line: P[]; dots?: P[]; color?: string; height?: number; unit?: string; digits?: number; goal?: number | null } = $props();

	let width = $state(0);
	let hover = $state<number | null>(null);
	const L = 40, R = 12, T = 16, B = 26;
	const uid = 'g' + Math.random().toString(36).slice(2, 8);

	const all = $derived([...line, ...dots, ...(goal != null ? [{ x: line[0]?.x ?? 0, y: goal }] : [])]);
	const xmin = $derived(Math.min(...all.map((p) => p.x)));
	const xmax = $derived(Math.max(...all.map((p) => p.x)));
	// Y 轴取"好看"的刻度
	const ticks = $derived.by(() => {
		const lo = Math.min(...all.map((p) => p.y)), hi = Math.max(...all.map((p) => p.y));
		const span = hi - lo || 1;
		const raw = span / 3;
		const mag = 10 ** Math.floor(Math.log10(raw));
		const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
		const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
		const out: number[] = [];
		for (let v = a; v <= b + 1e-9; v += step) out.push(+v.toFixed(6));
		return out;
	});
	const ymin = $derived(ticks[0]);
	const ymax = $derived(ticks.at(-1)!);
	const sx = (x: number) => L + ((x - xmin) / (xmax - xmin || 1)) * (width - L - R);
	const sy = (y: number) => T + (1 - (y - ymin) / (ymax - ymin || 1)) * (height - T - B);

	const path = $derived(line.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(''));
	const area = $derived(line.length ? `${path}L${sx(line.at(-1)!.x)},${height - B}L${sx(line[0].x)},${height - B}Z` : '');
	// 底部时间轴：从起点所在月开始按月打点；跨度长时抽稀到最多 8 个，避免标签叠成一团
	const months = $derived.by(() => {
		const spanDays = (xmax - xmin) / 86_400_000;
		// 跨度超过一年半就带上年份，避免多个「5月」分不清
		const label = (t: number) => {
			const d = new Date(t);
			const m = d.getUTCMonth() + 1;
			return spanDays > 540 ? `${String(d.getUTCFullYear()).slice(2)}/${m}` : `${m}月`;
		};
		const out: { x: number; t: string }[] = [];
		const d = new Date(xmin);
		d.setUTCDate(1);
		for (let i = 0; i < 240; i++) {
			d.setUTCMonth(d.getUTCMonth() + 1);
			if (d.getTime() > xmax) break;
			out.push({ x: d.getTime(), t: label(d.getTime()) });
		}
		// 区间里一个整月都没有，或第一个整月离左端太远，就在起点补一个
		if (!out.length || out[0].x - xmin > (xmax - xmin) * 0.2) out.unshift({ x: xmin, t: label(xmin) });
		if (out.length <= 1) return out;
		const step = Math.ceil(out.length / 8);
		return out.filter((_, i) => i % step === 0);
	});

	function move(e: PointerEvent) {
		const r = (e.currentTarget as SVGElement).getBoundingClientRect();
		const px = e.clientX - r.left;
		let best = 0, bd = Infinity;
		line.forEach((p, i) => { const d = Math.abs(sx(p.x) - px); if (d < bd) { bd = d; best = i; } });
		hover = best;
	}
	const hp = $derived(hover != null ? line[hover] : line.at(-1));
	const fmtDate = (t: number) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
</script>

<div class="wrap" bind:clientWidth={width}>
	{#if line.length > 1 && width > 0}
		{#if hp}
			<div class="readout">
				<b>{hp.y.toFixed(digits)}</b><span>{unit}</span>
				<em>{hover != null ? fmtDate(hp.x) + ' 当周' : '最新'}</em>
			</div>
		{/if}
		<svg {width} {height} role="img" aria-label="趋势图"
			onpointermove={move} onpointerdown={move} onpointerleave={() => (hover = null)}>
			<defs>
				<linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
					<stop offset="0" stop-color={color} stop-opacity="0.18" />
					<stop offset="1" stop-color={color} stop-opacity="0" />
				</linearGradient>
			</defs>
			{#each ticks as t}
				<line x1={L} x2={width - R} y1={sy(t)} y2={sy(t)} stroke="var(--line)" />
				<text x={L - 8} y={sy(t) + 4} text-anchor="end" class="ax">{t}</text>
			{/each}
			{#each months as m, i}
				{#if i === 0 || sx(m.x) - sx(months[i - 1].x) > 36}
					<text x={sx(m.x)} y={height - 6} text-anchor="middle" class="ax">{m.t}</text>
				{/if}
			{/each}
			{#if goal != null}
				<line x1={L} x2={width - R} y1={sy(goal)} y2={sy(goal)} stroke="var(--green-ink)" stroke-dasharray="5 5" />
				<text x={width - R} y={sy(goal) - 6} text-anchor="end" class="ax" fill="var(--green-ink)">目标 {goal}</text>
			{/if}
			{#each dots as d}<circle cx={sx(d.x)} cy={sy(d.y)} r="2.2" fill={color} opacity="0.16" />{/each}
			<path d={area} fill="url(#{uid})" class="fade" />
			{#key path}
				<path d={path} fill="none" stroke={color} stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" pathLength="1" class="draw" />
			{/key}
			{#if hp}
				{#if hover != null}<line x1={sx(hp.x)} x2={sx(hp.x)} y1={T} y2={height - B} stroke="var(--ink)" stroke-opacity="0.25" />{/if}
				<circle cx={sx(hp.x)} cy={sy(hp.y)} r="6" fill="var(--green)" stroke="var(--ink)" stroke-width="2" class="pt" />
			{/if}
		</svg>
	{:else}
		<div class="empty">数据还不够画图</div>
	{/if}
</div>

<style>
	.wrap { position: relative; width: 100%; min-width: 0; overflow: hidden; touch-action: pan-y; user-select: none; }
	svg { display: block; overflow: visible; }
	.ax { font-size: 11px; fill: var(--muted); font-variant-numeric: tabular-nums; }
	.readout { display: flex; align-items: baseline; gap: 4px; margin-bottom: 4px; font-variant-numeric: tabular-nums; }
	.readout b { font-size: 26px; font-weight: 400; letter-spacing: -0.02em; }
	.readout span { font-size: 13px; color: var(--muted); }
	.readout em { margin-left: 8px; font-style: normal; font-size: 12px; color: var(--muted); }
	.draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: draw 0.9s cubic-bezier(.4,0,.2,1) forwards; }
	.fade { animation: fade 0.9s ease forwards; opacity: 0; }
	.pt { transition: cx 0.12s, cy 0.12s; }
	.empty { height: 120px; display: grid; place-items: center; color: var(--muted); font-size: 14px; }
	@keyframes draw { to { stroke-dashoffset: 0; } }
	@keyframes fade { to { opacity: 1; } }
</style>
