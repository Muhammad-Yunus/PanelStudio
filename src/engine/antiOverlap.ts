import type {
  BusbarBlock,
  CableDuct,
  DinRail,
  PanelComponent,
  PanelProject,
  PanelSettings,
} from '../types/panel.ts';

export const LAYOUT_MOD_WIDTH = 52;
export const LAYOUT_DEVICE_HEIGHT = 152;
export const LAYOUT_RAIL_LEFT_X = 95;
export const LAYOUT_DUCT_WIDTH_PX = 42;
export const MIN_RAIL_STEP_Y = 250;

export const PANEL_PX_PER_MM = 2; // 1 mm = 2 px in panel canvas coordinates
export const ENCLOSURE_PAD_PX = 14; // Enclosure flange margin around active interior area
export const MIN_PANEL_WIDTH_MM = 360;
export const MIN_PANEL_HEIGHT_MM = 280;
export const MAX_PANEL_WIDTH_MM = 1600;
export const MAX_PANEL_HEIGHT_MM = 1400;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ActivePanelBounds {
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  x: number;
  y: number;
  w: number;
  h: number;
  right: number;
  bottom: number;
}

export type PartialProjectLayout = Pick<PanelProject, 'rails' | 'components' | 'ducts' | 'busbars'> & {
  settings?: Partial<Pick<PanelSettings, 'panelWidthMm' | 'panelHeightMm'>>;
};

export function rectsOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return (
    a.x < b.x + b.w + pad &&
    a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad &&
    a.y + a.h + pad > b.y
  );
}

export function getRailBoundsRect(rail: DinRail, padY = 6): Rect {
  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  return {
    x: railX - 15,
    y: rail.y - LAYOUT_DEVICE_HEIGHT / 2 - padY,
    w: rail.modulesCapacity * LAYOUT_MOD_WIDTH + 30,
    h: LAYOUT_DEVICE_HEIGHT + padY * 2,
  };
}

export function getComponentRect(comp: PanelComponent, rail: DinRail): Rect {
  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  return {
    x: railX + comp.positionMod * LAYOUT_MOD_WIDTH,
    y: rail.y - LAYOUT_DEVICE_HEIGHT / 2,
    w: comp.modules * LAYOUT_MOD_WIDTH,
    h: LAYOUT_DEVICE_HEIGHT,
  };
}

export function getDuctRect(
  duct: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>
): Rect {
  return duct.orientation === 'horizontal'
    ? { x: duct.x, y: duct.y, w: duct.lengthPx, h: LAYOUT_DUCT_WIDTH_PX }
    : { x: duct.x, y: duct.y, w: LAYOUT_DUCT_WIDTH_PX, h: duct.lengthPx };
}

export function getBusbarRect(
  bus: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'>
): Rect {
  const isVertical = bus.orientation ? bus.orientation === 'vertical' : bus.kind === 'PE';
  return isVertical
    ? {
        x: bus.x - 3,
        y: bus.y - 22,
        w: 28,
        h: bus.terminalsCount * 18 + 32,
      }
    : {
        x: bus.x - 3,
        y: bus.y - 3,
        w: bus.terminalsCount * 18 + 16,
        h: 44,
      };
}

export function computeMinRequiredPanelMm(
  project: Pick<PanelProject, 'rails' | 'components' | 'ducts' | 'busbars'>
): { widthMm: number; heightMm: number } {
  let maxRightPx = 0;
  let maxBottomPx = 0;

  for (const rail of project.rails) {
    const r = getRailBoundsRect(rail, 6);
    maxRightPx = Math.max(maxRightPx, r.x + r.w);
    maxBottomPx = Math.max(maxBottomPx, r.y + r.h);
  }

  for (const comp of project.components) {
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) continue;
    const r = getComponentRect(comp, rail);
    maxRightPx = Math.max(maxRightPx, r.x + r.w);
    maxBottomPx = Math.max(maxBottomPx, r.y + r.h);
  }

  for (const duct of project.ducts || []) {
    const r = getDuctRect(duct);
    maxRightPx = Math.max(maxRightPx, r.x + r.w);
    maxBottomPx = Math.max(maxBottomPx, r.y + r.h);
  }

  for (const bus of project.busbars) {
    const r = getBusbarRect(bus);
    maxRightPx = Math.max(maxRightPx, r.x + r.w);
    maxBottomPx = Math.max(maxBottomPx, r.y + r.h);
  }

  const widthMm = Math.max(
    MIN_PANEL_WIDTH_MM,
    Math.ceil((maxRightPx + ENCLOSURE_PAD_PX + 10) / PANEL_PX_PER_MM)
  );
  const heightMm = Math.max(
    MIN_PANEL_HEIGHT_MM,
    Math.ceil((maxBottomPx + ENCLOSURE_PAD_PX + 10) / PANEL_PX_PER_MM)
  );

  return { widthMm, heightMm };
}

