// One stack for every dialog and sheet: the top one is modal, everything else
// (including dialogs beneath it) is inert; Escape closes only the top one, and
// closing returns focus to whatever opened it, found again by its focus key if
// a re-render replaced the element.
const stack = [];
const blocked = new Map();
let savedOverflow = '';
let installed = false;

const top = () => stack[stack.length - 1];

function focusable(root) {
  return Array.from(root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]'))
    .filter(el => el.tabIndex >= 0 && !el.disabled && !el.closest('[inert]') && el.getClientRects().length);
}

function exempt(el, active) {
  return el === active.root || el.contains(active.root) || el.hasAttribute('data-live-region') || el.tagName === 'SCRIPT';
}

function update() {
  blocked.forEach((was, el) => { el.inert = was; });
  blocked.clear();
  const active = top();
  stack.forEach((entry, index) => {
    entry.root.setAttribute('aria-modal', String(entry === active));
  });
  if (!active) { document.body.style.overflow = savedOverflow; return; }
  // Make every sibling on the path from <body> to the active dialog inert.
  for (let node = active.root; node && node !== document.body; node = node.parentElement) {
    const parent = node.parentElement;
    if (!parent) break;
    for (const sibling of parent.children) {
      if (sibling === node || exempt(sibling, active) || sibling.hasAttribute('data-overlay-scrim')) continue;
      blocked.set(sibling, sibling.inert);
      sibling.inert = true;
    }
  }
  active.root.inert = false;
  document.body.style.overflow = 'hidden';
}

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener('keydown', event => {
    const active = top();
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      active.dismiss();
    } else if (event.key === 'Tab') {
      const items = focusable(active.root), first = items[0], last = items[items.length - 1];
      const inside = active.root.contains(document.activeElement);
      if (!first) { event.preventDefault(); active.root.focus(); return; }
      if (!inside || (event.shiftKey && (document.activeElement === first || document.activeElement === active.root))
          || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }, true);
  document.addEventListener('focusin', event => {
    const active = top();
    if (active && !active.root.contains(event.target) && !event.target.closest?.('[data-live-region]')) {
      (focusable(active.root)[0] || active.root).focus({ preventScroll: true });
    }
  });
}

export function openOverlay(root, dismiss, initial) {
  install();
  if (!root || stack.some(entry => entry.root === root)) return;
  if (!stack.length) savedOverflow = document.body.style.overflow;
  const launcher = document.activeElement;
  stack.push({ root, dismiss, launcher, key: launcher?.closest?.('[data-focus-key]')?.dataset.focusKey });
  root.tabIndex = -1;
  update();
  const target = initial === 'self' ? root : (initial && root.querySelector(initial)) || root.querySelector('[data-initial-focus]') || focusable(root)[0] || root;
  target.focus({ preventScroll: true });
}

export function closeOverlay(root) {
  const index = stack.findIndex(entry => entry.root === root);
  if (index < 0) return;
  const wasTop = index === stack.length - 1;
  const [entry] = stack.splice(index, 1);
  update();
  if (!wasTop) return;
  const visibleTarget = el => el && el.isConnected && !el.closest('[inert]') && el.getClientRects().length;
  const byKey = entry.key && Array.from(document.querySelectorAll('[data-focus-key]')).find(el => el.dataset.focusKey === entry.key);
  const target = visibleTarget(entry.launcher) ? entry.launcher : visibleTarget(byKey) ? byKey : null;
  if (target) target.focus({ preventScroll: true });
  else if (top()) (focusable(top().root)[0] || top().root).focus({ preventScroll: true });
}

export const overlayOpen = () => stack.length > 0;
