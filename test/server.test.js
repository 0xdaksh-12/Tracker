import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../src/server.js';

test('server sets security headers and disables x-powered-by', async () => {
  const pool = { query: async () => ({ rows: [{ ok: 1 }], rowCount: 1 }) };
  const app = createApp({ pool, masterKey: crypto.randomBytes(32) });
  const server = app.listen(0);
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'same-origin');
    assert.match(res.headers.get('content-security-policy') || '', /script-src 'self'/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
