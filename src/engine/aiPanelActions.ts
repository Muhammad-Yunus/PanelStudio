import { z } from 'zod';
import { COMPONENT_CATALOG } from '../data/catalog.ts';
import {
  checkPanelBoundaryOverflows,
  clampDuctToBounds,
  DOOR_PILOT_SIZE_PX,
  findNearestFreeSlotOnRail,
  findOptimalNewBusbarPlacement,
  findOptimalNewRailPlacement,
  findSmartSlotForComponent,
  getActivePanelBounds,
  getCatalogItemHeightPx,
  getComponentHeightPx,
  getDoorPanelDefaultPosition,
  getPanelDimensionsMm,
  isDuctPositionValid,
  isPanelDoorMounted,
  isRailWithinBounds,
  isSlotFreeOnRail,
  LAYOUT_DEVICE_HEIGHT,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  maxFittingModulesOnRail,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  PANEL_PX_PER_MM,
  resolveAllOverlaps,
  resolveBusbarPosition,
  resolveDuctPosition,
} from './antiOverlap.ts';
import {
  buildAutoDuctsForRails,
  computeVerticalRailPositions,
  findOptimalPanelDimensions,
  STANDARD_ENCLOSURE_SIZES,
  tryRelayoutToTargetSize,
} from './autoRelayout.ts';
import {
  autoWireCableToPanel,
  buildDefaultCable,
  clampCablePosition,
  findFreeCableX,
  getCableCoreTerminals,
  getRecommendedFeederMm2,
  suggestGlandSize,
} from './cables.ts';
import { getTerminalsForComponent } from './electricalSolver.ts';
import {
  connectWireRespectingBranchLimit,
  getTerminalWireCount,
  MAX_WIRES_PER_PORT,
} from './smartWiring.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  DinRail,
  PanelCable,
  PanelComponent,
  PanelProject,
  WireConnection,
  WireType,
} from '../types/panel.ts';

export { buildAutoDuctsForRails };

export const aiActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('resize_panel'),
    panelWidthMm: z.number().int().min(MIN_PANEL_WIDTH_MM).max(MAX_PANEL_WIDTH_MM).optional(),
    panelHeightMm: z.number().int().min(MIN_PANEL_HEIGHT_MM).max(MAX_PANEL_HEIGHT_MM).optional(),
    modulesPerRail: z.number().int().min(4).max(36).optional(),
    railCount: z.number().int().min(1).max(6).optional(),
    phases: z.union([z.literal(1), z.literal(3)]).optional(),
    grounding: z.enum(['TN-C-S', 'TN-S', 'TT']).optional(),
    maxPowerKw: z.number().min(1).max(250).optional(),
    railNames: z.array(z.string().max(80)).optional(),
    reflowComponents: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('add_components'),
    items: z
      .array(
        z.object({
          catalogId: z.string().min(1),
          qty: z.number().int().min(1).max(36).default(1),
          railIndex: z.number().int().min(0).max(5).optional(),
          positionMod: z.number().min(0).max(35).optional(),
          name: z.string().max(80).optional(),
          ratingA: z.number().min(0).max(400).optional(),
          zone: z.string().max(50).optional(),
          modules: z.number().min(1).max(12).optional(),
        })
      )
      .min(1),
    autoWire: z.boolean().optional().default(true),
    replaceExisting: z.boolean().optional().default(false),
  }),
  z.object({
    type: z.literal('remove_components'),
    componentIds: z.array(z.string()).optional(),
    matchNameOrType: z.string().max(80).optional(),
    all: z.boolean().optional().default(false),
  }),
  z.object({
    type: z.literal('update_component'),
    componentId: z.string().min(1),
    patch: z.object({
      name: z.string().max(80).optional(),
      ratingA: z.number().min(0).max(400).optional(),
      curve: z.enum(['B', 'C', 'D']).optional(),
      zone: z.string().max(50).optional(),
      railIndex: z.number().int().min(0).max(5).optional(),
      positionMod: z.number().min(0).max(35).optional(),
      loadKw: z.number().min(0).max(100).optional(),
      cableCrossSectionMm2: z.number().min(0.5).max(150).optional(),
      isOn: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('rebuild_ducting'),
    mode: z.enum(['perimeter-and-interrail', 'horizontal-only', 'custom']).default('perimeter-and-interrail'),
    customDucts: z
      .array(
        z.object({
          label: z.string().max(40),
          orientation: z.enum(['horizontal', 'vertical']),
          x: z.number().min(0).max(3000),
          y: z.number().min(0).max(3000),
          lengthPx: z.number().min(80).max(3000),
        })
      )
      .optional(),
  }),
  z.object({
    type: z.literal('reroute_wires'),
    rebuildDuctingFirst: z.boolean().optional().default(false),
  }),
  z.object({
    type: z.literal('relayout_panel'),
    resizeToFit: z.boolean().optional().default(true),
    optimizeSize: z.boolean().optional().default(false),
    targetWidthMm: z.number().int().min(MIN_PANEL_WIDTH_MM).max(MAX_PANEL_WIDTH_MM).optional(),
    targetHeightMm: z.number().int().min(MIN_PANEL_HEIGHT_MM).max(MAX_PANEL_HEIGHT_MM).optional(),
    groupSimilar: z.boolean().optional().default(true),
    rerouteWires: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('optimize_panel_size'),
    preferVertical: z.boolean().optional().default(true),
    keepSpareCapacityPct: z.number().min(0).max(40).optional().default(0),
    groupSimilar: z.boolean().optional().default(true),
    rerouteWires: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('add_cable'),
    direction: z.enum(['in', 'out']),
    cableType: z.enum(['NYM', 'NYY', 'NYFGBY', 'NYMHY', 'N2XY', 'NYA', 'LIYCY']).optional().default('NYM'),
    cores: z.number().int().min(1).max(5).optional(),
    crossSectionMm2: z.number().min(0.5).max(150).optional(),
    lengthM: z.number().min(0.5).max(500).optional(),
    entrySide: z.enum(['top', 'bottom']).optional(),
    label: z.string().max(40).optional(),
    targetEntityId: z.string().optional(),
    phaseAssignment: z.enum(['L1', 'L2', 'L3', '3P']).optional(),
    destinationNote: z.string().max(80).optional(),
    autoWire: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('update_cable'),
    cableId: z.string().min(1),
    patch: z.object({
      direction: z.enum(['in', 'out']).optional(),
      cableType: z.enum(['NYM', 'NYY', 'NYFGBY', 'NYMHY', 'N2XY', 'NYA', 'LIYCY']).optional(),
      label: z.string().max(40).optional(),
      cores: z.number().int().min(1).max(5).optional(),
      crossSectionMm2: z.number().min(0.5).max(150).optional(),
      lengthM: z.number().min(0.5).max(500).optional(),
      entrySide: z.enum(['top', 'bottom']).optional(),
      phaseAssignment: z.enum(['L1', 'L2', 'L3', '3P']).optional(),
      targetEntityId: z.string().optional(),
      destinationNote: z.string().max(80).optional(),
    }),
  }),
  z.object({
    type: z.literal('remove_cable'),
    cableIds: z.array(z.string()).optional(),
    matchLabel: z.string().max(40).optional(),
  }),
  z.object({
    type: z.literal('clear_panel'),
    keepSettings: z.boolean().optional().default(true),
    keepRails: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('deduplicate_components'),
    maxPerCatalogId: z.number().int().min(1).max(36).optional().default(1),
    limitsByCatalogId: z.record(z.string(), z.number().int().min(0).max(36)).optional(),
    keepIds: z.array(z.string()).optional(),
    catalogIds: z.array(z.string()).optional(),
    relayoutAndReroute: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('undo_changes'),
    steps: z.number().int().min(1).max(20).optional().default(1),
  }),
]);

export type AiPanelAction = z.infer<typeof aiActionSchema>;

const MOD_WIDTH = 52;

function cloneProject(p: PanelProject): PanelProject {
  return JSON.parse(JSON.stringify(p)) as PanelProject;
}

function findFreeSlotOnRail(
  project: PanelProject,
  rail: DinRail,
  neededModules: number,
  preferredPos?: number,
  excludeId?: string
): number | null {
  return findNearestFreeSlotOnRail(
    {
      settings: project.settings,
      rails: [rail],
      components: project.components,
      ducts: project.ducts || [],
      busbars: project.busbars || [],
    },
    rail.id,
    neededModules,
    preferredPos ?? 0,
    excludeId
  );
}

export function ensureBusbar(
  project: PanelProject,
  kind: BusbarBlock['kind'],
  label: string,
  color: BusbarBlock['color'],
  preferredId?: string
): BusbarBlock {
  const existing = project.busbars.find(
    (b) =>
      b.kind === kind &&
      (kind !== 'L' || b.label === label)
  );
  if (existing) return existing;

  const optimal = findOptimalNewBusbarPlacement(project, kind, 6);
  const newId = preferredId || `bus-ai-${kind.toLowerCase()}-${project.busbars.length + 1}`;
  if (optimal) {
    const newBus: BusbarBlock = {
      id: newId,
      kind,
      label,
      x: optimal.x,
      y: optimal.y,
      terminalsCount: optimal.terminalsCount,
      color,
      orientation: optimal.orientation,
    };
    project.busbars.push(newBus);
    return newBus;
  }

  const bounds = getActivePanelBounds(project);
  const draftBus: BusbarBlock = {
    id: newId,
    kind,
    label,
    x: bounds.x + 8,
    y: bounds.y + 32,
    terminalsCount: 6,
    color,
    orientation: 'vertical',
  };
  const resolved = resolveBusbarPosition(project, draftBus);
  const newBus: BusbarBlock = { ...draftBus, x: resolved.x, y: resolved.y };
  project.busbars.push(newBus);
  return newBus;
}

function resolveCatalogItem(rawId: string, catalog: CatalogItem[]): CatalogItem | undefined {
  const q = rawId.trim().toLowerCase();
  if (!q) return undefined;

  const exact = catalog.find((c) => c.id.toLowerCase() === q);
  if (exact) return exact;

  // Smart alias mapping for common LLM variants
  const aliasMap: Record<string, string> = {
    'cat-mcb-3p': 'cat-mcb-schneider-3p',
    'mcb-3p': 'cat-mcb-schneider-3p',
    'mcb_3p': 'cat-mcb-schneider-3p',
    'mcb-schneider-3p': 'cat-mcb-schneider-3p',
    'cat-mcb-schneider-ic60n-3p': 'cat-mcb-schneider-3p',
    'cat-mcb-1p': 'cat-mcb-schneider',
    'mcb-1p': 'cat-mcb-schneider',
    'mcb_1p': 'cat-mcb-schneider',
    'cat-mcb-schneider-1p': 'cat-mcb-schneider',
    'cat-mcb-schneider-ic60n-1p': 'cat-mcb-schneider',
    'nsx250': 'cat-mcb-schneider-nsx250n',
    'nsx250n': 'cat-mcb-schneider-nsx250n',
    'mccb-3p': 'cat-mcb-schneider-nsx250n',
    'cat-nsx250n': 'cat-mcb-schneider-nsx250n',
  };
  if (aliasMap[q]) {
    const mapped = catalog.find((c) => c.id === aliasMap[q]);
    if (mapped) return mapped;
  }

  if (q.includes('mcb') && (q.includes('3p') || q.includes('3 ph') || q.includes('3-ph') || q.includes('three') || q.includes('tiga'))) {
    if (q.includes('250') || q.includes('nsx') || q.includes('mccb')) {
      return catalog.find((c) => c.id === 'cat-mcb-schneider-nsx250n');
    }
    return catalog.find((c) => c.id === 'cat-mcb-schneider-3p');
  }
  if (q.includes('mcb') && (q.includes('1p') || q.includes('1 ph') || q.includes('1-ph') || q.includes('satu'))) {
    return catalog.find((c) => c.id === 'cat-mcb-schneider');
  }

  return (
    catalog.find((c) => c.sku.toLowerCase() === q) ||
    catalog.find((c) => c.name.toLowerCase().includes(q)) ||
    catalog.find((c) => c.type.toLowerCase() === q.replace(/[-\s]/g, '_'))
  );
}

