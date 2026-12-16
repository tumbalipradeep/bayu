export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Only register when served over http(s) (not file://)
  if (!location.protocol.startsWith('http')) return;

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      // If a new SW is found, activate it on next load; no aggressive skipWaiting to avoid surprises.
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          // installed + existing controller => update ready (next reload)
        });
      });
    } catch (err) {
      console.warn('Bayu SW registration failed:', err);
    }
  });
}
