import { buildGallery, canResume, clock, filters, homeRows, isReel, isUnmeasured, isVideo, moveItem, needsSmooth, shuffleMedia } from './gallery.mjs';
import { focusables, focusOn, installFocus } from './focus.mjs';
import { closePhoto, connectPhoto, openPhoto, photo, photoKey } from './photo.mjs';
import { connectPlayer, minimise, play, playback, player, playerKey, setMode, setSleep, stop } from './player.mjs';
import { previewFromLibrary } from './previews.mjs';
import { closeReels, connectReels, openReels, reelKey, reels, refreshQuiet } from './reels.mjs';
import { byId, isOwner, isTv, loadLibrary, mediaLink, patchItem, resolveList, setFavourite, setLater, state } from './store.mjs';
import { chooseFiles, freshFiles, pauseUpload, runUpload, uploading, uploadMarkup } from './upload.mjs';
import { ago, bytes, count, date, esc, flash, icon, knownTint, previewUrl, request, settings, tintFrom } from './ui.mjs';

const app = document.querySelector('#app');
const sheet = document.querySelector('#sheet');
const main = () => document.querySelector('#main');
const entry = location.pathname === '/invite' ? 'redeem' : location.pathname === '/setup' ? 'setup' : 'login';
const entryToken = entry === 'login' ? '' : location.hash.slice(1);
if (entryToken) history.replaceState(null, '', location.pathname);

/* Layout */
function looksLikeTv() {
  const agent = navigator.userAgent || '';
  if (/smart[- ]?tv|tizen|web0s|webos|hbbtv|\bAFT[A-Z0-9]+\b|google ?tv|android tv|bravia|viera|roku|appletv|netcast|vidaa|crkey/i.test(agent)) return true;
  // Android boxes and projectors have no touch screen. Tablets do.
  return /Android/i.test(agent) && !/Mobile/i.test(agent) && !navigator.maxTouchPoints;
}
function applyLayout() {
  if (new URLSearchParams(location.search).get('tv') === '1') settings.set('layout', 'tv');
  const chosen = settings.get('layout', 'auto');
  document.documentElement.dataset.layout = chosen === 'tv' || (chosen === 'auto' && looksLikeTv()) ? 'tv' : 'web';
}

/* Navigation. Every screen has its own address, so Back works on phones and TV remotes. */
let depth = 0;
let forward = false;
let lastPage = '/';
let shownPage = null;
const places = new Map();
const here = () => location.hash.slice(1) || '/';
const isOverlay = path => /^\/(watch|reels|photo)(\/|$)/.test(path);

// Finds the same button again after a page is drawn anew.
const keyOf = element => element.dataset.key || [element.id, element.dataset.action, element.dataset.to, element.dataset.value, element.dataset.id, element.dataset.list].join('|');
function rememberPlace() {
  if (isOverlay(here()) || !shownPage) return;
  const active = document.activeElement;
  const inside = active && main() && main().contains(active) && active !== main();
  places.set(shownPage, { key: inside ? keyOf(active) : (places.get(shownPage) || {}).key, top: scrollY });
}
function navigate(path, { replace } = {}) {
  if (path === here()) { route(); return; }
  rememberPlace();
  if (replace) { history.replaceState(null, '', '#' + path); route(); return; }
  forward = true;
  location.hash = path;
}
function leave() {
  if (depth > 0) history.back(); else navigate(lastPage === here() ? '/' : lastPage, { replace: true });
}
function back() {
  if (sheet.open) { closeSheet(); return; }
  if (!state.user) return;
  if (depth > 0) history.back();
  else if (here() !== '/') navigate('/', { replace: true });
}
addEventListener('hashchange', () => {
  const popped = !forward;
  forward = false;
  depth = Math.max(0, depth + (popped ? -1 : 1));
  if (state.user) route(popped);
});

const openPath = (item, key) => (item.kind === 'photo' ? '/photo/' : isReel(item) && !key.startsWith('p:') && key !== 'pick' && key !== 'shuffle' ? '/reels/' : '/watch/') + item.id + '/' + encodeURIComponent(key);

function route(popped = false) {
  const path = here();
  const [, view = '', id = '', rawKey = ''] = path.split('/');
  let key = 'new';
  try { key = decodeURIComponent(rawKey) || 'new'; } catch (error) { /* use the default list */ }
  if (view !== 'reels') closeReels();
  if (view !== 'photo') closePhoto();
  if (view !== 'watch' && player.mode === 'full') minimise();
  if (isOverlay(path)) {
    if (!shownPage) renderPage('/');
    if (view === 'reels') {
      if (player.item) stop();
      // The Reels page mixes everything at random. A collection or search keeps its own order.
      const random = !rawKey || key === 'reels';
      const list = resolveList(random ? 'reels' : key);
      const feed = random ? list.items : list.items.filter(isReel);
      const item = byId(id);
      const items = item && !feed.some(one => one.id === id) ? [item, ...feed] : feed;
      if (openReels(items, id, list.label, { random })) {
        if (!id) history.replaceState(null, '', '#/reels/' + reels.items[reels.index].id + '/reels');
        return;
      }
      flash('There are no videos yet.');
      navigate('/', { replace: true });
      return;
    }
    const item = byId(id);
    if (!item) { flash('That item is no longer in the library.'); navigate('/', { replace: true }); return; }
    if (view === 'photo') { if (player.item) stop(); openPhoto(resolveList(rawKey ? key : 'photos').items.filter(one => one.kind === 'photo'), item); return; }
    play(item, key);
    return;
  }
  lastPage = path;
  const same = shownPage === path;
  renderPage(path);
  const place = places.get(path);
  if ((popped || same) && place) {
    scrollTo(0, place.top);
    const targets = focusables(main());
    const old = place.key && targets.find(element => keyOf(element) === place.key);
    if (isTv() || (old && document.documentElement.dataset.input === 'keys')) focusOn(old || main().querySelector('[data-first]') || targets[0], { scroll: false });
  } else {
    scrollTo(0, 0);
    if (isTv()) focusOn(main().querySelector('[data-first]') || focusables(main())[0], { scroll: false });
  }
}

/* Page frame */
const places2 = [['/', 'home', 'Home'], ['/reels', 'reels', 'Reels'], ['/library/all', 'library', 'Library'], ['/search', 'search', 'Search']];
function frame(path, content) {
  const area = path.split('/')[1];
  const current = target => {
    const own = target.split('/')[1];
    return own === area || (own === 'library' && ['c', 'p'].includes(area)) ? 'aria-current="page"' : '';
  };
  const link = ([target, name, label]) => `<button class="rail-item" type="button" data-action="go" data-to="${target}" ${current(target)}>${icon(name)}<span>${label}</span></button>`;
  const tail = isTv() ? [] : isOwner() ? [['/manage', 'manage', 'Manage']] : [];
  return `<div class="shell">
    <nav class="rail" aria-label="Main"><button class="brand" type="button" data-action="go" data-to="/" aria-label="Stillroom home" ${isTv() ? 'tabindex="-1" disabled' : ''}><img src="/icon.svg" alt=""><span>Stillroom</span></button>
      ${places2.map(link).join('')}${isOwner() && !isTv() ? `<button class="rail-item" type="button" data-action="upload">${icon('up')}<span>Upload</span></button>` : ''}
      <i class="rail-gap"></i>${tail.map(link).join('')}${link(['/account', 'account', 'Account'])}</nav>
    <div class="page"><header class="topbar"><button class="brand" type="button" data-action="go" data-to="/" aria-label="Stillroom home"><img src="/icon.svg" alt=""><span>Stillroom</span></button>
      <span><button class="round" type="button" data-action="go" data-to="/search" aria-label="Search">${icon('search')}</button><button class="round" type="button" data-action="go" data-to="/account" aria-label="Account">${icon('account')}</button></span></header>
      <main id="main">${content}</main></div>
    <nav class="tabbar" aria-label="Main">${[places2[0], places2[1]].map(link).join('')}${isOwner() ? `<button class="tab-upload" type="button" data-action="upload" aria-label="Upload">${icon('plus')}</button>` : ''}${link(places2[2])}${link(isOwner() ? ['/manage', 'manage', 'Manage'] : ['/account', 'account', 'Account'])}</nav>
  </div>`;
}

