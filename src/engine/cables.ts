import { getActivePanelBounds } from './antiOverlap.ts';
import { getTerminalsForComponent } from './electricalSolver.ts';
import { connectWireRespectingBranchLimit } from './smartWiring.ts';
import type {
  FieldCableDirection,
  FieldCableType,
  PanelCable,
  PanelComponent,
  PanelProject,
  TerminalRole,
  WireType,
} from '../types/panel.ts';

export interface FieldCableSpec {
  type: FieldCableType;
  label: string;
  shortDesc: string;
  jacketColor: string;
  jacketBorderColor: string;
  stripeColor?: string;
  armoured?: boolean;
  shielded?: boolean;
  glandTone: 'brass' | 'nickel' | 'polyamide';
  defaultCoresIn: number;
  defaultCoresOut: number;
  defaultInstallMethod: PanelCable['installMethod'];
}

export const FIELD_CABLE_SPECS: Record<FieldCableType, FieldCableSpec> = {
  NYM: {
    type: 'NYM',
    label: 'NYM',
    shortDesc: 'Cu/PVC/PVC Indoor Fixed',
    jacketColor: '#CBD5E1',
    jacketBorderColor: '#64748B',
    glandTone: 'polyamide',
    defaultCoresIn: 5,
    defaultCoresOut: 3,
    defaultInstallMethod: 'conduit',
  },
  NYFGBY: {
    type: 'NYFGBY',
    label: 'NYFGBY',
    shortDesc: 'Cu/PVC/SWA Armoured Power',
    jacketColor: '#1E293B',
    jacketBorderColor: '#0F172A',
    stripeColor: '#94A3B8',
    armoured: true,
    glandTone: 'brass',
    defaultCoresIn: 4,
    defaultCoresOut: 4,
    defaultInstallMethod: 'underground',
  },
  NYY: {
    type: 'NYY',
    label: 'NYY',
    shortDesc: 'Cu/PVC/PVC Heavy Outdoor/Tray',
    jacketColor: '#0F172A',
    jacketBorderColor: '#334155',
    glandTone: 'polyamide',
    defaultCoresIn: 4,
    defaultCoresOut: 4,
    defaultInstallMethod: 'tray',
  },
  N2XY: {
    type: 'N2XY',
    label: 'N2XY',
    shortDesc: 'Cu/XLPE/PVC High Ampacity',
    jacketColor: '#1E293B',
    jacketBorderColor: '#0F172A',
    stripeColor: '#EF4444',
    glandTone: 'brass',
    defaultCoresIn: 4,
    defaultCoresOut: 4,
    defaultInstallMethod: 'tray',
  },
  NYMHY: {
    type: 'NYMHY',
    label: 'NYMHY',
    shortDesc: 'Cu/PVC Flexible Multi-Core',
    jacketColor: '#E2E8F0',
    jacketBorderColor: '#475569',
    glandTone: 'polyamide',
    defaultCoresIn: 3,
    defaultCoresOut: 3,
    defaultInstallMethod: 'free_air',
  },
  NYA: {
    type: 'NYA',
    label: 'NYA',
    shortDesc: 'Single-Core PVC in Conduit',
    jacketColor: '#92400E',
    jacketBorderColor: '#78350F',
    glandTone: 'polyamide',
    defaultCoresIn: 1,
    defaultCoresOut: 1,
    defaultInstallMethod: 'conduit',
  },
  LIYCY: {
    type: 'LIYCY',
    label: 'LiYCY',
    shortDesc: 'Shielded Control / RS-485 Data',
    jacketColor: '#94A3B8',
    jacketBorderColor: '#475569',
    shielded: true,
    glandTone: 'nickel',
    defaultCoresIn: 2,
    defaultCoresOut: 2,
    defaultInstallMethod: 'tray',
  },
};

