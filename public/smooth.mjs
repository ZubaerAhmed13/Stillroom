// Makes a lighter 1080p copy of a heavy video in the browser. Loaded only when a copy is needed.
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality } from './mediabunny.mjs';
import { request } from './ui.mjs';

const even = value => Math.max(2, Math.round(value / 2) * 2);

export async function makeSmooth(file, { onProgress, signal }) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('This file has no video.');
  const [width, height, stats] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), track.computePacketStats(240)]);
  const scale = Math.min(1, 1080 / Math.min(width, height));
  const size = { width: even(width * scale), height: even(height * scale) };
  // A steady standard rate plays evenly everywhere and lets the encoder keep to the wanted size.
  const rate = [24, 25, 30, 50, 60].find(standard => standard >= (stats.averagePacketRate || 30) - 0.7) || 60;
  // About 6 Mbit/s for 30 frames a second at 1920 x 1080, and half as much again for 60.
  const bitrate = Math.round(Math.max(1.5e6, 6e6 * (size.width * size.height / 2073600) * (rate > 35 ? 1.5 : 1)));
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const conversion = await Conversion.init({
    input, output, showWarnings: false,
    video: { ...size, fit: 'fill', codec: 'avc', quality: new Quality({ bitrate }), keyFrameInterval: 2, forceTranscode: true, frameRate: rate },
    // AAC sound, which nearly every camera records, is copied without changes.
    audio: { codec: 'aac' }
  });
  const lost = conversion.discardedTracks.find(entry => entry.reason !== 'discarded_by_user');
  if (!conversion.isValid || lost) throw new Error('This browser cannot make a smooth version of this video.');
  conversion.onProgress = onProgress;
  const cancel = () => conversion.cancel();
  signal.addEventListener('abort', cancel);
  try { await conversion.execute(); } finally { signal.removeEventListener('abort', cancel); }
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

export async function saveSmooth(id, copy, signal) {
  const base = '/api/media/' + id + '/smooth';
  const { upload, chunkSize } = await request(base, { method: 'POST', body: { size: copy.size }, signal });
  const etags = [];
  for (let offset = 0; offset < copy.size; offset += chunkSize) {
    etags.push((await request(base + '?part=' + (etags.length + 1) + '&upload=' + encodeURIComponent(upload), {
      method: 'PUT', body: copy.slice(offset, offset + chunkSize), binary: 'application/octet-stream', signal
    })).etag);
  }
  return (await request(base + '/finish', { method: 'POST', body: { upload, etags, size: copy.size }, signal })).smooth;
}
