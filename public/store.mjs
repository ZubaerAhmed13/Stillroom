import { filters, homeRows, isVideo, buildGallery } from './gallery.mjs';
import { request, settings } from './ui.mjs';

export const state = {
  user: null, items: [], collections: [], playlists: [], owner: null, invite: null,
  direct: false, filter: 'all', sort: 'new', query: '', selecting: null
};
export const isOwner = () => Boolean(state.user) && state.user.role === 'owner';
export const isTv = () => document.documentElement.dataset.layout === 'tv';
export const byId = id => state.items.find(item => item.id === id);
export const collectionOf = item => state.collections.find(entry => entry.id === item.collectionId);

export async function loadLibrary() {
  const [home, owner] = await Promise.all([request('/api/library'), isOwner() ? request('/api/owner') : null]);
  const names = new Map(home.collections.map(({ id, name }) => [id, name]));
  state.items = home.items.map(item => ({ ...item, collectionName: names.get(item.collectionId) }));
  state.direct = Boolean(home.direct);
  state.collections = home.collections;
  state.playlists = home.playlists;
  state.owner = owner;
}

// A list key names what is being watched, so "next" always follows the list on screen.
export function resolveList(key) {
  const [kind, id] = key.split(':');
  const all = state.items;
  const named = (label, items) => ({ key, label, items });
  if (kind === 'c') return named((state.collections.find(entry => entry.id === id) || {}).name || 'Collection', buildGallery(all.filter(item => item.collectionId === id), { sort: state.sort }).items);
  if (kind === 'p') {
    const playlist = state.playlists.find(entry => entry.id === id);
    return named(playlist ? playlist.name : 'Playlist', playlist ? playlist.items.map(byId).filter(Boolean) : []);
  }
  if (kind === 'later') return named('Watch later', all.filter(item => item.later).sort((a, b) => b.later - a.later));
  if (kind === 'favourites') return named('Favourites', all.filter(item => item.favourite));
  if (kind === 'history') return named('History', all.filter(item => item.watched).sort((a, b) => b.watched - a.watched));
  if (kind === 'reels') return named('Reels', all.filter(isVideo));
  if (kind === 'shuffle' || kind === 'pick') {
    const ids = settings.get('queue', { ids: [], label: 'Shuffle' });
    return named(ids.label, ids.ids.map(byId).filter(Boolean));
  }
  if (kind === 'all') return named('Library', buildGallery(all, state).items);
  if (kind === 'search') return named('Search results', buildGallery(all, { query: state.query }).items);
  const row = homeRows(state).find(entry => entry.key === kind);
  return row && kind !== 'continue' ? named(row.title, row.items) : named('New videos', all.filter(filters.video));
}

// The lighter copy is used unless this device is set to play originals.
export const playsSmooth = item => Boolean(item.smooth) && settings.get('quality', 'smooth') !== 'original';
export function directUrl(item, smooth = playsSmooth(item)) {
  return state.direct ? '/api/media/' + item.id + '/content' + (smooth ? '?q=smooth&v=' + item.smooth : '') : null;
}
export async function mediaLink(item, smooth = playsSmooth(item)) {
  const link = await request('/api/media/' + item.id + '/link');
  return { ...link, url: link.url + (smooth ? (link.url.includes('?') ? '&' : '?') + 'q=smooth' : '') };
}

export function patchItem(id, changes) {
  state.items = state.items.map(item => item.id === id ? { ...item, ...changes } : item);
  document.dispatchEvent(new CustomEvent('stillroom:item', { detail: { id, changes } }));
}

export async function setLater(id, on) {
  const { later } = await request('/api/later', { method: 'POST', body: { id, on } });
  patchItem(id, { later });
}

export async function setFavourite(id, favourite) {
  await request('/api/media/' + id, { method: 'PATCH', body: { favourite } });
  patchItem(id, { favourite });
}

export function saveProgress(id, position, done, leaving = false) {
  const rounded = Math.round(position * 10) / 10;
  state.items = state.items.map(item => item.id === id ? { ...item, position: rounded, done, watched: Date.now() } : item);
  const body = { id, position: rounded, done };
  if (leaving && navigator.sendBeacon) {
    navigator.sendBeacon('/api/progress', new Blob([JSON.stringify(body)], { type: 'application/json' }));
    return;
  }
  request('/api/progress', { method: 'POST', body }).catch(() => { /* the next save tries again */ });
}
