import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export class InputError extends Error {}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 64), key);
}

// Compared against when an email is unknown, so response time does not reveal who has an account.
export const dummyHash = await hashPassword(randomBytes(16).toString('hex'));

export const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase();

const newBarcode = () => Array.from({ length: 12 }, () => randomInt(10)).join('');

export async function createUser(db, { role, name, email, password }) {
  name = String(name ?? '').trim();
  email = normalizeEmail(email);
  if (!name || name.length > 80) throw new InputError('Enter your name (up to 80 characters).');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InputError('Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw new InputError('Use a password with at least 8 characters.');
  }
  const hash = await hashPassword(password);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw new InputError('That email already has an account. Log in instead.');
  }
  let barcode = null;
  if (role === 'customer') {
    do barcode = newBarcode();
    while (db.prepare('SELECT 1 FROM users WHERE barcode = ?').get(barcode));
  }
  const { lastInsertRowid } = db
    .prepare('INSERT INTO users (role, name, email, password, barcode, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(role, name, email, hash, barcode, Date.now());
  return Number(lastInsertRowid);
}
