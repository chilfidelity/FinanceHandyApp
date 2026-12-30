/** @file mobile-sw.js
 * @brief Service Worker der Handy-App: hält nur die Programmdateien für offline bereit, nie Daten.
 *
 * Anfragen an Google (Drive, Anmeldung) und alles, was nicht in PROGRAM steht, gehen unverändert ans Netz.
 * Programmdateien kommen zuerst aus dem Netz; nur ohne Netz aus dem Zwischenspeicher. So wirkt ein Update sofort.
 * Neue Module der Handy-App hier eintragen (tests/handy.test.mjs prüft das).
 */
const CACHE = "finanz-handy-programm-29";
const PROGRAM = [
  "mobile.html",
  "mobile.css",
  "mobile.mjs",
  "mobile-config.mjs",
  "mobile.webmanifest",
  "favicon.svg",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "dom.mjs",
  "notes.mjs",
  "assistant.mjs",
  "routing.mjs",
  "knowledge-select.mjs",
  "note-scope.mjs",
  "validity.mjs",
  "cash.mjs",
  "documents.mjs",
  "casebook.mjs",
  "family.mjs",
  "shopping.mjs",
  "handy-sync.mjs",
  "handy-phone.mjs",
  "security-names.mjs",
  "handy-store.mjs",
  "handy-lock.mjs",
  "mobile-overview.mjs",
  "mobile-invest.mjs",
  "handy-invest-view.mjs",
  "handy-market.mjs",
  "target-plan.mjs",
  "display-names.mjs",
  "mobile-lock.mjs",
  "mobile-assistant.mjs",
  "redaction.mjs",
  "markdown.mjs"
];
const scope = new URL(self.registration.scope);
const programUrls = new Set(PROGRAM.map((name) => new URL(name, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([...programUrls]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => /^finanz-handy-programm-\d+$/.test(name) && name !== CACHE)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  url.search = "";
  url.hash = "";
  if (request.method !== "GET" || !programUrls.has(url.href)) return;
  event.respondWith(
    // no-cache: beim Server nachfragen statt Browser-Zwischenspeicher, sonst mischt sich nach einem Update kurz
    // neues und altes Programm (fehlende Exporte, leere Seite).
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(url.href, copy));
        }
        return response;
      })
      .catch(() => caches.match(url.href).then((hit) => hit || Response.error()))
  );
});
