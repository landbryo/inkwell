// Shows a page of Inkwell's own when the server can't be reached. It keeps no copies of anything: pages always come
// from the server, so an installed app is never out of date and no writing is left on the device.
const OFFLINE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Can’t reach Inkwell</title>
<style>
  :root { color-scheme: light dark; font: 1.0625rem/1.5 system-ui, sans-serif; color: light-dark(#1b1d33, #eceef8); background: light-dark(#eef0f6, #10111c); }
  body { margin: 0; min-height: 100dvh; display: grid; place-content: center; justify-items: center; gap: 1rem; padding: 1.5rem; box-sizing: border-box; text-align: center; }
  svg { width: 7rem; fill: none; stroke: currentColor; stroke-width: 4; }
  h1 { font: 650 1.6rem/1.2 Georgia, serif; margin: 0; }
  p { margin: 0; max-width: 24rem; }
  button { font: inherit; font-weight: 600; min-height: 2.75rem; padding: 0.5rem 1.25rem; border: 0; border-radius: 10px; color: light-dark(#fff, #10111c); background: light-dark(#2b4bc9, #8aa1ff); }
</style>
<svg viewBox="8 0 104 116" aria-hidden="true"><path d="M42 14h36v18c0 6 26 12 26 34v28c0 8-6 14-14 14H30c-8 0-14-6-14-14V66c0-22 26-28 26-34z"/><rect x="37" y="5" width="46" height="13" rx="4.5" fill="currentColor"/></svg>
<h1>Can’t reach Inkwell</h1>
<p>Check your connection. If that’s fine, the server may be restarting, so try again in a minute.</p>
<button onclick="location.reload()">Try again</button>
<script>addEventListener('online', () => location.reload())</script>
</html>`;

const offline = () => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  // Leave sign-in alone, both Inkwell's own and that of a login proxy in front of it.
  if (/^\/(api|oauth2|sign-in)\//.test(new URL(request.url).pathname)) return;
  // A redirect to a login page is passed on for the browser to follow. A 502 or above comes from a proxy with no
  // Inkwell behind it, and an installed app has no reload button to get past that.
  event.respondWith(fetch(request).then((res) => (res.status >= 502 ? offline() : res), offline));
});
