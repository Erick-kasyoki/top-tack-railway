// The database: SQLite (sql.js, runs inside the Node process) saved as one file on disk.
// On Railway, mount a Volume at /data so the file survives deploys and restarts.
import initSqlJs from 'sql.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { SCHEMA } from './schema.mjs';

// Live updates: every saved change that really altered data is announced here; server.mjs pushes it to open browsers (GET /events).
export const bus = new EventEmitter(); bus.setMaxListeners(0);

export const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.resolve('data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'top-tack.sqlite');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let SQL, version = 0, cache = null; // cache = bytes of the file as last read/written by this process
export class Conflict extends Error { constructor() { super('db conflict'); } }

// Adds the order-source column and the inbox table to a database made before they existed. Safe to run on every open.
function upgrade(db) {
  let changed = false;
  const cols = (db.exec('PRAGMA table_info(orders)')[0]?.values || []).map(r => r[1]);
  if (cols.length && !cols.includes('channel')) { db.exec("ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'website'"); changed = true; }
  const has = db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inbox'")[0];
  if (!has) {
    db.exec("CREATE TABLE inbox(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT NOT NULL,ext_id TEXT NOT NULL DEFAULT '',sender TEXT NOT NULL DEFAULT '',sender_name TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL DEFAULT '',subject TEXT NOT NULL DEFAULT '',body TEXT NOT NULL DEFAULT '',order_id INT REFERENCES orders(id) ON DELETE SET NULL,status TEXT NOT NULL DEFAULT 'new',created_at TEXT NOT NULL DEFAULT (datetime('now')));CREATE UNIQUE INDEX inbox_ext_uq ON inbox(channel,ext_id) WHERE ext_id<>'';");
    changed = true;
  }
  if (!db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='posts'")[0]) {
    db.exec("CREATE TABLE posts(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT NOT NULL,caption TEXT NOT NULL DEFAULT '',image TEXT NOT NULL DEFAULT '',url TEXT NOT NULL DEFAULT '',product_id INT REFERENCES products(id) ON DELETE SET NULL,active BOOLEAN NOT NULL DEFAULT true,created_at TEXT NOT NULL DEFAULT (datetime('now')))");
    changed = true;
  }
  return changed;
}

// Loads the database (creates it with the tables and sample products the first time).
export async function openDb() {
  SQL ||= await initSqlJs();
  if (!cache && fs.existsSync(DB_FILE)) cache = fs.readFileSync(DB_FILE);
  let db, fresh = false;
  if (cache) db = new SQL.Database(new Uint8Array(cache));
  else { db = new SQL.Database(); db.exec(SCHEMA); fresh = true; }
  db.exec('PRAGMA foreign_keys=ON');
  const migrated = upgrade(db);
  return { db, etag: version, fresh, migrated };
}

// Saves atomically (temp file + rename). Requests are run one at a time by server.mjs, so conflicts should not happen.
export async function saveDb(c) {
  if (c._etag !== undefined && c._etag !== null && c._etag !== version) throw new Conflict();
  const bytes = Buffer.from(c._db.export());
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, DB_FILE);
  cache = bytes; version++;
  if (c._changed) { c._changed = false; bus.emit('change', version); }
}

// Cookie-signing secret: SESSION_SECRET if set, otherwise a random one kept in the data folder.
let SECRET;
export async function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (SECRET) return SECRET;
  const f = path.join(DATA_DIR, 'session-secret');
  try { SECRET = fs.readFileSync(f, 'utf8').trim(); } catch (e) {}
  if (!SECRET) { SECRET = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, SECRET, { mode: 0o600 }); }
  return SECRET;
}