export function getPanelDimensionsMm(project: PartialProjectLayout): {
  widthMm: number;
  heightMm: number;
} {
  const rawW = project.settings?.panelWidthMm;
  const rawH = project.settings?.panelHeightMm;
  if (
    typeof rawW === 'number' &&
    Number.isFinite(rawW) &&
    rawW >= MIN_PANEL_WIDTH_MM &&
    typeof rawH === 'number' &&
    Number.isFinite(rawH) &&
    rawH >= MIN_PANEL_HEIGHT_MM
  ) {
    return {
      widthMm: Math.min(MAX_PANEL_WIDTH_MM, Math.round(rawW)),
      heightMm: Math.min(MAX_PANEL_HEIGHT_MM, Math.round(rawH)),
    };
  }
  const fallback = computeMinRequiredPanelMm(project);
  return {
    widthMm: Math.max(480, Math.min(MAX_PANEL_WIDTH_MM, fallback.widthMm)),
    heightMm: Math.max(360, Math.min(MAX_PANEL_HEIGHT_MM, fallback.heightMm)),
  };
}

export function getActivePanelBounds(project: PartialProjectLayout): ActivePanelBounds {
  const { widthMm, heightMm } = getPanelDimensionsMm(project);
  const widthPx = widthMm * PANEL_PX_PER_MM;
  const heightPx = heightMm * PANEL_PX_PER_MM;
  return {
    widthMm,
    heightMm,
    widthPx,
    heightPx,
    x: ENCLOSURE_PAD_PX,
    y: ENCLOSURE_PAD_PX,
    w: widthPx - ENCLOSURE_PAD_PX * 2,
    h: heightPx - ENCLOSURE_PAD_PX * 2,
    right: widthPx - ENCLOSURE_PAD_PX,
    bottom: heightPx - ENCLOSURE_PAD_PX,
  };
}

export function isRectInsideBounds(
  rect: Rect,
  bounds: ActivePanelBounds,
  inset = 0
): boolean {
  return (
    rect.x >= bounds.x + inset &&
    rect.y >= bounds.y + inset &&
    rect.x + rect.w <= bounds.right - inset &&
    rect.y + rect.h <= bounds.bottom - inset
  );
}

export function isRailWithinBounds(rail: DinRail, bounds: ActivePanelBounds): boolean {
  return isRectInsideBounds(getRailBoundsRect(rail, 6), bounds);
}

export function clampDuctToBounds<
  T extends Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>
>(duct: T, bounds: ActivePanelBounds): T {
  const minX = bounds.x + 2;
  const minY = bounds.y + 2;
  const maxX = bounds.right - 2;
  const maxY = bounds.bottom - 2;

  if (duct.orientation === 'horizontal') {
    const maxLen = Math.max(80, maxX - minX);
    const lengthPx = Math.min(duct.lengthPx, maxLen);
    const x = Math.max(minX, Math.min(maxX - lengthPx, Math.round(duct.x)));
    const y = Math.max(minY, Math.min(maxY - LAYOUT_DUCT_WIDTH_PX, Math.round(duct.y)));
    return { ...duct, x, y, lengthPx };
  }

  const maxLen = Math.max(80, maxY - minY);
  const lengthPx = Math.min(duct.lengthPx, maxLen);
  const x = Math.max(minX, Math.min(maxX - LAYOUT_DUCT_WIDTH_PX, Math.round(duct.x)));
  const y = Math.max(minY, Math.min(maxY - lengthPx, Math.round(duct.y)));
  return { ...duct, x, y, lengthPx };
}

