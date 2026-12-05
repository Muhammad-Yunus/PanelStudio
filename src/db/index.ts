import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

function resolvePoolConfig(): pg.PoolConfig | null {
  const host = process.env.DB_HOST?.trim();
  const database = process.env.DB_NAME?.trim() || 'postgres';
  const user = process.env.DB_USER?.trim();
  const password = process.env.DB_PASSWORD;
  const port = Number(process.env.DB_PORT || 5432);

  if (!host || !user || !password) {
    return null;
  }

  const useSsl =
    process.env.DB_SSL !== undefined
      ? process.env.DB_SSL !== 'false'
      : !(host === 'localhost' || host === '127.0.0.1');

  return {
    host,
    port,
    database,
    user,
    password,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
  };
}

const poolConfig = resolvePoolConfig();

export const pool = poolConfig ? new Pool(poolConfig) : null;

export const db = pool ? drizzle(pool, { schema }) : null;

export async function ensureSchemaAndSeed(
  catalogRows: Array<{
    id: string;
    type: string;
    category: string;
    brand: string;
    series: string;
    sku: string;
    name: string;
    shortDesc: string;
    defaultPoles: string;
    defaultModules: number;
    defaultRatingA: number;
    specsSummary: string;
    payload: unknown;
  }>
): Promise<{ connected: boolean; error?: string }> {
  if (!pool || !db) {
    return {
      connected: false,
      error: 'DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, and DB_PORT are not configured in environment variables.',
    };
  }

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'engineer',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS projects (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        settings JSONB NOT NULL,
        rails JSONB NOT NULL,
        components JSONB NOT NULL,
        busbars JSONB NOT NULL,
        comb_busbars JSONB NOT NULL,
        ducts JSONB NOT NULL DEFAULT '[]'::jsonb,
        cables JSONB NOT NULL DEFAULT '[]'::jsonb,
        wires JSONB NOT NULL,
        plc_program JSONB NOT NULL,
        is_public BOOLEAN NOT NULL DEFAULT FALSE,
        share_slug TEXT UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE projects ADD COLUMN IF NOT EXISTS ducts JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE projects ADD COLUMN IF NOT EXISTS cables JSONB NOT NULL DEFAULT '[]'::jsonb;

      CREATE TABLE IF NOT EXISTS component_catalog (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        category TEXT NOT NULL,
        brand TEXT NOT NULL,
        series TEXT NOT NULL,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        short_desc TEXT NOT NULL,
        default_poles TEXT NOT NULL,
        default_modules DOUBLE PRECISION NOT NULL,
        default_rating_a INTEGER NOT NULL,
        specs_summary TEXT NOT NULL,
        payload JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS simulation_runs (
        id SERIAL PRIMARY KEY,
        project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        total_load_kw DOUBLE PRECISION NOT NULL,
        utilization_pct DOUBLE PRECISION NOT NULL,
        critical_count INTEGER NOT NULL,
        warning_count INTEGER NOT NULL,
        info_count INTEGER NOT NULL,
        plc_power_ok BOOLEAN NOT NULL DEFAULT FALSE,
        issues JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    for (const item of catalogRows) {
      await db
        .insert(schema.componentCatalog)
        .values(item)
        .onConflictDoUpdate({
          target: schema.componentCatalog.id,
          set: {
            type: item.type,
            category: item.category,
            brand: item.brand,
            series: item.series,
            sku: item.sku,
            name: item.name,
            shortDesc: item.shortDesc,
            defaultPoles: item.defaultPoles,
            defaultModules: item.defaultModules,
            defaultRatingA: item.defaultRatingA,
            specsSummary: item.specsSummary,
            payload: item.payload,
          },
        });
    }

    return { connected: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database connection error';
    console.error('[DB] Initialization error:', message);
    return { connected: false, error: message };
  }
}
