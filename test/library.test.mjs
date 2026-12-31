import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=', 'base64');
const password = 'a good local password';
const ownerEmail = 'owner@example.test';
const cleanup = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()();
});

async function start(dataDir, now, storageLimit) {
  const { createApp } = await import('../server.mjs');
  const app = await createApp({ dataDir, ownerEmail, ownerPassword: password, chunkSize: 32, now, storageLimit });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const stop = () => app.close();
  cleanup.push(stop);
  function client() {
    let cookie;
    return async (path, options = {}) => {
      const headers = new Headers(options.headers);
      if (cookie) headers.set('cookie', cookie);
      let body = options.body;
      if (body && !Buffer.isBuffer(body)) {
        headers.set('content-type', 'application/json');
        body = JSON.stringify(body);
      }
      const response = await fetch(base + path, { ...options, body, headers });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return response;
    };
  }
  return { client, stop };
}

async function workspace() {
  const dataDir = await mkdtemp(join(tmpdir(), 'stillroom-test-'));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

function post(client, path, body) {
  return client(path, { method: 'POST', body });
}

async function ownerClient(app) {
  const owner = app.client();
  assert.equal((await post(owner, '/api/auth/login', { email: ownerEmail, password })).status, 200);
  return owner;
}

async function invite(owner, email) {
  const response = await post(owner, '/api/invites', { email });
  assert.equal(response.status, 201);
  return response.json();
}

function redeem(client, invitation) {
  const token = new URL(invitation.path, 'http://localhost').hash.slice(1);
  return post(client, '/api/auth/redeem', { token, password });
}

const metadata = { name: 'Tiny photo.png', mime: 'image/png', size: png.length, fingerprint: 'a'.repeat(64) };
async function openUpload(client, changes) {
  const response = await post(client, '/api/uploads', { ...metadata, ...changes });
  assert.ok([200, 201].includes(response.status));
  return response.json();
}

function sendChunk(client, id, offset, bytes) {
  return client('/api/uploads/' + id + '?offset=' + offset, {
    method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes
  });
}

async function finishUpload(client, item, bytes = png) {
  for (let offset = item.offset; offset < bytes.length; offset += 32) {
    assert.equal((await sendChunk(client, item.id, offset, bytes.subarray(offset, offset + 32))).status, 200);
  }
  return post(client, '/api/uploads/' + item.id + '/finish');
}

test('an invitation is single-use, only grants viewing, and revocation invalidates an existing session', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const guest = app.client();
  const outsider = app.client();
  const invitation = await invite(owner, ' Guest@Example.test ');
  assert.equal((await guest('/api/media')).status, 401);
  assert.equal((await post(outsider, '/api/auth/login', { email: 'guest@example.test', password })).status, 401);
  assert.equal((await redeem(guest, invitation)).status, 200);
  assert.equal((await redeem(outsider, invitation)).status, 404);
  assert.equal((await guest('/api/media')).status, 200);
  assert.equal((await post(guest, '/api/uploads', metadata)).status, 403);
  assert.equal((await post(guest, '/api/invites', { email: 'other@example.test' })).status, 403);
  assert.equal((await owner('/api/invites/' + invitation.id, { method: 'DELETE' })).status, 200);
  assert.equal((await guest('/api/media')).status, 401);
  assert.equal((await post(guest, '/api/auth/login', { email: 'guest@example.test', password })).status, 401);
});

test('ten guest slots include active guests and pending invites, and a revoked slot can be reused', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const first = await invite(owner, 'first@example.test');
  assert.equal((await redeem(app.client(), first)).status, 200);
  await Promise.all(Array.from({ length: 9 }, (_, index) => invite(owner, 'guest' + index + '@example.test')));
  assert.equal((await post(owner, '/api/invites', { email: 'eleven@example.test' })).status, 409);
  assert.equal((await owner('/api/invites/' + first.id, { method: 'DELETE' })).status, 200);
  await invite(owner, 'eleven@example.test');
});

test('an expired invitation frees its slot and cannot be used to create a guest session', async () => {
  let time = Date.now();
  const app = await start(await workspace(), () => time);
  const owner = await ownerClient(app);
  const invitation = await invite(owner, 'expired@example.test');
  time += 7 * 24 * 60 * 60 * 1000 + 1;
  assert.equal((await redeem(app.client(), invitation)).status, 404);
  const freshOwner = await ownerClient(app);
  const access = await (await freshOwner('/api/owner')).json();
  assert.equal(access.used, 0);
  assert.equal(access.invites[0].status, 'expired');
  await invite(freshOwner, 'expired@example.test');
  assert.equal((await redeem(app.client(), invitation)).status, 404);
});