export function maxFittingModulesOnRail(rail: DinRail, bounds: ActivePanelBounds): number {
  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  const usableWidth = bounds.right - 15 - railX;
  return Math.max(0, Math.floor((usableWidth / LAYOUT_MOD_WIDTH) * 2) / 2);
}

export interface BoundaryOverflowItem {
  entityKind: 'rail' | 'component' | 'duct' | 'busbar';
  id: string;
  label: string;
  reason: string;
}

export function checkPanelBoundaryOverflows(project: PartialProjectLayout): BoundaryOverflowItem[] {
  const bounds = getActivePanelBounds(project);
  const items: BoundaryOverflowItem[] = [];

  for (const rail of project.rails) {
    if (!isRailWithinBounds(rail, bounds)) {
      items.push({
        entityKind: 'rail',
        id: rail.id,
        label: rail.name,
        reason: `DIN rail extends beyond active panel area (${bounds.widthMm}×${bounds.heightMm}mm).`,
      });
    }
  }

  for (const comp of project.components) {
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) continue;
    const rect = getComponentRect(comp, rail);
    if (!isRectInsideBounds(rect, bounds) || comp.positionMod + comp.modules > rail.modulesCapacity + 0.01) {
      items.push({
        entityKind: 'component',
        id: comp.id,
        label: comp.name,
        reason: `Component «${comp.name}» overflows active panel enclosure bounds (${bounds.widthMm}×${bounds.heightMm}mm).`,
      });
    }
  }

  for (const duct of project.ducts || []) {
    if (!isRectInsideBounds(getDuctRect(duct), bounds)) {
      items.push({
        entityKind: 'duct',
        id: duct.id,
        label: duct.label,
        reason: `3.5cm duct «${duct.label}» overflows active panel enclosure bounds (${bounds.widthMm}×${bounds.heightMm}mm).`,
      });
    }
  }

  for (const bus of project.busbars) {
    if (!isRectInsideBounds(getBusbarRect(bus), bounds)) {
      items.push({
        entityKind: 'busbar',
        id: bus.id,
        label: bus.label,
        reason: `Busbar «${bus.label}» overflows active panel enclosure bounds (${bounds.widthMm}×${bounds.heightMm}mm).`,
      });
    }
  }

  return items;
}

export function isSlotFreeOnRail(
  project: PartialProjectLayout,
  railId: string,
  posMod: number,
  modules: number,
  excludeComponentId?: string
): boolean {
  const rail = project.rails.find((r) => r.id === railId);
  if (!rail) return false;
  if (posMod < -0.001 || posMod + modules > rail.modulesCapacity + 0.01) return false;

  const sameRail = project.components.filter(
    (c) => c.railId === railId && c.id !== excludeComponentId
  );
  for (const other of sameRail) {
    if (
      posMod < other.positionMod + other.modules - 0.02 &&
      posMod + modules > other.positionMod + 0.02
    ) {
      return false;
    }
  }

  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  const candidateRect: Rect = {
    x: railX + posMod * LAYOUT_MOD_WIDTH,
    y: rail.y - LAYOUT_DEVICE_HEIGHT / 2,
    w: modules * LAYOUT_MOD_WIDTH,
    h: LAYOUT_DEVICE_HEIGHT,
  };

  if (project.settings?.panelWidthMm && project.settings?.panelHeightMm) {
    const bounds = getActivePanelBounds(project);
    if (!isRectInsideBounds(candidateRect, bounds)) {
      return false;
    }
  }

  for (const duct of project.ducts || []) {
    if (rectsOverlap(candidateRect, getDuctRect(duct), -3)) {
      return false;
    }
  }

  for (const bus of project.busbars) {
    if (rectsOverlap(candidateRect, getBusbarRect(bus), 2)) {
      return false;
    }
  }

  return true;
}

