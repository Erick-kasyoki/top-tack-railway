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

// Additive, idempotent upgrades so databases created by older versions get the channel (social / marketplace / email) tables.
function migrate(db) {
  let changed = false;
  const has = (t, col) => { const r = db.exec(`PRAGMA table_info(${t})`); return !!r[0] && r[0].values.some(v => v[1] === col); };
  const run = sql => { db.exec(sql); changed = true; };
  if (!has('orders', 'source')) run("ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'website'");
  if (!has('orders', 'ext_ref')) run("ALTER TABLE orders ADD COLUMN ext_ref TEXT NOT NULL DEFAULT ''");
  const t = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
  const names = new Set(t[0] ? t[0].values.map(v => v[0]) : []);
  if (!names.has('channel_messages')) run("CREATE TABLE channel_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT NOT NULL,ext_id TEXT NOT NULL DEFAULT '',sender_id TEXT NOT NULL DEFAULT '',sender_name TEXT NOT NULL DEFAULT '',sender_contact TEXT NOT NULL DEFAULT '',post_ext_id TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL DEFAULT 'message',body TEXT NOT NULL DEFAULT '',order_id INT,status TEXT NOT NULL DEFAULT 'new',created_at TEXT NOT NULL DEFAULT (datetime('now')));CREATE UNIQUE INDEX channel_messages_uq ON channel_messages(channel,ext_id) WHERE ext_id<>'';CREATE INDEX channel_messages_st ON channel_messages(status)");
  if (!names.has('channel_posts')) run("CREATE TABLE channel_posts(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT NOT NULL,ext_id TEXT NOT NULL DEFAULT '',permalink TEXT NOT NULL DEFAULT '',caption TEXT NOT NULL DEFAULT '',media_url TEXT NOT NULL DEFAULT '',product_id INT REFERENCES products(id) ON DELETE SET NULL,posted_at TEXT,visible BOOLEAN NOT NULL DEFAULT true,created_at TEXT NOT NULL DEFAULT (datetime('now')));CREATE UNIQUE INDEX channel_posts_uq ON channel_posts(channel,ext_id) WHERE ext_id<>''");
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
  const migrated = migrate(db);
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