export const FIELD_CABLE_TYPE_LIST: FieldCableType[] = [
  'NYM',
  'NYFGBY',
  'NYY',
  'N2XY',
  'NYMHY',
  'NYA',
  'LIYCY',
];

export interface CableCoreTerminal {
  id: string;
  label: string;
  role: TerminalRole;
  wireType: WireType;
  insulationHex: string;
}

export function getCableCoreTerminals(cable: Pick<PanelCable, 'cableType' | 'cores' | 'phaseAssignment'>): CableCoreTerminal[] {
  const cores = Math.max(1, Math.min(5, Math.round(cable.cores || 3)));
  const phase = cable.phaseAssignment || (cores >= 4 ? '3P' : 'L1');

  if (cable.cableType === 'LIYCY' || (cores === 2 && phase !== '3P' && cable.cableType !== 'NYM' && cable.cableType !== 'NYMHY' && cable.cableType !== 'NYA')) {
    return [
      { id: 'core-SIG1', label: 'A+', role: 'SIGNAL', wireType: 'SIGNAL', insulationHex: '#F59E0B' },
      { id: 'core-SIG2', label: 'B-', role: 'SIGNAL', wireType: 'SIGNAL', insulationHex: '#64748B' },
    ];
  }

  if (cores === 1) {
    const role: TerminalRole = phase === 'L2' ? 'L2' : phase === 'L3' ? 'L3' : 'L1';
    const wireType: WireType = role === 'L2' ? 'L2' : role === 'L3' ? 'L3' : 'L1';
    const hex = role === 'L2' ? '#1E293B' : role === 'L3' ? '#64748B' : '#8B5A2B';
    return [{ id: `core-${role}`, label: role, role, wireType, insulationHex: hex }];
  }

  if (cores === 2) {
    const role: TerminalRole = phase === 'L2' ? 'L2' : phase === 'L3' ? 'L3' : 'L1';
    const wireType: WireType = role === 'L2' ? 'L2' : role === 'L3' ? 'L3' : 'L1';
    const hex = role === 'L2' ? '#1E293B' : role === 'L3' ? '#64748B' : '#8B5A2B';
    return [
      { id: `core-${role}`, label: role, role, wireType, insulationHex: hex },
      { id: 'core-N', label: 'N', role: 'N', wireType: 'N', insulationHex: '#2563EB' },
    ];
  }

  if (cores === 3) {
    const role: TerminalRole = phase === 'L2' ? 'L2' : phase === 'L3' ? 'L3' : 'L1';
    const wireType: WireType = role === 'L2' ? 'L2' : role === 'L3' ? 'L3' : 'L1';
    const hex = role === 'L2' ? '#1E293B' : role === 'L3' ? '#64748B' : '#8B5A2B';
    return [
      { id: `core-${role}`, label: role, role, wireType, insulationHex: hex },
      { id: 'core-N', label: 'N', role: 'N', wireType: 'N', insulationHex: '#2563EB' },
      { id: 'core-PE', label: 'PE', role: 'PE', wireType: 'PE', insulationHex: '#16A34A' },
    ];
  }

  if (cores === 4) {
    return [
      { id: 'core-L1', label: 'L1', role: 'L1', wireType: 'L1', insulationHex: '#8B5A2B' },
      { id: 'core-L2', label: 'L2', role: 'L2', wireType: 'L2', insulationHex: '#1E293B' },
      { id: 'core-L3', label: 'L3', role: 'L3', wireType: 'L3', insulationHex: '#64748B' },
      { id: 'core-N', label: 'N', role: 'N', wireType: 'N', insulationHex: '#2563EB' },
    ];
  }

  return [
    { id: 'core-L1', label: 'L1', role: 'L1', wireType: 'L1', insulationHex: '#8B5A2B' },
    { id: 'core-L2', label: 'L2', role: 'L2', wireType: 'L2', insulationHex: '#1E293B' },
    { id: 'core-L3', label: 'L3', role: 'L3', wireType: 'L3', insulationHex: '#64748B' },
    { id: 'core-N', label: 'N', role: 'N', wireType: 'N', insulationHex: '#2563EB' },
    { id: 'core-PE', label: 'PE', role: 'PE', wireType: 'PE', insulationHex: '#16A34A' },
  ];
}

