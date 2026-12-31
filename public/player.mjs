import { canResume, clock, isVideo, remoteKey, seekStep } from './gallery.mjs';
import { focusables, focusOn, step } from './focus.mjs';
import { BOARD, boardCell } from './previews.mjs';
import { byId, directUrl, isOwner, isTv, mediaLink, playsSmooth, resolveList, saveProgress } from './store.mjs';
import { ago, date, esc, flash, icon, knownTint, previewUrl, settings, tintFrom } from './ui.mjs';

const root = document.querySelector('#player');
const $ = query => root.querySelector(query);
const button = (action, name, label, extra = '') => `<button class="round" type="button" data-player="${action}" aria-label="${label}" title="${label}" ${extra}>${icon(name)}</button>`;
root.innerHTML = `
  <div class="stage" tabindex="-1">
    <div class="glow" aria-hidden="true"></div>
    <img class="still" alt="" hidden>
    <video playsinline webkit-playsinline preload="auto"></video>
    <div class="shade" aria-hidden="true"></div>
    <div class="spinner" aria-hidden="true"></div>
    <p class="stage-message" role="alert" hidden></p>
    <button class="sound-hint" type="button" data-player="mute" hidden>${icon('mute')} Turn on sound</button>
    <div class="skip-flash" data-side="left" aria-hidden="true"><b></b></div>
    <div class="skip-flash" data-side="right" aria-hidden="true"><b></b></div>
    <div class="speed-flash" aria-hidden="true" hidden>2× speed</div>
    <div class="stage-top">
      ${button('leave', 'down', 'Close player')}
      <div class="stage-title"><strong></strong><span></span></div>
      ${button('settings', 'settings', 'Playback settings')}
    </div>
    <div class="touch-row">${button('previous', 'previous', 'Previous video')}${button('toggle', 'play', 'Play')}${button('next', 'next', 'Next video')}</div>
    <div class="stage-bottom">
      <div class="scrub" role="slider" tabindex="0" data-first aria-label="Position" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">
        <div class="peek" hidden><canvas></canvas><b></b></div>
        <div class="track"><i class="buffered"></i><i class="played"></i><i class="knob"></i></div>
      </div>
      <div class="bar" data-row="bar">
        <div class="bar-side">${button('previous', 'previous', 'Previous video')}${button('back', 'back10', 'Back 10 seconds')}${button('toggle', 'play', 'Play')}${button('forward', 'forward10', 'Forward 10 seconds')}${button('next', 'next', 'Next video')}
          <span class="volume">${button('mute', 'volume', 'Mute')}<input type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume" data-pointer></span>
          <span class="times"><span class="now">0:00</span> / <span class="total">0:00</span></span></div>
        <div class="bar-side">${button('later', 'later', 'Watch later')}${button('favourite', 'heart', 'Favourite')}${button('playlist', 'playlistAdd', 'Add to a playlist')}${button('settings', 'settings', 'Playback settings')}${button('pip', 'pip', 'Picture in picture', 'data-pointer')}${button('full', 'full', 'Full screen', 'data-pointer')}</div>
      </div>
      <div class="shelf"><h2>Up next</h2><div class="shelf-row" data-row="scroll"></div></div>
    </div>
    <div class="next-card" hidden><span>Up next in <b>6</b></span><strong></strong><div><button class="button primary" type="button" data-player="next-now">Play now</button><button class="button" type="button" data-player="next-cancel">Cancel</button></div></div>
  </div>
  <div class="mini-bar"><button class="mini-open" type="button" data-player="open"><strong></strong><span></span></button>${button('toggle', 'play', 'Play')}${button('close', 'close', 'Close video')}</div>
  <div class="watch-info"></div>`;
const stage = $('.stage');
const video = $('video');
const scrub = $('.scrub');
const still = $('.still');
const board = new Image();