test('an interrupted upload resumes from disk after restart and finishes only once', async () => {
  const dataDir = await workspace();
  const app = await start(dataDir);
  const owner = await ownerClient(app);
  const upload = await openUpload(owner);
  assert.equal((await sendChunk(owner, upload.id, 0, png.subarray(0, 32))).status, 200);
  assert.equal((await sendChunk(owner, upload.id, 0, png.subarray(0, 32))).status, 409);
  assert.equal((await sendChunk(owner, upload.id, 32, png.subarray(32, 38))).status, 400);
  assert.equal((await post(owner, '/api/uploads/' + upload.id + '/finish')).status, 409);
  await app.stop();
  const restarted = await ownerClient(await start(dataDir));
  const resumed = await openUpload(restarted);
  assert.equal(resumed.id, upload.id);
  assert.equal(resumed.offset, 32);
  assert.equal((await finishUpload(restarted, resumed)).status, 200);
  assert.equal((await post(restarted, '/api/uploads/' + resumed.id + '/finish')).status, 200);
  assert.equal((await (await restarted('/api/media')).json()).items.length, 1);
});

test('private links serve exact byte ranges and stop working after guest revocation or trashing', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const guest = app.client();
  const outsider = app.client();
  const invitation = await invite(owner, 'viewer@example.test');
  await redeem(guest, invitation);
  const upload = await openUpload(owner);
  assert.equal((await finishUpload(owner, upload)).status, 200);
  const route = '/api/media/' + upload.id;
  const { url } = await (await guest(route + '/link')).json();
  assert.equal((await outsider(url)).status, 401);
  assert.equal((await owner(url)).status, 403);
  const seek = await guest(url, { headers: { range: 'bytes=9-13' } });
  assert.equal(seek.status, 206);
  assert.equal(seek.headers.get('content-range'), 'bytes 9-13/' + png.length);
  assert.deepEqual(Buffer.from(await seek.arrayBuffer()), png.subarray(9, 14));
  assert.equal((await guest(url, { headers: { range: 'bytes=99999-' } })).status, 416);
  assert.equal((await guest(route, { method: 'DELETE' })).status, 403);
  assert.equal((await owner(route, { method: 'DELETE' })).status, 200);
  assert.equal((await guest(url)).status, 404);
  assert.equal((await post(owner, route + '/restore')).status, 200);
  assert.equal((await guest(url)).status, 403);
  const restored = await (await guest(route + '/link')).json();
  assert.equal((await guest(restored.url)).status, 200);
  assert.equal((await owner('/api/invites/' + invitation.id, { method: 'DELETE' })).status, 200);
  assert.equal((await guest(restored.url)).status, 401);
  assert.equal((await guest(route + '/link')).status, 401);
});

