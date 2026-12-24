import { randomBytes } from 'node:crypto';
import { config } from './config.js';
import { openDb } from './db.js';
import { createUser, InputError } from './users.js';

const [email, ...name] = process.argv.slice(2);
if (!email || !name.length) {
  console.error('Usage: npm run add-worker -- <email> <name>');
  process.exit(1);
}
const password = randomBytes(9).toString('base64url');
try {
  await createUser(openDb(config.dbPath), { role: 'worker', name: name.join(' '), email, password });
  console.log(`Worker account created.\nEmail:    ${email}\nPassword: ${password}\nThe password is shown only once.`);
} catch (err) {
  if (!(err instanceof InputError)) throw err;
  console.error(err.message);
  process.exit(1);
}
