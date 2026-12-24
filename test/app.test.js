import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { createUser } from '../src/users.js';

const config = { pointsPerScan: 10, coffeeCost: 100, scanCooldownMs: 60_000, secureCookies: false, trustProxy: false };
const db = openDb(':memory:');
let server, base, worker;

async function call(path, { body, cookie, type = 'application/json' } = {}) {
  const res = await fetch(`${base}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body && { 'Content-Type': type }), ...(cookie && { cookie }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

let n = 0;
async function newCustomer(points = 0) {
  const { status, cookie } = await call('signup', { body: { name: 'Aino', email: `c${++n}@example.com`, password: 'password1' } });
  assert.equal(status, 201);
  const { barcode } = (await call('me', { cookie })).data;
  db.prepare('UPDATE users SET points = ? WHERE barcode = ?').run(points, barcode);
  return { cookie, barcode, me: async () => (await call('me', { cookie })).data };
}
const scan = (barcode, kind, cookie = worker) => call('scan', { cookie, body: { barcode, kind } });
const forgetCooldown = () => db.exec('UPDATE transactions SET created_at = 0');

before(async () => {
  server = createApp(db, config).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;
  await createUser(db, { role: 'worker', name: 'Worker', email: 'w@example.com', password: 'password1' });
  worker = (await call('login', { body: { email: 'W@example.com', password: 'password1' } })).cookie;
});
after(() => server.close());

test('ten scans earn a free coffee, which costs 100 points', async () => {
  const customer = await newCustomer();
  assert.match(customer.barcode, /^\d{12}$/);
  for (let i = 1; i <= 10; i++) {
    assert.equal((await scan(customer.barcode, 'earn')).data.points, i * 10);
    forgetCooldown();
  }
  const coffee = await scan(customer.barcode, 'coffee');
  assert.equal(coffee.status, 200);
  const me = await customer.me();
  assert.equal(me.points, 0);
  assert.equal(me.history[0].kind, 'coffee');
});

test('99 points is not enough for a coffee', async () => {
  const customer = await newCustomer(99);
  assert.equal((await scan(customer.barcode, 'coffee')).status, 409);
  assert.equal((await customer.me()).points, 99);
});

test('double scans change nothing, even at the same moment', async () => {
  const customer = await newCustomer(200);
  const results = await Promise.all([1, 2, 3].map(() => scan(customer.barcode, 'coffee')));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await customer.me()).points, 100);
});

test('only workers can scan', async () => {
  const customer = await newCustomer();
  assert.equal((await scan(customer.barcode, 'earn', customer.cookie)).status, 403);
  assert.equal((await scan(customer.barcode, 'earn', 'x=y')).status, 401);
  assert.equal((await customer.me()).points, 0);
});

test('signup cannot create a worker or set points', async () => {
  const { cookie } = await call('signup', {
    body: { name: 'Eve', email: 'eve@example.com', password: 'password1', role: 'worker', points: 500 },
  });
  const { data } = await call('me', { cookie });
  assert.equal(data.role, 'customer');
  assert.equal(data.points, 0);
});

test('rejects bad input', async () => {
  assert.equal((await scan('000', 'earn')).status, 404);
  assert.equal((await scan('000', 'other')).status, 400);
  assert.equal((await call('signup', { body: { name: 'A', email: 'nope', password: 'password1' } })).status, 400);
  assert.equal((await call('signup', { body: { name: 'A', email: 'w@example.com', password: 'password1' } })).status, 400);
  assert.equal((await call('scan', { cookie: worker, type: 'text/plain', body: {} })).status, 415);
});

test('logging out ends the session', async () => {
  const { cookie } = await newCustomer();
  await call('logout', { cookie, body: {} });
  assert.equal((await call('me', { cookie })).status, 401);
});

test('repeated wrong passwords are blocked', async () => {
  const attempt = () => call('login', { body: { email: 'target@example.com', password: 'wrong' } });
  for (let i = 0; i < 10; i++) assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 429);
});