export function suggestGlandSize(cores: number, crossSectionMm2: number): string {
  const totalCopper = cores * crossSectionMm2;
  if (totalCopper <= 12) return 'M20';
  if (totalCopper <= 32) return 'M25';
  if (totalCopper <= 80) return 'M32';
  if (totalCopper <= 180) return 'M40';
  return 'M50';
}

export function getRecommendedFeederMm2(
  comp?: Pick<PanelComponent, 'ratingA' | 'cableCrossSectionMm2' | 'poles' | 'catalogId' | 'series'>
): number {
  if (!comp) return 16;
  const base = comp.cableCrossSectionMm2 || 0;
  const isNsx250 =
    comp.catalogId === 'cat-mcb-schneider-nsx250n' ||
    comp.series?.includes('NSX250') ||
    comp.series?.includes('NSX');
  if (comp.ratingA >= 200 || (isNsx250 && comp.ratingA >= 160)) return Math.max(95, base);
  if (comp.ratingA >= 150) return Math.max(70, base);
  if (comp.ratingA >= 100) return Math.max(35, base);
  if (comp.ratingA >= 63) return Math.max(16, base);
  if (comp.ratingA >= 40) return Math.max(10, base);
  if (comp.poles === '3P' || comp.poles === '4P') return Math.max(6, base);
  return Math.max(10, base);
}

export function getFieldCableSheathWidthPx(
  cable: Pick<PanelCable, 'cableType' | 'cores' | 'crossSectionMm2'>
): number {
  const mm2 = Math.max(0.75, cable.crossSectionMm2 || 2.5);
  const cores = Math.max(1, Math.min(5, Math.round(cable.cores || 3)));
  const spec = FIELD_CABLE_SPECS[cable.cableType] || FIELD_CABLE_SPECS.NYM;
  // Scale so 2.5mm² stays ~10-11px while heavy 95-120mm² NYFGBY reaches ~56-64px (~5-6x standard)
  const sizeBase = 4.5 + Math.pow(mm2, 0.56) * 3.55;
  const coreBonus = (cores - 2) * 1.6;
  const armorBonus = spec.armoured ? 4.8 : spec.type === 'N2XY' || spec.type === 'NYY' ? 2.5 : 0;
  return Number(Math.max(9.5, Math.min(64, sizeBase + coreBonus + armorBonus)).toFixed(1));
}

export function getCableGlandWidthPx(cores: number, sheathW = 0): number {
  return Math.max(52, Math.min(5, Math.max(1, cores)) * 16 + 16, sheathW > 0 ? Math.ceil(sheathW + 14) : 0);
}

export function getCableTerminalCoords(
  project: Pick<PanelProject, 'settings' | 'rails' | 'components' | 'ducts' | 'busbars'>,
  cable: PanelCable,
  terminalId: string
): { x: number; y: number; side: 'top' | 'bottom'; exitDir: 'up' | 'down' } | null {
  const cores = getCableCoreTerminals(cable);
  const idx = cores.findIndex((c) => c.id === terminalId);
  if (idx < 0) return null;
  const bounds = getActivePanelBounds(project);
  const spacing = 16;
  const startX = cable.x - ((cores.length - 1) * spacing) / 2;
  const px = Math.max(bounds.x + 12, Math.min(bounds.right - 12, startX + idx * spacing));
  const py = cable.entrySide === 'top' ? bounds.y + 18 : bounds.bottom - 18;
  return {
    x: px,
    y: py,
    side: cable.entrySide,
    exitDir: cable.entrySide === 'top' ? 'down' : 'up',
  };
}

