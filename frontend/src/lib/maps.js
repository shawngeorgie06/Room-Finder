// Leaflet and the shared map adapter are self-hosted classic scripts, loaded
// only when a map is first shown so the list views never pay for them.
let loading = null;

function script(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(el);
  });
}

export function loadLeaflet() {
  if (loading) return loading;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/static/vendor/leaflet/leaflet.css';
  document.head.appendChild(css);
  loading = script('/static/vendor/leaflet/leaflet.js')
    .then(() => script('/static/map.js'))
    .then(() => ({ L: window.L, RoomFinderMap: window.RoomFinderMap }))
    .catch(error => { loading = null; throw error; });
  return loading;
}
