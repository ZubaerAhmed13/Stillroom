import { clock, freshOrder, swipeStep } from './gallery.mjs';
import { focusables, focusOn } from './focus.mjs';
import { byId, directUrl, isOwner, isTv, mediaLink, saveProgress } from './store.mjs';
import { ago, esc, icon, knownTint, previewUrl, settings, tintFrom } from './ui.mjs';

const root = document.querySelector('#reels');
const side = (action, name, label, extra = '') => `<button class="reel-button" type="button" data-reel="${action}" ${extra}>${icon(name)}<span>${label}</span></button>`;
root.innerHTML = `
  <div class="reel-glow" aria-hidden="true"></div>
  <div class="reel-track"></div>
  <header class="reel-top"><button class="round" type="button" data-reel="leave" aria-label="Close reels">${icon('left')}</button><strong></strong></header>
  <div class="reel-text"><h2></h2><p></p><p class="reel-hint">▲ ▼ next or previous &nbsp; ◀ ▶ skip &nbsp; OK pause and show buttons</p></div>
  <div class="reel-side">${side('mute', 'volume', 'Sound')}${side('later', 'later', 'Later')}${side('favourite', 'heart', 'Favourite')}${side('more', 'more', 'More')}
    <span class="reel-steps">${side('previous', 'arrowUp', 'Previous')}${side('next', 'down', 'Next')}</span></div>
  <button class="reel-sound" type="button" data-reel="mute" hidden>${icon('mute')} Turn on sound</button>
  <div class="reel-paused" aria-hidden="true">${icon('play')}</div>
  <div class="reel-line"><i></i><b></b></div>`;
const $ = query => root.querySelector(query);
const track = $('.reel-track');

export const reels = { items: [], index: 0, open: false, label: '', pool: null };
let hooks = {};
let slides = new Map();
let muted = false;
let moving = 0;
let seekTimer, quietTimer, aheadTimer, target = null;
export const connectReels = value => { hooks = value; };
// Slides are kept by position, because a random feed can show the same video again later.
const current = () => slides.get(reels.index);

/* The picture stays clean while a reel plays. Pausing, moving a mouse or the Tab key brings the names and buttons back. */
const canHover = matchMedia('(hover: hover)').matches;
const hides = () => settings.get('cleanReels', true);
export function reveal(time = 0) {
  clearTimeout(quietTimer);
  root.classList.remove('quiet');
  if (time) quietTimer = setTimeout(settle, time);
}
function settle() {
  const slide = current();
  if (!reels.open || !hides() || !slide || slide.video.paused) return;
  const busy = document.querySelector('#sheet').open || press || (canHover && root.querySelector('.reel-side:hover, .reel-top:hover')) ||
    (document.documentElement.dataset.input === 'keys' && document.activeElement.closest && document.activeElement.closest('.reel-side, .reel-top'));
  if (busy) { quietTimer = setTimeout(settle, 1200); return; }
  root.classList.add('quiet');
}
export function refreshQuiet() { if (hides()) reveal(600); else reveal(); }

function remember(leaving) {
  const slide = current();
  const item = reels.items[reels.index];
  if (slide && item && slide.video.currentTime > 1) saveProgress(item.id, 0, true, leaving);
}

function makeSlide(item) {
  const element = document.createElement('div');
  element.className = 'reel';
  element.innerHTML = `${item.poster ? `<img src="${previewUrl(item)}" alt="">` : ''}<video playsinline webkit-playsinline loop preload="none"></video><p class="stage-message" role="alert" hidden></p>`;
  const video = element.querySelector('video');
  const image = element.querySelector('img');
  const slide = { element, video, item, wanted: false, asked: false };
  if (image) image.addEventListener('load', () => { tintFrom(image, item.id); if (current() === slide) tint(item); });
  video.addEventListener('playing', () => { element.classList.add('ready'); if (current() === slide) loadAhead(slide); });
  video.addEventListener('timeupdate', () => { if (current() === slide && target === null) line(slide); });
  video.addEventListener('seeked', () => { target = null; });
  video.addEventListener('play', () => { 
    if (current() !== slide) return;
    if (root.classList.contains('paused')) reveal(900);
    root.classList.remove('paused');
  });
  video.addEventListener('pause', () => { if (current() === slide && !video.ended) { root.classList.add('paused'); reveal(); } });
  const show = text => { const message = element.querySelector('.stage-message'); message.textContent = text; message.hidden = false; };
  let retried = false;
  slide.load = (preload = 'auto', checked = false) => {
    video.preload = preload;
    if (slide.asked && !checked) return;
    slide.asked = true;
    const use = url => { if (!element.isConnected) return; video.src = url; if (slide.wanted) begin(slide); };
    const direct = !checked && directUrl(item);
    // Setting the address at once keeps the permission for sound that a tap or swipe gives.
    if (direct) use(direct); else mediaLink(item).then(link => use(link.url)).catch(error => show(error.message));
  };
  video.addEventListener('error', () => {
    if (!video.getAttribute('src')) return;
    if (retried) { show('This device could not play this video.'); return; }
    retried = true;
    slide.load('auto', true);
  });
  track.append(element);
  return slide;
}

