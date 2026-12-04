/* ============================================================
   LogiSync — Service Worker (PWA)
   - precache app shell + CDN
   - navigasi: network-first, fallback ke shell / halaman offline
   - aset statis: stale-while-revalidate
   - API Apps Script: network-only, klien mengantre transaksi
   ============================================================ */

var VERSION = "logisync-v1.0.0";
var SHELL_CACHE = VERSION + "-shell";
var RUNTIME_CACHE = VERSION + "-runtime";

var SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "https://cdn.tailwindcss.com",
  "https://cdn.jsdelivr.net/npm/alpinejs@3.14.1/dist/cdn.min.js",
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Space+Grotesk:wght@500;600;700&display=swap"
];

var OFFLINE_FALLBACK = [
  "<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">",
  "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
  "<title>Luring — LogiSync</title>",
  "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0F172A;color:#E2E8F0;font-family:system-ui,sans-serif;padding:24px}",
  "h1{font-size:18px;margin:0 0 8px}p{font-size:13px;line-height:1.6;color:#94A3B8;max-width:32ch;margin:0}",
  "button{margin-top:16px;border:1px solid #334155;background:transparent;color:#E2E8F0;padding:8px 14px;border-radius:6px;font-size:12px}</style>",
  "</head><body><div><h1>Halaman belum tersedia luring</h1>",
  "<p>Aplikasi belum pernah dibuka saat daring di perangkat ini. Sambungkan internet, buka sekali, lalu halaman ini akan tersedia offline.</p>",
  "<button onclick=\"location.reload()\">Coba lagi</button></div></body></html>"
].join("");

/* ---------- install: precache shell ---------- */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(function (cache) {
        return Promise.all(
          SHELL.map(function (url) {
            // Satu aset gagal (mis. CDN diblokir) tidak boleh membatalkan instalasi.
            return cache.add(new Request(url, { cache: "reload" })).catch(function () {
              return null;
            });
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

/* ---------- activate: buang cache versi lama ---------- */
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys.map(function (key) {
            return key.indexOf(VERSION) === 0 ? null : caches.delete(key);
          })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

/* ---------- pesan dari halaman ---------- */
self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data && event.data.type === "PING") {
    event.source.postMessage({ type: "PONG", version: VERSION });
  }
});

function isApiRequest(url) {
  return (
    url.hostname === "script.google.com" ||
    url.hostname === "script.googleusercontent.com"
  );
}

function isCacheableAsset(request) {
  var destination = request.destination;
  return (
    destination === "script" ||
    destination === "style" ||
    destination === "font" ||
    destination === "image"
  );
}

/* ---------- fetch ---------- */
self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url = new URL(request.url);

  if (isApiRequest(url)) {
    event.respondWith(
      fetch(request).catch(function () {
        return new Response(
          JSON.stringify({
            ok: false,
            offline: true,
            error: { code: "OFFLINE", status: 503, message: "Tidak ada koneksi ke API." },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      })
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstDocument(request));
    return;
  }

  if (url.origin === self.location.origin || isCacheableAsset(request)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

/* ---------- strategi ---------- */
async function networkFirstDocument(request) {
  try {
    var response = await fetch(request);
    var cache = await caches.open(SHELL_CACHE);
    cache.put("./index.html", response.clone());
    return response;
  } catch (error) {
    var exact = await caches.match(request);
    if (exact) return exact;
    var shell = await caches.match("./index.html");
    if (shell) return shell;
    return new Response(OFFLINE_FALLBACK, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
}

async function staleWhileRevalidate(request) {
  var cached = await caches.match(request);
  var network = fetch(request)
    .then(async function (response) {
      if (response && response.status === 200) {
        var cache = await caches.open(RUNTIME_CACHE);
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(function () {
      return cached;
    });
  return cached || network;
}
