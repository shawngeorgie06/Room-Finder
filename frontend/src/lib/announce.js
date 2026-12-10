// The app's single live region. It lives outside the app root so dialogs
// never make it inert, and every spoken update goes through announce().
let region = null;

export function mountAnnouncer(doc = document) {
  region = doc.createElement('div');
  region.id = 'announcer';
  region.className = 'sr-only';
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.setAttribute('data-live-region', '');
  doc.body.prepend(region);
  return region;
}

export function announce(message) {
  if (!region || !message) return;
  // Re-announcing identical text needs a change the screen reader can see.
  region.textContent = region.textContent === message ? `${message} ` : message;
}
