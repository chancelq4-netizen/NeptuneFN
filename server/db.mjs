import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');

let driver = 'sqlite';
let pool = null;
let sqlDb = null;
let sqlJsModule = null;
let dbFile = null;
let saveTimer = null;
let dirty = false;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  discord_id TEXT,
  username TEXT,
  display_name TEXT,
  avatar TEXT,
  email TEXT,
  created_at TEXT,
  last_login_at TEXT,
  last_seen_at TEXT,
  banned INTEGER DEFAULT 0,
  ban_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discord ON users(discord_id);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TEXT,
  expires_at TEXT,
  ip TEXT,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS staff (
  user_id TEXT PRIMARY KEY,
  role TEXT,
  suspended INTEGER DEFAULT 0,
  added_at TEXT,
  added_by TEXT,
  tickets_handled INTEGER DEFAULT 0,
  last_activity_at TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  slug TEXT,
  name TEXT,
  tagline TEXT,
  description TEXT,
  category TEXT,
  price_cents INTEGER DEFAULT 0,
  currency TEXT DEFAULT 'EUR',
  stripe_price_id TEXT,
  image_url TEXT,
  gallery TEXT,
  video_url TEXT,
  model3d_url TEXT,
  version TEXT,
  install_instructions TEXT,
  compatibility TEXT,
  download_url TEXT,
  license_count INTEGER DEFAULT 0,
  license_duration_days INTEGER DEFAULT 30,
  max_activations INTEGER DEFAULT 1,
  active INTEGER DEFAULT 1,
  featured INTEGER DEFAULT 0,
  badge TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  ref TEXT,
  user_id TEXT,
  product_id TEXT,
  quantity INTEGER DEFAULT 1,
  amount_cents INTEGER DEFAULT 0,
  currency TEXT DEFAULT 'EUR',
  provider TEXT,
  stripe_session_id TEXT,
  stripe_payment_intent TEXT,
  status TEXT,
  created_at TEXT,
  paid_at TEXT
);
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  code TEXT,
  product_id TEXT,
  user_id TEXT,
  order_id TEXT,
  created_at TEXT,
  expires_at TEXT,
  status TEXT,
  machine_id TEXT,
  max_activations INTEGER DEFAULT 1,
  activations_count INTEGER DEFAULT 0,
  last_validated_at TEXT,
  revoked_at TEXT,
  revoked_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_code ON licenses(code);
CREATE TABLE IF NOT EXISTS license_events (
  id TEXT PRIMARY KEY,
  license_id TEXT,
  type TEXT,
  detail TEXT,
  machine_id TEXT,
  ip TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS activations (
  id TEXT PRIMARY KEY,
  license_id TEXT,
  machine_id TEXT,
  active INTEGER DEFAULT 1,
  activated_at TEXT,
  deactivated_at TEXT,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  ref TEXT,
  user_id TEXT,
  subject TEXT,
  category TEXT,
  status TEXT,
  priority TEXT,
  product_id TEXT,
  order_ref TEXT,
  assigned_to TEXT,
  created_at TEXT,
  updated_at TEXT,
  closed_at TEXT,
  last_message_at TEXT,
  last_author TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_ref ON tickets(ref);
CREATE TABLE IF NOT EXISTS ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT,
  author_id TEXT,
  author_role TEXT,
  kind TEXT,
  body TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS ticket_attachments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT,
  message_id TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  content TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  label TEXT,
  prefix TEXT,
  key_hash TEXT,
  key_cipher TEXT,
  key_iv TEXT,
  key_tag TEXT,
  revealed INTEGER DEFAULT 0,
  status TEXT,
  created_at TEXT,
  created_by TEXT,
  last_used_at TEXT,
  request_count INTEGER DEFAULT 0,
  revoked_at TEXT,
  expires_at TEXT,
  rotated_from TEXT
);
CREATE TABLE IF NOT EXISTS api_calls (
  id TEXT PRIMARY KEY,
  key_id TEXT,
  method TEXT,
  path TEXT,
  status INTEGER,
  license_code TEXT,
  ip TEXT,
  duration_ms INTEGER,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS admin_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT,
  admin_label TEXT,
  action TEXT,
  target_type TEXT,
  target_id TEXT,
  target_label TEXT,
  old_value TEXT,
  new_value TEXT,
  ip TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS bans (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  user_label TEXT,
  reason TEXT,
  expires_at TEXT,
  active INTEGER DEFAULT 1,
  banned_by TEXT,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  audience TEXT,
  kind TEXT,
  title TEXT,
  body TEXT,
  link TEXT,
  created_at TEXT,
  read_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS admin_credentials (
  user_id TEXT PRIMARY KEY,
  email TEXT,
  password_hash TEXT,
  password_salt TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS product_photos (
  id TEXT PRIMARY KEY,
  product_id TEXT,
  filename TEXT,
  data_url TEXT,
  position INTEGER DEFAULT 0,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS code_pool (
  id TEXT PRIMARY KEY,
  product_id TEXT,
  code TEXT,
  status TEXT DEFAULT 'available',
  source TEXT,
  order_id TEXT,
  user_id TEXT,
  used_by TEXT,
  created_at TEXT,
  used_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_code_pool_code ON code_pool(code);
CREATE INDEX IF NOT EXISTS idx_code_pool_product ON code_pool(product_id, status);
`;

function toPgPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${(i += 1)}`);
}

const clean = (params) => (params || []).map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));

function markDirty() {
  if (driver !== 'sqlite') return;
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSqlite().catch(() => {});
  }, 300);
  saveTimer.unref?.();
}

