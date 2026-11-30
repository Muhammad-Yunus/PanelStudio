import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { and, desc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { db, ensureSchemaAndSeed } from './src/db/index.ts';
import { componentCatalog, projects, sessions, simulationRuns, users } from './src/db/schema.ts';
import { COMPONENT_CATALOG } from './src/data/catalog.ts';
import { PRESET_APARTMENT_1PH, PRESET_BAS_HIGHSCOPE, PRESET_PANEL_UTAMA, PRESET_PLC_PICK_PLACE } from './src/data/presets.ts';
import { aiActionSchema, applyAiPanelActions } from './src/engine/aiPanelActions.ts';
import {
  getActivePanelBounds,
  getPanelDimensionsMm,
  maxFittingModulesOnRail,
} from './src/engine/antiOverlap.ts';
import { findOptimalPanelDimensions } from './src/engine/autoRelayout.ts';
import { solvePanelSimulation } from './src/engine/electricalSolver.ts';
import type { PanelProject } from './src/types/panel.ts';

function ensureProjectDimensions<T extends Record<string, unknown>>(row: T): T {
  const projLike = row as unknown as PanelProject;
  const dims = getPanelDimensionsMm({
    settings: projLike.settings,
    rails: projLike.rails || [],
    components: projLike.components || [],
    ducts: projLike.ducts || [],
    busbars: projLike.busbars || [],
  });
  return {
    ...row,
    combBusbars: [],
    settings: {
      ...(projLike.settings || {}),
      panelWidthMm: dims.widthMm,
      panelHeightMm: dims.heightMm,
    },
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let dbStatus: { connected: boolean; error?: string } = { connected: false };

interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    fullName: string;
    role: string;
  };
  sessionTokenHash?: string;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      const expectedBuffer = Buffer.from(keyHex, 'hex');
      if (expectedBuffer.length !== derivedKey.length) return resolve(false);
      resolve(crypto.timingSafeEqual(derivedKey, expectedBuffer));
    });
  });
}

const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

const projectPayloadSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional().default(''),
  settings: z.record(z.string(), z.unknown()),
  rails: z.array(z.record(z.string(), z.unknown())),
  components: z.array(z.record(z.string(), z.unknown())),
  busbars: z.array(z.record(z.string(), z.unknown())),
  combBusbars: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  ducts: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  wires: z.array(z.record(z.string(), z.unknown())),
  plcProgram: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  isPublic: z.boolean().optional().default(false),
});

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!db || !dbStatus.connected) {
    return res.status(503).json({
      error: 'PostgreSQL database is not connected. Configure DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in Secrets.',
    });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    return res.status(401).json({ error: 'Invalid authentication token' });
  }

  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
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

  if (rows.length === 0) {
    return res.status(401).json({ error: 'Session expired or invalid' });
  }

  req.user = {
    id: rows[0].userId,
    email: rows[0].email,
    fullName: rows[0].fullName,
    role: rows[0].role,
  };
  req.sessionTokenHash = tokenHash;
  return next();
}

