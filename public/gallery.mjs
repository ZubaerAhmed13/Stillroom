// Pure helpers with no page access, so they can be tested on their own.
export const isVideo = item => item.kind === 'video';
export const isReel = item => isVideo(item) && Boolean(item.height) && item.height > item.width;
export const isUnmeasured = item => isVideo(item) && !item.height;
export const canResume = item => isVideo(item) && !item.done && item.position > 5 && (!item.duration || item.duration - item.position > 8);

// Videos whose shape is not known yet still belong in the feed.
export const reelItems = items => items.filter(item => isReel(item) || isUnmeasured(item));

// Very large or very dense videos get a lighter copy, because phones, TVs and browsers often cannot decode them in time.
export const isHeavy = item => isVideo(item) && Boolean(item.width) &&
  (Math.min(item.width, item.height) > 1200 || Boolean(item.duration && item.size * 8 / item.duration > 14e6));
export const needsSmooth = item => isHeavy(item) && !item.smooth && (item.duration || 0) <= 1800;

export const filters = {
  all: () => true,
  video: item => isVideo(item) && !isReel(item),
  reel: isReel,
  photo: item => item.kind === 'photo',
  unwatched: item => isVideo(item) && !item.watched
};

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const sorts = {
  new: (a, b) => b.created - a.created,
  old: (a, b) => a.created - b.created,
  name: (a, b) => byName.compare(a.title, b.title),
  long: (a, b) => (b.duration || 0) - (a.duration || 0),
  short: (a, b) => (a.duration || Infinity) - (b.duration || Infinity),
  big: (a, b) => b.size - a.size
};

export function matches(item, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = (item.title + ' ' + item.name + ' ' + (item.description || '') + ' ' + (item.collectionName || '')).toLowerCase();
  return words.every(word => text.includes(word));
}

export function buildGallery(media, { filter = 'all', query = '', sort = 'new', timeZone, now = Date.now() } = {}) {
  const items = media.filter(item => filters[filter](item) && matches(item, query)).sort(sorts[sort]);
  if (sort !== 'new' && sort !== 'old') return { items, sections: items.length ? [{ date: null, items }] : [] };
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone });
  const month = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone });
  const groups = new Map();
  for (const item of items) {
    // Recent days stay separate. Older items are grouped by month.
    const date = now - item.created < 30 * 86400000 ? day.format(item.created) : month.format(item.created);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(item);
  }
  return { items, sections: [...groups].map(([date, entries]) => ({ date, items: entries })) };
}

export function homeRows({ items, collections }) {
  const rows = [
    { key: 'continue', title: 'Continue watching', items: items.filter(canResume).sort((a, b) => b.watched - a.watched) },
    { key: 'reels', title: 'Reels', shape: 'tall', items: items.filter(isReel) },
    { key: 'new', title: 'New videos', items: items.filter(filters.video) },
    { key: 'later', title: 'Watch later', items: items.filter(item => item.later).sort((a, b) => b.later - a.later) },
    ...collections.map(({ id, name }) => ({ key: 'c:' + id, title: name, items: items.filter(item => item.collectionId === id) })),
    { key: 'photos', title: 'Photos', items: items.filter(filters.photo) }
  ];
  return rows.filter(row => row.items.length);
}

export function adjacentItem(items, id, step) {
  const current = items.findIndex(item => item.id === id);
  return current >= 0 ? items[current + step] : undefined;
}

export function moveItem(list, from, to) {
  const next = [...list];
  const [entry] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, entry);
  return next;
}

export function swipeStep(x, y) {
  // The feed is vertical, so mostly sideways movement is ignored.
  if (Math.abs(y) < 48 || Math.abs(y) < Math.abs(x) * 1.25) return 0;
  return y < 0 ? 1 : -1;
}

