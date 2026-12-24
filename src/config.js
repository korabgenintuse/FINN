const positiveInt = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number above 0`);
  return n;
};

export const config = {
  port: positiveInt('PORT', 3000),
  dbPath: process.env.DB_PATH || 'data/finn.db',
  pointsPerScan: positiveInt('POINTS_PER_SCAN', 10),
  coffeeCost: positiveInt('COFFEE_COST', 100),
  // The same card cannot be scanned twice for the same thing within this time.
  scanCooldownMs: positiveInt('SCAN_COOLDOWN_SECONDS', 60) * 1000,
  // Set to true when served over HTTPS, so login cookies never travel in the clear.
  secureCookies: process.env.SECURE_COOKIES === 'true',
  // Number of reverse proxies in front of the app, so login limits see real visitor addresses.
  trustProxy: process.env.TRUST_PROXY ? positiveInt('TRUST_PROXY') : false,
};
