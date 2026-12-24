import { createApp } from './app.js';
import { config } from './config.js';
import { openDb } from './db.js';

createApp(openDb(config.dbPath), config).listen(config.port, (err) => {
  if (err) throw err;
  console.log(`Finn is running on http://localhost:${config.port}`);
});
