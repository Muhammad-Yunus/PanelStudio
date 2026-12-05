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
import { aiActionSchema, applyAiPanelActions, type AiPanelAction } from './src/engine/aiPanelActions.ts';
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
    cables: Array.isArray(projLike.cables) ? projLike.cables : [],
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
  cables: z.array(z.record(z.string(), z.unknown())).optional().default([]),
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
  app.use(express.json({ limit: '15mb' }));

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
        cables: data.cables || [],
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
        cables: data.cables || [],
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
      cables: found.cables || [],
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
        cables: projects.cables,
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
  const aiImageSchema = z.object({
    name: z.string().max(160).optional(),
    dataUrl: z
      .string()
      .max(6_000_000)
      .refine(
        (s) => /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s),
        'Invalid image attachment format'
      ),
  });

  const aiRequestSchema = z.object({
    prompt: z.string().trim().max(2000).optional().default(''),
    images: z.array(aiImageSchema).max(4).optional().default([]),
    referenceImages: z.array(aiImageSchema).max(4).optional().default([]),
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
    undoAvailableCount: z.number().int().min(0).max(100).optional().default(0),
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

    const {
      prompt: rawPrompt,
      images,
      referenceImages,
      history,
      undoAvailableCount,
      project: rawProject,
    } = parsed.data;
    const effectiveImages = images.length > 0 ? images : referenceImages;
    const isUsingSessionRefImage = images.length === 0 && referenceImages.length > 0;
    const prompt =
      rawPrompt.trim() ||
      (effectiveImages.length > 0
        ? 'Analisis gambar referensi panel atau diagram kelistrikan ini, lalu susun atau perbarui desain panel agar sesuai dengan gambar rujukan tersebut.'
        : '');
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt atau gambar rujukan harus diisi.' });
    }

    const projectModel = ensureProjectDimensions(rawProject) as unknown as PanelProject;
    const bounds = getActivePanelBounds(projectModel);

    const catalogSummary = COMPONENT_CATALOG.filter((c) => c.type !== 'WIRING_DUCT')
      .map(
        (c) =>
          `- id: "${c.id}" | name: "${c.name}" (${c.shortDesc}) | type: ${c.type} | brand: ${c.brand} | poles: ${c.defaultPoles} | modules: ${c.defaultModules} | ratingA: ${c.defaultRatingA}${c.defaultMountType ? ` | mount: ${c.defaultMountType}` : ''}`
      )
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
          catalogId: c.catalogId,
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

    const inventoryMap = new Map<
      string,
      { catalogId: string; name: string; type: string; count: number; componentIds: string[] }
    >();
    for (const c of projectModel.components) {
      const existing = inventoryMap.get(c.catalogId);
      if (existing) {
        existing.count += 1;
        existing.componentIds.push(c.id);
      } else {
        inventoryMap.set(c.catalogId, {
          catalogId: c.catalogId,
          name: c.name.replace(/\s+#\d+$/, ''),
          type: c.type,
          count: 1,
          componentIds: [c.id],
        });
      }
    }
    const componentInventory = Array.from(inventoryMap.values());
    const duplicatedComponents = componentInventory.filter((item) => item.count > 1);
    const doorMountedComponents = projectModel.components
      .filter((c) => c.mountType === 'panel_door')
      .map((c) => ({
        id: c.id,
        name: c.name,
        catalogId: c.catalogId,
      }));

    const panelSummary = {
      name: projectModel.name,
      undoAvailableCount,
      totalComponents: projectModel.components.length,
      componentInventory,
      duplicatedComponents,
      doorMountedComponents,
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
      cables: (projectModel.cables || []).map((c) => ({
        id: c.id,
        direction: c.direction,
        cableType: c.cableType,
        label: c.label,
        cores: c.cores,
        crossSectionMm2: c.crossSectionMm2,
        entrySide: c.entrySide,
        targetEntityId: c.targetEntityId,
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
2. { "type": "add_components", "items": [{ "catalogId": string, "qty": number (1..36), "railIndex"?: number (0-based), "positionMod"?: number, "name"?: string, "ratingA"?: number, "zone"?: string, "modules"?: number (1..12) }], "autoWire"?: boolean, "replaceExisting"?: boolean }
3. { "type": "remove_components", "componentIds"?: string[], "matchNameOrType"?: string, "all"?: boolean }
4. { "type": "update_component", "componentId": string, "patch": { "name"?: string, "ratingA"?: number, "curve"?: "B"|"C"|"D", "zone"?: string, "railIndex"?: number, "positionMod"?: number, "loadKw"?: number, "cableCrossSectionMm2"?: number, "isOn"?: boolean } }
5. { "type": "rebuild_ducting", "mode": "perimeter-and-interrail" | "horizontal-only" | "custom", "customDucts"?: [{ "label": string, "orientation": "horizontal"|"vertical", "x": number, "y": number, "lengthPx": number }] }
6. { "type": "reroute_wires", "rebuildDuctingFirst"?: boolean }
7. { "type": "relayout_panel", "resizeToFit"?: boolean, "optimizeSize"?: boolean, "targetWidthMm"?: number, "targetHeightMm"?: number, "groupSimilar"?: boolean, "rerouteWires"?: boolean }
8. { "type": "optimize_panel_size", "preferVertical"?: boolean, "keepSpareCapacityPct"?: number (0..40), "groupSimilar"?: boolean, "rerouteWires"?: boolean }
9. { "type": "add_cable", "direction": "in" | "out", "cableType"?: "NYM"|"NYY"|"NYFGBY"|"NYMHY"|"N2XY"|"NYA"|"LIYCY", "cores"?: 1..5, "crossSectionMm2"?: number, "lengthM"?: number, "entrySide"?: "top"|"bottom", "label"?: string, "targetEntityId"?: string, "phaseAssignment"?: "L1"|"L2"|"L3"|"3P", "destinationNote"?: string, "autoWire"?: boolean }
10. { "type": "update_cable", "cableId": string, "patch": { "direction"?: "in"|"out", "cableType"?: "NYM"|"NYY"|"NYFGBY"|"NYMHY"|"N2XY"|"NYA"|"LIYCY", "label"?: string, "cores"?: 1..5, "crossSectionMm2"?: number, "lengthM"?: number, "entrySide"?: "top"|"bottom", "phaseAssignment"?: "L1"|"L2"|"L3"|"3P", "targetEntityId"?: string, "destinationNote"?: string } }
11. { "type": "remove_cable", "cableIds"?: string[], "matchLabel"?: string }
12. { "type": "clear_panel", "keepSettings"?: boolean, "keepRails"?: boolean }
13. { "type": "deduplicate_components", "maxPerCatalogId"?: number (1..36), "limitsByCatalogId"?: { [catalogId: string]: number }, "keepIds"?: string[], "catalogIds"?: string[], "relayoutAndReroute"?: boolean }
14. { "type": "undo_changes", "steps"?: number (1..20) }

Available Catalog IDs:
${catalogSummary}

Current Panel Spatial Snapshot (scale 2px = 1mm; active interior bounds x=${bounds.x}..${bounds.right}, y=${bounds.y}..${bounds.bottom}; 1 module = 52px width, component body height = 152px centered on rail.y [rail.y-76 .. rail.y+76]):
${JSON.stringify(panelSummary)}

Panel Architecture & Layout Paradigm Rules:
- COMPACT STANDARD ENCLOSURE SIZING BY MODULE COUNT (target <= 80% rail fill; upgrade to next larger size if > 80%):
  - Small (<= 14 total modules): "panelWidthMm": 400, "panelHeightMm": 500 (500×400×200mm).
  - Compact/Medium (15–26 total modules, e.g. 1× MCCB NSX250N + 2× MCB 3P + 6–12× MCB 1P): "panelWidthMm": 400, "panelHeightMm": 600 (600×400×200mm) or "panelWidthMm": 500, "panelHeightMm": 700 (700×500×200mm).
  - Multi-rail industrial (27–48 total modules): "panelWidthMm": 600, "panelHeightMm": 800 (800×600×250mm) or "panelWidthMm": 600, "panelHeightMm": 1000 (1000×600×250mm).
  - Large high-density (49+ total modules): "panelWidthMm": 800, "panelHeightMm": 1200 (1200×800×300mm) or "panelWidthMm": 800, "panelHeightMm": 1400 (1400×800×300mm).
  - On "resize_panel", ALWAYS OMIT "modulesPerRail" so DIN rails automatically span the full effective interior width (Box Width - Vertical Ducting - Busbar Zone), never leaving narrow 6-module stub rails!
- MINIMUM COMPLETE PANEL REQUIREMENT & FIELD-PRACTITIONER 3-PHASE TOPOLOGY (CRITICAL):
  - Whenever building a 3-phase distribution panel (e.g. "buatkan panel kelistrikan 1 mcb 3 phasa terhubung ke mcb 1phasa", "kabel 3 fasa masuk ke mcb 3 fasa lalu disebar ke 3 mcb 1 fasa", or Senior Electrical Engineer distribution panel prompts), ALWAYS include BOTH the 3-phase incomer ("cat-mcb-schneider-nsx250n" for >63A MCCB or "cat-mcb-schneider-3p" for <=63A 3P) AND the branch MCBs ("cat-mcb-schneider" 1P balanced across R/L1, S/L2, T/L3 + any requested "cat-mcb-schneider-3p" 3P feeders), set "phases": 3 in resize_panel, and ALWAYS set "autoWire": true on "add_components".
  - FIELD-PRACTITIONER FLOW:
    - Main Incomer (MCCB NSX250N / Main 3P MCB) sits on the dedicated lower power bay rail receiving the bottom incoming 3-phase cable ("NYFGBY" / "NYY" 5 cores), feeding dedicated vertical R(L1)/S(L2)/T(L3) phase busbars alongside PE & N in the left busbar columns.
    - Branch 1P MCBs (load-balanced R-S-T) and downstream 3P branch MCBs sit cleanly on the upper branch rail(s) separated by 3.5cm horizontal Inter-Rail & Top Trunking ducts, with outgoing field cables cleanly paired 1-to-1.
- ANTI-DUPLICATION & UNDO RULES (CRITICAL — READ componentInventory & undoAvailableCount FIRST):
  - BEFORE emitting "add_components", ALWAYS inspect "componentInventory" and "duplicatedComponents" in Current Panel Spatial Snapshot!
  - NEVER blindly re-add components that already exist on canvas (e.g. PLC FX5U, Power Meter iEM2050, Modbus Gateway MOXA, Ethernet Switch, Main MCCB/Isolator, or full Contactor banks) without clearing/replacing first!
  - If the user says they see duplicates ("kamu melakukan duplicate", "hapus duplikat", "perbaiki sekarang", "double", "kebanyakan komponen") OR asks to redesign/rebuild/fix the panel from scratch on an already populated canvas:
    - Option A (clean fix / trim duplicates): emit { "type": "deduplicate_components", "limitsByCatalogId": { ...exact desired qty per catalogId... }, "relayoutAndReroute": true }! Example: if panel has 4× iEM2050, 16× NCH8, 3× EDS-305, 2× MB3170, 3× FX5U-16MR and should have 1 PLC, 1 Meter, 1 Switch, 1 Gateway, 8 Contactors -> emit "deduplicate_components" with "limitsByCatalogId": { "cat-meter-iem2050": 1, "cat-contactor-chint-nch8": 8, "cat-moxa-eds305": 1, "cat-moxa-mb3170": 1, "cat-plc-mitsubishi-fx5u-16mr": 1 }!
    - Option B (clean rebuild): emit { "type": "clear_panel" } BEFORE "resize_panel" and "add_components", OR set "replaceExisting": true on "add_components"!
  - If the user asks ONLY to add extra items ("tambahkan 2 contactor lagi"), emit ONLY the delta qty (2) with "replaceExisting": false.
  - UNDO CAPABILITY: Whenever the user asks to undo/revert/cancel ("undo", "batalkan", "batal", "kembalikan", "balikkan", "revert", "rollback"):
    - Check "undoAvailableCount" in Current Panel Spatial Snapshot.
    - If "undoAvailableCount" > 0, emit [{ "type": "undo_changes", "steps": 1 }] (or requested N steps, max undoAvailableCount).
    - If "undoAvailableCount" === 0 and user wants to reset/start over, offer or perform "clear_panel" only if they asked to clear/reset.
  - AVOID DUPLICATE CABLES & REDUNDANT DUCT REBUILDS: When designing/building a panel with "add_components" and "autoWire": true, do NOT append "rebuild_ducting" afterwards (it runs automatically), and omit "railIndex"/"positionMod" so smart packing lays out compact, aligned tiers without extra "AI Expansion" rails.
- COLUMN HIERARCHY (LEFT TO RIGHT):
  1. Leftmost vertical columns: Col 1 (PE, N), Col 2 (L1/R, L2/S, L3/T phase busbars).
  2. Vertical 3.5cm Left Riser wiring duct connecting Top Trunking, Inter-Rail Trunking, and Bottom Trunking (plus Right Riser on >=500mm boxes).
  3. Main working bay: Full-width DIN rails separated by Top Trunking, horizontal Inter-Rail 3.5cm ducts, and Bottom Trunking.
- STRICT HARDWARE MOUNTING REALISM:
  - 22mm Pilot Lamps ("cat-indicator-schneider", Harmony XB4) mount on the PANEL DOOR (not on DIN rails!).
  - ComPacT NSX250N MCCB ("cat-mcb-schneider-nsx250n", 250A 3P molded-case breaker) bolts onto the steel BACKPLATE.
  - Field sensors, valves, and external actuators must NEVER be placed as imaginary DIN-rail boxes — terminate field wiring via DIN-rail Push-In Terminal Block strips ("cat-terminal-block-pt25", "cat-terminal-block-io") and Cable In/Out glands ("add_cable").

- REFERENCE IMAGE REPLICATION (CRITICAL WHEN USER ATTACHES OR REFERS TO AN IMAGE):
  - Carefully inspect the ENTIRE reference photo from top to bottom and left to right:
    1. **Count ALL DIN rail rows** and **exact breaker count on EVERY row** (e.g. 3 upper rails × 6 MCB 1P = 18 × "cat-mcb-schneider", plus bottom rail breakers — NEVER shrink 18 breakers down to 4!).
    2. **Identify main incomer & power bay devices correctly**:
       - Large dark grey/black molded-case breaker with trip dial/red accent ("Schneider ComPacT NSX") -> use **"cat-mcb-schneider-nsx250n"** (MCCB 250A 3P), NEVER replace it with "cat-cross-module" or "cat-terminal-block-pt25"!
       - Rotary load-break switch / main isolator -> use **"cat-isolator-abb"** (3P Isolator).
       - 3-pole or 4-pole DIN MCBs -> use **"cat-mcb-schneider-3p"** (qty matching count, e.g. 2).
       - Surge Protective Device (SPD arresters with status windows) -> use **"cat-spd-abb"**.
       - Copper vertical phase busbars (L1/L2/L3) & N/PE bars are automatically created when "autoWire": true on 3-phase layouts — do NOT add "cat-cross-module" or "cat-terminal-block-pt25" unless you genuinely see DIN terminal strips!
    3. **Clean up mismatched canvas items first**: If the current panel already has wrong/placeholder components (visible in componentInventory/occupiedSlots above) and the user asks to fix/match/remake the panel ("sangat beda", "cek lagi", "perbaiki", "sesuaikan", "lakukan"), emit **"clear_panel"** (or **"replaceExisting": true**) BEFORE **"resize_panel"** and **"add_components"**.
    4. **NEVER stall or defer**: NEVER return "Mohon tunggu sebentar", "Saya akan menghapus...", or "Mari kita lakukan perubahan ini" with "actions": [] when the user asks to build, fix, deduplicate, undo, match, check & update, or apply. Always output concrete executable JSON objects in "actions" immediately!

Output Rules:
- ALWAYS respond with valid JSON only (no markdown outside JSON).
- When user asks for layout, component specs, busbar, ducting, and BOM, include a concise structured engineering summary & BOM in "reply" alongside the concrete "actions" array.
- Use exact catalogId values from the catalog list above.
- For slim 1-module Meter 1P banks, set "modules": 1 on "cat-meter-iem2050".
- Omit "railIndex"/"positionMod" locks and omit "modulesPerRail" when building multi-breaker panels so auto-packing & 3-phase flow layout arrange every row cleanly across the full rail width without overlaps or oversized empty boxes.
- If the user only asks an engineering question without requesting changes, return "actions": [].`;

    const promptWithRefContext = isUsingSessionRefImage
      ? `[Konteks: Pengguna masih merujuk pada gambar referensi panel yang dilampirkan sebelumnya di sesi ini. Periksa gambar tersebut dengan teliti dan bandingkan dengan kondisi panel saat ini.]\n${prompt}`
      : prompt;

    const userMessageContent =
      effectiveImages.length > 0
        ? [
            { type: 'text', text: promptWithRefContext },
            ...effectiveImages.map((img) => ({
              type: 'image_url',
              image_url: { url: img.dataUrl, detail: 'high' },
            })),
          ]
        : promptWithRefContext;

    const callUpstreamAi = async (messages: Array<{ role: string; content: unknown }>, temp = 0.15) => {
      const upstreamRes = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiSecret}`,
        },
        body: JSON.stringify({
          model: modelName,
          temperature: temp,
          messages,
        }),
      });
      const rawText = await upstreamRes.text();
      if (!upstreamRes.ok) {
        throw new Error(`AI provider returned HTTP ${upstreamRes.status}: ${rawText.slice(0, 240)}`);
      }
      const completion = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return completion.choices?.[0]?.message?.content?.trim() || '';
    };

    const parseAiJson = (content: string): { reply?: string; actions?: unknown[] } | null => {
      const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const jsonStr = fenced ? fenced[1].trim() : content;
      try {
        return JSON.parse(jsonStr);
      } catch {
        const firstBrace = jsonStr.indexOf('{');
        const lastBrace = jsonStr.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
          try {
            return JSON.parse(jsonStr.slice(firstBrace, lastBrace + 1));
          } catch {
            return null;
          }
        }
        return null;
      }
    };

    try {
      const baseMessages: Array<{ role: string; content: unknown }> = [
        { role: 'system', content: systemPrompt },
        ...history.map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: userMessageContent },
      ];

      let content = await callUpstreamAi(baseMessages, 0.15);
      let aiParsed = parseAiJson(content);
      if (!aiParsed) {
        return res.json({
          reply: content || 'AI returned a non-JSON response.',
          actions: [],
          changeLog: [],
          project: projectModel,
          simulationSummary: null,
        });
      }

      const extractValidActions = (rawActions: unknown): AiPanelAction[] => {
        if (!Array.isArray(rawActions)) return [];
        const out: AiPanelAction[] = [];
        for (const item of rawActions) {
          const r = aiActionSchema.safeParse(item);
          if (r.success) out.push(r.data);
        }
        return out;
      };

      let validActions = extractValidActions(aiParsed.actions);

      // Safeguard against LLM stalling ("Saya akan..." / "Mohon tunggu..." with actions: []) on BOTH image and text-only action requests
      const looksLikeUndoRequest =
        /\b(undo|batalkan|batal|kembalikan|balikkan|revert|rollback|urungkan)\b/i.test(prompt);
      const looksLikeDuplicateFixRequest =
        /\b(duplikat|duplicate|double|ganda|berlebihan|kelebihan|hapus\s+duplikat|bersihkan)\b/i.test(prompt);
      const looksLikeActionRequest =
        (looksLikeUndoRequest ||
          looksLikeDuplicateFixRequest ||
          /\b(buat|buatkan|susun|rancang|ubah|ganti|perbaiki|sesuaikan|samakan|cek\s*lagi|beda|lakukan|terapkan|ikuti|apply|fix|build|match|remake|update|tambah|tambahkan|pasang|hapus|bersihkan|reset|ulang|rapikan|rapi|kurangi|hilangkan|buang|copot|reroute|route)\b/i.test(
            prompt
          )) &&
        !/^(apakah|apa|jelaskan|mengapa|kenapa|bagaimana)\b/i.test(prompt.trim());
      const replyPromisesAction =
        typeof aiParsed.reply === 'string' &&
        /\b(saya akan|akan saya|berikut adalah langkah|mari kita lakukan|mohon tunggu|akan menghapus|akan mengubah|akan menambahkan|akan mengatur|akan membatalkan|i will|let me|here are the steps)\b/i.test(
          aiParsed.reply
        );

      if (validActions.length === 0 && (looksLikeActionRequest || replyPromisesAction)) {
        const retryInstruction =
          looksLikeUndoRequest && undoAvailableCount > 0
            ? `Pengguna meminta undo/pembatalan perubahan dan undoAvailableCount = ${undoAvailableCount}. JANGAN kembalikan actions: []. Kembalikan JSON dengan actions: [{ "type": "undo_changes", "steps": 1 }].`
            : duplicatedComponents.length > 0 || looksLikeDuplicateFixRequest
            ? 'JANGAN hanya berjanji ("Saya akan menghapus..."). Sekarang juga keluarkan JSON dengan array "actions" konkret! Gunakan "deduplicate_components" (dengan "limitsByCatalogId" sesuai jumlah masing-masing komponen yang seharusnya, plus "relayoutAndReroute": true) atau "clear_panel" + "add_components" ("replaceExisting": true) untuk membersihkan komponen duplikat yang terlihat di componentInventory & duplicatedComponents sekarang!'
            : effectiveImages.length > 0
            ? 'JANGAN menunda atau berkata "Mohon tunggu sebentar" / "Saya akan...". Sekarang juga keluarkan JSON dengan array "actions" konkret untuk mengubah panel saat ini agar sesuai gambar rujukan: gunakan clear_panel (atau replaceExisting: true), resize_panel ke ukuran memadai, dan add_components dengan SEMUA komponen & jumlah sebenarnya yang tampak pada gambar beserta autoWire: true.'
            : 'JANGAN hanya berjanji atau berkata "Saya akan...". Sekarang juga keluarkan JSON dengan array "actions" konkret (misalnya clear_panel, deduplicate_components, remove_components, resize_panel, relayout_panel, reroute_wires, add_components dengan replaceExisting: true, atau undo_changes) agar perubahan langsung diterapkan ke kanvas!';

        const retryContent = await callUpstreamAi(
          [
            ...baseMessages,
            { role: 'assistant', content },
            { role: 'user', content: retryInstruction },
          ],
          0.1
        );
        const retryParsed = parseAiJson(retryContent);
        if (retryParsed) {
          const retryValid = extractValidActions(retryParsed.actions);
          if (retryValid.length > 0) {
            aiParsed = retryParsed;
            validActions = retryValid;
          }
        }
      }

      const requestedUndoSteps = validActions
        .filter((a): a is Extract<AiPanelAction, { type: 'undo_changes' }> => a.type === 'undo_changes')
        .reduce((sum, a) => sum + (a.steps ?? 1), 0);

      if (requestedUndoSteps > 0) {
        const effectiveUndoSteps = Math.min(requestedUndoSteps, undoAvailableCount);
        return res.json({
          reply:
            effectiveUndoSteps > 0
              ? typeof aiParsed.reply === 'string' && aiParsed.reply.trim()
                ? aiParsed.reply
                : `Membatalkan ${effectiveUndoSteps} perubahan terakhir pada panel.`
              : 'Belum ada riwayat perubahan sebelumnya untuk di-undo pada sesi ini.',
          actions: validActions,
          changeLog:
            effectiveUndoSteps > 0
              ? [`Reverted ${effectiveUndoSteps} previous change(s)`]
              : [],
          undoSteps: effectiveUndoSteps,
          project: projectModel,
          simulationSummary: null,
        });
      }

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
        undoSteps: 0,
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