export const player = { item: null, list: null, listKey: null, mode: null };
let hooks = { leave() {}, open() {}, menu() {}, playlist() {}, sheet() {}, toggleLater() {}, toggleFavourite() {} };
let pending = null; // where a skip will land before the video catches up
let commitTimer, hideTimer, saveTimer, countdown, sleepTimer, heldRate;
let lastSaved = 0;
let linkExpires = Infinity;
let retried = false;
let presses = 0;
let sleepUntil = null;

export const connectPlayer = value => { hooks = { ...hooks, ...value }; };
const length = () => Number.isFinite(video.duration) && video.duration ? video.duration : (player.item && player.item.duration) || 0;
const shown = () => pending === null ? video.currentTime : pending;
const neighbour = step => {
  const videos = player.list.items.filter(isVideo);
  const index = videos.findIndex(entry => entry.id === player.item.id);
  return videos[index + step];
};
const upcoming = () => {
  const videos = player.list.items.filter(isVideo);
  const index = videos.findIndex(entry => entry.id === player.item.id);
  return videos.slice(index + 1).concat(videos.slice(0, Math.max(0, index))).slice(0, 24);
};

export function controls(visible, focus) {
  clearTimeout(hideTimer);
  if (player.mode !== 'full') return;
  root.classList.toggle('controls', visible);
  if (visible) {
    if (focus) focusOn(focus, { scroll: false });
    if (!video.paused && !video.ended) hideTimer = setTimeout(() => {
      const busy = document.querySelector('#sheet').open || (document.documentElement.dataset.input === 'keys' && !isTv() && $('.bar').contains(document.activeElement));
      if (busy) controls(true); else controls(false);
    }, isTv() ? 4000 : 2500);
  } else if (stage.contains(document.activeElement)) stage.focus({ preventScroll: true });
}

function paint() {
  const total = length();
  const now = Math.min(shown(), total || Infinity);
  const share = total ? now / total : 0;
  $('.played').style.transform = 'scaleX(' + share + ')';
  $('.knob').style.left = share * 100 + '%';
  let ahead = 0;
  for (let index = 0; index < video.buffered.length; index++) if (video.buffered.start(index) <= now + 1) ahead = Math.max(ahead, video.buffered.end(index));
  $('.buffered').style.transform = 'scaleX(' + (total ? Math.min(1, ahead / total) : 0) + ')';
  $('.now').textContent = clock(now);
  $('.total').textContent = clock(total);
  scrub.setAttribute('aria-valuemax', String(Math.round(total)));
  scrub.setAttribute('aria-valuenow', String(Math.round(now)));
  scrub.setAttribute('aria-valuetext', clock(now) + ' of ' + clock(total));
  $('.mini-bar').style.setProperty('--share', share);
}