test('free-tier capacity reserves the entire file atomically and survives a restart', async () => {
  const dataDir = await workspace();
  const app = await start(dataDir, undefined, png.length);
  const owner = await ownerClient(app);
  const secondFile = { ...metadata, name: 'Another photo.png', fingerprint: 'b'.repeat(64) };
  const responses = await Promise.all([
    post(owner, '/api/uploads', metadata),
    post(owner, '/api/uploads', secondFile)
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
  const allowed = responses.findIndex(response => response.status === 201);
  const admitted = await responses[allowed].json();
  const rejected = await responses[1 - allowed].json();
  assert.equal(rejected.code, 'storage_limit');
  assert.equal(rejected.available, 0);

  await app.stop();
  const reopened = await ownerClient(await start(dataDir, undefined, png.length));
  const { usage } = await (await reopened('/api/owner')).json();
  assert.equal(usage.limit, png.length);
  assert.equal(usage.reserved, png.length);
  assert.equal(usage.available, 0);
  const resumed = await openUpload(reopened, allowed === 0 ? metadata : secondFile);
  assert.equal(resumed.id, admitted.id);
  assert.equal((await reopened('/api/uploads/' + admitted.id, { method: 'DELETE' })).status, 200);
  assert.equal((await post(reopened, '/api/uploads', allowed === 0 ? secondFile : metadata)).status, 201);
});

test('moving an original to Trash only frees capacity after permanent deletion', async () => {
  const owner = await ownerClient(await start(await workspace(), undefined, png.length));
  const upload = await openUpload(owner);
  assert.equal((await finishUpload(owner, upload)).status, 200);
  const route = '/api/media/' + upload.id;
  const secondFile = { ...metadata, name: 'Another photo.png', fingerprint: 'b'.repeat(64) };
  assert.equal((await owner(route, { method: 'DELETE' })).status, 200);
  assert.equal((await post(owner, '/api/uploads', secondFile)).status, 409);
  const { usage } = await (await owner('/api/owner')).json();
  assert.equal(usage.trash, png.length);
  assert.equal(usage.available, 0);
  assert.equal((await post(owner, route + '/restore')).status, 200);
  assert.equal((await owner(route, { method: 'DELETE' })).status, 200);
  assert.equal((await owner(route + '/purge', { method: 'DELETE' })).status, 200);
  assert.equal((await post(owner, '/api/uploads', secondFile)).status, 201);
});

test('the production default rejects new storage reservations over nine decimal GB', async () => {
  const owner = await ownerClient(await start(await workspace()));
  await openUpload(owner, { size: 4_000_000_000 });
  await openUpload(owner, { size: 4_000_000_000, fingerprint: 'b'.repeat(64) });
  const exact = { ...metadata, size: 1_000_000_000, fingerprint: 'c'.repeat(64) };
  assert.equal((await post(owner, '/api/uploads', exact)).status, 201);
  assert.equal((await post(owner, '/api/uploads', { ...metadata, size: 1 })).status, 409);
});

test('an old reservation above the limit cannot write more bytes until space is freed', async () => {
  const dataDir = await workspace();
  const app = await start(dataDir, undefined, png.length * 2);
  const owner = await ownerClient(app);
  const first = await openUpload(owner);
  const second = await openUpload(owner, { fingerprint: 'd'.repeat(64) });
  await app.stop();

  const reopened = await ownerClient(await start(dataDir, undefined, png.length));
  assert.equal((await sendChunk(reopened, first.id, 0, png.subarray(0, 32))).status, 409);
  assert.equal((await reopened('/api/uploads/' + second.id, { method: 'DELETE' })).status, 200);
  assert.equal((await sendChunk(reopened, first.id, 0, png.subarray(0, 32))).status, 200);
});

test('declared file type is checked against the bytes before an upload appears in the library', async () => {
  const owner = await ownerClient(await start(await workspace()));
  const bytes = Buffer.alloc(png.length);
  const upload = await openUpload(owner);
  assert.equal((await finishUpload(owner, upload, bytes)).status, 415);
  assert.deepEqual((await (await owner('/api/media')).json()).items, []);
});

test('the owner can move and edit media without replacing the original or invalidating its current link', async () => {
  const dataDir = await workspace();
  const app = await start(dataDir);
  const owner = await ownerClient(app);
  const guest = app.client();
  assert.equal((await redeem(guest, await invite(owner, 'viewer@example.test'))).status, 200);
  const upload = await openUpload(owner);
  assert.equal((await finishUpload(owner, upload)).status, 200);
  const route = '/api/media/' + upload.id;
  const { url } = await (await owner(route + '/link')).json();
  const create = await post(owner, '/api/collections', { name: ' Travel ' });
  assert.equal(create.status, 201);
  const travel = await create.json();
  assert.equal(travel.name, 'Travel');
  assert.equal((await post(owner, '/api/collections', { name: 'travel' })).status, 409);
  const friends = await (await post(owner, '/api/collections', { name: 'Friends' })).json();
  const patch = (client, path, body) => client(path, { method: 'PATCH', body });
  assert.equal((await post(guest, '/api/collections', { name: 'Guest collection' })).status, 403);
  assert.equal((await patch(guest, '/api/collections/' + travel.id, { name: 'Guest edit' })).status, 403);
  assert.equal((await patch(guest, route, { favourite: true })).status, 403);
  assert.equal((await patch(owner, route, { title: ' ', collectionId: travel.id })).status, 400);
  assert.equal((await patch(owner, route, { title: 'Wrong title', collectionId: '12345678-0000-0000-0000-000000000000' })).status, 404);
  assert.equal((await (await owner('/api/media')).json()).items[0].title, 'Tiny photo');
  assert.equal((await patch(owner, route, { title: ' Sunset ', description: 'Taken at the coast.\nSummer trip.', collectionId: travel.id })).status, 200);
  const changed = await patch(owner, route, { collectionId: friends.id, favourite: true });
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).favourite, true);
  assert.equal((await patch(owner, '/api/collections/' + friends.id, { name: 'Friends abroad' })).status, 200);
  const guestCatalog = await (await guest('/api/media')).json();
  assert.equal(guestCatalog.items[0].title, 'Sunset');
  assert.equal(guestCatalog.items[0].description, 'Taken at the coast.\nSummer trip.');
  assert.equal(guestCatalog.items[0].collectionId, friends.id);
  assert.equal(Object.hasOwn(guestCatalog.items[0], 'favourite'), false);
  assert.deepEqual(guestCatalog.collections.map(collection => collection.name), ['Friends abroad', 'Travel']);
  assert.deepEqual(Buffer.from(await (await owner(url)).arrayBuffer()), png);
  assert.equal((await (await owner('/api/owner')).json()).usage.total, png.length);
  assert.equal((await owner(route, { method: 'DELETE' })).status, 200);
  assert.equal((await patch(owner, route, { favourite: false })).status, 404);
  assert.equal((await post(owner, route + '/restore')).status, 200);
  await app.stop();
  const reopened = await ownerClient(await start(dataDir));
  assert.equal((await (await reopened('/api/media')).json()).items[0].favourite, true);
  assert.equal((await patch(reopened, route, { collectionId: null, favourite: false })).status, 200);
  const { items } = await (await reopened('/api/media')).json();
  assert.equal(items[0].favourite, false);
  assert.equal(items[0].collectionId, null);
  assert.equal(items[0].title, 'Sunset');
});

