const CACHE_VERSION = "lvshu-shell-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// 不注册 fetch 处理器：API、Agent 流、凭证与案件数据均不进入 Service Worker 缓存。