function thumb(item, tall) {
  const upright = item.height > item.width;
  const share = canResume(item) && item.duration ? Math.min(1, item.position / item.duration) : item.done && isVideo(item) ? 1 : 0;
  return `<span class="thumb ${upright && !tall ? 'fit' : ''}">${item.poster ? `<img src="${previewUrl(item)}" alt="" loading="lazy" data-tint="${item.id}">` : `<span class="blank">${icon(item.kind === 'photo' ? 'collection' : 'play')}</span>`}
    ${item.duration ? `<b class="badge">${clock(item.duration)}</b>` : ''}${share ? `<i class="seen" data-share="${share.toFixed(3)}"></i>` : ''}
    ${state.selecting ? `<span class="tick" aria-hidden="true">${icon('check')}</span>` : ''}</span>`;
}

function card(item, list, tall) {
  const chosen = state.selecting && state.selecting.has(item.id);
  const meta = [item.collectionName, ago(item.created)].filter(Boolean).join(' · ');
  return `<article class="card" data-id="${item.id}"><button class="card-open" type="button" data-action="open" data-id="${item.id}" data-list="${esc(list)}" data-key="${esc(list + '/' + item.id)}" ${state.selecting ? `aria-pressed="${chosen}"` : ''}>
      ${thumb(item, tall)}<span class="card-text"><strong>${esc(item.title)}</strong><small>${esc(meta)}</small></span></button>
    ${state.selecting ? '' : `<button class="round card-more" type="button" data-action="menu" data-id="${item.id}" data-list="${esc(list)}" data-pointer aria-label="More for ${esc(item.title)}">${icon('more')}</button>`}</article>`;
}

function empty(name, title, text, action = '') {
  return `<div class="empty">${icon(name)}<h2>${title}</h2><p>${text}</p>${action}</div>`;
}
const uploadButton = () => isOwner() && !isTv() ? `<button class="button primary" type="button" data-action="upload">${icon('up')} Upload</button>` : '';

/* Pages */
function spotlightMarkup(item, list) {
  const resume = canResume(item);
  return `<div class="spot-text"><p class="spot-kind">${resume ? 'Continue watching' : item.kind === 'photo' ? 'Photo' : isReel(item) ? 'Reel' : 'Video'}</p>
      <h1>${esc(item.title)}</h1><p class="spot-meta">${[item.collectionName, item.duration && clock(item.duration), ago(item.created)].filter(Boolean).map(esc).join(' · ')}</p>
      ${item.description ? `<p class="spot-about">${esc(item.description)}</p>` : ''}
      ${isTv() ? '' : `<div class="spot-actions"><button class="button primary" type="button" data-action="open" data-id="${item.id}" data-list="${esc(list)}" data-key="spot">${icon('play')} ${resume ? 'Resume at ' + clock(item.position) : item.kind === 'photo' ? 'View' : 'Play'}</button>
      <button class="button" type="button" data-action="later" data-id="${item.id}" aria-pressed="${Boolean(item.later)}">${icon('later')} Watch later</button></div>`}</div>
    <div class="spot-picture ${item.height > item.width ? 'upright' : ''}">${item.poster ? `<img src="${previewUrl(item)}" alt="" data-tint="${item.id}" data-spot>` : ''}</div>`;
}

function homePage() {
  const rows = homeRows(state);
  const loose = state.items.filter(isUnmeasured);
  if (!rows.length && !loose.length) return empty('library', 'Your library is empty', isOwner() ? 'Add a photo or video to get started.' : 'Photos and videos appear here when the owner adds them.', uploadButton());
  if (loose.length) rows.push({ key: 'reels', title: rows.length ? 'More videos' : 'Videos', items: loose });
  const first = rows[0].key === 'continue' ? rows[0].items[0] : state.items.find(item => item.poster) || state.items[0];
  const hello = previewBanner();
  // The first unfinished video is already shown large, so the row starts with the second one.
  if (!isTv() && rows[0].key === 'continue') { rows[0].items = rows[0].items.slice(1); if (!rows[0].items.length) rows.shift(); }
  return `<section class="spotlight" aria-label="Featured">${spotlightMarkup(first, canResume(first) ? 'continue' : 'new')}</section>${hello}
    ${rows.map(({ key, title, items, shape }, index) => {
      const tall = shape === 'tall' || items.filter(item => item.height > item.width).length > items.length * 0.6;
      const more = key.startsWith('c:') ? '/c/' + key.slice(2) : { later: '/library/later', reels: '/library/reels', new: '/library/videos', photos: '/library/photos' }[key];
      return `<section class="row" data-block aria-label="${esc(title)}"><header><h2>${esc(title)}</h2>${more && !isTv() ? `<button class="more-link" type="button" data-action="go" data-to="${more}">See all ${icon('right')}</button>` : ''}</header>
        <div class="row-cards ${tall ? 'tall' : ''}" data-row="scroll">${items.slice(0, 30).map(item => card(item, key, tall)).join('')}</div></section>`;
    }).join('')}`;
}

const tabs = () => [['/library/all', 'All'], ['/library/collections', 'Collections'], ['/library/playlists', 'Playlists'], ['/library/later', 'Watch later'],
  ...(isOwner() ? [['/library/favourites', 'Favourites']] : []), ['/library/history', 'History']];
const tabRow = active => `<nav class="tabs" data-row="scroll" aria-label="Library">${tabs().map(([to, label]) => `<button type="button" data-action="go" data-to="${to}" ${to === active ? 'aria-current="page" data-first' : ''}>${label}</button>`).join('')}</nav>`;
const chips = { all: 'Everything', video: 'Videos', reel: 'Reels', photo: 'Photos', unwatched: 'Not watched' };
const orders = { new: 'Newest first', old: 'Oldest first', name: 'Name A–Z', long: 'Longest', short: 'Shortest', big: 'Largest file' };

function grid(items, list, sections) {
  const tall = items.filter(item => item.height > item.width).length > items.length * 0.6;
  return (sections || [{ date: null, items }]).map(section => `<section class="grid-section">${section.date ? `<h2>${esc(section.date)}</h2>` : ''}
    <div class="grid ${tall ? 'tall' : ''}">${section.items.map(item => card(item, list, tall)).join('')}</div></section>`).join('');
}

function toolRow(extra = '') {
  return `<div class="tools"><div class="chips" data-row="scroll" role="group" aria-label="Show">${Object.entries(chips).map(([key, label]) => `<button type="button" data-action="filter" data-value="${key}" data-key="filter-${key}" aria-pressed="${state.filter === key}">${label}</button>`).join('')}</div>
    <div class="tool-side">${sortButton()}${isOwner() && !isTv() ? `<button class="button" type="button" data-action="select">${icon('select')} Select</button>` : ''}${extra}</div></div>`;
}
const sortButton = () => `<button class="button" type="button" data-action="sort" data-key="sort">${orders[state.sort]} ${icon('down')}</button>`;

function libraryPage(tab) {
  if (['reels', 'videos', 'photos'].includes(tab)) { state.filter = { reels: 'reel', videos: 'video', photos: 'photo' }[tab]; tab = 'all'; history.replaceState(null, '', '#/library/all'); shownPage = '/library/all'; }
  const path = '/library/' + tab;
  if (tab === 'collections') {
    return `<h1 class="page-title">Library</h1>${tabRow(path)}<div class="tools"><p class="muted">Groups for your photos and videos. Each item can be in one collection.</p>
      <div class="tool-side">${isOwner() && !isTv() ? `<button class="button primary" type="button" data-action="new-collection">${icon('plus')} New collection</button>` : ''}</div></div>
      ${state.collections.length ? `<div class="grid folders">${state.collections.map(({ id, name }) => folder('/c/' + id, name, state.items.filter(item => item.collectionId === id))).join('')}</div>`
        : empty('collection', 'No collections yet', isOwner() ? 'Make one for a trip, a person or a year.' : 'The owner has not made any collections yet.')}`;
  }
  if (tab === 'playlists') {
    return `<h1 class="page-title">Library</h1>${tabRow(path)}<div class="tools"><p class="muted">Videos and photos in the order you choose.</p>
      <div class="tool-side">${isOwner() && !isTv() ? `<button class="button primary" type="button" data-action="new-playlist">${icon('plus')} New playlist</button>` : ''}</div></div>
      ${state.playlists.length ? `<div class="grid folders">${state.playlists.map(({ id, name, items }) => folder('/p/' + id, name, items.map(byId).filter(Boolean))).join('')}</div>`
        : empty('playlist', 'No playlists yet', isOwner() ? 'Make a playlist, then add items from their More menu.' : 'The owner has not made any playlists yet.')}`;
  }
  if (tab === 'later' || tab === 'favourites' || tab === 'history') {
    const { items } = resolveList(tab);
    const text = { later: ['later', 'Nothing saved for later', 'Choose Watch later on any item to keep it here.'], favourites: ['heart', 'No favourites yet', 'Tap the heart on anything you love.'], history: ['history', 'Nothing watched yet', 'Videos you watch appear here.'] }[tab];
    return `<h1 class="page-title">Library</h1>${tabRow(path)}${items.length ? `<div class="tools"><p class="muted">${count(items.length, 'item')}</p><div class="tool-side">${items.some(isVideo) ? `<button class="button" type="button" data-action="play-all" data-list="${tab}">${icon('play')} Play all</button>` : ''}${tab === 'history' ? `<button class="button" type="button" data-action="clear-history">Clear history</button>` : ''}</div></div>${grid(items, tab)}` : empty(...text)}`;
  }
  const { items, sections } = buildGallery(state.items, state);
  return `<h1 class="page-title">Library</h1>${tabRow('/library/all')}${toolRow()}
    ${items.length ? grid(items, 'all', sections) : empty('library', 'Nothing here yet', state.filter === 'all' ? 'Your photos and videos will appear here.' : 'Try another filter.', state.filter === 'all' ? uploadButton() : '')}${selectBar()}`;
}

