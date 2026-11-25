<script lang="ts">
	import { api, type BodyEntry, type ImportPreview } from '#lib/api';
	import { errorText } from '#lib/errors.ts';

	const todayStr = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

	let list = $state<BodyEntry[]>([]);
	let date = $state(todayStr());
	let weight = $state('');
	let fat = $state('');
	let muscle = $state('');
	let msg = $state('');
	let err = $state('');
	let csv = $state('');
	let preview = $state<ImportPreview | null>(null);
	let showImport = $state(false);
	let shown = $state(30);
	let fileName = $state('');
	let editNote: string | null = null;

	async function reload() {
		try {
			list = (await api.listBody()).reverse();
			err = '';
		} catch (e) {
			err = errorText(e);
		}
	}
	$effect(() => { reload(); });

	const todayEntry = $derived(list.find((e) => e.date === todayStr()));
	const num = (s: string) => (s.trim() === '' ? null : Number(s));

	// 与后端一致的范围校验，避免存进去才发现 400
	const numErr = (v: number | null, lo: number, hi: number, name: string) =>
		v == null ? '' : !Number.isFinite(v) || v < lo || v > hi ? `${name}应在 ${lo}–${hi} 之间` : '';
	const wErr = $derived(numErr(num(weight), 20, 300, '体重'));
	const fErr = $derived(numErr(num(fat), 2, 70, '体脂率'));
	const mErr = $derived(numErr(num(muscle), 5, 100, '骨骼肌'));
	const valid = $derived(num(weight) != null && !wErr && !fErr && !mErr);

	async function save(e: Event) {
		e.preventDefault();
		if (!valid) return;
		try {
			await api.putBody({
				date,
				weight_kg: Number(weight),
				body_fat_pct: num(fat),
				skeletal_muscle_kg: num(muscle),
				note: editNote
			});
			msg = `已保存 ${date}`;
			err = '';
			weight = fat = muscle = '';
			editNote = null;
			reload();
		} catch (x) {
			msg = '';
			err = errorText(x);
		}
	}
	function edit(e: BodyEntry) {
		date = e.date;
		weight = String(e.weight_kg);
		fat = e.body_fat_pct?.toString() ?? '';
		muscle = e.skeletal_muscle_kg?.toString() ?? '';
		editNote = e.note; // 保留 CSV 导入的备注，别在编辑时抹掉
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}
	async function del(d: string) {
		if (!confirm(`删除 ${d} 的记录？`)) return;
		try {
			await api.deleteBody(d);
			reload();
		} catch (x) {
			err = errorText(x);
		}
	}
	async function pickFile(e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (!f) return;
		fileName = f.name;
		csv = await f.text();
		await dryRun();
	}
	async function dryRun() {
		try {
			preview = await api.importBody(csv, true);
			err = '';
		} catch (x) {
			preview = null;
			err = errorText(x);
		}
	}
	async function doImport() {
		try {
			preview = await api.importBody(csv, false);
			msg = `已导入 ${preview.valid} 条`;
			err = '';
			csv = ''; preview = null; showImport = false;
			reload();
		} catch (x) {
			err = errorText(x);
		}
	}
</script>

