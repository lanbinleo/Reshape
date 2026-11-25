// Reshape service worker：只处理推送，不做离线缓存（v0.1）
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
	let d = { title: 'Reshape', body: '', url: '/' };
	try {
		if (event.data) d = { ...d, ...event.data.json() };
	} catch {
		if (event.data) d.body = event.data.text();
	}
	event.waitUntil(
		self.registration.showNotification(d.title, {
			body: d.body,
			icon: '/icon.svg',
			badge: '/icon.svg',
			tag: 'reshape',
			data: { url: d.url }
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = event.notification.data?.url || '/';
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
			for (const c of list) {
				if ('focus' in c) {
					c.navigate(url);
					return c.focus();
				}
			}
			return self.clients.openWindow(url);
		})
	);
});

// 浏览器轮换订阅时重新登记，避免推送静默失效
self.addEventListener('pushsubscriptionchange', (event) => {
	event.waitUntil(
		(async () => {
			const sub = event.newSubscription ?? (await self.registration.pushManager.getSubscription());
			if (!sub) return;
			await fetch('/api/push/subscribe', {
				method: 'POST',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(sub.toJSON())
			});
		})()
	);
});
