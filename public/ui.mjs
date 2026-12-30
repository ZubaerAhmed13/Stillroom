const stroke = {
  home: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1Z"/>',
  reels: '<rect x="6" y="3" width="12" height="18" rx="3"/><path d="m10.5 9 4 3-4 3Z"/>',
  library: '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  manage: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/>',
  up: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  collection: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  playlist: '<path d="M4 6h12M4 11h12M4 16h7"/><path d="m15 14 5 3-5 3Z"/>',
  playlistAdd: '<path d="M4 6h13M4 11h13M4 16h7M17 14v6m-3-3h6"/>',
  later: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  history: '<path d="M4 12a8 8 0 1 1 2.5 5.8M4 12V7m0 5h5"/><path d="M12 8v4.5l3 1.5"/>',
  heart: '<path d="M20.8 9.1c0 4-8.8 9.4-8.8 9.4S3.2 13.1 3.2 9.1a4.6 4.6 0 0 1 8.8-2 4.6 4.6 0 0 1 8.8 2Z"/>',
  more: '<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', left: '<path d="m15 5-7 7 7 7"/>', right: '<path d="m9 5 7 7-7 7"/>',
  arrowUp: '<path d="m5 15 7-7 7 7"/>', down: '<path d="m5 9 7 7 7-7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm9-9 4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  restore: '<path d="M4 9h10a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.2 3.2 0 0 1 0 6.2M18 14.5a6 6 0 0 1 3.5 5.5"/>',
  shuffle: '<path d="M3 7h3c4 0 6 10 10 10h5m-3-3 3 3-3 3M3 17h3c1.6 0 2.9-1.6 4-3.6m3.4-3.8C14.300 8 15.100 7 16.500 7H21m-3-3 3 3-3 3"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20.500h8"/>', phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  exit: '<path d="M11 4H5v16h6m-1-8h10m-4-4 4 4-4 4"/>', settings: '<path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.500" cy="7" r="2.500"/><circle cx="8.500" cy="17" r="2.500"/>',
  volume: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500Z"/><path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500Z"/><path d="m16 9.500 5 5m0-5-5 5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', window: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="6.500" height="5" rx="1"/>',
  drag: '<path d="M5 9h14M5 15h14"/>', select: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12.500 3 3 5-6"/>',
  loop: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>', info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8v.1"/>'
};
const solid = {
  play: '<path d="M8 5.200a1 1 0 0 1 1.500-.86l10.400 6.400a1.500 1.500 0 0 1 0 2.520L9.500 19.660A1 1 0 0 1 8 18.800Z"/>',
  pause: '<rect x="6.500" y="5" width="4" height="14" rx="1.200"/><rect x="13.500" y="5" width="4" height="14" rx="1.200"/>',
  next: '<path d="M5 6.200a1 1 0 0 1 1.500-.86l8.600 5.800a1 1 0 0 1 0 1.720l-8.600 5.800A1 1 0 0 1 5 17.800Z"/><rect x="16.500" y="5" width="2.600" height="14" rx="1"/>',
  previous: '<path d="M19 6.200a1 1 0 0 0-1.500-.86l-8.600 5.800a1 1 0 0 0 0 1.720l8.600 5.800a1 1 0 0 0 1.500-.86Z"/><rect x="4.900" y="5" width="2.600" height="14" rx="1"/>'
};
const skip = flip => '<g fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"' + (flip ? ' transform="matrix(-1 0 0 1 24 0)"' : '') +
  '><path d="M12 5a7.500 7.500 0 1 1-7.300 5.700"/><path d="M12 2 8.800 5 12 8"/></g><text x="12" y="15.600" text-anchor="middle" font-size="7.500" font-weight="700" fill="currentColor">10</text>';

export function icon(name) {
  if (name === 'back10' || name === 'forward10') return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + skip(name === 'forward10') + '</svg>';
  if (solid[name]) return '<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + solid[name] + '</svg>';
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + stroke[name] + '</svg>';
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = value => String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, char => entities[char]);

export function bytes(size) {
  if (size < 1000) return size + ' B';
  const unit = Math.min(3, Math.floor(Math.log10(size) / 3));
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(size / Math.pow(1000, unit)) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
}

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const date = value => dates.format(value);
export function ago(value, now = Date.now()) {
  const days = Math.floor((now - value) / 86400000);
  if (days < 1) return 'Today';
  if (days < 2) return 'Yesterday';
  return days < 7 ? days + ' days ago' : date(value);
}
export const count = (value, one, many = one + 's') => value + ' ' + (value === 1 ? one : many);

export async function request(path, { method = 'GET', body, binary, signal } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['content-type'] = binary || 'application/json';
    if (!binary) body = JSON.stringify(body);
  }
  const response = await fetch(path, { method, body, headers, signal, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'The request could not be completed.');
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

// Settings belong to this device. Some TV browsers block storage, so failures are ignored.
export const settings = {
  get(name, fallback) {
    try { const raw = localStorage.getItem('stillroom:' + name); return raw === null ? fallback : JSON.parse(raw); } catch (error) { return fallback; }
  },
  set(name, value) {
    try { localStorage.setItem('stillroom:' + name, JSON.stringify(value)); } catch (error) { /* keep the default next time */ }
  }
};

let noticeTimer;
export function flash(text) {
  const notice = document.querySelector('#notice');
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4000);
}

export const previewUrl = (item, kind = 'poster') => '/api/media/' + item.id + '/preview?kind=' + kind + '&v=' + item[kind];

// Averages a preview into one soft colour for the light behind the page and player.
const tints = new Map();
export function tintFrom(image, id) {
  if (tints.has(id)) return tints.get(id);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 6;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, 6, 6);
    const { data } = context.getImageData(0, 0, 6, 6);
    let total = 0;
    const sum = [0, 0, 0];
    for (let index = 0; index < data.length; index += 4) {
      const [r, g, b] = [data[index], data[index + 1], data[index + 2]];
      const weight = 1 + (Math.max(r, g, b) - Math.min(r, g, b)) / 16;
      total += weight;
      sum[0] += r * weight; sum[1] += g * weight; sum[2] += b * weight;
    }
    const peak = Math.max(...sum) / total || 1;
    const scale = Math.min(2.4, 150 / peak);
    const tint = 'rgb(' + sum.map(value => Math.round(value / total * scale)).join(', ') + ')';
    tints.set(id, tint);
    return tint;
  } catch (error) { return null; }
}
export const knownTint = id => tints.get(id);