<div class="stack page">
	<header class="row">
		<div><div class="label">{todayEntry ? `今天已记录 ${todayEntry.weight_kg} kg` : '今天还没称'}</div><h1 class="h1">今早称重</h1></div>
		<span class="spacer"></span>
		<button class="btn ghost sm" onclick={() => (showImport = !showImport)}>批量导入</button>
	</header>

	{#if showImport}
		<div class="card stack">
			<div class="row">
				<div class="h2" style="margin:0">批量导入</div>
				<span class="spacer"></span>
				<a class="btn ghost sm" href="/body-import-template.csv" download>下载模板</a>
			</div>

			<div class="soft hint">
				<div>日期格式 <b>2026-05-25</b>，仅体重必填</div>
				<div>同日期覆盖已有记录</div>
			</div>

			<div class="cols">
				<span class="col">date</span><span class="col">weight_kg</span><span class="col">body_fat_pct</span>
				<span class="col">skeletal_muscle_kg</span><span class="col">note</span>
			</div>

			<label class="file">
				<input type="file" accept=".csv,text/csv" onchange={pickFile} />
				<span class="fbtn">选择 CSV 文件</span>
				<span class="fname">{fileName || '未选择'}</span>
			</label>

			<label class="field">
				<span class="label">或粘贴内容</span>
				<textarea wrap="off" bind:value={csv} placeholder={'date,weight_kg,body_fat_pct,skeletal_muscle_kg,note\n2026-05-25,78.4,24.6,31.2,'}></textarea>
			</label>

			<div class="row">
				<button class="btn ghost sm" disabled={!csv.trim()} onclick={dryRun}>预览</button>
				{#if preview}<span class="label">共 {preview.total} 行 · 有效 {preview.valid} 行</span>{/if}
			</div>

			{#if preview}
				{#if preview.errors.length}
					<div class="notice warn">
						第 {preview.errors[0].line} 行：{preview.errors[0].message}
						{#if preview.errors.length > 1}<div class="label">另有 {preview.errors.length - 1} 行有误，将跳过</div>{/if}
					</div>
				{/if}
				{#if preview.conflicts.length}
					<div class="notice">会覆盖已有记录：{preview.conflicts.slice(0, 5).join('、')}{preview.conflicts.length > 5 ? ` 等 ${preview.conflicts.length} 天` : ''}</div>
				{/if}
				<button class="btn block" disabled={!preview.valid} onclick={doImport}>导入 {preview.valid} 条</button>
			{/if}
		</div>
	{/if}

	<form class="card stack" onsubmit={save}>
		<label class="field"><span class="label">日期</span><input type="date" bind:value={date} /></label>
		<div class="inputs">
			<label class="field main"><span class="label">体重 kg *</span><input inputmode="decimal" bind:value={weight} placeholder="76.5" /></label>
			<label class="field"><span class="label">体脂率 %</span><input inputmode="decimal" bind:value={fat} placeholder="22.0" /></label>
			<label class="field"><span class="label">骨骼肌 kg</span><input inputmode="decimal" bind:value={muscle} placeholder="31.2" /></label>
		</div>
		{#if wErr || fErr || mErr}<div class="notice warn">{wErr || fErr || mErr}</div>{/if}
		<button class="btn block" disabled={!valid}>保存</button>
		{#if msg}<div class="notice ok">{msg}</div>{/if}
		{#if err}<div class="notice warn">{err}</div>{/if}
	</form>

	<div class="card">
		<div class="row"><div class="h2" style="margin:0">历史记录</div><span class="spacer"></span><span class="label">共 {list.length} 天</span></div>
		<table>
			<thead><tr><th>日期</th><th>体重</th><th>体脂</th><th>骨骼肌</th><th></th></tr></thead>
			<tbody>
				{#each list.slice(0, shown) as e (e.date)}
					<tr>
						<td>{e.date.slice(5)}</td><td>{e.weight_kg}</td><td>{e.body_fat_pct ?? '—'}</td><td>{e.skeletal_muscle_kg ?? '—'}</td>
						<td class="note">{e.note ?? ''}</td>
						<td class="act"><button onclick={() => edit(e)}>改</button><button onclick={() => del(e.date)}>删</button></td>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if list.length > shown}
			<button class="btn ghost sm" style="margin-top:12px" onclick={() => (shown += 60)}>加载更早的 60 条</button>
		{:else if list.length === 0}
			<div class="label">还没有记录</div>
		{/if}
	</div>
</div>

<style>
	.hint { font-size: 13px; color: var(--muted); line-height: 1.7; }
	.hint b { color: var(--ink); font-weight: 500; }
	/* 表头字段用小方块展示，避免一整行等宽字体在手机上溢出 */
	.cols { display: flex; flex-wrap: wrap; gap: 6px; }
	.col { font-family: ui-monospace, monospace; font-size: 12px; padding: 4px 8px; border-radius: 8px; background: var(--soft); color: var(--muted); }
	/* 自定义文件选择器 */
	.file { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px dashed var(--line); border-radius: var(--r-md); background: var(--soft); }
	.file input { position: absolute; width: 1px; height: 1px; opacity: 0; }
	.fbtn { flex: none; padding: 10px 14px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 14px; }
	.fname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 13px; }
	textarea { min-height: 120px; }
	.inputs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
	.inputs .main { grid-column: 1 / -1; }
	.inputs .main input { height: 64px; font-size: 28px; font-weight: 300; }
	@media (min-width: 700px) { .inputs { grid-template-columns: 2fr 1fr 1fr; } .inputs .main { grid-column: auto; } }
	table { width: 100%; border-collapse: collapse; font-size: 15px; font-variant-numeric: tabular-nums; }
	.note { color: var(--muted); font-size: 13px; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	th { text-align: left; font-weight: 400; color: var(--muted); font-size: 13px; padding: 6px 4px; }
	td { padding: 10px 4px; border-top: 1px solid var(--line); }
	.act { text-align: right; white-space: nowrap; }
	.act button { color: var(--muted); min-width: 44px; min-height: 44px; }
</style>