export function findNearestFreeSlotOnRail(
  project: PartialProjectLayout,
  railId: string,
  modules: number,
  preferredPos = 0,
  excludeComponentId?: string
): number | null {
  const rail = project.rails.find((r) => r.id === railId);
  if (!rail) return null;

  const maxStart = Math.max(0, rail.modulesCapacity - modules);
  const clampedPref = Math.max(0, Math.min(maxStart, Math.round(preferredPos * 2) / 2));

  const candidates: number[] = [];
  for (let p = 0; p <= maxStart + 0.01; p += 0.5) {
    candidates.push(Number(p.toFixed(2)));
  }

  candidates.sort((a, b) => {
    const da = Math.abs(a - clampedPref);
    const db = Math.abs(b - clampedPref);
    if (Math.abs(da - db) > 0.001) return da - db;
    return a - b;
  });

  for (const cand of candidates) {
    if (isSlotFreeOnRail(project, railId, cand, modules, excludeComponentId)) {
      return cand;
    }
  }
  return null;
}

export function findFreeSlotAcrossRails(
  project: PartialProjectLayout,
  preferredRailId: string,
  modules: number,
  preferredPos = 0,
  excludeComponentId?: string
): { railId: string; posMod: number } | null {
  const firstTry = findNearestFreeSlotOnRail(
    project,
    preferredRailId,
    modules,
    preferredPos,
    excludeComponentId
  );
  if (firstTry !== null) {
    return { railId: preferredRailId, posMod: firstTry };
  }

  for (const rail of project.rails) {
    if (rail.id === preferredRailId) continue;
    const slot = findNearestFreeSlotOnRail(project, rail.id, modules, 0, excludeComponentId);
    if (slot !== null) {
      return { railId: rail.id, posMod: slot };
    }
  }
  return null;
}

export function isDuctPositionValid(
  project: PartialProjectLayout,
  candidate: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>,
  excludeDuctId?: string
): boolean {
  const rect = getDuctRect(candidate);

  if (project.settings?.panelWidthMm && project.settings?.panelHeightMm) {
    const bounds = getActivePanelBounds(project);
    if (!isRectInsideBounds(rect, bounds)) return false;
  } else if (candidate.x < ENCLOSURE_PAD_PX || candidate.y < ENCLOSURE_PAD_PX) {
    return false;
  }

  // Never overlap DIN rail component rows or placed components
  for (const rail of project.rails) {
    const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
    const railCore: Rect = {
      x: railX,
      y: rail.y - LAYOUT_DEVICE_HEIGHT / 2,
      w: rail.modulesCapacity * LAYOUT_MOD_WIDTH,
      h: LAYOUT_DEVICE_HEIGHT,
    };
    const pad = candidate.orientation === 'horizontal' ? 2 : -4;
    if (rectsOverlap(rect, railCore, pad)) {
      return false;
    }
  }

  for (const comp of project.components) {
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) continue;
    if (rectsOverlap(rect, getComponentRect(comp, rail), 3)) {
      return false;
    }
  }

  // Never overlap busbars
  for (const bus of project.busbars) {
    if (rectsOverlap(rect, getBusbarRect(bus), 4)) {
      return false;
    }
  }

  // Never overlap same-orientation ducts (perpendicular T/L trunking junctions are valid)
  for (const other of project.ducts || []) {
    if (other.id === excludeDuctId) continue;
    if (other.orientation === candidate.orientation && rectsOverlap(rect, getDuctRect(other), 4)) {
      return false;
    }
  }

  return true;
}

export function resolveDuctPosition(
  project: PartialProjectLayout,
  candidate: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>,
  excludeDuctId?: string,
  fallback?: { x: number; y: number }
): { x: number; y: number } {
  const bounds = getActivePanelBounds(project);
  const clamped = clampDuctToBounds(candidate, bounds);
  const baseX = clamped.x;
  const baseY = clamped.y;

  if (isDuctPositionValid(project, clamped, excludeDuctId)) {
    return { x: baseX, y: baseY };
  }

  // Try nudging along perpendicular axis first, then spiral offsets inside bounds
  const maxStep = 260;
  for (let dist = 12; dist <= maxStep; dist += 12) {
    const probes =
      candidate.orientation === 'horizontal'
        ? [
            { x: baseX, y: baseY - dist },
            { x: baseX, y: baseY + dist },
            { x: baseX - dist, y: baseY },
            { x: baseX + dist, y: baseY },
          ]
        : [
            { x: baseX - dist, y: baseY },
            { x: baseX + dist, y: baseY },
            { x: baseX, y: baseY - dist },
            { x: baseX, y: baseY + dist },
          ];
    for (const p of probes) {
      if (isDuctPositionValid(project, { ...clamped, x: p.x, y: p.y }, excludeDuctId)) {
        return p;
      }
    }
  }

  if (fallback) return fallback;
  return { x: baseX, y: baseY };
}

