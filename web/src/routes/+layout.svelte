<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api } from '#lib/api';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let ready = $state(false);

	// 统一用 1.75 描边的线性图标（自绘简化图形，避免各图标风格不一致）
	const nav = [
		{ href: '/', label: '看板', paths: ['M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z', 'M9.5 20.5v-6h5v6'] },
		{ href: '/train', label: '训练', paths: ['M3.5 9.5v5', 'M6.5 7v10', 'M17.5 7v10', 'M20.5 9.5v5', 'M6.5 12h11'] },
		{ href: '/body', label: '身体', paths: ['M4.5 4.5v15h15', 'm8 14.5 3.2-4.2 3.1 2.2L19 6.5'] },
		{ href: '/plan', label: '计划', paths: ['M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z', 'M8 2.5v3.5', 'M16 2.5v3.5', 'M4 9.5h16'] },
		{ href: '/settings', label: '设置', desk: true, paths: ['M4 8h8', 'M17.5 8H20', 'M4 16h2.5', 'M12 16h8', 'M15 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z', 'M9.5 13.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z'] }
	];

	const isLogin = $derived(page.url.pathname === '/login');
	const active = (href: string) => (href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href));

	$effect(() => {
		if (isLogin) { ready = true; return; }
		api.me().then(() => (ready = true)).catch(() => goto('/login'));
	});

	// 注册 service worker（推送要用；http 下的非 localhost 会被浏览器拒绝）
	$effect(() => {
		if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
		navigator.serviceWorker.register('/sw.js').catch(() => {});
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Reshape</title>
</svelte:head>

{#if isLogin}
	{@render children()}
{:else if ready}
	<div class="shell">
		<aside>
			<div class="brand">Reshape</div>
			{#each nav as n}
				<a href={n.href} class:on={active(n.href)} class:desk={n.desk}>
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
						{#each n.paths as d}<path {d} />{/each}
					</svg>
					<span>{n.label}</span>
				</a>
			{/each}
		</aside>
		<main>{@render children()}</main>
	</div>
{/if}

<style>
	.shell { min-height: 100dvh; }
	main { max-width: 1080px; margin: 0 auto; padding: 24px 20px 110px; }
	aside { position: fixed; z-index: 10; bottom: 0; left: 0; right: 0; display: flex; justify-content: space-around; background: var(--card); border-top: 1px solid var(--line); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
	aside a { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; color: #b4b8be; padding: 4px 12px; position: relative; }
	aside a.on { color: var(--ink); }
	aside a.desk { display: none; }
	aside a.on::before { content: ''; position: absolute; top: -9px; width: 28px; height: 3px; border-radius: 2px; background: var(--ink); }
	.brand { display: none; }
	@media (min-width: 900px) {
		aside { top: 0; right: auto; width: 220px; flex-direction: column; justify-content: flex-start; gap: 4px; border-top: 0; border-right: 1px solid var(--line); padding: 28px 16px; }
		aside a { flex-direction: row; gap: 12px; font-size: 15px; padding: 12px 14px; border-radius: 14px; color: var(--muted); }
		aside a.desk { display: flex; }
		aside a.on { background: var(--ink); color: #fff; }
		aside a.on::before { display: none; }
		.brand { display: block; font-size: 22px; font-weight: 600; padding: 0 14px 24px; }
		main { margin-left: calc(220px + max(0px, (100vw - 220px - 1080px) / 2)); margin-right: auto; padding: 40px 40px 60px; }
	}
</style>
