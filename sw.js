// Cache hors-ligne. Change VERSION à chaque mise à jour du code pour forcer le rafraîchissement.
const VERSION = "v22";
const FILES = ["./", "./index.html", "./app.js", "./foods.js", "./nutri.js", "./corps.js", "./ai.js", "./rappels.js", "./manifest.webmanifest",
  "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// réseau d'abord (pour avoir les mises à jour), cache si hors-ligne
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // les appels à l'IA (api.groq.com) et toute autre origine passent directement, sans cache
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // no-cache : demande toujours au serveur si le fichier a changé (sinon Safari garde l'ancien ~10 min)
    fetch(e.request.url, { cache: "no-cache" })
      .then((r) => { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

// rappels : iOS 18.4+ affiche la notification tout seul, les autres passent par ici (même contenu)
self.addEventListener("push", (e) => {
  let n = {};
  try { n = e.data.json().notification || {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(n.title || "Suivi Calories", { body: n.body || "", tag: n.tag, lang: "fr", icon: "./icons/icon-192.png" }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((l) => (l[0] ? l[0].focus() : self.clients.openWindow("./"))));
});
