import { nearest, remoteKey } from './gallery.mjs';

const selector = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea, summary, [tabindex="0"]';
const textual = element => element && (element.tagName === 'TEXTAREA' ||
  (element.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file', 'range'].includes(element.type)));

// The topmost open layer keeps the arrow keys to itself.
function scope() {
  const sheet = document.querySelector('#sheet');
  if (sheet.open) return sheet;
  for (const id of ['player', 'photo', 'reels']) {
    const layer = document.getElementById(id);
    if (!layer.hidden && layer.dataset.mode !== 'mini') return layer;
  }
  return document.body;
}

function usable(element) {
  if (element.closest('[hidden], [inert], .skip') || element.dataset.pointer !== undefined && document.documentElement.dataset.layout === 'tv') return false;
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden';
}

export const focusables = (root = scope()) => [...root.querySelectorAll(selector)].filter(usable);

export function focusOn(element, { scroll = true } = {}) {
  if (!element) return false;
  element.focus({ preventScroll: true });
  if (scroll) reveal(element);
  const row = element.closest('[data-row]');
  if (row) {
    for (const old of row.querySelectorAll('[data-last]')) delete old.dataset.last;
    element.dataset.last = '';
  }
  return true;
}

export function reveal(element) {
  const row = element.closest('[data-row="scroll"]');
  const tv = document.documentElement.dataset.layout === 'tv';
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (row) {
    const box = element.getBoundingClientRect();
    const view = row.getBoundingClientRect();
    const start = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    // On a TV the focused card stays at the left edge. Elsewhere the row moves only when needed.
    if (tv || box.left < view.left + start || box.right > view.right - start) row.scrollTo({ left: row.scrollLeft + box.left - view.left - start, behavior });
  }
  const layer = scope();
  if (layer.id === 'player' || layer.id === 'reels') return;
  if (layer.tagName === 'DIALOG') { element.scrollIntoView({ block: 'nearest', behavior }); return; }
  const target = element.closest('[data-block]') || element;
  const box = target.getBoundingClientRect();
  const pinned = tv ? parseFloat(getComputedStyle(document.documentElement).fontSize) : 0;
  const top = (tv && document.querySelector('.spotlight') ? 14.5 : 4) * (pinned || 16);
  const bottom = innerHeight - (tv ? 1.5 * pinned : 90);
  if (box.top < top || (tv && row)) scrollBy({ top: box.top - top, behavior });
  else if (box.bottom > bottom) scrollBy({ top: Math.min(box.bottom - bottom, box.top - top), behavior });
}

// Moves focus one step. Returns false when nothing lies in that direction.
export function step(direction) {
  const root = scope();
  const all = focusables(root);
  if (!all.length) return false;
  const current = all.includes(document.activeElement) ? document.activeElement : null;
  if (!current) return focusOn(root.querySelector('[data-first]') || all.find(element => !element.closest('.rail')) || all[0]);
  const from = current.getBoundingClientRect();
  const row = current.closest('[data-row]');
  const pick = candidates => candidates[nearest(from, candidates.map(element => element.getBoundingClientRect()), direction)];
  const horizontal = direction === 'left' || direction === 'right';
  const rail = current.closest('.rail');
  let target;
  if (horizontal) {
    if (rail && direction === 'right') target = document.querySelector('#main [data-last]') || pick(all.filter(element => !element.closest('.rail')));
    else {
      if (row) target = pick(all.filter(element => element !== current && row.contains(element)));
      // Within a row of cards, Right stops at the last card and Left leads to the menu.
      if (!target && !(row && row.dataset.row === 'scroll' && direction === 'right')) {
        target = pick(all.filter(element => element !== current && !(row && row.contains(element)) && !element.closest('.rail')));
        const same = target && Math.min(target.getBoundingClientRect().bottom, from.bottom) > Math.max(target.getBoundingClientRect().top, from.top);
        if (!same) target = direction === 'left' ? root.querySelector('.rail [aria-current]') : null;
      }
    }
  } else {
    target = pick(all.filter(element => element !== current && !(row && row.dataset.row === 'scroll' && row.contains(element)) &&
      Boolean(element.closest('.rail')) === Boolean(rail)));
    const next = target && target.closest('[data-row="scroll"]');
    // Returning to a row lands on the card that was used last.
    if (next && !next.contains(current)) target = [...next.querySelectorAll('[data-last]')].filter(usable)[0] || focusables(next)[0] || target;
  }
  return focusOn(target);
}

export function installFocus({ back, intercept }) {
  const mode = value => { document.documentElement.dataset.input = value; };
  let lastPop = 0;
  addEventListener('popstate', () => { lastPop = Date.now(); });
  addEventListener('pointerdown', () => mode('pointer'), true);
  addEventListener('pointermove', event => {
    if (event.movementX || event.movementY) mode('pointer');
    // Remotes that move a pointer light up whatever they point at.
    if (document.documentElement.dataset.layout !== 'tv' || event.pointerType !== 'mouse') return;
    const target = event.target.closest && event.target.closest(selector);
    if (target && target !== document.activeElement && usable(target) && !textual(target)) target.focus({ preventScroll: true });
  }, { passive: true });
  addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = remoteKey(event);
    if (event.key === 'Tab' || key) mode('keys');
    if (intercept(key, event)) { event.preventDefault(); event.stopPropagation(); return; }
    if (!key) return;
    const active = document.activeElement;
    if (key === 'back') {
      if (document.querySelector('#sheet').open && event.key === 'Escape') return;
      event.preventDefault();
      // Some TVs also go back by themselves. Wait briefly so one press is one step.
      setTimeout(() => { if (Date.now() - lastPop > 250) back(); }, 60);
      return;
    }
    if (key === 'ok') {
      if (event.key !== 'Enter' && active && active !== document.body) { event.preventDefault(); active.click(); }
      return;
    }
    if (!['up', 'down', 'left', 'right'].includes(key) || event.shiftKey) return;
    if (textual(active)) {
      if (active.tagName === 'TEXTAREA') return;
      if (key === 'left' && active.selectionStart > 0) return;
      if (key === 'right' && active.selectionStart < active.value.length) return;
    }
    if (active && active.tagName === 'SELECT' && document.documentElement.dataset.layout !== 'tv' && (key === 'up' || key === 'down')) return;
    if (step(key)) event.preventDefault();
    else if (document.documentElement.dataset.layout === 'tv') event.preventDefault();
  }, true);
}
