<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, isMock, type ReminderSettings } from '#lib/api';
	import { errorText } from '#lib/errors.ts';

	let online = $state<boolean | null>(null);
	let checkedAt = $state('');
	let busy = $state(false);
	let err = $state('');
	let resetText = $state('');
	let rem = $state<ReminderSettings | null>(null);
	let pushMsg = $state('');
	let pushBusy = $state(false);

	async function loadRem() {
		try {
			rem = await api.settings();
		} catch (e) {
			err = errorText(e);
		}
	}
	$effect(() => { loadRem(); });

	const b64 = (s: string) => {
		const pad = '='.repeat((4 - (s.length % 4)) % 4);
		const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
		return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
	};

	async function enablePush() {
		pushBusy = true;
		pushMsg = '';
		err = '';
		try {
			if (isMock) throw new Error('mock 模式不会真的推送，部署到服务器后可用');
			if (!window.isSecureContext) throw new Error('通知需要 HTTPS 访问（内网 http 不行）');
			if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('这个浏览器不支持 Web Push');
			const perm = await Notification.requestPermission();
			if (perm !== 'granted') throw new Error('浏览器没有授予通知权限');
			const reg = await navigator.serviceWorker.register('/sw.js');
			const { public_key } = await api.pushKey();
			const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(public_key) });
			await api.subscribePush(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
			rem = await api.saveSettings({ notify_enabled: true });
			pushMsg = '已开启';
		} catch (e) {
			err = errorText(e);
		} finally {
			pushBusy = false;
		}
	}

	async function saveTimes() {
		if (!rem) return;
		try {
			rem = await api.saveSettings({ weight_reminder_at: rem.weight_reminder_at, workout_reminder_at: rem.workout_reminder_at });
			pushMsg = '时间已保存';
		} catch (e) {
			err = errorText(e);
		}
	}
	async function disablePush() {
		pushBusy = true;
		pushMsg = '';
		err = '';
		try {
			const reg = await navigator.serviceWorker.getRegistration();
			const sub = await reg?.pushManager.getSubscription();
			if (sub) {
				await api.unsubscribePush(sub.endpoint).catch(() => {});
				await sub.unsubscribe();
			}
			rem = await api.saveSettings({ notify_enabled: false });
			pushMsg = '已关闭推送';
		} catch (e) {
			err = errorText(e);
		} finally {
			pushBusy = false;
		}
	}

	async function testPush() {
		try {
			const r = await api.testPush();
			pushMsg = `已发送 ${r.sent} 条`;
		} catch (e) {
			err = errorText(e);
		}
	}

	async function check() {
		try {
			await api.me();
			online = true;
		} catch {
			online = false;
		}
		checkedAt = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
	}
	$effect(() => { check(); });

	function download(name: string, text: string, type: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([text], { type }));
		a.download = name;
		a.click();
		URL.revokeObjectURL(a.href);
	}
	const stamp = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

	async function exportJson() {
		busy = true;
		err = '';
		try {
			// limit=0 表示全量，避免「完整备份」只导出最近 50 次训练
			const [body, exercises, templates, workouts, schedule, reminder] = await Promise.all([
				api.listBody(), api.exercises(), api.templates(), api.listWorkouts(0), api.schedule(), api.settings()
			]);
			download(
				`reshape-backup-${stamp()}.json`,
				JSON.stringify({ version: 2, exported_at: new Date().toISOString(), body, exercises, templates, workouts, schedule, settings: reminder }, null, 2),
				'application/json'
			);
		} catch (e) {
			err = errorText(e);
		} finally {
			busy = false;
		}
	}
	async function exportCsv() {
		let body;
		try {
			body = await api.listBody();
		} catch (e) {
			err = errorText(e);
			return;
		}
		const esc = (s: string | null) => (s == null ? '' : /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
		const rows = body.map((e) => [e.date, e.weight_kg, e.body_fat_pct ?? '', e.skeletal_muscle_kg ?? '', esc(e.note)].join(','));
		download(`reshape-body-${stamp()}.csv`, '\uFEFFdate,weight_kg,body_fat_pct,skeletal_muscle_kg,note\n' + rows.join('\n') + '\n', 'text/csv');
	}
	async function logout() {
		try {
			await api.logout();
			goto('/login');
		} catch (e) {
			err = errorText(e);
		}
	}
	function reset() {
		api.reset();
		location.href = '/login';
	}
</script>

<div class="stack page">
	<header class="row">
		<a class="back tap" href="/plan" aria-label="返回">‹</a>
		<h1 class="h1">设置</h1>
	</header>

	{#if err}<div class="notice warn">{err}</div>{/if}

	<div class="card stack">
		<div class="h2" style="margin:0">同步</div>
		<div class="row">
			<span class="dot" class:ok={online && !isMock} class:off={online === false}></span>
			<div style="flex:1">
				{#if isMock}
					<div>本地 mock 数据</div>
					<div class="label">仅保存在本机浏览器</div>
				{:else if online === null}
					<div>检查中…</div>
				{:else if online}
					<div>已连接服务器</div>
					<div class="label">所有修改直接保存到服务器 · {checkedAt} 检查</div>
				{:else}
					<div>连不上服务器</div>
					<div class="label">修改无法保存 · {checkedAt} 检查</div>
				{/if}
			</div>
			<button class="btn ghost sm" onclick={check}>重新检查</button>
		</div>
	</div>

	<div class="card stack">
		<div class="row"><div class="h2" style="margin:0">提醒</div><span class="spacer"></span>
			{#if rem}<span class="pill {rem.notify_enabled ? '' : 'yellow'}">{rem.notify_enabled ? '已开启' : '未开启'}</span>{/if}
		</div>
		{#if rem}
			<div class="times">
				<label class="field"><span class="label">称重提醒</span><input type="time" bind:value={rem.weight_reminder_at} /></label>
				<label class="field"><span class="label">训练提醒</span><input type="time" bind:value={rem.workout_reminder_at} /></label>
			</div>
			<div class="row wrap">
				<button class="btn ghost sm" onclick={saveTimes}>保存时间</button>
				{#if rem.notify_enabled}
					<button class="btn ghost sm" onclick={testPush}>测试推送</button>
					<button class="btn ghost sm" disabled={pushBusy} onclick={disablePush}>关闭通知</button>
				{:else}
					<button class="btn sm" disabled={pushBusy} onclick={enablePush}>开启通知</button>
				{/if}
				{#if rem.subscriptions > 0}<span class="label">{rem.subscriptions} 台设备</span>{/if}
			</div>
		{/if}
		{#if pushMsg}<div class="notice ok">{pushMsg}</div>{/if}
	</div>

	<div class="card stack">
		<div class="h2" style="margin:0">导出</div>
		<button class="opt tap" disabled={busy} onclick={exportJson}>
			<div style="flex:1;text-align:left"><div>完整备份</div><div class="label">JSON：身体数据、动作库、课程、训练记录</div></div>
			<span class="label">下载</span>
		</button>
		<button class="opt tap" onclick={exportCsv}>
			<div style="flex:1;text-align:left"><div>身体数据</div><div class="label">CSV，可重新导入</div></div>
			<span class="label">下载</span>
		</button>
	</div>

	<div class="card stack">
		<div class="h2" style="margin:0">账户</div>
		<button class="btn ghost block" onclick={logout}>退出登录</button>
	</div>

	{#if isMock}
		<div class="card stack danger">
			<div class="h2" style="margin:0">危险操作</div>
			<div class="label">恢复为初始示例数据，无法撤销</div>
			<label class="field"><span class="label">输入「重置」确认</span><input bind:value={resetText} /></label>
			<button class="btn block red" disabled={resetText.trim() !== '重置'} onclick={reset}>重置全部数据</button>
		</div>
	{/if}
</div>

<style>
	.back { width: 44px; height: 44px; border-radius: 50%; background: var(--card); border: 1px solid var(--line); display: grid; place-items: center; font-size: 26px; line-height: 1; padding-bottom: 3px; }
	.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--yellow); flex: none; }
	.dot.ok { background: var(--green); }
	.dot.off { background: var(--red); }
	.opt { display: flex; align-items: center; gap: 12px; width: 100%; padding: 12px 0; border-top: 1px solid var(--line); }
	.opt:first-of-type { border-top: 0; padding-top: 0; }
	.times { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
	.times input { min-width: 0; }
	.danger { border-color: #f6cfcc; }
	.red { background: var(--red); }
</style>