const named = {
  ArrowUp: 'up', Up: 'up', DPAD_UP: 'up', DPadUp: 'up', ArrowDown: 'down', Down: 'down', DPAD_DOWN: 'down', DPadDown: 'down',
  ArrowLeft: 'left', Left: 'left', DPAD_LEFT: 'left', DPadLeft: 'left', ArrowRight: 'right', Right: 'right', DPAD_RIGHT: 'right', DPadRight: 'right',
  Enter: 'ok', Select: 'ok', Accept: 'ok', GoBack: 'back', BrowserBack: 'back', XF86Back: 'back', Escape: 'back',
  MediaPlayPause: 'toggle', PlayPause: 'toggle', MediaPlay: 'play', MediaPause: 'pause', MediaStop: 'stop',
  MediaTrackNext: 'next', MediaTrackPrevious: 'previous', ChannelUp: 'previous', ChannelDown: 'next',
  MediaFastForward: 'forward', MediaRewind: 'rewind'
};
// Browsers, Android boxes (19-23), Samsung (10009, 10252) and LG (461) use different numbers.
const coded = {
  13: 'ok', 27: 'back', 37: 'left', 38: 'up', 39: 'right', 40: 'down', 19: 'up', 20: 'down', 21: 'left', 22: 'right', 23: 'ok',
  461: 'back', 10009: 'back', 10252: 'toggle', 179: 'toggle', 415: 'play', 19415: 'play', 413: 'stop', 178: 'stop',
  417: 'forward', 412: 'rewind', 228: 'forward', 227: 'rewind', 176: 'next', 177: 'previous', 10233: 'next', 10232: 'previous'
};
export function remoteKey({ key, keyCode = 0 }) {
  if (named[key]) return named[key];
  // A recognised letter or symbol is typing, whatever its number is.
  if (key && key.length === 1) return null;
  return !key || key === 'Unidentified' ? coded[keyCode] || null : null;
}

// How far one press skips. Holding the button speeds up.
export const seekStep = repeats => repeats < 4 ? 10 : repeats < 12 ? 20 : repeats < 24 ? 30 : 60;

export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const rest = String(whole % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + rest : minutes + ':' + rest;
}

export function shuffleMedia(media, previousId, random = Math.random) {
  const items = [...media];
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
  if (items.length > 1 && items[0].id === previousId) [items[0], items[1]] = [items[1], items[0]];
  return items;
}

// A new random order in which recently shown videos come last. `recent` lists ids from oldest to newest.
export function freshOrder(items, recent = [], random = Math.random) {
  const age = new Map(recent.map((id, index) => [id, index]));
  const seen = items.filter(item => age.has(item.id)).sort((a, b) => age.get(a.id) - age.get(b.id));
  const middle = Math.ceil(seen.length / 2);
  return [items.filter(item => !age.has(item.id)), seen.slice(0, middle), seen.slice(middle)].flatMap(group => shuffleMedia(group, null, random));
}

// Picks the element an arrow press should move to. Boxes are { left, top, right, bottom }.
export function nearest(from, boxes, direction) {
  const horizontal = direction === 'left' || direction === 'right';
  const forward = direction === 'right' || direction === 'down';
  const [near, far, start, end] = horizontal ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
  const middle = (from[start] + from[end]) / 2;
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((box, index) => {
    const gap = forward ? box[near] - from[far] : from[near] - box[far];
    const ahead = forward ? box[near] + box[far] > from[near] + from[far] : box[near] + box[far] < from[near] + from[far];
    if (!ahead || gap < -Math.min(box[far] - box[near], from[far] - from[near]) * 0.6) return;
    const overlap = Math.min(from[end], box[end]) - Math.max(from[start], box[start]);
    const offset = overlap > 0 ? 0 : -overlap;
    const drift = Math.abs((box[start] + box[end]) / 2 - middle);
    const score = Math.max(0, gap) + offset * 2.5 + drift * 0.25;
    if (score < bestScore) { bestScore = score; best = index; }
  });
  return best;
}
