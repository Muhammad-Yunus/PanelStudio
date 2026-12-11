import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { and, desc, eq, gt } from 'drizzle-orm';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzleSqlite, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import pg from 'pg';
import * as pgSchema from './schema.ts';
import * as sqliteSchema from './schema.sqlite.ts';
import type {
  BusbarBlock,
  CableDuct,
  CombBusbar,
  DinRail,
  PanelCable,
  PanelComponent,
  PanelSettings,
  PlcRung,
  ValidationIssue,
  WireConnection,
} from '../types/panel.ts';

const { Pool } = pg;

export type DbDialect = 'postgresql' | 'sqlite';

export interface CatalogSeedRow {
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
}

export interface PublicUserRecord {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

export interface FullUserRecord extends PublicUserRecord {
  passwordHash: string;
}

export interface StoredProjectRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  settings: PanelSettings;
  rails: DinRail[];
  components: PanelComponent[];
  busbars: BusbarBlock[];
  combBusbars: CombBusbar[];
  ducts: CableDuct[];
  cables: PanelCable[];
  wires: WireConnection[];
  plcProgram: PlcRung[];
  isPublic: boolean;
  shareSlug: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PublicSharedProjectRecord = Omit<StoredProjectRecord, 'userId' | 'isPublic' | 'shareSlug' | 'createdAt'>;

export interface CreateProjectInput {
  userId: string;
  name: string;
  description: string;
  settings: PanelSettings;
  rails: DinRail[];
  components: PanelComponent[];
  busbars: BusbarBlock[];
  combBusbars: CombBusbar[];
  ducts: CableDuct[];
  cables: PanelCable[];
  wires: WireConnection[];
  plcProgram: PlcRung[];
  isPublic?: boolean;
  shareSlug?: string | null;
}

export interface UpdateProjectInput {
  name: string;
  description: string;
  settings: PanelSettings;
  rails: DinRail[];
  components: PanelComponent[];
  busbars: BusbarBlock[];
  combBusbars: CombBusbar[];
  ducts: CableDuct[];
  cables: PanelCable[];
  wires: WireConnection[];
  plcProgram: PlcRung[];
  isPublic: boolean;
  shareSlug: string | null;
}

export interface StoredSimulationRunRecord {
  id: number;
  projectId: string;
  userId: string;
  totalLoadKw: number;
  utilizationPct: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  plcPowerOk: boolean;
  issues: ValidationIssue[];
  createdAt: Date;
}

export interface CreateSimulationRunInput {
  projectId: string;
  userId: string;
  totalLoadKw: number;
  utilizationPct: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  plcPowerOk: boolean;
  issues: ValidationIssue[];
}

export interface AppDatabaseStore {
  dialect: DbDialect;
  getCatalogPayloads(): Promise<unknown[]>;
  findUserIdByEmail(email: string): Promise<string | null>;
  findUserByEmail(email: string): Promise<FullUserRecord | null>;
  createUser(input: { email: string; fullName: string; passwordHash: string; role: string }): Promise<PublicUserRecord>;
  createSession(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void>;
  findSessionUser(tokenHash: string, now: Date): Promise<PublicUserRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  listProjectsByUser(userId: string): Promise<StoredProjectRecord[]>;
  createProject(input: CreateProjectInput): Promise<StoredProjectRecord>;
  createProjectsBatch(inputs: CreateProjectInput[]): Promise<void>;
  getProjectByIdForUser(projectId: string, userId: string): Promise<StoredProjectRecord | null>;
  getProjectShareMeta(projectId: string, userId: string): Promise<{ id: string; shareSlug: string | null } | null>;
  updateProjectForUser(
    projectId: string,
    userId: string,
    patch: UpdateProjectInput
  ): Promise<StoredProjectRecord | null>;
  deleteProjectForUser(projectId: string, userId: string): Promise<boolean>;
  getPublicProjectBySlug(slug: string): Promise<PublicSharedProjectRecord | null>;
  createSimulationRun(input: CreateSimulationRunInput): Promise<StoredSimulationRunRecord>;
  listSimulationRuns(projectId: string, userId: string, limit?: number): Promise<StoredSimulationRunRecord[]>;
}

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

export function resolveSqliteDbPath(): string {
  const configured = process.env.SQLITE_DB_PATH?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), 'data', 'panel-studio.db');
}

