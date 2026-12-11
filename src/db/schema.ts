import {
  pgTable,
  serial,
  text,
  timestamp,
  boolean,
  integer,
  doublePrecision,
  jsonb,
  uuid,
} from 'drizzle-orm/pg-core';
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

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('engineer'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  settings: jsonb('settings').$type<PanelSettings>().notNull(),
  rails: jsonb('rails').$type<DinRail[]>().notNull(),
  components: jsonb('components').$type<PanelComponent[]>().notNull(),
  busbars: jsonb('busbars').$type<BusbarBlock[]>().notNull(),
  combBusbars: jsonb('comb_busbars').$type<CombBusbar[]>().notNull(),
  ducts: jsonb('ducts').$type<CableDuct[]>().notNull().default([]),
  cables: jsonb('cables').$type<PanelCable[]>().notNull().default([]),
  wires: jsonb('wires').$type<WireConnection[]>().notNull(),
  plcProgram: jsonb('plc_program').$type<PlcRung[]>().notNull(),
  isPublic: boolean('is_public').notNull().default(false),
  shareSlug: text('share_slug').unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const componentCatalog = pgTable('component_catalog', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  category: text('category').notNull(),
  brand: text('brand').notNull(),
  series: text('series').notNull(),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  shortDesc: text('short_desc').notNull(),
  defaultPoles: text('default_poles').notNull(),
  defaultModules: doublePrecision('default_modules').notNull(),
  defaultRatingA: doublePrecision('default_rating_a').notNull(),
  specsSummary: text('specs_summary').notNull(),
  payload: jsonb('payload').notNull(),
});

export const simulationRuns = pgTable('simulation_runs', {
  id: serial('id').primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  totalLoadKw: doublePrecision('total_load_kw').notNull(),
  utilizationPct: doublePrecision('utilization_pct').notNull(),
  criticalCount: integer('critical_count').notNull(),
  warningCount: integer('warning_count').notNull(),
  infoCount: integer('info_count').notNull(),
  plcPowerOk: boolean('plc_power_ok').notNull().default(false),
  issues: jsonb('issues').$type<ValidationIssue[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
