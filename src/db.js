import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool, types } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../db/schema.sql');

// Return PostgreSQL DATE (OID 1082) as raw YYYY-MM-DD strings without local Date conversion.
types.setTypeParser(1082, (val) => val);

export function buildPoolConfig(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }

  const parsed = new URL(connectionString);
  const sslMode = parsed.searchParams.get('sslmode');
  const useSsl =
    process.env.DATABASE_SSL === 'true' ||
    Boolean(sslMode && sslMode !== 'disable') ||
    /\.(render\.com|neon\.tech|supabase\.co|aivencloud\.com)$/i.test(parsed.hostname);

  // Strip sslmode=require so pg-connection-string does not override rejectUnauthorized: false
  // on managed hosts with project CA certificates (e.g. Aiven).
  if (useSsl && sslMode === 'require') {
    parsed.searchParams.delete('sslmode');
  }

  return {
    connectionString: parsed.toString(),
    max: Number(process.env.PG_POOL_MAX || 5),
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!globalThis.__trackerPool) {
    globalThis.__trackerPool = new Pool(buildPoolConfig(connectionString));
  }
  return globalThis.__trackerPool;
}

export async function ensureSchema(pool) {
  const sql = await fs.readFile(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
}
