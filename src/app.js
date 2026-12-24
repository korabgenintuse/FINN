import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { transaction } from './db.js';
import { checkPassword, createUser, dummyHash, InputError, normalizeEmail } from './users.js';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(self)',
    });
    next();
  });

  // --- Pages ---
  app.get('/worker', (req, res) => res.sendFile(file('public/worker.html')));
  app.get('/vendor/barcode.js', (req, res) =>
    res.sendFile(file('node_modules/jsbarcode/dist/JsBarcode.all.min.js')));
  app.get('/vendor/scanner.js', (req, res) =>
    res.sendFile(file('node_modules/zxing-wasm/dist/iife/reader/index.js')));
  app.get('/vendor/scanner.wasm', (req, res) =>
    res.sendFile(file('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm')));
  app.use(express.static(file('public')));

  // --- API ---
  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Other sites cannot send JSON here without permission, which blocks forged requests.
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ error: 'Send JSON.' });
    }
    next();
  });
  api.use(express.json({ limit: '10kb' }));

  const cookie = { httpOnly: true, sameSite: 'strict', secure: config.secureCookies, path: '/' };

  const sessionToken = (req) => /(?:^|;\s*)finn_session=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];

  function startSession(res, userId) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), userId, now + SESSION_MS);
    res.cookie('finn_session', token, { ...cookie, maxAge: SESSION_MS });
  }

  const requireRole = (...roles) => (req, res, next) => {
    const token = sessionToken(req);
    const user = token && db
      .prepare('SELECT users.* FROM sessions JOIN users ON users.id = user_id WHERE token_hash = ? AND expires_at > ?')
      .get(sha256(token), Date.now());
    if (!user) return res.status(401).json({ error: 'Log in to continue.' });
    if (!roles.includes(user.role)) return res.status(403).json({ error: 'This account cannot do that.' });
    req.user = user;
    next();
  };

  api.post('/signup', async (req, res) => {
    const { name, email, password } = req.body ?? {};
    const id = await createUser(db, { role: 'customer', name, email, password });
    startSession(res, id);
    res.status(201).json({ role: 'customer' });
  });

  const failedLogins = new Map();
  api.post('/login', async (req, res) => {
    const now = Date.now();
    for (const [key, entry] of failedLogins) if (entry.until < now) failedLogins.delete(key);

    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password ?? '').slice(0, 200);
    const key = sha256(`${req.ip} ${email}`);
    const entry = failedLogins.get(key) ?? { count: 0, until: now + LOGIN_WINDOW_MS };
    if (entry.count >= MAX_FAILED_LOGINS) {
      return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    }
    // Count before the slow password check, so parallel guesses are limited too.
    entry.count++;
    failedLogins.set(key, entry);

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = await checkPassword(password, user?.password ?? dummyHash);
    if (!user || !ok) return res.status(401).json({ error: 'Wrong email or password.' });
    failedLogins.delete(key);
    startSession(res, user.id);
    res.json({ role: user.role });
  });

  api.post('/logout', (req, res) => {
    const token = sessionToken(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    res.clearCookie('finn_session', cookie);
    res.json({ ok: true });
  });

  api.get('/me', requireRole('customer', 'worker'), (req, res) => {
    const { id, role, name, barcode, points } = req.user;
    const rules = { pointsPerScan: config.pointsPerScan, coffeeCost: config.coffeeCost };
    if (role === 'worker') return res.json({ role, name, ...rules });
    const history = db
      .prepare('SELECT kind, points, created_at AS at FROM transactions WHERE customer_id = ? ORDER BY id DESC LIMIT 10')
      .all(id);
    res.json({ role, name, barcode, points, history, ...rules });
  });

  // One scan does one thing: add points, or swap points for a free coffee.
  api.post('/scan', requireRole('worker'), (req, res) => {
    const barcode = String(req.body?.barcode ?? '').replace(/\s/g, '');
    const kind = req.body?.kind;
    if (kind !== 'earn' && kind !== 'coffee') throw new InputError('Choose points or free coffee.');

    const { status, body } = transaction(db, () => {
      const customer = db.prepare('SELECT id, name, points FROM users WHERE barcode = ?').get(barcode);
      if (!customer) return { status: 404, body: { error: 'This barcode is not a Finn card.' } };
      const { name, points } = customer;

      const now = Date.now();
      const recent = db
        .prepare('SELECT 1 FROM transactions WHERE customer_id = ? AND kind = ? AND created_at > ?')
        .get(customer.id, kind, now - config.scanCooldownMs);
      if (recent) {
        return { status: 409, body: { error: `${name}'s card was just scanned. Nothing was changed.`, name, points } };
      }
      const change = kind === 'earn' ? config.pointsPerScan : -config.coffeeCost;
      if (points + change < 0) {
        const missing = config.coffeeCost - points;
        return { status: 409, body: { error: `${name} needs ${missing} more points for a free coffee.`, name, points } };
      }
      db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(change, customer.id);
      db.prepare('INSERT INTO transactions (customer_id, worker_id, kind, points, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(customer.id, req.user.id, kind, change, now);
      return { status: 200, body: { name, kind, change, points: points + change } };
    });
    res.status(status).json(body);
  });

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((err, req, res, next) => {
    if (err instanceof InputError) return res.status(400).json({ error: err.message });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Bad request.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  });

  return app;
}