test('media from a pre-collections local catalog still opens after the schema upgrade', async () => {
  const dataDir = await workspace();
  const id = '12345678-0000-0000-0000-000000000000';
  const db = new DatabaseSync(join(dataDir, 'catalog.sqlite'));
  db.exec(`CREATE TABLE media (id TEXT PRIMARY KEY, title TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
    size INTEGER NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1)`);
  db.prepare("INSERT INTO media (id, title, name, mime, size, fingerprint, status, created) VALUES (?, 'Older photo', ?, ?, ?, ?, 'ready', 1)")
    .run(id, metadata.name, metadata.mime, metadata.size, metadata.fingerprint);
  db.close();
  await mkdir(join(dataDir, 'media'));
  await writeFile(join(dataDir, 'media', id), png);
  const owner = await ownerClient(await start(dataDir));
  const { items, collections } = await (await owner('/api/media')).json();
  assert.deepEqual(collections, []);
  assert.equal(items[0].title, 'Older photo');
  assert.equal(items[0].description, '');
  assert.equal(items[0].collectionId, null);
  assert.equal(items[0].favourite, false);
  const { url } = await (await owner('/api/media/' + id + '/link')).json();
  assert.deepEqual(Buffer.from(await (await owner(url)).arrayBuffer()), png);
});