// The next video loads only after the current one is well ahead, so they do not compete for the connection or decoder.
function loadAhead(slide) {
  clearTimeout(aheadTimer);
  const { video } = slide;
  const check = () => {
    if (current() !== slide || !reels.open) return;
    const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
    if (end < Math.min(video.duration || 0, video.currentTime + 12) - 0.5) { aheadTimer = setTimeout(check, 700); return; }
    const next = slides.get(reels.index + 1);
    if (next) next.load(isTv() ? 'metadata' : 'auto');
  };
  aheadTimer = setTimeout(check, 500);
}

function begin(slide) {
  slide.wanted = true;
  slide.video.muted = muted;
  if (!slide.asked) { slide.load(); return; }
  slide.video.preload = 'auto';
  if (!slide.video.getAttribute('src')) return;
  const attempt = slide.video.play();
  if (attempt) attempt.catch(error => {
    if (error.name !== 'NotAllowedError' || slide.video.muted) return;
    muted = slide.video.muted = true;
    $('.reel-sound').hidden = false;
    sound();
    slide.video.play().catch(() => {});
  });
}

const tint = item => root.style.setProperty('--tint', knownTint(item.id) || 'rgb(60, 92, 78)');
const line = ({ video }) => {
  const share = video.duration ? (target === null ? video.currentTime : target) / video.duration : 0;
  $('.reel-line i').style.transform = 'scaleX(' + share + ')';
};
function sound() {
  for (const button of root.querySelectorAll('.reel-side [data-reel="mute"]')) button.querySelector('.icon').outerHTML = icon(muted ? 'mute' : 'volume');
  if (!muted) $('.reel-sound').hidden = true;
}

export function paintReel() {
  const item = reels.items[reels.index];
  if (!item) return;
  $('.reel-top strong').textContent = reels.label;
  $('.reel-text h2').textContent = item.title;
  $('.reel-text p').textContent = (item.collectionName ? item.collectionName + ' · ' : '') + ago(item.created) + (reels.pool ? '' : ' · ' + (reels.index + 1) + ' of ' + reels.items.length);
  $('.reel-hint').hidden = !isTv() || settings.get('reelHint', 0) > 4;
  for (const [action, on] of [['later', item.later], ['favourite', item.favourite]]) $('[data-reel="' + action + '"]').setAttribute('aria-pressed', String(Boolean(on)));
  $('[data-reel="favourite"]').hidden = !isOwner();
  $('[data-reel="previous"]').disabled = reels.index === 0;
  $('[data-reel="next"]').disabled = reels.index >= reels.items.length - 1;
}

function place(offset = 0, animate = true) {
  track.classList.toggle('dragging', !animate);
  for (const [index, slide] of slides) slide.element.style.transform = 'translate3d(0, calc(' + (index - reels.index) * 100 + '% + ' + offset + 'px), 0)';
}

function render() {
  if (reels.pool) {
    const id = reels.items[reels.index].id;
    const recent = settings.get('recentReels', []).filter(old => old !== id).concat(id);
    settings.set('recentReels', recent.slice(-Math.max(1, Math.floor(reels.pool.length * 0.7))));
    // A random feed never ends: another random round is added before the last videos.
    if (reels.index >= reels.items.length - 3) {
      const last = reels.items.slice(-Math.min(6, reels.pool.length - 1)).map(item => item.id);
      reels.items = reels.items.concat(freshOrder(reels.pool, last));
    }
  }
  const keep = new Set([reels.index, reels.index + 1, reels.index - 1].filter(index => reels.items[index]));
  for (const index of keep) if (!slides.has(index)) slides.set(index, makeSlide(reels.items[index]));
  for (const [index, slide] of slides) {
    if (keep.has(index)) continue;
    slide.video.removeAttribute('src');
    slide.video.load();
    slide.element.remove();
    slides.delete(index);
  }
  clearTimeout(aheadTimer);
  for (const [index, slide] of slides) {
    const active = index === reels.index;
    slide.element.inert = !active;
    slide.wanted = active;
    if (!active) { slide.video.pause(); if (slide.video.readyState) slide.video.currentTime = 0; }
  }
  target = null;
  tint(reels.items[reels.index]);
  root.classList.remove('paused');
  paintReel();
  if (hides() && !root.classList.contains('quiet')) reveal(1500);
  begin(current());
}

