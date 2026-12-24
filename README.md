# Finn

The Finnoil loyalty card, as a website.

1. A customer signs up and gets a personal barcode.
2. A worker scans it at the counter, and points are added to the customer's account.
3. At 100 points, the customer can swap them for a free coffee.

Customers use `/`. Workers log in on the same page and are taken to `/worker`, where they scan with a phone or tablet camera, use a handheld barcode scanner, or type the number.

## Run it

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
npm install
```

```bash
npm run add-worker -- worker@example.com "Worker Name"
```

```bash
npm start
```

Then open http://localhost:3000. The `add-worker` command prints the worker's password once. Customers cannot make worker accounts themselves.

## Settings

Set these as environment variables.

| Name | Default | Meaning |
| --- | --- | --- |
| `POINTS_PER_SCAN` | `10` | Points added by each scan |
| `COFFEE_COST` | `100` | Points a free coffee costs |
| `SCAN_COOLDOWN_SECONDS` | `60` | How long before the same card can be scanned again for the same thing |
| `PORT` | `3000` | Port the site runs on |
| `DB_PATH` | `data/finn.db` | Where accounts and points are stored |
| `SECURE_COOKIES` | `false` | Set to `true` when the site is on HTTPS |
| `TRUST_PROXY` | none | Number of reverse proxies in front of the site, usually `1` on a hosting service |

## Putting it online

- Use a host that runs Node.js and keeps files between restarts. GitHub Pages will not work, because Finn needs a server.
- Use HTTPS. Phone browsers only allow the camera on HTTPS sites (or `localhost`).
- Back up the database file. It holds every customer's points.

## Tests

```bash
npm test
```
