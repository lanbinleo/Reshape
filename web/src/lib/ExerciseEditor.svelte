<script lang="ts">
	import { untrack } from 'svelte';
	import type { Exercise, ExerciseKind, LoadType, Muscle } from '#lib/api';
	import { KIND_LABEL, LOAD_LABEL, MUSCLE_LABEL, makeExercise } from '#lib/api/seed.ts';
	import Sheet from './Sheet.svelte';

	let { ex, onsave, ondelete, onclose }: {
		ex: Exercise | null;
		onsave: (e: Exercise, isNew: boolean) => void;
		ondelete: (id: string) => void;
		onclose: () => void;
	} = $props();

	// 只取挂载时的值：父组件用 {#key} 保证换动作时重新挂载
	const init = untrack(
		() => ex ?? makeExercise({ id: '', name: '', kind: 'compound', muscle: 'back', load_type: 'machine', start: 14 })
	);
	let name = $state(init.name);
	let muscle = $state<Muscle>(init.muscle);
	let kind = $state<ExerciseKind>(init.kind);
	let load_type = $state<LoadType>(init.load_type);
	let sets = $state(init.sets);
	let rep_low = $state(init.rep_low);
	let rep_high = $state(init.rep_high);
	let rest_sec = $state(init.rest_sec);
	let load = $state<number | null>(init.progression.load_kg);
	let cue = $state(init.cue ?? '');
	let paused = $state(init.paused);

	// 切到自重/计时时清掉器械重量，避免写进 progression.load_kg
	$effect(() => {
		if (load_type === 'bodyweight' || load_type === 'timed' || load_type === 'minutes') load = null;
	});

	const ok = $derived(name.trim() && sets >= 1 && rep_low >= 1 && rep_high >= rep_low);

	function save() {
		const base = makeExercise({ id: ex?.id ?? 'c-' + crypto.randomUUID().slice(0, 8), name: name.trim(), kind, muscle, load_type, sets, rep_low, rep_high, rest_sec, cue: cue.trim() || null, paused, start: load, substitute_id: ex?.substitute_id });
		// 编辑时保留渐进状态，只同步重量和区间边界
		if (ex) base.progression = { ...ex.progression, load_kg: load, target_low: ex.progression.in_transition ? ex.progression.target_low : rep_low, target_high: rep_high };
		onsave(base, !ex);
	}
</script>

<Sheet title={ex ? '编辑动作' : '自定义动作'} {onclose}>
	<div class="stack">
		<label class="field"><span class="label">名称</span><input bind:value={name} placeholder="如：坐姿推胸机" /></label>
		<div class="g2">
			<label class="field"><span class="label">部位</span>
				<select bind:value={muscle}>{#each Object.entries(MUSCLE_LABEL) as [k, t]}<option value={k}>{t}</option>{/each}</select></label>
			<label class="field"><span class="label">器材</span>
				<select bind:value={load_type}>{#each Object.entries(LOAD_LABEL) as [k, t]}<option value={k}>{t}</option>{/each}</select></label>
			<label class="field"><span class="label">类型</span>
				<select bind:value={kind}>{#each Object.entries(KIND_LABEL) as [k, t]}<option value={k}>{t}</option>{/each}</select></label>
			<label class="field"><span class="label">组数</span><input type="number" inputmode="numeric" bind:value={sets} /></label>
			<label class="field"><span class="label">{load_type === 'timed' ? '秒数' : load_type === 'minutes' ? '分钟' : '次数'}下限</span><input type="number" inputmode="numeric" bind:value={rep_low} /></label>
			<label class="field"><span class="label">{load_type === 'timed' ? '秒数' : load_type === 'minutes' ? '分钟' : '次数'}上限</span><input type="number" inputmode="numeric" bind:value={rep_high} /></label>
			<label class="field"><span class="label">休息 秒</span><input type="number" inputmode="numeric" bind:value={rest_sec} /></label>
			{#if load_type === 'machine' || load_type === 'dumbbell'}
				<label class="field"><span class="label">当前重量 kg</span><input type="number" inputmode="decimal" step="0.5" bind:value={load} /></label>
			{/if}
		</div>
		<label class="field"><span class="label">动作要点</span><input bind:value={cue} placeholder="可选" /></label>
		<label class="row label"><input type="checkbox" bind:checked={paused} /> 暂停（不出现在添加列表）</label>
		<div class="row">
			{#if ex}<button class="btn ghost" onclick={() => ondelete(ex.id)}>删除</button>{/if}
			<button class="btn" style="flex:1" disabled={!ok} onclick={save}>保存</button>
		</div>
	</div>
</Sheet>

<style>
	.g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
	select { height: 48px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--soft); padding: 0 12px; font: inherit; font-size: 16px; color: inherit; width: 100%; }
</style>
