const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Pool } = require('pg');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TREE_W = 1231;
const TREE_H = 1278;
const DATA_DIR = path.join(__dirname, 'data');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://tree:tree_secret@localhost:5432/tree';
const GOD_LOGIN = process.env.GOD_LOGIN || 'admin';
const GOD_PASSWORD = process.env.GOD_PASSWORD || 'secureadmin';
const SESSION_TTL = 12 * 60 * 60 * 1000;

fs.mkdirSync(PHOTOS_DIR, { recursive: true });

const pool = new Pool({ connectionString: DATABASE_URL, max: 10 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------------------- slot layout ---------------------------- */

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateSlots() {
  const rnd = mulberry32(20261231);
  const slots = [];
  const top = 0.17;
  const bottom = 0.93;
  const halfTop = 0.028;
  const halfBottom = 0.42;
  const centerX = 0.5;
  const rows = 8;

  for (let r = 0; r < rows; r++) {
    const y = 0.22 + (0.895 - 0.22) * (r / (rows - 1));
    const t = (y - top) / (bottom - top);
    const half = halfTop + (halfBottom - halfTop) * Math.pow(t, 1.08);
    const d = 74 + 18 * t;
    const usable = 2 * half * TREE_W * 0.99;
    const count = Math.max(1, Math.floor(usable / (d * 1.47)));
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.5 + (rnd() - 0.5) * 0.18 : (i + 0.5) / count;
      const cx = (centerX + (frac - 0.5) * 2 * half * 1.05) * TREE_W + (rnd() - 0.5) * 8;
      const cy = y * TREE_H + (rnd() - 0.5) * 10;
      const size = d * (0.92 + rnd() * 0.16);
      slots.push({
        cx: Math.round(cx * 10) / 10,
        cy: Math.round(cy * 10) / 10,
        d: Math.round(size * 10) / 10,
      });
    }
  }
  return slots;
}

const SLOTS = generateSlots();

function slotForIndex(index) {
  const base = SLOTS[index % SLOTS.length];
  const wave = Math.floor(index / SLOTS.length);
  if (wave === 0) return base;
  const scale = Math.max(0.42, 1 / (1 + 0.42 * wave));
  const angle = (index * 2.399963) % (Math.PI * 2);
  const radius = base.d * 0.3 * Math.min(wave, 3);
  return {
    cx: Math.round((base.cx + Math.cos(angle) * radius) * 10) / 10,
    cy: Math.round((base.cy + Math.sin(angle) * radius * 0.85) * 10) / 10,
    d: Math.round(base.d * scale * 10) / 10,
  };
}

/* ------------------------------- helpers ------------------------------ */

const RESERVED_SLUGS = new Set([
  'santa', 'god', 'admin', 'api', 'ws', 'photos', 'photo', 'assets', 'static',
  'tree.png', 'favicon.ico', 'login', 'logout', 'healthz', 'public', 'private',
]);

function genHexSlug(length = 12) {
  return crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

function isValidSlug(slug) {
  return /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug) && !RESERVED_SLUGS.has(slug);
}

async function slugTaken(slug, excludeId = null) {
  const r = excludeId
    ? await pool.query('SELECT 1 FROM trees WHERE slug=$1 AND id<>$2', [slug, excludeId])
    : await pool.query('SELECT 1 FROM trees WHERE slug=$1', [slug]);
  return r.rowCount > 0;
}

async function uniqueSlug() {
  for (;;) {
    const candidate = genHexSlug(12);
    if (!RESERVED_SLUGS.has(candidate) && !(await slugTaken(candidate))) return candidate;
  }
}

const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genPassword(length = 12) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  return out;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getLanIp() {
  const os = require('os');
  const nets = os.networkInterfaces();
  let fallback = null;
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      if (net.address.startsWith('169.254.')) continue;
      if (name.startsWith('bridge') || name.startsWith('utun') || name.startsWith('llw')) {
        fallback = fallback || net.address;
        continue;
      }
      return net.address;
    }
  }
  return fallback || '127.0.0.1';
}

