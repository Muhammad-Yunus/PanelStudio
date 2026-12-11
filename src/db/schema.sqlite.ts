import crypto from 'node:crypto';
import {
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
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

export const sqliteUsers = sqliteTable('users', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('engineer'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const sqliteSessions = sqliteTable('sessions', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id')
    .notNull()
    .references(() => sqliteUsers.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const sqliteProjects = sqliteTable('projects', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id')
    .notNull()
    .references(() => sqliteUsers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  settings: text('settings', { mode: 'json' }).$type<PanelSettings>().notNull(),
  rails: text('rails', { mode: 'json' }).$type<DinRail[]>().notNull(),
  components: text('components', { mode: 'json' }).$type<PanelComponent[]>().notNull(),
  busbars: text('busbars', { mode: 'json' }).$type<BusbarBlock[]>().notNull(),
  combBusbars: text('comb_busbars', { mode: 'json' }).$type<CombBusbar[]>().notNull(),
  ducts: text('ducts', { mode: 'json' })
    .$type<CableDuct[]>()
    .$defaultFn(() => [])
    .notNull(),
  cables: text('cables', { mode: 'json' })
    .$type<PanelCable[]>()
    .$defaultFn(() => [])
    .notNull(),
  wires: text('wires', { mode: 'json' }).$type<WireConnection[]>().notNull(),
  plcProgram: text('plc_program', { mode: 'json' }).$type<PlcRung[]>().notNull(),
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(false),
  shareSlug: text('share_slug').unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const sqliteComponentCatalog = sqliteTable('component_catalog', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  category: text('category').notNull(),
  brand: text('brand').notNull(),
  series: text('series').notNull(),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  shortDesc: text('short_desc').notNull(),
  defaultPoles: text('default_poles').notNull(),
  defaultModules: real('default_modules').notNull(),
  defaultRatingA: real('default_rating_a').notNull(),
  specsSummary: text('specs_summary').notNull(),
  payload: text('payload', { mode: 'json' }).notNull(),
});

export const sqliteSimulationRuns = sqliteTable('simulation_runs', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  projectId: text('project_id')
    .notNull()
    .references(() => sqliteProjects.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => sqliteUsers.id, { onDelete: 'cascade' }),
  totalLoadKw: real('total_load_kw').notNull(),
  utilizationPct: real('utilization_pct').notNull(),
  criticalCount: integer('critical_count').notNull(),
  warningCount: integer('warning_count').notNull(),
  infoCount: integer('info_count').notNull(),
  plcPowerOk: integer('plc_power_ok', { mode: 'boolean' }).notNull().default(false),
  issues: text('issues', { mode: 'json' }).$type<ValidationIssue[]>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});