function folder(to, name, items) {
  const pictures = items.filter(item => item.poster).slice(0, 3);
  return `<button class="folder" type="button" data-action="go" data-to="${to}" data-key="${to}"><span class="stack" data-count="${pictures.length}">${pictures.map(item => `<img src="${previewUrl(item)}" alt="" loading="lazy">`).join('') || icon('collection')}</span>
    <strong>${esc(name)}</strong><small>${count(items.length, 'item')}</small></button>`;
}

function collectionPage(id) {
  const collection = state.collections.find(item => item.id === id);
  if (!collection) return missing('This collection no longer exists.');
  const { items } = resolveList('c:' + id);
  return listHead('Collection', collection.name, items, 'c:' + id, isOwner() && !isTv() ? `<button class="button" type="button" data-action="edit-collection" data-id="${id}">${icon('edit')} Edit</button>` : '') +
    (items.length ? `<div class="tools"><span></span><div class="tool-side">${sortButton()}${isOwner() && !isTv() ? `<button class="button" type="button" data-action="select">${icon('select')} Select</button>` : ''}</div></div>${grid(items, 'c:' + id)}${selectBar()}`
      : empty('collection', 'This collection is empty', isOwner() ? 'In the library, choose Select, pick some items, then Collection.' : 'Nothing has been added yet.'));
}

const missing = text => empty('info', 'Not found', text, `<button class="button" type="button" data-action="go" data-to="/library/all">Open library</button>`);
function listHead(kind, name, items, key, extra) {
  const cover = items.find(item => item.poster);
  const total = items.reduce((sum, item) => sum + (item.duration || 0), 0);
  return `<header class="list-head"><span class="list-cover">${cover ? `<img src="${previewUrl(cover)}" alt="" data-tint="${cover.id}" data-spot>` : icon('collection')}</span>
    <div><p class="spot-kind">${kind}</p><h1>${esc(name)}</h1><p class="muted">${count(items.length, 'item')}${total ? ' · ' + clock(total) : ''}</p>
    <div class="spot-actions">${items.some(isVideo) ? `<button class="button primary" type="button" data-action="play-all" data-list="${key}" data-first>${icon('play')} Play all</button><button class="button" type="button" data-action="shuffle" data-list="${key}">${icon('shuffle')} Shuffle</button>` : ''}${extra}</div></div></header>`;
}

let arranging = false;
function playlistPage(id) {
  const playlist = state.playlists.find(item => item.id === id);
  if (!playlist) return missing('This playlist no longer exists.');
  const { items } = resolveList('p:' + id);
  const extra = isOwner() && !isTv() ? `${items.length > 1 ? `<button class="button" type="button" data-action="arrange" aria-pressed="${arranging}">${icon('drag')} ${arranging ? 'Done' : 'Arrange'}</button>` : ''}<button class="button" type="button" data-action="edit-playlist" data-id="${id}">${icon('edit')} Edit</button>` : '';
  return listHead('Playlist', playlist.name, items, 'p:' + id, extra) + (items.length ? `<ol class="track-list ${arranging ? 'arranging' : ''}" data-playlist="${id}">${items.map((item, index) => `
    <li data-id="${item.id}" data-index="${index}"><span class="track-number">${index + 1}</span>
      <button class="track-open" type="button" data-action="open" data-id="${item.id}" data-list="p:${id}" data-key="p/${item.id}">${thumb(item)}<span class="card-text"><strong>${esc(item.title)}</strong><small>${esc([item.collectionName, ago(item.created)].filter(Boolean).join(' · '))}</small></span></button>
      ${arranging ? `<span class="track-tools"><button class="round" type="button" data-action="track-up" data-index="${index}" aria-label="Move ${esc(item.title)} up" ${index ? '' : 'disabled'}>${icon('arrowUp')}</button><button class="round" type="button" data-action="track-down" data-index="${index}" aria-label="Move ${esc(item.title)} down" ${index < items.length - 1 ? '' : 'disabled'}>${icon('down')}</button><span class="round grip" aria-hidden="true">${icon('drag')}</span></span>`
        : `<button class="round" type="button" data-action="menu" data-id="${item.id}" data-list="p:${id}" data-pointer aria-label="More for ${esc(item.title)}">${icon('more')}</button>`}</li>`).join('')}</ol>`
    : empty('playlist', 'This playlist is empty', isOwner() ? 'Open the More menu on any item and choose Add to a playlist.' : 'Nothing has been added yet.'));
}

function searchPage() {
  return `<h1 class="page-title">Search</h1><label class="search-box">${icon('search')}<span class="sr">Search your library</span><input id="search" type="search" data-first autocomplete="off" enterkeyhint="search" placeholder="Title, description, file name or collection" value="${esc(state.query)}"></label><div id="results">${results()}</div>`;
}
function results() {
  if (!state.query.trim()) return empty('search', 'Find anything in your library', 'Type part of a title, description or collection.');
  const { items } = resolveList('search');
  return items.length ? `<p class="muted result-count">${count(items.length, 'result')}</p>${grid(items, 'search')}` : empty('search', 'No results', 'Check the spelling or try fewer words.');
}

function selectBar() {
  if (!state.selecting) return '';
  const chosen = state.selecting.size;
  const off = chosen ? '' : 'disabled';
  return `<div class="select-bar" role="toolbar" aria-label="Chosen items"><strong>${chosen} chosen</strong><span>
    <button class="button" type="button" data-action="bulk-collection" ${off}>${icon('collection')} Collection</button><button class="button" type="button" data-action="bulk-playlist" ${off}>${icon('playlistAdd')} Playlist</button>
    <button class="button" type="button" data-action="bulk-favourite" ${off}>${icon('heart')} Favourite</button><button class="button" type="button" data-action="bulk-trash" ${off}>${icon('trash')} Trash</button></span>
    <button class="button primary" type="button" data-action="select">Done</button></div>`;
}

