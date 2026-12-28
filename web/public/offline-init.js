// Optional: a blocked registration must not affect the current document.
if (window.isSecureContext && window.top === window && "serviceWorker" in navigator && !navigator.serviceWorker.controller) {
  navigator.serviceWorker.register("/offline-worker.js", { updateViaCache: "none" }).catch(() => {});
}