// With `random`, the feed starts at `id` if there is one and then continues in a new random order.
export function openReels(items, id, label, { random = false } = {}) {
  if (!items.length) return false;
  if (reels.open && id && reels.items[reels.index].id === id) return true;
  if (reels.open) closeReels();
  reels.pool = random ? items : null;
  if (random) {
    const order = freshOrder(items, settings.get('recentReels', []));
    const first = order.find(item => item.id === id);
    items = first ? [first, ...order.filter(item => item !== first)] : order;
  }
  reels.items = items;
  reels.index = random ? 0 : Math.max(0, items.findIndex(item => item.id === id));
  reels.label = label;
  reels.open = true;
  root.hidden = false;
  document.querySelector('#app').inert = true;
  document.documentElement.classList.add('watching');
  settings.set('reelHint', settings.get('reelHint', 0) + 1);
  // Names and buttons show briefly when Reels opens and then stay out of the way.
  root.classList.remove('quiet');
  render();
  reveal(isTv() ? 4000 : 2500);
  place(0, false);
  root.tabIndex = -1;
  root.focus({ preventScroll: true });
  return true;
}

export function closeReels() {
  if (!reels.open) return;
  remember();
  reels.open = false;
  clearTimeout(quietTimer);
  clearTimeout(aheadTimer);
  for (const slide of slides.values()) { slide.video.removeAttribute('src'); slide.video.load(); }
  slides = new Map();
  track.textContent = '';
  root.hidden = true;
  document.querySelector('#app').inert = false;
  document.documentElement.classList.remove('watching');
}

export function stepReel(step) {
  const next = reels.index + step;
  if (next < 0 || next >= reels.items.length) {
    place(step < 0 ? 40 : -40);
    setTimeout(() => place(0), 140);
    return false;
  }
  if (Date.now() - moving < 260) return false;
  moving = Date.now();
  remember();
  reels.index = next;
  render();
  // The browser needs one frame with the new slide in place before it can move.
  requestAnimationFrame(() => place(0));
  hooks.moved(reels.items[next]);
  return true;
}

function pause() {
  const slide = current();
  if (!slide) return;
  if (slide.video.paused) begin(slide); else slide.video.pause();
}

function skip(seconds) {
  const { video } = current();
  if (!video.duration) return;
  target = Math.max(0, Math.min(video.duration - 0.2, (target === null ? video.currentTime : target) + seconds));
  line(current());
  const label = $('.reel-line b');
  label.textContent = clock(target) + ' / ' + clock(video.duration);
  label.classList.add('on');
  root.classList.add('seeking');
  clearTimeout(seekTimer);
  seekTimer = setTimeout(() => { video.currentTime = target; setTimeout(() => { label.classList.remove('on'); root.classList.remove('seeking'); }, 700); }, 180);
}

const actions = {
  leave: () => hooks.leave(), next: () => stepReel(1), previous: () => stepReel(-1),
  mute: () => { muted = !muted; const slide = current(); if (slide) slide.video.muted = muted; sound(); },
  later: () => hooks.toggleLater(reels.items[reels.index]), favourite: () => hooks.toggleFavourite(reels.items[reels.index]),
  more: () => { const slide = current(); if (slide) slide.video.pause(); hooks.menu(reels.items[reels.index]); }
};
root.addEventListener('click', event => {
  const button = event.target.closest('[data-reel]');
  if (!button) return;
  event.stopPropagation();
  if (!root.classList.contains('paused')) reveal(2500);
  actions[button.dataset.reel]();
});