export function rerouteAllPanelWires(
  project: PanelProject,
  options?: {
    ensureCables?: boolean;
    ensureCablesIn?: boolean;
    ensureCablesOut?: boolean;
    usePhaseBusbars?: boolean;
  }
): void {
  const railOrder = new Map(project.rails.map((r, idx) => [r.id, idx]));
  const components = project.components
    .filter((c) => c.type !== 'BLANKING_PLATE')
    .sort((a, b) => {
      const ra = railOrder.get(a.railId) ?? 99;
      const rb = railOrder.get(b.railId) ?? 99;
      if (ra !== rb) return ra - rb;
      return a.positionMod - b.positionMod;
    });

  // Remove previously auto-created distribution busbars so repeated reroutes never accumulate duplicates
  project.busbars = project.busbars.filter((b) => !b.id.startsWith('bus-dist-'));
  project.combBusbars = [];
  project.wires = [];
  if (!project.cables) project.cables = [];

  if (components.length === 0) {
    return;
  }

  const nBus = ensureBusbar(project, 'N', 'N', 'blue');
  const peBus = ensureBusbar(project, 'PE', 'PE', 'green');

  const needsDc = components.some(
    (c) =>
      c.type === 'DC_PSU' ||
      c.type === 'PLC_CPU' ||
      c.type === 'PLC_IO' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'ESTOP_STATION' ||
      c.catalogId === 'cat-terminal-block-io'
  );
  const dcPlusBus = needsDc ? ensureBusbar(project, 'DC24_PLUS', '+24V', 'red') : null;
  const dcMinusBus = needsDc ? ensureBusbar(project, 'DC24_MINUS', '0V', 'slate') : null;

  const addWire = (
    fromId: string,
    fromTerminal: string,
    toId: string,
    toTerminal: string,
    wireType: WireType,
    crossSectionMm2 = 2.5
  ) => {
    connectWireRespectingBranchLimit(
      project,
      { fromId, fromTerminal, toId, toTerminal, wireType, crossSectionMm2 },
      { idPrefix: 'ai-w' }
    );
  };

  const getPowerOut = (c: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
    const terms = getTerminalsForComponent(c);
    if (c.catalogId === 'cat-meter-iem2050' || (c.type === 'METER' && c.modules <= 1.2)) {
      if (role === 'L1') return terms.find((t) => t.id === 'top-lout') || terms.find((t) => t.role === 'L1');
      if (role === 'N') return terms.find((t) => t.id === 'bot-n2') || terms.find((t) => t.role === 'N');
    }
    if (c.catalogId === 'cat-meter-schneider' || (c.type === 'METER' && c.modules === 2 && c.poles === '1P')) {
      if (role === 'L1') return terms.find((t) => t.id === 'bot-2') || terms.find((t) => t.role === 'L1');
      if (role === 'N') return terms.find((t) => t.id === 'bot-3') || terms.find((t) => t.role === 'N');
    }
    const side = c.supplyDirection === 'bottom' ? 'top' : 'bottom';
    return terms.find((t) => t.side === side && t.role === role) || terms.find((t) => t.role === role);
  };
  const getPowerIn = (c: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
    const terms = getTerminalsForComponent(c);
    if (c.catalogId === 'cat-meter-iem2050' || (c.type === 'METER' && c.modules <= 1.2)) {
      if (role === 'L1') return terms.find((t) => t.id === 'top-lin') || terms.find((t) => t.role === 'L1');
      if (role === 'N') return terms.find((t) => t.id === 'bot-n1') || terms.find((t) => t.role === 'N');
    }
    if (c.catalogId === 'cat-meter-schneider' || (c.type === 'METER' && c.modules === 2 && c.poles === '1P')) {
      if (role === 'L1') return terms.find((t) => t.id === 'bot-0') || terms.find((t) => t.role === 'L1');
      if (role === 'N') return terms.find((t) => t.id === 'bot-1') || terms.find((t) => t.role === 'N');
    }
    if (c.catalogId === 'cat-meter-iem3255') {
      if (role === 'L1') return terms.find((t) => t.id === 'bot-v1') || terms.find((t) => t.role === 'L1');
      if (role === 'L2') return terms.find((t) => t.id === 'bot-v2') || terms.find((t) => t.role === 'L2');
      if (role === 'L3') return terms.find((t) => t.id === 'bot-v3') || terms.find((t) => t.role === 'L3');
      if (role === 'N') return terms.find((t) => t.id === 'bot-vn') || terms.find((t) => t.role === 'N');
    }
    const side = c.supplyDirection === 'bottom' ? 'bottom' : 'top';
    return terms.find((t) => t.side === side && t.role === role) || terms.find((t) => t.role === role);
  };

  const dinComps = components.filter((c) => !isPanelDoorMounted(c));

  const outCablesAll = (project.cables || []).filter((c) => c.direction === 'out');
  const inCablesAll = (project.cables || []).filter((c) => c.direction === 'in');
  const breakerComps = dinComps.filter(
    (c) => c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE'
  );
  const hasDedicatedUpstream = dinComps.some(
    (c) =>
      c.type === 'ISOLATOR' ||
      c.type === 'ATS' ||
      c.type === 'RCD' ||
      c.poles === '2P' ||
      c.poles === '3P' ||
      c.poles === '4P'
  );
  const distinctRatings = new Set(breakerComps.map((b) => b.ratingA));
  const allUniformBranchMcbs =
    !hasDedicatedUpstream &&
    !needsDc &&
    breakerComps.length >= 2 &&
    distinctRatings.size <= 1 &&
    (outCablesAll.length >= 2 || outCablesAll.length >= breakerComps.length);

  const scoreIncomer = (c: PanelComponent): number => {
    const isMulti = c.poles === '3P' || c.poles === '4P' ? 100 : 0;
    const isHeavyMccb =
      c.type === 'MCB' &&
      (c.ratingA >= 100 || c.catalogId === 'cat-mcb-schneider-nsx250n' || c.series?.includes('NSX'));
    const typeScore =
      c.type === 'ATS'
        ? 55
        : isHeavyMccb
        ? 50
        : c.type === 'ISOLATOR'
        ? 45
        : c.type === 'MCB'
        ? 35
        : c.type === 'RCBO'
        ? 30
        : c.type === 'RCD'
        ? 25
        : c.type === 'AFDD'
        ? 20
        : c.type === 'FUSE'
        ? 15
        : 0;
    const ratingBonus = Math.min(20, (c.ratingA || 0) / 25);
    const railPosPenalty = (railOrder.get(c.railId) ?? 0) * 5 + c.positionMod * 0.2;
    return isMulti + typeScore + ratingBonus - railPosPenalty;
  };

  const incomerCandidates = dinComps
    .filter(
      (c) =>
        c.type === 'ISOLATOR' ||
        c.type === 'RCD' ||
        c.type === 'MCB' ||
        c.type === 'ATS' ||
        c.type === 'RCBO' ||
        c.type === 'AFDD' ||
        c.type === 'FUSE'
    )
    .sort((a, b) => scoreIncomer(b) - scoreIncomer(a));
  const mainIncomer = allUniformBranchMcbs ? null : incomerCandidates[0] || null;
  if (mainIncomer) {
    mainIncomer.sourceId = null;
  }
  let activeFeeder = mainIncomer;

  const has3pEquip =
    project.settings.phases === 3 ||
    mainIncomer?.poles === '3P' ||
    mainIncomer?.poles === '4P' ||
    components.some((c) => c.poles === '3P' || c.poles === '4P') ||
    inCablesAll.some((c) => c.cores >= 4 || c.phaseAssignment === '3P');

  if (has3pEquip && project.settings.phases !== 3) {
    project.settings.phases = 3;
    project.settings.voltageV = 400;
    project.settings.preset = `3ph 400V · ${project.settings.grounding}`;
  }
  if (has3pEquip && project.settings.maxPowerKw <= 12) {
    project.settings.maxPowerKw = (mainIncomer?.ratingA ?? 0) >= 160 ? 150 : 45;
  }

  const isHeavy3pFeeder = (c?: PanelComponent | null): boolean =>
    Boolean(
      c &&
        (c.poles === '3P' || c.poles === '4P') &&
        (c.ratingA >= 100 ||
          c.catalogId === 'cat-mcb-schneider-nsx250n' ||
          c.series?.includes('NSX'))
    );

  // Field-practitioner convention: heavy 3P incomers / NSX250N take bottom NYFGBY input and output from top terminals to L1/L2/L3 busbars
  const allExplicitTopInBottomOut =
    inCablesAll.length > 0 &&
    outCablesAll.length > 0 &&
    inCablesAll.every((c) => c.entrySide === 'top') &&
    outCablesAll.every((c) => c.entrySide === 'bottom');
  if (
    mainIncomer &&
    (mainIncomer.poles === '3P' || mainIncomer.poles === '4P') &&
    !allExplicitTopInBottomOut &&
    (isHeavy3pFeeder(mainIncomer) || inCablesAll.some((c) => c.entrySide === 'bottom'))
  ) {
    mainIncomer.supplyDirection = 'bottom';
  }

  const feederMm2 = activeFeeder
    ? getRecommendedFeederMm2(activeFeeder)
    : has3pEquip
    ? 16
    : 10;

  // Upgrade undersized incoming cable targeting a heavy 3P incomer (e.g., 16mm² -> 95mm² NYFGBY for NSX250N)
  for (const inCbl of inCablesAll) {
    if (!inCbl.targetEntityId && mainIncomer) {
      inCbl.targetEntityId = mainIncomer.id;
    }
    const targetedIncomer =
      components.find((c) => c.id === inCbl.targetEntityId) || mainIncomer;
    if (
      targetedIncomer &&
      isHeavy3pFeeder(targetedIncomer) &&
      inCbl.crossSectionMm2 < getRecommendedFeederMm2(targetedIncomer)
    ) {
      const targetMm2 = getRecommendedFeederMm2(targetedIncomer);
      inCbl.crossSectionMm2 = targetMm2;
      inCbl.glandSize = suggestGlandSize(inCbl.cores, targetMm2);
    }
    if (
      targetedIncomer &&
      targetedIncomer.supplyDirection === 'bottom' &&
      inCbl.direction === 'in' &&
      !allExplicitTopInBottomOut
    ) {
      inCbl.entrySide = 'bottom';
    }
  }

  const ensureIn = options?.ensureCablesIn ?? options?.ensureCables ?? false;
  const ensureOut = options?.ensureCablesOut ?? options?.ensureCables ?? false;

  if (ensureIn && inCablesAll.length === 0) {
    const cableIn = buildDefaultCable(project, {
      direction: 'in',
      cableType: has3pEquip ? 'NYFGBY' : 'NYM',
      cores: has3pEquip ? 5 : 3,
      crossSectionMm2: feederMm2,
      entrySide: 'bottom',
      phaseAssignment: has3pEquip ? '3P' : 'L1',
      targetEntityId: mainIncomer?.id,
      destinationNote: has3pEquip ? 'Main Grid 3×400V + N + PE' : 'Main Supply 230V',
    });
    project.cables.push(cableIn);
  }

  const rcd = mainIncomer
    ? components.find((c) => c.type === 'RCD' && c.id !== mainIncomer.id)
    : undefined;
  const meter3p = components.find((c) => c.type === 'METER' && (c.poles === '3P' || c.poles === '4P'));
  const meter1pList = components.filter((c) => c.type === 'METER' && c.poles !== '3P' && c.poles !== '4P');

  if (rcd && activeFeeder) {
    const rcdFeedMm2 = Math.max(feederMm2, getRecommendedFeederMm2(rcd));
    for (const ph of ['L1', 'L2', 'L3'] as const) {
      const fOut = getPowerOut(activeFeeder, ph);
      const rIn = getPowerIn(rcd, ph);
      if (fOut && rIn) addWire(activeFeeder.id, fOut.id, rcd.id, rIn.id, ph, rcdFeedMm2);
    }
    const rcdInN = getPowerIn(rcd, 'N');
    if (rcdInN) addWire(nBus.id, 'pin-0', rcd.id, rcdInN.id, 'N', rcdFeedMm2);
    rcd.sourceId = activeFeeder.id;
    activeFeeder = rcd;
  }

  const activeOutMm2 = activeFeeder ? getRecommendedFeederMm2(activeFeeder) : feederMm2;

  if (activeFeeder) {
    const feederN = getPowerOut(activeFeeder, 'N');
    if (feederN) addWire(activeFeeder.id, feederN.id, nBus.id, 'pin-0', 'N', activeOutMm2);
  }

  // Branch breakers downstream of activeFeeder (or all breakers when panel consists solely of uniform branch MCBs)
  const branchBreakers = allUniformBranchMcbs
    ? breakerComps
    : components.filter(
        (c) =>
          c.id !== mainIncomer?.id &&
          c.id !== rcd?.id &&
          (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
      );

  const hasAcEquipment =
    Boolean(activeFeeder) ||
    branchBreakers.length > 0 ||
    inCablesAll.length > 0 ||
    project.busbars.some((b) => b.kind === 'L1' || b.kind === 'L') ||
    dinComps.some(
      (c) =>
        c.type === 'SPD' ||
        c.type === 'METER' ||
        c.type === 'DC_PSU' ||
        c.type === 'CONTACTOR' ||
        c.type === 'SERVICE_SOCKET' ||
        c.type === 'CROSS_MODULE' ||
        (c.type === 'PLC_CPU' && getTerminalsForComponent(c).some((t) => t.role === 'L1'))
    );

  const needsOriginL1Bus = !activeFeeder && (hasAcEquipment || !needsDc);

  const shouldUsePhaseBusbars =
    (has3pEquip &&
      (options?.usePhaseBusbars ||
        isHeavy3pFeeder(mainIncomer) ||
        branchBreakers.length >= 2 ||
        project.busbars.some((b) => b.kind === 'L1' || b.kind === 'L2' || b.kind === 'L3'))) ||
    allUniformBranchMcbs ||
    needsOriginL1Bus;

  const l1BusId = !activeFeeder ? 'bus-ai-l1' : 'bus-dist-l1';
  const l2BusId = !activeFeeder ? 'bus-ai-l2' : 'bus-dist-l2';
  const l3BusId = !activeFeeder ? 'bus-ai-l3' : 'bus-dist-l3';

  const l1Bus = shouldUsePhaseBusbars
    ? ensureBusbar(project, 'L1', 'L1', 'brown', l1BusId)
    : project.busbars.find((b) => b.kind === 'L1' || (b.kind === 'L' && b.label === 'L1'));
  const l2Bus =
    shouldUsePhaseBusbars && has3pEquip
      ? ensureBusbar(project, 'L2', 'L2', 'slate', l2BusId)
      : project.busbars.find((b) => b.kind === 'L2' || (b.kind === 'L' && b.label === 'L2'));
  const l3Bus =
    shouldUsePhaseBusbars && has3pEquip
      ? ensureBusbar(project, 'L3', 'L3', 'gray', l3BusId)
      : project.busbars.find((b) => b.kind === 'L3' || (b.kind === 'L' && b.label === 'L3'));

  // Feed downstream L1/L2/L3 distribution busbars from activeFeeder's TOP/OUTPUT terminals at full feeder cross-section
  if (activeFeeder) {
    if (l1Bus) {
      const f1 = getPowerOut(activeFeeder, 'L1');
      if (f1) addWire(activeFeeder.id, f1.id, l1Bus.id, 'pin-0', 'L1', activeOutMm2);
    }
    if (l2Bus) {
      const f2 = getPowerOut(activeFeeder, 'L2');
      if (f2) addWire(activeFeeder.id, f2.id, l2Bus.id, 'pin-0', 'L2', activeOutMm2);
    }
    if (l3Bus) {
      const f3 = getPowerOut(activeFeeder, 'L3');
      if (f3) addWire(activeFeeder.id, f3.id, l3Bus.id, 'pin-0', 'L3', activeOutMm2);
    }
  }

  if (meter3p && activeFeeder) {
    const terms = getTerminalsForComponent(meter3p);
    const l1 = terms.find((t) => t.side === 'top' && t.role === 'L1');
    const l2 = terms.find((t) => t.side === 'top' && t.role === 'L2');
    const l3 = terms.find((t) => t.side === 'top' && t.role === 'L3');
    const vn = terms.find((t) => t.side === 'top' && t.role === 'N');
    const f1 = getPowerOut(activeFeeder, 'L1');
    const f2 = getPowerOut(activeFeeder, 'L2');
    const f3 = getPowerOut(activeFeeder, 'L3');
    if (l1) {
      if (l1Bus) addWire(l1Bus.id, 'pin-0', meter3p.id, l1.id, 'L1', 6);
      else if (f1) addWire(activeFeeder.id, f1.id, meter3p.id, l1.id, 'L1', activeOutMm2);
    }
    if (l2) {
      if (l2Bus) addWire(l2Bus.id, 'pin-0', meter3p.id, l2.id, 'L2', 6);
      else if (f2) addWire(activeFeeder.id, f2.id, meter3p.id, l2.id, 'L2', activeOutMm2);
    }
    if (l3) {
      if (l3Bus) addWire(l3Bus.id, 'pin-0', meter3p.id, l3.id, 'L3', 6);
      else if (f3) addWire(activeFeeder.id, f3.id, meter3p.id, l3.id, 'L3', activeOutMm2);
    }
    if (vn) addWire(nBus.id, 'pin-0', meter3p.id, vn.id, 'N', 4);
  }

  const feederPhases: Array<'L1' | 'L2' | 'L3'> = [];
  if (activeFeeder) {
    if (getPowerOut(activeFeeder, 'L1')) feederPhases.push('L1');
    if (getPowerOut(activeFeeder, 'L2')) feederPhases.push('L2');
    if (getPowerOut(activeFeeder, 'L3')) feederPhases.push('L3');
  } else if (has3pEquip) {
    feederPhases.push('L1', 'L2', 'L3');
  }
  if (feederPhases.length === 0) feederPhases.push('L1');

  const phaseBusMap: Record<'L1' | 'L2' | 'L3', BusbarBlock | undefined> = {
    L1: l1Bus,
    L2: l2Bus,
    L3: l3Bus,
  };

  const branchAssignedPhase = new Map<string, 'L1' | 'L2' | 'L3' | '3P'>();
  let singlePhaseIdx = 0;

  for (const br of branchBreakers) {
    const isMultiPoleBranch = br.poles === '3P' || br.poles === '4P';
    if (isMultiPoleBranch) {
      for (const ph of ['L1', 'L2', 'L3'] as const) {
        const pBus = phaseBusMap[ph];
        const fOut = activeFeeder
          ? getPowerOut(activeFeeder, ph) || getPowerOut(activeFeeder, 'L1')
          : undefined;
        const bIn = getPowerIn(br, ph);
        if (pBus && bIn) {
          addWire(pBus.id, 'pin-1', br.id, bIn.id, ph, Math.max(4, br.cableCrossSectionMm2 || 6));
        } else if (activeFeeder && fOut && bIn) {
          addWire(activeFeeder.id, fOut.id, br.id, bIn.id, ph, Math.max(4, br.cableCrossSectionMm2 || 6));
        }
      }
      branchAssignedPhase.set(br.id, '3P');
    } else {
      const assignedPh = feederPhases[singlePhaseIdx % feederPhases.length];
      singlePhaseIdx++;
      const pBus = phaseBusMap[assignedPh];
      const fOut = activeFeeder
        ? getPowerOut(activeFeeder, assignedPh) || getPowerOut(activeFeeder, 'L1')
        : undefined;
      const bIn = getPowerIn(br, 'L1') || getPowerIn(br, assignedPh);
      if (pBus && bIn) {
        addWire(pBus.id, 'pin-1', br.id, bIn.id, assignedPh, br.cableCrossSectionMm2 || 2.5);
      } else if (activeFeeder && fOut && bIn) {
        addWire(activeFeeder.id, fOut.id, br.id, bIn.id, assignedPh, br.cableCrossSectionMm2 || 2.5);
      }
      branchAssignedPhase.set(br.id, assignedPh);
    }
    const bN = getPowerIn(br, 'N');
    if (bN) addWire(nBus.id, 'pin-0', br.id, bN.id, 'N', 2.5);
    br.sourceId = activeFeeder?.id ?? null;
  }

  // Wire secondary isolator(s) or cross-modules not chosen as mainIncomer
  for (const aux of components.filter(
    (c) =>
      c.id !== mainIncomer?.id &&
      c.id !== rcd?.id &&
      (c.type === 'ISOLATOR' || c.type === 'CROSS_MODULE')
  )) {
    for (const ph of ['L1', 'L2', 'L3'] as const) {
      const pBus = phaseBusMap[ph];
      const fOut = activeFeeder ? getPowerOut(activeFeeder, ph) : undefined;
      const aIn = getPowerIn(aux, ph);
      if (pBus && aIn) addWire(pBus.id, 'pin-0', aux.id, aIn.id, ph, 6);
      else if (activeFeeder && fOut && aIn) addWire(activeFeeder.id, fOut.id, aux.id, aIn.id, ph, 6);
    }
    const aN = getPowerIn(aux, 'N');
    if (aN) addWire(nBus.id, 'pin-0', aux.id, aN.id, 'N', 6);
    aux.sourceId = activeFeeder?.id ?? null;
  }

  // Wire Surge Protective Devices (SPD) across phase, N, and PE
  for (const spd of components.filter((c) => c.type === 'SPD')) {
    const terms = getTerminalsForComponent(spd);
    const lIn = terms.find((t) => t.role === 'L1');
    const nIn = terms.find((t) => t.role === 'N');
    const peIn = terms.find((t) => t.role === 'PE');
    const fOut = activeFeeder ? getPowerOut(activeFeeder, 'L1') : undefined;
    if (lIn) {
      if (l1Bus) addWire(l1Bus.id, 'pin-0', spd.id, lIn.id, 'L1', 6);
      else if (activeFeeder && fOut) addWire(activeFeeder.id, fOut.id, spd.id, lIn.id, 'L1', 6);
    }
    if (nIn) addWire(nBus.id, 'pin-0', spd.id, nIn.id, 'N', 6);
    if (peIn) addWire(spd.id, peIn.id, peBus.id, 'pin-0', 'PE', 6);
    spd.sourceId = activeFeeder?.id ?? null;
  }

  const acSupply: PanelComponent | null = branchBreakers[0] || activeFeeder || null;

  // Wire 1P Meters
  meter1pList.forEach((m, idx) => {
    const phaseType: WireType = idx % 3 === 0 ? 'L1' : idx % 3 === 1 ? 'L2' : 'L3';
    const phaseBus = idx % 3 === 0 ? l1Bus : idx % 3 === 1 ? l2Bus : l3Bus;
    const inL = getPowerIn(m, 'L1');
    const inN = getPowerIn(m, 'N');
    if (inL) {
      if (phaseBus) addWire(phaseBus.id, 'pin-0', m.id, inL.id, phaseType, 2.5);
      else if (acSupply && acSupply.id !== m.id) {
        const sup = getPowerOut(acSupply, 'L1');
        if (sup) addWire(acSupply.id, sup.id, m.id, inL.id, 'L1', 2.5);
      }
    }
    if (inN) addWire(nBus.id, 'pin-0', m.id, inN.id, 'N', 2.5);
  });

  // Wire 3P Meter (iEM3255 bottom V1, V2, V3, Vn voltage sensing)
  if (meter3p) {
    for (const ph of ['L1', 'L2', 'L3'] as const) {
      const mIn = getPowerIn(meter3p, ph);
      const pBus = phaseBusMap[ph];
      const fOut = activeFeeder && activeFeeder.id !== meter3p.id ? getPowerOut(activeFeeder, ph) : undefined;
      if (mIn) {
        if (pBus) addWire(pBus.id, 'pin-0', meter3p.id, mIn.id, ph, 2.5);
        else if (activeFeeder && fOut) addWire(activeFeeder.id, fOut.id, meter3p.id, mIn.id, ph, 2.5);
      }
    }
    const mInN = getPowerIn(meter3p, 'N');
    if (mInN) addWire(nBus.id, 'pin-0', meter3p.id, mInN.id, 'N', 2.5);
  }

  // Wire PSUs
  const psus = components.filter((c) => c.type === 'DC_PSU');
  for (const psu of psus) {
    const terms = getTerminalsForComponent(psu);
    const lIn = terms.find((t) => t.role === 'L1');
    const nIn = terms.find((t) => t.role === 'N');
    const peIn = terms.find((t) => t.role === 'PE');
    const sup = acSupply && acSupply.id !== psu.id ? getPowerOut(acSupply, 'L1') : undefined;
    if (sup && lIn && acSupply) {
      addWire(acSupply.id, sup.id, psu.id, lIn.id, 'L1', 2.5);
    } else if (lIn && l1Bus) {
      addWire(l1Bus.id, 'pin-0', psu.id, lIn.id, 'L1', 2.5);
    }
    if (nIn) addWire(nBus.id, 'pin-0', psu.id, nIn.id, 'N', 2.5);
    if (peIn) addWire(psu.id, peIn.id, peBus.id, 'pin-0', 'PE', 2.5);
    if (dcPlusBus && dcMinusBus) {
      const dcP = terms.find((t) => t.role === 'DC_PLUS');
      const dcM = terms.find((t) => t.role === 'DC_MINUS');
      if (dcP) addWire(psu.id, dcP.id, dcPlusBus.id, 'pin-0', 'DC24', 2.5);
      if (dcM) addWire(psu.id, dcM.id, dcMinusBus.id, 'pin-0', 'DC0', 2.5);
    }
    psu.sourceId = acSupply ? acSupply.id : null;
  }

  // Wire PLCs, MOXA Gateways/Switches, Contactors, Sensors, Valves
  const plcs = components.filter((c) => c.type === 'PLC_CPU');
  const primaryPlc = plcs[0];
  for (const plc of plcs) {
    const terms = getTerminalsForComponent(plc);
    const lIn = terms.find((t) => t.role === 'L1');
    const nIn = terms.find((t) => t.role === 'N');
    const peIn = terms.find((t) => t.role === 'PE');
    const dcP = terms.find((t) => t.role === 'DC_PLUS');
    const dcM = terms.find((t) => t.role === 'DC_MINUS');
    const comTerm = terms.find((t) => t.role === 'COM');
    if (lIn && nIn) {
      const sup = acSupply && acSupply.id !== plc.id ? getPowerOut(acSupply, 'L1') : undefined;
      if (sup && acSupply) addWire(acSupply.id, sup.id, plc.id, lIn.id, 'L1', 1.5);
      else if (l1Bus) addWire(l1Bus.id, 'pin-0', plc.id, lIn.id, 'L1', 1.5);
      addWire(nBus.id, 'pin-0', plc.id, nIn.id, 'N', 1.5);
      if (peIn) addWire(plc.id, peIn.id, peBus.id, 'pin-0', 'PE', 1.5);
    } else if (dcP && dcM && dcPlusBus && dcMinusBus) {
      addWire(dcPlusBus.id, 'pin-0', plc.id, dcP.id, 'DC24', 1.5);
      addWire(plc.id, dcM.id, dcMinusBus.id, 'pin-0', 'DC0', 1.5);
    }
    if (comTerm && dcPlusBus) {
      addWire(dcPlusBus.id, 'pin-0', plc.id, comTerm.id, 'DC24', 1.5);
    }
  }

  const gateways = components.filter((c) => c.type === 'MODBUS_GATEWAY' || c.type === 'ETH_SWITCH');
  for (const gw of gateways) {
    const terms = getTerminalsForComponent(gw);
    const vp = terms.find((t) => t.role === 'DC_PLUS');
    const vm = terms.find((t) => t.role === 'DC_MINUS');
    const fg = terms.find((t) => t.role === 'PE');
    if (vp && dcPlusBus) addWire(dcPlusBus.id, 'pin-0', gw.id, vp.id, 'DC24', 0.75);
    if (vm && dcMinusBus) addWire(gw.id, vm.id, dcMinusBus.id, 'pin-0', 'DC0', 0.75);
    if (fg) addWire(gw.id, fg.id, peBus.id, 'pin-0', 'PE', 1.5);
    if (gw.type === 'MODBUS_GATEWAY') {
      const gwSig = terms.find((t) => t.role === 'SIGNAL');
      const mTargets = [meter3p, ...meter1pList.slice(0, 2)].filter((m): m is PanelComponent => Boolean(m));
      if (gwSig && mTargets.length > 0) {
        const getRs485Sig = (m: PanelComponent) => {
          const ts = getTerminalsForComponent(m);
          return (
            ts.find((t) => t.id === 'top-a' || t.id === 'bot-a' || t.id === 'bot-d1') ||
            ts.find((t) => t.side === 'bottom' && t.role === 'SIGNAL') ||
            ts.find((t) => t.role === 'SIGNAL')
          );
        };
        // Daisy-chain RS-485 meters cleanly into gateway (max 2 wires per RS-485 terminal)
        for (let i = 0; i < mTargets.length; i++) {
          const cur = mTargets[i];
          const curSig = getRs485Sig(cur);
          if (!curSig) continue;
          if (i + 1 < mTargets.length) {
            const nxt = mTargets[i + 1];
            const nxtSig = getRs485Sig(nxt);
            if (nxtSig) addWire(cur.id, curSig.id, nxt.id, nxtSig.id, 'SIGNAL', 0.75);
          } else {
            addWire(cur.id, curSig.id, gw.id, gwSig.id, 'SIGNAL', 0.75);
          }
        }
      }
    }
  }

  const plcDo = primaryPlc ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DO') : [];
  let doIdx = 0;
  for (const k of components.filter((c) => c.type === 'CONTACTOR' || c.type === 'RELAY_INTERFACE')) {
    const terms = getTerminalsForComponent(k);
    const a1 = terms.find((t) => t.role === 'COIL_A1');
    const a2 = terms.find((t) => t.role === 'COIL_A2');
    if (k.type === 'CONTACTOR') {
      const inL = terms.find((t) => t.side === 'top' && t.role === 'L1');
      const sup = acSupply && acSupply.id !== k.id ? getPowerOut(acSupply, 'L1') : undefined;
      if (inL) {
        if (sup && acSupply) addWire(acSupply.id, sup.id, k.id, inL.id, 'L1', 1.5);
        else if (l1Bus) addWire(l1Bus.id, 'pin-0', k.id, inL.id, 'L1', 1.5);
      }
      if (a2) addWire(k.id, a2.id, nBus.id, 'pin-0', 'N', 1.5);
    } else if (a2 && dcMinusBus) {
      addWire(k.id, a2.id, dcMinusBus.id, 'pin-0', 'DC0', 0.75);
    }
    if (a1 && primaryPlc && plcDo.length > 0) {
      const doTerm =
        plcDo.find((t) => getTerminalWireCount(project.wires, primaryPlc.id, t.id) < MAX_WIRES_PER_PORT) ||
        plcDo[doIdx % plcDo.length];
      addWire(primaryPlc.id, doTerm.id, k.id, a1.id, 'SIGNAL', 0.75);
      doIdx++;
    }
  }

  // Wire Door-Mounted Pilot Lamps (22mm Harmony XB4) to active feeder phase/L1 busbar + N (or 24VDC if DC-only panel)
  for (const ind of components.filter((c) => c.type === 'INDICATOR')) {
    const terms = getTerminalsForComponent(ind);
    const x1 = terms.find((t) => t.side === 'top') || terms[0];
    const x2 = terms.find((t) => t.side === 'bottom') || terms[1];
    if (x1 && x2) {
      const supL1 = acSupply && acSupply.id !== ind.id ? getPowerOut(acSupply, 'L1') : undefined;
      if (supL1 && acSupply) {
        addWire(acSupply.id, supL1.id, ind.id, x1.id, 'L1', 1.5);
        addWire(ind.id, x2.id, nBus.id, 'pin-0', 'N', 1.5);
      } else if (!hasAcEquipment && dcPlusBus && dcMinusBus) {
        addWire(dcPlusBus.id, 'pin-0', ind.id, x1.id, 'DC24', 1.0);
        addWire(ind.id, x2.id, dcMinusBus.id, 'pin-0', 'DC0', 1.0);
      } else if (l1Bus) {
        addWire(l1Bus.id, 'pin-0', ind.id, x1.id, 'L1', 1.5);
        addWire(ind.id, x2.id, nBus.id, 'pin-0', 'N', 1.5);
      }
    }
  }

  // Ensure outgoing field cables for terminal branch breakers when requested
  if (ensureOut) {
    const outTargets =
      branchBreakers.length > 0
        ? branchBreakers
        : mainIncomer && !needsDc
        ? [mainIncomer]
        : [];
    outTargets.forEach((br) => {
      const alreadyHasOut = project.cables!.some(
        (c) => c.direction === 'out' && c.targetEntityId === br.id
      );
      if (!alreadyHasOut) {
        const is3P = br.poles === '3P' || br.poles === '4P';
        const assigned = branchAssignedPhase.get(br.id) || (is3P ? '3P' : 'L1');
        const outCable = buildDefaultCable(project, {
          direction: 'out',
          cableType: is3P ? 'NYFGBY' : 'NYM',
          cores: is3P ? 5 : 3,
          crossSectionMm2: Math.max(br.cableCrossSectionMm2 || (is3P ? 6 : 2.5), is3P ? 4 : 2.5),
          entrySide: br.supplyDirection === 'bottom' ? 'top' : 'bottom',
          phaseAssignment: assigned,
          targetEntityId: br.id,
          destinationNote: `${br.zone || 'Circuit'} (${assigned})`,
        });
        project.cables!.push(outCable);
      }
    });
  }

  // Assign outgoing field cables 1-to-1 across available branch breakers BEFORE wiring so multiple OUT cables never collide on MCB #1
  if (outCablesAll.length > 0) {
    const claimed = new Map<string, number>();
    const branchIdSet = new Set(branchBreakers.map((b) => b.id));
    const singlePolePool = branchBreakers.filter((b) => b.poles === '1P' || b.poles === '2P');
    const multiPolePool = components.filter(
      (b) =>
        (b.type === 'MCB' || b.type === 'RCBO' || b.type === 'AFDD' || b.type === 'FUSE' || b.type === 'ISOLATOR' || b.type === 'ATS') &&
        (b.poles === '3P' || b.poles === '4P')
    );

    const orderedOut = [...outCablesAll].sort((a, b) => {
      const ma = a.label.match(/(\d+)$/);
      const mb = b.label.match(/(\d+)$/);
      if (ma && mb && Number(ma[1]) !== Number(mb[1])) return Number(ma[1]) - Number(mb[1]);
      if (a.x > 0 && b.x > 0 && a.x !== b.x) return a.x - b.x;
      return a.label.localeCompare(b.label);
    });

    const resolvedIds = new Map<string, string>();

    // Pass 1: preserve valid unique branch breaker assignments
    for (const cbl of orderedOut) {
      if (!cbl.targetEntityId) continue;
      const curTarget = components.find((c) => c.id === cbl.targetEntityId);
      if (!curTarget || isPanelDoorMounted(curTarget)) continue;
      const is3pCable = cbl.cores >= 4 || cbl.phaseAssignment === '3P';
      const matchesPool = is3pCable
        ? curTarget.poles === '3P' || curTarget.poles === '4P'
        : singlePolePool.length > 0
        ? branchIdSet.has(curTarget.id) && (curTarget.poles === '1P' || curTarget.poles === '2P')
        : true;
      if (!matchesPool) continue;
      if ((claimed.get(curTarget.id) || 0) === 0) {
        claimed.set(curTarget.id, 1);
        resolvedIds.set(cbl.id, curTarget.id);
      }
    }

    // Pass 2: assign unassigned or duplicate-colliding outgoing cables cleanly 1-to-1
    for (const cbl of orderedOut) {
      if (resolvedIds.has(cbl.id)) continue;
      const is3pCable = cbl.cores >= 4 || cbl.phaseAssignment === '3P';
      const candidatePool = is3pCable
        ? multiPolePool.length > 0
          ? multiPolePool
          : branchBreakers
        : singlePolePool.length > 0
        ? singlePolePool
        : branchBreakers.length > 0
        ? branchBreakers
        : mainIncomer
        ? [mainIncomer]
        : [];
      if (candidatePool.length === 0) continue;

      const sortedPool = [...candidatePool].sort((a, b) => {
        const ca = claimed.get(a.id) || 0;
        const cb = claimed.get(b.id) || 0;
        if (ca !== cb) return ca - cb;
        const ra = railOrder.get(a.railId) ?? 99;
        const rb = railOrder.get(b.railId) ?? 99;
        if (ra !== rb) return ra - rb;
        return a.positionMod - b.positionMod;
      });

      const chosen = sortedPool[0];
      claimed.set(chosen.id, (claimed.get(chosen.id) || 0) + 1);
      resolvedIds.set(cbl.id, chosen.id);
    }

    for (const cbl of orderedOut) {
      const targetId = resolvedIds.get(cbl.id);
      if (!targetId) continue;
      cbl.targetEntityId = targetId;
      const target = components.find((c) => c.id === targetId);
      if (!target) continue;
      if (target.supplyDirection === 'bottom') {
        cbl.entrySide = 'top';
      }
      if ((target.poles === '1P' || target.poles === '2P') && cbl.cores <= 3) {
        const ph = branchAssignedPhase.get(target.id);
        if (ph === 'L1' || ph === 'L2' || ph === 'L3') {
          cbl.phaseAssignment = ph;
        }
      }
    }
  }

  // Wire all field cables (Cable In / Cable Out) into panel equipment & busbars
  for (const cbl of project.cables || []) {
    if (cbl.direction === 'in' && allUniformBranchMcbs) {
      // Uniform branch-MCB panel without dedicated incomer: incoming cable feeds main supply busbars directly
      const cores = getCableCoreTerminals(cbl);
      for (const core of cores) {
        if (core.role === 'L1' || core.role === 'L2' || core.role === 'L3') {
          const pBus = phaseBusMap[core.role] || l1Bus;
          if (pBus) addWire(cbl.id, core.id, pBus.id, 'pin-0', core.wireType, cbl.crossSectionMm2);
        } else if (core.role === 'N') {
          addWire(cbl.id, core.id, nBus.id, 'pin-0', 'N', cbl.crossSectionMm2);
        } else if (core.role === 'PE') {
          addWire(cbl.id, core.id, peBus.id, 'pin-0', 'PE', cbl.crossSectionMm2);
        }
      }
      continue;
    }
    autoWireCableToPanel(project, cbl, { idPrefix: 'ai-cbl' });
  }

  // Compact sparse busbar pins sequentially and size each busbar adaptively to actual connections
  for (const b of project.busbars) {
    const usedIndices = new Set<number>();
    for (const w of project.wires) {
      if (w.fromId === b.id) {
        const m = w.fromTerminal.match(/^pin-(\d+)$/);
        if (m) usedIndices.add(Number(m[1]));
      }
      if (w.toId === b.id) {
        const m = w.toTerminal.match(/^pin-(\d+)$/);
        if (m) usedIndices.add(Number(m[1]));
      }
    }
    const sorted = Array.from(usedIndices).sort((a, z) => a - z);
    const remap = new Map<string, string>();
    sorted.forEach((oldIdx, newIdx) => remap.set(`pin-${oldIdx}`, `pin-${newIdx}`));
    for (const w of project.wires) {
      if (w.fromId === b.id && remap.has(w.fromTerminal)) w.fromTerminal = remap.get(w.fromTerminal)!;
      if (w.toId === b.id && remap.has(w.toTerminal)) w.toTerminal = remap.get(w.toTerminal)!;
    }
    b.terminalsCount = Math.max(4, Math.min(28, sorted.length + 1));
    const resolved = resolveBusbarPosition(project, b, b.id);
    b.x = resolved.x;
    b.y = resolved.y;
  }
}

function autoWireSingleComponent(project: PanelProject, comp: PanelComponent): void {
  const nBus = ensureBusbar(project, 'N', 'N', 'blue');
  const peBus = ensureBusbar(project, 'PE', 'PE', 'green');
  const terms = getTerminalsForComponent(comp);

  const feeder =
    project.components.find(
      (c) => c.id !== comp.id && (c.type === 'RCD' || c.type === 'ISOLATOR' || c.type === 'MCB')
    ) || null;
  const plc = project.components.find((c) => c.id !== comp.id && c.type === 'PLC_CPU');

  const addW = (fromId: string, fromT: string, toId: string, toT: string, wireType: WireType, mm2 = 2.5) => {
    connectWireRespectingBranchLimit(
      project,
      { fromId, fromTerminal: fromT, toId, toTerminal: toT, wireType, crossSectionMm2: mm2 },
      { idPrefix: 'ai-w' }
    );
  };

  if (comp.poles === '24VDC' || comp.type === 'MODBUS_GATEWAY' || comp.type === 'ETH_SWITCH') {
    const dcP = ensureBusbar(project, 'DC24_PLUS', '+24V', 'red');
    const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
    const pTerm = terms.find((t) => t.role === 'DC_PLUS');
    const mTerm = terms.find((t) => t.role === 'DC_MINUS');
    const peTerm = terms.find((t) => t.role === 'PE');
    if (pTerm) addW(dcP.id, 'pin-0', comp.id, pTerm.id, 'DC24', 0.75);
    if (mTerm) addW(comp.id, mTerm.id, dcM.id, 'pin-0', 'DC0', 0.75);
    if (peTerm) addW(comp.id, peTerm.id, peBus.id, 'pin-0', 'PE', 1.5);
  }

  const inSide = comp.supplyDirection === 'bottom' ? 'bottom' : 'top';
  const fOutSide = feeder?.supplyDirection === 'bottom' ? 'top' : 'bottom';
  const l1 = terms.find((t) => t.side === inSide && t.role === 'L1');
  const l2 = terms.find((t) => t.side === inSide && t.role === 'L2');
  const l3 = terms.find((t) => t.side === inSide && t.role === 'L3');
  const n = terms.find((t) => t.side === inSide && t.role === 'N');
  if (l1 && feeder) {
    const fOut = getTerminalsForComponent(feeder).find((t) => t.side === fOutSide && t.role === 'L1');
    if (fOut) {
      comp.sourceId = feeder.id;
      addW(feeder.id, fOut.id, comp.id, l1.id, 'L1', comp.cableCrossSectionMm2 || 2.5);
    }
  }
  if (l2 && feeder) {
    const fOut2 = getTerminalsForComponent(feeder).find((t) => t.side === fOutSide && t.role === 'L2');
    if (fOut2) addW(feeder.id, fOut2.id, comp.id, l2.id, 'L2', comp.cableCrossSectionMm2 || 2.5);
  }
  if (l3 && feeder) {
    const fOut3 = getTerminalsForComponent(feeder).find((t) => t.side === fOutSide && t.role === 'L3');
    if (fOut3) addW(feeder.id, fOut3.id, comp.id, l3.id, 'L3', comp.cableCrossSectionMm2 || 2.5);
  }
  if (n) addW(nBus.id, 'pin-0', comp.id, n.id, 'N', comp.cableCrossSectionMm2 || 2.5);

  const a1 = terms.find((t) => t.role === 'COIL_A1');
  const a2 = terms.find((t) => t.role === 'COIL_A2');
  if (a1 && plc) {
    const plcDo = getTerminalsForComponent(plc).filter((t) => t.role === 'DO');
    if (plcDo.length > 0) {
      const freeDo =
        plcDo.find((t) => getTerminalWireCount(project.wires, plc.id, t.id) < MAX_WIRES_PER_PORT) ||
        plcDo[project.wires.length % plcDo.length];
      addW(plc.id, freeDo.id, comp.id, a1.id, 'SIGNAL', 0.75);
    }
  }
  if (a2) {
    if (comp.type === 'CONTACTOR') addW(comp.id, a2.id, nBus.id, 'pin-0', 'N', 1.5);
    else {
      const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
      addW(comp.id, a2.id, dcM.id, 'pin-0', 'DC0', 0.75);
    }
  }
}

export function isThreePhaseDistributionTopology(project: PanelProject): boolean {
  const dinComps = project.components.filter(
    (c) => !isPanelDoorMounted(c) && c.type !== 'BLANKING_PLATE'
  );
  if (dinComps.length < 2) return false;
  if (
    dinComps.some(
      (c) => c.type === 'PLC_CPU' || c.type === 'MODBUS_GATEWAY' || c.type === 'ETH_SWITCH'
    )
  ) {
    return false;
  }
  const has3pIncomer = dinComps.some(
    (c) =>
      (c.poles === '3P' || c.poles === '4P') &&
      (c.type === 'MCB' || c.type === 'ISOLATOR' || c.type === 'ATS' || c.type === 'RCD')
  );
  const branchCount = dinComps.filter(
    (c) =>
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE') &&
      c.poles !== '3P' &&
      c.poles !== '4P'
  ).length;
  return has3pIncomer && branchCount >= 1;
}

export function isRegularDistributionTopology(project: PanelProject): boolean {
  const dinComps = project.components.filter(
    (c) => !isPanelDoorMounted(c) && c.type !== 'BLANKING_PLATE'
  );
  if (dinComps.length === 0) return false;
  if (
    dinComps.some(
      (c) =>
        c.type === 'PLC_CPU' ||
        c.type === 'PLC_IO' ||
        c.type === 'MODBUS_GATEWAY' ||
        c.type === 'ETH_SWITCH' ||
        c.type === 'DC_PSU' ||
        c.type === 'RELAY_INTERFACE' ||
        c.type === 'ESTOP_STATION' ||
        c.type === 'CONTACTOR' ||
        c.type === 'CONTACTOR_SWITCH'
    )
  ) {
    return false;
  }
  return dinComps.some(
    (c) =>
      c.type === 'MCB' ||
      c.type === 'RCBO' ||
      c.type === 'AFDD' ||
      c.type === 'RCD' ||
      c.type === 'ISOLATOR' ||
      c.type === 'ATS' ||
      c.type === 'FUSE'
  );
}

export function normalizeRegularDistributionDirections(project: PanelProject): void {
  if (!isRegularDistributionTopology(project)) return;
  const cables = project.cables || [];
  const inCables = cables.filter((c) => c.direction === 'in');
  const outCables = cables.filter((c) => c.direction === 'out');

  // Preserve explicit top-in -> bottom-out ONLY if user explicitly placed ALL in cables at top AND ALL out cables at bottom
  const explicitTopInBottomOut =
    inCables.length > 0 &&
    outCables.length > 0 &&
    inCables.every((c) => c.entrySide === 'top') &&
    outCables.every((c) => c.entrySide === 'bottom');
  if (explicitTopInBottomOut) return;

  for (const c of project.components) {
    if (isPanelDoorMounted(c) || c.type === 'BLANKING_PLATE') continue;
    if (
      c.type === 'MCB' ||
      c.type === 'RCBO' ||
      c.type === 'AFDD' ||
      c.type === 'RCD' ||
      c.type === 'ISOLATOR' ||
      c.type === 'ATS' ||
      c.type === 'FUSE'
    ) {
      c.supplyDirection = 'bottom';
    }
  }
  for (const cbl of cables) {
    if (cbl.direction === 'in') cbl.entrySide = 'bottom';
    else if (cbl.direction === 'out') cbl.entrySide = 'top';
  }
}

export function alignFieldCablesToTargets(project: PanelProject): void {
  if (!project.cables || project.cables.length === 0) return;
  const railMap = new Map(project.rails.map((r) => [r.id, r]));
  const compCenterX = (compId?: string): number | undefined => {
    if (!compId) return undefined;
    const comp = project.components.find((c) => c.id === compId);
    if (!comp) return undefined;
    const rail = railMap.get(comp.railId);
    if (!rail) return undefined;
    return Math.round((rail.x ?? 120) + (comp.positionMod + comp.modules / 2) * MOD_WIDTH);
  };

  // Reset positions before progressive collision-free placement in horizontal target order
  const sorted = [...project.cables].sort((a, b) => {
    if (a.direction !== b.direction) return a.direction === 'in' ? -1 : 1;
    const ax = compCenterX(a.targetEntityId) ?? a.x;
    const bx = compCenterX(b.targetEntityId) ?? b.x;
    if (ax !== bx) return ax - bx;
    const ca = project.components.find((c) => c.id === a.targetEntityId);
    const cb = project.components.find((c) => c.id === b.targetEntityId);
    const ra = ca ? project.rails.findIndex((r) => r.id === ca.railId) : 99;
    const rb = cb ? project.rails.findIndex((r) => r.id === cb.railId) : 99;
    return ra - rb;
  });

  const bounds = getActivePanelBounds(project);
  const usableSpan = Math.max(80, bounds.right - 56 - (bounds.x + 144));
  const topCount = project.cables.filter((c) => c.entrySide === 'top').length;
  const botCount = project.cables.filter((c) => c.entrySide === 'bottom').length;
  const topGap = topCount > 1 ? Math.max(46, Math.min(96, Math.floor((usableSpan / (topCount - 1)) * 0.92))) : 96;
  const botGap = botCount > 1 ? Math.max(46, Math.min(96, Math.floor((usableSpan / (botCount - 1)) * 0.92))) : 96;

  for (const c of project.cables) {
    c.x = -9999;
  }
  for (const c of sorted) {
    const desired = compCenterX(c.targetEntityId);
    c.x = findFreeCableX(project, c.entrySide, desired, c.id, c.entrySide === 'top' ? topGap : botGap);
  }

  // Renumber auto-generated OUT-k labels in clean left-to-right physical order on each side
  const topOut = project.cables
    .filter((c) => c.direction === 'out' && c.entrySide === 'top')
    .sort((a, b) => a.x - b.x);
  const botOut = project.cables
    .filter((c) => c.direction === 'out' && c.entrySide === 'bottom')
    .sort((a, b) => a.x - b.x);
  const allAutoOut = [...topOut, ...botOut];
  if (allAutoOut.length > 1 && allAutoOut.every((c) => /^OUT-\d+$/i.test(c.label))) {
    allAutoOut.forEach((c, idx) => {
      c.label = `OUT-${idx + 1}`;
    });
  }
}

export function arrangePractitionerThreePhaseFlow(
  project: PanelProject,
  options?: { allowCompact?: boolean }
): void {
  if (!isThreePhaseDistributionTopology(project)) return;

  const dinComps = project.components.filter(
    (c) => !isPanelDoorMounted(c) && c.type !== 'BLANKING_PLATE'
  );
  const doorComps = project.components.filter((c) => isPanelDoorMounted(c));
  const incomerCandidates = dinComps
    .filter(
      (c) =>
        (c.poles === '3P' || c.poles === '4P') &&
        (c.type === 'ATS' || c.type === 'ISOLATOR' || c.type === 'MCB' || c.type === 'RCD')
    )
    .sort((a, b) => {
      const rank = (x: PanelComponent) => {
        const isHeavyMccb =
          x.type === 'MCB' &&
          (x.ratingA >= 100 || x.catalogId === 'cat-mcb-schneider-nsx250n' || x.series?.includes('NSX'));
        if (x.type === 'ATS') return 55;
        if (isHeavyMccb) return 50;
        if (x.type === 'ISOLATOR') return 45;
        if (x.type === 'MCB') return 35;
        return 25;
      };
      const rd = rank(b) - rank(a);
      if (rd !== 0) return rd;
      if (b.ratingA !== a.ratingA) return b.ratingA - a.ratingA;
      return b.modules - a.modules;
    });
  const mainIncomer = incomerCandidates[0];
  if (!mainIncomer) return;

  const branchThreePhase = dinComps.filter(
    (c) =>
      c.id !== mainIncomer.id &&
      (c.poles === '3P' || c.poles === '4P') &&
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
  );
  const branch3pIds = new Set(branchThreePhase.map((c) => c.id));
  const auxPowerThreePhase = dinComps.filter(
    (c) => c.id !== mainIncomer.id && (c.poles === '3P' || c.poles === '4P') && !branch3pIds.has(c.id)
  );
  const spdComps = dinComps.filter((c) => c.type === 'SPD');
  const spdIds = new Set(spdComps.map((s) => s.id));
  const upperBranchComps = dinComps.filter(
    (c) =>
      c.id !== mainIncomer.id &&
      c.poles !== '3P' &&
      c.poles !== '4P' &&
      !spdIds.has(c.id)
  );

  // Field-practitioner convention:
  // - Main 3P Incomer: Bottom-In (from bottom NYFGBY) -> Top-Out (to L1/L2/L3 vertical phase busbars)
  // - Branch 1P & 3P MCBs: Bottom-In (from L1/L2/L3 phase busbars) -> Top-Out (via Top Trunking to top NYM/NYFGBY cables)
  mainIncomer.supplyDirection = 'bottom';
  for (const c of [...auxPowerThreePhase, ...branchThreePhase]) {
    if (c.type === 'RCD' || c.type === 'MCB' || c.type === 'ISOLATOR' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE') {
      c.supplyDirection = 'bottom';
    }
  }
  for (const c of upperBranchComps) {
    if (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE') {
      c.supplyDirection = 'bottom';
    }
  }

  for (const cbl of project.cables || []) {
    if (cbl.direction === 'in') {
      cbl.entrySide = 'bottom';
      if (!cbl.targetEntityId) cbl.targetEntityId = mainIncomer.id;
    } else if (cbl.direction === 'out') {
      const target = cbl.targetEntityId
        ? project.components.find((c) => c.id === cbl.targetEntityId)
        : undefined;
      if (!target || target.supplyDirection === 'bottom') {
        cbl.entrySide = 'top';
      }
    }
  }

  const curDims = getPanelDimensionsMm(project);
  const totalUsedMods = dinComps.reduce((s, c) => s + c.modules, 0);
  const curCapMods = project.rails.reduce((s, r) => s + r.modulesCapacity, 0);
  const shouldCompact =
    options?.allowCompact === true ||
    (curDims.widthMm >= 500 && curCapMods > 0 && totalUsedMods / curCapMods < 0.4);

  const uniqueSizes = new Map<string, { widthMm: number; heightMm: number }>();
  uniqueSizes.set(`${curDims.widthMm}x${curDims.heightMm}`, {
    widthMm: curDims.widthMm,
    heightMm: curDims.heightMm,
  });
  for (const s of STANDARD_ENCLOSURE_SIZES) {
    if (s.widthMm < 400 && dinComps.length > 6) continue;
    uniqueSizes.set(`${s.widthMm}x${s.heightMm}`, { widthMm: s.widthMm, heightMm: s.heightMm });
  }
  const candidateSizes = Array.from(uniqueSizes.values()).sort((a, b) => {
    const aVertPenalty = a.heightMm >= a.widthMm ? 0 : 80000;
    const bVertPenalty = b.heightMm >= b.widthMm ? 0 : 80000;
    return a.widthMm * a.heightMm + aVertPenalty - (b.widthMm * b.heightMm + bVertPenalty);
  });

  const upperOrdered = [...upperBranchComps].sort((a, b) => {
    if (a.modules !== b.modules) return a.modules - b.modules;
    return a.name.localeCompare(b.name);
  });
  const branch3pOrdered = [...branchThreePhase].sort((a, b) => b.ratingA - a.ratingA || a.name.localeCompare(b.name));
  const powerComps = [mainIncomer, ...auxPowerThreePhase, ...spdComps];

  const packList = (
    items: PanelComponent[],
    modsPerRail: number
  ): Array<Array<{ comp: PanelComponent; posMod: number }>> | null => {
    if (items.length === 0) return [];
    const rows: Array<Array<{ comp: PanelComponent; posMod: number }>> = [];
    let curRow: Array<{ comp: PanelComponent; posMod: number }> = [];
    let cursor = 0;
    for (const c of items) {
      if (c.modules > modsPerRail + 0.01) return null;
      if (cursor + c.modules > modsPerRail + 0.01) {
        rows.push(curRow);
        curRow = [];
        cursor = 0;
      }
      curRow.push({ comp: c, posMod: Number(cursor.toFixed(2)) });
      cursor += c.modules;
    }
    if (curRow.length > 0) rows.push(curRow);
    return rows;
  };

  let bestScore = Infinity;
  let bestLayout: PanelProject | null = null;

  for (const cand of candidateSizes) {
    if (!shouldCompact && cand.widthMm < curDims.widthMm && cand.heightMm < curDims.heightMm) continue;
    const testSettings = {
      ...project.settings,
      panelWidthMm: cand.widthMm,
      panelHeightMm: cand.heightMm,
    };
    const bounds = getActivePanelBounds({
      settings: testSettings,
      rails: [],
      components: [],
      ducts: [],
      busbars: [],
    });
    const railX = bounds.x + 140;
    const rightReserve = cand.widthMm >= 500 ? 62 : 15;
    const modsPerRail = Math.min(36, Math.floor((bounds.right - rightReserve - railX) / MOD_WIDTH));
    if (modsPerRail < 4) continue;

    // Try clean tiering:
    // Variant 1: 1P + 3P branch MCBs combined on single upper rail if they fit together, else separate tiers (1P -> 3P -> Main MCCB)
    // Variant 2: 3P branch MCBs folded with powerComps if 3 tiers don't fit vertically
    const combinedBranchMods =
      upperOrdered.reduce((s, c) => s + c.modules, 0) +
      branch3pOrdered.reduce((s, c) => s + c.modules, 0);

    const tierAttempts: Array<{
      upperRows: Array<Array<{ comp: PanelComponent; posMod: number }>>;
      mid3pCount: number;
      lowerRows: Array<Array<{ comp: PanelComponent; posMod: number }>>;
    }> = [];

    if (branch3pOrdered.length > 0 && combinedBranchMods <= modsPerRail) {
      const comb = packList([...upperOrdered, ...branch3pOrdered], modsPerRail);
      const low = packList(powerComps, modsPerRail);
      if (comb && low) tierAttempts.push({ upperRows: comb, mid3pCount: 0, lowerRows: low });
    }
    if (branch3pOrdered.length > 0) {
      const up = packList(upperOrdered, modsPerRail);
      const mid = packList(branch3pOrdered, modsPerRail);
      const low = packList(powerComps, modsPerRail);
      if (up && mid && low) {
        tierAttempts.push({
          upperRows: [...(up.length > 0 ? up : []), ...mid],
          mid3pCount: mid.length,
          lowerRows: low,
        });
      }
      const lowFolded = packList([...powerComps, ...branch3pOrdered], modsPerRail);
      if (up && lowFolded) {
        tierAttempts.push({
          upperRows: up.length > 0 ? up : [[]],
          mid3pCount: 0,
          lowerRows: lowFolded,
        });
      }
    } else {
      const up = packList(upperOrdered, modsPerRail);
      const low = packList(powerComps, modsPerRail);
      if (up && low) {
        tierAttempts.push({
          upperRows: up.length > 0 ? up : [[]],
          mid3pCount: 0,
          lowerRows: low,
        });
      }
    }

    for (const attempt of tierAttempts) {
      const allRows = [...attempt.upperRows, ...attempt.lowerRows];
      const rCount = allRows.length;
      if (rCount === 0 || rCount > 6) continue;

      const railHeights = allRows.map((row) =>
        row.reduce((mx, item) => Math.max(mx, getComponentHeightPx(item.comp)), LAYOUT_DEVICE_HEIGHT)
      );
      const topHalf = railHeights[0] / 2;
      const botHalf = railHeights[rCount - 1] / 2;
      const topStart = bounds.y + 34 + 42 + 10 + topHalf;
      const maxBotCenter = bounds.bottom - (38 + 42 + 14 + botHalf);
      if (maxBotCenter < topStart) continue;

      let minSpan = 0;
      const gaps: number[] = [];
      for (let i = 0; i < rCount - 1; i++) {
        const g = railHeights[i] / 2 + railHeights[i + 1] / 2 + 42 + 24;
        gaps.push(g);
        minSpan += g;
      }
      if (maxBotCenter - topStart < minSpan) continue;

      const spareSpan = Math.max(0, maxBotCenter - topStart - minSpan);
      const perGapExtra = rCount > 1 ? Math.min(28, Math.floor(spareSpan / (rCount + 1))) : 0;
      const topExtra = Math.min(18, Math.floor(spareSpan * 0.15));
      const ys: number[] = [Math.round(topStart + topExtra)];
      for (let i = 0; i < rCount - 1; i++) {
        ys.push(Math.round(ys[i] + gaps[i] + perGapExtra));
      }

      const branch1pEnd = attempt.upperRows.length - attempt.mid3pCount;
      const builtRails: DinRail[] = ys.map((yPos, idx) => ({
        id: project.rails[idx]?.id || `rail-${idx + 1}`,
        name:
          idx < branch1pEnd
            ? `Rail ${idx + 1} — Branch Circuits`
            : idx < attempt.upperRows.length
            ? `Rail ${idx + 1} — 3P Feeders`
            : `Rail ${idx + 1} — Main Incomer`,
        modulesCapacity: modsPerRail,
        x: railX,
        y: yPos,
      }));

      const placedDinComps: PanelComponent[] = [];
      allRows.forEach((row, rIdx) => {
        const rId = builtRails[rIdx].id;
        for (const item of row) {
          placedDinComps.push({
            ...item.comp,
            railId: rId,
            positionMod: item.posMod,
          });
        }
      });

      const builtDucts = buildAutoDuctsForRails(builtRails, true, bounds, placedDinComps, {
        hasTopCables: true,
        hasBottomCables: true,
      });

      const testProject: PanelProject = {
        ...project,
        settings: testSettings,
        rails: builtRails,
        ducts: builtDucts,
        components: [...placedDinComps, ...doorComps],
        busbars: [...project.busbars],
        combBusbars: [],
      };

      rerouteAllPanelWires(testProject, {
        ensureCablesIn: false,
        ensureCablesOut: false,
        usePhaseBusbars: true,
      });

      const col1X = bounds.x + 10;
      const col2X = bounds.x + 42;
      let col1Y = bounds.y + 30;
      let col2Y = bounds.y + 30;
      const col1Kinds = new Set(['PE', 'N', 'GND_DC', 'DC24_MINUS']);
      const placedBusbars: BusbarBlock[] = [];
      const sortedBuses = [...testProject.busbars].sort((a, b) => {
        const w = (k: BusbarBlock['kind']) =>
          k === 'PE' ? 0 : k === 'N' ? 1 : k === 'L1' || k === 'L' ? 2 : k === 'L2' ? 3 : k === 'L3' ? 4 : 5;
        return w(a.kind) - w(b.kind);
      });

      for (const b of sortedBuses) {
        const h = b.terminalsCount * 18 + 32;
        const preferCol1 = col1Kinds.has(b.kind);
        if (preferCol1 && col1Y - 22 + h <= bounds.bottom - 6) {
          placedBusbars.push({ ...b, orientation: 'vertical', x: col1X, y: col1Y });
          col1Y += h + 14;
        } else if (col2Y - 22 + h <= bounds.bottom - 6) {
          placedBusbars.push({ ...b, orientation: 'vertical', x: col2X, y: col2Y });
          col2Y += h + 14;
        } else if (col1Y - 22 + h <= bounds.bottom - 6) {
          placedBusbars.push({ ...b, orientation: 'vertical', x: col1X, y: col1Y });
          col1Y += h + 14;
        } else {
          placedBusbars.push({ ...b, orientation: 'vertical', x: col2X, y: col2Y });
          col2Y += h + 14;
        }
      }
      testProject.busbars = placedBusbars;

      if (checkPanelBoundaryOverflows(testProject).length > 0) continue;

      const totalCap = rCount * modsPerRail;
      const fill = totalCap > 0 ? totalUsedMods / totalCap : 1;
      const usedBottomY = ys[rCount - 1] + botHalf + 56;
      const verticalFill = usedBottomY / bounds.bottom;
      const topCableCount = (testProject.cables || []).filter((c) => c.entrySide === 'top').length;
      const topGlandSpan = bounds.right - 56 - (bounds.x + 144);
      const minGlandSpanNeeded = topCableCount > 0 ? topCableCount * 74 : 0;
      const maxRowFill = allRows.reduce(
        (mx, row) => Math.max(mx, row.reduce((s, it) => s + it.comp.modules, 0) / modsPerRail),
        0
      );

      let score = cand.widthMm * cand.heightMm;
      if (cand.heightMm <= cand.widthMm) score += 140000; // Prefer true vertical cabinets (HxW: 500x400, 600x400, 700x500, 800x600...)
      if (fill > 0.8) score += 500000; // Strictly enforce >80% spare capacity rule
      if (maxRowFill > 0.92) score += 90000; // Avoid jamming any single DIN rail near 100%
      if (minGlandSpanNeeded > topGlandSpan) score += 260000; // Ensure top cable glands fit cleanly without overlap
      if (verticalFill < 0.48) score += (0.48 - verticalFill) * 200000;
      if (!shouldCompact && cand.widthMm === curDims.widthMm && cand.heightMm === curDims.heightMm) {
        score -= 120000;
      }
      if (attempt.lowerRows.flat().length > powerComps.length) {
        score += 18000; // Prefer keeping 3P branch feeders separated from main incomer bay
      }

      if (score < bestScore) {
        bestScore = score;
        bestLayout = testProject;
      }
      break;
    }
  }

  if (bestLayout) {
    Object.assign(project, bestLayout);
    alignFieldCablesToTargets(project);
  } else {
    rerouteAllPanelWires(project, {
      ensureCablesIn: false,
      ensureCablesOut: false,
      usePhaseBusbars: true,
    });
    alignFieldCablesToTargets(project);
  }
}

export function applyAiPanelActions(
  currentProject: PanelProject,
  actions: AiPanelAction[],
  catalog: CatalogItem[] = COMPONENT_CATALOG
): { project: PanelProject; changeLog: string[]; undoSteps: number } {
  const next = cloneProject(currentProject);
  if (!next.ducts) next.ducts = [];
  if (!next.cables) next.cables = [];
  const initDims = getPanelDimensionsMm(next);
  next.settings.panelWidthMm = initDims.widthMm;
  next.settings.panelHeightMm = initDims.heightMm;
  const changeLog: string[] = [];
  let undoSteps = 0;

  const hasExplicitInCableAction = actions.some((a) => a.type === 'add_cable' && a.direction === 'in');
  const hasExplicitOutCableAction = actions.some((a) => a.type === 'add_cable' && a.direction === 'out');
  const hasAddComponentsAction = actions.some((a) => a.type === 'add_components');
  const hasResizePanelAction = actions.some((a) => a.type === 'resize_panel');
  const hasRelayoutAction = actions.some((a) => a.type === 'relayout_panel' || a.type === 'optimize_panel_size');
  let shouldApplyPractitionerLayout = false;
  const sessionCreatedComponentIds = new Set<string>();
  const sessionCreatedCableIds = new Set<string>();

  for (const action of actions) {
    if (action.type === 'undo_changes') {
      undoSteps += action.steps ?? 1;
      continue;
    }

    if (action.type === 'clear_panel') {
      const removedCompCount = next.components.length;
      const removedWireCount = next.wires.length;
      const removedCableCount = (next.cables || []).length;
      next.components = [];
      next.wires = [];
      next.busbars = [];
      next.combBusbars = [];
      next.cables = [];
      sessionCreatedComponentIds.clear();
      sessionCreatedCableIds.clear();
      shouldApplyPractitionerLayout = false;

      if (!action.keepSettings) {
        next.settings.phases = 1;
        next.settings.voltageV = 230;
        next.settings.grounding = 'TN-C-S';
        next.settings.preset = '1ph 230V · TN-C-S';
      }

      const bounds = getActivePanelBounds(next);
      if (!action.keepRails) {
        const railX = next.settings.phases === 3 || bounds.widthMm >= 400 ? bounds.x + 140 : bounds.x + 106;
        const rightReserve = bounds.widthMm >= 500 ? 62 : 15;
        const cap = Math.min(36, Math.max(4, Math.floor((bounds.right - rightReserve - railX) / MOD_WIDTH)));
        const ys = computeVerticalRailPositions(bounds, 2, undefined, {
          hasTopCables: true,
          hasBottomCables: true,
        });
        next.rails = [0, 1].map((idx) => ({
          id: `rail-${idx + 1}`,
          name: idx === 0 ? 'Rail 1 — Main Distribution' : 'Rail 2 — Sub-circuits & Control',
          modulesCapacity: cap,
          y: ys?.[idx] ?? bounds.y + 120 + idx * 240,
          x: railX,
        }));
      }
      next.ducts = buildAutoDuctsForRails(next.rails, true, bounds, next.components);
      changeLog.push(
        `Cleared panel (${removedCompCount} component(s), ${removedWireCount} wire(s), ${removedCableCount} cable(s))`
      );
      continue;
    }

    if (action.type === 'deduplicate_components') {
      const keepPriority = new Set(action.keepIds || []);
      const railOrder = new Map(next.rails.map((r, idx) => [r.id, idx]));
      const sortedComps = [...next.components].sort((a, b) => {
        const aPrio = keepPriority.has(a.id) ? 0 : 1;
        const bPrio = keepPriority.has(b.id) ? 0 : 1;
        if (aPrio !== bPrio) return aPrio - bPrio;
        const ra = railOrder.get(a.railId) ?? 99;
        const rb = railOrder.get(b.railId) ?? 99;
        if (ra !== rb) return ra - rb;
        return a.positionMod - b.positionMod;
      });

      const countsByCat = new Map<string, number>();
      const keptComps: PanelComponent[] = [];
      const removedIds = new Set<string>();
      const targetCatSet =
        action.catalogIds && action.catalogIds.length > 0 ? new Set(action.catalogIds) : null;

      for (const comp of sortedComps) {
        const explicitLimit =
          action.limitsByCatalogId && typeof action.limitsByCatalogId[comp.catalogId] === 'number'
            ? action.limitsByCatalogId[comp.catalogId]
            : undefined;
        const limit =
          explicitLimit !== undefined
            ? explicitLimit
            : targetCatSet && !targetCatSet.has(comp.catalogId)
            ? Number.POSITIVE_INFINITY
            : action.maxPerCatalogId ?? 1;

        const used = countsByCat.get(comp.catalogId) ?? 0;
        if (used < limit) {
          countsByCat.set(comp.catalogId, used + 1);
          keptComps.push(comp);
        } else {
          removedIds.add(comp.id);
        }
      }

      const keptIds = new Set(keptComps.map((c) => c.id));
      next.components = keptComps;
      const beforeWires = next.wires.length;
      next.wires = next.wires.filter((w) => !removedIds.has(w.fromId) && !removedIds.has(w.toId));

      // Clean orphaned / duplicate field cables
      const beforeCables = (next.cables || []).length;
      const seenCableKey = new Set<string>();
      next.cables = (next.cables || []).filter((cbl) => {
        if (cbl.direction === 'out' && cbl.targetEntityId && removedIds.has(cbl.targetEntityId)) {
          return false;
        }
        const key = cbl.targetEntityId
          ? `${cbl.direction}::target::${cbl.targetEntityId}`
          : `${cbl.direction}::${cbl.entrySide}::${cbl.label.toLowerCase()}`;
        if (seenCableKey.has(key)) return false;
        seenCableKey.add(key);
        return true;
      }).map((cbl) =>
        cbl.targetEntityId && !keptIds.has(cbl.targetEntityId)
          ? { ...cbl, targetEntityId: undefined }
          : cbl
      );

      const removedCompsCount = removedIds.size;
      const removedCablesCount = beforeCables - (next.cables || []).length;
      const removedWiresCount = beforeWires - next.wires.length;

      // Drop empty AI Expansion rails if extra rails became completely unused
      if (next.rails.length > 2) {
        next.rails = next.rails.filter(
          (r, idx) =>
            idx < 2 ||
            !/ai expansion/i.test(r.name) ||
            next.components.some((c) => c.railId === r.id)
        );
      }

      if (action.relayoutAndReroute !== false && next.components.length > 0) {
        const curDims = getPanelDimensionsMm(next);
        if (isThreePhaseDistributionTopology(next)) {
          shouldApplyPractitionerLayout = true;
        } else {
          const direct = tryRelayoutToTargetSize(next, curDims.widthMm, curDims.heightMm, {
            groupSimilar: true,
            adaptiveBusbarSize: true,
          });
          if (direct.fits) {
            Object.assign(next, direct.project);
          } else {
            const opt = findOptimalPanelDimensions(next, { preferVertical: true, groupSimilar: true });
            if (opt.best && opt.best.fits) {
              Object.assign(next, opt.best.project);
            }
          }
          rerouteAllPanelWires(next);
        }
      }

      if (removedCompsCount > 0 || removedCablesCount > 0) {
        const parts: string[] = [];
        if (removedCompsCount > 0) parts.push(`${removedCompsCount} duplicate component(s)`);
        if (removedCablesCount > 0) parts.push(`${removedCablesCount} duplicate cable(s)`);
        if (removedWiresCount > 0) parts.push(`${removedWiresCount} stale wire(s)`);
        changeLog.push(`Deduplicated panel: removed ${parts.join(', ')}`);
      } else {
        changeLog.push('Checked components: no duplicates exceeded configured limits');
      }
      continue;
    }
    if (action.type === 'resize_panel') {
      const preResizeSnapshot = cloneProject(next);
      const targetRails = action.railCount ?? next.rails.length;

      if (action.phases) {
        next.settings.phases = action.phases;
        next.settings.voltageV = action.phases === 3 ? 400 : 230;
        next.settings.preset = `${action.phases}ph ${next.settings.voltageV}V · ${next.settings.grounding}`;
      }
      if (action.grounding) {
        next.settings.grounding = action.grounding;
        next.settings.preset = `${next.settings.phases}ph ${next.settings.voltageV}V · ${action.grounding}`;
      }
      if (typeof action.maxPowerKw === 'number') {
        next.settings.maxPowerKw = action.maxPowerKw;
      }

      const prevBounds = getActivePanelBounds(preResizeSnapshot);
      const baseX = next.settings.phases === 3 ? prevBounds.x + 140 : next.rails[0]?.x ?? prevBounds.x + 106;
      const startY = next.rails[0]?.y ?? 162;

      const desiredWidthMm =
        typeof action.panelWidthMm === 'number'
          ? action.panelWidthMm
          : action.modulesPerRail !== undefined
          ? Math.max(
              next.settings.panelWidthMm,
              Math.ceil((baseX + action.modulesPerRail * MOD_WIDTH + 60) / PANEL_PX_PER_MM)
            )
          : next.settings.panelWidthMm;

      const desiredHeightMm =
        typeof action.panelHeightMm === 'number'
          ? action.panelHeightMm
          : action.railCount !== undefined
          ? Math.max(
              next.settings.panelHeightMm,
              Math.ceil((startY + (targetRails - 1) * 240 + 130) / PANEL_PX_PER_MM)
            )
          : next.settings.panelHeightMm;

      next.settings.panelWidthMm = Math.max(
        MIN_PANEL_WIDTH_MM,
        Math.min(MAX_PANEL_WIDTH_MM, Math.round(desiredWidthMm))
      );
      next.settings.panelHeightMm = Math.max(
        MIN_PANEL_HEIGHT_MM,
        Math.min(MAX_PANEL_HEIGHT_MM, Math.round(desiredHeightMm))
      );

      const targetW = next.settings.panelWidthMm;
      const targetH = next.settings.panelHeightMm;
      const bounds = getActivePanelBounds(next);
      const targetRailX =
        next.settings.phases === 3 || targetW >= 400
          ? bounds.x + 140
          : bounds.x + 106;
      const rightReserve = targetW >= 500 ? 62 : 15;
      const fullWidthCap = Math.min(
        36,
        Math.max(4, Math.floor((bounds.right - rightReserve - targetRailX) / MOD_WIDTH))
      );
      const targetCap = action.modulesPerRail ?? fullWidthCap;

      let directWorked = false;
      if (!action.reflowComponents) {
        const computedYs = computeVerticalRailPositions(bounds, targetRails, undefined, {
          hasTopCables: true,
          hasBottomCables: true,
        });
        const rebuiltRails: DinRail[] = [];
        for (let i = 0; i < targetRails; i++) {
          const old = next.rails[i];
          const railX = targetRailX;
          const candidateRail: DinRail = {
            id: old?.id || `rail-${i + 1}`,
            name: action.railNames?.[i] || old?.name || `Rail ${i + 1}`,
            modulesCapacity: targetCap,
            y: computedYs?.[i] ?? startY + i * 240,
            x: railX,
          };
          const maxFit = maxFittingModulesOnRail(candidateRail, bounds);
          if (maxFit >= 4) {
            candidateRail.modulesCapacity = Math.min(targetCap, maxFit);
          }
          if (isRailWithinBounds(candidateRail, bounds)) {
            rebuiltRails.push(candidateRail);
          }
        }

        if (rebuiltRails.length > 0) {
          next.rails = rebuiltRails;
          const validRailIds = new Set(next.rails.map((r) => r.id));
          let overflowBlocked = false;
          const placed: PanelComponent[] = [];

          for (const comp of next.components) {
            const compH = getComponentHeightPx(comp);
            let targetRail = validRailIds.has(comp.railId)
              ? next.rails.find((r) => r.id === comp.railId)!
              : next.rails[next.rails.length - 1];
            let slot = findNearestFreeSlotOnRail(
              { settings: next.settings, rails: next.rails, components: placed, ducts: [], busbars: [] },
              targetRail.id,
              comp.modules,
              comp.positionMod,
              undefined,
              compH
            );
            if (slot === null) {
              for (const candidateRail of next.rails) {
                const s = findNearestFreeSlotOnRail(
                  { settings: next.settings, rails: next.rails, components: placed, ducts: [], busbars: [] },
                  candidateRail.id,
                  comp.modules,
                  0,
                  undefined,
                  compH
                );
                if (s !== null) {
                  targetRail = candidateRail;
                  slot = s;
                  break;
                }
              }
            }
            if (slot === null) {
              overflowBlocked = true;
              break;
            }
            placed.push({
              ...comp,
              railId: targetRail.id,
              positionMod: slot,
            });
          }

          if (!overflowBlocked && !next.rails.every((r) => isRailWithinBounds(r, bounds, placed))) {
            overflowBlocked = true;
          }

          if (!overflowBlocked) {
            next.components = placed;
            next.ducts = buildAutoDuctsForRails(next.rails, true, bounds, next.components, {
              hasTopCables: (next.cables || []).some((c) => c.entrySide === 'top'),
              hasBottomCables: (next.cables || []).some((c) => c.entrySide === 'bottom'),
            });
            const placedBusbars: BusbarBlock[] = [];
            for (const b of next.busbars) {
              const opt = findOptimalNewBusbarPlacement(
                {
                  settings: next.settings,
                  rails: next.rails,
                  components: next.components,
                  ducts: next.ducts || [],
                  busbars: placedBusbars,
                },
                b.kind,
                b.terminalsCount
              );
              if (opt) {
                placedBusbars.push({
                  ...b,
                  orientation: opt.orientation,
                  x: opt.x,
                  y: opt.y,
                  terminalsCount: opt.terminalsCount,
                });
              } else {
                const pos = resolveBusbarPosition(
                  {
                    settings: next.settings,
                    rails: next.rails,
                    components: next.components,
                    ducts: next.ducts || [],
                    busbars: placedBusbars,
                  },
                  b
                );
                placedBusbars.push({ ...b, x: pos.x, y: pos.y });
              }
            }
            next.busbars = placedBusbars;
            if (checkPanelBoundaryOverflows(next).length === 0) {
              directWorked = true;
            }
          }
        }
      }

      if (directWorked) {
        changeLog.push(
          `Resized panel enclosure to ${bounds.widthMm}×${bounds.heightMm}mm (${next.rails.length} DIN rail(s) × ${next.rails[0]?.modulesCapacity ?? targetCap}m)`
        );
      } else {
        // Automatic intelligent re-layout across optimal rail/duct/busbar layout inside requested bounds
        const relayout = tryRelayoutToTargetSize(preResizeSnapshot, targetW, targetH, {
          groupSimilar: true,
          requestedRailCount: action.railCount,
          requestedModulesPerRail: action.modulesPerRail,
          railNames: action.railNames,
          adaptiveBusbarSize: true,
        });
        if (relayout.fits) {
          relayout.project.settings = {
            ...next.settings,
            panelWidthMm: relayout.metrics.widthMm,
            panelHeightMm: relayout.metrics.heightMm,
          };
          Object.assign(next, relayout.project);
          changeLog.push(
            `Resized & auto-relayouted enclosure to ${relayout.metrics.widthMm}×${relayout.metrics.heightMm}mm (${relayout.metrics.railsCount} DIN rail(s) × ${relayout.metrics.modulesPerRail}m, ${relayout.metrics.railUtilizationPct}% rail fill)`
          );
        } else {
          const opt = findOptimalPanelDimensions(preResizeSnapshot, { preferVertical: true });
          const suggested = opt.best
            ? ` Smallest fitting standard enclosure: ${opt.best.metrics.widthMm}×${opt.best.metrics.heightMm}mm (${opt.best.metrics.railsCount}×${opt.best.metrics.modulesPerRail}m).`
            : '';
          Object.assign(next, preResizeSnapshot);
          changeLog.push(
            `Blocked resize_panel to ${targetW}×${targetH}mm: ${relayout.reason || 'components exceed target area.'}${suggested}`
          );
        }
      }
    }

    if (action.type === 'relayout_panel') {
      const curDims = getPanelDimensionsMm(next);
      const explicitTarget =
        typeof action.targetWidthMm === 'number' || typeof action.targetHeightMm === 'number';
      const targetW = action.targetWidthMm ?? curDims.widthMm;
      const targetH = action.targetHeightMm ?? curDims.heightMm;

      let appliedResult: ReturnType<typeof tryRelayoutToTargetSize> | null = null;

      if (action.optimizeSize) {
        const opt = findOptimalPanelDimensions(next, {
          preferVertical: true,
          groupSimilar: action.groupSimilar,
        });
        appliedResult = opt.best;
      } else {
        const directRelayout = tryRelayoutToTargetSize(next, targetW, targetH, {
          groupSimilar: action.groupSimilar,
          adaptiveBusbarSize: true,
        });
        if (directRelayout.fits) {
          appliedResult = directRelayout;
        } else if (!explicitTarget && action.resizeToFit) {
          const opt = findOptimalPanelDimensions(next, {
            preferVertical: true,
            groupSimilar: action.groupSimilar,
          });
          appliedResult = opt.best;
        }
      }

      if (appliedResult && appliedResult.fits) {
        Object.assign(next, appliedResult.project);
        if (isThreePhaseDistributionTopology(next)) {
          shouldApplyPractitionerLayout = true;
        } else if (action.rerouteWires && next.components.length > 0) {
          rerouteAllPanelWires(next);
          const recheck = tryRelayoutToTargetSize(
            next,
            appliedResult.metrics.widthMm,
            appliedResult.metrics.heightMm,
            { groupSimilar: action.groupSimilar, adaptiveBusbarSize: true }
          );
          if (recheck.fits) Object.assign(next, recheck.project);
        }
        changeLog.push(
          `Reorganized panel top-down (${appliedResult.metrics.widthMm}×${appliedResult.metrics.heightMm}mm, ${appliedResult.metrics.railsCount}×${appliedResult.metrics.modulesPerRail}m, ${appliedResult.metrics.railUtilizationPct}% rail fill, ${next.components.length} components grouped)`
        );
      } else {
        changeLog.push(
          `Could not relayout into ${targetW}×${targetH}mm without overflow; keeping existing enclosure.`
        );
      }
    }

    if (action.type === 'optimize_panel_size') {
      const prevDims = getPanelDimensionsMm(next);
      const opt = findOptimalPanelDimensions(next, {
        preferVertical: action.preferVertical,
        keepSpareCapacityPct: action.keepSpareCapacityPct,
        groupSimilar: action.groupSimilar,
      });

      if (!opt.best || !opt.best.fits) {
        changeLog.push('Could not find a fitting standard enclosure size for current components.');
        continue;
      }

      Object.assign(next, opt.best.project);
      if (action.rerouteWires && next.components.length > 0) {
        rerouteAllPanelWires(next);
        const stabilized = tryRelayoutToTargetSize(
          next,
          opt.best.metrics.widthMm,
          opt.best.metrics.heightMm,
          { groupSimilar: action.groupSimilar, adaptiveBusbarSize: true }
        );
        if (stabilized.fits) {
          Object.assign(next, stabilized.project);
        }
      }

      const finalDims = getPanelDimensionsMm(next);
      const finalCap = next.rails.reduce((s, r) => s + r.modulesCapacity, 0);
      const finalUsed = next.components.reduce((s, c) => s + c.modules, 0);
      const finalFill = finalCap > 0 ? Math.round((finalUsed / finalCap) * 100) : 0;
      const modsPerRail = next.rails[0]?.modulesCapacity ?? opt.best.metrics.modulesPerRail;
      const testedFittingCount = opt.testedCandidates.filter((c) => c.fits).length;

      changeLog.push(
        `Optimized enclosure from ${prevDims.widthMm}×${prevDims.heightMm}mm to ${finalDims.widthMm}×${finalDims.heightMm}mm (${next.rails.length} DIN rail(s) × ${modsPerRail}m, ${finalFill}% fill; evaluated ${opt.testedCandidates.length} standard sizes, ${testedFittingCount} fitting)`
      );
    }

    if (action.type === 'add_components') {
      if (action.replaceExisting) {
        const prevCount = next.components.filter((c) => !sessionCreatedComponentIds.has(c.id)).length;
        next.components = next.components.filter((c) => sessionCreatedComponentIds.has(c.id));
        next.wires = [];
        next.busbars = [];
        next.combBusbars = [];
        next.cables = (next.cables || []).filter((c) => sessionCreatedCableIds.has(c.id));
        shouldApplyPractitionerLayout = false;
        if (prevCount > 0) {
          changeLog.push(`Replaced ${prevCount} pre-existing component(s) before fresh placement`);
        }
      }

      let bounds = getActivePanelBounds(next);
      let addedCount = 0;
      let blockedCount = 0;
      let addedThreePhase = false;
      const hadZeroWiresInitially = next.wires.length === 0;
      const newlyAddedIds: string[] = [];
      const overflowTemplates: PanelComponent[] = [];

      for (const req of action.items) {
        const cat = resolveCatalogItem(req.catalogId, catalog);
        if (!cat || cat.type === 'WIRING_DUCT' || cat.type === 'CABLE_IN' || cat.type === 'CABLE_OUT') continue;

        if (cat.defaultPoles === '3P' || cat.defaultPoles === '4P') {
          addedThreePhase = true;
          next.settings.phases = 3;
          next.settings.voltageV = 400;
          next.settings.preset = `3ph 400V · ${next.settings.grounding}`;
        }

        for (let i = 0; i < req.qty; i++) {
          const mods = req.modules ?? cat.defaultModules;
          const catHeight = getCatalogItemHeightPx(cat);

          if (cat.defaultMountType === 'panel_door') {
            const existingDoors = next.components.filter((c) => isPanelDoorMounted(c));
            const doorPos = getDoorPanelDefaultPosition(bounds, existingDoors.length);

            const doorComp: PanelComponent = {
              id: `ai-cmp-${Date.now()}-${next.components.length + overflowTemplates.length + 1}-${i}`,
              catalogId: cat.id,
              type: cat.type,
              brand: cat.brand,
              series: cat.series,
              sku: cat.sku,
              railId: next.rails[0]?.id || 'rail-1',
              positionMod: 0,
              mountType: 'panel_door',
              mountX: doorPos.x,
              mountY: doorPos.y,
              modules: mods,
              heightPx: catHeight,
              poles: cat.defaultPoles,
              name: req.name
                ? req.qty > 1
                  ? `${req.name} #${i + 1}`
                  : req.name
                : `${cat.name} #${next.components.length + 1}`,
              ratingA: req.ratingA ?? cat.defaultRatingA,
              curve: cat.defaultCurve,
              breakingCapacityKa: cat.defaultBreakingKa,
              zone: req.zone || 'Panel Door',
              supplyDirection: 'top',
              sourceId: null,
              sourceRole: 'Grid',
              loadKw: cat.defaultLoadKw,
              cableCrossSectionMm2: cat.defaultCableMm2,
              cableConductors: cat.defaultCableConductors,
              cableLengthM: 1.5,
              cableInstallMethod: 'free_air',
              criticalCircuit: false,
              isOn: true,
              tripped: false,
              indicatorColor: 'green',
            };
            next.components.push(doorComp);
            sessionCreatedComponentIds.add(doorComp.id);
            newlyAddedIds.push(doorComp.id);
            addedCount++;
            continue;
          }

          const requestedRail =
            typeof req.railIndex === 'number' && next.rails[req.railIndex]
              ? next.rails[req.railIndex]
              : undefined;

          const smart = findSmartSlotForComponent(
            next,
            cat.type,
            mods,
            requestedRail?.id,
            i === 0 ? req.positionMod : undefined,
            undefined,
            catHeight
          );

          let targetRail = smart
            ? next.rails.find((r) => r.id === smart.railId)
            : requestedRail || next.rails[0];
          let pos: number | null = smart ? smart.posMod : null;

          const newCompTemplate: PanelComponent = {
            id: `ai-cmp-${Date.now()}-${next.components.length + overflowTemplates.length + 1}-${i}`,
            catalogId: cat.id,
            type: cat.type,
            brand: cat.brand,
            series: cat.series,
            sku: cat.sku,
            railId: targetRail?.id || next.rails[0]?.id || 'rail-1',
            positionMod: pos ?? 0,
            mountType: cat.defaultMountType || 'din_rail',
            modules: mods,
            heightPx: cat.defaultHeightPx,
            poles: cat.defaultPoles,
            name: req.name
              ? req.qty > 1
                ? `${req.name} #${i + 1}`
                : req.name
              : `${cat.name} #${next.components.length + overflowTemplates.length + 1}`,
            ratingA: req.ratingA ?? cat.defaultRatingA,
            curve: cat.defaultCurve,
            breakingCapacityKa: cat.defaultBreakingKa,
            rcdSensitivityMa: cat.defaultRcdMa,
            rcdType: cat.defaultRcdMa ? 'A' : undefined,
            zone: req.zone || 'General',
            supplyDirection: cat.type === 'DC_PSU' ? 'bottom' : 'top',
            sourceId: null,
            sourceRole: cat.category === 'AUTOMATION' || cat.type === 'DC_PSU' ? '24V_PSU' : 'Grid',
            loadKw: cat.defaultLoadKw,
            cableCrossSectionMm2: cat.defaultCableMm2,
            cableConductors: cat.defaultCableConductors,
            cableLengthM: 8,
            cableInstallMethod: 'tray',
            criticalCircuit: cat.type === 'PLC_CPU' || cat.type === 'DC_PSU',
            isOn: true,
            tripped: false,
          };
          if (
            (cat.defaultPoles === '3P' || cat.defaultPoles === '4P') &&
            (cat.defaultRatingA >= 100 ||
              cat.id === 'cat-mcb-schneider-nsx250n' ||
              cat.series?.includes('NSX'))
          ) {
            newCompTemplate.supplyDirection = 'bottom';
          }

          if (pos === null && catHeight > LAYOUT_DEVICE_HEIGHT) {
            const horzSmart = findSmartSlotForComponent(
              { ...next, ducts: [] },
              cat.type,
              mods,
              requestedRail?.id,
              i === 0 ? req.positionMod : undefined,
              undefined,
              LAYOUT_DEVICE_HEIGHT
            );
            if (horzSmart) {
              const curDims = getPanelDimensionsMm(next);
              const relaid = tryRelayoutToTargetSize(
                {
                  ...next,
                  components: [
                    ...next.components,
                    { ...newCompTemplate, railId: horzSmart.railId, positionMod: horzSmart.posMod },
                  ],
                },
                curDims.widthMm,
                curDims.heightMm,
                {
                  groupSimilar: false,
                  adaptiveBusbarSize: false,
                  requestedRailCount: next.rails.length,
                }
              );
              if (relaid.fits) {
                Object.assign(next, relaid.project);
                bounds = getActivePanelBounds(next);
                newlyAddedIds.push(newCompTemplate.id);
                addedCount++;
                continue;
              }
            }
          }

          if (pos === null) {
            const optRail = findOptimalNewRailPlacement(next);
            if (optRail && optRail.modulesCapacity >= mods) {
              const newRailNum = next.rails.length + 1;
              const candidateRail: DinRail = {
                id: `rail-${newRailNum}`,
                name: `Rail ${newRailNum} — AI Expansion`,
                modulesCapacity: optRail.modulesCapacity,
                y: optRail.y,
                x: optRail.x,
              };
              const candidateRails = [...next.rails, candidateRail];
              const candidateComp = { ...newCompTemplate, railId: candidateRail.id, positionMod: 0 };
              const overflowCheck = checkPanelBoundaryOverflows({
                settings: next.settings,
                rails: candidateRails,
                components: [...next.components, candidateComp],
                ducts: next.ducts || [],
                busbars: next.busbars,
              });
              if (overflowCheck.length === 0) {
                next.rails = candidateRails;
                targetRail = candidateRail;
                pos = 0;
              }
            }
          }

          if (pos === null || !targetRail) {
            overflowTemplates.push(newCompTemplate);
            continue;
          }

          const newComp: PanelComponent = {
            ...newCompTemplate,
            railId: targetRail.id,
            positionMod: pos,
          };

          next.components.push(newComp);
          sessionCreatedComponentIds.add(newComp.id);
          newlyAddedIds.push(newComp.id);
          addedCount++;
        }
      }

      // Automatically expand the enclosure to fit all remaining components cleanly instead of blocking them
      if (overflowTemplates.length > 0) {
        const expandedOpt = findOptimalPanelDimensions(
          {
            ...next,
            components: [...next.components, ...overflowTemplates],
          },
          { preferVertical: true, groupSimilar: true }
        );
        if (expandedOpt.best && expandedOpt.best.fits) {
          Object.assign(next, expandedOpt.best.project);
          bounds = getActivePanelBounds(next);
          for (const oc of overflowTemplates) {
            sessionCreatedComponentIds.add(oc.id);
            newlyAddedIds.push(oc.id);
            addedCount++;
          }
          changeLog.push(
            `Auto-expanded enclosure to ${expandedOpt.best.metrics.widthMm}×${expandedOpt.best.metrics.heightMm}mm (${expandedOpt.best.metrics.railsCount}×${expandedOpt.best.metrics.modulesPerRail}m) to fit all ${overflowTemplates.length} additional component(s)`
          );
        } else {
          blockedCount += overflowTemplates.length;
        }
      }

      const shouldAutoWire =
        action.autoWire === true ||
        (action.autoWire !== false && hadZeroWiresInitially && addedCount >= 2 && (hasResizePanelAction || addedThreePhase));
      if (shouldAutoWire && addedCount > 0) {
        const shouldFullTopologyWire =
          hadZeroWiresInitially ||
          addedThreePhase ||
          action.items.length >= 2 ||
          next.components.length <= 12;
        if (shouldFullTopologyWire) {
          rerouteAllPanelWires(next, {
            ensureCablesIn: !hasExplicitInCableAction,
            ensureCablesOut: !hasExplicitOutCableAction,
            usePhaseBusbars: addedThreePhase || next.settings.phases === 3,
          });
          if (isThreePhaseDistributionTopology(next)) {
            shouldApplyPractitionerLayout = true;
          }
        } else {
          for (const compId of newlyAddedIds) {
            const c = next.components.find((item) => item.id === compId);
            if (c) autoWireSingleComponent(next, c);
          }
        }
      }

      if (addedCount > 0) changeLog.push(`Added ${addedCount} component(s) to DIN rails`);
      if (blockedCount > 0) {
        changeLog.push(
          `Blocked ${blockedCount} component(s): even maximum enclosure (${MAX_PANEL_WIDTH_MM}×${MAX_PANEL_HEIGHT_MM}mm) cannot fit remaining modules.`
        );
      }
    }

    if (action.type === 'remove_components') {
      const idSet = new Set(action.componentIds || []);
      const q = action.matchNameOrType?.trim().toLowerCase();
      const before = next.components.length;
      const removedIds = new Set<string>();
      next.components = next.components.filter((c) => {
        const matchAll = Boolean(action.all);
        const matchId = idSet.has(c.id);
        const matchQuery =
          Boolean(q) &&
          (c.name.toLowerCase().includes(q!) ||
            c.type.toLowerCase() === q ||
            c.catalogId.toLowerCase() === q ||
            c.catalogId.toLowerCase().includes(q!));
        if (matchAll || matchId || matchQuery) {
          removedIds.add(c.id);
          return false;
        }
        return true;
      });
      next.wires = next.wires.filter((w) => !removedIds.has(w.fromId) && !removedIds.has(w.toId));
      next.cables = (next.cables || []).map((cbl) =>
        cbl.targetEntityId && removedIds.has(cbl.targetEntityId)
          ? { ...cbl, targetEntityId: undefined }
          : cbl
      );
      const removed = before - next.components.length;
      if (removed > 0) changeLog.push(`Removed ${removed} component(s) and dangling wires`);
    }

    if (action.type === 'update_component') {
      const target = next.components.find((c) => c.id === action.componentId);
      if (target) {
        const prevRailId = target.railId;
        const prevPos = target.positionMod;
        const { railIndex, positionMod, ...rest } = action.patch;
        Object.assign(target, rest);
        if (typeof railIndex === 'number' && next.rails[railIndex]) {
          target.railId = next.rails[railIndex].id;
        }
        const desiredPos = typeof positionMod === 'number' ? positionMod : target.positionMod;
        const targetH = getComponentHeightPx(target);
        if (!isSlotFreeOnRail(next, target.railId, desiredPos, target.modules, target.id, targetH)) {
          const safePos = findNearestFreeSlotOnRail(next, target.railId, target.modules, desiredPos, target.id, targetH);
          if (safePos !== null) {
            target.positionMod = safePos;
          } else {
            target.railId = prevRailId;
            target.positionMod = prevPos;
            changeLog.push(`Blocked moving "${target.name}": would overlap or overflow active panel bounds.`);
            continue;
          }
        } else {
          target.positionMod = desiredPos;
        }
        changeLog.push(`Updated "${target.name}"`);
      }
    }

    if (action.type === 'rebuild_ducting') {
      const bounds = getActivePanelBounds(next);
      if (action.mode === 'custom' && action.customDucts && action.customDucts.length > 0) {
        const customBuilt: CableDuct[] = [];
        let skippedDucts = 0;
        for (let idx = 0; idx < action.customDucts.length; idx++) {
          const d = clampDuctToBounds(action.customDucts[idx], bounds);
          const pos = resolveDuctPosition(
            {
              settings: next.settings,
              rails: next.rails,
              components: next.components,
              ducts: customBuilt,
              busbars: next.busbars,
            },
            d
          );
          const builtDuct: CableDuct = {
            id: `duct-ai-custom-${idx + 1}`,
            label: d.label,
            orientation: d.orientation,
            x: pos.x,
            y: pos.y,
            lengthPx: d.lengthPx,
            widthMm: 35,
          };
          if (
            isDuctPositionValid(
              {
                settings: next.settings,
                rails: next.rails,
                components: next.components,
                ducts: customBuilt,
                busbars: next.busbars,
              },
              builtDuct
            )
          ) {
            customBuilt.push(builtDuct);
          } else {
            skippedDucts++;
          }
        }
        next.ducts = customBuilt;
        if (skippedDucts > 0) {
          changeLog.push(`Skipped ${skippedDucts} custom duct(s) that would overflow or overlap.`);
        }
      } else {
        next.ducts = buildAutoDuctsForRails(
          next.rails,
          action.mode !== 'horizontal-only',
          bounds,
          next.components,
          {
            hasTopCables: (next.cables || []).some((c) => c.entrySide === 'top'),
            hasBottomCables: (next.cables || []).some((c) => c.entrySide === 'bottom'),
          }
        );
      }
      changeLog.push(`Rebuilt ${next.ducts.length} slotted 3.5cm ducting channel(s)`);
    }

    if (action.type === 'reroute_wires') {
      if (action.rebuildDuctingFirst) {
        next.ducts = buildAutoDuctsForRails(
          next.rails,
          true,
          getActivePanelBounds(next),
          next.components,
          {
            hasTopCables: (next.cables || []).some((c) => c.entrySide === 'top'),
            hasBottomCables: (next.cables || []).some((c) => c.entrySide === 'bottom'),
          }
        );
      }
      if (isThreePhaseDistributionTopology(next)) {
        shouldApplyPractitionerLayout = true;
      } else {
        rerouteAllPanelWires(next, { ensureCables: true });
      }
      changeLog.push(`Rerouted ${next.wires.length} conductor/signal wires`);
    }

    if (action.type === 'add_cable') {
      const sortedDin = [...next.components]
        .filter((c) => !isPanelDoorMounted(c) && c.type !== 'BLANKING_PLATE')
        .sort((a, b) => {
          const ra = next.rails.findIndex((r) => r.id === a.railId);
          const rb = next.rails.findIndex((r) => r.id === b.railId);
          if (ra !== rb) return ra - rb;
          return a.positionMod - b.positionMod;
        });
      const incomer =
        sortedDin.find(
          (c) =>
            c.type === 'ISOLATOR' ||
            c.type === 'ATS' ||
            ((c.type === 'MCB' || c.type === 'RCD') && (c.poles === '3P' || c.poles === '4P'))
        ) ||
        sortedDin.find((c) => c.type === 'MCB' || c.type === 'RCD') ||
        sortedDin[0];

      let resolvedTargetId = action.targetEntityId;
      let resolvedPhase = action.phaseAssignment;
      let resolvedEntrySide = action.entrySide;

      if (action.direction === 'in') {
        if (!resolvedTargetId && incomer) {
          resolvedTargetId = incomer.id;
        }
        if (!resolvedEntrySide) {
          resolvedEntrySide = 'bottom';
        }
      } else {
        const isMultiPole = (action.cores ?? 3) >= 4;
        const candidateOutBreakers = sortedDin.filter(
          (c) =>
            c.id !== incomer?.id &&
            (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE' || c.type === 'CONTACTOR') &&
            (isMultiPole ? c.poles === '3P' || c.poles === '4P' : c.poles === '1P')
        );
        if (!resolvedTargetId && candidateOutBreakers.length > 0) {
          const unused = candidateOutBreakers.find(
            (br) => !(next.cables || []).some((cbl) => cbl.direction === 'out' && cbl.targetEntityId === br.id)
          );
          const chosen = unused || candidateOutBreakers[(next.cables || []).filter((c) => c.direction === 'out').length % candidateOutBreakers.length];
          resolvedTargetId = chosen.id;
        }
        if (resolvedTargetId && !resolvedPhase) {
          const feedWire = next.wires.find(
            (w) =>
              w.toId === resolvedTargetId &&
              (w.wireType === 'L1' || w.wireType === 'L2' || w.wireType === 'L3')
          );
          if (feedWire) {
            resolvedPhase = feedWire.wireType as 'L1' | 'L2' | 'L3';
          }
        }
        if (!resolvedEntrySide) {
          const targetComp = resolvedTargetId
            ? next.components.find((c) => c.id === resolvedTargetId)
            : undefined;
          resolvedEntrySide =
            targetComp?.supplyDirection === 'bottom' || isThreePhaseDistributionTopology(next) || isRegularDistributionTopology(next)
              ? 'top'
              : 'bottom';
        }
      }

      const cable = buildDefaultCable(next, {
        direction: action.direction,
        cableType: action.cableType,
        cores: action.cores,
        crossSectionMm2: action.crossSectionMm2,
        lengthM: action.lengthM,
        entrySide: resolvedEntrySide,
        label: action.label,
        targetEntityId: resolvedTargetId,
        phaseAssignment: resolvedPhase,
        destinationNote: action.destinationNote,
      });
      next.cables!.push(cable);
      sessionCreatedCableIds.add(cable.id);
      if (action.autoWire) {
        autoWireCableToPanel(next, cable, { idPrefix: 'ai-cbl' });
      }
      changeLog.push(
        `Added ${cable.direction === 'in' ? 'Cable In' : 'Cable Out'} "${cable.label}" (${cable.cableType} ${cable.cores}×${cable.crossSectionMm2}mm²)`
      );
    }

    if (action.type === 'update_cable') {
      const target = (next.cables || []).find(
        (c) => c.id === action.cableId || c.label.toLowerCase() === action.cableId.toLowerCase()
      );
      if (target) {
        Object.assign(target, action.patch);
        target.x = clampCablePosition(next, target.x);
        target.glandSize = suggestGlandSize(target.cores, target.crossSectionMm2);
        changeLog.push(`Updated cable "${target.label}" (${target.cableType} ${target.cores}×${target.crossSectionMm2}mm²)`);
      }
    }

    if (action.type === 'remove_cable') {
      const idSet = new Set(action.cableIds || []);
      const q = action.matchLabel?.trim().toLowerCase();
      const removed = new Set<string>();
      next.cables = (next.cables || []).filter((c) => {
        if (idSet.has(c.id) || (q && (c.label.toLowerCase().includes(q) || c.cableType.toLowerCase() === q))) {
          removed.add(c.id);
          return false;
        }
        return true;
      });
      next.wires = next.wires.filter((w) => !removed.has(w.fromId) && !removed.has(w.toId));
      if (removed.size > 0) changeLog.push(`Removed ${removed.size} field cable(s)`);
    }
  }

  // If AI built a multi-branch panel from scratch and only emitted 1 template outgoing cable, expand outgoing cables cleanly to cover every branch MCB
  if (hasAddComponentsAction && isThreePhaseDistributionTopology(next)) {
    const dinComps = next.components.filter(
      (c) => !isPanelDoorMounted(c) && c.type !== 'BLANKING_PLATE'
    );
    const incomerRank = (x: PanelComponent) => {
      const isHeavyMccb =
        x.type === 'MCB' &&
        (x.ratingA >= 100 || x.catalogId === 'cat-mcb-schneider-nsx250n' || x.series?.includes('NSX'));
      if (x.type === 'ATS') return 55;
      if (isHeavyMccb) return 50;
      if (x.type === 'ISOLATOR') return 45;
      if (x.type === 'MCB') return 35;
      if (x.type === 'RCD') return 25;
      return 0;
    };
    const incomer =
      [...dinComps]
        .filter((c) => c.poles === '3P' || c.poles === '4P')
        .sort((a, b) => incomerRank(b) - incomerRank(a) || b.ratingA - a.ratingA)[0] ||
      dinComps[0];
    const branches = dinComps.filter(
      (c) =>
        c.id !== incomer?.id &&
        (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
    );
    const outCables = (next.cables || []).filter((c) => c.direction === 'out');
    if (branches.length > 1 && outCables.length > 0 && outCables.length < branches.length) {
      const templateOut = outCables[0];
      for (let idx = 0; idx < branches.length; idx++) {
        const br = branches[idx];
        const hasOut = (next.cables || []).some(
          (c) => c.direction === 'out' && c.targetEntityId === br.id
        );
        if (!hasOut) {
          const is3P = br.poles === '3P' || br.poles === '4P';
          const phase = is3P ? '3P' : (['L1', 'L2', 'L3'][idx % 3] as 'L1' | 'L2' | 'L3');
          const safeMm2 = is3P
            ? Math.max(br.cableCrossSectionMm2 || 16, br.ratingA >= 100 ? 50 : br.ratingA >= 63 ? 16 : 6)
            : templateOut.crossSectionMm2;
          const cloned = buildDefaultCable(next, {
            direction: 'out',
            cableType: is3P ? 'NYFGBY' : templateOut.cableType,
            cores: is3P ? 5 : templateOut.cores,
            crossSectionMm2: safeMm2,
            lengthM: templateOut.lengthM,
            entrySide: 'top',
            label: `OUT-${idx + 1}`,
            targetEntityId: br.id,
            phaseAssignment: phase,
            destinationNote: `${br.zone || 'Circuit'} (${phase})`,
          });
          next.cables!.push(cloned);
        }
      }
    }
    shouldApplyPractitionerLayout = true;
  }

  // Apply Field-Practitioner 3-Phase Layout (Bottom Cable In -> Main 3P MCB -> L1/L2/L3 Phase Busbars -> Upper 1P/3P MCBs -> Top Trunking -> Top Cable Out)
  if (shouldApplyPractitionerLayout) {
    arrangePractitionerThreePhaseFlow(next, {
      allowCompact: hasResizePanelAction || hasRelayoutAction || hasAddComponentsAction,
    });
  } else if (next.cables && next.cables.length > 0) {
    next.cables = next.cables.map((cbl, idx) => ({
      ...cbl,
      x:
        cbl.x > 0
          ? clampCablePosition(next, cbl.x)
          : findFreeCableX(next, cbl.entrySide, undefined, cbl.id) + idx * 0,
    }));
  }

  // Final anti-overlap & active enclosure bounds pass
  const normalized = resolveAllOverlaps(next);
  return { project: normalized, changeLog, undoSteps };
}