function paintState() {
  const playing = !video.paused && !video.ended;
  root.classList.toggle('playing', playing);
  for (const element of root.querySelectorAll('[data-player="toggle"]')) {
    const name = video.ended ? 'restore' : playing ? 'pause' : 'play';
    if (element.dataset.icon !== name) { element.innerHTML = icon(name); element.dataset.icon = name; }
    element.setAttribute('aria-label', video.ended ? 'Play again' : playing ? 'Pause' : 'Play');
  }
  $('.volume button').innerHTML = icon(video.muted || !video.volume ? 'mute' : 'volume');
  $('.volume input').value = video.muted ? 0 : video.volume;
  if (!video.muted) $('.sound-hint').hidden = true;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

export function paintItem() {
  const { item } = player;
  if (!item) return;
  const place = item.collectionName || player.list.label;
  for (const element of root.querySelectorAll('.stage-title strong, .mini-open strong')) element.textContent = item.title;
  $('.stage-title span').textContent = place + ' · ' + ago(item.created);
  $('.mini-open span').textContent = place;
  for (const [action, on] of [['later', Boolean(item.later)], ['favourite', Boolean(item.favourite)]]) {
    for (const element of root.querySelectorAll('[data-player="' + action + '"]')) {
      element.setAttribute('aria-pressed', String(on));
      if (action === 'favourite') element.hidden = !isOwner();
    }
  }
  for (const element of root.querySelectorAll('[data-player="playlist"]')) element.hidden = !isOwner();
  for (const element of root.querySelectorAll('[data-player="previous"]')) element.disabled = !neighbour(-1);
  for (const element of root.querySelectorAll('[data-player="next"]')) element.disabled = !upcoming().length;
  const next = upcoming();
  const small = entry => `<button class="up-next" type="button" data-player="pick" data-id="${entry.id}">
    <span class="thumb">${entry.poster ? `<img src="${previewUrl(entry)}" alt="" loading="lazy">` : icon('play')}${entry.duration ? `<b class="badge">${clock(entry.duration)}</b>` : ''}</span>
    <span class="up-text"><strong>${esc(entry.title)}</strong><small>${esc(entry.collectionName || ago(entry.created))}</small></span></button>`;
  $('.shelf-row').innerHTML = next.map(small).join('');
  $('.shelf').hidden = !next.length;
  if (isTv()) { $('.watch-info').innerHTML = ''; return; }
  $('.watch-info').innerHTML = `<div class="watch-main"><h1>${esc(item.title)}</h1>
      <p class="muted">${esc(place)} · ${date(item.created)}${item.duration ? ' · ' + clock(item.duration) : ''}</p>
      <div class="watch-actions">
        <button class="button" type="button" data-player="later" aria-pressed="${Boolean(item.later)}">${icon('later')} Watch later</button>
        ${isOwner() ? `<button class="button" type="button" data-player="favourite" aria-pressed="${Boolean(item.favourite)}">${icon('heart')} Favourite</button>
        <button class="button" type="button" data-player="playlist">${icon('playlistAdd')} Playlist</button>` : ''}
        <button class="button" type="button" data-player="more">${icon('more')} More</button></div>
      ${item.description ? `<p class="watch-text">${esc(item.description)}</p>` : ''}</div>
    <aside class="watch-next"><header><h2>Up next</h2><label class="switch">Autoplay <input type="checkbox" data-setting="autoplay" ${settings.get('autoplay', true) ? 'checked' : ''}><i></i></label></header>
      ${next.length ? next.map(small).join('') : '<p class="muted">This is the only video in this list.</p>'}</aside>`;
}

function store(leaving) {
  const { item } = player;
  if (!item || !video.currentTime || video.readyState < 1) return;
  const total = length();
  const done = video.ended || Boolean(total && video.currentTime > total * 0.95);
  lastSaved = Date.now();
  saveProgress(item.id, done ? 0 : video.currentTime, done, leaving);
  player.item = byId(item.id) || item;
}

function cancelNext() {
  clearInterval(countdown);
  $('.next-card').hidden = true;
}

async function source(item, checked) {
  const direct = !checked && directUrl(item);
  if (direct) { linkExpires = Infinity; return direct; }
  const link = await mediaLink(item);
  linkExpires = link.expires || Infinity;
  return link.url;
}

export async function play(item, listKey, { from } = {}) {
  if (player.item && player.item.id !== item.id) store();
  cancelNext();
  clearTimeout(commitTimer);
  pending = null;
  retried = false;
  const same = player.item && player.item.id === item.id && video.getAttribute('src');
  player.item = item;
  player.listKey = listKey;
  player.list = resolveList(listKey);
  if (!player.list.items.some(entry => entry.id === item.id)) player.list = { ...player.list, items: [item, ...player.list.items] };
  root.hidden = false;
  setMode('full');
  paintItem();
  $('.stage-message').hidden = true;
  if (same) { controls(true, isTv() ? scrub : null); if (video.paused) start(); return; }
  root.classList.add('waiting');
  still.hidden = !item.poster;
  if (item.poster) still.src = previewUrl(item);
  root.style.setProperty('--tint', knownTint(item.id) || 'rgb(60, 92, 78)');
  root.classList.toggle('tall', Boolean(item.height && item.height > item.width));
  board.removeAttribute('src');
  if (item.board) board.src = previewUrl(item, 'board');
  video.loop = settings.get('loop', false);
  controls(true, isTv() ? scrub : null);
  if (!isTv() && root.contains(document.activeElement) === false) stage.focus({ preventScroll: true });
  try {
    const url = await source(item);
    if (player.item !== item && (!player.item || player.item.id !== item.id)) return;
    const begin = from !== undefined ? from : canResume(item) ? item.position : 0;
    video.src = url;
    if (begin) {
      video.addEventListener('loadedmetadata', () => { video.currentTime = begin; }, { once: true });
      if (from === undefined) flash('Resumed at ' + clock(begin));
    }
    video.playbackRate = settings.get('speed', 1);
    start();
    describeMedia();
  } catch (error) { fail(error.message); }
}

function start() {
  const attempt = video.play();
  if (attempt) attempt.catch(error => {
    if (error.name !== 'NotAllowedError' || video.muted) { paintState(); return; }
    // Browsers may block sound until the first press.
    video.muted = true;
    $('.sound-hint').hidden = false;
    video.play().catch(paintState);
  });
}

function fail(message) {
  root.classList.remove('waiting');
  $('.stage-message').textContent = message;
  $('.stage-message').hidden = false;
  controls(true);
}

export function setMode(mode) {
  if (player.mode === mode) return;
  player.mode = mode;
  root.dataset.mode = mode || '';
  document.documentElement.classList.toggle('watching', mode === 'full');
  document.documentElement.classList.toggle('in-player', mode === 'full');
  document.documentElement.classList.toggle('has-mini', mode === 'mini');
  document.querySelector('#app').inert = mode === 'full';
  if (mode === 'full') root.scrollTop = 0;
  if (mode === 'mini') { cancelNext(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
}

export function stop({ leaving } = {}) {
  if (!player.item) return;
  store(leaving);
  cancelNext();
  clearTimeout(sleepTimer);
  sleepUntil = null;
  clearTimeout(commitTimer);
  pending = null;
  const old = player.item;
  player.item = null;
  video.pause();
  video.removeAttribute('src');
  video.load();
  setMode(null);
  root.hidden = true;
  root.classList.remove('controls', 'playing', 'waiting');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
  return old;
}

// Leaving the watch page keeps a video going in the corner, except on a TV.
export function minimise() {
  if (!player.item) return;
  if (isTv() || video.paused || video.ended) stop(); else { store(); setMode('mini'); }
}

export function toggle() {
  if (video.ended) { cancelNext(); video.currentTime = 0; }
  if (video.paused) start(); else video.pause();
}

function seekTo(time, wait = 0) {
  pending = Math.max(0, Math.min(time, Math.max(0, length() - 0.3)));
  cancelNext();
  paint();
  clearTimeout(commitTimer);
  // Several quick presses become one jump, so a TV does not stop after every press.
  commitTimer = setTimeout(() => { video.currentTime = pending; }, wait);
}

function peek(time, visible = true) {
  const box = $('.peek');
  const { item } = player;
  box.hidden = !visible || !length();
  if (box.hidden) return;
  const share = time / length();
  $('.peek b').textContent = clock(time);
  const canvas = $('.peek canvas');
  canvas.hidden = !(item.board && board.complete && board.naturalWidth);
  if (!canvas.hidden) {
    const cell = boardCell(item.width, item.height);
    if (canvas.width !== cell.width) canvas.width = cell.width;
    if (canvas.height !== cell.height) canvas.height = cell.height;
    const index = Math.min(BOARD.columns * BOARD.rows - 1, Math.floor(share * BOARD.columns * BOARD.rows));
    canvas.getContext('2d').drawImage(board, index % BOARD.columns * cell.width, Math.floor(index / BOARD.columns) * cell.height, cell.width, cell.height, 0, 0, cell.width, cell.height);
  }
  const wide = scrub.clientWidth;
  const half = box.offsetWidth / 2;
  box.style.left = Math.max(half, Math.min(wide - half, share * wide)) + 'px';
}

let flashTimer, flashTotal = 0, flashSide;
function skipBy(seconds, wait) {
  const side = seconds < 0 ? 'left' : 'right';
  flashTotal = side === flashSide ? flashTotal + Math.abs(seconds) : Math.abs(seconds);
  flashSide = side;
  for (const element of root.querySelectorAll('.skip-flash')) {
    element.classList.toggle('on', element.dataset.side === side);
    if (element.dataset.side === side) element.firstChild.textContent = (side === 'left' ? '−' : '+') + flashTotal + ' s';
  }
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    for (const element of root.querySelectorAll('.skip-flash')) element.classList.remove('on');
    flashSide = null;
  }, 700);
  seekTo(shown() + seconds, wait);
}

export function go(step) {
  const target = step > 0 ? upcoming()[0] : neighbour(-1);
  if (target) hooks.open(target, player.listKey, { replace: true });
}

export function setSleep(minutes) {
  clearTimeout(sleepTimer);
  sleepUntil = minutes ? Date.now() + minutes * 60000 : null;
  if (minutes) sleepTimer = setTimeout(() => { video.pause(); sleepUntil = null; flash('Sleep timer: video paused.'); }, minutes * 60000);
}
export const playback = {
  get speed() { return video.playbackRate; },
  set speed(value) { video.playbackRate = value; settings.set('speed', value); },
  get smooth() { return player.item && player.item.smooth ? playsSmooth(player.item) : null; },
  async setSmooth(on) {
    settings.set('quality', on ? 'smooth' : 'original');
    if (!player.item) return;
    const { item } = player;
    const time = video.currentTime;
    const paused = video.paused;
    const url = await source(item);
    if (player.item !== item) return;
    video.addEventListener('loadedmetadata', () => { video.currentTime = time; }, { once: true });
    video.src = url;
    video.playbackRate = settings.get('speed', 1);
    if (!paused) start();
  },
  get loop() { return video.loop; },
  set loop(value) { video.loop = value; settings.set('loop', value); },
  get sleep() { return sleepUntil ? Math.max(1, Math.round((sleepUntil - Date.now()) / 60000)) : 0; }
};

async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
      if (video.videoWidth > video.videoHeight && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
    } else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  } catch (error) { flash('Full screen is not available in this browser.'); }
}

