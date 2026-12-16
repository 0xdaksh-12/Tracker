import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPoolConfig } from '../src/db.js';

test('buildPoolConfig enables SSL without strict CA failure for Aiven sslmode=require URLs', () => {
  const cfg = buildPoolConfig(
    'postgres://avnadmin:secret@tracker-daksh-project.f.aivencloud.com:15995/defaultdb?sslmode=require'
  );
  assert.deepEqual(cfg.ssl, { rejectUnauthorized: false });
  assert.equal(cfg.connectionString.includes('sslmode=require'), false);
});

test('buildPoolConfig keeps SSL off for local Docker postgres URLs', () => {
  const cfg = buildPoolConfig('postgres://tracker:pass@db:5432/tracker');
  assert.equal(cfg.ssl, undefined);
});