/* The owner's browser prepares videos one at a time while nothing is playing: previews first, then 1080p copies of heavy videos. */
const skipped = new Set();
let preparing = null;
let progress = null;
const withoutPreview = () => state.items.filter(item => !item.poster && !skipped.has(item.id));
const canConvert = 'VideoEncoder' in window && 'VideoDecoder' in window;
const onPhone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const withoutSmooth = () => state.items.filter(item => needsSmooth(item) && !skipped.has('smooth:' + item.id));
function previewBanner() {
  if (!isOwner() || isTv()) return '';
  const previews = withoutPreview().length;
  const heavy = withoutSmooth().length;
  if (!previews && !heavy) return '';
  let title, text, action;
  if (previews) {
    title = preparing ? 'Creating previews' : count(previews, 'item') + ' without a preview';
    text = preparing ? previews + ' left. You can keep using Stillroom, but leave this page open.' : 'Previews make the library faster and show pictures while you skip through a video.';
    action = 'Create previews';
  } else {
    title = preparing ? 'Making ' + (heavy === 1 ? 'a 4K video' : heavy + ' large videos') + ' play smoothly' : count(heavy, 'large video') + ' may stutter';
    text = preparing ? (progress === null ? 'Getting the video.' : Math.round(progress * 100) + '% of this video.') + ' You can keep using Stillroom, but leave this page open.'
      : canConvert ? 'Stillroom can add a lighter 1080p version. The original stays as it is.' + (onPhone ? ' This is quicker on a computer.' : '')
        : 'Open Stillroom in Chrome, Edge or Safari on a computer to add a lighter version.';
    action = canConvert ? 'Make smooth' : '';
  }
  return `<div class="banner" id="preview-banner">${icon('info')}<p><strong>${title}</strong><span>${text}</span></p>${preparing || action ? `<button class="button" type="button" data-action="previews">${preparing ? 'Pause' : action}</button>` : ''}</div>`;
}
function showBanner() {
  const old = document.querySelector('#preview-banner');
  if (old) old.outerHTML = previewBanner() || '<div id="preview-banner" hidden></div>';
}
const resting = signal => new Promise(resolve => {
  const check = () => { if (signal.aborted || !(player.mode || reels.open || uploading())) resolve(); else setTimeout(check, 1500); };
  check();
});
async function addSmooth(item, signal) {
  progress = null;
  const { makeSmooth, saveSmooth } = await import('./smooth.mjs');
  let file = freshFiles.get(item.id);
  if (!file) {
    const response = await fetch((await mediaLink(item, false)).url, { signal });
    if (!response.ok) throw new Error('The original could not be read.');
    file = await response.blob();
  }
  let shown = 0;
  const copy = await makeSmooth(file, { signal, onProgress: value => { progress = value; if (Date.now() - shown > 800) { shown = Date.now(); showBanner(); } } });
  const smooth = await saveSmooth(item.id, copy, signal);
  freshFiles.delete(item.id);
  patchItem(item.id, { smooth });
}
async function prepare(asked = false) {
  if (preparing || !isOwner()) return;
  const run = preparing = new AbortController();
  run.asked = asked;
  const { signal } = run;
  let made = 0;
  for (;;) {
    showBanner();
    await resting(signal);
    if (signal.aborted) break;
    const next = withoutPreview()[0];
    const heavy = next || !canConvert || (onPhone && !run.asked) ? null : withoutSmooth()[0];
    if (!next && !heavy) break;
    try {
      if (heavy) { await addSmooth(heavy, signal); flash(heavy.title + ' now has a smooth version.'); continue; }
      patchItem(next.id, await previewFromLibrary(next, signal));
      made++;
      const fresh = byId(next.id);
      for (const element of document.querySelectorAll('.card[data-id="' + next.id + '"] .thumb')) element.outerHTML = thumb(fresh, Boolean(element.closest('.tall')));
      hydrate(app);
    } catch (error) {
      if (signal.aborted) break;
      if (error.status === 401) { handle(error); break; }
      if (error instanceof TypeError && !navigator.onLine) break;
      skipped.add(heavy ? 'smooth:' + heavy.id : next.id);
      if (heavy) flash(error.code === 'storage_limit' ? error.message : 'A smooth version of ' + heavy.title + ' could not be made here. Try Chrome on a computer.');
    }
  }
  if (preparing === run) preparing = null;
  progress = null;
  showBanner();
  // Upright videos move to Reels once their shape is known.
  if (made && state.user && !sheet.open && !isOverlay(here()) && !state.selecting) { rememberPlace(); route(); }
}