function describeMedia() {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  const { item } = player;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: item.title, artist: 'Stillroom', album: item.collectionName || '',
    artwork: item.poster ? [{ src: previewUrl(item), type: 'image/jpeg' }] : []
  });
  const handle = (name, action) => { try { navigator.mediaSession.setActionHandler(name, action); } catch (error) { /* not supported here */ } };
  handle('play', start); handle('pause', () => video.pause());
  handle('seekbackward', () => skipBy(-10)); handle('seekforward', () => skipBy(10));
  handle('previoustrack', () => go(-1)); handle('nexttrack', () => go(1));
  handle('seekto', event => seekTo(event.seekTime));
}

const actions = {
  toggle, leave: () => hooks.leave(), close: () => { stop(); hooks.closed(); }, open: () => hooks.open(player.item, player.listKey, {}),
  back: () => skipBy(-10, 200), forward: () => skipBy(10, 200), previous: () => go(-1), next: () => go(1),
  mute: () => { video.muted = !video.muted; if (!video.muted && !video.volume) video.volume = 0.5; },
  later: () => hooks.toggleLater(player.item), favourite: () => hooks.toggleFavourite(player.item), playlist: () => hooks.playlist([player.item.id]),
  settings: () => hooks.sheet(), more: () => hooks.menu(player.item), full: fullscreen,
  pip: () => { if (document.pictureInPictureElement) document.exitPictureInPicture(); else if (video.requestPictureInPicture) video.requestPictureInPicture().catch(() => flash('Picture in picture is not available.')); },
  pick: element => hooks.open(byId(element.dataset.id), player.listKey, { replace: true }),
  'next-now': () => go(1), 'next-cancel': () => { cancelNext(); controls(true, isTv() ? scrub : null); }
};
root.addEventListener('click', event => {
  const target = event.target.closest('[data-player]');
  if (!target) return;
  event.stopPropagation();
  actions[target.dataset.player](target);
  if (player.mode === 'full') controls(true);
});
$('.volume input').addEventListener('input', event => { video.volume = Number(event.target.value); video.muted = !video.volume; });

