<script lang="ts">
	import { api, type Dashboard, type TodayPlan } from '#lib/api';
	import LineChart from '#lib/LineChart.svelte';
	import { greeting, niceDate } from '#lib/fmt.ts';
	import { errorText } from '#lib/errors.ts';

	let d = $state<Dashboard | null>(null);
	let plan = $state<TodayPlan | null>(null);
	let daily = $state<{ x: number; y: number }[]>([]);
	let err = $state('');

	async function load() {
		try {
			const [dd, pp, body] = await Promise.all([api.dashboard(), api.today(), api.listBody()]);
			d = dd;
			plan = pp;
			daily = body.map((e) => ({ x: Date.parse(e.date), y: e.weight_kg }));
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	$effect(() => { load(); });

	const todayStr = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
	const todayEntry = $derived(d?.latest?.date === todayStr() ? d.latest : null);

	// 提示可以叉掉，当天不再出现（次日自动恢复）
	const TIP_KEY = 'reshape-weigh-tip-dismissed';
	let tipHidden = $state(false);
	$effect(() => {
		tipHidden = localStorage.getItem(TIP_KEY) === todayStr();
	});
	function dismissTip() {
		localStorage.setItem(TIP_KEY, todayStr());
		tipHidden = true;
	}

	const f1 = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(1));
	const sign = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1);
	const ranges = [{ k: 4, t: '1 月' }, { k: 13, t: '3 月' }, { k: 26, t: '6 月' }, { k: 0, t: '全部' }];
	let range = $state(13);
	const weeks = $derived(range ? (d?.weeks ?? []).slice(-range) : (d?.weeks ?? []));
	const since = $derived(weeks[0] ? Date.parse(weeks[0].week_start) : 0);
	const weekLine = (k: 'weight_kg' | 'fat_kg' | 'skeletal_muscle_kg') =>
		weeks.filter((w) => w[k] != null).map((w) => ({ x: Date.parse(w.week_start), y: w[k] as number }));
	const delta = (k: 'weight_kg' | 'fat_kg' | 'lean_kg' | 'skeletal_muscle_kg') => {
		const a = d?.start?.[k], b = d?.current?.[k];
		return a == null || b == null ? null : b - a;
	};
</script>

<div class="stack page">
	<header>
		<div class="label">{niceDate()}</div>
		<h1 class="h1">{greeting()}，Leo</h1>
	</header>

	{#if err}<div class="notice warn">{err}</div>{/if}

	{#if todayEntry}
		<div class="card row weigh">
			<div style="flex:1">
				<div class="label">今早称重</div>
				<div class="h2" style="margin:2px 0 0">{todayEntry.weight_kg} kg{#if todayEntry.body_fat_pct}<span class="label"> · 体脂 {todayEntry.body_fat_pct}%</span>{/if}</div>
			</div>
			<a class="btn ghost sm" href="/body">修改</a>
		</div>
	{:else if !tipHidden}
		<div class="card row tip">
			<a href="/body" style="flex:1">今天还没称重</a>
			<a class="tip-go" href="/body">去记录</a>
			<button class="tip-x" onclick={dismissTip} aria-label="今天不再提示">✕</button>
		</div>
	{/if}

	{#if plan && plan.items.length}
		<a href="/train" class="card today">
			<div>
				<span class="pill">{plan.day_name.split('·')[0].trim()}</span>
				<div class="h2" style="margin:8px 0 4px">{plan.in_progress_workout_id ? '继续训练' : '今天的训练'}</div>
				<div class="label">{plan.items.map((i) => i.exercise.name).join(' · ')}</div>
			</div>
			<span class="btn">{plan.in_progress_workout_id ? '继续' : '开始'} →</span>
		</a>
	{/if}

	{#if d}
		{#each d.warnings as w}
			<div class="notice warn">
				{w === 'fast_loss' ? '近 4 周减重超过每周 1%，肌肉流失风险升高，建议适当多吃。' : '近 4 周骨骼肌下降超过 0.5 kg，注意蛋白质和训练强度。'}
			</div>
		{/each}

		<div class="kpis">
			<div class="card kpi hero">
				<div class="label">减脂占比</div>
				<div class="big">{d.fat_loss_ratio == null ? '—' : Math.round(d.fat_loss_ratio * 100)}<span class="unit">%</span></div>
				<div class="label">目标 ≥ 75%</div>
			</div>
			<div class="card kpi">
				<div class="label">体重（周均）</div>
				<div class="big">{f1(d.current?.weight_kg)}<span class="unit">kg</span></div>
				{#if delta('weight_kg') != null}<span class="pill">{sign(delta('weight_kg')!)} kg 累计</span>{/if}
			</div>
			<div class="card kpi">
				<div class="label">减重速度（近 4 周）</div>
				<div class="big">{f1(d.rate_kg_per_week)}<span class="unit">kg/周</span></div>
				<span class="pill violet">{f1(d.rate_pct_per_week)}% / 周</span>
			</div>
			<div class="card kpi">
				<div class="label">体脂率（周均）</div>
				<div class="big">{f1(d.current?.body_fat_pct)}<span class="unit">%</span></div>
				<span class="pill yellow">脂肪 {delta('fat_kg') == null ? '—' : sign(delta('fat_kg')!)} kg</span>
			</div>
		</div>

		<div class="card">
			<div class="row wrap-row">
				<div class="h2" style="margin:0">体重趋势</div>
				<span class="spacer"></span>
				<div class="seg">
					{#each ranges as r}<button class:on={range === r.k} onclick={() => (range = r.k)}>{r.t}</button>{/each}
				</div>
			</div>
			<div class="label" style="margin:6px 0 10px">点为每日，线为周均</div>
			<LineChart line={weekLine('weight_kg')} dots={daily.filter((p) => p.x >= since)} unit="kg" height={240} />
		</div>

		<div class="grid2 two">
			<div class="card">
				<div class="h2">脂肪量 <span class="label">{delta('fat_kg') == null ? '' : sign(delta('fat_kg')!) + ' kg'}</span></div>
				<LineChart line={weekLine('fat_kg')} color="#c9a400" unit="kg" height={160} />
			</div>
			<div class="card">
				<div class="h2">骨骼肌 <span class="label">{delta('skeletal_muscle_kg') == null ? '' : sign(delta('skeletal_muscle_kg')!) + ' kg'}</span></div>
				<LineChart line={weekLine('skeletal_muscle_kg')} color="#7a62e0" unit="kg" height={160} />
			</div>
		</div>
	{/if}
</div>

<style>
	.weigh { gap: 12px; }
	.tip { gap: 10px; padding: 12px 16px; color: var(--muted); font-size: 15px; }
	.tip a { color: var(--ink); }
	.tip-go { font-size: 14px; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
	.tip-x { width: 44px; height: 44px; margin: -8px -8px -8px 0; color: var(--muted); font-size: 15px; }
	.today { display: flex; align-items: center; gap: 16px; background: var(--green-soft); border-color: #cdeec4; }
	.today > div { flex: 1; min-width: 0; }
	.kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
	.kpi { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
	.hero { grid-column: 1 / -1; background: var(--ink); color: #fff; border-color: var(--ink); }
	.hero .label { color: #aab0b8; }
	.hero .big { font-size: 56px; color: var(--green); }
	.two { grid-template-columns: 1fr; }
	.kpis > .kpi:last-child { grid-column: 1 / -1; }
	@media (min-width: 900px) {
		.kpis { grid-template-columns: 1.4fr 1fr 1fr 1fr; }
		.hero, .kpis > .kpi:last-child { grid-column: auto; }
		.two { grid-template-columns: 1fr 1fr; }
	}
</style>
