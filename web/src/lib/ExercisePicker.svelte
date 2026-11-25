<script lang="ts">
	import type { Exercise, Muscle } from '#lib/api';
	import { MUSCLE_LABEL, LOAD_LABEL } from '#lib/api/seed.ts';
	import Sheet from './Sheet.svelte';

	let { exs, exclude = [], onpick, onclose }: { exs: Exercise[]; exclude?: string[]; onpick: (id: string) => void; onclose: () => void } = $props();
	let q = $state('');
	let m = $state<Muscle | ''>('');
	const list = $derived(
		exs.filter((e) => !e.paused && !exclude.includes(e.id) && (!m || e.muscle === m) && (!q || e.name.includes(q.trim())))
	);
</script>

<Sheet title="从动作库添加" {onclose}>
	<div class="stack">
		<label class="field"><input placeholder="搜索动作…" bind:value={q} /></label>
		<div class="chips">
			<button class:on={!m} onclick={() => (m = '')}>全部</button>
			{#each Object.entries(MUSCLE_LABEL) as [k, t]}
				<button class:on={m === k} onclick={() => (m = k as Muscle)}>{t}</button>
			{/each}
		</div>
		<div>
			{#each list as e (e.id)}
				<button class="opt tap" onclick={() => onpick(e.id)}>
					<span style="flex:1;text-align:left">{e.name}</span>
					<span class="label">{MUSCLE_LABEL[e.muscle]} · {LOAD_LABEL[e.load_type]}</span>
					<span class="plus">+</span>
				</button>
			{/each}
			{#if !list.length}<div class="label">没有匹配的动作</div>{/if}
		</div>
	</div>
</Sheet>

<style>
	.chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
	.chips button { flex: none; min-height: 44px; padding: 8px 14px; border-radius: 999px; background: var(--soft); font-size: 13px; border: 1px solid var(--line); }
	.chips .on { background: var(--ink); color: #fff; border-color: var(--ink); }
	.opt { display: flex; align-items: center; gap: 10px; width: 100%; padding: 12px 0; border-top: 1px solid var(--line); }
	.plus { width: 30px; height: 30px; border-radius: 50%; background: var(--green); display: grid; place-items: center; }
</style>