function resolveRequestedDialect(): 'auto' | DbDialect {
  const raw = process.env.DB_DIALECT?.trim().toLowerCase();
  if (raw === 'sqlite') return 'sqlite';
  if (raw === 'pg' || raw === 'postgres' || raw === 'postgresql') return 'postgresql';
  return 'auto';
}

function createPgStore(pgDb: NodePgDatabase<typeof pgSchema>): AppDatabaseStore {
  const { users, sessions, projects, componentCatalog, simulationRuns } = pgSchema;

  return {
    dialect: 'postgresql',
    async getCatalogPayloads() {
      const rows = await pgDb.select().from(componentCatalog);
      return rows.map((r) => r.payload);
    },
    async findUserIdByEmail(email) {
      const rows = await pgDb.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      return rows[0]?.id ?? null;
    },
    async findUserByEmail(email) {
      const [found] = await pgDb.select().from(users).where(eq(users.email, email)).limit(1);
      if (!found) return null;
      return {
        id: found.id,
        email: found.email,
        fullName: found.fullName,
        passwordHash: found.passwordHash,
        role: found.role,
      };
    },
    async createUser(input) {
      const [created] = await pgDb
        .insert(users)
        .values(input)
        .returning({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
        });
      return created;
    },
    async createSession(input) {
      await pgDb.insert(sessions).values(input);
    },
    async findSessionUser(tokenHash, now) {
      const rows = await pgDb
        .select({
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
        .limit(1);

      if (rows.length === 0) return null;
      return {
        id: rows[0].userId,
        email: rows[0].email,
        fullName: rows[0].fullName,
        role: rows[0].role,
      };
    },
    async deleteSession(tokenHash) {
      await pgDb.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    },
    async listProjectsByUser(userId) {
      return pgDb
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(desc(projects.updatedAt));
    },
    async createProject(input) {
      const [created] = await pgDb.insert(projects).values(input).returning();
      return created;
    },
    async createProjectsBatch(inputs) {
      if (inputs.length === 0) return;
      await pgDb.insert(projects).values(inputs);
    },
    async getProjectByIdForUser(projectId, userId) {
      const [found] = await pgDb
        .select()
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .limit(1);
      return found ?? null;
    },
    async getProjectShareMeta(projectId, userId) {
      const [existing] = await pgDb
        .select({ id: projects.id, shareSlug: projects.shareSlug })
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .limit(1);
      return existing ?? null;
    },
    async updateProjectForUser(projectId, userId, patch) {
      const [updated] = await pgDb
        .update(projects)
        .set({
          ...patch,
          updatedAt: new Date(),
        })
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning();
      return updated ?? null;
    },
    async deleteProjectForUser(projectId, userId) {
      const deleted = await pgDb
        .delete(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning({ id: projects.id });
      return deleted.length > 0;
    },
    async getPublicProjectBySlug(slug) {
      const [found] = await pgDb
        .select({
          id: projects.id,
          name: projects.name,
          description: projects.description,
          settings: projects.settings,
          rails: projects.rails,
          components: projects.components,
          busbars: projects.busbars,
          combBusbars: projects.combBusbars,
          ducts: projects.ducts,
          cables: projects.cables,
          wires: projects.wires,
          plcProgram: projects.plcProgram,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(and(eq(projects.shareSlug, slug), eq(projects.isPublic, true)))
        .limit(1);
      return found ?? null;
    },
    async createSimulationRun(input) {
      const [savedRun] = await pgDb.insert(simulationRuns).values(input).returning();
      return savedRun;
    },
    async listSimulationRuns(projectId, userId, limit = 20) {
      return pgDb
        .select()
        .from(simulationRuns)
        .where(and(eq(simulationRuns.projectId, projectId), eq(simulationRuns.userId, userId)))
        .orderBy(desc(simulationRuns.createdAt))
        .limit(limit);
    },
  };
}

function createSqliteStore(sqliteDb: BetterSQLite3Database<typeof sqliteSchema>): AppDatabaseStore {
  const {
    sqliteUsers: users,
    sqliteSessions: sessions,
    sqliteProjects: projects,
    sqliteComponentCatalog: componentCatalog,
    sqliteSimulationRuns: simulationRuns,
  } = sqliteSchema;

  return {
    dialect: 'sqlite',
    async getCatalogPayloads() {
      const rows = sqliteDb.select().from(componentCatalog).all();
      return rows.map((r) => r.payload);
    },
    async findUserIdByEmail(email) {
      const rows = sqliteDb.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1).all();
      return rows[0]?.id ?? null;
    },
    async findUserByEmail(email) {
      const found = sqliteDb.select().from(users).where(eq(users.email, email)).limit(1).get();
      if (!found) return null;
      return {
        id: found.id,
        email: found.email,
        fullName: found.fullName,
        passwordHash: found.passwordHash,
        role: found.role,
      };
    },
    async createUser(input) {
      const [created] = sqliteDb
        .insert(users)
        .values(input)
        .returning({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
        })
        .all();
      return created;
    },
    async createSession(input) {
      sqliteDb.insert(sessions).values(input).run();
    },
    async findSessionUser(tokenHash, now) {
      const rows = sqliteDb
        .select({
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
        .limit(1)
        .all();

      if (rows.length === 0) return null;
      return {
        id: rows[0].userId,
        email: rows[0].email,
        fullName: rows[0].fullName,
        role: rows[0].role,
      };
    },
    async deleteSession(tokenHash) {
      sqliteDb.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
    },
    async listProjectsByUser(userId) {
      return sqliteDb
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(desc(projects.updatedAt))
        .all();
    },
    async createProject(input) {
      const [created] = sqliteDb.insert(projects).values(input).returning().all();
      return created;
    },
    async createProjectsBatch(inputs) {
      if (inputs.length === 0) return;
      sqliteDb.insert(projects).values(inputs).run();
    },
    async getProjectByIdForUser(projectId, userId) {
      const found = sqliteDb
        .select()
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .limit(1)
        .get();
      return found ?? null;
    },
    async getProjectShareMeta(projectId, userId) {
      const existing = sqliteDb
        .select({ id: projects.id, shareSlug: projects.shareSlug })
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .limit(1)
        .get();
      return existing ?? null;
    },
    async updateProjectForUser(projectId, userId, patch) {
      const [updated] = sqliteDb
        .update(projects)
        .set({
          ...patch,
          updatedAt: new Date(),
        })
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning()
        .all();
      return updated ?? null;
    },
    async deleteProjectForUser(projectId, userId) {
      const deleted = sqliteDb
        .delete(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning({ id: projects.id })
        .all();
      return deleted.length > 0;
    },
    async getPublicProjectBySlug(slug) {
      const found = sqliteDb
        .select({
          id: projects.id,
          name: projects.name,
          description: projects.description,
          settings: projects.settings,
          rails: projects.rails,
          components: projects.components,
          busbars: projects.busbars,
          combBusbars: projects.combBusbars,
          ducts: projects.ducts,
          cables: projects.cables,
          wires: projects.wires,
          plcProgram: projects.plcProgram,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(and(eq(projects.shareSlug, slug), eq(projects.isPublic, true)))
        .limit(1)
        .get();
      return found ?? null;
    },
    async createSimulationRun(input) {
      const [savedRun] = sqliteDb.insert(simulationRuns).values(input).returning().all();
      return savedRun;
    },
    async listSimulationRuns(projectId, userId, limit = 20) {
      return sqliteDb
        .select()
        .from(simulationRuns)
        .where(and(eq(simulationRuns.projectId, projectId), eq(simulationRuns.userId, userId)))
        .orderBy(desc(simulationRuns.createdAt))
        .limit(limit)
        .all();
    },
  };
}

export let pool: pg.Pool | null = null;
export let sqliteClient: Database.Database | null = null;
export let db: NodePgDatabase<typeof pgSchema> | null = null;
export let dbStore: AppDatabaseStore | null = null;

async function initPostgres(catalogRows: CatalogSeedRow[]): Promise<{ connected: boolean; dialect: DbDialect; error?: string }> {
  const poolConfig = resolvePoolConfig();
  if (!poolConfig) {
    return {
      connected: false,
      dialect: 'postgresql',
      error: 'DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, and DB_PORT are not configured in environment variables.',
    };
  }

  const pgPool = new Pool(poolConfig);
  const pgDb = drizzlePg(pgPool, { schema: pgSchema });

  try {
    await pgPool.query(`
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
        default_rating_a DOUBLE PRECISION NOT NULL,
        specs_summary TEXT NOT NULL,
        payload JSONB NOT NULL
      );

      ALTER TABLE component_catalog
        ALTER COLUMN default_rating_a TYPE DOUBLE PRECISION USING default_rating_a::double precision;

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
      await pgDb
        .insert(pgSchema.componentCatalog)
        .values(item)
        .onConflictDoUpdate({
          target: pgSchema.componentCatalog.id,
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

    pool = pgPool;
    db = pgDb;
    dbStore = createPgStore(pgDb);
    return { connected: true, dialect: 'postgresql' };
  } catch (err) {
    await pgPool.end().catch(() => {});
    const causeMsg =
      err && typeof err === 'object' && 'cause' in err && err.cause instanceof Error
        ? err.cause.message
        : undefined;
    const message = causeMsg || (err instanceof Error ? err.message : 'Database connection error');
    console.error('[DB] PostgreSQL initialization error:', message);
    return { connected: false, dialect: 'postgresql', error: message };
  }
}

function initSqlite(
  catalogRows: CatalogSeedRow[],
  customDbPath?: string
): { connected: boolean; dialect: DbDialect; sqliteFile: string; error?: string } {
  const dbPath = customDbPath ? path.resolve(process.cwd(), customDbPath) : resolveSqliteDbPath();

  try {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const client = new Database(dbPath);
    client.pragma('journal_mode = WAL');
    client.pragma('foreign_keys = ON');

    client.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'engineer',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        settings TEXT NOT NULL,
        rails TEXT NOT NULL,
        components TEXT NOT NULL,
        busbars TEXT NOT NULL,
        comb_busbars TEXT NOT NULL,
        ducts TEXT NOT NULL DEFAULT '[]',
        cables TEXT NOT NULL DEFAULT '[]',
        wires TEXT NOT NULL,
        plc_program TEXT NOT NULL,
        is_public INTEGER NOT NULL DEFAULT 0,
        share_slug TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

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
        default_modules REAL NOT NULL,
        default_rating_a REAL NOT NULL,
        specs_summary TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS simulation_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        total_load_kw REAL NOT NULL,
        utilization_pct REAL NOT NULL,
        critical_count INTEGER NOT NULL,
        warning_count INTEGER NOT NULL,
        info_count INTEGER NOT NULL,
        plc_power_ok INTEGER NOT NULL DEFAULT 0,
        issues TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    const projectCols = client.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
    const existingColNames = new Set(projectCols.map((c) => c.name));
    if (!existingColNames.has('ducts')) {
      client.exec(`ALTER TABLE projects ADD COLUMN ducts TEXT NOT NULL DEFAULT '[]';`);
    }
    if (!existingColNames.has('cables')) {
      client.exec(`ALTER TABLE projects ADD COLUMN cables TEXT NOT NULL DEFAULT '[]';`);
    }

    const sqliteDb = drizzleSqlite(client, { schema: sqliteSchema });

    const seedAll = client.transaction((rows: CatalogSeedRow[]) => {
      for (const item of rows) {
        sqliteDb
          .insert(sqliteSchema.sqliteComponentCatalog)
          .values(item)
          .onConflictDoUpdate({
            target: sqliteSchema.sqliteComponentCatalog.id,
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
          })
          .run();
      }
    });
    seedAll(catalogRows);

    sqliteClient = client;
    dbStore = createSqliteStore(sqliteDb);
    return { connected: true, dialect: 'sqlite', sqliteFile: path.relative(process.cwd(), dbPath) || dbPath };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SQLite initialization error';
    console.error('[DB] SQLite initialization error:', message);
    return { connected: false, dialect: 'sqlite', sqliteFile: dbPath, error: message };
  }
}

export async function closeDatabaseConnections(): Promise<void> {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
  if (sqliteClient) {
    try {
      sqliteClient.close();
    } catch {
      // ignore close errors
    }
    sqliteClient = null;
  }
  db = null;
  dbStore = null;
}

export async function ensureSchemaAndSeed(
  catalogRows: CatalogSeedRow[],
  options?: { forceDialect?: DbDialect; sqlitePath?: string }
): Promise<{ connected: boolean; dialect?: DbDialect; sqliteFile?: string; error?: string }> {
  await closeDatabaseConnections();

  const requested = options?.forceDialect ?? resolveRequestedDialect();
  if (requested === 'sqlite') {
    return initSqlite(catalogRows, options?.sqlitePath);
  }

  if (requested === 'postgresql') {
    return initPostgres(catalogRows);
  }

  // Auto mode: use PostgreSQL when credentials are provided; otherwise use local SQLite file DB
  if (resolvePoolConfig()) {
    return initPostgres(catalogRows);
  }

  return initSqlite(catalogRows, options?.sqlitePath);
}
