<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, isMock } from '#lib/api';

	let password = $state('');
	let err = $state('');
	let busy = $state(false);

	async function submit(e: Event) {
		e.preventDefault();
		busy = true;
		err = '';
		try {
			await api.login(password);
			goto('/');
		} catch (x) {
			err = (x as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<div class="wrap">
	<form class="card stack" onsubmit={submit}>
		<div>
			<div class="label">欢迎回来</div>
			<h1 class="h1">Reshape</h1>
		</div>
		<label class="field">
			<span class="label">密码</span>
			<input type="password" bind:value={password} autocomplete="current-password" />
		</label>
		{#if err}<div class="notice warn">{err}</div>{/if}
		<button class="btn block" disabled={busy || !password}>登录</button>
		{#if isMock}<div class="label">Mock 模式密码：reshape</div>{/if}
	</form>
</div>

<style>
	.wrap { min-height: 100dvh; display: grid; place-items: center; padding: 20px; }
	form { width: min(380px, 100%); }
</style>
