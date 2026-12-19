const SHELL = 'mm-shell:v1', RUNTIME = 'mm-runtime:';
const APP_ORIGINS = new Set(['https://cdn.jsdelivr.net', 'https://raw.githubusercontent.com']);
const travel = /^(?:\/$|\/(?:t|b|p|x|en|shi|a|updates|achievements)(?:\/|$))/;
let shellETag, shellSave;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([self.clients.claim(), fetch('/').then(saveShell).catch(() => {})]));
});

function saveShell(response) {
  if (!response.ok || new URL(response.url).origin !== self.location.origin || !response.headers.get('content-type')?.includes('text/html')) return Promise.resolve();
  const etag = response.headers.get('etag');
  if (etag && etag === shellETag) return shellSave;
  const job = Promise.resolve(shellSave).catch(() => {}).then(() => storeShell(response));
  shellETag = etag;
  shellSave = job;
  job.catch(() => { if (shellSave === job) { shellSave = null; shellETag = null; } });
  return job;
}

async function storeShell(response) {
  const content = await response.clone().text();
  const json = /<script type="application\/json" id="boot">([^<]+)<\/script>/.exec(content)?.[1];
  if (!json) return;
  const { v, p, j, s, local } = JSON.parse(json);
  if (!/^a-[0-9a-f]{24}$/.test(v) || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(p)) return;
  const open = async (file, integrity) => {
    if (!/^sha256-[A-Za-z0-9+/=]+$/.test(integrity)) throw new Error('Unverified shell asset');
    const request = url => new Request(url, { integrity, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache' });
    const a = request(local === true ? `/_preview/${v}/${file}` : `https://cdn.jsdelivr.net/gh/${p}@${v}/${file}`);
    const b = request(`https://raw.githubusercontent.com/${p}/${v}/${file}`);
    const ok = r => { if (!r.ok) throw new Error('Missing shell asset'); return r; };
    const first = pinned(a, v).then(ok);
    return local === true ? first : first.catch(() => pinned(b, v).then(ok));
  };
  await Promise.all([open('a.js', j), open('s.css', s)]);
  const cache = await caches.open(SHELL);
  await cache.put('/', response);
  const versions = (await caches.keys()).filter(name => name.startsWith(RUNTIME));
  const previous = versions.filter(name => name !== RUNTIME + v).at(-1);
  await Promise.all(versions.filter(name => name !== previous && name !== RUNTIME + v).map(name => caches.delete(name)));
}

async function navigation(request, event) {
  try {
    const response = await fetch(request);
    if (new URL(request.url).pathname === '/') event.waitUntil(saveShell(response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    const saved = await (await caches.open(SHELL)).match('/');
    if (saved) return saved;
    throw error;
  }
}

async function pinned(request, version) {
  const cache = await caches.open(RUNTIME + version);
  const key = new URL(request.url); key.hash = ''; key.searchParams.set('sri', request.integrity);
  const saved = await cache.match(key.href);
  if (saved) {
    const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', await saved.clone().arrayBuffer()))));
    if (request.integrity === 'sha256-' + digest) return saved;
    await cache.delete(key.href);
  }
  const response = await fetch(request);
  if (response.ok && response.type !== 'opaque') await cache.put(key.href, response.clone());
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && url.origin === self.location.origin && travel.test(url.pathname) && url.pathname !== '/admin/') {
    event.respondWith(navigation(request, event));
  } else if ((APP_ORIGINS.has(url.origin) || (url.origin === self.location.origin && url.pathname.startsWith('/_preview/')))
    && request.credentials === 'omit' && /^sha256-[A-Za-z0-9+/=]+$/.test(request.integrity)) {
    const version = /(?:@|\/)(a-[0-9a-f]{24})\//.exec(url.pathname)?.[1];
    if (version) event.respondWith(pinned(request, version));
  }
});
