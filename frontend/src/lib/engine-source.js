// The browser's copy of the whole schedule (/api/schedule-data) for engine.js.
// Loaded in the background after the first confirmed answer, and revalidated
// by ETag whenever the server reports a different schedule version.
import { Engine } from './shared.js';

const RETRY_MS = 10_000;

export function createEngineSource({ fetchImpl = (...args) => globalThis.fetch(...args), now = () => globalThis.performance?.now() ?? Date.now(), defer } = {}) {
  let index = null, version = null, etag = null, loading = null, lastAttempt = -Infinity, lastWanted = null;
  const later = defer || (fn => (globalThis.requestIdleCallback ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200)));

  async function load() {
    if (loading) return loading;
    loading = (async () => {
      // no-store: the conditional request is ours, so an unchanged schedule is
      // a 304 we can see (and skip re-parsing), not a silent HTTP-cache 200.
      const response = await fetchImpl('/api/schedule-data', { cache: 'no-store', headers: etag && index ? { 'If-None-Match': etag } : {} });
      if (response.status === 304 && index) return;
      if (!response.ok) throw new Error(`schedule-data ${response.status}`);
      if (response.headers.get('X-Room-Finder-Cache') === 'offline') return;
      const data = await response.json();
      const built = Engine.build(data);
      index = built;
      version = data.version;
      etag = response.headers.get('ETag');
    })().finally(() => { loading = null; });
    return loading;
  }

  return {
    index: () => index,
    version: () => version,
    load,
    /** Ask for the copy matching a confirmed version; cheap and rate-limited. */
    want(serverVersion) {
      if (!serverVersion || serverVersion === version || loading) return;
      // A version not tried yet loads at once; asking again for the same one is rate-limited.
      if (serverVersion === lastWanted && now() - lastAttempt < RETRY_MS) return;
      lastWanted = serverVersion;
      lastAttempt = now();
      later(() => { load().catch(() => {}); });
    },
  };
}
