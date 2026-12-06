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
export const MCCB_NSX250_HEIGHT_PX = 322; // 161mm real height at 2px/mm panel scale
export const LAYOUT_RAIL_LEFT_X = 95;
export const LAYOUT_DUCT_WIDTH_PX = 42;
export const MIN_RAIL_STEP_Y = 250;

export const PANEL_PX_PER_MM = 2; // 1 mm = 2 px in panel canvas coordinates
export const ENCLOSURE_PAD_PX = 14; // Enclosure flange margin around active interior area
export const MIN_PANEL_WIDTH_MM = 260;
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

export function getCatalogItemHeightPx(item: {
  id?: string;
  series?: string;
  defaultHeightPx?: number;
}): number {
  if (
    typeof item.defaultHeightPx === 'number' &&
    Number.isFinite(item.defaultHeightPx) &&
    item.defaultHeightPx >= LAYOUT_DEVICE_HEIGHT
  ) {
    return item.defaultHeightPx;
  }
  if (item.id === 'cat-mcb-schneider-nsx250n' || item.series?.includes('NSX250')) {
    return MCCB_NSX250_HEIGHT_PX;
  }
  return LAYOUT_DEVICE_HEIGHT;
}

export const DOOR_PILOT_SIZE_PX = 54;
export const DOOR_PANEL_GAP_PX = 18;
export const DOOR_PANEL_WIDTH_PX = 90;

export function isPanelDoorMounted(
  comp: Partial<Pick<PanelComponent, 'mountType' | 'type'>>
): boolean {
  return comp.mountType === 'panel_door' || comp.type === 'INDICATOR';
}

export function getDoorPanelDefaultPosition(
  bounds: ActivePanelBounds,
  fallbackIndex = 0
): { x: number; y: number } {
  const rowsPerCol = Math.max(1, Math.floor((bounds.h - 24) / 84));
  const col = Math.floor(fallbackIndex / rowsPerCol);
  const row = fallbackIndex % rowsPerCol;
  const x = Math.round(bounds.widthPx + DOOR_PANEL_GAP_PX + 18 + col * 76);
  const y = Math.round(bounds.y + 18 + row * 84);
  return { x, y };
}

