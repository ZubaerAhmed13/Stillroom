import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './access.mjs';
import { atomic, listCollections } from './catalog.mjs';
import { HttpError } from './http.mjs';
import { hasMediaSignature } from './media-format.mjs';
import { collectionName, describe, MEDIA_ID } from './media.mjs';

export const PAIR_DURATION = 10 * 60 * 1000;
export const PLAYLIST_LIMIT = 400;
const alphabet = 'BCDFGHJKLMNPQRSTVWXZ23456789';

export function pairCode(bytes = randomBytes(64)) {
  let code = '';
  for (const byte of bytes) {
    if (byte < 252 && code.length < 8) code += alphabet[byte % 28];
  }
  return code;
}

export const cleanCode = value => typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';

function idList(value, limit) {
  if (!Array.isArray(value) || value.length > limit || value.some(id => typeof id !== 'string' || !MEDIA_ID.test(id))) {
    throw new HttpError(400, 'Choose up to ' + limit + ' library items.');
  }
  return [...new Set(value)];
}

export async function openLibrary(db, media, { dataDir, now }) {
  const directory = join(dataDir, 'previews');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const pathFor = (id, kind) => join(directory, id + '.' + kind);

  function ready(id) {
    const item = typeof id === 'string' && MEDIA_ID.test(id) &&
      db.prepare("SELECT * FROM media WHERE id = ? AND status = 'ready'").get(id);
    if (!item) throw new HttpError(404, 'Media item not found.');
    return item;
  }

  function playlist(id) {
    const row = db.prepare('SELECT id, name FROM playlists WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'Playlist not found.');
    return { ...row, items: db.prepare(`SELECT p.media_id FROM playlist_items p JOIN media m ON m.id = p.media_id
      WHERE p.playlist_id = ? AND m.status = 'ready' ORDER BY p.position`).all(id).map(entry => entry.media_id) };
  }

  return {
    home(user) {
      const rows = db.prepare(`SELECT m.*, w.position, w.done, w.watched, w.later FROM media m
        LEFT JOIN member_media w ON w.media_id = m.id AND w.email = ?
        WHERE m.status = 'ready' ORDER BY m.created DESC, m.id DESC`).all(user.email);
      return {
        items: rows.map(row => ({
          ...describe(row, user.role === 'owner'),
          smooth: row.smooth_at, duration: row.duration, width: row.width, height: row.height, poster: row.poster_at, board: row.board_at,
          position: row.position || 0, done: Boolean(row.done), watched: row.watched, later: row.later
        })),
        collections: listCollections(db),
        playlists: db.prepare('SELECT id FROM playlists ORDER BY name').all().map(({ id }) => playlist(id))
      };
    },
    progress(user, body) {
      const { id } = ready(body.id);
      const { position, done } = body;
      if (typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > 1e6 || typeof done !== 'boolean') {
        throw new HttpError(400, 'Invalid watch position.');
      }
      db.prepare(`INSERT INTO member_media (email, media_id, position, done, watched) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email, media_id) DO UPDATE SET position = excluded.position, done = excluded.done, watched = excluded.watched`)
        .run(user.email, id, position, Number(done), now());
      return {};
    },
    forget(user, body) {
      if (body.id !== undefined && (typeof body.id !== 'string' || !MEDIA_ID.test(body.id))) throw new HttpError(400, 'Choose a library item.');
      db.prepare('UPDATE member_media SET position = 0, done = 0, watched = NULL WHERE email = ? AND (? IS NULL OR media_id = ?)')
        .run(user.email, body.id ?? null, body.id ?? null);
      return {};
    },
    later(user, body) {
      if (typeof body.on !== 'boolean') throw new HttpError(400, 'Invalid Watch later setting.');
      const { id } = ready(body.id);
      const later = body.on ? now() : null;
      db.prepare(`INSERT INTO member_media (email, media_id, later) VALUES (?, ?, ?)
        ON CONFLICT(email, media_id) DO UPDATE SET later = excluded.later`).run(user.email, id, later);
      return { later };
    },
    savePlaylist(body, id) {
      const name = body.name === undefined && id ? undefined : collectionName(body.name);
      const items = body.items === undefined ? undefined : idList(body.items, PLAYLIST_LIMIT);
      return atomic(db, () => {
        if (id) playlist(id);
        if (name !== undefined) {
          const other = db.prepare('SELECT id FROM playlists WHERE name = ?').get(name);
          if (other && other.id !== id) throw new HttpError(409, 'A playlist already has that name.');
        }
        if (!id) {
          id = randomUUID();
          db.prepare('INSERT INTO playlists (id, name, created) VALUES (?, ?, ?)').run(id, name, now());
        } else if (name !== undefined) db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name, id);
        if (items) {
          db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(id);
          const add = db.prepare("INSERT INTO playlist_items (playlist_id, media_id, position) SELECT ?, id, ? FROM media WHERE id = ? AND status IN ('ready', 'trashed')");
          items.forEach((item, position) => add.run(id, position, item));
        }
        return playlist(id);
      });
    },
    removePlaylist(id) {
      if (!db.prepare('DELETE FROM playlists WHERE id = ?').run(id).changes) throw new HttpError(404, 'Playlist not found.');
      return {};
    },
    removeCollection(id) {
      if (!db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes) throw new HttpError(404, 'Collection not found.');
      return {};
    },
    async bulk(body) {
      const ids = idList(body.ids, 200);
      if (body.trash === true) {
        for (const id of ids) await media.move(id, 'ready', 'trashed');
      } else {
        const changes = {};
        if (body.collectionId !== undefined) changes.collectionId = body.collectionId;
        if (body.favourite !== undefined) changes.favourite = body.favourite;
        if (!Object.keys(changes).length) throw new HttpError(400, 'Choose what to change.');
        for (const id of ids) media.edit(id, changes);
      }
      return { changed: ids.length };
    },
    async savePreview(id, { kind, duration, width, height }, bytes) {
      ready(id);
      if (!hasMediaSignature(bytes, 'image/jpeg')) throw new HttpError(415, 'Previews must be JPG images.');
      await writeFile(pathFor(id, kind), bytes, { mode: 0o600 });
      const at = now();
      db.prepare(`UPDATE media SET ${kind === 'poster' ? 'poster_at' : 'board_at'} = ?, duration = COALESCE(?, duration),
        width = COALESCE(?, width), height = COALESCE(?, height) WHERE id = ?`).run(at, duration, width, height, id);
      return { version: at };
    },
    async preview(id, kind) {
      ready(id);
      try { return await readFile(pathFor(id, kind)); }
      catch (error) {
        if (error.code === 'ENOENT') throw new HttpError(404, 'This preview is not ready yet.');
        throw error;
      }
    },
    async beginSmooth(id, size) {
      if (!ready(id).mime.startsWith('video/') || !Number.isSafeInteger(size) || size < 1 || size > 2e9) throw new HttpError(400, 'Invalid video version.');
      await rm(pathFor(id, 'part'), { force: true });
      return { upload: id, chunkSize: 8 * 1024 * 1024 };
    },
    async smoothPart(id, part, bytes) {
      ready(id);
      if (part === 1 && !hasMediaSignature(bytes, 'video/mp4')) throw new HttpError(415, 'The smooth version must be an MP4 video.');
      await appendFile(pathFor(id, 'part'), bytes, { mode: 0o600 });
      return { etag: String(part) };
    },
    async finishSmooth(id, size) {
      ready(id);
      if ((await stat(pathFor(id, 'part'))).size !== size) throw new HttpError(400, 'The smooth version could not be verified.');
      await rename(pathFor(id, 'part'), pathFor(id, 'smooth'));
      const smooth = now();
      db.prepare('UPDATE media SET smooth_at = ?, smooth_bytes = ? WHERE id = ?').run(smooth, size, id);
      return { smooth };
    },
    smoothCopy(id) {
      const row = ready(id);
      if (!row.smooth_at) throw new HttpError(404, 'This version is not ready yet.');
      return { size: row.smooth_bytes, read: range => createReadStream(pathFor(id, 'smooth'), range) };
    },
    async discardPreviews(id) {
      await Promise.all(['poster', 'board', 'smooth', 'part'].map(kind => rm(pathFor(id, kind), { force: true })));
    },
    pairStart() {
      const code = pairCode();
      const device = randomBytes(32).toString('base64url');
      const expires = now() + PAIR_DURATION;
      db.prepare('DELETE FROM pairings WHERE expires <= ?').run(now());
      db.prepare('INSERT INTO pairings (code, device, expires) VALUES (?, ?, ?)').run(digest(code), digest(device), expires);
      return { code, device, expires };
    },
    pairApprove(user, body) {
      const changed = db.prepare('UPDATE pairings SET email = ? WHERE code = ? AND email IS NULL AND expires > ?')
        .run(user.email, digest(cleanCode(body.code)), now()).changes;
      if (!changed) throw new HttpError(404, 'That code is not valid. Check the code on your TV.');
      return {};
    },
    pairClaim(body) {
      if (typeof body.device !== 'string') throw new HttpError(400, 'Invalid request.');
      const row = db.prepare('SELECT code, email FROM pairings WHERE device = ? AND expires > ?').get(digest(body.device), now());
      if (!row) throw new HttpError(404, 'This code has expired.');
      if (row.email) db.prepare('DELETE FROM pairings WHERE code = ?').run(row.code);
      return row.email;
    }
  };
}
