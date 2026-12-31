import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export const GUEST_LIMIT = 10;
export const INVITE_DURATION = 7 * 24 * 60 * 60 * 1000;
export const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;
export const KEEP_DURATION = 30 * 24 * 60 * 60 * 1000;

export function openCatalog(directory) {
  const db = new DatabaseSync(join(directory, 'catalog.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner', 'guest'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS single_owner ON users(role) WHERE role = 'owner';
    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      token TEXT UNIQUE,
      status TEXT NOT NULL CHECK(status IN ('pending', 'active', 'revoked')),
      created INTEGER NOT NULL,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_email ON sessions(email);
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL CHECK(size > 0),
      fingerprint TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('uploading', 'ready', 'trashed')),
      created INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS media_status ON media(status, created);
    CREATE INDEX IF NOT EXISTS media_fingerprint ON media(fingerprint);
  `);
  try {
    atomic(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version >= 1) return;
      db.exec(`
        CREATE TABLE collections (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
        ALTER TABLE media ADD COLUMN collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL;
        ALTER TABLE media ADD COLUMN description TEXT NOT NULL DEFAULT '';
        ALTER TABLE media ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0 CHECK(favourite IN (0, 1));
        PRAGMA user_version = 1;
      `);
    });
    atomic(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version >= 2) return;
      db.exec(`
        ALTER TABLE media ADD COLUMN duration REAL;
        ALTER TABLE media ADD COLUMN width INTEGER;
        ALTER TABLE media ADD COLUMN height INTEGER;
        ALTER TABLE media ADD COLUMN poster_at INTEGER;
        ALTER TABLE media ADD COLUMN board_at INTEGER;
        ALTER TABLE sessions ADD COLUMN keep INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE member_media (
          email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
          media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          position REAL NOT NULL DEFAULT 0,
          done INTEGER NOT NULL DEFAULT 0,
          watched INTEGER,
          later INTEGER,
          PRIMARY KEY (email, media_id)
        );
        CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created INTEGER NOT NULL);
        CREATE TABLE playlist_items (
          playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
          media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          position INTEGER NOT NULL,
          PRIMARY KEY (playlist_id, media_id)
        );
        CREATE TABLE pairings (
          code TEXT PRIMARY KEY, device TEXT NOT NULL UNIQUE,
          email TEXT REFERENCES users(email) ON DELETE CASCADE, expires INTEGER NOT NULL
        );
        PRAGMA user_version = 2;
      `);
    });
    atomic(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version >= 3) return;
      db.exec('ALTER TABLE media ADD COLUMN smooth_at INTEGER; ALTER TABLE media ADD COLUMN smooth_bytes INTEGER; PRAGMA user_version = 3;');
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

export function listCollections(db) {
  return db.prepare('SELECT id, name FROM collections ORDER BY name').all();
}

export function atomic(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