function managePage(tab) {
  if (!isOwner()) return missing('Only the library owner can open this page.');
  const { usage, operations, pending, trash, invites, used, limit } = state.owner;
  const backButton = `<button class="more-link back" type="button" data-action="go" data-to="/manage">${icon('left')} Manage</button>`;
  if (tab === 'guests') {
    return `${backButton}<h1 class="page-title">Guests</h1><section class="panel"><h2>Invite someone</h2><p class="muted">They can watch everything in your library but not change it. ${used} of ${limit} places used.</p>
      <form id="invite-form" class="inline-form"><label>Email address<input name="email" type="email" required maxlength="254" placeholder="guest@example.com"></label><button class="button primary" type="submit">Create link</button></form><p class="form-message" role="status"></p>
      ${state.invite ? `<div class="inline-form"><label>Link for ${esc(state.invite.email)}<input id="invite-url" readonly value="${esc(location.origin + state.invite.path)}"></label><button class="button" type="button" data-action="copy-invite">Copy</button></div><p class="muted">Works once, until ${date(state.invite.expires)}.</p>` : ''}</section>
      <section class="panel"><h2>Access</h2>${invites.length ? `<ul class="list">${invites.map(item => `<li>${icon('users')}<span class="list-text"><strong>${esc(item.email)}</strong><small>${{ pending: 'Invited, expires ' + date(item.expires), active: 'Can watch since ' + date(item.created), revoked: 'Access removed', expired: 'Invitation expired' }[item.status]}</small></span>
      ${['pending', 'active'].includes(item.status) ? `<button class="button" type="button" data-action="revoke" data-id="${item.id}">Remove access</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted">You have not invited anyone yet.</p>'}</section>`;
  }
  if (tab === 'trash') {
    return `${backButton}<h1 class="page-title">Trash</h1><p class="muted">Items here still use storage until you delete them forever.</p>${trash.length ? `<ul class="list panel">${trash.map(item => `<li>${icon(item.kind === 'photo' ? 'collection' : 'play')}<span class="list-text"><strong>${esc(item.title)}</strong><small>${bytes(item.size)}</small></span>
      <button class="button" type="button" data-action="restore" data-id="${item.id}">Restore</button><button class="button danger" type="button" data-action="purge" data-id="${item.id}">Delete forever</button></li>`).join('')}</ul>` : empty('trash', 'Trash is empty', 'Items you remove stay here until you delete them.')}`;
  }
  const near = usage.total >= usage.limit * 0.8;
  const number = new Intl.NumberFormat();
  return `<h1 class="page-title">Manage</h1><section class="panel storage ${near ? 'near' : ''}"><header><h2>Storage</h2><strong>${bytes(usage.total)} of ${bytes(usage.limit)}</strong></header>
      <progress max="${usage.limit}" value="${Math.min(usage.total, usage.limit)}" aria-label="Storage used"></progress>
      <p class="muted">Library ${bytes(usage.ready)} · Trash ${bytes(usage.trash)} · Unfinished uploads ${bytes(usage.reserved)}</p>
      ${operations ? `<p class="muted">Free-plan requests in the last 32 days: ${number.format(operations.reads)} of ${number.format(operations.readLimit)} reads, ${number.format(operations.writes)} of ${number.format(operations.writeLimit)} writes</p>` : ''}</section>
    ${previewBanner()}
    <div class="grid folders manage-links">${[['upload', '', 'up', 'Upload', pending.length ? count(pending.length, 'interrupted upload') : 'Photos and videos'], ['go', '/manage/guests', 'users', 'Guests', used + ' of ' + limit + ' places used'], ['go', '/manage/trash', 'trash', 'Trash', count(trash.length, 'item')], ['go', '/account', 'account', 'Account and devices', 'Sign in a TV, playback, layout']]
      .map(([action, to, name, title, text]) => `<button class="manage-link" type="button" data-action="${action}" data-to="${to}">${icon(name)}<span><strong>${title}</strong><small>${text}</small></span></button>`).join('')}</div>`;
}

let lastKey = 'Press any button on your remote.';
function accountPage() {
  const layout = settings.get('layout', 'auto');
  const toggle = (name, label, text, fallback) => `<label class="setting"><span><strong>${label}</strong><small>${text}</small></span><span class="switch"><input type="checkbox" data-setting="${name}" ${settings.get(name, fallback) ? 'checked' : ''}><i></i></span></label>`;
  return `<h1 class="page-title">Account</h1><section class="panel person">${icon('account')}<span class="list-text"><strong>${esc(state.user.email)}</strong><small>${isOwner() ? 'Library owner' : 'Guest'}</small></span><button class="button" type="button" data-action="sign-out">${icon('exit')} Sign out</button></section>
    ${isTv() ? '' : `<section class="panel"><h2>Sign in a TV</h2><p class="muted">Open Stillroom on the TV, choose Sign in with a code, then type the code here. Only use a code from your own TV.</p>${linkForm('')}</section>`}
    <section class="panel"><h2>This device</h2>
      <div class="setting"><span><strong>Layout</strong><small>Use TV layout if a TV or projector shows the phone version.</small></span><span class="segments" data-row="bar">${[['auto', 'Auto'], ['tv', 'TV'], ['web', 'Phone and computer']].map(([value, label]) => `<button type="button" data-action="layout" data-value="${value}" data-key="layout-${value}" aria-pressed="${layout === value}" ${layout === value ? 'data-first' : ''}>${label}</button>`).join('')}</span></div>
      ${toggle('cleanReels', 'Hide names and buttons', 'Reels and photos show only the picture. Pause a reel or tap a photo to see everything.', true)}
      ${toggle('autoplay', 'Autoplay', 'Start the next video when one ends.', true)}${toggle('loop', 'Repeat', 'Play each video again when it ends. Reels always repeat.', false)}
      ${isTv() ? toggle('pointerRemote', 'Pointer remote', 'Move the pointer up or down to change reels.', true) : ''}</section>
    <section class="panel"><h2>${isTv() ? 'Remote control' : 'Keyboard and remote'}</h2><dl class="keys"><dt>Arrows</dt><dd>Move around. In a video, left and right always skip.</dd><dt>OK or Enter</dt><dd>Open, play or pause.</dd><dt>Back</dt><dd>Return to the last screen.</dd>${isTv() ? '' : '<dt>J, K, L</dt><dd>Back 10 seconds, play or pause, forward 10 seconds.</dd><dt>F, M, N, P</dt><dd>Full screen, sound, next, previous.</dd><dt>0 to 9</dt><dd>Jump to that part of the video.</dd><dt>H</dt><dd>In Reels, always show or hide names and buttons.</dd>'}</dl>
      <p class="key-test" id="key-test" role="status">${esc(lastKey)}</p></section>
    ${isTv() ? '' : `<section class="panel"><h2>Add Stillroom to your phone</h2><p class="muted">On iPhone, open the Share menu in Safari and choose Add to Home Screen. On Android, open the browser menu and choose Install app or Add to Home screen.</p></section>`}`;
}
const linkForm = code => `<form id="link-form" class="inline-form"><label>Code on the TV<input name="code" required maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345" value="${esc(code)}"></label><button class="button primary" type="submit">Sign in this TV</button></form><p class="form-message" role="status"></p>`;
const linkPage = code => `<h1 class="page-title">Sign in a TV</h1><section class="panel"><p>This signs the TV in as <strong>${esc(state.user.email)}</strong>. Check that your own TV shows the same code. If someone sent you this link, don’t continue.</p>${linkForm(code.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).replace(/(.{4})(.+)/, '$1-$2').toUpperCase())}</section>`;

function renderPage(path) {
  const [, view = '', id = ''] = path.split('/');
  shownPage = path;
  if (!['library', 'c'].includes(view)) state.selecting = null;
  if (view !== 'p') arranging = false;
  const pages = { '': homePage, library: () => libraryPage(id || 'all'), c: () => collectionPage(id), p: () => playlistPage(id), search: searchPage, manage: () => managePage(id), account: accountPage, link: () => linkPage(id) };
  const content = (pages[view] || (() => missing('This page does not exist.')))();
  app.innerHTML = frame(shownPage, content);
  document.documentElement.classList.toggle('selecting', Boolean(state.selecting));
  hydrate(app);
}

// Styles in markup are blocked by the security policy, so measured values are applied here.
function hydrate(root) {
  for (const element of root.querySelectorAll('.seen[data-share]')) element.style.transform = 'scaleX(' + element.dataset.share + ')';
  for (const image of root.querySelectorAll('img[data-tint]')) {
    const paint = () => {
      const tint = tintFrom(image, image.dataset.tint);
      if (!tint) return;
      const box = image.closest('.thumb.fit');
      if (box) box.style.setProperty('--tint', tint);
      if (image.dataset.spot !== undefined) document.documentElement.style.setProperty('--glow', tint);
    };
    if (image.complete && image.naturalWidth) paint(); else image.addEventListener('load', paint, { once: true });
  }
}

// On a TV the large area at the top describes the card that has focus.
let spotTimer;
app.addEventListener('focusin', event => {
  const target = event.target.closest('.row [data-action="open"]');
  const spot = document.querySelector('.spotlight');
  if (!isTv() || !target || !spot) return;
  clearTimeout(spotTimer);
  spotTimer = setTimeout(() => {
    const item = byId(target.dataset.id);
    if (!item || spot.dataset.id === item.id) return;
    spot.dataset.id = item.id;
    spot.innerHTML = spotlightMarkup(item, target.dataset.list);
    hydrate(spot);
    if (knownTint(item.id)) document.documentElement.style.setProperty('--glow', knownTint(item.id));
  }, 140);
});

/* Sheets: menus and forms above any screen. Back closes them. */
let sheetClosed = null;
function openSheet(title, content) {
  const already = sheet.open;
  sheet.innerHTML = `<header><h2 id="sheet-title">${esc(title)}</h2><button class="round" type="button" data-action="close-sheet" aria-label="Close">${icon('close')}</button></header><div class="sheet-body">${content}</div>`;
  if (!already) {
    history.pushState({ sheet: true }, '');
    sheet.showModal();
  }
  const first = sheet.querySelector('[data-first], .sheet-body input:not([type="file"]):not([hidden]), .sheet-body button:not(:disabled)');
  if (first && (isTv() || document.documentElement.dataset.input === 'keys' || first.tagName === 'INPUT')) first.focus();
}
function closeSheet() {
  if (!sheet.open || uploading()) return Promise.resolve();
  return new Promise(resolve => { sheetClosed = resolve; history.back(); });
}
addEventListener('popstate', event => {
  if (!sheet.open || (event.state && event.state.sheet)) return;
  if (uploading()) { history.pushState({ sheet: true }, ''); return; }
  sheet.close();
  sheet.innerHTML = '';
  if (confirming) { confirming(false); confirming = null; }
  if (sheetClosed) { const done = sheetClosed; sheetClosed = null; done(); }
});
sheet.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
let sheetPress = null;
sheet.addEventListener('pointerdown', event => { sheetPress = event.target; });
sheet.addEventListener('click', event => { if (event.target === sheet && sheetPress === sheet) closeSheet(); });

let confirming = null;
function ask(title, text, yes, danger = true) {
  return new Promise(resolve => {
    openSheet(title, `<p>${esc(text)}</p><div class="form-actions"><button class="button" type="button" data-action="close-sheet" data-first>Cancel</button><button class="button ${danger ? 'danger' : 'primary'}" type="button" data-action="confirm-yes">${esc(yes)}</button></div>`);
    confirming = resolve;
  });
}
const choice = (action, name, label, data = '', note = '') => `<button class="choice" type="button" data-action="${action}" ${data}>${name ? icon(name) : '<i></i>'}<span>${label}${note ? `<small>${note}</small>` : ''}</span></button>`;

const qualityChoice = item => item.smooth ? choice('quality', 'settings', settings.get('quality', 'smooth') === 'original' ? 'Play the smooth 1080p version' : 'Play the original quality', '', 'For all large videos on this device') : '';
function itemMenu(item, list = '') {
  const data = `data-id="${item.id}"`;
  const inPlaylist = list.startsWith('p:') && isOwner();
  openSheet(item.title, `<div class="choices">${list === 'reel' ? choice('clean', 'info', settings.get('cleanReels', true) ? 'Always show names and buttons' : 'Hide names and buttons while playing') + qualityChoice(item) : ''}${choice('later', 'later', item.later ? 'Remove from Watch later' : 'Watch later', data)}
    ${isOwner() ? choice('add-playlist', 'playlistAdd', 'Add to a playlist', data) + choice('move', 'collection', 'Move to a collection', data, esc(item.collectionName || 'Not in a collection')) + choice('favourite', 'heart', item.favourite ? 'Remove from favourites' : 'Add to favourites', data) + choice('edit', 'edit', 'Edit title and description', data) : ''}
    ${item.watched ? choice('forget', 'history', 'Remove from history', data) : ''}${inPlaylist ? choice('unlist', 'close', 'Remove from this playlist', data + ` data-playlist="${list.slice(2)}"`) : ''}
    ${isOwner() ? choice('trash', 'trash', 'Move to trash', data) : ''}</div><p class="muted sheet-note">${esc(item.name)} · ${bytes(item.size)}${item.width ? ' · ' + item.width + ' × ' + item.height : ''}</p>`);
}
let picked = [];
function playlistSheet(ids) {
  picked = ids;
  const inside = list => ids.every(id => list.items.includes(id));
  openSheet('Add to a playlist', `<div class="choices">${state.playlists.map(list => choice('playlist-toggle', inside(list) ? 'check' : 'playlist', esc(list.name), `data-id="${list.id}" aria-pressed="${inside(list)}"`, count(list.items.length, 'item'))).join('')}</div>
    <form id="name-form" data-kind="playlist" class="inline-form"><label>New playlist<input name="name" maxlength="80" required placeholder="e.g. Family evenings"></label><button class="button primary" type="submit">Create and add</button></form><p class="form-message" role="status"></p>`);
}
function collectionSheet(ids) {
  picked = ids;
  const now = ids.length === 1 && byId(ids[0]) ? byId(ids[0]).collectionId : undefined;
  openSheet('Move to a collection', `<div class="choices">${state.collections.map(({ id, name }) => choice('collection-pick', id === now ? 'check' : 'collection', esc(name), `data-id="${id}"`)).join('')}${choice('collection-pick', 'close', 'No collection', 'data-id=""')}</div>
    <form id="name-form" data-kind="collection" class="inline-form"><label>New collection<input name="name" maxlength="80" required placeholder="e.g. Summer 2026"></label><button class="button primary" type="submit">Create and move</button></form><p class="form-message" role="status"></p>`);
}
function nameSheet(kind, record) {
  picked = [];
  openSheet((record ? 'Edit ' : 'New ') + kind, `<form id="name-form" data-kind="${kind}" data-id="${record ? record.id : ''}"><label>Name<input name="name" maxlength="80" required value="${record ? esc(record.name) : ''}"></label><p class="form-message" role="status"></p>
    <div class="form-actions">${record ? `<button class="button danger" type="button" data-action="delete-${kind}" data-id="${record.id}">Delete ${kind}</button>` : ''}<button class="button primary" type="submit">Save</button></div></form>`);
}
function editSheet(item) {
  openSheet('Edit details', `<form id="edit-form" data-id="${item.id}"><label>Title<input name="title" maxlength="120" required value="${esc(item.title)}"></label><label>Description<textarea name="description" rows="4" maxlength="2000">${esc(item.description)}</textarea></label>
    <p class="form-message" role="status"></p><div class="form-actions"><button class="button" type="button" data-action="close-sheet">Cancel</button><button class="button primary" type="submit">Save</button></div></form>`);
}
function playbackSheet() {
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const option = (action, value, label, on) => `<button type="button" data-action="${action}" data-value="${value}" aria-pressed="${on}" ${on ? 'data-first' : ''}>${label}</button>`;
  openSheet('Playback', `${playback.smooth === null ? '' : `<h3>Quality</h3><div class="segments wrap" data-row="bar">${option('quality-set', 'smooth', 'Smooth, 1080p', playback.smooth)}${option('quality-set', 'original', 'Original', !playback.smooth)}</div>`}<h3>Speed</h3><div class="segments wrap" data-row="bar">${speeds.map(value => option('speed', value, value === 1 ? 'Normal' : value + '×', playback.speed === value)).join('')}</div>
    <h3>When this video ends</h3><div class="segments wrap" data-row="bar">${[['next', 'Play the next one'], ['loop', 'Repeat this one'], ['stop', 'Stop']].map(([value, label]) => option('ending', value, label, value === (playback.loop ? 'loop' : settings.get('autoplay', true) ? 'next' : 'stop'))).join('')}</div>
    <h3>Sleep timer${playback.sleep ? ' · ' + count(playback.sleep, 'minute') + ' left' : ''}</h3><div class="segments wrap" data-row="bar">${[[0, 'Off'], [15, '15 min'], [30, '30 min'], [60, '1 hour']].map(([value, label]) => option('sleep', value, label, !value && !playback.sleep)).join('')}</div>`);
}

/* Actions */
async function reload() { await loadLibrary(); rememberPlace(); if (!isOverlay(here())) route(); }
function handle(error) {
  if (error.status === 401) { endSession(); return; }
  flash(error instanceof TypeError ? 'No connection. Check your internet and try again.' : error.message);
}
function endSession() {
  closeReels(); closePhoto(); stop();
  if (preparing) preparing.abort();
  Object.assign(state, { user: null, items: [], collections: [], playlists: [], owner: null, invite: null, selecting: null, query: '', filter: 'all', sort: 'new' });
  shownPage = null;
  places.clear();
  if (sheet.open) { sheet.close(); sheet.innerHTML = ''; }
  signedOut('login');
}
const toggleLater = async item => { const on = !item.later; await setLater(item.id, on); flash(on ? 'Saved to Watch later.' : 'Removed from Watch later.'); };
const toggleFavourite = async item => { await setFavourite(item.id, !item.favourite); flash(item.favourite ? 'Removed from favourites.' : 'Added to favourites.'); };
const guarded = work => (...args) => Promise.resolve(work(...args)).catch(handle);
const openItem = (item, list, options) => { if (item) navigate(openPath(item, list), options); };
async function savePlaylist(id, items) {
  const saved = await request('/api/playlists/' + id, { method: 'PATCH', body: { items } });
  state.playlists = state.playlists.map(list => list.id === id ? saved : list);
}
const rerender = () => { rememberPlace(); route(); };

const actions = {
  go: element => { if (element.dataset.to === '/reels') navigate('/reels'); else navigate(element.dataset.to); },
  open: element => {
    const { id, list } = element.dataset;
    if (state.selecting) {
      if (state.selecting.has(id)) state.selecting.delete(id); else state.selecting.add(id);
      element.setAttribute('aria-pressed', String(state.selecting.has(id)));
      document.querySelector('.select-bar').outerHTML = selectBar();
      return;
    }
    const item = byId(id);
    openItem(item, list);
  },
  menu: element => itemMenu(byId(element.dataset.id), element.dataset.list),
  'close-sheet': () => closeSheet(),
  'confirm-yes': async () => { const done = confirming; confirming = null; await closeSheet(); done(true); },
  later: async element => {
    await toggleLater(byId(element.dataset.id));
    if (sheet.open) await closeSheet();
    if (!isOverlay(here())) rerender();
  },
  favourite: async element => { await toggleFavourite(byId(element.dataset.id)); await closeSheet(); if (!isOverlay(here())) rerender(); },
  edit: element => editSheet(byId(element.dataset.id)),
  move: element => collectionSheet([element.dataset.id]),
  'add-playlist': element => playlistSheet([element.dataset.id]),
  forget: async element => {
    await request('/api/history/clear', { method: 'POST', body: { id: element.dataset.id } });
    patchItem(element.dataset.id, { watched: null, position: 0, done: false });
    await closeSheet();
    if (!isOverlay(here())) rerender();
  },
  unlist: async element => {
    const list = state.playlists.find(one => one.id === element.dataset.playlist);
    await savePlaylist(list.id, list.items.filter(id => id !== element.dataset.id));
    await closeSheet();
    if (!isOverlay(here())) rerender();
  },
  trash: async element => {
    const { id } = element.dataset;
    if (!await ask('Move to trash?', 'You can restore it from Manage, then Trash.', 'Move to trash')) return;
    await request('/api/media/' + id, { method: 'DELETE' });
    if (player.item && player.item.id === id) stop();
    await loadLibrary();
    if (isOverlay(here())) leave(); else rerender();
    flash('Moved to trash.');
  },
  'playlist-toggle': async element => {
    const list = state.playlists.find(one => one.id === element.dataset.id);
    const all = picked.every(id => list.items.includes(id));
    await savePlaylist(list.id, all ? list.items.filter(id => !picked.includes(id)) : [...list.items, ...picked.filter(id => !list.items.includes(id))]);
    state.selecting = null;
    await closeSheet();
    flash(all ? 'Removed from ' + list.name + '.' : 'Added to ' + list.name + '.');
    if (!isOverlay(here())) rerender();
  },
  'collection-pick': async element => { await moveTo(element.dataset.id || null); },
  filter: element => { state.filter = element.dataset.value; rerender(); const again = main().querySelector('[data-key="filter-' + state.filter + '"]'); if (document.documentElement.dataset.input === 'keys') focusOn(again, { scroll: false }); },
  sort: () => openSheet('Sort by', `<div class="choices">${Object.entries(orders).map(([value, label]) => choice('sort-pick', state.sort === value ? 'check' : '', label, `data-value="${value}" ${state.sort === value ? 'data-first' : ''}`)).join('')}</div>`),
  'sort-pick': async element => { state.sort = element.dataset.value; settings.set('sort', state.sort); await closeSheet(); rerender(); },
  select: () => { state.selecting = state.selecting ? null : new Set(); rerender(); },
  'bulk-collection': () => collectionSheet([...state.selecting]),
  'bulk-playlist': () => playlistSheet([...state.selecting]),
  'bulk-favourite': async () => { const ids = [...state.selecting]; await request('/api/bulk', { method: 'POST', body: { ids, favourite: true } }); state.selecting = null; await reload(); flash(count(ids.length, 'item') + ' added to favourites.'); },
  'bulk-trash': async () => {
    const ids = [...state.selecting];
    if (!await ask('Move ' + count(ids.length, 'item') + ' to trash?', 'You can restore them from Manage, then Trash.', 'Move to trash')) return;
    await request('/api/bulk', { method: 'POST', body: { ids, trash: true } });
    state.selecting = null;
    await reload();
    flash(count(ids.length, 'item') + ' moved to trash.');
  },
  'play-all': element => { const { items } = resolveList(element.dataset.list); startList(items.filter(isVideo), element.dataset.list); },
  shuffle: element => startList(shuffleMedia(resolveList(element.dataset.list).items.filter(isVideo)), 'shuffle', resolveList(element.dataset.list).label + ', shuffled'),
  arrange: () => { arranging = !arranging; rerender(); },
  'track-up': element => moveTrack(element, -1), 'track-down': element => moveTrack(element, 1),
  'new-collection': () => nameSheet('collection'), 'new-playlist': () => nameSheet('playlist'),
  'edit-collection': element => nameSheet('collection', state.collections.find(one => one.id === element.dataset.id)),
  'edit-playlist': element => nameSheet('playlist', state.playlists.find(one => one.id === element.dataset.id)),
  'delete-collection': element => removeList('collection', element.dataset.id), 'delete-playlist': element => removeList('playlist', element.dataset.id),
  'clear-history': async () => { if (!await ask('Clear history?', 'This also forgets where you stopped in each video.', 'Clear history')) return; await request('/api/history/clear', { method: 'POST', body: {} }); await reload(); },
  previews: () => { if (preparing) preparing.abort(); else { skipped.clear(); prepare(true); } },
  upload: () => openSheet('Upload', uploadMarkup()), 'upload-pause': pauseUpload,
  'discard-upload': async element => { await request('/api/uploads/' + element.dataset.id, { method: 'DELETE' }); await loadLibrary(); openSheet('Upload', uploadMarkup()); flash('Upload canceled.'); },
  'copy-invite': async () => { const input = document.querySelector('#invite-url'); try { await navigator.clipboard.writeText(input.value); flash('Link copied.'); } catch (error) { input.select(); flash('Copy the selected link.'); } },
  revoke: async element => { if (!await ask('Remove access?', 'This person is signed out and can no longer watch.', 'Remove access')) return; await request('/api/invites/' + element.dataset.id, { method: 'DELETE' }); state.invite = null; await reload(); },
  restore: async element => { await request('/api/media/' + element.dataset.id + '/restore', { method: 'POST' }); await reload(); flash('Restored to your library.'); },
  purge: async element => { if (!await ask('Delete forever?', 'The original file is deleted and cannot be recovered.', 'Delete forever')) return; await request('/api/media/' + element.dataset.id + '/purge', { method: 'DELETE' }); await reload(); flash('Deleted.'); },
  layout: element => { settings.set('layout', element.dataset.value); applyLayout(); rerender(); focusOn(main().querySelector('[data-key="layout-' + element.dataset.value + '"]')); },
  'sign-out': async () => { await request('/api/auth/logout', { method: 'POST' }); history.replaceState(null, '', '/'); depth = 0; endSession(); },
  speed: element => { playback.speed = Number(element.dataset.value); closeSheet(); },
  ending: element => { playback.loop = element.dataset.value === 'loop'; settings.set('autoplay', element.dataset.value !== 'stop'); closeSheet(); },
  sleep: element => { const minutes = Number(element.dataset.value); setSleep(minutes); closeSheet(); flash(minutes ? 'The video will pause in ' + minutes + ' minutes.' : 'Sleep timer off.'); },
  clean: async () => { settings.set('cleanReels', !settings.get('cleanReels', true)); await closeSheet(); refreshQuiet(); },
  quality: async () => {
    settings.set('quality', settings.get('quality', 'smooth') === 'original' ? 'smooth' : 'original');
    await closeSheet();
    const item = reels.items[reels.index];
    closeReels();
    route();
    if (item) flash(settings.get('quality', 'smooth') === 'original' ? 'Playing originals on this device.' : 'Playing smooth versions on this device.');
  },
  'quality-set': async element => { await closeSheet(); await playback.setSmooth(element.dataset.value === 'smooth'); },
  'login-code': () => signedOut('code'), 'login-password': () => signedOut('login')
};

function startList(videos, key, label) {
  if (!videos.length) return;
  if (key === 'shuffle') settings.set('queue', { ids: videos.map(item => item.id), label });
  navigate('/watch/' + videos[0].id + '/' + encodeURIComponent(key));
}
async function moveTo(collectionId) {
  const ids = picked;
  await request('/api/bulk', { method: 'POST', body: { ids, collectionId } });
  state.selecting = null;
  await closeSheet();
  await loadLibrary();
  for (const id of ids) patchItem(id, { collectionId, collectionName: (byId(id) || {}).collectionName });
  if (!isOverlay(here())) rerender();
  flash(collectionId ? 'Moved to ' + state.collections.find(one => one.id === collectionId).name + '.' : 'Removed from its collection.');
}
async function removeList(kind, id) {
  if (!await ask('Delete this ' + kind + '?', 'The photos and videos in it stay in your library.', 'Delete ' + kind)) return;
  await request('/api/' + kind + 's/' + id, { method: 'DELETE' });
  await loadLibrary();
  navigate('/library/' + kind + 's', { replace: true });
}
async function arrangeTrack(id, from, to) {
  const list = state.playlists.find(one => one.id === id);
  const visible = list.items.filter(byId);
  const before = state.playlists;
  state.playlists = state.playlists.map(one => one.id === id ? { ...one, items: moveItem(visible, from, to) } : one);
  rerender();
  try { await savePlaylist(id, moveItem(visible, from, to)); } catch (error) { state.playlists = before; rerender(); throw error; }
}
async function moveTrack(element, step) {
  const from = Number(element.dataset.index);
  const id = element.closest('[data-playlist]').dataset.playlist;
  const action = element.dataset.action;
  const saving = arrangeTrack(id, from, from + step);
  const again = document.querySelector(`[data-action="${action}"][data-index="${from + step}"]`);
  if (again && !again.disabled) again.focus();
  await saving;
}
// Drag a playlist row by its handle.
let drag = null;
document.addEventListener('pointerdown', event => {
  const grip = event.target.closest('.grip');
  if (!grip) return;
  const row = grip.closest('li');
  drag = { row, from: Number(row.dataset.index), to: Number(row.dataset.index), y: event.clientY, height: row.offsetHeight + 8, list: row.parentElement };
  row.classList.add('dragged');
  grip.setPointerCapture(event.pointerId);
  event.preventDefault();
});
document.addEventListener('pointermove', event => {
  if (!drag) return;
  const dy = event.clientY - drag.y;
  const rows = [...drag.list.children];
  drag.to = Math.max(0, Math.min(rows.length - 1, drag.from + Math.round(dy / drag.height)));
  drag.row.style.transform = 'translateY(' + dy + 'px)';
  rows.forEach((row, index) => {
    if (row === drag.row) return;
    const shift = index > drag.from && index <= drag.to ? -drag.height : index < drag.from && index >= drag.to ? drag.height : 0;
    row.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
  });
});
document.addEventListener('pointerup', () => {
  if (!drag) return;
  const { from, to, list } = drag;
  drag = null;
  if (from !== to) guarded(arrangeTrack)(list.dataset.playlist, from, to); else rerender();
});

document.addEventListener('click', async event => {
  const element = event.target.closest('[data-action]');
  if (!element || element.disabled) return;
  const action = actions[element.dataset.action];
  if (!action) return;
  try { await action(element); } catch (error) { handle(error); }
});
document.addEventListener('contextmenu', event => {
  const card = event.target.closest('.card-open');
  if (!card || state.selecting) return;
  event.preventDefault();
  itemMenu(byId(card.dataset.id), card.dataset.list);
});
document.addEventListener('change', event => {
  const { target } = event;
  if (target.id === 'files') chooseFiles(target.files);
  if (target.dataset.setting) { settings.set(target.dataset.setting, target.checked); if (target.dataset.setting === 'loop' && player.item) playback.loop = target.checked; }
});
document.addEventListener('dragover', event => { const zone = event.target.closest('#drop-zone'); if (zone) { event.preventDefault(); zone.classList.add('over'); } });
document.addEventListener('dragleave', event => { const zone = event.target.closest('#drop-zone'); if (zone) zone.classList.remove('over'); });
document.addEventListener('drop', event => { const zone = event.target.closest('#drop-zone'); if (zone) { event.preventDefault(); zone.classList.remove('over'); if (!uploading()) chooseFiles(event.dataTransfer.files); } });
document.addEventListener('input', event => {
  if (event.target.id !== 'search') return;
  state.query = event.target.value;
  document.querySelector('#results').innerHTML = results();
  hydrate(document.querySelector('#results'));
});

const forms = {
  'upload-form': async () => { await runUpload({ refresh: reload, close: closeSheet }); prepareSoon(); },
  'invite-form': async data => { state.invite = await request('/api/invites', { method: 'POST', body: { email: data.get('email') } }); await reload(); },
  'edit-form': async (data, form) => {
    const changes = { title: data.get('title'), description: data.get('description') };
    const saved = await request('/api/media/' + form.dataset.id, { method: 'PATCH', body: changes });
    patchItem(form.dataset.id, { title: saved.title, description: saved.description });
    await closeSheet();
    if (!isOverlay(here())) rerender();
    flash('Saved.');
  },
  'name-form': async (data, form) => {
    const { kind, id } = form.dataset;
    const body = { name: data.get('name') };
    if (kind === 'playlist' && picked.length) body.items = picked;
    const saved = await request('/api/' + kind + 's' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body });
    if (kind === 'collection' && picked.length) { await loadLibrary(); await moveTo(saved.id); return; }
    const added = picked.length;
    state.selecting = null;
    await loadLibrary();
    await closeSheet();
    if (added) { flash('Added to ' + saved.name + '.'); if (!isOverlay(here())) rerender(); } else navigate((kind === 'playlist' ? '/p/' : '/c/') + saved.id);
  },
  'link-form': async (data, form) => {
    await request('/api/pair/approve', { method: 'POST', body: { code: data.get('code') } });
    form.reset();
    message(form, 'Done. Your TV signs in within a few seconds.');
  },
  'auth-form': async (data, form) => {
    const mode = form.dataset.mode;
    const body = { password: data.get('password') };
    if (mode !== 'redeem') body.email = data.get('email');
    if (mode !== 'login') body.token = entryToken; else body.remember = data.get('remember') === 'on';
    const { user } = await request('/api/auth/' + mode, { method: 'POST', body });
    if (mode !== 'login') history.replaceState(null, '', '/');
    await begin(user);
  }
};
const message = (form, text) => { const box = form.querySelector('.form-message') || (form.nextElementSibling && form.nextElementSibling.classList.contains('form-message') ? form.nextElementSibling : null); if (box) box.textContent = text; else flash(text); };
document.addEventListener('submit', async event => {
  const form = event.target;
  if (!forms[form.id]) return;
  event.preventDefault();
  const button = form.querySelector('[type="submit"]');
  message(form, '');
  button.disabled = true;
  try { await forms[form.id](new FormData(form), form); }
  catch (error) { if (error.status === 401 && form.id !== 'auth-form') handle(error); else message(form, error instanceof TypeError ? 'No connection. Check your internet and try again.' : error.message); }
  finally { if (form.id !== 'upload-form') button.disabled = false; }
});

/* Signing in */
let pairTimer;
function signedOut(mode) {
  clearTimeout(pairTimer);
  document.documentElement.style.removeProperty('--glow');
  const brand = '<div class="entry-brand"><img src="/icon.svg" alt=""><span>Stillroom</span></div>';
  if (mode === 'code') {
    app.innerHTML = `<main id="main" class="entry"><section class="entry-code"><div>${brand}<h1>Sign in with your phone</h1><ol><li>Scan the picture, or open <strong>${esc(location.host)}</strong> on a phone where you are signed in.</li><li>Go to Account and find <strong>Sign in a TV</strong>.</li><li>Type this code.</li></ol>
      <p class="pair-code" id="pair-code" role="status">Getting a code…</p><button class="button" type="button" data-action="login-password">Use a password instead</button></div><div class="qr" id="qr" aria-hidden="true"></div></section></main>`;
    focusOn(app.querySelector('button'), { scroll: false });
    startPairing().catch(error => { const box = document.querySelector('#pair-code'); if (box) box.textContent = error.message; pairTimer = setTimeout(() => { if (document.querySelector('#pair-code')) signedOut('code'); }, 30000); });
    return;
  }
  const title = { login: 'Sign in', redeem: 'Accept your invitation', setup: 'Set up your library' }[mode];
  app.innerHTML = `<main id="main" class="entry"><section>${brand}<h1>${title}</h1><p class="muted">${mode === 'login' ? 'Your private photos and videos.' : 'Choose a password with at least 12 characters.'}</p>
    <form id="auth-form" data-mode="${mode}">${mode === 'redeem' ? '' : '<label>Email address<input name="email" type="email" maxlength="254" required autocomplete="username" data-first></label>'}
      <label>Password<input name="password" type="password" ${mode === 'login' ? '' : 'minlength="12"'} maxlength="128" required autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></label>
      ${mode === 'login' ? '<label class="check"><input name="remember" type="checkbox" checked> Keep me signed in on this device</label>' : ''}
      <p class="form-message" role="status"></p><button class="button primary wide" type="submit">${mode === 'login' ? 'Sign in' : mode === 'redeem' ? 'Join' : 'Create account'}</button></form>
    ${mode === 'login' ? `<button class="button wide" type="button" data-action="login-code">${icon('tv')} Sign in with a code</button><p class="muted small">Need access? Ask the library owner for an invitation.</p>` : ''}</section></main>`;
  if (isTv()) focusOn(app.querySelector('[data-action="login-code"]') || app.querySelector('input'), { scroll: false });
}

async function startPairing() {
  const { code, device, expires } = await request('/api/pair', { method: 'POST' });
  const box = document.querySelector('#pair-code');
  if (!box) return;
  box.textContent = code.slice(0, 4) + '-' + code.slice(4);
  const { default: qrcode } = await import('./qr.mjs');
  const qr = qrcode(0, 'M');
  qr.addData(location.origin + '/#/link/' + code);
  qr.make();
  const size = qr.getModuleCount();
  let shape = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) shape += 'M' + x + ' ' + y + 'h1v1h-1z';
  if (document.querySelector('#qr')) document.querySelector('#qr').innerHTML = `<svg viewBox="-2 -2 ${size + 4} ${size + 4}"><path d="${shape}" fill="#0e1213"/></svg>`;
  const poll = async () => {
    if (!document.querySelector('#pair-code') || state.user) return;
    if (Date.now() > expires) { signedOut('code'); return; }
    try {
      const { user } = await request('/api/pair/claim', { method: 'POST', body: { device } });
      if (user) { await begin(user); return; }
    } catch (error) { if (error.status === 404 || error.status === 401) { signedOut('code'); return; } }
    pairTimer = setTimeout(poll, 3000);
  };
  pairTimer = setTimeout(poll, 3000);
}