async function startServer() {
  const catalogSeedRows = COMPONENT_CATALOG.map((item) => ({
    id: item.id,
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
    payload: item,
  }));

  dbStatus = await ensureSchemaAndSeed(catalogSeedRows);

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Health & DB/AI Status
  app.get('/api/health', (_req, res) => {
    const aiConfigured = Boolean(
      process.env.AI_BASE_URL?.trim() &&
      process.env.AI_SECRET?.trim() &&
      process.env.AI_MODEL?.trim()
    );
    res.json({
      ok: true,
      dbConnected: dbStatus.connected,
      dbError: dbStatus.connected ? undefined : dbStatus.error,
      aiConfigured,
      aiModel: aiConfigured ? process.env.AI_MODEL!.trim() : undefined,
    });
  });

  // Real Multi-Brand Component Catalog
  app.get('/api/catalog', async (_req, res) => {
    if (db && dbStatus.connected) {
      try {
        const rows = await db.select().from(componentCatalog);
        if (rows.length > 0) {
          return res.json({ items: rows.map((r) => r.payload), source: 'postgresql' });
        }
      } catch (err) {
        console.error('[API] Catalog query error:', err);
      }
    }
    return res.json({ items: COMPONENT_CATALOG, source: 'builtin' });
  });

  // Register
  app.post('/api/auth/register', async (req, res) => {
    if (!db || !dbStatus.connected) {
      return res.status(503).json({
        error: 'PostgreSQL database is not connected. Set DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in Secrets.',
      });
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const [createdUser] = await db
      .insert(users)
      .values({
        email,
        fullName: parsed.data.fullName,
        passwordHash,
        role: 'engineer',
      })
      .returning({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        role: users.role,
      });

    // Seed starter engineering templates for the newly registered engineer in PostgreSQL
    await db.insert(projects).values([
      {
        userId: createdUser.id,
        name: PRESET_BAS_HIGHSCOPE.name,
        description: PRESET_BAS_HIGHSCOPE.description,
        settings: PRESET_BAS_HIGHSCOPE.settings,
        rails: PRESET_BAS_HIGHSCOPE.rails,
        components: PRESET_BAS_HIGHSCOPE.components,
        busbars: PRESET_BAS_HIGHSCOPE.busbars,
        combBusbars: PRESET_BAS_HIGHSCOPE.combBusbars,
        ducts: PRESET_BAS_HIGHSCOPE.ducts || [],
        wires: PRESET_BAS_HIGHSCOPE.wires,
        plcProgram: PRESET_BAS_HIGHSCOPE.plcProgram,
      },
      {
        userId: createdUser.id,
        name: PRESET_PANEL_UTAMA.name,
        description: PRESET_PANEL_UTAMA.description,
        settings: PRESET_PANEL_UTAMA.settings,
        rails: PRESET_PANEL_UTAMA.rails,
        components: PRESET_PANEL_UTAMA.components,
        busbars: PRESET_PANEL_UTAMA.busbars,
        combBusbars: PRESET_PANEL_UTAMA.combBusbars,
        ducts: PRESET_PANEL_UTAMA.ducts || [],
        wires: PRESET_PANEL_UTAMA.wires,
        plcProgram: PRESET_PANEL_UTAMA.plcProgram,
      },
      {
        userId: createdUser.id,
        name: PRESET_APARTMENT_1PH.name,
        description: PRESET_APARTMENT_1PH.description,
        settings: PRESET_APARTMENT_1PH.settings,
        rails: PRESET_APARTMENT_1PH.rails,
        components: PRESET_APARTMENT_1PH.components,
        busbars: PRESET_APARTMENT_1PH.busbars,
        combBusbars: PRESET_APARTMENT_1PH.combBusbars,
        ducts: PRESET_APARTMENT_1PH.ducts || [],
        wires: PRESET_APARTMENT_1PH.wires,
        plcProgram: PRESET_APARTMENT_1PH.plcProgram,
      },
      {
        userId: createdUser.id,
        name: PRESET_PLC_PICK_PLACE.name,
        description: PRESET_PLC_PICK_PLACE.description,
        settings: PRESET_PLC_PICK_PLACE.settings,
        rails: PRESET_PLC_PICK_PLACE.rails,
        components: PRESET_PLC_PICK_PLACE.components,
        busbars: PRESET_PLC_PICK_PLACE.busbars,
        combBusbars: PRESET_PLC_PICK_PLACE.combBusbars,
        ducts: PRESET_PLC_PICK_PLACE.ducts || [],
        wires: PRESET_PLC_PICK_PLACE.wires,
        plcProgram: PRESET_PLC_PICK_PLACE.plcProgram,
      },
    ]);

    const rawToken = crypto.randomBytes(32).toString('hex');
    await db.insert(sessions).values({
      userId: createdUser.id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });

    return res.status(201).json({ token: rawToken, user: createdUser });
  });

  // Login
  app.post('/api/auth/login', async (req, res) => {
    if (!db || !dbStatus.connected) {
      return res.status(503).json({
        error: 'PostgreSQL database is not connected. Set DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in Secrets.',
      });
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email and password are required' });
    }

    const email = parsed.data.email.toLowerCase();
    const [found] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!found) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await verifyPassword(parsed.data.password, found.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    await db.insert(sessions).values({
      userId: found.id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });

    return res.json({
      token: rawToken,
      user: {
        id: found.id,
        email: found.email,
        fullName: found.fullName,
        role: found.role,
      },
    });
  });

  // Current User
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    return res.json({ user: req.user });
  });

  // Logout
  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (db && req.sessionTokenHash) {
      await db.delete(sessions).where(eq(sessions.tokenHash, req.sessionTokenHash));
    }
    return res.json({ ok: true });
  });

  // List User Projects
  app.get('/api/projects', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rows = await db!
      .select()
      .from(projects)
      .where(eq(projects.userId, req.user!.id))
      .orderBy(desc(projects.updatedAt));

    return res.json({ projects: rows.map((r) => ensureProjectDimensions(r)) });
  });

  // Create Project
  app.post('/api/projects', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = projectPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project payload' });
    }

    const data = ensureProjectDimensions(parsed.data) as unknown as Omit<PanelProject, 'id'>;
    const shareSlug = data.isPublic ? crypto.randomBytes(8).toString('hex') : null;

    const [created] = await db!
      .insert(projects)
      .values({
        userId: req.user!.id,
        name: data.name,
        description: data.description,
        settings: data.settings,
        rails: data.rails,
        components: data.components,
        busbars: data.busbars,
        combBusbars: data.combBusbars,
        ducts: data.ducts || [],
        wires: data.wires,
        plcProgram: data.plcProgram,
        isPublic: Boolean(data.isPublic),
        shareSlug,
      })
      .returning();

    return res.status(201).json({ project: ensureProjectDimensions(created) });
  });

  // Get Project by ID (Owner checked)
  app.get('/api/projects/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const projectId = String(req.params.id);
    if (!z.string().uuid().safeParse(projectId).success) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const [found] = await db!
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, req.user!.id)))
      .limit(1);

    if (!found) {
      return res.status(404).json({ error: 'Project not found' });
    }
    return res.json({ project: ensureProjectDimensions(found) });
  });

  // Update Project (Owner checked)
  app.put('/api/projects/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const projectId = String(req.params.id);
    if (!z.string().uuid().safeParse(projectId).success) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const parsed = projectPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project payload' });
    }

    const [existing] = await db!
      .select({ id: projects.id, shareSlug: projects.shareSlug })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, req.user!.id)))
      .limit(1);

    if (!existing) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const data = ensureProjectDimensions(parsed.data) as unknown as Omit<PanelProject, 'id'>;
    const shareSlug = data.isPublic ? existing.shareSlug || crypto.randomBytes(8).toString('hex') : existing.shareSlug;

    const [updated] = await db!
      .update(projects)
      .set({
        name: data.name,
        description: data.description,
        settings: data.settings,
        rails: data.rails,
        components: data.components,
        busbars: data.busbars,
        combBusbars: data.combBusbars,
        ducts: data.ducts || [],
        wires: data.wires,
        plcProgram: data.plcProgram,
        isPublic: Boolean(data.isPublic),
        shareSlug,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), eq(projects.userId, req.user!.id)))
      .returning();

    return res.json({ project: ensureProjectDimensions(updated) });
  });

  // Delete Project
  app.delete('/api/projects/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const projectId = String(req.params.id);
    if (!z.string().uuid().safeParse(projectId).success) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const deleted = await db!
      .delete(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, req.user!.id)))
      .returning({ id: projects.id });

    if (deleted.length === 0) {
      return res.status(404).json({ error: 'Project not found' });
    }
    return res.json({ ok: true });
  });

  // Server-side Validation & Audit Run Persistence
  app.post('/api/projects/:id/validate', requireAuth, async (req: AuthenticatedRequest, res) => {
    const projectId = String(req.params.id);
    if (!z.string().uuid().safeParse(projectId).success) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const [found] = await db!
      .select()
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.userId, req.user!.id)))
      .limit(1);

    if (!found) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const projectModel: PanelProject = {
      id: found.id,
      name: found.name,
      description: found.description,
      settings: found.settings,
      rails: found.rails,
      components: found.components,
      busbars: found.busbars,
      combBusbars: found.combBusbars,
      ducts: found.ducts || [],
      wires: found.wires,
      plcProgram: found.plcProgram,
    };

    const result = solvePanelSimulation(projectModel);

    const [savedRun] = await db!
      .insert(simulationRuns)
      .values({
        projectId: found.id,
        userId: req.user!.id,
        totalLoadKw: result.totalLoadKw,
        utilizationPct: result.panelUtilizationPct,
        criticalCount: result.criticalCount,
        warningCount: result.warningCount,
        infoCount: result.infoCount,
        plcPowerOk: result.plcPowerOk,
        issues: result.issues,
      })
      .returning();

    return res.json({ result, run: savedRun });
  });

  // Fetch Validation Run History
  app.get('/api/projects/:id/runs', requireAuth, async (req: AuthenticatedRequest, res) => {
    const projectId = String(req.params.id);
    if (!z.string().uuid().safeParse(projectId).success) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const rows = await db!
      .select()
      .from(simulationRuns)
      .where(and(eq(simulationRuns.projectId, projectId), eq(simulationRuns.userId, req.user!.id)))
      .orderBy(desc(simulationRuns.createdAt))
      .limit(20);

    return res.json({ runs: rows });
  });

  // Public Share Read-Only Endpoint
  app.get('/api/share/:slug', async (req, res) => {
    if (!db || !dbStatus.connected) {
      return res.status(503).json({ error: 'Database unavailable' });
    }
    const slug = String(req.params.slug);
    const [found] = await db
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
        wires: projects.wires,
        plcProgram: projects.plcProgram,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(and(eq(projects.shareSlug, slug), eq(projects.isPublic, true)))
      .limit(1);

    if (!found) {
      return res.status(404).json({ error: 'Shared panel not found' });
    }
    return res.json({ project: ensureProjectDimensions(found) });
  });

  // Server-side AI Panel Engineering Agent (uses AI_BASE_URL, AI_SECRET, AI_MODEL)
  const aiRequestSchema = z.object({
    prompt: z.string().trim().min(1).max(2000),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().max(4000),
        })
      )
      .max(12)
      .optional()
      .default([]),
    project: projectPayloadSchema.extend({ id: z.string().optional() }),
  });

  app.post('/api/ai-agent', async (req, res) => {
    const rawBaseUrl = process.env.AI_BASE_URL?.trim();
    const apiSecret = process.env.AI_SECRET?.trim();
    const modelName = process.env.AI_MODEL?.trim();

    if (!rawBaseUrl || !apiSecret || !modelName) {
      return res.status(503).json({
        error:
          'AI Agent is not configured yet. Please set AI_BASE_URL, AI_SECRET, and AI_MODEL in your environment Secrets.',
      });
    }

    let endpointUrl: string;
    try {
      const parsedUrl = new URL(rawBaseUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return res.status(400).json({ error: 'Invalid AI_BASE_URL protocol' });
      }
      if (parsedUrl.hostname === '169.254.169.254') {
        return res.status(400).json({ error: 'Disallowed AI_BASE_URL host' });
      }
      const cleanPath = parsedUrl.pathname.replace(/\/+$/, '');
      endpointUrl = cleanPath.endsWith('/chat/completions')
        ? parsedUrl.toString()
        : `${parsedUrl.origin}${cleanPath}/chat/completions`;
    } catch {
      return res.status(400).json({ error: 'Invalid AI_BASE_URL format' });
    }

    const parsed = aiRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI request payload' });
    }

    const { prompt, history, project: rawProject } = parsed.data;
    const projectModel = ensureProjectDimensions(rawProject) as unknown as PanelProject;
    const bounds = getActivePanelBounds(projectModel);

    const catalogSummary = COMPONENT_CATALOG.filter((c) => c.type !== 'WIRING_DUCT')
      .map((c) => `- id: "${c.id}" | name: "${c.name}" | type: ${c.type} | brand: ${c.brand} | modules: ${c.defaultModules} | poles: ${c.defaultPoles}`)
      .join('\n');

    const railOccupancy = projectModel.rails.map((rail, idx) => {
      const compsOnRail = projectModel.components
        .filter((c) => c.railId === rail.id)
        .sort((a, b) => a.positionMod - b.positionMod);
      const freeRanges: Array<{ startMod: number; endMod: number }> = [];
      let cursor = 0;
      for (const c of compsOnRail) {
        if (c.positionMod > cursor + 0.05) {
          freeRanges.push({ startMod: Number(cursor.toFixed(2)), endMod: Number(c.positionMod.toFixed(2)) });
        }
        cursor = Math.max(cursor, c.positionMod + c.modules);
      }
      if (cursor < rail.modulesCapacity - 0.05) {
        freeRanges.push({ startMod: Number(cursor.toFixed(2)), endMod: rail.modulesCapacity });
      }
      return {
        railIndex: idx,
        id: rail.id,
        name: rail.name,
        y: rail.y,
        x: rail.x ?? 95,
        modulesCapacity: rail.modulesCapacity,
        maxFittingModulesInsideEnclosure: maxFittingModulesOnRail(rail, bounds),
        usedModules: Number(compsOnRail.reduce((s, c) => s + c.modules, 0).toFixed(2)),
        occupiedSlots: compsOnRail.map((c) => ({
          id: c.id,
          name: c.name,
          startMod: c.positionMod,
          endMod: Number((c.positionMod + c.modules).toFixed(2)),
        })),
        freeRanges,
      };
    });

    const optimalPreview = findOptimalPanelDimensions(projectModel, { preferVertical: true });
    const fittingStandardSizes = optimalPreview.testedCandidates
      .filter((c) => c.fits)
      .slice(0, 5)
      .map(
        (c) =>
          `${c.widthMm}×${c.heightMm}mm (${c.railsCount}×${c.modulesPerRail}m, ${c.railUtilizationPct}% fill)`
      );

    const panelSummary = {
      name: projectModel.name,
      panelDimensionsMm: { widthMm: bounds.widthMm, heightMm: bounds.heightMm },
      recommendedOptimalSize: optimalPreview.best
        ? `${optimalPreview.best.metrics.widthMm}×${optimalPreview.best.metrics.heightMm}mm (${optimalPreview.best.metrics.railsCount}×${optimalPreview.best.metrics.modulesPerRail}m, ${optimalPreview.best.metrics.railUtilizationPct}% rail fill, ${optimalPreview.best.metrics.emptyBottomMm}mm bottom margin)`
        : null,
      fittingStandardSizes,
      activeBoundsPx: {
        x: bounds.x,
        y: bounds.y,
        right: bounds.right,
        bottom: bounds.bottom,
        w: bounds.w,
        h: bounds.h,
      },
      settings: projectModel.settings,
      rails: railOccupancy,
      ducts: (projectModel.ducts || []).map((d) => ({
        id: d.id,
        label: d.label,
        orientation: d.orientation,
        x: d.x,
        y: d.y,
        lengthPx: d.lengthPx,
        widthPx: 42,
      })),
      busbars: projectModel.busbars.map((b) => ({
        id: b.id,
        kind: b.kind,
        label: b.label,
        orientation: b.orientation || (b.kind === 'PE' ? 'vertical' : 'horizontal'),
        x: b.x,
        y: b.y,
        terminalsCount: b.terminalsCount,
      })),
      wiresCount: projectModel.wires.length,
    };

    const systemPrompt = `You are Panel Studio AI Engineer. You help engineers design and modify DIN-rail electrical & PLC automation panels by returning a strict JSON object with this exact shape:
{
  "reply": "Clear explanation in the user's language (Indonesian or English) summarizing what was changed or answered.",
  "actions": [ ... ]
}

Supported actions (each object in "actions" must match one of these exact schemas):
1. { "type": "resize_panel", "panelWidthMm"?: number (260..1600), "panelHeightMm"?: number (280..1400), "modulesPerRail"?: number (4..36), "railCount"?: number (1..6), "phases"?: 1|3, "grounding"?: "TN-C-S"|"TN-S"|"TT", "maxPowerKw"?: number, "railNames"?: string[], "reflowComponents"?: boolean }
2. { "type": "add_components", "items": [{ "catalogId": string, "qty": number (1..36), "railIndex"?: number (0-based), "positionMod"?: number, "name"?: string, "ratingA"?: number, "zone"?: string, "modules"?: number (1..12) }], "autoWire"?: boolean }
3. { "type": "remove_components", "componentIds"?: string[], "matchNameOrType"?: string }
4. { "type": "update_component", "componentId": string, "patch": { "name"?: string, "ratingA"?: number, "curve"?: "B"|"C"|"D", "zone"?: string, "railIndex"?: number, "positionMod"?: number, "loadKw"?: number, "cableCrossSectionMm2"?: number, "isOn"?: boolean } }
5. { "type": "rebuild_ducting", "mode": "perimeter-and-interrail" | "horizontal-only" | "custom", "customDucts"?: [{ "label": string, "orientation": "horizontal"|"vertical", "x": number, "y": number, "lengthPx": number }] }
6. { "type": "reroute_wires", "rebuildDuctingFirst"?: boolean }
7. { "type": "relayout_panel", "resizeToFit"?: boolean, "optimizeSize"?: boolean, "targetWidthMm"?: number, "targetHeightMm"?: number, "groupSimilar"?: boolean, "rerouteWires"?: boolean }
8. { "type": "optimize_panel_size", "preferVertical"?: boolean, "keepSpareCapacityPct"?: number (0..40), "groupSimilar"?: boolean, "rerouteWires"?: boolean }

Available Catalog IDs:
${catalogSummary}

Current Panel Spatial Snapshot (scale 2px = 1mm; active interior bounds x=${bounds.x}..${bounds.right}, y=${bounds.y}..${bounds.bottom}; 1 module = 52px width, component body height = 152px centered on rail.y [rail.y-76 .. rail.y+76]):
${JSON.stringify(panelSummary)}

Panel Architecture & Layout Paradigm Rules:
- STANDARD DEFAULT ENCLOSURE: Vertical 300×400mm (30×40cm, 8 modules per DIN rail, stacked downward top-to-bottom).
- COLUMN HIERARCHY (LEFT TO RIGHT):
  1. Leftmost vertical column (x ≈ 22px): Vertical Busbars (PE, N, +24V, 0V stacked cleanly vertically without overlapping; adaptively sized to used terminals).
  2. Next vertical column (x ≈ 54px, width 42px): Vertical 3.5cm Left Riser wiring duct running vertically.
  3. Main working bay (x ≥ 120px): Top-down DIN rails stacked downward cleanly, separated by horizontal Inter-Rail 3.5cm ducts centered between rails.
- TOP-DOWN FLOW & SIMILAR COMPONENT CLUSTERING:
  - Arrange circuits top-to-bottom: Incomers/RCD/SPD/Metering on Rail 1 -> Branch MCBs grouped side-by-side -> Contactors/Relays grouped together -> PSUs/PLC/Network modules below.
  - Keep identical or similar components adjacent next to each other.
- AUTO-RELAYOUT & ENCLOSURE SIZE OPTIMIZATION:
  - Both "resize_panel" and "relayout_panel" automatically re-wrap components across rails, adjust rail counts/spacing, rebuild 3.5cm ducts, and size vertical busbars adaptively to fit target enclosure bounds without overflow.
  - Whenever the user asks to optimize enclosure size, reduce wasted empty space, shrink/downsize to a smaller standard cabinet, or test which standard size fits best, emit "optimize_panel_size" (pre-evaluated candidates are listed in "fittingStandardSizes" and "recommendedOptimalSize").
  - When the user specifies an exact enclosure size (e.g. "ubah ke 300x400mm"), emit "resize_panel" with "panelWidthMm", "panelHeightMm", and "reflowComponents": true.

Strict Active Enclosure Boundary & Anti-Overlap Rules:
- NO OVERFLOW ALLOWED: Every DIN rail, component, 3.5cm duct, busbar, and wire MUST stay strictly inside the active panel enclosure bounds [x=${bounds.x}..${bounds.right}, y=${bounds.y}..${bounds.bottom}] (${bounds.widthMm}×${bounds.heightMm}mm).
- ALWAYS check "panelDimensionsMm", "activeBoundsPx", and each rail's "freeRanges" and "occupiedSlots" before choosing "railIndex" and "positionMod". NEVER place or move a component so [positionMod, positionMod + modules] overlaps any existing occupiedSlot or exceeds modulesCapacity or active bounds.
- If existing rails inside the current "panelWidthMm × panelHeightMm" lack enough free modules or vertical room for a new rail, emit "resize_panel" (or "optimize_panel_size") BEFORE adding components.
- Horizontal 3.5cm ducts (height 42px) and vertical 3.5cm ducts (width 42px) must fit strictly within activeBoundsPx and NEVER overlap DIN components or busbars.
- Busbars support 9 selectable signal types: N, PE, GND DC, 24V DC, 12VDC, 5VDC, L1, L2, L3, and should default to vertical orientation along the far-left column (before the left vertical duct) and NEVER overlap ducts, rails, or other busbars.
- MAX 2 WIRES PER PORT & BUSBAR BRANCHING: Never stack >2 wires on a single terminal port (e.g., an MCB/RCD phase output). When >2 branches share a signal (L1/L2/L3/N/PE/+24V/+12V/+5V/0V/COM), automatically reuse an existing matching signal busbar, create a new signal-matched busbar inside the left busbar zone, or tap a spare downstream pin that still has <2 wires.

Output Rules:
- ALWAYS respond with valid JSON only (no markdown outside JSON).
- Use exact catalogId values from the catalog list above (e.g. "cat-mcb-schneider", "cat-mcb-schneider-nsx250n", "cat-busbar-terminal", "cat-meter-iem2050", "cat-meter-iem3255", "cat-contactor-chint-nch8", "cat-psu-meanwell-ndr240", "cat-plc-mitsubishi-fx5u-32mr", "cat-plc-mitsubishi-fx5u-64mr", "cat-moxa-mb3170", "cat-moxa-eds305").
- For slim 1-module Meter 1P banks, set "modules": 1 on "cat-meter-iem2050".
- When the user asks to reroute wires, rearrange ducting, regroup components, optimize/shrink/resize the enclosure, or add components with routing, include the appropriate actions ("optimize_panel_size", "relayout_panel", "resize_panel", "rebuild_ducting", "reroute_wires").
- If the user only asks an engineering question without requesting changes, return "actions": [].`;

    try {
      const upstreamRes = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiSecret}`,
        },
        body: JSON.stringify({
          model: modelName,
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            ...history.map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: prompt },
          ],
        }),
      });

      const rawText = await upstreamRes.text();
      if (!upstreamRes.ok) {
        return res.status(502).json({
          error: `AI provider returned HTTP ${upstreamRes.status}: ${rawText.slice(0, 240)}`,
        });
      }

      const completion = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = completion.choices?.[0]?.message?.content?.trim() || '';

      // Extract JSON payload even if wrapped in ```json fences
      const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const jsonStr = fenced ? fenced[1].trim() : content;

      let aiParsed: { reply?: string; actions?: unknown[] };
      try {
        aiParsed = JSON.parse(jsonStr);
      } catch {
        return res.json({
          reply: content || 'AI returned a non-JSON response.',
          actions: [],
          changeLog: [],
          project: projectModel,
          simulationSummary: null,
        });
      }

      const actionsResult = z.array(aiActionSchema).safeParse(aiParsed.actions || []);
      const validActions = actionsResult.success ? actionsResult.data : [];

      const { project: mutatedProject, changeLog } = applyAiPanelActions(
        projectModel,
        validActions,
        COMPONENT_CATALOG
      );
      const sim = solvePanelSimulation(mutatedProject);

      return res.json({
        reply:
          typeof aiParsed.reply === 'string' && aiParsed.reply.trim()
            ? aiParsed.reply
            : changeLog.length > 0
            ? changeLog.join(' · ')
            : 'Panel updated.',
        actions: validActions,
        changeLog,
        project: mutatedProject,
        simulationSummary: {
          totalLoadKw: sim.totalLoadKw,
          criticalCount: sim.criticalCount,
          warningCount: sim.warningCount,
          plcPowerOk: sim.plcPowerOk,
        },
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach AI provider',
      });
    }
  });

  // Mount Vite or Static Production Build
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`[Panel Studio] Server listening on http://0.0.0.0:${port} (DB connected: ${dbStatus.connected})`);
  });
}

startServer().catch((err) => {
  console.error('[Panel Studio] Fatal startup error:', err);
  process.exit(1);
});