let press = null;
root.addEventListener('pointerdown', event => {
  if (event.target.closest('button') || event.button) return;
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: Date.now(), line: Boolean(event.target.closest('.reel-line')) };
  try { root.setPointerCapture(event.pointerId); } catch (error) { /* optional */ }
  if (press.line) toLine(event);
});
function toLine(event) {
  const { video } = current();
  if (!video.duration) return;
  target = Math.max(0, Math.min(1, event.clientX / innerWidth)) * (video.duration - 0.2);
  skip(0);
}
let stroke = { x: 0, y: 0, at: 0 };
root.addEventListener('pointermove', event => {
  if (press && press.id === event.pointerId) {
    if (press.line) { toLine(event); return; }
    const dy = event.clientY - press.y;
    if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(event.clientX - press.x)) {
      const edge = (dy > 0 && reels.index === 0) || (dy < 0 && reels.index === reels.items.length - 1);
      place(edge ? dy * 0.25 : dy, false);
    }
    return;
  }
  if (event.pointerType === 'mouse' && !isTv() && (event.movementX || event.movementY)) reveal(1800);
  // Some projector remotes move a pointer instead of sending arrow keys.
  // A clear upward or downward stroke then changes the reel.
  if (!isTv() || event.pointerType !== 'mouse' || !settings.get('pointerRemote', true) || event.target.closest('button')) { stroke = { x: 0, y: 0, at: stroke.at }; return; }
  stroke.x += event.movementX;
  stroke.y += event.movementY;
  if (Math.abs(stroke.y) < 85 || Math.abs(stroke.y) < Math.abs(stroke.x) * 1.15 || Date.now() - stroke.at < 650) return;
  const direction = stroke.y < 0 ? -1 : 1;
  stroke = { x: 0, y: 0, at: Date.now() };
  stepReel(direction);
}, { passive: true });
function release(event) {
  if (!press || press.id !== event.pointerId) return;
  const start = press;
  press = null;
  if (start.line) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (event.type === 'pointercancel') { place(0); return; }
  if (Math.hypot(dx, dy) < 10) { pause(); return; }
  const quick = Date.now() - start.at < 250 && Math.abs(dy) > 24;
  const step = swipeStep(dx, quick && Math.abs(dy) < 48 ? Math.sign(dy) * 48 : dy);
  if (!step || !stepReel(step)) place(0);
}
root.addEventListener('pointerup', release);
root.addEventListener('pointercancel', release);
let wheel = 0;
root.addEventListener('wheel', event => {
  event.preventDefault();
  if (Date.now() - wheel < 450 || Math.abs(event.deltaY) < 12) return;
  wheel = Date.now();
  stepReel(event.deltaY > 0 ? 1 : -1);
}, { passive: false });
document.addEventListener('visibilitychange', () => { if (reels.open && document.visibilityState === 'hidden') { remember(true); const slide = current(); if (slide) slide.video.pause(); } });
document.addEventListener('stillroom:item', ({ detail }) => {
  if (!reels.open) return;
  const fresh = item => item.id === detail.id ? byId(item.id) || item : item;
  reels.items = reels.items.map(fresh);
  if (reels.pool) reels.pool = reels.pool.map(fresh);
  paintReel();
});

export function reelKey(key, event) {
  if (!reels.open || document.querySelector('#sheet').open) return false;
  if (event.key === 'Tab') reveal(4000);
  const buttons = $('.reel-side');
  const inside = buttons.contains(document.activeElement);
  const slide = current();
  if (inside && isTv()) {
    const list = focusables(buttons);
    const at = list.indexOf(document.activeElement);
    if (key === 'left') { root.focus(); return true; }
    if (key === 'up' || key === 'down') { focusOn(list[at + (key === 'up' ? -1 : 1)], { scroll: false }); return true; }
    if (key === 'right') return true;
    if (key === 'ok') return false;
  }
  if (key === 'up' || key === 'previous') { stepReel(-1); return true; }
  if (key === 'down' || key === 'next') { stepReel(1); return true; }
  if (key === 'left' || key === 'rewind') { skip(-5); return true; }
  if (key === 'right' || key === 'forward') {
    // While paused on a TV, Right opens the buttons beside the video.
    if (key === 'right' && isTv() && slide && slide.video.paused) focusOn(focusables(buttons)[0], { scroll: false }); else skip(5);
    return true;
  }
  if (key === 'toggle' || (key === 'ok' && !(document.activeElement && document.activeElement.closest('button')))) { pause(); return true; }
  if (key === 'play') { if (slide) begin(slide); return true; }
  if (key === 'pause') { if (slide) slide.video.pause(); return true; }
  if (key === 'stop') { hooks.leave(); return true; }
  const typed = event.key && event.key.length === 1 ? event.key.toLowerCase() : null;
  if (typed === ' ' || typed === 'k') { pause(); return true; }
  if (typed === 'm') { actions.mute(); return true; }
  if (typed === 'h') { settings.set('cleanReels', !hides()); refreshQuiet(); return true; }
  return false;
}