// Starts by itself on a computer. Phones make previews, but wait for a tap before the heavier work.
function prepareSoon() {
  const link = navigator.connection;
  if (!isOwner() || isTv() || (link && (link.saveData || link.type === 'cellular'))) return;
  if (withoutPreview().length || (!onPhone && canConvert && withoutSmooth().length)) prepare();
}

async function begin(user) {
  state.user = user;
  await loadLibrary();
  // Refreshing Reels starts a new random order instead of repeating the last video.
  if (/^\/reels\/[^/]+\/reels$/.test(here())) history.replaceState(null, '', '#/reels');
  route();
  prepareSoon();
}

/* Start */
connectPlayer({ leave, open: openItem, closed: () => { if (!isOverlay(here())) rerender(); }, menu: item => itemMenu(item, player.listKey || ''), playlist: playlistSheet, sheet: playbackSheet, toggleLater: guarded(toggleLater), toggleFavourite: guarded(toggleFavourite) });
connectReels({ leave, moved: item => history.replaceState(null, '', '#/reels/' + item.id + '/' + encodeURIComponent((here().split('/')[3] && decodeURIComponent(here().split('/')[3])) || 'reels')), menu: item => itemMenu(item, 'reel'), toggleLater: guarded(toggleLater), toggleFavourite: guarded(toggleFavourite) });
connectPhoto({ leave, moved: item => navigate('/photo/' + item.id + '/' + (here().split('/')[3] || 'photos'), { replace: true }), menu: itemMenu, toggleLater: guarded(toggleLater), toggleFavourite: guarded(toggleFavourite) });
installFocus({
  back,
  intercept(key, event) {
    const test = document.querySelector('#key-test');
    if (test && event.key !== 'Tab') { lastKey = 'Last button: ' + (event.key || 'unnamed') + ', number ' + event.keyCode + (key ? ', used as ' + key : ', not used by Stillroom'); test.textContent = lastKey; }
    return Boolean(playerKey(key, event) || reelKey(key, event) || photoKey(key, event));
  }
});
applyLayout();
state.sort = settings.get('sort', 'new') in orders ? settings.get('sort', 'new') : 'new';
document.documentElement.dataset.input = isTv() ? 'keys' : 'pointer';
(async () => {
  try {
    if (entryToken) { signedOut(entry); return; }
    const { user } = await request('/api/session');
    if (user) await begin(user); else signedOut(isTv() ? 'code' : 'login');
  } catch (error) { signedOut(isTv() ? 'code' : 'login'); flash(error instanceof TypeError ? 'No connection. Check your internet and try again.' : error.message); }
})();