video.addEventListener('timeupdate', () => {
  if (pending === null) paint();
  if (!video.paused && Date.now() - lastSaved > 15000) store();
});
// If this device cannot keep up with an original, change to the lighter copy by itself.
let frames = { total: 0, dropped: 0 };
setInterval(() => {
  if (!player.item || video.paused || !video.getVideoPlaybackQuality || playback.smooth !== false || document.hidden) return;
  const { totalVideoFrames: total, droppedVideoFrames: dropped } = video.getVideoPlaybackQuality();
  const shown = total - frames.total;
  const lost = dropped - frames.dropped;
  frames = { total, dropped };
  if (shown < 60 || lost / shown < 0.2) return;
  playback.setSmooth(true);
  flash('This device cannot play the original smoothly, so the 1080p version is playing.');
}, 4000);
video.addEventListener('emptied', () => { frames = { total: 0, dropped: 0 }; });
video.addEventListener('progress', paint);
video.addEventListener('loadedmetadata', () => {
  root.classList.toggle('tall', video.videoHeight > video.videoWidth);
  paint();
});
video.addEventListener('loadeddata', () => { still.hidden = true; });
still.addEventListener('load', () => { const tint = player.item && tintFrom(still, player.item.id); if (tint) root.style.setProperty('--tint', tint); });
video.addEventListener('seeked', () => {
  if (pending !== null && Math.abs(video.currentTime - pending) < 1) { pending = null; peek(0, false); }
  paint();
});
video.addEventListener('waiting', () => root.classList.add('waiting'));
for (const name of ['playing', 'canplay', 'seeked']) video.addEventListener(name, () => root.classList.remove('waiting'));
video.addEventListener('play', () => { cancelNext(); lastSaved = Date.now(); paintState(); controls(root.classList.contains('controls')); });
video.addEventListener('pause', () => { paintState(); if (!video.ended) store(); controls(true); });
video.addEventListener('volumechange', paintState);
video.addEventListener('ratechange', () => { root.classList.toggle('fast', Boolean(heldRate)); });
video.addEventListener('ended', () => {
  store();
  paintState();
  const next = upcoming()[0];
  if (!next || !settings.get('autoplay', true)) { controls(true, isTv() ? $('.bar [data-player="toggle"]') : null); return; }
  if (player.mode === 'mini') { play(next, player.listKey); setMode('mini'); return; }
  let left = 6;
  $('.next-card strong').textContent = next.title;
  $('.next-card b').textContent = left;
  $('.next-card').hidden = false;
  focusOn($('[data-player="next-now"]'), { scroll: false });
  clearInterval(countdown);
  countdown = setInterval(() => {
    left--;
    $('.next-card b').textContent = left;
    if (left <= 0) { cancelNext(); go(1); }
  }, 1000);
});
video.addEventListener('error', async () => {
  const { item } = player;
  if (!item || !video.getAttribute('src')) return;
  if (!retried || linkExpires <= Date.now() + 5000) {
    retried = true;
    const time = video.currentTime;
    try {
      const url = await source(item, true);
      if (!player.item || player.item.id !== item.id) return;
      video.addEventListener('loadedmetadata', () => { video.currentTime = time; }, { once: true });
      video.src = url;
      start();
      return;
    } catch (error) { /* show the message below */ }
  }
  fail('This device could not play this video. An MP4 with H.264 video works on almost every device.');
});
addEventListener('pagehide', () => store(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') store(true); });

// Dragging or pointing at the timeline.
const spot = event => {
  const box = scrub.getBoundingClientRect();
  return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * length();
};
let dragging = false;
scrub.addEventListener('pointerdown', event => {
  if (event.button) return;
  dragging = true;
  scrub.setPointerCapture(event.pointerId);
  root.classList.add('scrubbing');
  pending = spot(event);
  paint();
  peek(pending);
  event.preventDefault();
});
scrub.addEventListener('pointermove', event => {
  if (dragging) { pending = spot(event); paint(); peek(pending); clearTimeout(hideTimer); }
  else if (event.pointerType === 'mouse') peek(spot(event));
});
const drop = event => {
  if (!dragging) return;
  dragging = false;
  root.classList.remove('scrubbing');
  if (event.type === 'pointerup') seekTo(spot(event)); else pending = null;
  if (event.pointerType !== 'mouse') setTimeout(() => peek(0, false), 300);
  controls(true);
};
scrub.addEventListener('pointerup', drop);
scrub.addEventListener('pointercancel', drop);
scrub.addEventListener('pointerleave', () => { if (!dragging) peek(0, false); });

// Touch: tap shows controls, double tap skips, hold plays at double speed, pull down shrinks the player.
let press = null, tapTimer, lastTap = { at: 0, side: '' };
stage.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') { controls(true); return; }
  if (!press || press.id !== event.pointerId) return;
  const dy = event.clientY - press.y;
  const dx = event.clientX - press.x;
  if (!press.moved && Math.hypot(dx, dy) > 12) { press.moved = true; clearTimeout(press.hold); }
  if (press.moved && dy > 0 && dy > Math.abs(dx)) stage.style.transform = 'translateY(' + dy * 0.6 + 'px)';
});
stage.addEventListener('pointerdown', event => {
  if (event.target.closest('button, .scrub, input, .shelf') || event.button) return;
  press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, type: event.pointerType };
  if (event.pointerType !== 'mouse') press.hold = setTimeout(() => {
    if (video.paused) return;
    heldRate = video.playbackRate;
    video.playbackRate = 2;
    $('.speed-flash').hidden = false;
    controls(false);
  }, 450);
});
function release(event) {
  if (!press || press.id !== event.pointerId) return;
  const { x, y, moved, type, hold } = press;
  press = null;
  clearTimeout(hold);
  stage.style.transform = '';
  if (heldRate) { video.playbackRate = heldRate; heldRate = null; $('.speed-flash').hidden = true; return; }
  if (event.type === 'pointercancel') return;
  if (moved) {
    if (event.clientY - y > 90 && Math.abs(event.clientX - x) < event.clientY - y) hooks.leave();
    return;
  }
  if (type === 'mouse') {
    const again = Date.now() - lastTap.at < 300;
    lastTap.at = Date.now();
    clearTimeout(tapTimer);
    if (again) fullscreen(); else tapTimer = setTimeout(toggle, isTv() ? 0 : 220);
    return;
  }
  const box = stage.getBoundingClientRect();
  const share = (event.clientX - box.left) / box.width;
  const side = share < 0.35 ? 'left' : share > 0.65 ? 'right' : 'middle';
  const repeat = Date.now() - lastTap.at < 380 && lastTap.side === side;
  lastTap = { at: Date.now(), side };
  if (repeat) {
    clearTimeout(tapTimer);
    if (side === 'middle') { toggle(); lastTap.at = 0; } else skipBy(side === 'left' ? -10 : 10, 250);
    return;
  }
  tapTimer = setTimeout(() => controls(!root.classList.contains('controls')), 240);
}
stage.addEventListener('pointerup', release);
stage.addEventListener('pointercancel', release);
stage.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse' && !video.paused && !document.fullscreenElement && $('.next-card').hidden) controls(false); });
stage.addEventListener('contextmenu', event => { if (press) event.preventDefault(); });