export function findFreeCableX(
  project: Pick<PanelProject, 'settings' | 'rails' | 'components' | 'ducts' | 'busbars' | 'cables'>,
  entrySide: 'top' | 'bottom',
  desiredX?: number,
  excludeCableId?: string,
  preferredGap?: number
): number {
  const bounds = getActivePanelBounds(project);
  const minX = bounds.x + 144; // stay clear of left busbar columns & left vertical duct
  const maxX = Math.max(minX, bounds.right - 56);
  const existing = (project.cables || []).filter(
    (c) => c.id !== excludeCableId && c.entrySide === entrySide && c.x >= bounds.x - 100
  );

  const isClear = (x: number, minGap: number) =>
    existing.every((c) => {
      const heavyExtra = c.crossSectionMm2 >= 50 ? 22 : c.crossSectionMm2 >= 25 ? 10 : 0;
      return Math.abs(c.x - x) >= minGap + heavyExtra;
    });

  const usableSpan = Math.max(80, maxX - minX);
  const targetGap =
    typeof preferredGap === 'number' && Number.isFinite(preferredGap)
      ? Math.max(44, Math.min(96, Math.round(preferredGap)))
      : existing.length >= 8
      ? Math.max(46, Math.min(84, Math.floor(usableSpan / Math.max(1, existing.length + 1))))
      : 96;

  if (typeof desiredX === 'number' && Number.isFinite(desiredX)) {
    const clamped = Math.round(Math.max(minX, Math.min(maxX, desiredX)));
    if (isClear(clamped, targetGap)) return clamped;
    // Try gentle nearby offsets near desiredX so cable stays close to its breaker
    for (let offset = 12; offset <= Math.max(160, targetGap * 2); offset += 12) {
      for (const cand of [clamped + offset, clamped - offset]) {
        if (cand >= minX && cand <= maxX && isClear(cand, targetGap)) {
          return Math.round(cand);
        }
      }
    }
  }

  for (const gap of [104, 88, 76, 66, 56, 48, 40]) {
    if (gap > targetGap + 12) continue;
    for (let x = minX; x <= maxX; x += 12) {
      if (isClear(x, gap)) return Math.round(x);
    }
  }
  return Math.round(Math.max(minX, Math.min(maxX, desiredX ?? minX)));
}

export function clampCablePosition(
  project: Pick<PanelProject, 'settings' | 'rails' | 'components' | 'ducts' | 'busbars'>,
  x: number
): number {
  const bounds = getActivePanelBounds(project);
  const minX = bounds.x + 56;
  const maxX = Math.max(minX, bounds.right - 46);
  return Math.round(Math.max(minX, Math.min(maxX, x)));
}

