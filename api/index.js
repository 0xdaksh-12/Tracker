import { createPool, ensureSchema } from '../src/db.js';
import { parseMasterKey } from '../src/crypto.js';
import { createApp } from '../src/server.js';

let appPromise;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const masterKey = parseMasterKey();
      const pool = createPool();
      await ensureSchema(pool);
      return createApp({ pool, masterKey });
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req, res) {
  const app = await getApp();
  return app(req, res);
}
