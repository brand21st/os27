/* Engage web push service worker (phase 6).
 *
 * Shows notifications sent by journey "Notification" steps. The payload comes from the worker's
 * WebPushSender: { title, body, url, unsubscribeUrl }. Clicking opens `url`; the "Turn off"
 * action opens the one-click opt-out page for that organization.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function safeUrl(url) {
  try {
    const u = new URL(url, self.location.origin);
    return u.protocol === "https:" || u.origin === self.location.origin ? u.href : null;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    return;
  }
  if (typeof data.title !== "string" || typeof data.body !== "string") return;
  const url = safeUrl(data.url) || `${self.location.origin}/me`;
  const off = safeUrl(data.unsubscribeUrl);
  event.waitUntil(
    self.registration.showNotification(data.title.slice(0, 60), {
      body: data.body.slice(0, 200),
      data: { url, off },
      actions: off ? [{ action: "off", title: "Turn off" }] : [],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, off } = event.notification.data || {};
  const target = event.action === "off" && off ? off : url;
  if (!target) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url === target && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
