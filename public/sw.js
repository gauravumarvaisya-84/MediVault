const CACHE_NAME = 'medivault-shell-v2';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/assets/medivault-emblem.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/icon-maskable-512.png',
];

let scheduledAlarms = [];
let alarmsSilent = false;
const firedAlarmKeys = new Set();

function evaluateOfflineServiceWorkerAlarms() {
  if (!Array.isArray(scheduledAlarms) || scheduledAlarms.length === 0) return;
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  for (const alarm of scheduledAlarms) {
    if (!alarm || !alarm.medicineName || !alarm.time) continue;
    const fireKey = `${alarm.id}:${todayIso}`;
    if (alarm.time === currentHHMM && !firedAlarmKeys.has(fireKey)) {
      firedAlarmKeys.add(fireKey);
      if (self.registration && typeof self.registration.showNotification === 'function') {
        const dosagePart = alarm.dosage ? ` — Dosage: ${alarm.dosage}` : '';
        self.registration
          .showNotification(`MediVault Medicine Reminder: ${alarm.medicineName}`, {
            body: `Daily ${alarm.slot} dose (${alarm.time})${dosagePart}`,
            tag: `medivault-sw-${fireKey}`,
            icon: '/assets/icon-192.png',
            silent: Boolean(alarmsSilent),
            requireInteraction: !alarmsSilent,
          })
          .catch(() => {});
      }
    }
  }
}

self.addEventListener('message', (event) => {
  const payload = event.data;
  if (payload && payload.type === 'MEDIVAULT_SYNC_DAILY_ALARMS') {
    scheduledAlarms = Array.isArray(payload.alarms) ? payload.alarms : [];
    alarmsSilent = Boolean(payload.silent);
    evaluateOfflineServiceWorkerAlarms();
  }
});

setInterval(evaluateOfflineServiceWorkerAlarms, 60_000);

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0 && 'focus' in clients[0]) {
        return clients[0].focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Strictly never cache cross-origin responses, API endpoints, or private document URLs
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.protocol === 'blob:' || url.protocol === 'data:') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        // Cache only same-origin static UI bundle assets (never private data responses)
        const isStaticAsset =
          url.pathname.startsWith('/assets/') ||
          url.pathname.startsWith('/ocr/') ||
          url.pathname === '/manifest.webmanifest';
        if (isStaticAsset && response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
