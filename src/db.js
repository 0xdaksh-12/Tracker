import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool, types } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, '../db/schema.sql');

// Return PostgreSQL DATE (OID 1082) as raw YYYY-MM-DD strings without local Date conversion.
types.setTypeParser(1082, (val) => val);

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }

  const useSsl =
    process.env.DATABASE_SSL === 'true' ||
    /sslmode=require/i.test(connectionString) ||
    /\.(render\.com|neon\.tech|supabase\.co)/i.test(connectionString);

  return new Pool({
    connectionString,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

export async function ensureSchema(pool) {
  const sql = await fs.readFile(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
}