function publicBaseUrl(req) {
  if (process.env.PUBLIC_URL) {
    let url = process.env.PUBLIC_URL.trim();
    if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
    return url.replace(/\/+$/, '');
  }
  const host = req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host);
  if (host) {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = forwardedProto ? String(forwardedProto).split(',')[0].trim() : (req.protocol || 'http');
    return `${proto}://${host}`;
  }
  const proto = process.env.HTTPS === '1' ? 'https' : 'http';
  return `${proto}://${getLanIp()}:${PORT}`;
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ------------------------------- sessions ----------------------------- */

const godSessions = new Map();
const treeSessions = new Map();

function cleanupSessions() {
  const now = Date.now();
  for (const [t, exp] of godSessions) if (exp < now) godSessions.delete(t);
  for (const [t, rec] of treeSessions) if (rec.expires < now) treeSessions.delete(t);
}
setInterval(cleanupSessions, 10 * 60 * 1000).unref();

function isGod(req) {
  const token = parseCookies(req).god_session;
  if (!token) return false;
  const expires = godSessions.get(token);
  if (!expires) return false;
  if (expires < Date.now()) {
    godSessions.delete(token);
    return false;
  }
  return true;
}

function requireGodPage(req, res, next) {
  if (isGod(req)) return next();
  return res.redirect('/santa/login');
}

function requireGodApi(req, res, next) {
  if (isGod(req)) return next();
  return res.status(401).json({ error: 'unauthorized' });
}

function isTreeAdmin(req, treeId) {
  const token = parseCookies(req).tree_session;
  if (!token) return false;
  const rec = treeSessions.get(token);
  if (!rec) return false;
  if (rec.expires < Date.now()) {
    treeSessions.delete(token);
    return false;
  }
  return rec.treeId === treeId;
}

function requireTreeAdminPage(req, res, next) {
  if (isTreeAdmin(req, req.tree.id)) return next();
  return res.redirect(`/${req.tree.slug}/admin/login`);
}

function requireTreeAdminApi(req, res, next) {
  if (isTreeAdmin(req, req.tree.id)) return next();
  return res.status(401).json({ error: 'unauthorized' });
}

function revokeTreeSessions(treeId) {
  for (const [token, rec] of treeSessions) {
    if (rec.treeId === treeId) treeSessions.delete(token);
  }
}

/* ------------------------------ serializers --------------------------- */

function serializePhoto(row) {
  const idx = row.slot_index;
  const perPage = SLOTS.length;
  const page = Math.floor(idx / perPage);
  const localIndex = idx % perPage;
  return {
    id: row.id,
    url: `/photos/${row.filename}`,
    personName: row.person_name,
    name: row.person_name,
    slotIndex: idx,
    index: idx,
    page,
    pageIndex: page,
    localIndex,
    slot: slotForIndex(localIndex),
    createdAt: new Date(row.created_at).getTime(),
    wishCount: row.wish_count != null ? Number(row.wish_count) : 0,
  };
}