test('the backup command restores originals with their collections, descriptions and owner favourites', async () => {
  const dataDir = await workspace();
  const restoreDir = await workspace();
  const backupDir = join(await workspace(), 'backup');
  const app = await start(dataDir);
  const owner = await ownerClient(app);
  const upload = await openUpload(owner);
  await finishUpload(owner, upload);
  const { id: collectionId } = await (await post(owner, '/api/collections', { name: 'Travel' })).json();
  assert.equal((await post(owner, '/api/collections', { name: 'Empty collection' })).status, 201);
  assert.equal((await owner('/api/media/' + upload.id, {
    method: 'PATCH', body: { description: 'From the coast', collectionId, favourite: true }
  })).status, 200);
  await app.stop();
  const { exportBackup, restoreBackup } = await import('../backup.mjs');
  await exportBackup(dataDir, backupDir);
  const reopened = await start(dataDir);
  const reopenedOwner = await ownerClient(reopened);
  const route = '/api/media/' + upload.id;
  assert.equal((await reopenedOwner(route, { method: 'DELETE' })).status, 200);
  assert.equal((await reopenedOwner(route + '/purge', { method: 'DELETE' })).status, 200);
  assert.equal((await post(reopenedOwner, route + '/restore')).status, 404);
  await reopened.stop();
  assert.equal(await restoreBackup(dataDir, backupDir), 1);
  const full = await start(restoreDir);
  const fullOwner = await ownerClient(full);
  const conflicting = await post(fullOwner, '/api/collections', { name: 'Travel' });
  assert.equal(conflicting.status, 201);
  await openUpload(fullOwner, { size: 4_000_000_000 });
  await openUpload(fullOwner, { size: 4_000_000_000, fingerprint: 'b'.repeat(64) });
  await openUpload(fullOwner, { size: 1_000_000_000, fingerprint: 'c'.repeat(64) });
  await assert.rejects(restoreBackup(restoreDir, backupDir), { details: { code: 'storage_limit', limit: 9_000_000_000, available: 0 } });
  assert.deepEqual((await (await fullOwner('/api/media')).json()).items, []);
  const { pending } = await (await fullOwner('/api/owner')).json();
  for (const item of pending) assert.equal((await fullOwner('/api/uploads/' + item.id, { method: 'DELETE' })).status, 200);
  await full.stop();
  assert.equal(await restoreBackup(restoreDir, backupDir), 1);
  const restored = await ownerClient(await start(restoreDir));
  const { items, collections } = await (await restored('/api/media')).json();
  assert.equal(items[0].title, 'Tiny photo');
  assert.equal(items[0].description, 'From the coast');
  assert.equal(items[0].collectionId, collectionId);
  assert.equal(items[0].favourite, true);
  assert.deepEqual(collections.map(collection => collection.name), ['Empty collection', 'Travel', 'Travel (restored)']);
  const { url } = await (await restored('/api/media/' + items[0].id + '/link')).json();
  assert.deepEqual(Buffer.from(await (await restored(url)).arrayBuffer()), png);
  assert.equal(await restoreBackup(restoreDir, backupDir), 0);
});

test('a version 1 media backup still restores with empty organization fields', async () => {
  const backupDir = await workspace();
  const restoreDir = await workspace();
  const id = '12345678-0000-0000-0000-000000000000';
  await mkdir(join(backupDir, 'media'));
  await writeFile(join(backupDir, 'media', id), png);
  await writeFile(join(backupDir, 'catalog.json'), JSON.stringify({ version: 1, items: [{ id, title: 'Old backup', created: 1, ...metadata }] }));
  const { restoreBackup } = await import('../backup.mjs');
  assert.equal(await restoreBackup(restoreDir, backupDir), 1);
  const restored = await start(restoreDir);
  const owner = await ownerClient(restored);
  const { items } = await (await owner('/api/media')).json();
  assert.equal(items[0].title, 'Old backup');
  assert.equal(items[0].collectionId, null);
  assert.equal(items[0].description, '');
  assert.equal(items[0].favourite, false);
  const { id: collectionId } = await (await post(owner, '/api/collections', { name: 'After backup' })).json();
  const route = '/api/media/' + id;
  assert.equal((await owner(route, { method: 'PATCH', body: { collectionId, description: 'Added later', favourite: true } })).status, 200);
  assert.equal((await owner(route, { method: 'DELETE' })).status, 200);
  await restored.stop();
  assert.equal(await restoreBackup(restoreDir, backupDir), 1);
  const reopened = await ownerClient(await start(restoreDir));
  const recovered = (await (await reopened('/api/media')).json()).items[0];
  assert.equal(recovered.collectionId, collectionId);
  assert.equal(recovered.description, 'Added later');
  assert.equal(recovered.favourite, true);
});

test('the local shell and its scripts are available without cloud credentials', async () => {
  const browser = (await start(await workspace())).client();
  const shell = await browser('/');
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /Stillroom/);
  assert.equal((await browser('/app.js')).status, 200);
  const galleryModule = await browser('/gallery.mjs');
  assert.equal(galleryModule.status, 200);
  assert.match(galleryModule.headers.get('content-type'), /javascript/);
  assert.equal((await browser('/.data/catalog.sqlite')).status, 404);
});

const jpeg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(40, 1)]);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(80, 3)]);
async function ready(owner, changes, bytes = png) {
  const upload = await openUpload(owner, { ...changes, size: bytes.length });
  for (let offset = 0; offset < bytes.length; offset += 32) {
    assert.equal((await owner('/api/uploads/' + upload.id + '?offset=' + offset, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes.subarray(offset, offset + 32) })).status, 200);
  }
  assert.equal((await post(owner, '/api/uploads/' + upload.id + '/finish')).status, 200);
  return upload.id;
}
const library = async client => (await client('/api/library')).json();