export async function flushSqlite() {
  if (driver !== 'sqlite' || !sqlDb || !dbFile || !dirty) return;
  dirty = false;
  const data = Buffer.from(sqlDb.export());
  const tmp = `${dbFile}.${process.pid}.tmp`;
  await fs.promises.mkdir(path.dirname(dbFile), { recursive: true });
  await fs.promises.writeFile(tmp, data);
  await fs.promises.rename(tmp, dbFile);
}

export async function initDb() {
  if (process.env.DATABASE_URL) {
    const pg = (await import('pg')).default;
    let connectionString = process.env.DATABASE_URL;
    const ca = process.env.SUPABASE_DB_CA_CERT;
    if (ca) connectionString = connectionString.replace(/([?&])sslmode=[^&]*&?/gi, '$1').replace(/[?&]+$/, '');
    pool = new pg.Pool({
      connectionString,
      max: 5,
      ssl: ca ? { ca, rejectUnauthorized: true } : undefined,
    });
    driver = 'postgres';
    await pool.query(SCHEMA);
    return dbInfo();
  }

  const initSqlJs = (await import('sql.js')).default;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const wasmDir = path.join(here, '..', 'node_modules', 'sql.js', 'dist');
  sqlJsModule = await initSqlJs({ locateFile: (file) => path.join(wasmDir, file) });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  dbFile = path.join(DATA_DIR, 'neptunefn.sqlite');
  if (fs.existsSync(dbFile)) {
    sqlDb = new sqlJsModule.Database(fs.readFileSync(dbFile));
  } else {
    sqlDb = new sqlJsModule.Database();
  }
  sqlDb.exec(SCHEMA);
  driver = 'sqlite';
  await flushSqlite().catch(() => {});
  dirty = true;
  await flushSqlite().catch(() => {});
  return dbInfo();
}

export function dbInfo() {
  return { driver, persistent: driver === 'postgres', file: dbFile };
}

export async function closeDb() {
  if (driver === 'postgres' && pool) await pool.end();
  if (driver === 'sqlite') await flushSqlite();
}

export async function all(sql, params = []) {
  const cleanParams = clean(params);
  if (driver === 'postgres') {
    const res = await pool.query(toPgPlaceholders(sql), cleanParams);
    return res.rows;
  }
  const stmt = sqlDb.prepare(sql);
  try {
    stmt.bind(cleanParams);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

export async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0] || null;
}

export async function run(sql, params = []) {
  const cleanParams = clean(params);
  if (driver === 'postgres') {
    const res = await pool.query(toPgPlaceholders(sql), cleanParams);
    return { changes: res.rowCount ?? 0 };
  }
  sqlDb.run(sql, cleanParams);
  const changes = sqlDb.getRowsModified();
  markDirty();
  return { changes };
}

export async function insert(table, row) {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const placeholders = keys.map(() => '?').join(',');
  await run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${placeholders})`, keys.map((k) => row[k]));
  return row;
}

export async function upsert(table, keyColumn, row) {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined && k !== keyColumn);
  const setSql = keys.map((k) => `${k} = ?`).join(',');
  const res = await run(
    `UPDATE ${table} SET ${setSql} WHERE ${keyColumn} = ?`,
    [...keys.map((k) => row[k]), row[keyColumn]],
  );
  if (res.changes === 0) await insert(table, row);
  return row;
}

/** Transaction simple : fn reçoit un objet requêteur partageant la connexion. */
export async function withTx(fn) {
  if (driver === 'postgres') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const q = {
        all: async (sql, params = []) => (await client.query(toPgPlaceholders(sql), clean(params))).rows,
        get: async (sql, params = []) => (await client.query(toPgPlaceholders(sql), clean(params))).rows[0] || null,
        run: async (sql, params = []) => {
          const res = await client.query(toPgPlaceholders(sql), clean(params));
          return { changes: res.rowCount ?? 0 };
        },
      };
      const result = await fn(q);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  return fn({ all, get, run });
}

// ---- Réglages applicatifs (table settings) ----
export async function getSetting(key, fallback = null) {
  const row = await get('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

export async function setSetting(key, value, updatedBy = null) {
  const payload = JSON.stringify(value);
  const existing = await get('SELECT key FROM settings WHERE key = ?', [key]);
  if (existing) {
    await run('UPDATE settings SET value = ?, updated_at = ?, updated_by = ? WHERE key = ?', [payload, new Date().toISOString(), updatedBy, key]);
  } else {
    await run('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)', [key, payload, new Date().toISOString(), updatedBy]);
  }
  return value;
}
