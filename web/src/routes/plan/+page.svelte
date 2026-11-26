<script lang="ts">
	import { api, type Calendar, type CalendarDay, type Exercise, type Schedule, type Template, type Workout } from '#lib/api';
	import { errorText } from '#lib/errors.ts';
	import { KIND_LABEL, LOAD_LABEL, MUSCLE_LABEL } from '#lib/api/seed.ts';
	import ExercisePicker from '#lib/ExercisePicker.svelte';
	import ExerciseEditor from '#lib/ExerciseEditor.svelte';
	import Month from '#lib/Month.svelte';
	import Sheet from '#lib/Sheet.svelte';

	let exs = $state<Exercise[]>([]);
	let tpls = $state<Template[]>([]);
	let history = $state<Workout[]>([]);
	let tab = $state<'tpl' | 'lib' | 'hist' | 'cal'>('tpl');
	let picking = $state<string | null>(null); // 正在添加动作的课程 id
	let editing = $state<Exercise | 'new' | null>(null);
	let err = $state('');

	// —— 日程
	let cal = $state<Calendar | null>(null);
	let month = $state(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7));
	let dayPick = $state<CalendarDay | null>(null);
	let tplMenu = $state<Template | null>(null);
	const tplIndex = $derived(tplMenu ? tpls.findIndex((t) => t.id === tplMenu!.id) : -1);
	const WD = [1, 2, 3, 4, 5, 6, 7];
	const monthLabel = $derived((cal?.month ?? month).replace('-', ' 年 ') + ' 月');
	const daySubtitle = $derived.by(() => {
		if (!dayPick) return '';
		const wd = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(new Date(dayPick.date + 'T00:00:00Z').getUTCDay() + 6) % 7];
		const state = dayPick.kind === 'train' ? '训练日' : '休息日';
		const how = dayPick.is_past ? '按历史记录' : dayPick.is_override ? '已临时调整' : '按每周规则';
		return `${wd} · ${state}（${how}）`;
	});

	let navBusy = $state(false);
	async function loadCal(m: string) {
		month = m;
		try {
			cal = await api.calendar(m);
			month = cal.month; // 以服务端返回为准，避免本地状态和数据显示不一致
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	async function shiftMonth(n: number) {
		if (navBusy) return; // 连点只认一次，避免一次点击跳两个月
		navBusy = true;
		const base = cal?.month ?? month;
		const [y, mo] = base.split('-').map(Number);
		const d = new Date(Date.UTC(y, mo - 1 + n, 1));
		await loadCal(d.toISOString().slice(0, 7));
		navBusy = false;
	}
	async function toggleWeekday(w: number) {
		if (!cal) return;
		const set = new Set(cal.weekdays);
		set.has(w) ? set.delete(w) : set.add(w);
		if (!set.size) return void (err = '至少要留一天训练');
		try {
			const sch: Schedule = await api.schedule();
			await api.saveSchedule({ weekdays: [...set], overrides: sch.overrides });
			await loadCal(month);
		} catch (e) {
			err = errorText(e);
		}
	}
	async function setDay(kind: 'train' | 'rest' | 'clear', templateId: string | null = null) {
		if (!cal || !dayPick) return;
		try {
			const sch = await api.schedule();
			const rest = sch.overrides.filter((o) => o.date !== dayPick!.date);
			const next = kind === 'clear' ? rest : [...rest, { date: dayPick!.date, kind, template_id: templateId, note: null }];
			await api.saveSchedule({ weekdays: sch.weekdays, overrides: next });
			dayPick = null;
			await loadCal(month);
		} catch (e) {
			err = errorText(e);
		}
	}

	async function reload() {
		try {
			[exs, tpls, history] = await Promise.all([api.exercises(), api.templates(), api.listWorkouts()]);
			history = history.filter((w) => w.status === 'finished');
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	// 只初始化一次：不依赖 month，避免翻月时被重复触发
	let inited = false;
	$effect(() => {
		if (inited) return;
		inited = true;
		reload();
		loadCal(month);
	});
	const byId = $derived(Object.fromEntries(exs.map((e) => [e.id, e])));

	async function persist(next: Template[]) {
		const prev = tpls;
		tpls = next; // 乐观更新
		try {
			tpls = await api.saveTemplates(next);
			err = '';
		} catch (x) {
			tpls = prev; // 失败回滚
			err = errorText(x);
		}
	}
	const upd = (id: string, f: (t: Template) => Template) => persist(tpls.map((t) => (t.id === id ? f(t) : t)));
	const move = (id: string, i: number, d: -1 | 1) =>
		upd(id, (t) => { const a = [...t.exercise_ids]; const j = i + d; if (j < 0 || j >= a.length) return t; [a[i], a[j]] = [a[j], a[i]]; return { ...t, exercise_ids: a }; });
	const remove = (id: string, i: number) => upd(id, (t) => ({ ...t, exercise_ids: t.exercise_ids.filter((_, k) => k !== i) }));
	const rename = (id: string) => { const t = tpls.find((x) => x.id === id)!; const n = prompt('课程名称', t.name)?.trim(); if (n) upd(id, (x) => ({ ...x, name: n })); };
	const moveTpl = (i: number, d: -1 | 1) => { const a = [...tpls]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; persist(a); };
	function addTpl() {
		const n = prompt('新课程名称', `${String.fromCharCode(65 + tpls.length)} 课`)?.trim();
		if (n) persist([...tpls, { id: crypto.randomUUID().slice(0, 8), name: n, exercise_ids: [] }]);
	}
	function delTpl(id: string) { if (confirm('删除这门课程？历史记录保留。')) persist(tpls.filter((t) => t.id !== id)); }

	async function saveEx(e: Exercise, isNew: boolean) {
		try {
			if (isNew) await api.createExercise(e); else await api.patchExercise(e.id, e);
			editing = null; err = ''; reload();
		} catch (x) { err = errorText(x); }
	}
	async function delEx(id: string) {
		if (!confirm('从动作库删除？')) return;
		try { await api.deleteExercise(id); editing = null; reload(); } catch (x) { err = errorText(x); }
	}

	const sug = (e: Exercise) =>
		`${e.progression.load_kg != null ? e.progression.load_kg + 'kg × ' : ''}${e.progression.target_low}–${e.progression.target_high}${e.load_type === 'timed' ? ' 秒' : e.load_type === 'minutes' ? ' 分钟' : ' 次'}`;
	const groups = $derived(Object.entries(MUSCLE_LABEL).map(([m, t]) => ({ t, list: exs.filter((e) => e.muscle === m) })));
</script>

<div class="stack page">
	<header class="row">
		<h1 class="h1">训练计划</h1>
		<span class="spacer"></span>
		<a class="gear tap" href="/settings" aria-label="设置">
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
				<path d="M4 8h8" /><path d="M17.5 8H20" /><path d="M4 16h2.5" /><path d="M12 16h8" />
				<circle cx="15" cy="8" r="2.5" /><circle cx="9.5" cy="16" r="2.5" />
			</svg>
		</a>

	</header>

	<div class="seg" style="align-self:flex-start">
		<button class:on={tab === 'tpl'} onclick={() => (tab = 'tpl')}>我的课程</button>
		<button class:on={tab === 'lib'} onclick={() => (tab = 'lib')}>动作库</button>
		<button class:on={tab === 'cal'} onclick={() => (tab = 'cal')}>日程</button>
		<button class:on={tab === 'hist'} onclick={() => (tab = 'hist')}>历史</button>
	</div>
	{#if err}<div class="notice warn">{err}</div>{/if}

	{#if tab === 'tpl'}
		<div class="cols">
			{#each tpls as t, ti (t.id)}
				<div class="card stack">
					<div class="row">
						<span class="pill">{ti + 1}</span>
						<button class="h2 name" onclick={() => rename(t.id)}>{t.name}</button>
						<button class="ic" onclick={() => (tplMenu = t)} aria-label="课程操作">⋯</button>
					</div>
					{#each t.exercise_ids as id, i (id + i)}
						{@const e = byId[id]}
						{#if e}
							<div class="item">
								<div style="flex:1;min-width:0">
									<div>{e.name} <span class="pill violet">{MUSCLE_LABEL[e.muscle]}</span></div>
									<div class="label">{e.sets} 组 · {sug(e)}</div>
								</div>
								<button class="ic" onclick={() => move(t.id, i, -1)} aria-label="上移">↑</button>
								<button class="ic" onclick={() => move(t.id, i, 1)} aria-label="下移">↓</button>
								<button class="ic" onclick={() => remove(t.id, i)} aria-label="移除">−</button>
							</div>
						{/if}
					{/each}
					<button class="btn ghost sm" onclick={() => (picking = t.id)}>+ 添加动作</button>
				</div>
			{/each}
			<button class="card add tap" onclick={addTpl}>+ 新建课程</button>
		</div>
		<div class="label">按顺序轮换</div>
	{:else if tab === 'lib'}
		<button class="btn sm" style="align-self:flex-start" onclick={() => (editing = 'new')}>+ 自定义动作</button>
		{#each groups as g}
			{#if g.list.length}
				<div class="card">
					<div class="h2">{g.t}</div>
					{#each g.list as e (e.id)}
						<button class="item lib tap" onclick={() => (editing = e)}>
							<div style="flex:1;text-align:left">
								<div>{e.name} {#if e.paused}<span class="pill red">暂停</span>{/if}</div>
								<div class="label">{LOAD_LABEL[e.load_type]} · {KIND_LABEL[e.kind]} · {e.sets}×{e.rep_low}–{e.rep_high}</div>
							</div>
							<span class="label">{sug(e)} ›</span>
						</button>
					{/each}
				</div>
			{/if}
		{/each}
	{:else if tab === 'cal'}
		{#if cal}
			<div class="card stack">
				<div class="h2" style="margin:0">每周训练日</div>
				<div class="wdrow">
					{#each WD as w}
						<button class="wdbtn" class:on={cal.weekdays.includes(w)} onclick={() => toggleWeekday(w)}>{'一二三四五六日'[w - 1]}</button>
					{/each}
				</div>
			</div>

			<div class="card stack">
				<div class="row">
					<button class="ic" onclick={() => shiftMonth(-1)} disabled={navBusy} aria-label="上个月">‹</button>
					<div class="h2" style="margin:0;flex:1;text-align:center">{monthLabel}</div>
					<button class="ic" onclick={() => shiftMonth(1)} disabled={navBusy} aria-label="下个月">›</button>
				</div>
				<Month {cal} onpick={(d) => (dayPick = d)} />
				<div class="label">点某天可单独调整</div>
			</div>
		{/if}
	{:else}
		<div class="card">
			{#if history.length === 0}<div class="label">还没有完成的训练</div>{/if}
			{#each history as h}
				<div class="item">
					<span class="pill">{tpls.find((t) => t.id === h.day)?.name ?? h.day}</span>
					<div style="flex:1">{h.date}</div>
					<div class="label">{h.sets.length} 组 · {Math.round((Date.parse(h.finished_at!) - Date.parse(h.started_at)) / 60000)} 分钟</div>
				</div>
			{/each}
		</div>
	{/if}

</div>

{#if tplMenu}
	<Sheet title={tplMenu.name} subtitle="课程操作" onclose={() => (tplMenu = null)}>
		<button class="drow" onclick={() => { const t = tplMenu!; tplMenu = null; rename(t.id); }}>
			<span class="dname">重命名</span>
		</button>
		<button class="drow" disabled={tplIndex <= 0} onclick={() => { const i = tplIndex; tplMenu = null; moveTpl(i, -1); }}>
			<span class="dname">上移</span>
		</button>
		<button class="drow" disabled={tplIndex >= tpls.length - 1} onclick={() => { const i = tplIndex; tplMenu = null; moveTpl(i, 1); }}>
			<span class="dname">下移</span>
		</button>
		<button class="drow" onclick={() => { const t = tplMenu!; tplMenu = null; delTpl(t.id); }}>
			<span class="dname" style="color:var(--red)">删除课程</span>
		</button>
	</Sheet>
{/if}

{#if dayPick}
	<Sheet title={dayPick.date} subtitle={daySubtitle} onclose={() => (dayPick = null)}>
		<div class="dsec">
			<div class="dlabel">改成训练</div>
			{#each tpls as t (t.id)}
				<button class="drow" class:on={dayPick.kind === 'train' && dayPick.template_id === t.id} onclick={() => setDay('train', t.id)}>
					<span class="dname">{t.name}</span>
					<span class="dmeta">{t.exercise_ids.length} 个动作</span>
					{#if dayPick.kind === 'train' && dayPick.template_id === t.id}
						<svg class="tick" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>
					{/if}
				</button>
			{/each}
		</div>

		<div class="dsec">
			<div class="dlabel">其它</div>
			<button class="drow" class:on={dayPick.kind === 'rest' && dayPick.is_override} onclick={() => setDay('rest')}>
				<span class="dname">这天休息</span>
				{#if dayPick.kind === 'rest' && dayPick.is_override}
					<svg class="tick" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>
				{/if}
			</button>
			{#if dayPick.is_override}
				<button class="dclear" onclick={() => setDay('clear')}>恢复默认</button>
			{/if}
		</div>
	</Sheet>
{/if}

{#if picking}
	<ExercisePicker {exs} exclude={tpls.find((t) => t.id === picking)?.exercise_ids ?? []} onclose={() => (picking = null)}
		onpick={(id) => { upd(picking!, (t) => ({ ...t, exercise_ids: [...t.exercise_ids, id] })); picking = null; }} />
{/if}
{#if editing}
	{#key editing === 'new' ? 'new' : editing.id}
		<ExerciseEditor ex={editing === 'new' ? null : editing} onclose={() => (editing = null)} onsave={saveEx} ondelete={delEx} />
	{/key}
{/if}

<style>
	.cols { display: grid; gap: 12px; }
	@media (min-width: 900px) { .cols { grid-template-columns: 1fr 1fr; } }
	.item { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-top: 1px solid var(--line); width: 100%; }
	.name { margin: 0; text-align: left; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.ic { width: 44px; height: 44px; border-radius: 50%; background: var(--soft); flex: none; color: var(--muted); }
	.ic:active { background: var(--line); }
	.ic:disabled { opacity: .45; }
	/* 右上角设置：无底色，只有图标本身 */
	.gear { width: 44px; height: 44px; display: grid; place-items: center; color: var(--muted); border-radius: 999px; flex: none; }
	.gear:hover { color: var(--ink); }
	.gear:active { background: var(--soft); }
	/* 桌面端左侧栏已有「设置」，页头不再重复 */
	@media (min-width: 900px) { .gear { display: none; } }
	.wdrow { display: flex; gap: 6px; }
	.wdbtn { flex: 1; min-height: 44px; border-radius: 999px; border: 1px solid var(--line); background: var(--soft); font-size: 14px; }
	.wdbtn.on { background: var(--green-soft); color: var(--ink); border-color: #cdeec4; font-weight: 600; }
	.dsec { margin-bottom: 20px; }
	.dsec:last-child { margin-bottom: 0; }
	.dlabel { font-size: 12px; letter-spacing: .06em; color: var(--muted); text-transform: uppercase; margin: 0 0 8px 2px; }
	.drow {
		display: flex; align-items: center; gap: 10px; width: 100%; padding: 14px 16px; margin-bottom: 8px;
		border-radius: 14px; border: 1px solid var(--line); background: var(--card); text-align: left; transition: background .15s, border-color .15s;
	}
	.drow:active { background: var(--soft); }
	.drow.on { background: var(--green-soft); border-color: #cdeec4; }
	.dname { flex: 1; min-width: 0; font-size: 15px; }
	.dmeta { font-size: 13px; color: var(--muted); }
	.tick { color: var(--green-ink); flex: none; }
	.dclear { width: 100%; padding: 12px; color: var(--muted); font-size: 14px; text-decoration: underline; text-underline-offset: 4px; }
	.add { min-height: 120px; border-style: dashed; color: var(--muted); font-size: 16px; }
</style>