test('watch positions and Watch later belong to each person', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const id = await ready(owner);
  const guest = app.client();
  assert.equal((await redeem(guest, await invite(owner, 'guest@example.test'))).status, 200);
  assert.equal((await post(guest, '/api/progress', { id, position: 42.5, done: false })).status, 200);
  assert.equal((await post(guest, '/api/later', { id, on: true })).status, 200);
  const [mine, theirs] = [(await library(owner)).items[0], (await library(guest)).items[0]];
  assert.deepEqual([mine.position, mine.later, mine.watched], [0, null, null]);
  assert.equal(theirs.position, 42.5);
  assert.ok(theirs.later && theirs.watched);
  assert.equal('favourite' in theirs, false);
  assert.equal((await post(guest, '/api/progress', { id, position: -1, done: false })).status, 400);
  assert.equal((await post(guest, '/api/history/clear', {})).status, 200);
  assert.equal((await library(guest)).items[0].position, 0);
});

test('only the owner arranges the library, and playlists keep their order', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const ids = [await ready(owner), await ready(owner, { name: 'b.png', fingerprint: 'b'.repeat(64) }), await ready(owner, { name: 'c.png', fingerprint: 'c'.repeat(64) })];
  const created = await post(owner, '/api/playlists', { name: 'Evening', items: [ids[2], ids[0]] });
  assert.equal(created.status, 201);
  const list = await created.json();
  assert.deepEqual(list.items, [ids[2], ids[0]]);
  const moved = await owner('/api/playlists/' + list.id, { method: 'PATCH', body: { items: [ids[0], ids[1], ids[2]] } });
  assert.deepEqual((await moved.json()).items, ids);
  assert.equal((await post(owner, '/api/playlists', { name: 'evening' })).status, 409);
  const collection = await (await post(owner, '/api/collections', { name: 'Trip' })).json();
  assert.equal((await post(owner, '/api/bulk', { ids: ids.slice(0, 2), collectionId: collection.id })).status, 200);
  assert.equal((await library(owner)).items.filter(item => item.collectionId === collection.id).length, 2);
  assert.equal((await owner('/api/collections/' + collection.id, { method: 'DELETE' })).status, 200);
  assert.equal((await post(owner, '/api/bulk', { ids: [ids[1]], trash: true })).status, 200);
  const after = await library(owner);
  assert.equal(after.items.length, 2);
  assert.deepEqual(after.playlists[0].items, [ids[0], ids[2]]);
  const guest = app.client();
  await redeem(guest, await invite(owner, 'guest@example.test'));
  for (const [path, method, body] of [['/api/playlists', 'POST', { name: 'x' }], ['/api/bulk', 'POST', { ids, trash: true }], ['/api/playlists/' + list.id, 'DELETE'], ['/api/collections/' + collection.id, 'DELETE']]) {
    assert.equal((await guest(path, { method, body })).status, 403);
  }
});

test('previews are private, limited in size and removed with their original', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const id = await ready(owner);
  const put = (client, body, query = 'kind=poster&width=10&height=20&duration=3.5') => client('/api/media/' + id + '/preview?' + query, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body });
  assert.equal((await put(owner, png)).status, 415);
  assert.equal((await put(owner, Buffer.alloc(700 * 1024, 255))).status, 413);
  assert.equal((await put(owner, jpeg, 'kind=other')).status, 400);
  assert.equal((await put(owner, jpeg)).status, 200);
  const [item] = (await library(owner)).items;
  assert.deepEqual([item.width, item.height, item.duration, Boolean(item.poster), item.board], [10, 20, 3.5, true, null]);
  assert.equal((await owner('/api/media/' + id + '/preview?kind=poster')).status, 200);
  assert.equal((await app.client()('/api/media/' + id + '/preview?kind=poster')).status, 401);
  await owner('/api/media/' + id, { method: 'DELETE' });
  assert.equal((await owner('/api/media/' + id + '/preview?kind=poster')).status, 404);
  assert.equal((await owner('/api/media/' + id + '/purge', { method: 'DELETE' })).status, 200);
});