export function findBestTargetForCable(
  project: Pick<PanelProject, 'rails' | 'components' | 'wires' | 'cables'>,
  direction: FieldCableDirection,
  cores: number,
  phaseAssignment?: 'L1' | 'L2' | 'L3' | '3P',
  excludeCableId?: string
): PanelComponent | undefined {
  const railOrder = new Map(project.rails.map((r, idx) => [r.id, idx]));
  const sortedComps = [...project.components]
    .filter((c) => c.type !== 'BLANKING_PLATE' && c.mountType !== 'panel_door')
    .sort((a, b) => {
      const ra = railOrder.get(a.railId) ?? 99;
      const rb = railOrder.get(b.railId) ?? 99;
      if (ra !== rb) return ra - rb;
      return a.positionMod - b.positionMod;
    });

  if (sortedComps.length === 0) return undefined;

  if (direction === 'in') {
    return (
      sortedComps.find(
        (c) =>
          c.type === 'ISOLATOR' ||
          c.type === 'ATS' ||
          ((c.type === 'MCB' || c.type === 'RCD') && (c.poles === '3P' || c.poles === '4P'))
      ) ||
      sortedComps.find((c) => c.type === 'MCB' || c.type === 'RCD') ||
      sortedComps[0]
    );
  }

  // Outgoing field cable: prefer dedicated unclaimed branch breakers over upstream incomers
  const fedSourceIds = new Set(
    sortedComps.map((c) => c.sourceId).filter((id): id is string => Boolean(id))
  );
  const needsThreePhase = cores >= 4 || phaseAssignment === '3P';
  const branchCandidates = sortedComps.filter(
    (c) => c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE' || c.type === 'CONTACTOR'
  );
  const matchingPool = branchCandidates.filter((c) =>
    needsThreePhase ? c.poles === '3P' || c.poles === '4P' : c.poles === '1P' || c.poles === '2P'
  );
  const basePool = matchingPool.length > 0 ? matchingPool : branchCandidates.length > 0 ? branchCandidates : sortedComps;
  const nonIncomerPool = basePool.filter((c) => !fedSourceIds.has(c.id));
  const pool = nonIncomerPool.length > 0 ? nonIncomerPool : basePool;

  const claimedCounts = new Map<string, number>();
  for (const cbl of project.cables || []) {
    if (cbl.id === excludeCableId || cbl.direction !== 'out' || !cbl.targetEntityId) continue;
    claimedCounts.set(cbl.targetEntityId, (claimedCounts.get(cbl.targetEntityId) || 0) + 1);
  }

  const outPortWireCount = (comp: PanelComponent): number => {
    const outSide = comp.supplyDirection === 'bottom' ? 'top' : 'bottom';
    const terms = getTerminalsForComponent(comp);
    const outTerm = terms.find(
      (t) => t.side === outSide && (t.role === 'L1' || t.role === 'L2' || t.role === 'L3')
    );
    if (!outTerm) return 0;
    return project.wires.filter(
      (w) =>
        (w.fromId === comp.id && w.fromTerminal === outTerm.id) ||
        (w.toId === comp.id && w.toTerminal === outTerm.id)
    ).length;
  };

  // Prefer strictly 1P over 2P for 1-phase outgoing cables, and pick first completely unclaimed breaker
  const scored = [...pool].sort((a, b) => {
    const cA = claimedCounts.get(a.id) || 0;
    const cB = claimedCounts.get(b.id) || 0;
    if (cA !== cB) return cA - cB;

    const wA = outPortWireCount(a);
    const wB = outPortWireCount(b);
    if (wA !== wB) return wA - wB;

    if (!needsThreePhase) {
      const pA = a.poles === '1P' ? 0 : 1;
      const pB = b.poles === '1P' ? 0 : 1;
      if (pA !== pB) return pA - pB;
    }

    const ra = railOrder.get(a.railId) ?? 99;
    const rb = railOrder.get(b.railId) ?? 99;
    if (ra !== rb) return ra - rb;
    return a.positionMod - b.positionMod;
  });

  return scored[0];
}

