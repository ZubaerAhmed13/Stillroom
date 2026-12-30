import { request } from './ui.mjs';

export const BOARD = { columns: 5, rows: 5, cell: 192 };
export const boardCell = (width, height) => {
  const scale = BOARD.cell / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

function once(target, event, signal, wait = 15000) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      target.removeEventListener('error', failed);
      if (signal) signal.removeEventListener('abort', failed);
      if (error) reject(error); else resolve();
    };
    const done = () => finish();
    const failed = () => finish(new Error('This file could not be read for a preview.'));
    const timer = setTimeout(failed, wait);
    target.addEventListener(event, done);
    target.addEventListener('error', failed);
    if (signal) signal.addEventListener('abort', failed);
  });
}

const toJpeg = (canvas, quality) => new Promise((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('This browser could not save a preview.')), 'image/jpeg', quality));

function sized(width, height, longest) {
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  return canvas;
}

function brightness(canvas) {
  const small = document.createElement('canvas');
  small.width = small.height = 8;
  const context = small.getContext('2d');
  context.drawImage(canvas, 0, 0, 8, 8);
  const { data } = context.getImageData(0, 0, 8, 8);
  let sum = 0;
  for (let index = 0; index < data.length; index += 4) sum += data[index] + data[index + 1] + data[index + 2];
  return sum / (64 * 3);
}

export async function drawPreviews(source, kind, signal) {
  if (kind === 'photo') {
    const image = new Image();
    const loaded = once(image, 'load', signal, 30000);
    image.src = source;
    await loaded;
    const { naturalWidth: width, naturalHeight: height } = image;
    const canvas = sized(width, height, 720);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return { poster: await toJpeg(canvas, 0.82), board: null, width, height, duration: null };
  }
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  video.preload = 'auto';
  try {
    const loaded = once(video, 'loadeddata', signal, 30000);
    video.src = source;
    await loaded;
    const { videoWidth: width, videoHeight: height } = video;
    const duration = Number.isFinite(video.duration) ? video.duration : null;
    if (!width || !height) throw new Error('This browser cannot show this video, so it has no preview.');
    const seek = async time => {
      const moved = once(video, 'seeked', signal);
      video.currentTime = time;
      await moved;
    };
    const canvas = sized(width, height, 720);
    // The first frame is often black, so look a little further in.
    for (const time of duration ? [Math.min(3, duration * 0.1), duration * 0.3, duration * 0.6] : [0]) {
      if (time) await seek(time);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      if (brightness(canvas) > 18) break;
    }
    const poster = await toJpeg(canvas, 0.82);
    let board = null;
    if (duration && duration >= 8) {
      const cell = boardCell(width, height);
      const sheet = document.createElement('canvas');
      sheet.width = cell.width * BOARD.columns;
      sheet.height = cell.height * BOARD.rows;
      const context = sheet.getContext('2d');
      const total = BOARD.columns * BOARD.rows;
      for (let index = 0; index < total; index++) {
        await seek((index + 0.5) / total * duration);
        context.drawImage(video, index % BOARD.columns * cell.width, Math.floor(index / BOARD.columns) * cell.height, cell.width, cell.height);
      }
      board = await toJpeg(sheet, 0.66);
    }
    return { poster, board, width, height, duration };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export async function savePreviews(id, { poster, board, width, height, duration }, signal) {
  const facts = '&width=' + width + '&height=' + height + (duration ? '&duration=' + duration.toFixed(3) : '');
  const send = (kind, body) => request('/api/media/' + id + '/preview?kind=' + kind + facts, { method: 'PUT', body, binary: 'application/octet-stream', signal });
  const changes = { width, height, duration, poster: (await send('poster', poster)).version };
  if (board) changes.board = (await send('board', board)).version;
  return changes;
}

export async function previewFromLibrary(item, signal) {
  const { url } = await request('/api/media/' + item.id + '/link', { signal });
  return savePreviews(item.id, await drawPreviews(url, item.kind, signal), signal);
}
