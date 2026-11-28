/* eslint-disable no-undef */
/**
 * MedGuardian AI — Firebase Cloud Messaging Service Worker
 * Handles background web push notifications and Taken / Skipped action clicks.
 * No private keys or secrets are stored here.
 */

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch (_) {
    payload = { notification: { title: 'Medication Reminder', body: event.data.text() } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || 'Medication Reminder';
  const options = {
    body: notif.body || "It's time for your scheduled medication.",
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    data,
    requireInteraction: true,
    actions: [
      { action: 'taken', title: 'Taken' },
      { action: 'skipped', title: 'Skipped' }
    ]
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const medId = data.medicineId || '';
  const action = event.action || '';
  const baseUrl = data.actionUrl || '/app/medicines';
  const targetUrl = medId && (action === 'taken' || action === 'skipped')
    ? `${baseUrl}?medId=${encodeURIComponent(medId)}&action=${encodeURIComponent(action)}`
    : baseUrl;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return null;
    })
  );
});