export function isBusbarPositionValid(
  project: PartialProjectLayout,
  candidate: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'>,
  excludeBusbarId?: string
): boolean {
  const rect = getBusbarRect(candidate);

  if (project.settings?.panelWidthMm && project.settings?.panelHeightMm) {
    const bounds = getActivePanelBounds(project);
    if (!isRectInsideBounds(rect, bounds)) return false;
  } else {
    const isVertical = candidate.orientation ? candidate.orientation === 'vertical' : candidate.kind === 'PE';
    if (candidate.x < 14 || candidate.y < (isVertical ? 36 : 14)) return false;
  }

  // Never overlap DIN rail zones or components
  for (const rail of project.rails) {
    if (rectsOverlap(rect, getRailBoundsRect(rail, 6), 4)) {
      return false;
    }
  }

  for (const comp of project.components) {
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) continue;
    if (rectsOverlap(rect, getComponentRect(comp, rail), 4)) {
      return false;
    }
  }

  // Never cross or overlap ANY duct (horizontal or vertical)
  for (const duct of project.ducts || []) {
    if (rectsOverlap(rect, getDuctRect(duct), 4)) {
      return false;
    }
  }

  // Never overlap another busbar
  for (const other of project.busbars) {
    if (other.id === excludeBusbarId) continue;
    if (rectsOverlap(rect, getBusbarRect(other), 1)) {
      return false;
    }
  }

  return true;
}

export function resolveBusbarPosition(
  project: PartialProjectLayout,
  candidate: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'>,
  excludeBusbarId?: string,
  fallback?: { x: number; y: number }
): { x: number; y: number } {
  const bounds = getActivePanelBounds(project);
  const rawRect = getBusbarRect(candidate);
  const isVertical = candidate.orientation ? candidate.orientation === 'vertical' : candidate.kind === 'PE';
  const minX = bounds.x + 3;
  const maxX = Math.max(minX, bounds.right - rawRect.w + 3);
  const minY = isVertical ? bounds.y + 22 : bounds.y + 3;
  const maxY = Math.max(minY, bounds.bottom - rawRect.h + (isVertical ? 22 : 3));

  const baseX = Math.max(minX, Math.min(maxX, Math.round(candidate.x)));
  const baseY = Math.max(minY, Math.min(maxY, Math.round(candidate.y)));

  if (isBusbarPositionValid(project, { ...candidate, x: baseX, y: baseY }, excludeBusbarId)) {
    return { x: baseX, y: baseY };
  }

  // During drag or repair, probe nearby offsets inside active bounds before falling back
  const maxStep = fallback ? 72 : 600;
  for (let dist = 16; dist <= maxStep; dist += 16) {
    const probes = [
      { x: baseX + dist, y: baseY },
      { x: baseX - dist, y: baseY },
      { x: baseX, y: baseY + dist },
      { x: baseX, y: baseY - dist },
      { x: baseX + dist, y: baseY + dist },
      { x: baseX - dist, y: baseY + dist },
    ];
    for (const p of probes) {
      if (isBusbarPositionValid(project, { ...candidate, x: p.x, y: p.y }, excludeBusbarId)) {
        return p;
      }
    }
  }

  if (fallback) return fallback;

  // Deterministic scan inside bottom/available area of active panel bounds
  const maxRailBottom = project.rails.reduce(
    (max, r) => Math.max(max, r.y + LAYOUT_DEVICE_HEIGHT / 2 + 20),
    bounds.y + 20
  );
  const preferredStartY = Math.min(maxY, maxRailBottom + 24);
  for (let tryY = preferredStartY; tryY <= maxY; tryY += 24) {
    for (let tryX = minX + 12; tryX <= maxX; tryX += 24) {
      if (isBusbarPositionValid(project, { ...candidate, x: tryX, y: tryY }, excludeBusbarId)) {
        return { x: tryX, y: tryY };
      }
    }
  }
  for (let tryY = minY; tryY <= maxY; tryY += 28) {
    for (let tryX = minX; tryX <= maxX; tryX += 24) {
      if (isBusbarPositionValid(project, { ...candidate, x: tryX, y: tryY }, excludeBusbarId)) {
        return { x: tryX, y: tryY };
      }
    }
  }

  return { x: baseX, y: baseY };
}

