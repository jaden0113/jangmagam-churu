/* 장마감 츄르 service worker.
 * - 페이지 이동/내 투자 API·현재 시세 API(GET): 네트워크 우선, 실패하면 저장본, 그것도 없으면 오프라인 화면
 * - /_next/static, 아이콘: 캐시 우선 (파일 이름에 해시가 있어 바뀌지 않음)
 * - 차트 이미지(/media): 저장본을 바로 보여주고 뒤에서 갱신
 * - 푸시 알림(push)을 받아 표시하고, 누르면 해당 화면을 연다
 * - POST/PATCH/DELETE 와 다른 사이트 요청은 건드리지 않음
 * 캐시 이름의 버전을 올리면 옛 캐시는 새 워커가 켜질 때 지워집니다.
 */
const VERSION = "v22";
const STATIC_CACHE = `magam-static-${VERSION}`;
const PAGE_CACHE = `magam-pages-${VERSION}`;
const MEDIA_CACHE = `magam-media-${VERSION}`;
const KEEP = [STATIC_CACHE, PAGE_CACHE, MEDIA_CACHE];
const OFFLINE_URL = "/offline";
const NETWORK_TIMEOUT_MS = 6000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        cache.addAll([OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"]),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !KEEP.includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "clear-private") {
    // 로그아웃할 때: 저장해 둔 내 투자 화면과 데이터를 지웁니다.
    event.waitUntil(caches.delete(PAGE_CACHE));
  }
});

function cacheable(response) {
  return response && response.ok && !response.redirected && response.type === "basic";
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function networkFirst(request, { fallbackToOffline }) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT_MS);
    if (cacheable(response)) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackToOffline) {
      const offline = await caches.match(OFFLINE_URL);
      if (offline) return offline;
    }
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (cacheable(response)) cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (cacheable(response)) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await refresh) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  if (path === "/sw.js" || path.startsWith("/api/cron") || path.startsWith("/api/admin")) return;
  if (path === "/admin" || path.startsWith("/admin/")) return;

  if (path.startsWith("/_next/static/") || path.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }
  if (path.startsWith("/media/")) {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, { fallbackToOffline: true }));
    return;
  }
  if (path.startsWith("/api/me/") || path === "/api/now") {
    event.respondWith(networkFirst(request, { fallbackToOffline: false }));
    return;
  }
  if (path === "/manifest.webmanifest") {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
  }
});

// ---- 푸시 알림 ----
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "장마감 츄르";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/now" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/now", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          return client.navigate(target).then((c) => (c || client).focus()).catch(() => client.focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