export function clampDoorMountedPosition(
  rawX: number,
  rawY: number,
  bounds: ActivePanelBounds
): { x: number; y: number } {
  const extMinX = -220;
  const extMaxX = bounds.widthPx + 340;
  const extMinY = -160;
  const extMaxY = bounds.heightPx + 160;
  let x = Math.round(Math.max(extMinX, Math.min(extMaxX, rawX)));
  let y = Math.round(Math.max(extMinY, Math.min(extMaxY, rawY)));

  // Keep door-mounted pilot lamps strictly OUTSIDE the enclosure box
  const enclosureBox: Rect = {
    x: -4,
    y: -4,
    w: bounds.widthPx + 8,
    h: bounds.heightPx + 8,
  };
  const lampRect: Rect = {
    x,
    y,
    w: DOOR_PILOT_SIZE_PX,
    h: DOOR_PILOT_SIZE_PX,
  };
  if (rectsOverlap(lampRect, enclosureBox)) {
    const leftX = -18 - DOOR_PILOT_SIZE_PX;
    const rightX = bounds.widthPx + DOOR_PANEL_GAP_PX + 18;
    const topY = -18 - DOOR_PILOT_SIZE_PX;
    const bottomY = bounds.heightPx + 18;
    const candidates = [
      { dist: Math.abs(x - rightX), nx: rightX, ny: y },
      { dist: Math.abs(x - leftX), nx: leftX, ny: y },
      { dist: Math.abs(y - topY), nx: x, ny: topY },
      { dist: Math.abs(y - bottomY), nx: x, ny: bottomY },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    x = Math.round(candidates[0].nx);
    y = Math.round(candidates[0].ny);
  }
  return { x, y };
}

export function getDoorMountedComponentPosition(
  comp: Pick<PanelComponent, 'mountX' | 'mountY' | 'positionMod'>,
  bounds: ActivePanelBounds,
  fallbackIndex = 0
): { x: number; y: number } {
  if (
    typeof comp.mountX === 'number' &&
    Number.isFinite(comp.mountX) &&
    typeof comp.mountY === 'number' &&
    Number.isFinite(comp.mountY)
  ) {
    const enclosureBox: Rect = {
      x: -4,
      y: -4,
      w: bounds.widthPx + 8,
      h: bounds.heightPx + 8,
    };
    const candidate: Rect = {
      x: comp.mountX,
      y: comp.mountY,
      w: DOOR_PILOT_SIZE_PX,
      h: DOOR_PILOT_SIZE_PX,
    };
    if (!rectsOverlap(candidate, enclosureBox)) {
      return clampDoorMountedPosition(comp.mountX, comp.mountY, bounds);
    }
  }
  return getDoorPanelDefaultPosition(bounds, fallbackIndex);
}

export function getDoorMountedRect(
  comp: Pick<PanelComponent, 'mountX' | 'mountY' | 'positionMod'>,
  bounds: ActivePanelBounds,
  fallbackIndex = 0
): Rect {
  const pos = getDoorMountedComponentPosition(comp, bounds, fallbackIndex);
  return {
    x: pos.x,
    y: pos.y,
    w: DOOR_PILOT_SIZE_PX,
    h: DOOR_PILOT_SIZE_PX,
  };
}

export function getComponentHeightPx(
  comp: Pick<PanelComponent, 'catalogId' | 'series' | 'heightPx'> &
    Partial<Pick<PanelComponent, 'type' | 'mountType'>>
): number {
  if (isPanelDoorMounted(comp)) {
    return DOOR_PILOT_SIZE_PX;
  }
  if (
    typeof comp.heightPx === 'number' &&
    Number.isFinite(comp.heightPx) &&
    comp.heightPx >= LAYOUT_DEVICE_HEIGHT
  ) {
    return comp.heightPx;
  }
  if (comp.catalogId === 'cat-mcb-schneider-nsx250n' || comp.series?.includes('NSX250')) {
    return MCCB_NSX250_HEIGHT_PX;
  }
  return LAYOUT_DEVICE_HEIGHT;
}

export function getRailHeightForComponents(
  railId: string,
  components?: Array<
    Pick<PanelComponent, 'railId' | 'catalogId' | 'series' | 'heightPx'> &
      Partial<Pick<PanelComponent, 'type' | 'mountType'>>
  >
): number {
  let maxH = LAYOUT_DEVICE_HEIGHT;
  if (!components) return maxH;
  for (const c of components) {
    if (isPanelDoorMounted(c)) continue;
    if (c.railId === railId) {
      maxH = Math.max(maxH, getComponentHeightPx(c));
    }
  }
  return maxH;
}

export function getRailBoundsRect(
  rail: DinRail,
  padY = 6,
  components?: Array<
    Pick<PanelComponent, 'railId' | 'catalogId' | 'series' | 'heightPx'> &
      Partial<Pick<PanelComponent, 'type' | 'mountType'>>
  >
): Rect {
  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  const h = getRailHeightForComponents(rail.id, components);
  return {
    x: railX - 15,
    y: rail.y - h / 2 - padY,
    w: rail.modulesCapacity * LAYOUT_MOD_WIDTH + 30,
    h: h + padY * 2,
  };
}

export function getComponentRect(comp: PanelComponent, rail: DinRail): Rect {
  const railX = rail.x ?? LAYOUT_RAIL_LEFT_X;
  const h = getComponentHeightPx(comp);
  return {
    x: railX + comp.positionMod * LAYOUT_MOD_WIDTH,
    y: rail.y - h / 2,
    w: comp.modules * LAYOUT_MOD_WIDTH,
    h,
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
    const r = getRailBoundsRect(rail, 6, project.components);
    maxRightPx = Math.max(maxRightPx, r.x + r.w);
    maxBottomPx = Math.max(maxBottomPx, r.y + r.h);
  }

  for (const comp of project.components) {
    if (isPanelDoorMounted(comp)) {
      // Door-mounted devices sit outside the enclosure on the panel door; never inflate internal backplate size
      continue;
    }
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
    widthMm: Math.max(300, Math.min(MAX_PANEL_WIDTH_MM, fallback.widthMm)),
    heightMm: Math.max(400, Math.min(MAX_PANEL_HEIGHT_MM, fallback.heightMm)),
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

export function isRailWithinBounds(
  rail: DinRail,
  bounds: ActivePanelBounds,
  components?: Array<Pick<PanelComponent, 'railId' | 'catalogId' | 'series' | 'heightPx'>>
): boolean {
  return isRectInsideBounds(getRailBoundsRect(rail, 6, components), bounds);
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

export function isRailPositionValid(
  project: PartialProjectLayout,
  candidate: DinRail,
  excludeRailId?: string
): boolean {
  const bounds = getActivePanelBounds(project);
  if (candidate.modulesCapacity < 2) return false;
  if (!isRailWithinBounds(candidate, bounds, project.components)) return false;

  const railX = candidate.x ?? LAYOUT_RAIL_LEFT_X;
  const railH = getRailHeightForComponents(candidate.id, project.components);
  const candBoundsRect = getRailBoundsRect(candidate, 6, project.components);
  const candCoreRect: Rect = {
    x: railX,
    y: candidate.y - railH / 2,
    w: candidate.modulesCapacity * LAYOUT_MOD_WIDTH,
    h: railH,
  };

  // Mounted components on this rail must fit inside new capacity and not overlap ducts/busbars
  const mounted = project.components.filter(
    (c) => !isPanelDoorMounted(c) && c.railId === candidate.id
  );
  for (const comp of mounted) {
    if (comp.positionMod + comp.modules > candidate.modulesCapacity + 0.01) {
      return false;
    }
    const compRect = getComponentRect(comp, candidate);
    if (!isRectInsideBounds(compRect, bounds)) return false;
    for (const duct of project.ducts || []) {
      if (rectsOverlap(compRect, getDuctRect(duct), -3)) return false;
    }
    for (const bus of project.busbars) {
      if (rectsOverlap(compRect, getBusbarRect(bus), 2)) return false;
    }
  }

  // Must not overlap any other DIN rail (vertical or horizontal)
  for (const other of project.rails) {
    if (other.id === (excludeRailId ?? candidate.id)) continue;
    if (rectsOverlap(candBoundsRect, getRailBoundsRect(other, 6, project.components), 4)) {
      return false;
    }
  }

  // Must not overlap any 3.5cm wiring duct
  for (const duct of project.ducts || []) {
    const pad = duct.orientation === 'horizontal' ? 1 : -4;
    if (rectsOverlap(candCoreRect, getDuctRect(duct), pad)) {
      return false;
    }
  }

  // Must not overlap any busbar block
  for (const bus of project.busbars) {
    if (rectsOverlap(candBoundsRect, getBusbarRect(bus), 4)) {
      return false;
    }
  }

  return true;
}

export function resolveRailPosition(
  project: PartialProjectLayout,
  candidate: DinRail,
  excludeRailId?: string,
  fallback?: { x: number; y: number }
): { x: number; y: number } {
  const bounds = getActivePanelBounds(project);
  const railW = candidate.modulesCapacity * LAYOUT_MOD_WIDTH;
  const railH = getRailHeightForComponents(candidate.id, project.components);
  const minX = bounds.x + 15;
  const maxX = Math.max(minX, bounds.right - 15 - railW);
  const minY = bounds.y + railH / 2 + 6;
  const maxY = Math.max(minY, bounds.bottom - railH / 2 - 6);

  const clampedX = Math.max(minX, Math.min(maxX, Math.round(candidate.x ?? LAYOUT_RAIL_LEFT_X)));
  const clampedY = Math.max(minY, Math.min(maxY, Math.round(candidate.y)));

  if (isRailPositionValid(project, { ...candidate, x: clampedX, y: clampedY }, excludeRailId)) {
    return { x: clampedX, y: clampedY };
  }

  // Allow smooth axis sliding along horizontal/vertical obstacles during pointer drag
  if (fallback) {
    const slideX = { ...candidate, x: clampedX, y: fallback.y };
    if (isRailPositionValid(project, slideX, excludeRailId)) {
      return { x: clampedX, y: fallback.y };
    }
    const slideY = { ...candidate, x: fallback.x, y: clampedY };
    if (isRailPositionValid(project, slideY, excludeRailId)) {
      return { x: fallback.x, y: clampedY };
    }
  }

  const maxStep = fallback ? 56 : 240;
  for (let dist = 8; dist <= maxStep; dist += 8) {
    const probes = [
      { x: clampedX, y: clampedY - dist },
      { x: clampedX, y: clampedY + dist },
      { x: clampedX - dist, y: clampedY },
      { x: clampedX + dist, y: clampedY },
    ];
    for (const p of probes) {
      if (isRailPositionValid(project, { ...candidate, x: p.x, y: p.y }, excludeRailId)) {
        return p;
      }
    }
  }

  if (fallback) return fallback;
  return { x: clampedX, y: clampedY };
}

export function getRailWidthLimits(
  project: PartialProjectLayout,
  rail: DinRail
): { minModules: number; maxModules: number } {
  const bounds = getActivePanelBounds(project);
  const usedRight = project.components
    .filter((c) => c.railId === rail.id)
    .reduce((max, c) => Math.max(max, c.positionMod + c.modules), 0);
  const minModules = Math.max(2, Math.ceil(usedRight));
  const rawMaxBound = Math.max(minModules, Math.floor(maxFittingModulesOnRail(rail, bounds)));

  let maxModules = minModules;
  for (let m = rawMaxBound; m >= minModules; m--) {
    if (isRailPositionValid(project, { ...rail, modulesCapacity: m }, rail.id)) {
      maxModules = m;
      break;
    }
  }
  return {
    minModules,
    maxModules: Math.max(minModules, maxModules),
  };
}

export function findOptimalNewRailPlacement(
  project: PartialProjectLayout
): { x: number; y: number; modulesCapacity: number } | null {
  const bounds = getActivePanelBounds(project);
  const minX = bounds.x + 15;
  const maxXLimit = bounds.right - 15 - LAYOUT_MOD_WIDTH * 2;
  const minY = Math.ceil(bounds.y + LAYOUT_DEVICE_HEIGHT / 2 + 6);
  const maxY = Math.floor(bounds.bottom - LAYOUT_DEVICE_HEIGHT / 2 - 6);
  if (maxXLimit < minX || maxY < minY) return null;

  const lastRail = project.rails[project.rails.length - 1];
  const preferredX = lastRail?.x ?? LAYOUT_RAIL_LEFT_X;
  const maxExistingRailY = project.rails.reduce((m, r) => Math.max(m, r.y), minY - 170);

  const xSet = new Set<number>();
  const addX = (val: number) => {
    const c = Math.round(val);
    if (c >= minX && c <= maxXLimit) xSet.add(c);
  };
  addX(preferredX);
  addX(minX);
  addX(LAYOUT_RAIL_LEFT_X);
  for (const r of project.rails) {
    const rx = r.x ?? LAYOUT_RAIL_LEFT_X;
    addX(rx);
    addX(rx + r.modulesCapacity * LAYOUT_MOD_WIDTH + 38);
  }
  for (const d of project.ducts || []) {
    if (d.orientation === 'vertical') {
      addX(d.x + LAYOUT_DUCT_WIDTH_PX + 20);
    }
  }
  for (const b of project.busbars) {
    const br = getBusbarRect(b);
    addX(br.x + br.w + 20);
  }
  for (let gx = minX; gx <= maxXLimit; gx += 32) {
    addX(gx);
  }

  const ySet = new Set<number>();
  const addY = (val: number) => {
    const c = Math.round(val);
    if (c >= minY && c <= maxY) ySet.add(c);
  };
  addY(minY);
  addY(maxY);
  for (const r of project.rails) {
    addY(r.y);
    addY(r.y + 168);
    addY(r.y + 250);
    addY(r.y + 270);
    addY(r.y - 168);
    addY(r.y - 250);
  }
  for (const d of project.ducts || []) {
    if (d.orientation === 'horizontal') {
      addY(d.y - LAYOUT_DEVICE_HEIGHT / 2 - 8);
      addY(d.y + LAYOUT_DUCT_WIDTH_PX + LAYOUT_DEVICE_HEIGHT / 2 + 8);
    }
  }
  for (let gy = minY; gy <= maxY; gy += 12) {
    addY(gy);
  }

  const xCandidates = Array.from(xSet).sort((a, b) => a - b);
  const yCandidates = Array.from(ySet).sort((a, b) => a - b);

  let best: { x: number; y: number; modulesCapacity: number; score: number } | null = null;
  const tempId = '__optimal_new_rail__';

  for (const cy of yCandidates) {
    for (const cx of xCandidates) {
      const probeMin: DinRail = {
        id: tempId,
        name: 'Probe',
        modulesCapacity: 2,
        x: cx,
        y: cy,
      };
      if (!isRailPositionValid(project, probeMin, tempId)) continue;

      const rawMax = Math.floor(maxFittingModulesOnRail(probeMin, bounds));
      let bestCap = 0;
      for (let cap = rawMax; cap >= 2; cap--) {
        if (
          isRailPositionValid(
            project,
            { id: tempId, name: 'Probe', modulesCapacity: cap, x: cx, y: cy },
            tempId
          )
        ) {
          bestCap = cap;
          break;
        }
      }
      if (bestCap < 2) continue;

      let score = bestCap * 1000;
      if (cx === preferredX) score += 1500;
      else if (Math.abs(cx - preferredX) <= 2) score += 1200;
      if (project.rails.some((r) => Math.abs(r.y - cy) <= 2)) score += 150;
      if (cy > maxExistingRailY) {
        score += 80 - Math.abs(cy - (maxExistingRailY + 220)) * 0.08;
      }
      score -= cx * 0.01;

      if (!best || score > best.score) {
        best = { x: cx, y: cy, modulesCapacity: bestCap, score };
      }
    }
  }

  return best ? { x: best.x, y: best.y, modulesCapacity: best.modulesCapacity } : null;
}

export interface OptimalDuctPlacement {
  orientation: 'horizontal' | 'vertical';
  x: number;
  y: number;
  lengthPx: number;
}

function findBestAdaptiveDuctForOrientation(
  project: PartialProjectLayout,
  orientation: 'horizontal' | 'vertical',
  bounds: ActivePanelBounds,
  preferredPt?: { x: number; y: number },
  excludeDuctId?: string
): (OptimalDuctPlacement & { score: number }) | null {
  const minX = bounds.x + 4;
  const maxX = bounds.right - 4;
  const minY = bounds.y + 4;
  const maxY = bounds.bottom - 4;
  const minLen = MIN_DUCT_LENGTH_PX;

  const sortedRails = [...project.rails].sort((a, b) => a.y - b.y);
  const existingDucts = (project.ducts || []).filter((d) => d.id !== excludeDuctId);
  const perpDucts = existingDucts.filter((d) => d.orientation !== orientation);

  if (orientation === 'horizontal') {
    const ySet = new Set<number>();
    const addY = (y: number) => {
      const clamped = Math.round(
        Math.max(minY, Math.min(maxY - LAYOUT_DUCT_WIDTH_PX, y))
      );
      if (clamped >= minY && clamped + LAYOUT_DUCT_WIDTH_PX <= maxY) ySet.add(clamped);
    };

    const railGapMidYs: number[] = [];
    if (preferredPt) addY(preferredPt.y - LAYOUT_DUCT_WIDTH_PX / 2);
    addY(minY);
    addY(maxY - LAYOUT_DUCT_WIDTH_PX);

    for (let i = 0; i < sortedRails.length; i++) {
      const r = sortedRails[i];
      const rH = getRailHeightForComponents(r.id, project.components);
      const rTop = r.y - rH / 2;
      const rBot = r.y + rH / 2;
      addY(rTop - LAYOUT_DUCT_WIDTH_PX - 6);
      addY(rBot + 6);
      if (i === 0) {
        const topMid = (minY + rTop) / 2 - LAYOUT_DUCT_WIDTH_PX / 2;
        addY(topMid);
      }
      if (i === sortedRails.length - 1) {
        const botMid = (rBot + maxY) / 2 - LAYOUT_DUCT_WIDTH_PX / 2;
        addY(botMid);
      }
      if (i < sortedRails.length - 1) {
        const nextH = getRailHeightForComponents(sortedRails[i + 1].id, project.components);
        const nextTop = sortedRails[i + 1].y - nextH / 2;
        if (nextTop - rBot >= LAYOUT_DUCT_WIDTH_PX + 8) {
          const mid = Math.round((rBot + nextTop) / 2 - LAYOUT_DUCT_WIDTH_PX / 2);
          addY(mid);
          railGapMidYs.push(mid);
        }
      }
    }
    for (const v of perpDucts) {
      addY(v.y);
      addY(v.y + v.lengthPx - LAYOUT_DUCT_WIDTH_PX);
    }
    for (let gy = minY; gy <= maxY - LAYOUT_DUCT_WIDTH_PX; gy += 10) {
      addY(gy);
    }

    const xSet = new Set<number>();
    const addX = (x: number) => {
      const clamped = Math.round(Math.max(minX, Math.min(maxX - minLen, x)));
      if (maxX - clamped >= minLen) xSet.add(clamped);
    };
    addX(minX);
    if (preferredPt) {
      addX(preferredPt.x);
      addX(preferredPt.x - 160);
    }
    for (const v of perpDucts) {
      addX(v.x);
      addX(v.x + LAYOUT_DUCT_WIDTH_PX);
      addX(v.x + LAYOUT_DUCT_WIDTH_PX + 8);
    }
    for (const d of existingDucts) {
      if (d.orientation === 'horizontal') {
        addX(d.x);
        addX(d.x + d.lengthPx + 8);
      }
    }
    for (const r of sortedRails) {
      addX((r.x ?? LAYOUT_RAIL_LEFT_X) - 15);
    }
    for (let gx = minX; gx <= maxX - minLen; gx += 24) {
      addX(gx);
    }

    const yList = Array.from(ySet).sort((a, b) => a - b);
    const xList = Array.from(xSet).sort((a, b) => a - b);

    let best: (OptimalDuctPlacement & { score: number }) | null = null;
    for (const cy of yList) {
      for (const cx of xList) {
        if (
          !isDuctPositionValid(
            project,
            { orientation: 'horizontal', x: cx, y: cy, lengthPx: minLen },
            excludeDuctId
          )
        ) {
          continue;
        }

        let lo = minLen;
        let hi = Math.floor(maxX - cx);
        let maxValid = minLen;
        while (lo <= hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (
            isDuctPositionValid(
              project,
              { orientation: 'horizontal', x: cx, y: cy, lengthPx: mid },
              excludeDuctId
            )
          ) {
            maxValid = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        let finalLen = maxValid;
        // Snap flush to an intersecting vertical riser near the right end to avoid awkward overhang
        for (const v of perpDucts) {
          if (v.y <= cy + LAYOUT_DUCT_WIDTH_PX + 2 && v.y + v.lengthPx >= cy - 2) {
            const flushOuter = v.x + LAYOUT_DUCT_WIDTH_PX - cx;
            if (flushOuter >= Math.max(minLen, maxValid * 0.72) && flushOuter <= maxValid) {
              finalLen = Math.max(finalLen === maxValid ? flushOuter : finalLen, flushOuter);
            }
          }
        }

        let bonus = 0;
        const exactStart = perpDucts.some(
          (v) =>
            (cx === v.x || cx === v.x + LAYOUT_DUCT_WIDTH_PX) &&
            v.y <= cy + LAYOUT_DUCT_WIDTH_PX + 2 &&
            v.y + v.lengthPx >= cy - 2
        );
        const nearStart =
          exactStart ||
          perpDucts.some(
            (v) =>
              (Math.abs(cx - v.x) <= 2 || Math.abs(cx - (v.x + LAYOUT_DUCT_WIDTH_PX)) <= 2) &&
              v.y <= cy + LAYOUT_DUCT_WIDTH_PX + 2 &&
              v.y + v.lengthPx >= cy - 2
          );
        const touchesEnd = perpDucts.some(
          (v) =>
            (Math.abs(cx + finalLen - v.x) <= 2 ||
              Math.abs(cx + finalLen - (v.x + LAYOUT_DUCT_WIDTH_PX)) <= 2) &&
            v.y <= cy + LAYOUT_DUCT_WIDTH_PX + 2 &&
            v.y + v.lengthPx >= cy - 2
        );
        if (exactStart) bonus += 900;
        else if (nearStart) bonus += 600;
        if (touchesEnd) bonus += 350;
        if (railGapMidYs.some((my) => Math.abs(cy - my) <= 6)) bonus += 450;

        let score = finalLen * 10 + bonus;
        if (preferredPt) {
          const inside =
            preferredPt.x >= cx &&
            preferredPt.x <= cx + finalLen &&
            preferredPt.y >= cy &&
            preferredPt.y <= cy + LAYOUT_DUCT_WIDTH_PX;
          const dx = Math.max(cx - preferredPt.x, 0, preferredPt.x - (cx + finalLen));
          const dy = Math.max(
            cy - preferredPt.y,
            0,
            preferredPt.y - (cy + LAYOUT_DUCT_WIDTH_PX)
          );
          const dist = Math.hypot(dx, dy);
          score = finalLen * 2 - dist * 20 + (inside ? 3000 : 0) + bonus;
        }

        if (!best || score > best.score) {
          best = { orientation: 'horizontal', x: cx, y: cy, lengthPx: finalLen, score };
        }
      }
    }
    return best;
  }

  // Vertical orientation
  const xSet = new Set<number>();
  const addX = (x: number) => {
    const clamped = Math.round(
      Math.max(minX, Math.min(maxX - LAYOUT_DUCT_WIDTH_PX, x))
    );
    if (clamped >= minX && clamped + LAYOUT_DUCT_WIDTH_PX <= maxX) xSet.add(clamped);
  };

  if (preferredPt) addX(preferredPt.x - LAYOUT_DUCT_WIDTH_PX / 2);
  addX(minX);
  addX(maxX - LAYOUT_DUCT_WIDTH_PX);
  for (const r of sortedRails) {
    const rLeft = (r.x ?? LAYOUT_RAIL_LEFT_X) - 15;
    const rRight = (r.x ?? LAYOUT_RAIL_LEFT_X) + r.modulesCapacity * LAYOUT_MOD_WIDTH + 15;
    addX(rLeft - LAYOUT_DUCT_WIDTH_PX - 4);
    addX(rRight + 4);
  }
  for (const h of perpDucts) {
    addX(h.x);
    addX(h.x + h.lengthPx - LAYOUT_DUCT_WIDTH_PX);
  }
  for (let gx = minX; gx <= maxX - LAYOUT_DUCT_WIDTH_PX; gx += 10) {
    addX(gx);
  }

  const ySet = new Set<number>();
  const addY = (y: number) => {
    const clamped = Math.round(Math.max(minY, Math.min(maxY - minLen, y)));
    if (maxY - clamped >= minLen) ySet.add(clamped);
  };
  addY(minY);
  if (preferredPt) {
    addY(preferredPt.y);
    addY(preferredPt.y - 140);
  }
  for (const h of perpDucts) {
    addY(h.y);
    addY(h.y + LAYOUT_DUCT_WIDTH_PX);
    addY(h.y + LAYOUT_DUCT_WIDTH_PX + 8);
  }
  for (const r of sortedRails) {
    const rH = getRailHeightForComponents(r.id, project.components);
    addY(r.y - rH / 2 - 6);
    addY(r.y + rH / 2 + 6);
  }
  for (let gy = minY; gy <= maxY - minLen; gy += 24) {
    addY(gy);
  }

  const xList = Array.from(xSet).sort((a, b) => a - b);
  const yList = Array.from(ySet).sort((a, b) => a - b);

  let best: (OptimalDuctPlacement & { score: number }) | null = null;
  for (const cx of xList) {
    for (const cy of yList) {
      if (
        !isDuctPositionValid(
          project,
          { orientation: 'vertical', x: cx, y: cy, lengthPx: minLen },
          excludeDuctId
        )
      ) {
        continue;
      }

      let lo = minLen;
      let hi = Math.floor(maxY - cy);
      let maxValid = minLen;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (
          isDuctPositionValid(
            project,
            { orientation: 'vertical', x: cx, y: cy, lengthPx: mid },
            excludeDuctId
          )
        ) {
          maxValid = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      let finalLen = maxValid;
      for (const h of perpDucts) {
        if (h.x <= cx + LAYOUT_DUCT_WIDTH_PX + 2 && h.x + h.lengthPx >= cx - 2) {
          const flushOuter = h.y + LAYOUT_DUCT_WIDTH_PX - cy;
          if (flushOuter >= Math.max(minLen, maxValid * 0.72) && flushOuter <= maxValid) {
            finalLen = Math.max(finalLen === maxValid ? flushOuter : finalLen, flushOuter);
          }
        }
      }

      let bonus = 0;
      const exactStart = perpDucts.some(
        (h) =>
          (cy === h.y || cy === h.y + LAYOUT_DUCT_WIDTH_PX) &&
          h.x <= cx + LAYOUT_DUCT_WIDTH_PX + 2 &&
          h.x + h.lengthPx >= cx - 2
      );
      const nearStart =
        exactStart ||
        perpDucts.some(
          (h) =>
            (Math.abs(cy - h.y) <= 2 || Math.abs(cy - (h.y + LAYOUT_DUCT_WIDTH_PX)) <= 2) &&
            h.x <= cx + LAYOUT_DUCT_WIDTH_PX + 2 &&
            h.x + h.lengthPx >= cx - 2
        );
      const touchesEnd = perpDucts.some(
        (h) =>
          (Math.abs(cy + finalLen - h.y) <= 2 ||
            Math.abs(cy + finalLen - (h.y + LAYOUT_DUCT_WIDTH_PX)) <= 2) &&
          h.x <= cx + LAYOUT_DUCT_WIDTH_PX + 2 &&
          h.x + h.lengthPx >= cx - 2
      );
      if (exactStart) bonus += 900;
      else if (nearStart) bonus += 600;
      if (touchesEnd) bonus += 350;
      if (cx <= minX + 4 || cx >= maxX - LAYOUT_DUCT_WIDTH_PX - 4) bonus += 400;

      let score = finalLen * 10 + bonus;
      if (preferredPt) {
        const inside =
          preferredPt.x >= cx &&
          preferredPt.x <= cx + LAYOUT_DUCT_WIDTH_PX &&
          preferredPt.y >= cy &&
          preferredPt.y <= cy + finalLen;
        const dx = Math.max(
          cx - preferredPt.x,
          0,
          preferredPt.x - (cx + LAYOUT_DUCT_WIDTH_PX)
        );
        const dy = Math.max(cy - preferredPt.y, 0, preferredPt.y - (cy + finalLen));
        const dist = Math.hypot(dx, dy);
        score = finalLen * 2 - dist * 20 + (inside ? 3000 : 0) + bonus;
      }

      if (!best || score > best.score) {
        best = { orientation: 'vertical', x: cx, y: cy, lengthPx: finalLen, score };
      }
    }
  }
  return best;
}

export function findOptimalNewDuctPlacement(
  project: PartialProjectLayout,
  options?: {
    preferredOrientation?: 'horizontal' | 'vertical';
    preferredPt?: { x: number; y: number };
    excludeDuctId?: string;
    allowOrientationFallback?: boolean;
  }
): OptimalDuctPlacement | null {
  const bounds = getActivePanelBounds(project);
  const primary: 'horizontal' | 'vertical' = options?.preferredOrientation ?? 'horizontal';
  const primaryBest = findBestAdaptiveDuctForOrientation(
    project,
    primary,
    bounds,
    options?.preferredPt,
    options?.excludeDuctId
  );

  if (primaryBest) {
    return {
      orientation: primaryBest.orientation,
      x: primaryBest.x,
      y: primaryBest.y,
      lengthPx: primaryBest.lengthPx,
    };
  }

  if (options?.allowOrientationFallback) {
    const secondary: 'horizontal' | 'vertical' =
      primary === 'horizontal' ? 'vertical' : 'horizontal';
    const secondaryBest = findBestAdaptiveDuctForOrientation(
      project,
      secondary,
      bounds,
      options?.preferredPt,
      options?.excludeDuctId
    );
    if (secondaryBest) {
      return {
        orientation: secondaryBest.orientation,
        x: secondaryBest.x,
        y: secondaryBest.y,
        lengthPx: secondaryBest.lengthPx,
      };
    }
  }

  return null;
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
    if (!isRailWithinBounds(rail, bounds, project.components)) {
      items.push({
        entityKind: 'rail',
        id: rail.id,
        label: rail.name,
        reason: `DIN rail extends beyond active panel area (${bounds.widthMm}×${bounds.heightMm}mm).`,
      });
    }
  }

  for (const comp of project.components) {
    if (isPanelDoorMounted(comp)) {
      // Exterior door-mounted devices live outside the internal backplate enclosure bounds
      continue;
    }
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
  excludeComponentId?: string,
  heightPx = LAYOUT_DEVICE_HEIGHT
): boolean {
  const rail = project.rails.find((r) => r.id === railId);
  if (!rail) return false;
  if (posMod < -0.001 || posMod + modules > rail.modulesCapacity + 0.01) return false;

  const sameRail = project.components.filter(
    (c) => !isPanelDoorMounted(c) && c.railId === railId && c.id !== excludeComponentId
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
    y: rail.y - heightPx / 2,
    w: modules * LAYOUT_MOD_WIDTH,
    h: heightPx,
  };

  if (project.settings?.panelWidthMm && project.settings?.panelHeightMm) {
    const bounds = getActivePanelBounds(project);
    if (!isRectInsideBounds(candidateRect, bounds)) {
      return false;
    }
  }

  // If taller than standard DIN height, check against other rails as well
  if (heightPx > LAYOUT_DEVICE_HEIGHT) {
    for (const otherRail of project.rails) {
      if (otherRail.id === railId) continue;
      if (rectsOverlap(candidateRect, getRailBoundsRect(otherRail, 4, project.components), 4)) {
        return false;
      }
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
  excludeComponentId?: string,
  heightPx = LAYOUT_DEVICE_HEIGHT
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
    if (isSlotFreeOnRail(project, railId, cand, modules, excludeComponentId, heightPx)) {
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
  excludeComponentId?: string,
  heightPx = LAYOUT_DEVICE_HEIGHT
): { railId: string; posMod: number } | null {
  const firstTry = findNearestFreeSlotOnRail(
    project,
    preferredRailId,
    modules,
    preferredPos,
    excludeComponentId,
    heightPx
  );
  if (firstTry !== null) {
    return { railId: preferredRailId, posMod: firstTry };
  }

  for (const rail of project.rails) {
    if (rail.id === preferredRailId) continue;
    const slot = findNearestFreeSlotOnRail(project, rail.id, modules, 0, excludeComponentId, heightPx);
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
    const railH = getRailHeightForComponents(rail.id, project.components);
    const railCore: Rect = {
      x: railX,
      y: rail.y - railH / 2,
      w: rail.modulesCapacity * LAYOUT_MOD_WIDTH,
      h: railH,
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

export const MIN_DUCT_LENGTH_PX = 84;

export function snapDuctToPerpendicularJunctions(
  project: PartialProjectLayout,
  candidate: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>,
  mode: 'move' | 'resize-start' | 'resize-end',
  excludeDuctId?: string,
  snapThreshold = 6
): { x: number; y: number; lengthPx: number } {
  let x = Math.round(candidate.x);
  let y = Math.round(candidate.y);
  let lengthPx = Math.round(candidate.lengthPx);

  const perpDucts = (project.ducts || []).filter(
    (d) => d.id !== excludeDuctId && d.orientation !== candidate.orientation
  );

  if (candidate.orientation === 'horizontal') {
    const origEnd = x + lengthPx;
    // Snap horizontal duct start/end to vertical duct edges
    for (const v of perpDucts) {
      const overlapsVert = y < v.y + v.lengthPx + 10 && y + LAYOUT_DUCT_WIDTH_PX + 10 > v.y;
      if (!overlapsVert) continue;

      if (mode === 'move' || mode === 'resize-start') {
        for (const targetX of [v.x, v.x + LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(x - targetX) <= snapThreshold) {
            x = targetX;
            if (mode === 'resize-start') {
              lengthPx = Math.max(MIN_DUCT_LENGTH_PX, origEnd - x);
            }
            break;
          }
        }
      }
      if (mode === 'move' || mode === 'resize-end') {
        const curEnd = x + lengthPx;
        for (const targetEnd of [v.x, v.x + LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(curEnd - targetEnd) <= snapThreshold) {
            if (mode === 'resize-end') {
              lengthPx = Math.max(MIN_DUCT_LENGTH_PX, targetEnd - x);
            } else {
              x = targetEnd - lengthPx;
            }
            break;
          }
        }
      }
      if (mode === 'move') {
        for (const targetY of [v.y, v.y + v.lengthPx - LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(y - targetY) <= snapThreshold) {
            y = targetY;
            break;
          }
        }
      }
    }
  } else {
    const origEnd = y + lengthPx;
    for (const h of perpDucts) {
      const overlapsHoriz = x < h.x + h.lengthPx + 10 && x + LAYOUT_DUCT_WIDTH_PX + 10 > h.x;
      if (!overlapsHoriz) continue;

      if (mode === 'move' || mode === 'resize-start') {
        for (const targetY of [h.y, h.y + LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(y - targetY) <= snapThreshold) {
            y = targetY;
            if (mode === 'resize-start') {
              lengthPx = Math.max(MIN_DUCT_LENGTH_PX, origEnd - y);
            }
            break;
          }
        }
      }
      if (mode === 'move' || mode === 'resize-end') {
        const curEnd = y + lengthPx;
        for (const targetEnd of [h.y, h.y + LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(curEnd - targetEnd) <= snapThreshold) {
            if (mode === 'resize-end') {
              lengthPx = Math.max(MIN_DUCT_LENGTH_PX, targetEnd - y);
            } else {
              y = targetEnd - lengthPx;
            }
            break;
          }
        }
      }
      if (mode === 'move') {
        for (const targetX of [h.x, h.x + h.lengthPx - LAYOUT_DUCT_WIDTH_PX]) {
          if (Math.abs(x - targetX) <= snapThreshold) {
            x = targetX;
            break;
          }
        }
      }
    }
  }

  return { x, y, lengthPx };
}

export function resolveDuctResize(
  project: PartialProjectLayout,
  current: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>,
  desired: Pick<CableDuct, 'orientation' | 'x' | 'y' | 'lengthPx'>,
  edge: 'start' | 'end',
  excludeDuctId?: string
): { x: number; y: number; lengthPx: number } {
  const bounds = getActivePanelBounds(project);
  const minX = bounds.x + 2;
  const maxX = bounds.right - 2;
  const minY = bounds.y + 2;
  const maxY = bounds.bottom - 2;

  const snapped = snapDuctToPerpendicularJunctions(
    project,
    desired,
    edge === 'start' ? 'resize-start' : 'resize-end',
    excludeDuctId
  );

  if (current.orientation === 'horizontal') {
    const fixedEnd = current.x + current.lengthPx;
    if (edge === 'end') {
      const maxLen = Math.max(MIN_DUCT_LENGTH_PX, maxX - current.x);
      const targetLen = Math.max(MIN_DUCT_LENGTH_PX, Math.min(maxLen, snapped.lengthPx));
      const step = targetLen >= current.lengthPx ? -4 : 4;
      for (let len = targetLen; step < 0 ? len >= current.lengthPx : len <= current.lengthPx; len += step) {
        if (isDuctPositionValid(project, { ...current, lengthPx: len }, excludeDuctId)) {
          return { x: current.x, y: current.y, lengthPx: len };
        }
      }
      if (isDuctPositionValid(project, { ...current, lengthPx: targetLen }, excludeDuctId)) {
        return { x: current.x, y: current.y, lengthPx: targetLen };
      }
      return { x: current.x, y: current.y, lengthPx: current.lengthPx };
    } else {
      const clampedX = Math.max(minX, Math.min(fixedEnd - MIN_DUCT_LENGTH_PX, snapped.x));
      const targetLen = fixedEnd - clampedX;
      const step = clampedX <= current.x ? 4 : -4;
      for (let tryX = clampedX; step > 0 ? tryX <= current.x : tryX >= current.x; tryX += step) {
        const tryLen = fixedEnd - tryX;
        if (tryLen >= MIN_DUCT_LENGTH_PX && isDuctPositionValid(project, { ...current, x: tryX, lengthPx: tryLen }, excludeDuctId)) {
          return { x: tryX, y: current.y, lengthPx: tryLen };
        }
      }
      if (targetLen >= MIN_DUCT_LENGTH_PX && isDuctPositionValid(project, { ...current, x: clampedX, lengthPx: targetLen }, excludeDuctId)) {
        return { x: clampedX, y: current.y, lengthPx: targetLen };
      }
      return { x: current.x, y: current.y, lengthPx: current.lengthPx };
    }
  }

  // Vertical duct
  const fixedEnd = current.y + current.lengthPx;
  if (edge === 'end') {
    const maxLen = Math.max(MIN_DUCT_LENGTH_PX, maxY - current.y);
    const targetLen = Math.max(MIN_DUCT_LENGTH_PX, Math.min(maxLen, snapped.lengthPx));
    const step = targetLen >= current.lengthPx ? -4 : 4;
    for (let len = targetLen; step < 0 ? len >= current.lengthPx : len <= current.lengthPx; len += step) {
      if (isDuctPositionValid(project, { ...current, lengthPx: len }, excludeDuctId)) {
        return { x: current.x, y: current.y, lengthPx: len };
      }
    }
    if (isDuctPositionValid(project, { ...current, lengthPx: targetLen }, excludeDuctId)) {
      return { x: current.x, y: current.y, lengthPx: targetLen };
    }
    return { x: current.x, y: current.y, lengthPx: current.lengthPx };
  }

  const clampedY = Math.max(minY, Math.min(fixedEnd - MIN_DUCT_LENGTH_PX, snapped.y));
  const targetLen = fixedEnd - clampedY;
  const step = clampedY <= current.y ? 4 : -4;
  for (let tryY = clampedY; step > 0 ? tryY <= current.y : tryY >= current.y; tryY += step) {
    const tryLen = fixedEnd - tryY;
    if (tryLen >= MIN_DUCT_LENGTH_PX && isDuctPositionValid(project, { ...current, y: tryY, lengthPx: tryLen }, excludeDuctId)) {
      return { x: current.x, y: tryY, lengthPx: tryLen };
    }
  }
  if (targetLen >= MIN_DUCT_LENGTH_PX && isDuctPositionValid(project, { ...current, y: clampedY, lengthPx: targetLen }, excludeDuctId)) {
    return { x: current.x, y: clampedY, lengthPx: targetLen };
  }
  return { x: current.x, y: current.y, lengthPx: current.lengthPx };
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
    if (rectsOverlap(rect, getRailBoundsRect(rail, 6, project.components), 4)) {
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

  // Prefer neat vertical left-column stacking (busbars on far left -> ducting -> DIN rails)
  if (isVertical) {
    const minLeftX = Math.max(minX, bounds.x + 8);
    const colCandidates = [minLeftX, Math.max(minLeftX, bounds.right - 34)];
    for (const colX of colCandidates) {
      for (let tryY = minY + 6; tryY <= maxY; tryY += 16) {
        if (isBusbarPositionValid(project, { ...candidate, x: colX, y: tryY }, excludeBusbarId)) {
          return { x: colX, y: tryY };
        }
      }
    }
  }

  // Deterministic scan inside bottom/available area of active panel bounds
  const maxRailBottom = project.rails.reduce(
    (max, r) => Math.max(max, r.y + getRailHeightForComponents(r.id, project.components) / 2 + 20),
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

export function findOptimalNewBusbarPlacement(
  project: PartialProjectLayout,
  kind: BusbarBlock['kind'],
  terminalsCount = 6,
  excludeBusbarId?: string
): { orientation: 'vertical' | 'horizontal'; x: number; y: number; terminalsCount: number } | null {
  const bounds = getActivePanelBounds(project);
  const countsToTry = Array.from(
    new Set([terminalsCount, Math.max(4, Math.min(terminalsCount, 6)), 4])
  ).filter((n) => n >= 4);

  // 1. Vertical column on far left side (x = bounds.x + 8 => rect.x = bounds.x + 5) followed by vertical duct
  const leftColX = bounds.x + 8;
  const rightColX = bounds.right - 31;
  for (const count of countsToTry) {
    for (const colX of [leftColX, rightColX]) {
      for (let tryY = bounds.y + 28; tryY <= bounds.bottom - (count * 18 + 16); tryY += 16) {
        const probe: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'> = {
          kind,
          orientation: 'vertical',
          x: colX,
          y: tryY,
          terminalsCount: count,
        };
        if (isBusbarPositionValid(project, probe, excludeBusbarId)) {
          return { orientation: 'vertical', x: colX, y: tryY, terminalsCount: count };
        }
      }
    }
  }

  // 2. Fallback: scan open horizontal positions inside bottom / available area
  for (const count of countsToTry) {
    const draft: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'> = {
      kind,
      orientation: 'horizontal',
      x: bounds.x + 12,
      y: Math.max(bounds.y + 8, bounds.bottom - 52),
      terminalsCount: count,
    };
    const pos = resolveBusbarPosition(project, draft, excludeBusbarId);
    if (isBusbarPositionValid(project, { ...draft, x: pos.x, y: pos.y }, excludeBusbarId)) {
      return { orientation: 'horizontal', x: pos.x, y: pos.y, terminalsCount: count };
    }
  }

  return null;
}

export function getComponentFamilyGroup(type: PanelComponent['type']): string {
  switch (type) {
    case 'ISOLATOR':
    case 'ATS':
    case 'CHANGEOVER':
      return 'INCOMER';
    case 'RCD':
    case 'RCBO':
    case 'VOLTAGE_RELAY':
    case 'SPD':
      return 'PROTECTION_MAIN';
    case 'METER':
    case 'MULTIFUNCTION_RELAY':
      return 'METERING';
    case 'MCB':
    case 'AFDD':
    case 'FUSE':
      return 'BRANCH_MCB';
    case 'CONTACTOR':
    case 'CONTACTOR_SWITCH':
    case 'CURRENT_RELAY':
    case 'INDICATOR':
      return 'SWITCHING';
    case 'DC_PSU':
    case 'CROSS_MODULE':
      return 'POWER_SUPPLY';
    case 'PLC_CPU':
    case 'PLC_IO':
    case 'MODBUS_GATEWAY':
    case 'ETH_SWITCH':
    case 'ESTOP_STATION':
      return 'AUTOMATION';
    default:
      return 'FIELD_IO';
  }
}

export function getComponentTierOrder(type: PanelComponent['type']): number {
  switch (getComponentFamilyGroup(type)) {
    case 'INCOMER':
      return 0;
    case 'PROTECTION_MAIN':
      return 1;
    case 'METERING':
      return 2;
    case 'BRANCH_MCB':
      return 3;
    case 'SWITCHING':
      return 4;
    case 'POWER_SUPPLY':
      return 5;
    case 'AUTOMATION':
      return 6;
    default:
      return 7;
  }
}

export function findSmartSlotForComponent(
  project: PartialProjectLayout,
  compType: PanelComponent['type'],
  modules: number,
  preferredRailId?: string,
  preferredPos?: number,
  excludeComponentId?: string,
  heightPx = LAYOUT_DEVICE_HEIGHT
): { railId: string; posMod: number } | null {
  if (preferredRailId && typeof preferredPos === 'number') {
    const exact = findNearestFreeSlotOnRail(
      project,
      preferredRailId,
      modules,
      preferredPos,
      excludeComponentId,
      heightPx
    );
    if (exact !== null) return { railId: preferredRailId, posMod: exact };
  }

  const targetFamily = getComponentFamilyGroup(compType);
  const targetTier = getComponentTierOrder(compType);
  const sortedRails = [...project.rails].sort((a, b) => a.y - b.y);

  let best: { railId: string; posMod: number; score: number } | null = null;

  for (let rIdx = 0; rIdx < sortedRails.length; rIdx++) {
    const rail = sortedRails[rIdx];
    const maxStart = Math.max(0, rail.modulesCapacity - modules);
    const sameRailComps = project.components.filter(
      (c) => c.railId === rail.id && c.id !== excludeComponentId
    );

    for (let cand = 0; cand <= maxStart + 0.01; cand += 0.5) {
      const cleanCand = Number(cand.toFixed(2));
      if (!isSlotFreeOnRail(project, rail.id, cleanCand, modules, excludeComponentId, heightPx)) continue;

      let score = 0;
      // Strongly prefer placing immediately adjacent to identical type or same component family
      for (const peer of sameRailComps) {
        const peerEnd = peer.positionMod + peer.modules;
        const candEnd = cleanCand + modules;
        const touching =
          Math.abs(cleanCand - peerEnd) <= 0.1 || Math.abs(candEnd - peer.positionMod) <= 0.1;
        const nearGap =
          Math.min(Math.abs(cleanCand - peerEnd), Math.abs(candEnd - peer.positionMod));

        if (peer.type === compType) {
          score += touching ? 3200 : Math.max(0, 1400 - nearGap * 160);
        } else if (getComponentFamilyGroup(peer.type) === targetFamily) {
          score += touching ? 2000 : Math.max(0, 900 - nearGap * 120);
        }
      }

      // Top-down electrical flow: incomers/protection upper, PLC/switching lower
      const idealNorm = targetTier / 7;
      const railNorm = sortedRails.length > 1 ? rIdx / (sortedRails.length - 1) : 0;
      score += 500 - Math.abs(idealNorm - railNorm) * 450;

      // Tie-break left-to-right & top-to-bottom cleanly
      if (preferredRailId && rail.id === preferredRailId) score += 250;
      score -= rIdx * 20 + cleanCand * 5;

      if (!best || score > best.score) {
        best = { railId: rail.id, posMod: cleanCand, score };
      }
    }
  }

  return best ? { railId: best.railId, posMod: best.posMod } : null;
}

export interface CanvasSelection {
  components: string[];
  rails: string[];
  ducts: string[];
  busbars: string[];
}

export interface SelectionDragSnapshot {
  rails: Array<{ id: string; x: number; y: number }>;
  ducts: Array<{ id: string; x: number; y: number }>;
  busbars: Array<{ id: string; x: number; y: number }>;
  components: Array<{ id: string; railId: string; positionMod: number }>;
}

export function applySelectionGroupMove(
  project: PanelProject,
  selection: CanvasSelection,
  snapshot: SelectionDragSnapshot,
  dxPx: number,
  dyPx: number
): PanelProject {
  const bounds = getActivePanelBounds(project);
  const selectedRailSet = new Set(selection.rails);
  const selectedDuctSet = new Set(selection.ducts);
  const selectedBusSet = new Set(selection.busbars);
  const selectedCompSet = new Set(selection.components);

  const hasStructural =
    snapshot.rails.length > 0 || snapshot.ducts.length > 0 || snapshot.busbars.length > 0;

  if (hasStructural) {
    // Clamp pixel delta against active panel enclosure bounds across all selected structural items
    let minDx = -Infinity;
    let maxDx = Infinity;
    let minDy = -Infinity;
    let maxDy = Infinity;

    for (const origR of snapshot.rails) {
      const rail = project.rails.find((r) => r.id === origR.id);
      if (!rail) continue;
      const rect = getRailBoundsRect({ ...rail, x: origR.x, y: origR.y }, 6, project.components);
      minDx = Math.max(minDx, bounds.x - rect.x);
      maxDx = Math.min(maxDx, bounds.right - (rect.x + rect.w));
      minDy = Math.max(minDy, bounds.y - rect.y);
      maxDy = Math.min(maxDy, bounds.bottom - (rect.y + rect.h));
    }
    for (const origD of snapshot.ducts) {
      const duct = (project.ducts || []).find((d) => d.id === origD.id);
      if (!duct) continue;
      const rect = getDuctRect({ ...duct, x: origD.x, y: origD.y });
      minDx = Math.max(minDx, bounds.x + 2 - rect.x);
      maxDx = Math.min(maxDx, bounds.right - 2 - (rect.x + rect.w));
      minDy = Math.max(minDy, bounds.y + 2 - rect.y);
      maxDy = Math.min(maxDy, bounds.bottom - 2 - (rect.y + rect.h));
    }
    for (const origB of snapshot.busbars) {
      const bus = project.busbars.find((b) => b.id === origB.id);
      if (!bus) continue;
      const rect = getBusbarRect({ ...bus, x: origB.x, y: origB.y });
      minDx = Math.max(minDx, bounds.x - rect.x);
      maxDx = Math.min(maxDx, bounds.right - (rect.x + rect.w));
      minDy = Math.max(minDy, bounds.y - rect.y);
      maxDy = Math.min(maxDy, bounds.bottom - (rect.y + rect.h));
    }

    const clampedDx =
      minDx <= maxDx ? Math.max(minDx, Math.min(maxDx, Math.round(dxPx))) : 0;
    const clampedDy =
      minDy <= maxDy ? Math.max(minDy, Math.min(maxDy, Math.round(dyPx))) : 0;

    // Validate candidate move against non-selected items; slide along single axis if blocked diagonally
    const isGroupDeltaValid = (tx: number, ty: number): boolean => {
      const nextRails = project.rails.map((r) => {
        const orig = snapshot.rails.find((o) => o.id === r.id);
        return orig ? { ...r, x: orig.x + tx, y: orig.y + ty } : r;
      });
      const nextDucts = (project.ducts || []).map((d) => {
        const orig = snapshot.ducts.find((o) => o.id === d.id);
        return orig ? { ...d, x: orig.x + tx, y: orig.y + ty } : d;
      });
      const nextBusbars = project.busbars.map((b) => {
        const orig = snapshot.busbars.find((o) => o.id === b.id);
        return orig ? { ...b, x: orig.x + tx, y: orig.y + ty } : b;
      });

      const partial: PartialProjectLayout = {
        settings: project.settings,
        rails: nextRails,
        components: project.components,
        ducts: nextDucts,
        busbars: nextBusbars,
      };

      for (const r of nextRails) {
        if (!selectedRailSet.has(r.id)) continue;
        if (!isRailPositionValid(partial, r, r.id)) return false;
      }
      for (const d of nextDucts) {
        if (!selectedDuctSet.has(d.id)) continue;
        if (!isDuctPositionValid(partial, d, d.id)) return false;
      }
      for (const b of nextBusbars) {
        if (!selectedBusSet.has(b.id)) continue;
        if (!isBusbarPositionValid(partial, b, b.id)) return false;
      }
      return true;
    };

    const curDx =
      snapshot.rails[0]
        ? (project.rails.find((r) => r.id === snapshot.rails[0].id)?.x ?? snapshot.rails[0].x) -
          snapshot.rails[0].x
        : snapshot.ducts[0]
        ? ((project.ducts || []).find((d) => d.id === snapshot.ducts[0].id)?.x ??
            snapshot.ducts[0].x) - snapshot.ducts[0].x
        : snapshot.busbars[0]
        ? (project.busbars.find((b) => b.id === snapshot.busbars[0].id)?.x ??
            snapshot.busbars[0].x) - snapshot.busbars[0].x
        : 0;
    const curDy =
      snapshot.rails[0]
        ? (project.rails.find((r) => r.id === snapshot.rails[0].id)?.y ?? snapshot.rails[0].y) -
          snapshot.rails[0].y
        : snapshot.ducts[0]
        ? ((project.ducts || []).find((d) => d.id === snapshot.ducts[0].id)?.y ??
            snapshot.ducts[0].y) - snapshot.ducts[0].y
        : snapshot.busbars[0]
        ? (project.busbars.find((b) => b.id === snapshot.busbars[0].id)?.y ??
            snapshot.busbars[0].y) - snapshot.busbars[0].y
        : 0;

    let appliedX = curDx;
    let appliedY = curDy;

    if (isGroupDeltaValid(clampedDx, clampedDy)) {
      appliedX = clampedDx;
      appliedY = clampedDy;
    } else if (isGroupDeltaValid(clampedDx, curDy)) {
      appliedX = clampedDx;
    } else if (isGroupDeltaValid(curDx, clampedDy)) {
      appliedY = clampedDy;
    } else {
      return project;
    }

    if (appliedX === curDx && appliedY === curDy) return project;

    return {
      ...project,
      rails: project.rails.map((r) => {
        const orig = snapshot.rails.find((o) => o.id === r.id);
        return orig ? { ...r, x: orig.x + appliedX, y: orig.y + appliedY } : r;
      }),
      ducts: (project.ducts || []).map((d) => {
        const orig = snapshot.ducts.find((o) => o.id === d.id);
        return orig ? { ...d, x: orig.x + appliedX, y: orig.y + appliedY } : d;
      }),
      busbars: project.busbars.map((b) => {
        const orig = snapshot.busbars.find((o) => o.id === b.id);
        return orig ? { ...b, x: orig.x + appliedX, y: orig.y + appliedY } : b;
      }),
    };
  }

  // Component-only group move along DIN rails & free panel_door positions
  if (snapshot.components.length === 0) return project;
  const deltaMod = Math.round((dxPx / LAYOUT_MOD_WIDTH) * 2) / 2;
  const proposedComps = project.components.map((c) => {
    if (!selectedCompSet.has(c.id)) return c;
    const orig = snapshot.components.find((o) => o.id === c.id);
    if (!orig) return c;
    if (isPanelDoorMounted(c)) {
      const origDoor = getDoorMountedComponentPosition(orig, bounds);
      const clamped = clampDoorMountedPosition(origDoor.x + dxPx, origDoor.y + dyPx, bounds);
      return { ...c, mountType: 'panel_door' as const, mountX: clamped.x, mountY: clamped.y };
    }
    const rail = project.rails.find((r) => r.id === orig.railId);
    if (!rail) return c;
    const maxPos = Math.max(0, rail.modulesCapacity - c.modules);
    const nextPos = Math.max(0, Math.min(maxPos, Number((orig.positionMod + deltaMod).toFixed(2))));
    return { ...c, positionMod: nextPos };
  });

  // Verify every moved component remains free of collisions & within active bounds
  const nonSelectedComps = project.components.filter((c) => !selectedCompSet.has(c.id));
  const checkPartial: PartialProjectLayout = {
    settings: project.settings,
    rails: project.rails,
    components: nonSelectedComps,
    ducts: project.ducts || [],
    busbars: project.busbars,
  };
  for (const mc of proposedComps) {
    if (!selectedCompSet.has(mc.id)) continue;
    if (isPanelDoorMounted(mc)) {
      checkPartial.components = [...checkPartial.components, mc];
      continue;
    }
    if (!isSlotFreeOnRail(checkPartial, mc.railId, mc.positionMod, mc.modules, mc.id, getComponentHeightPx(mc))) {
      return project;
    }
    checkPartial.components = [...checkPartial.components, mc];
  }

  const changed = proposedComps.some(
    (c, idx) =>
      c.positionMod !== project.components[idx].positionMod ||
      c.mountX !== project.components[idx].mountX ||
      c.mountY !== project.components[idx].mountY
  );
  return changed ? { ...project, components: proposedComps } : project;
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
  for (let i = 0; i < sortedRails.length; i++) {
    const rail = sortedRails[i];
    const railH = getRailHeightForComponents(rail.id, next.components);
    const minCenterY = bounds.y + railH / 2 + 8;
    const maxCenterY = Math.max(minCenterY, bounds.bottom - railH / 2 - 8);
    const minRailX = bounds.x + 15;
    const rawRailX = rail.x ?? LAYOUT_RAIL_LEFT_X;
    const clampedRailX = Math.max(minRailX, Math.min(bounds.right - 15 - LAYOUT_MOD_WIDTH * 2, rawRailX));
    if (rail.x !== undefined || clampedRailX !== LAYOUT_RAIL_LEFT_X) {
      rail.x = clampedRailX;
    }
    if (rail.y < minCenterY) rail.y = minCenterY;
    for (let j = 0; j < i; j++) {
      const prev = sortedRails[j];
      const prevH = getRailHeightForComponents(prev.id, next.components);
      const rA = getRailBoundsRect(rail, 6, next.components);
      const rB = getRailBoundsRect(prev, 6, next.components);
      const overlapsHoriz = rA.x < rB.x + rB.w + 4 && rA.x + rA.w + 4 > rB.x;
      const hasInterRailDuct = (next.ducts || []).some(
        (d) =>
          d.orientation === 'horizontal' &&
          d.y + LAYOUT_DUCT_WIDTH_PX > prev.y &&
          d.y < rail.y &&
          d.x < Math.max(rA.x + rA.w, rB.x + rB.w) &&
          d.x + d.lengthPx > Math.min(rA.x, rB.x)
      );
      const clearance = hasInterRailDuct ? LAYOUT_DUCT_WIDTH_PX + 12 : 24;
      const minCenterGap = railH / 2 + prevH / 2 + clearance;
      if (overlapsHoriz && rail.y - prev.y < minCenterGap) {
        rail.y = Math.min(maxCenterY, prev.y + minCenterGap);
      }
    }
    if (rail.y > maxCenterY) rail.y = maxCenterY;

    const maxFitMods = maxFittingModulesOnRail(rail, bounds);
    if (maxFitMods >= 1 && rail.modulesCapacity > maxFitMods) {
      rail.modulesCapacity = maxFitMods;
    }
  }
  next.rails = sortedRails;

  // 2. Resolve component overlaps per rail within active bounds (skip panel_door lamps from rail packing)
  const placedIds = new Set<string>();
  const resolvedComponents: PanelComponent[] = [];
  let doorIdx = 0;
  for (const comp of next.components) {
    if (isPanelDoorMounted(comp)) {
      const doorPos = getDoorMountedComponentPosition(comp, bounds, doorIdx++);
      if (!placedIds.has(comp.id)) {
        placedIds.add(comp.id);
        resolvedComponents.push({
          ...comp,
          mountType: 'panel_door',
          mountX: doorPos.x,
          mountY: doorPos.y,
        });
      }
      continue;
    }
    const partialProject: PartialProjectLayout = {
      settings: next.settings,
      rails: next.rails,
      components: resolvedComponents.filter((c) => !isPanelDoorMounted(c)),
      ducts: [],
      busbars: [],
    };
    let targetRail = next.rails.find((r) => r.id === comp.railId) || next.rails[0];
    if (!targetRail) continue;

    const compH = getComponentHeightPx(comp);
    let slot = findNearestFreeSlotOnRail(partialProject, targetRail.id, comp.modules, comp.positionMod, undefined, compH);
    if (slot === null) {
      for (const candidateRail of next.rails) {
        const s = findNearestFreeSlotOnRail(partialProject, candidateRail.id, comp.modules, 0, undefined, compH);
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

  // 3. Resolve overlapping ducts strictly inside active bounds (drop unplaceable ducts rather than leaving collisions behind tall devices)
  const resolvedDucts: CableDuct[] = [];
  for (const duct of next.ducts || []) {
    const clamped = clampDuctToBounds(duct, bounds);
    const partialForDuct: PartialProjectLayout = {
      settings: next.settings,
      rails: next.rails,
      components: next.components,
      ducts: resolvedDucts,
      busbars: [],
    };
    const pos = resolveDuctPosition(partialForDuct, clamped);
    const placedDuct = { ...clamped, x: pos.x, y: pos.y };
    if (isDuctPositionValid(partialForDuct, placedDuct)) {
      resolvedDucts.push(placedDuct);
    }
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

