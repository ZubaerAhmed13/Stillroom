import { byId, isOwner } from './store.mjs';
import { date, esc, icon, knownTint, previewUrl, request, settings, tintFrom } from './ui.mjs';

const root = document.querySelector('#photo');
const button = (action, name, label) => `<button class="round" type="button" data-photo="${action}" aria-label="${label}" title="${label}">${icon(name)}</button>`;
root.innerHTML = `<div class="photo-frame"></div><p class="stage-message" role="alert" hidden></p>
  <header class="photo-top" data-row="bar">${button('leave', 'left', 'Close photo')}<div class="stage-title"><strong></strong><span></span></div>${button('slideshow', 'play', 'Slideshow')}${button('later', 'later', 'Watch later')}${button('favourite', 'heart', 'Favourite')}${button('more', 'more', 'More')}</header>
  <nav class="photo-nav">${button('previous', 'left', 'Previous photo')}${button('next', 'right', 'Next photo')}</nav>`;
const $ = query => root.querySelector(query);
const frame = $('.photo-frame');
export const photo = { items: [], item: null, playing: false };
let hooks = {}, timer, wanted, quietTimer;
// Buttons fade after a moment. A tap, the mouse or a remote button brings them back.
function reveal() {
  clearTimeout(quietTimer);
  root.classList.remove('bare');
  if (settings.get('cleanReels', true)) quietTimer = setTimeout(() => { if (!root.querySelector('header:hover, nav:hover') && !document.querySelector('#sheet').open && document.documentElement.dataset.photoBar !== '1') root.classList.add('bare'); }, 3000);
}
export const connectPhoto = value => { hooks = value; };

function paint() {
  const { item, items } = photo;
  $('.stage-title strong').textContent = item.title;
  $('.stage-title span').textContent = date(item.created) + ' · ' + (items.findIndex(entry => entry.id === item.id) + 1) + ' of ' + items.length;
  for (const [action, on] of [['later', item.later], ['favourite', item.favourite]]) $('[data-photo="' + action + '"]').setAttribute('aria-pressed', String(Boolean(on)));
  $('[data-photo="favourite"]').hidden = !isOwner();
  $('[data-photo="slideshow"]').innerHTML = icon(photo.playing ? 'pause' : 'play');
  $('[data-photo="slideshow"]').hidden = items.length < 2;
  $('.photo-nav').hidden = items.length < 2;
}

function schedule() {
  clearTimeout(timer);
  if (photo.playing) timer = setTimeout(() => stepPhoto(1), 6000);
}

export async function openPhoto(items, item) {
  photo.items = items.some(entry => entry.id === item.id) ? items : [item, ...items];
  photo.item = item;
  wanted = item.id;
  if (root.hidden) reveal();
  root.hidden = false;
  document.querySelector('#app').inert = true;
  document.documentElement.classList.add('watching');
  $('.stage-message').hidden = true;
  frame.classList.remove('zoomed');
  root.style.setProperty('--tint', knownTint(item.id) || 'rgb(60, 92, 78)');
  frame.innerHTML = item.poster ? `<img src="${previewUrl(item)}" alt="${esc(item.title)}">` : '';
  paint();
  if (!root.contains(document.activeElement)) $('[data-photo="leave"]').focus({ preventScroll: true });
  try {
    const { url } = await request('/api/media/' + item.id + '/link');
    const image = new Image();
    image.alt = item.title;
    image.onload = () => {
      if (wanted !== item.id) return;
      const tint = tintFrom(image, item.id);
      if (tint) root.style.setProperty('--tint', tint);
      frame.textContent = '';
      frame.append(image);
      schedule();
    };
    image.onerror = () => { if (wanted === item.id) { $('.stage-message').textContent = 'This photo could not be opened.'; $('.stage-message').hidden = false; schedule(); } };
    image.src = url;
  } catch (error) { $('.stage-message').textContent = error.message; $('.stage-message').hidden = false; }
}

export function closePhoto() {
  if (root.hidden) return;
  clearTimeout(timer);
  clearTimeout(quietTimer);
  document.documentElement.dataset.photoBar = '';
  photo.playing = false;
  photo.item = wanted = null;
  root.hidden = true;
  frame.textContent = '';
  document.querySelector('#app').inert = false;
  document.documentElement.classList.remove('watching');
}

export function stepPhoto(step) {
  const { items, item } = photo;
  if (!item || items.length < 2) return;
  const index = items.findIndex(entry => entry.id === item.id);
  hooks.moved(items[(index + step + items.length) % items.length]);
}

const actions = {
  leave: () => hooks.leave(), next: () => stepPhoto(1), previous: () => stepPhoto(-1), more: () => hooks.menu(photo.item),
  later: () => hooks.toggleLater(photo.item), favourite: () => hooks.toggleFavourite(photo.item),
  slideshow: () => { photo.playing = !photo.playing; paint(); schedule(); }
};
root.addEventListener('click', event => {
  const target = event.target.closest('[data-photo]');
  if (target) { event.stopPropagation(); actions[target.dataset.photo](); }
});
root.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && (event.movementX || event.movementY)) reveal(); });
let press, lastTap = 0;
frame.addEventListener('pointerdown', event => { press = { x: event.clientX, y: event.clientY }; });
frame.addEventListener('pointerup', event => {
  if (!press) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  press = null;
  if (frame.classList.contains('zoomed') && Math.hypot(dx, dy) > 10) return;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { stepPhoto(dx < 0 ? 1 : -1); return; }
  if (dy > 90) { hooks.leave(); return; }
  if (Date.now() - lastTap < 320) { frame.classList.toggle('zoomed'); lastTap = 0; } else { lastTap = Date.now(); if (root.classList.contains('bare')) reveal(); else { clearTimeout(quietTimer); root.classList.add('bare'); } }
});

export function photoKey(key) {
  if (root.hidden || document.querySelector('#sheet').open) return false;
  if (!['left', 'right', 'next', 'previous'].includes(key)) reveal();
  const inBar = $('.photo-top').contains(document.activeElement) && document.documentElement.dataset.photoBar === '1';
  if (key === 'up') { document.documentElement.dataset.photoBar = '1'; $('[data-photo="slideshow"]:not([hidden]), [data-photo="later"]').focus(); return true; }
  if (key === 'down') { document.documentElement.dataset.photoBar = ''; root.tabIndex = -1; root.focus(); return true; }
  if (inBar) return false;
  if (key === 'left' || key === 'previous') { stepPhoto(-1); return true; }
  if (key === 'right' || key === 'next') { stepPhoto(1); return true; }
  if (key === 'ok' || key === 'toggle') { actions.slideshow(); return true; }
  return false;
}
document.addEventListener('stillroom:item', ({ detail }) => {
  if (!photo.item) return;
  photo.items = photo.items.map(item => item.id === detail.id ? byId(item.id) || item : item);
  if (photo.item.id === detail.id) { photo.item = byId(detail.id) || photo.item; paint(); }
});
