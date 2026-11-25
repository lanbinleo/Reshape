<script lang="ts">
	// 底部弹层（手机）/ 居中对话框（电脑），带滑入动画
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';

	let { title, subtitle = '', onclose, children }: { title: string; subtitle?: string; onclose: () => void; children: Snippet } = $props();

	let panel: HTMLDivElement;
	let prevFocus: HTMLElement | null = null;

	onMount(() => {
		prevFocus = document.activeElement as HTMLElement | null;
		const overflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		// 焦点移到弹层里的第一个可聚焦元素
		queueMicrotask(() => {
			const first = panel?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
			first?.focus();
		});
		return () => {
			document.body.style.overflow = overflow;
			prevFocus?.focus?.();
		};
	});

	// Tab 在弹层内循环，Esc 关闭
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
			return;
		}
		if (e.key !== 'Tab' || !panel) return;
		const items = [...panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled'));
		if (!items.length) return;
		const first = items[0];
		const last = items[items.length - 1];
		if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first.focus();
		}
	}
</script>

<svelte:window onkeydown={onKey} />
<div class="bg" onclick={onclose} role="presentation"></div>
<div class="sheet" role="dialog" aria-modal="true" aria-label={title} bind:this={panel} tabindex="-1">
	<div class="grab"></div>
	<div class="head">
		<div style="flex:1;min-width:0">
			<div class="title">{title}</div>
			{#if subtitle}<div class="sub">{subtitle}</div>{/if}
		</div>
		<button class="x" onclick={onclose} aria-label="关闭">
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
		</button>
	</div>
	<div class="body">{@render children()}</div>
</div>

<style>
	.bg { position: fixed; inset: 0; z-index: 50; background: rgba(20, 22, 25, 0.35); animation: f 0.2s ease both; }
	.sheet { position: fixed; z-index: 51; left: 0; right: 0; bottom: 0; max-height: 88dvh; display: flex; flex-direction: column; background: var(--card); border-radius: 28px 28px 0 0; padding: 8px 20px calc(20px + env(safe-area-inset-bottom)); animation: up 0.32s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
	.grab { width: 40px; height: 4px; border-radius: 2px; background: var(--line); margin: 0 auto 12px; }
	.head { display: flex; align-items: flex-start; gap: 12px; padding: 4px 0 14px; border-bottom: 1px solid var(--line); margin-bottom: 16px; }
	.title { font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
	.sub { font-size: 13px; color: var(--muted); margin-top: 3px; }
	.body { overflow-y: auto; overscroll-behavior: contain; }
	.x { width: 44px; height: 44px; border-radius: 50%; background: var(--soft); display: grid; place-items: center; color: var(--muted); flex: none; }
	@media (min-width: 900px) {
		.sheet { left: 50%; right: auto; bottom: auto; top: 50%; width: 520px; transform: translate(-50%, -50%); border-radius: 28px; padding: 20px 24px; animation: zoom 0.25s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
		.grab { display: none; }
	}
	@keyframes f { from { opacity: 0; } }
	@keyframes up { from { transform: translateY(100%); } }
	@keyframes zoom { from { opacity: 0; transform: translate(-50%, -46%) scale(0.97); } }
</style>