export function buildDefaultCable(
  project: PanelProject,
  params: {
    direction: FieldCableDirection;
    cableType?: FieldCableType;
    entrySide?: 'top' | 'bottom';
    cores?: number;
    crossSectionMm2?: number;
    lengthM?: number;
    label?: string;
    targetEntityId?: string;
    phaseAssignment?: 'L1' | 'L2' | 'L3' | '3P';
    destinationNote?: string;
    desiredX?: number;
  }
): PanelCable {
  const isThreePhase = project.settings.phases === 3;
  const cableType: FieldCableType =
    params.cableType ??
    (params.direction === 'in'
      ? isThreePhase
        ? 'NYFGBY'
        : 'NYM'
      : 'NYM');
  const spec = FIELD_CABLE_SPECS[cableType];
  const cores =
    params.cores ??
    (params.phaseAssignment === '3P'
      ? 5
      : params.phaseAssignment
      ? 3
      : isThreePhase && params.direction === 'in'
      ? 5
      : params.direction === 'in'
      ? 3
      : spec.defaultCoresOut);
  const explicitTarget = params.targetEntityId
    ? project.components.find((c) => c.id === params.targetEntityId)
    : undefined;
  const autoTarget =
    explicitTarget ||
    findBestTargetForCable(project, params.direction, cores, params.phaseAssignment);
  const resolvedTargetId = params.targetEntityId ?? autoTarget?.id;

  const recommendedInMm2 =
    params.direction === 'in'
      ? autoTarget
        ? getRecommendedFeederMm2(autoTarget)
        : isThreePhase || cableType === 'NYFGBY'
        ? 16
        : 10
      : cores >= 4
      ? Math.max(6, autoTarget?.cableCrossSectionMm2 || 6)
      : Math.max(2.5, autoTarget?.cableCrossSectionMm2 || 2.5);
  const crossSectionMm2 = params.crossSectionMm2 ?? recommendedInMm2;

  // Field practitioner convention: incoming mains enter from BOTTOM; outgoing exits opposite the breaker's feed side
  const inferredOutSide: 'top' | 'bottom' =
    autoTarget?.supplyDirection === 'bottom' ? 'top' : 'bottom';
  const entrySide =
    params.entrySide ?? (params.direction === 'in' ? 'bottom' : inferredOutSide);

  let inferredPhase = params.phaseAssignment;
  if (!inferredPhase && params.direction === 'out' && autoTarget && cores <= 3) {
    const inSide = autoTarget.supplyDirection === 'bottom' ? 'bottom' : 'top';
    const inTerms = new Set(
      getTerminalsForComponent(autoTarget)
        .filter((t) => t.side === inSide && (t.role === 'L1' || t.role === 'L2' || t.role === 'L3'))
        .map((t) => t.id)
    );
    const feedWire = project.wires.find(
      (w) =>
        (w.wireType === 'L1' || w.wireType === 'L2' || w.wireType === 'L3') &&
        ((w.toId === autoTarget.id && inTerms.has(w.toTerminal)) ||
          (w.fromId === autoTarget.id && inTerms.has(w.fromTerminal)))
    );
    if (feedWire) {
      inferredPhase = feedWire.wireType as 'L1' | 'L2' | 'L3';
    }
  }

  let autoDesiredX = params.desiredX;
  if (autoDesiredX === undefined && autoTarget) {
    const rail = project.rails.find((r) => r.id === autoTarget.railId);
    if (rail) {
      const railX = rail.x ?? 120;
      autoDesiredX = Math.round(railX + (autoTarget.positionMod + autoTarget.modules / 2) * 52);
    }
  }

  const existingCount = (project.cables || []).filter((c) => c.direction === params.direction).length;
  const defaultLabel =
    params.label ||
    (params.direction === 'in'
      ? `IN-${existingCount + 1}`
      : `OUT-${existingCount + 1}`);

  return {
    id: `cbl-${params.direction}-${Date.now().toString(36)}-${existingCount + 1}-${Math.random().toString(36).slice(2, 5)}`,
    direction: params.direction,
    cableType,
    label: defaultLabel,
    cores,
    crossSectionMm2,
    lengthM: params.lengthM ?? (params.direction === 'in' ? 12 : 15),
    installMethod: spec.defaultInstallMethod,
    glandSize: suggestGlandSize(cores, crossSectionMm2),
    entrySide,
    x: findFreeCableX(project, entrySide, autoDesiredX),
    targetEntityId: resolvedTargetId,
    phaseAssignment: inferredPhase ?? (cores >= 4 ? '3P' : 'L1'),
    destinationNote:
      params.destinationNote ??
      (params.direction === 'in'
        ? isThreePhase
          ? 'Main Grid / Trafo 3×400V'
          : 'Main Supply 230V'
        : 'Field Load Circuit'),
  };
}

