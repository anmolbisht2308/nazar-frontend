// Nazar's service worker: only here so alerts can show as phone notifications.
// It caches nothing and never touches network requests.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let u = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin);
  // only ever open one of Nazar's own stock pages
  if (u.origin !== self.location.origin || !u.pathname.startsWith("/stock/")) u = new URL("/", self.location.origin);
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const w = wins.find((x) => new URL(x.url).origin === self.location.origin);
      if (!w) return self.clients.openWindow(u.href);
      // an open Nazar tab switches to the stock itself, without reloading
      w.postMessage({ type: "nazar-open", path: u.pathname });
      return w.focus();
    }),
  );
});