export function resolveAllOverlaps(project: PanelProject): PanelProject {
  const dims = getPanelDimensionsMm(project);
  const next: PanelProject = {
    ...project,
    settings: {
      ...project.settings,
      panelWidthMm: dims.widthMm,
      panelHeightMm: dims.heightMm,
    },
    rails: project.rails.map((r) => ({ ...r })),
    ducts: (project.ducts || []).map((d) => ({ ...d })),
    components: project.components.map((c) => ({ ...c })),
    busbars: project.busbars.map((b) => ({ ...b })),
  };

  const bounds = getActivePanelBounds(next);

  // 1. Keep rails spaced cleanly and clamped within active panel area
  const sortedRails = [...next.rails].sort((a, b) => a.y - b.y);
  const minCenterY = bounds.y + LAYOUT_DEVICE_HEIGHT / 2 + 8;
  const maxCenterY = Math.max(minCenterY, bounds.bottom - LAYOUT_DEVICE_HEIGHT / 2 - 8);
  for (let i = 0; i < sortedRails.length; i++) {
    const rail = sortedRails[i];
    if (rail.y < minCenterY) rail.y = minCenterY;
    if (i > 0 && rail.y - sortedRails[i - 1].y < MIN_RAIL_STEP_Y) {
      rail.y = Math.min(maxCenterY, sortedRails[i - 1].y + MIN_RAIL_STEP_Y);
    }
    if (rail.y > maxCenterY) rail.y = maxCenterY;

    const maxFitMods = maxFittingModulesOnRail(rail, bounds);
    if (maxFitMods >= 1 && rail.modulesCapacity > maxFitMods) {
      rail.modulesCapacity = maxFitMods;
    }
  }
  next.rails = sortedRails;

  // 2. Resolve component overlaps per rail within active bounds
  const placedIds = new Set<string>();
  const resolvedComponents: PanelComponent[] = [];
  for (const comp of next.components) {
    const partialProject: PartialProjectLayout = {
      settings: next.settings,
      rails: next.rails,
      components: resolvedComponents,
      ducts: [],
      busbars: [],
    };
    let targetRail = next.rails.find((r) => r.id === comp.railId) || next.rails[0];
    if (!targetRail) continue;

    let slot = findNearestFreeSlotOnRail(partialProject, targetRail.id, comp.modules, comp.positionMod);
    if (slot === null) {
      for (const candidateRail of next.rails) {
        const s = findNearestFreeSlotOnRail(partialProject, candidateRail.id, comp.modules, 0);
        if (s !== null) {
          targetRail = candidateRail;
          slot = s;
          break;
        }
      }
    }
    if (slot === null) {
      // Keep within existing rail capacity if full rather than overflowing outside active enclosure
      continue;
    }

    if (!placedIds.has(comp.id)) {
      placedIds.add(comp.id);
      resolvedComponents.push({
        ...comp,
        railId: targetRail.id,
        positionMod: slot,
      });
    }
  }
  next.components = resolvedComponents;

  // 3. Resolve overlapping ducts strictly inside active bounds
  const resolvedDucts: CableDuct[] = [];
  for (const duct of next.ducts || []) {
    const clamped = clampDuctToBounds(duct, bounds);
    const pos = resolveDuctPosition(
      {
        settings: next.settings,
        rails: next.rails,
        components: next.components,
        ducts: resolvedDucts,
        busbars: [],
      },
      clamped
    );
    resolvedDucts.push({ ...clamped, x: pos.x, y: pos.y });
  }
  next.ducts = resolvedDucts;

  // 4. Resolve overlapping busbars strictly inside active bounds
  const resolvedBusbars: BusbarBlock[] = [];
  for (const bus of next.busbars) {
    const pos = resolveBusbarPosition(
      {
        settings: next.settings,
        rails: next.rails,
        components: next.components,
        ducts: next.ducts || [],
        busbars: resolvedBusbars,
      },
      bus
    );
    resolvedBusbars.push({ ...bus, x: pos.x, y: pos.y });
  }
  next.busbars = resolvedBusbars;

  return next;
}

