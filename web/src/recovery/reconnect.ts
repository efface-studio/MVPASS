// Runs only in the synthetic offline document. Never reload a form the user
// was filling out, and never replay a POST, OAuth callback or API request.
(() => {
  let timer: number | undefined;
  let checking = false;
  let delay = 10000;

  async function reconnect() {
    if (document.hidden || checking || !navigator.onLine) return;
    checking = true;
    window.clearTimeout(timer);
    try {
      // A Wi-Fi link alone does not mean the site is reachable. The static
      // script is same-origin and the probe carries no query or credentials.
      const response = await fetch("/offline-init.js", {
        method: "HEAD", cache: "no-store", credentials: "omit", redirect: "error",
        signal: AbortSignal.timeout?.(6000),
      });
      if (response.ok && response.headers.get("Content-Type")?.includes("javascript")) {
        location.reload();
        return;
      }
    } catch {
      // Wait for the next connectivity change or a visible-page probe.
    }
    checking = false;
    delay = Math.min(60000, delay * 2);
    timer = window.setTimeout(reconnect, delay);
  }

  window.addEventListener("online", reconnect);
  document.addEventListener("visibilitychange", reconnect);
  // Some networks lose upstream access while navigator.onLine stays true.
  if (navigator.onLine) timer = window.setTimeout(reconnect, delay);
})();
