<script lang="ts">
	import { niceDate } from '#lib/fmt.ts';
	import { errorText } from '#lib/errors.ts';
	import { api, type Exercise, type ProgressionChange, type Template, type TodayPlan, type Workout } from '#lib/api';

	let plan = $state<TodayPlan | null>(null);
	let tpls = $state<Template[]>([]);
	let w = $state<Workout | null>(null);
	let exMap = $state<Record<string, Exercise>>({});
	let cur = $state(1); // 当前动作 position
	let reps = $state(0);
	let load = $state<number | null>(null);
	let rest = $state(0); // 剩余休息秒数
	let changes = $state<ProgressionChange[] | null>(null);
	let err = $state('');
	let bonus = $state(false); // 休息日临时加练：展开课程选择
	const nice = (d: string | null) => (d ? niceDate(d) : '—');
	let timer: ReturnType<typeof setInterval> | undefined;

	async function init() {
		try {
			const [p, exs, ts] = await Promise.all([api.today(), api.exercises(), api.templates()]);
			plan = p;
			tpls = ts;
			exMap = Object.fromEntries(exs.map((e) => [e.id, e]));
			if (p.in_progress_workout_id) { w = await api.getWorkout(p.in_progress_workout_id); pickFirstOpen(); }
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	$effect(() => { init(); return () => clearInterval(timer); });

	const we = $derived(w?.exercises.find((x) => x.position === cur));
	const ex = $derived(we ? exMap[we.exercise_id] : null);
	const doneSets = (pos: number) => (w?.sets ?? []).filter((s) => s.position === pos).sort((a, b) => a.set_index - b.set_index);
	const curSets = $derived(we ? doneSets(we.position) : []);
	const timed = $derived(ex?.load_type === 'timed');
	const unit = $derived(timed ? '秒' : ex?.load_type === 'minutes' ? '分钟' : '次');

	// 切换动作时重置输入为建议值
	$effect(() => {
		if (!we) return;
		const last = curSets.at(-1);
		load = last?.load_kg ?? we.suggestion.load_kg;
		reps = last?.reps ?? we.suggestion.target_high;
	});

	function pickFirstOpen() {
		const open = w!.exercises.find((x) => !x.skipped && doneSets(x.position).length < exMap[x.exercise_id].sets);
		cur = open?.position ?? 1;
	}

	async function choose(id: string) {
		try {
			plan = await api.today(id);
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	async function start(day?: string) {
		try {
			w = await api.startWorkout(day ?? plan!.day);
			cur = 1;
			window.scrollTo({ top: 0 });
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}

	async function logSet(rpe: number | null) {
		if (!w || !we) return;
		try {
			w = await api.putSet(w.id, { position: we.position, set_index: curSets.length + 1, load_kg: load, reps, rpe });
			err = '';
			startRest(ex!.rest_sec);
			if (doneSets(we.position).length >= ex!.sets) {
				const next = w.exercises.find((x) => x.position > cur && !x.skipped);
				if (next) cur = next.position;
			}
		} catch (e) {
			err = errorText(e);
		}
	}
	async function undo() {
		const last = curSets.at(-1);
		try {
			if (w && last) w = await api.deleteSet(w.id, last.position, last.set_index);
		} catch (e) {
			err = errorText(e);
		}
	}
	function startRest(sec: number) {
		clearInterval(timer);
		rest = sec;
		timer = setInterval(() => { rest -= 1; if (rest <= 0) { clearInterval(timer); navigator.vibrate?.(300); } }, 1000);
	}
	function stepLoad(dir: 1 | -1) {
		const steps = ex?.load_steps;
		if (!steps) return;
		const v = load ?? steps[0];
		load = dir === 1 ? (steps.find((s) => s > v) ?? v) : ([...steps].reverse().find((s) => s < v) ?? v);
	}
	async function patch(p: { discomfort?: boolean; skipped?: boolean; exercise_id?: string }) {
		// 换动作会清空该动作已记录的组，先确认
		if (p.exercise_id && curSets.length && !confirm('已记录的组会被清空，确定替换？')) return;
		try {
			if (w && we) w = await api.patchWorkoutExercise(w.id, we.position, p);
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	async function finish() {
		if (!w || !confirm('结束训练并生成下次计划？')) return;
		try {
			const r = await api.finishWorkout(w.id);
			clearInterval(timer); rest = 0;
			changes = r.changes;
			window.scrollTo({ top: 0 });
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	async function abandon() {
		if (!w || !confirm('放弃本次训练？')) return;
		try {
			await api.abandonWorkout(w.id);
			w = null; changes = null; init();
		} catch (e) {
			err = errorText(e);
		}
	}
	const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	const sugText = (s: { load_kg: number | null; target_low: number; target_high: number }, t = unit) =>
		`${s.load_kg != null ? s.load_kg + 'kg × ' : ''}${s.target_low}–${s.target_high} ${t}`;
	const changeLabel = { up: '升级', hold: '保持', down: '降档', capped: '到顶' };
</script>

{#if changes}
	<div class="stack page">
		<h1 class="h1">训练完成 🎉</h1>
		<div class="label">下次建议已更新</div>
		{#each changes.filter((c) => c.reason !== '没有工作组记录') as c}
			<div class="card row">
				<div style="flex:1">
					<div class="h2" style="margin:0">{exMap[c.exercise_id]?.name}</div>
					<div class="label">{c.reason}</div>
				</div>
				<div style="text-align:right">
					<span class="pill {c.change === 'up' ? '' : c.change === 'down' ? 'red' : 'violet'}">{changeLabel[c.change]}</span>
					<div class="label" style="margin-top:4px">{sugText(c.to, ({ timed: '秒', minutes: '分钟' } as Record<string, string>)[exMap[c.exercise_id]?.load_type] ?? '次')}</div>
				</div>
			</div>
		{/each}
		{#if changes.filter((c) => c.reason === '没有工作组记录').length}
			<div class="label">{changes.filter((c) => c.reason === '没有工作组记录').length} 个动作未练，计划不变</div>
		{/if}
		<a class="btn" href="/">回到看板</a>
	</div>
{:else if !w && plan}
	<div class="stack page">
		{#if err}<div class="notice warn">{err}</div>{/if}

		{#if plan.is_rest_day}
			<header><div class="label">{niceDate(plan.date)}</div><h1 class="h1">今天休息</h1></header>
			<div class="card stack">
				<div class="label">下次训练：{nice(plan.next_training_date)}</div>
				{#if !bonus}
					<button class="btn ghost block" onclick={() => (bonus = true)}>加练一场</button>
				{:else}
					<div class="label">选择课程</div>
					{#each tpls as t (t.id)}
						<button class="opt" onclick={() => start(t.id)}>
							<div>{t.name}</div>
							<div class="label">{t.exercise_ids.length} 个动作</div>
						</button>
					{/each}
				{/if}
			</div>
		{:else}
		<header><div class="label">{niceDate(plan.date)}</div><h1 class="h1">{plan.day_name}</h1></header>
		{#if tpls.length > 1}
			<div class="seg pick">
				{#each tpls as t}<button class:on={t.id === plan.day} onclick={() => choose(t.id)}>{t.name.split('·')[0].trim()}</button>{/each}
			</div>
		{/if}
		{#if !plan.items.length}<div class="notice">还没有动作，去「计划」添加</div>{/if}
		{#each plan.items as it}
			<div class="card row">
				<span class="num">{it.position}</span>
				<div style="flex:1">
					<div class="h2" style="margin:0">{it.exercise.name}</div>
					<div class="label">{it.exercise.sets} 组 · {sugText(it.exercise.progression, ({ timed: '秒', minutes: '分钟' } as Record<string, string>)[it.exercise.load_type] ?? '次')}</div>
				</div>
				{#if it.exercise.progression.in_transition}<span class="pill yellow">升档过渡</span>{/if}
			</div>
		{/each}
		<button class="btn block" disabled={!plan.items.length} onclick={() => start()}>开始训练 →</button>
		{/if}
	</div>
{:else if w && we && ex}
	<div class="stack">
		{#if err}<div class="notice warn">{err}</div>{/if}
		<div class="tabs">
			{#each w.exercises as x}
				{@const e = exMap[x.exercise_id]}
				<button class:on={x.position === cur} class:done={doneSets(x.position).length >= e.sets} class:skip={x.skipped} onclick={() => (cur = x.position)}>
					{e.name}<small>{doneSets(x.position).length}/{e.sets}</small>
				</button>
			{/each}
		</div>

		<div class="card stack">
			<div class="row">
				<div style="flex:1">
					<h1 class="h1">{ex.name}</h1>
					<div class="label">建议 {ex.sets} 组 · {sugText(we.suggestion)}{we.suggestion.in_transition ? '（升档过渡）' : ''}</div>
				</div>
			</div>
			{#if ex.cue}<div class="soft label">💡 {ex.cue}</div>{/if}

			<div class="sets">
				{#each Array(Math.max(ex.sets, curSets.length)) as _, i}
					{@const s = curSets[i]}
					<div class="set" class:filled={s} class:pop={s}>
						<span class="label">第 {i + 1} 组</span>
						{#if s}<b>{s.load_kg != null ? s.load_kg + '×' : ''}{s.reps}</b><span class="label">{s.rpe == null ? '已记录' : 'RPE ' + s.rpe}</span>{:else}<span class="label">—</span>{/if}
					</div>
				{/each}
			</div>

			{#if ex.load_steps}
				<div class="stepper">
					<button onclick={() => stepLoad(-1)}>−</button>
					<div><span class="big">{load ?? '—'}</span><span class="unit">kg</span></div>
					<button onclick={() => stepLoad(1)}>+</button>
				</div>
			{/if}
			<div class="stepper">
				<button onclick={() => (reps = Math.max(0, reps - (ex.load_type === 'minutes' ? 5 : 1)))}>−</button>
				<div><span class="big">{reps}</span><span class="unit">{unit}</span></div>
				<button onclick={() => (reps += ex.load_type === 'minutes' ? 5 : 1)}>+</button>
			</div>

			<button class="btn block done-btn" onclick={() => logSet(null)}>✓ 完成本组</button>

			<div class="label" style="text-align:center;margin-top:4px">RPE（可选）</div>
			<div class="rpe">
				{#each [6, 7, 8, 9, 10] as r, i}
					<button style="--i:{i}" onclick={() => logSet(r)} aria-label={`记录本组并标记 RPE ${r}`}>
						<b>{r}</b><small>{({ 6: '轻松', 7: '还剩3+', 8: '还剩2', 9: '还剩1', 10: '力竭' } as Record<number, string>)[r]}</small>
					</button>
				{/each}
			</div>

			{#if rest > 0}
				<div class="rest">
					<span class="big">{fmt(rest)}</span><span class="label" style="color:var(--ink)">组间休息</span>
					<span class="spacer"></span>
					<button class="btn sm" onclick={() => startRest(rest + 30)}>+30s</button>
					<button class="btn sm" onclick={() => { clearInterval(timer); rest = 0; }}>跳过</button>
				</div>
			{/if}
			<div class="row wrap">
				<button class="btn ghost sm" disabled={!curSets.length} onclick={undo}>撤销上一组</button>
				<button class="btn ghost sm" class:active={we.discomfort} onclick={() => patch({ discomfort: !we.discomfort })}>{we.discomfort ? '✓ 已标不适' : '标记不适'}</button>
				{#if ex.substitute_id && exMap[ex.substitute_id]}
					<button class="btn ghost sm" onclick={() => patch({ exercise_id: ex.substitute_id! })}>换成 {exMap[ex.substitute_id].name}</button>
				{/if}
				<button class="btn ghost sm" onclick={() => patch({ skipped: !we.skipped })}>{we.skipped ? '取消跳过' : '跳过'}</button>
			</div>
		</div>

		<div class="row">
			<button class="btn ghost" onclick={abandon}>放弃</button>
			<button class="btn" style="flex:1" onclick={finish}>结束训练</button>
		</div>
	</div>
{/if}

<style>
	.num { width: 36px; height: 36px; border-radius: 50%; background: var(--soft); display: grid; place-items: center; font-size: 14px; }
	.tabs { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; }
	.tabs button { flex: none; padding: 10px 14px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 14px; display: flex; gap: 6px; align-items: center; }
	.tabs small { color: var(--muted); }
	.tabs .done { background: var(--green-soft); border-color: #cdeec4; }
	.tabs .skip { opacity: 0.4; text-decoration: line-through; }
	.tabs .on { background: var(--ink); color: #fff; border-color: var(--ink); }
	.tabs .on small { color: #aab0b8; }
	.sets { display: grid; grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); gap: 8px; }
	.set { background: var(--soft); border-radius: var(--r-sm); padding: 10px; display: flex; flex-direction: column; gap: 2px; font-variant-numeric: tabular-nums; }
	.set.filled { background: var(--green-soft); }
	.stepper { display: flex; align-items: center; justify-content: space-between; background: var(--soft); border-radius: var(--r-md); padding: 8px; }
	.stepper button { width: 56px; height: 56px; border-radius: 50%; background: var(--card); border: 1px solid var(--line); font-size: 26px; }
	.stepper .big { font-variant-numeric: tabular-nums; }
	.opt { display: block; width: 100%; text-align: left; padding: 12px 4px; border-top: 1px solid var(--line); }
	.done-btn { height: 64px; font-size: 18px; background: var(--green); color: var(--ink); }
	.rpe { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
	/* 6→10 渐变：颜色只表示吃力程度，不代表好坏 */
	.rpe button { --rpe: color-mix(in oklch, var(--rpe-from) calc(100% - var(--i) * 25%), var(--rpe-to)); height: 68px; border-radius: var(--r-md); background: color-mix(in srgb, var(--rpe) 22%, white); border: 1px solid color-mix(in srgb, var(--rpe) 45%, white); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
	.rpe button b { font-size: 22px; font-weight: 500; }
	.rpe button small { font-size: 11px; }
	.wrap { flex-wrap: wrap; gap: 8px; }
	.pick { align-self: flex-start; max-width: 100%; overflow-x: auto; }
	.rpe button { transition: transform .12s; }
	.rpe button:active { transform: scale(.92); }
	.rest { animation: rise .3s cubic-bezier(.2,.8,.2,1) both; }
	.active { background: var(--red-soft) !important; color: var(--red) !important; border-color: #f6cfcc !important; }
	/* 放在文档流里、紧跟 RPE 按钮下方：不遮挡任何控件 */
	.rest { display: flex; align-items: center; gap: 8px; background: var(--green); border-radius: var(--r-md); padding: 10px 14px; }
	.rest .big { font-size: clamp(22px, 7vw, 30px); font-variant-numeric: tabular-nums; }
	.rest .label { white-space: nowrap; font-size: 13px; color: var(--ink); }
</style>