test('a smooth version is made by the owner, played by members and removed with its original', async () => {
  const app = await start(await workspace());
  const owner = await ownerClient(app);
  const guest = app.client();
  await redeem(guest, await invite(owner, 'guest@example.test'));
  const id = await ready(owner, { name: 'heavy.mp4', mime: 'video/mp4' }, mp4);
  const base = '/api/media/' + id;
  const copy = Buffer.concat([mp4, Buffer.alloc(500, 7)]);
  const part = (client, body, number = 1) => client(base + '/smooth?part=' + number + '&upload=x', { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body });
  const early = (await (await owner(base + '/link')).json()).url;
  assert.equal((await owner(early + (early.includes('?') ? '&' : '?') + 'q=smooth')).status, 404);
  assert.equal((await guest(base + '/smooth', { method: 'POST', body: { size: copy.length } })).status, 403);
  assert.equal((await part(guest, copy)).status, 403);
  assert.equal((await owner(base + '/smooth', { method: 'POST', body: { size: copy.length } })).status, 200);
  assert.equal((await part(owner, png)).status, 415);
  assert.equal((await part(owner, copy.subarray(0, 300))).status, 200);
  assert.equal((await part(owner, copy.subarray(300), 2)).status, 200);
  assert.equal((await owner(base + '/smooth/finish', { method: 'POST', body: { upload: id, etags: ['1', '2'], size: copy.length + 1 } })).status, 400);
  assert.equal((await owner(base + '/smooth/finish', { method: 'POST', body: { upload: id, etags: ['1', '2'], size: copy.length } })).status, 200);
  assert.ok((await library(guest)).items[0].smooth > 0);
  const { url } = await (await guest(base + '/link')).json();
  const smoothUrl = url + (url.includes('?') ? '&' : '?') + 'q=smooth';
  const range = await guest(smoothUrl, { headers: { range: 'bytes=0-9' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 0-9/' + copy.length);
  assert.equal((await guest(url)).headers.get('content-length'), String(mp4.length));
  assert.equal((await app.client()(smoothUrl)).status, 401);
  await owner(base, { method: 'DELETE' });
  assert.equal((await guest(smoothUrl)).status, 404);
  assert.equal((await owner(base + '/purge', { method: 'DELETE' })).status, 200);
});

test('a TV signs in with a short code that works once and expires', async () => {
  let time = Date.now();
  const app = await start(await workspace(), () => time);
  const owner = await ownerClient(app);
  const tv = app.client();
  const started = await (await post(tv, '/api/pair')).json();
  assert.match(started.code, /^[BCDFGHJKLMNPQRSTVWXZ2-9]{8}$/);
  assert.deepEqual(await (await post(tv, '/api/pair/claim', { device: started.device })).json(), { pending: true });
  assert.equal((await post(app.client(), '/api/pair/approve', { code: started.code })).status, 401);
  assert.equal((await post(owner, '/api/pair/approve', { code: 'WRONGCOD' })).status, 404);
  assert.equal((await post(owner, '/api/pair/approve', { code: started.code.slice(0, 4).toLowerCase() + '-' + started.code.slice(4) })).status, 200);
  const claimed = await post(tv, '/api/pair/claim', { device: started.device });
  assert.equal((await claimed.json()).user.email, ownerEmail);
  assert.match(claimed.headers.get('set-cookie'), /Max-Age=2592000/);
  assert.equal((await post(app.client(), '/api/pair/claim', { device: started.device })).status, 404);
  const late = await (await post(app.client(), '/api/pair')).json();
  time += 11 * 60 * 1000;
  assert.equal((await post(owner, '/api/pair/approve', { code: late.code })).status, 404);
});

test('a remembered device stays signed in while it is used, other sessions end after a week', async () => {
  let time = Date.now();
  const app = await start(await workspace(), () => time);
  const short = await ownerClient(app);
  const kept = app.client();
  assert.equal((await post(kept, '/api/auth/login', { email: ownerEmail, password, remember: true })).status, 200);
  for (let week = 0; week < 6; week++) {
    time += 8 * 24 * 60 * 60 * 1000;
    assert.equal((await kept('/api/library')).status, 200);
  }
  assert.equal((await short('/api/library')).status, 401);
  time += 31 * 24 * 60 * 60 * 1000;
  assert.equal((await kept('/api/library')).status, 401);
});
