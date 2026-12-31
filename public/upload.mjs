import { drawPreviews, savePreviews } from './previews.mjs';
import { state } from './store.mjs';
import { bytes, count, esc, flash, icon, request } from './ui.mjs';

const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm' };
const extension = name => name.split('.').pop().toLowerCase();
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
// Large originals wait here so that their smooth version can be made without downloading them again.
export const freshFiles = new Map();
let queue = [];
let active = null;
export const uploading = () => Boolean(active);

export function uploadMarkup() {
  return `<form id="upload-form">
    <label class="drop" id="drop-zone">${icon('up')}<strong>Choose photos or videos</strong><span>or drop them here</span>
      <small>JPG, PNG, WebP, GIF, HEIC, MP4, MOV or WebM. Up to 4 GB each.</small>
      <input id="files" type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,.m4v,.mov${apple ? '' : ',.heic,.heif'}" aria-label="Choose photos or videos"></label>
    <p id="upload-space" class="muted">${bytes(state.owner.usage.available)} free</p>
    <ul id="file-queue" class="file-queue" aria-label="Chosen files" hidden></ul>
    <label id="upload-title-field" hidden>Title<input id="upload-title" maxlength="120" placeholder="Uses the file name if empty"></label>
    <label ${state.collections.length ? '' : 'hidden'}>Add to collection<select id="upload-collection"><option value="">No collection</option>${state.collections.map(({ id, name }) => `<option value="${id}">${esc(name)}</option>`).join('')}</select></label>
    <p id="upload-message" class="form-message" role="status"></p>
    <div class="form-actions"><button class="button" type="button" data-action="upload-pause" hidden>Pause</button><button class="button primary" id="upload-submit" type="submit" disabled>${icon('up')} Upload</button></div>
  </form>${state.owner.pending.length ? `<section class="pending"><h3>Interrupted uploads</h3><p class="muted">Choose the same file again to continue where it stopped.</p><ul class="list">${state.owner.pending.map(item => `
    <li><span class="list-text"><strong>${esc(item.name)}</strong><small>${bytes(item.offset)} of ${bytes(item.size)}</small></span><button class="button" type="button" data-action="discard-upload" data-id="${item.id}">Cancel</button></li>`).join('')}</ul></section>` : ''}`;
}

const $ = query => document.querySelector('#sheet ' + query);

export function chooseFiles(files) {
  queue = [...files].map(file => ({ file, share: 0, status: 'Waiting', done: false }));
  $('#upload-message').textContent = '';
  draw();
}

function draw() {
  const list = $('#file-queue');
  if (!list) return;
  list.hidden = !queue.length;
  list.innerHTML = queue.map(({ file, status, share }, index) => `<li data-file="${index}"><span><strong>${esc(file.name)}</strong><small>${esc(status)}</small></span><progress max="1" value="${share}" aria-label="Progress for ${esc(file.name)}"></progress></li>`).join('');
  $('#upload-title-field').hidden = queue.length !== 1;
  $('#upload-submit').disabled = !queue.some(item => !item.done);
}

function update(index, status, share = queue[index].share) {
  Object.assign(queue[index], { status, share });
  const row = $('[data-file="' + index + '"]');
  if (!row) return;
  row.querySelector('small').textContent = status;
  row.querySelector('progress').value = share;
}

const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
async function fingerprint(file, signal) {
  if (state.owner.operations) {
    const part = 8 * 1024 * 1024;
    const hashes = new Uint8Array(Math.ceil(file.size / part) * 32);
    for (let offset = 0, index = 0; offset < file.size; offset += part, index++) {
      if (signal.aborted) throw new DOMException('Paused', 'AbortError');
      hashes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.slice(offset, offset + part).arrayBuffer())), index * 32);
    }
    return hex(await crypto.subtle.digest('SHA-256', hashes));
  }
  const sample = new Blob([file.slice(0, 65536), file.slice(Math.max(0, file.size - 65536)), JSON.stringify([file.name, file.size, file.lastModified])]);
  return hex(await crypto.subtle.digest('SHA-256', await sample.arrayBuffer()));
}

// Only some browsers can open HEIC. Those turn it into a JPG that every device can show.
async function convertHeic(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (error) {
    throw new Error('This browser cannot open HEIC photos. Upload ' + file.name + ' from your iPhone or in Safari, or save it as JPG first.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
}

export const pauseUpload = () => { if (active) active.abort(); };

export async function runUpload({ refresh, close }) {
  if (active || !queue.some(item => !item.done)) return;
  const title = queue.length === 1 ? $('#upload-title').value : '';
  const collectionId = $('#upload-collection').value;
  const controller = active = new AbortController();
  const { signal } = controller;
  const busy = on => {
    for (const query of ['#upload-submit', '#files', '#upload-title', '#upload-collection']) if ($(query)) $(query).disabled = on;
    if ($('[data-action="upload-pause"]')) $('[data-action="upload-pause"]').hidden = !on;
  };
  busy(true);
  $('#upload-message').textContent = '';
  let index = 0;
  let added = 0;
  try {
    for (const [position, entry] of queue.entries()) {
      if (entry.done) continue;
      index = position;
      update(index, 'Preparing');
      if (['heic', 'heif'].includes(extension(entry.file.name))) entry.file = await convertHeic(entry.file);
      const { file } = entry;
      const mime = types[extension(file.name)];
      if (!mime) throw new Error(file.name + ' is not a supported format.');
      const upload = await request('/api/uploads', { method: 'POST', signal, body: { name: file.name, title, mime, size: file.size, fingerprint: await fingerprint(file, signal) } });
      let { offset } = upload;
      while (offset < file.size) {
        update(index, Math.floor(offset / file.size * 100) + '%', offset / file.size);
        offset = (await request('/api/uploads/' + upload.id + '?offset=' + offset, {
          method: 'PUT', body: file.slice(offset, offset + upload.chunkSize), binary: 'application/octet-stream', signal
        })).offset;
      }
      if (!upload.complete) {
        update(index, 'Finishing', 1);
        await request('/api/uploads/' + upload.id + '/finish', { method: 'POST', signal });
        added++;
        if (collectionId) await request('/api/media/' + upload.id, { method: 'PATCH', body: { collectionId } });
        // A missing preview never fails an upload. The library offers to create it later.
        update(index, 'Creating preview', 1);
        const url = URL.createObjectURL(file);
        if (mime.startsWith('video/')) freshFiles.set(upload.id, file);
        try { await savePreviews(upload.id, await drawPreviews(url, mime.startsWith('video/') ? 'video' : 'photo', signal), signal); }
        catch (error) { if (signal.aborted) throw error; }
        finally { URL.revokeObjectURL(url); }
      }
      entry.done = true;
      update(index, upload.complete ? 'Already in your library' : 'Done', 1);
    }
    active = null;
    queue = [];
    await close();
    await refresh();
    flash(added ? count(added, 'file') + ' uploaded.' : 'These files are already in your library.');
  } catch (error) {
    const paused = error.name === 'AbortError' || signal.aborted;
    if (queue[index] && !queue[index].done) update(index, paused ? 'Paused' : 'Stopped');
    if ($('#upload-message')) {
      $('#upload-message').textContent = paused ? 'Paused. Select Continue when you are ready.' : error instanceof TypeError ? 'The connection was interrupted. Select Continue to try again.' : error.message;
      $('#upload-submit').innerHTML = icon('up') + ' Continue';
    }
  } finally {
    active = null;
    if ($('#upload-submit')) busy(false);
  }
}