addEventListener('keyup', () => { if (presses) { presses = 0; setTimeout(() => { if (pending === null) peek(0, false); }, 500); } });

// Returns true when the player has used the key.
export function playerKey(key, event) {
  if (player.mode !== 'full' || document.querySelector('#sheet').open) return false;
  const visible = root.classList.contains('controls');
  const active = document.activeElement;
  const onScrub = active === scrub || active === stage || active === document.body || !root.contains(active);
  const skipKey = direction => {
    presses++;
    controls(true, scrub);
    skipBy(direction * seekStep(presses), 380);
    peek(pending);
    return true;
  };
  if (!$('.next-card').hidden && key !== 'back') return false;
  if (key === 'toggle') { toggle(); controls(true); return true; }
  if (key === 'play') { start(); return true; }
  if (key === 'pause') { video.pause(); return true; }
  if (key === 'stop') { hooks.leave(); return true; }
  if (key === 'next') { go(1); return true; }
  if (key === 'previous') { go(-1); return true; }
  if (key === 'forward') return skipKey(1);
  if (key === 'rewind') return skipKey(-1);
  if (key === 'left' || key === 'right') {
    // Skipping always works at once, even when the controls are hidden.
    if (!visible || onScrub) return skipKey(key === 'left' ? -1 : 1);
    controls(true);
    return false;
  }
  if (key === 'ok') {
    if (visible && !onScrub) { controls(true); return false; }
    toggle();
    controls(true, scrub);
    return true;
  }
  if (key === 'up' || key === 'down') {
    if (!isTv() && onScrub && !$('.watch-info').contains(active)) {
      video.muted = false;
      video.volume = Math.max(0, Math.min(1, Math.round((video.volume + (key === 'up' ? 0.1 : -0.1)) * 10) / 10));
      controls(true);
      return true;
    }
    if (!isTv()) return false;
    if (!visible) { controls(true, scrub); return true; }
    if (key === 'up' && onScrub) { if (video.paused) controls(true); else controls(false); return true; }
    if (key === 'down' && onScrub) { controls(true, $('.bar [data-player="toggle"]')); return true; }
    step(key);
    controls(true);
    return true;
  }
  const typed = event.key && event.key.length === 1 ? event.key.toLowerCase() : null;
  if (!typed || (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) && active.type !== 'range')) return false;
  if (typed === ' ' && active && active.tagName === 'BUTTON' && root.contains(active)) return false;
  const shortcuts = {
    ' ': toggle, k: toggle, j: () => skipBy(-10, 150), l: () => skipBy(10, 150), f: fullscreen, m: actions.mute, n: () => go(1), p: () => go(-1),
    '<': () => { playback.speed = Math.max(0.25, playback.speed - 0.25); flash('Speed ' + playback.speed + '×'); },
    '>': () => { playback.speed = Math.min(3, playback.speed + 0.25); flash('Speed ' + playback.speed + '×'); }
  };
  if (/^\d$/.test(typed) && length()) { seekTo(length() * Number(typed) / 10); controls(true); return true; }
  if (!shortcuts[typed]) return false;
  shortcuts[typed]();
  controls(true);
  return true;
}
document.addEventListener('fullscreenchange', () => {
  const on = Boolean(document.fullscreenElement);
  document.documentElement.classList.toggle('is-full', on);
  for (const element of root.querySelectorAll('[data-player="full"]')) element.innerHTML = icon(on ? 'window' : 'full');
});
document.addEventListener('stillroom:item', ({ detail }) => {
  if (!player.item) return;
  player.list = { ...player.list, items: player.list.items.map(entry => entry.id === detail.id ? { ...entry, ...detail.changes } : entry) };
  if (player.item.id === detail.id) player.item = { ...player.item, ...detail.changes };
  paintItem();
});