export function autoWireCableToPanel(
  project: PanelProject,
  cable: PanelCable,
  options?: { idPrefix?: string }
): void {
  const prefix = options?.idPrefix || 'cblw';
  const nBus = project.busbars.find((b) => b.kind === 'N');
  const peBus = project.busbars.find((b) => b.kind === 'PE');

  const explicitComp = cable.targetEntityId
    ? project.components.find((c) => c.id === cable.targetEntityId && c.type !== 'BLANKING_PLATE' && c.mountType !== 'panel_door')
    : undefined;
  const targetComp =
    explicitComp ||
    findBestTargetForCable(project, cable.direction, cable.cores, cable.phaseAssignment, cable.id);

  if (targetComp && !cable.targetEntityId) {
    cable.targetEntityId = targetComp.id;
  }

  if (cable.direction === 'in') {
    if (
      targetComp &&
      cable.entrySide === 'bottom' &&
      (targetComp.poles === '3P' || targetComp.poles === '4P') &&
      (targetComp.type === 'MCB' ||
        targetComp.type === 'ISOLATOR' ||
        targetComp.type === 'ATS' ||
        targetComp.type === 'RCD')
    ) {
      const topTermIds = new Set(
        getTerminalsForComponent(targetComp)
          .filter((t) => t.side === 'top')
          .map((t) => t.id)
      );
      const hasConflictOnTop = project.wires.some(
        (w) =>
          (w.fromId === targetComp.id && topTermIds.has(w.fromTerminal)) ||
          (w.toId === targetComp.id && topTermIds.has(w.toTerminal))
      );
      if (!hasConflictOnTop) {
        targetComp.supplyDirection = 'bottom';
      }
    }
    const cores = getCableCoreTerminals(cable);
    const terms = targetComp ? getTerminalsForComponent(targetComp) : [];
    const inSide = targetComp?.supplyDirection === 'bottom' ? 'bottom' : 'top';

    for (const core of cores) {
      if (core.role === 'L1' || core.role === 'L2' || core.role === 'L3') {
        const compTerm = terms.find((t) => t.side === inSide && t.role === core.role);
        if (targetComp && compTerm) {
          connectWireRespectingBranchLimit(
            project,
            {
              fromId: cable.id,
              fromTerminal: core.id,
              toId: targetComp.id,
              toTerminal: compTerm.id,
              wireType: core.wireType,
              crossSectionMm2: cable.crossSectionMm2,
            },
            { idPrefix: prefix }
          );
        } else {
          const matchingBus = project.busbars.find(
            (b) => b.kind === core.role || (b.kind === 'L' && b.label === core.role)
          );
          if (matchingBus) {
            connectWireRespectingBranchLimit(
              project,
              {
                fromId: cable.id,
                fromTerminal: core.id,
                toId: matchingBus.id,
                toTerminal: 'pin-0',
                wireType: core.wireType,
                crossSectionMm2: cable.crossSectionMm2,
              },
              { idPrefix: prefix }
            );
          }
        }
      } else if (core.role === 'N') {
        const compN = terms.find((t) => t.side === inSide && t.role === 'N');
        if (targetComp && compN) {
          connectWireRespectingBranchLimit(
            project,
            {
              fromId: cable.id,
              fromTerminal: core.id,
              toId: targetComp.id,
              toTerminal: compN.id,
              wireType: 'N',
              crossSectionMm2: cable.crossSectionMm2,
            },
            { idPrefix: prefix }
          );
        } else if (nBus) {
          connectWireRespectingBranchLimit(
            project,
            {
              fromId: cable.id,
              fromTerminal: core.id,
              toId: nBus.id,
              toTerminal: 'pin-0',
              wireType: 'N',
              crossSectionMm2: cable.crossSectionMm2,
            },
            { idPrefix: prefix }
          );
        }
      } else if (core.role === 'PE' && peBus) {
        connectWireRespectingBranchLimit(
          project,
          {
            fromId: cable.id,
            fromTerminal: core.id,
            toId: peBus.id,
            toTerminal: 'pin-0',
            wireType: 'PE',
            crossSectionMm2: cable.crossSectionMm2,
          },
          { idPrefix: prefix }
        );
      }
    }
    return;
  }

  // Outgoing field cable: sync 1P phase assignment with the phase feeding targetComp so wire colors & core labels stay consistent
  const terms = targetComp ? getTerminalsForComponent(targetComp) : [];
  const outSide = targetComp?.supplyDirection === 'bottom' ? 'top' : 'bottom';
  const inSide = targetComp?.supplyDirection === 'bottom' ? 'bottom' : 'top';

  if (targetComp && (targetComp.poles === '1P' || targetComp.poles === '2P') && cable.cores <= 3) {
    const inPhaseTermIds = new Set(
      terms
        .filter((t) => t.side === inSide && (t.role === 'L1' || t.role === 'L2' || t.role === 'L3'))
        .map((t) => t.id)
    );
    const feedWire = project.wires.find(
      (w) =>
        (w.wireType === 'L1' || w.wireType === 'L2' || w.wireType === 'L3') &&
        ((w.toId === targetComp.id && inPhaseTermIds.has(w.toTerminal)) ||
          (w.fromId === targetComp.id && inPhaseTermIds.has(w.fromTerminal)))
    );
    if (feedWire) {
      cable.phaseAssignment = feedWire.wireType as 'L1' | 'L2' | 'L3';
    }
  }

  const cores = getCableCoreTerminals(cable);

  for (const core of cores) {
    if (core.role === 'L1' || core.role === 'L2' || core.role === 'L3') {
      const compTerm =
        terms.find((t) => t.side === outSide && t.role === core.role) ||
        terms.find((t) => t.side === outSide && (t.role === 'L1' || t.role === 'L2' || t.role === 'L3'));
      if (targetComp && compTerm) {
        connectWireRespectingBranchLimit(
          project,
          {
            fromId: targetComp.id,
            fromTerminal: compTerm.id,
            toId: cable.id,
            toTerminal: core.id,
            wireType: core.wireType,
            crossSectionMm2: cable.crossSectionMm2,
          },
          { idPrefix: prefix }
        );
      }
    } else if (core.role === 'N') {
      const compN = terms.find((t) => t.side === outSide && t.role === 'N');
      if (targetComp && compN) {
        connectWireRespectingBranchLimit(
          project,
          {
            fromId: targetComp.id,
            fromTerminal: compN.id,
            toId: cable.id,
            toTerminal: core.id,
            wireType: 'N',
            crossSectionMm2: cable.crossSectionMm2,
          },
          { idPrefix: prefix }
        );
      } else if (nBus) {
        connectWireRespectingBranchLimit(
          project,
          {
            fromId: nBus.id,
            fromTerminal: 'pin-0',
            toId: cable.id,
            toTerminal: core.id,
            wireType: 'N',
            crossSectionMm2: cable.crossSectionMm2,
          },
          { idPrefix: prefix }
        );
      }
    } else if (core.role === 'PE' && peBus) {
      connectWireRespectingBranchLimit(
        project,
        {
          fromId: peBus.id,
          fromTerminal: 'pin-0',
          toId: cable.id,
          toTerminal: core.id,
          wireType: 'PE',
          crossSectionMm2: cable.crossSectionMm2,
        },
        { idPrefix: prefix }
      );
    } else if (core.role === 'SIGNAL' && targetComp) {
      const sigTerm = terms.find((t) => t.role === 'SIGNAL' || t.role === 'DO' || t.role === 'DI');
      if (sigTerm) {
        connectWireRespectingBranchLimit(
          project,
          {
            fromId: targetComp.id,
            fromTerminal: sigTerm.id,
            toId: cable.id,
            toTerminal: core.id,
            wireType: 'SIGNAL',
            crossSectionMm2: cable.crossSectionMm2,
          },
          { idPrefix: prefix }
        );
      }
    }
  }
}
