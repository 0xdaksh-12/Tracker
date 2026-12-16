import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createPool, ensureSchema } from './db.js';
import { parseMasterKey } from './crypto.js';
import { createAuthRouter, createSessionMiddleware } from './auth.js';
import { createTasksRouter } from './tasks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

export function createApp({ pool, masterKey }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'self'; form-action 'self'"
    );
    return next();
  });

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  const { attachUser, requireAuth } = createSessionMiddleware({ pool, masterKey });
  app.use(attachUser);

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      return res.json({ ok: true });
    } catch {
      return res.status(503).json({ ok: false });
    }
  });

  app.get('/api/me', (req, res) => {
    if (!req.user) {
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      user: { id: req.user.id, email: req.user.email },
    });
  });

  app.use('/auth', createAuthRouter({ pool, masterKey }));
  app.use('/api/tasks', requireAuth, createTasksRouter({ pool, masterKey }));

  app.use(express.static(PUBLIC_DIR));

  app.use((err, _req, res, _next) => {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const masterKey = parseMasterKey();
  const pool = createPool();

  await ensureSchema(pool);
  const app = createApp({ pool, masterKey });

  app.listen(port, () => {
    console.log(`Daily Task Tracker listening on port ${port}`);
  });
}