function serializeWish(row) {
  return {
    id: row.id,
    author: row.author,
    message: row.message,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function serializeTree(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    adminPassword: row.admin_password,
    showQr: row.show_qr !== false,
    createdAt: new Date(row.created_at).getTime(),
    photoCount: row.photo_count != null ? Number(row.photo_count) : 0,
    wishCount: row.wish_count != null ? Number(row.wish_count) : 0,
  };
}

async function getPhotos(treeId) {
  const r = await pool.query(
    `SELECT p.*, (SELECT COUNT(*) FROM wishes w WHERE w.photo_id = p.id) AS wish_count
       FROM photos p
      WHERE p.tree_id = $1
      ORDER BY p.created_at ASC, p.id ASC`,
    [treeId]
  );
  return r.rows;
}

async function nextSlotIndex(treeId) {
  const r = await pool.query('SELECT slot_index FROM photos WHERE tree_id = $1', [treeId]);
  const used = new Set(r.rows.map((x) => x.slot_index));
  let i = 0;
  while (used.has(i)) i++;
  return i;
}

async function deletePhoto(treeId, photoId) {
  const r = await pool.query(
    'DELETE FROM photos WHERE id = $1 AND tree_id = $2 RETURNING filename',
    [photoId, treeId]
  );
  if (!r.rowCount) return false;
  try {
    fs.unlinkSync(path.join(PHOTOS_DIR, path.basename(r.rows[0].filename)));
  } catch (_) {}
  broadcast(treeId, { type: 'remove', id: photoId });
  return true;
}

async function resetTreePhotos(treeId) {
  const r = await pool.query('SELECT filename FROM photos WHERE tree_id = $1', [treeId]);
  for (const row of r.rows) {
    try {
      fs.unlinkSync(path.join(PHOTOS_DIR, path.basename(row.filename)));
    } catch (_) {}
  }
  await pool.query('DELETE FROM photos WHERE tree_id = $1', [treeId]);
  broadcast(treeId, { type: 'reset' });
}

/* ------------------------------- database ----------------------------- */

async function initDb() {
  let lastErr;
  for (let attempt = 0; attempt < 45; attempt++) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS trees (
          id SERIAL PRIMARY KEY,
          slug TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          admin_password TEXT NOT NULL,
          show_qr BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE trees ADD COLUMN IF NOT EXISTS show_qr BOOLEAN NOT NULL DEFAULT TRUE;
        CREATE TABLE IF NOT EXISTS photos (
          id TEXT PRIMARY KEY,
          tree_id INTEGER NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
          filename TEXT NOT NULL,
          person_name TEXT NOT NULL,
          slot_index INTEGER NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS photos_tree_idx ON photos(tree_id);
        CREATE TABLE IF NOT EXISTS wishes (
          id SERIAL PRIMARY KEY,
          photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
          author TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS wishes_photo_idx ON wishes(photo_id);
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      await sleep(1000);
    }
  }
  if (lastErr) throw lastErr;

  await seedInitialData();
}

async function seedInitialData() {
  const init = await pool.query("SELECT value FROM settings WHERE key = 'initialized'");
  if (init.rowCount > 0) return;

  const slug = await uniqueSlug();
  const name = 'Новогодняя ёлка';
  const password = process.env.DEFAULT_TREE_PASSWORD || genPassword();
  const t = await pool.query(
    'INSERT INTO trees (slug, name, admin_password) VALUES ($1, $2, $3) RETURNING *',
    [slug, name, password]
  );
  const treeId = t.rows[0].id;

  // Import legacy photos (e.g. the 40 demo ornaments baked into the image)
  let imported = 0;
  const stateFile = path.join(DATA_DIR, 'state.json');
  if (fs.existsSync(stateFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const list = Array.isArray(parsed.photos) ? parsed.photos : [];
      let n = 0;
      for (const p of list) {
        if (!p || !p.id || !p.url) continue;
        const filename = path.basename(p.url);
        if (!fs.existsSync(path.join(PHOTOS_DIR, filename))) continue;
        const idx = typeof p.slotIndex === 'number' ? p.slotIndex
          : (typeof p.index === 'number' ? p.index : n);
        const personName = p.personName || p.name || `Гость ${n + 1}`;
        const r = await pool.query(
          `INSERT INTO photos (id, tree_id, filename, person_name, slot_index, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [p.id, treeId, filename, personName, idx, p.createdAt ? new Date(p.createdAt) : new Date()]
        );
        if (r.rowCount) imported++;
        n++;
      }
    } catch (err) {
      console.error('Legacy import failed:', err.message);
    }
  }

  await pool.query("INSERT INTO settings (key, value) VALUES ('initialized', '1') ON CONFLICT (key) DO NOTHING");
  console.log(`\n  Default tree created: /${slug}/  (${imported} photo(s) imported)`);
  console.log(`  Tree admin login: admin / ${password}\n`);
}

/* --------------------------------- ws --------------------------------- */

let app;
const server = http.createServer((req, res) => app(req, res));
const wss = new WebSocketServer({ noServer: true });

function broadcast(treeId, message) {
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.treeId === treeId && client.readyState === 1) client.send(data);
  }
}

server.on('upgrade', async (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    socket.destroy();
    return;
  }
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const slug = url.searchParams.get('tree');
  if (!slug) {
    socket.destroy();
    return;
  }
  try {
    const r = await pool.query('SELECT id FROM trees WHERE slug = $1', [slug]);
    if (!r.rowCount) {
      socket.destroy();
      return;
    }
    const treeId = r.rows[0].id;
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.treeId = treeId;
      wss.emit('connection', ws, req);
    });
  } catch (_) {
    socket.destroy();
  }
});

wss.on('connection', async (ws) => {
  try {
    const rows = await getPhotos(ws.treeId);
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'state', photos: rows.map(serializePhoto) }));
    }
  } catch (_) {}
});

/* -------------------------------- express ----------------------------- */

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: false, limit: '40kb' }));

  function sendPage(res, relPath, replacements) {
    fs.readFile(path.join(__dirname, relPath), 'utf8', (err, html) => {
      if (err) return res.status(500).send('template error');
      let out = html;
      for (const [key, value] of Object.entries(replacements || {})) {
        out = out.split(key).join(value);
      }
      res.type('html').send(out);
    });
  }

  async function loadTree(req, res, next) {
    try {
      const r = await pool.query('SELECT * FROM trees WHERE slug = $1', [req.params.slug]);
      if (!r.rowCount) return res.status(404).send('Ёлка не найдена');
      req.tree = r.rows[0];
      next();
    } catch (err) {
      next(err);
    }
  }

  /* ---------- static & misc (before dynamic /:slug routes) ---------- */

  app.get('/healthz', wrap(async (req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  }));
  app.get('/tree.png', (req, res) => res.sendFile(path.join(__dirname, 'tree.png')));
  app.use('/photos', express.static(PHOTOS_DIR, { maxAge: '1y', immutable: true }));
  app.get('/', (req, res) => res.redirect('/santa'));

  app.use((req, res, next) => {
    if (/\.html?$/i.test(req.path)) return res.status(404).end();
    next();
  });
  app.use(express.static(path.join(__dirname, 'public'), { index: false }));

  /* ---------- god panel ---------- */

  app.get('/santa/login', (req, res) => {
    if (isGod(req)) return res.redirect('/santa');
    sendPage(res, 'private/god-login.html', {});
  });

  app.post('/santa/login', (req, res) => {
    const login = req.body && req.body.login;
    const password = req.body && req.body.password;
    if (typeof login !== 'string' || typeof password !== 'string') {
      return res.redirect('/santa/login?error=1');
    }
    const ok = safeEqual(login, GOD_LOGIN) & safeEqual(password, GOD_PASSWORD);
    if (!ok) return res.redirect('/santa/login?error=1');
    const token = crypto.randomBytes(32).toString('hex');
    godSessions.set(token, Date.now() + SESSION_TTL);
    res.cookie('god_session', token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_TTL });
    res.redirect('/santa');
  });

  app.post('/santa/logout', (req, res) => {
    const token = parseCookies(req).god_session;
    if (token) godSessions.delete(token);
    res.clearCookie('god_session', { path: '/' });
    res.redirect('/santa/login');
  });

  app.get('/santa', requireGodPage, (req, res) => {
    sendPage(res, 'private/god.html', {});
  });

  app.get('/santa/api/trees', requireGodApi, wrap(async (req, res) => {
    const r = await pool.query(
      `SELECT t.*,
              (SELECT COUNT(*) FROM photos p WHERE p.tree_id = t.id) AS photo_count,
              (SELECT COUNT(*) FROM wishes w JOIN photos p ON p.id = w.photo_id WHERE p.tree_id = t.id) AS wish_count
         FROM trees t
        ORDER BY t.created_at DESC, t.id DESC`
    );
    res.json({ trees: r.rows.map(serializeTree) });
  }));

  app.post('/santa/api/trees', requireGodApi, wrap(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ error: 'name_required' });
    if (name.length > 48) return res.status(400).json({ error: 'name_too_long' });
    const slug = await uniqueSlug();
    const password = genPassword();
    const r = await pool.query(
      'INSERT INTO trees (slug, name, admin_password) VALUES ($1, $2, $3) RETURNING *',
      [slug, name, password]
    );
    res.status(201).json({ tree: serializeTree(r.rows[0]) });
  }));

  app.put('/santa/api/trees/:id', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT * FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    const existing = cur.rows[0];

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'name_required' });
    if (name.length > 48) return res.status(400).json({ error: 'name_too_long' });

    const slug = existing.slug;

    let password = existing.admin_password;
    let passwordChanged = false;
    if (typeof req.body?.adminPassword === 'string' && req.body.adminPassword.trim()) {
      const p = req.body.adminPassword.trim();
      if (p.length < 4 || p.length > 100) return res.status(400).json({ error: 'invalid_password' });
      if (p !== existing.admin_password) {
        password = p;
        passwordChanged = true;
      }
    }

    let showQr = existing.show_qr !== false;
    const qrChanged = typeof req.body?.showQr === 'boolean' && req.body.showQr !== showQr;
    if (typeof req.body?.showQr === 'boolean') showQr = req.body.showQr;

    const upd = await pool.query(
      'UPDATE trees SET name = $1, slug = $2, admin_password = $3, show_qr = $4 WHERE id = $5 RETURNING *',
      [name, slug, password, showQr, id]
    );
    if (passwordChanged) revokeTreeSessions(id);
    if (qrChanged) broadcast(id, { type: 'settings', showQr });
    const counts = await pool.query(
      `SELECT (SELECT COUNT(*) FROM photos WHERE tree_id = $1) AS photo_count,
              (SELECT COUNT(*) FROM wishes w JOIN photos p ON p.id = w.photo_id WHERE p.tree_id = $1) AS wish_count`,
      [id]
    );
    res.json({ tree: serializeTree({ ...upd.rows[0], ...counts.rows[0] }) });
  }));

  app.post('/santa/api/trees/:id/new-slug', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT id FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    const slug = await uniqueSlug();
    const upd = await pool.query('UPDATE trees SET slug = $1 WHERE id = $2 RETURNING *', [slug, id]);
    const counts = await pool.query(
      `SELECT (SELECT COUNT(*) FROM photos WHERE tree_id = $1) AS photo_count,
              (SELECT COUNT(*) FROM wishes w JOIN photos p ON p.id = w.photo_id WHERE p.tree_id = $1) AS wish_count`,
      [id]
    );
    res.json({ tree: serializeTree({ ...upd.rows[0], ...counts.rows[0] }) });
  }));

  app.get('/santa/api/trees/:id/photos', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT id, slug, name FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    const rows = await getPhotos(id);
    res.json({ tree: { id: cur.rows[0].id, slug: cur.rows[0].slug, name: cur.rows[0].name }, photos: rows.map(serializePhoto) });
  }));

  app.post('/santa/api/trees/:id/delete/:photoId', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const ok = await deletePhoto(id, req.params.photoId);
    if (!ok) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true, id: req.params.photoId });
  }));

  app.post('/santa/api/trees/:id/qr', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT * FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    const current = cur.rows[0].show_qr !== false;
    const showQr = typeof req.body?.showQr === 'boolean' ? req.body.showQr : !current;
    const upd = await pool.query('UPDATE trees SET show_qr = $1 WHERE id = $2 RETURNING *', [showQr, id]);
    const counts = await pool.query(
      `SELECT (SELECT COUNT(*) FROM photos WHERE tree_id = $1) AS photo_count,
              (SELECT COUNT(*) FROM wishes w JOIN photos p ON p.id = w.photo_id WHERE p.tree_id = $1) AS wish_count`,
      [id]
    );
    broadcast(id, { type: 'settings', showQr });
    res.json({ tree: serializeTree({ ...upd.rows[0], ...counts.rows[0] }) });
  }));

  app.post('/santa/api/trees/:id/reset', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT id FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    await resetTreePhotos(id);
    res.json({ ok: true });
  }));

  app.delete('/santa/api/trees/:id', requireGodApi, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid_id' });
    const cur = await pool.query('SELECT id FROM trees WHERE id = $1', [id]);
    if (!cur.rowCount) return res.status(404).json({ error: 'not_found' });
    const files = await pool.query('SELECT filename FROM photos WHERE tree_id = $1', [id]);
    await pool.query('DELETE FROM trees WHERE id = $1', [id]);
    for (const row of files.rows) {
      try {
        fs.unlinkSync(path.join(PHOTOS_DIR, path.basename(row.filename)));
      } catch (_) {}
    }
    revokeTreeSessions(id);
    broadcast(id, { type: 'reset' });
    res.json({ ok: true });
  }));

  /* ---------- tree admin ---------- */

  app.get('/:slug/admin/login', loadTree, (req, res) => {
    if (isTreeAdmin(req, req.tree.id)) return res.redirect(`/${req.tree.slug}/admin`);
    sendPage(res, 'private/tree-login.html', {
      __BASE__: `/${req.tree.slug}`,
      __TITLE__: escapeHtml(req.tree.name),
    });
  });

  app.post('/:slug/admin/login', loadTree, (req, res) => {
    const login = req.body && req.body.login;
    const password = req.body && req.body.password;
    if (typeof login !== 'string' || typeof password !== 'string') {
      return res.redirect(`/${req.tree.slug}/admin/login?error=1`);
    }
    const ok = safeEqual(login, 'admin') & safeEqual(password, req.tree.admin_password);
    if (!ok) return res.redirect(`/${req.tree.slug}/admin/login?error=1`);
    const token = crypto.randomBytes(32).toString('hex');
    treeSessions.set(token, { treeId: req.tree.id, expires: Date.now() + SESSION_TTL });
    res.cookie('tree_session', token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_TTL });
    res.redirect(`/${req.tree.slug}/admin`);
  });

  app.post('/:slug/admin/logout', loadTree, (req, res) => {
    const token = parseCookies(req).tree_session;
    if (token) treeSessions.delete(token);
    res.clearCookie('tree_session', { path: '/' });
    res.redirect(`/${req.tree.slug}/admin/login`);
  });

  app.get('/:slug/admin', loadTree, requireTreeAdminPage, (req, res) => {
    sendPage(res, 'private/admin.html', {
      __BASE__: `/${req.tree.slug}`,
      __TITLE__: escapeHtml(req.tree.name),
    });
  });

  app.get('/:slug/admin/api/photos', loadTree, requireTreeAdminApi, wrap(async (req, res) => {
    const rows = await getPhotos(req.tree.id);
    res.json({ photos: rows.map(serializePhoto) });
  }));

  app.post('/:slug/admin/delete/:photoId', loadTree, requireTreeAdminApi, wrap(async (req, res) => {
    const ok = await deletePhoto(req.tree.id, req.params.photoId);
    if (!ok) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true, id: req.params.photoId });
  }));

  app.post('/:slug/admin/reset', loadTree, requireTreeAdminApi, wrap(async (req, res) => {
    await resetTreePhotos(req.tree.id);
    res.json({ ok: true });
  }));

  /* ---------- public tree pages & API ---------- */

  app.get('/:slug/photo/:photoId', loadTree, wrap(async (req, res) => {
    const p = await pool.query('SELECT id FROM photos WHERE id = $1 AND tree_id = $2', [req.params.photoId, req.tree.id]);
    if (!p.rowCount) return res.status(404).send('Игрушка не найдена');
    sendPage(res, 'public/viewer.html', {
      __BASE__: `/${req.tree.slug}`,
      __TITLE__: escapeHtml(req.tree.name),
    });
  }));

  app.get('/:slug/photo', loadTree, (req, res) => {
    sendPage(res, 'public/photo.html', {
      __BASE__: `/${req.tree.slug}`,
      __TITLE__: escapeHtml(req.tree.name),
    });
  });

  app.get('/:slug/api/state', loadTree, wrap(async (req, res) => {
    const rows = await getPhotos(req.tree.id);
    const photos = rows.map(serializePhoto);
    const pagesCount = photos.reduce((max, p) => Math.max(max, p.page + 1), 1);
    res.json({
      tree: { name: req.tree.name, slug: req.tree.slug, width: TREE_W, height: TREE_H },
      name: req.tree.name,
      slug: req.tree.slug,
      photos,
      showQr: req.tree.show_qr !== false,
      slotsCount: SLOTS.length,
      perPage: SLOTS.length,
      pagesCount,
    });
  }));

  app.get('/:slug/api/qr', loadTree, wrap(async (req, res) => {
    const url = `${publicBaseUrl(req)}/${req.tree.slug}/photo`;
    try {
      const svg = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#4a0d0d', light: '#fffaf0' },
      });
      res.json({ url, svg });
    } catch (_) {
      res.status(500).json({ error: 'qr_failed' });
    }
  }));

  app.post('/:slug/api/photo', loadTree, wrap(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 60) return res.status(400).json({ error: 'name_required' });
    const image = req.body && req.body.image;
    if (typeof image !== 'string') return res.status(400).json({ error: 'image_required' });
    const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(image);
    if (!match) return res.status(400).json({ error: 'invalid_image' });
    const ext = match[1] === 'jpg' ? 'jpeg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) {
      return res.status(413).json({ error: 'image_too_large' });
    }
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const filename = `${id}.${ext}`;
    fs.writeFileSync(path.join(PHOTOS_DIR, filename), buffer);
    const slotIndex = await nextSlotIndex(req.tree.id);
    const ins = await pool.query(
      'INSERT INTO photos (id, tree_id, filename, person_name, slot_index) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [id, req.tree.id, filename, name, slotIndex]
    );
    const photo = serializePhoto(ins.rows[0]);
    broadcast(req.tree.id, { type: 'photo', photo });
    res.status(201).json({ photo });
  }));

  app.get('/:slug/api/photos/:photoId', loadTree, wrap(async (req, res) => {
    const p = await pool.query(
      `SELECT p.*, (SELECT COUNT(*) FROM wishes w WHERE w.photo_id = p.id) AS wish_count
         FROM photos p WHERE p.id = $1 AND p.tree_id = $2`,
      [req.params.photoId, req.tree.id]
    );
    if (!p.rowCount) return res.status(404).json({ error: 'not_found' });
    const w = await pool.query(
      'SELECT * FROM wishes WHERE photo_id = $1 ORDER BY created_at ASC, id ASC',
      [req.params.photoId]
    );
    res.json({
      tree: { name: req.tree.name, slug: req.tree.slug },
      photo: serializePhoto(p.rows[0]),
      wishes: w.rows.map(serializeWish),
    });
  }));

  app.post('/:slug/api/photos/:photoId/wishes', loadTree, wrap(async (req, res) => {
    const p = await pool.query('SELECT id FROM photos WHERE id = $1 AND tree_id = $2', [req.params.photoId, req.tree.id]);
    if (!p.rowCount) return res.status(404).json({ error: 'not_found' });
    const author = typeof req.body?.author === 'string' ? req.body.author.trim().slice(0, 60) : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message || message.length > 600) return res.status(400).json({ error: 'message_required' });
    const ins = await pool.query(
      'INSERT INTO wishes (photo_id, author, message) VALUES ($1, $2, $3) RETURNING *',
      [req.params.photoId, author, message]
    );
    res.status(201).json({ wish: serializeWish(ins.rows[0]) });
  }));

  app.get(['/:slug', '/:slug/'], loadTree, (req, res) => {
    sendPage(res, 'public/index.html', {
      __BASE__: `/${req.tree.slug}`,
      __TITLE__: escapeHtml(req.tree.name),
    });
  });

  app.use((req, res) => res.status(404).send('Не найдено'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'server_error' });
  });

  return app;
}

app = createApp();

/* -------------------------------- startup ----------------------------- */

async function main() {
  await initDb();
  server.listen(PORT, HOST, () => {
    console.log(`\n  Santa panel:      http://localhost:${PORT}/santa  (login: ${GOD_LOGIN})`);
    console.log(`  Slots on tree:    ${SLOTS.length}`);
    console.log(`  Database:         ${DATABASE_URL.replace(/:\/\/[^@]+@/, '://***@')}\n`);
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
