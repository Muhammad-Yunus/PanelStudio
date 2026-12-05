import {
  type ActivePanelBounds,
  checkPanelBoundaryOverflows,
  clampDuctToBounds,
  findOptimalNewBusbarPlacement,
  getActivePanelBounds,
  getBusbarRect,
  getComponentFamilyGroup,
  getComponentHeightPx,
  getComponentTierOrder,
  getDoorMountedComponentPosition,
  getPanelDimensionsMm,
  getRailHeightForComponents,
  isBusbarPositionValid,
  isDuctPositionValid,
  isPanelDoorMounted,
  isRailWithinBounds,
  LAYOUT_DEVICE_HEIGHT,
  LAYOUT_DUCT_WIDTH_PX,
  LAYOUT_MOD_WIDTH,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  PANEL_PX_PER_MM,
  resolveBusbarPosition,
} from './antiOverlap.ts';
import type {
  BusbarBlock,
  CableDuct,
  DinRail,
  PanelComponent,
  PanelProject,
  WireConnection,
} from '../types/panel.ts';

export interface StandardEnclosureSize {
  widthMm: number;
  heightMm: number;
  label: string;
}

export const STANDARD_ENCLOSURE_SIZES: StandardEnclosureSize[] = [
  { widthMm: 300, heightMm: 400, label: '300×400' },
  { widthMm: 300, heightMm: 500, label: '300×500' },
  { widthMm: 400, heightMm: 400, label: '400×400' },
  { widthMm: 480, heightMm: 360, label: '480×360' },
  { widthMm: 400, heightMm: 500, label: '400×500' },
  { widthMm: 400, heightMm: 600, label: '400×600' },
  { widthMm: 620, heightMm: 440, label: '620×440' },
  { widthMm: 500, heightMm: 600, label: '500×600' },
  { widthMm: 500, heightMm: 700, label: '500×700' },
  { widthMm: 740, heightMm: 500, label: '740×500' },
  { widthMm: 820, heightMm: 540, label: '820×540' },
  { widthMm: 600, heightMm: 800, label: '600×800' },
  { widthMm: 600, heightMm: 1000, label: '600×1000' },
  { widthMm: 1000, heightMm: 640, label: '1000×640' },
  { widthMm: 800, heightMm: 1000, label: '800×1000' },
  { widthMm: 800, heightMm: 1200, label: '800×1200' },
  { widthMm: 800, heightMm: 1400, label: '800×1400' },
  { widthMm: 1000, heightMm: 1200, label: '1000×1200' },
];

export interface RelayoutOptions {
  groupSimilar?: boolean;
  requestedRailCount?: number;
  requestedModulesPerRail?: number;
  railNames?: string[];
  adaptiveBusbarSize?: boolean;
  preserveWires?: boolean;
}

export interface RelayoutMetrics {
  widthMm: number;
  heightMm: number;
  areaMm2: number;
  railsCount: number;
  modulesPerRail: number;
  usedModules: number;
  totalCapacityModules: number;
  railUtilizationPct: number;
  emptyBottomMm: number;
  isVertical: boolean;
  hasFullInterRailDucts: boolean;
}

export interface RelayoutAttemptResult {
  fits: boolean;
  project: PanelProject;
  metrics: RelayoutMetrics;
  reason?: string;
}

export interface OptimalPanelSizeResult {
  best: RelayoutAttemptResult | null;
  testedCandidates: Array<{
    widthMm: number;
    heightMm: number;
    fits: boolean;
    railsCount: number;
    modulesPerRail: number;
    railUtilizationPct: number;
    reason?: string;
  }>;
}

export interface AutoDuctOptions {
  hasTopCables?: boolean;
  hasBottomCables?: boolean;
}

export function buildAutoDuctsForRails(
  rails: DinRail[],
  includeVertical = true,
  bounds?: ActivePanelBounds,
  components?: PanelComponent[],
  options?: AutoDuctOptions
): CableDuct[] {
  if (rails.length === 0) return [];
  const sortedRails = [...rails].sort((a, b) => a.y - b.y);
  const railHeights = sortedRails.map((r) => getRailHeightForComponents(r.id, components));
  const minRailX = Math.min(...sortedRails.map((r) => r.x ?? 120));
  const maxRightX = Math.max(...sortedRails.map((r) => (r.x ?? 120) + r.modulesCapacity * LAYOUT_MOD_WIDTH));

  // Reserve left vertical busbar zone (1 or 2 columns), then place Left Riser vertical duct
  const hasTwoBusCols = bounds ? minRailX >= bounds.x + 128 : minRailX >= 142;
  const minDuctStartX = bounds ? bounds.x + (hasTwoBusCols ? 74 : 42) : hasTwoBusCols ? 88 : 56;
  const maxSafeLeftDuctX = Math.max(bounds ? bounds.x + 2 : 16, minRailX - LAYOUT_DUCT_WIDTH_PX - 4);
  const leftDuctX = Math.min(maxSafeLeftDuctX, Math.max(minDuctStartX, minRailX - 66));

  const rawRightX = bounds
    ? Math.min(
        bounds.right - 6,
        Math.max(
          maxRightX + (includeVertical && bounds.widthMm >= 500 ? 16 + LAYOUT_DUCT_WIDTH_PX : 18),
          leftDuctX + 200
        )
      )
    : maxRightX + 26;
  const hLen = Math.max(160, rawRightX - leftDuctX);

  const firstRailTop = sortedRails[0].y - (railHeights[0] ?? LAYOUT_DEVICE_HEIGHT) / 2;
  const topCableZoneY = bounds ? bounds.y + (options?.hasTopCables ? 34 : 6) : 20;
  const rawTopDuctY = Math.max(
    topCableZoneY,
    Math.min(
      firstRailTop - LAYOUT_DUCT_WIDTH_PX - 6,
      Math.round((topCableZoneY + firstRailTop - LAYOUT_DUCT_WIDTH_PX) / 2)
    )
  );
  const hasTopDuct = firstRailTop - topCableZoneY >= LAYOUT_DUCT_WIDTH_PX + 8;

  const topY = hasTopDuct
    ? rawTopDuctY
    : bounds
    ? bounds.y + (options?.hasTopCables ? 34 : 6)
    : 20;

  const lastY = sortedRails[sortedRails.length - 1].y;
  const lastH = railHeights[railHeights.length - 1] ?? LAYOUT_DEVICE_HEIGHT;
  const bottomCablePad = options?.hasBottomCables ? 38 : 6;
  const maxBotY = bounds ? bounds.bottom - LAYOUT_DUCT_WIDTH_PX - bottomCablePad : lastY + lastH / 2 + 18;
  const rawBotY = Math.min(maxBotY, lastY + lastH / 2 + 18);
  const hasBottomDuct = rawBotY >= lastY + lastH / 2 + 8;
  const vEndY = bounds
    ? Math.min(
        bounds.bottom - bottomCablePad,
        hasBottomDuct ? rawBotY + LAYOUT_DUCT_WIDTH_PX : lastY + lastH / 2 + 10
      )
    : rawBotY + LAYOUT_DUCT_WIDTH_PX;
  const vLen = Math.max(140, vEndY - topY);

  const rawDucts: CableDuct[] = [];

  if (hasTopDuct) {
    rawDucts.push({
      id: 'duct-ai-top',
      label: 'Top Trunking',
      orientation: 'horizontal',
      x: leftDuctX,
      y: rawTopDuctY,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  for (let i = 0; i < sortedRails.length - 1; i++) {
    const rBot = sortedRails[i].y + railHeights[i] / 2;
    const nextTop = sortedRails[i + 1].y - railHeights[i + 1] / 2;
    if (nextTop - rBot < LAYOUT_DUCT_WIDTH_PX + 10) {
      continue; // Not enough inter-rail clearance for a 3.5cm horizontal duct
    }
    const gapMid = Math.round((rBot + nextTop) / 2 - LAYOUT_DUCT_WIDTH_PX / 2);
    rawDucts.push({
      id: `duct-ai-mid-${i + 1}`,
      label: `Inter-Rail ${i + 1}`,
      orientation: 'horizontal',
      x: leftDuctX,
      y: gapMid,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  if (hasBottomDuct) {
    rawDucts.push({
      id: 'duct-ai-bot',
      label: 'Bottom Trunking',
      orientation: 'horizontal',
      x: leftDuctX,
      y: rawBotY,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  if (includeVertical) {
    rawDucts.unshift({
      id: 'duct-ai-left',
      label: 'Left Riser',
      orientation: 'vertical',
      x: leftDuctX,
      y: topY,
      lengthPx: vLen,
      widthMm: 35,
    });
    const rightDuctX = leftDuctX + hLen - LAYOUT_DUCT_WIDTH_PX;
    if (!bounds || (bounds.widthMm >= 500 && rightDuctX >= maxRightX + 12)) {
      rawDucts.push({
        id: 'duct-ai-right',
        label: 'Right Riser',
        orientation: 'vertical',
        x: rightDuctX,
        y: topY,
        lengthPx: vLen,
        widthMm: 35,
      });
    }
  }

  return bounds ? rawDucts.map((d) => clampDuctToBounds(d, bounds)) : rawDucts;
}

export function sortComponentsTopDownGrouped(components: PanelComponent[]): PanelComponent[] {
  return components
    .map((c, idx) => ({ c, idx }))
    .sort((a, b) => {
      const td = getComponentTierOrder(a.c.type) - getComponentTierOrder(b.c.type);
      if (td !== 0) return td;
      const fam = getComponentFamilyGroup(a.c.type).localeCompare(getComponentFamilyGroup(b.c.type));
      if (fam !== 0) return fam;
      const typeCmp = a.c.type.localeCompare(b.c.type);
      if (typeCmp !== 0) return typeCmp;
      if (b.c.modules !== a.c.modules) return b.c.modules - a.c.modules;
      if (b.c.ratingA !== a.c.ratingA) return b.c.ratingA - a.c.ratingA;
      return a.idx - b.idx;
    })
    .map((x) => x.c);
}

function packComponentsAcrossRails(
  orderedComps: PanelComponent[],
  modsPerRail: number
): { railsNeeded: number; placements: Array<{ comp: PanelComponent; railIndex: number; posMod: number }> } | null {
  if (orderedComps.length === 0) {
    return { railsNeeded: 0, placements: [] };
  }
  const placements: Array<{ comp: PanelComponent; railIndex: number; posMod: number }> = [];
  let rIdx = 0;
  let cursor = 0;

  for (const comp of orderedComps) {
    if (comp.modules > modsPerRail + 0.01) {
      return null;
    }
    if (cursor + comp.modules > modsPerRail + 0.01) {
      rIdx++;
      cursor = 0;
    }
    placements.push({
      comp,
      railIndex: rIdx,
      posMod: Number(cursor.toFixed(2)),
    });
    cursor += comp.modules;
  }

  return { railsNeeded: rIdx + 1, placements };
}

export function computeVerticalRailPositions(
  bounds: ActivePanelBounds,
  railCount: number,
  railHeights?: number[],
  options?: AutoDuctOptions
): number[] | null {
  if (railCount <= 0) return [];
  const hOf = (i: number) => railHeights?.[i] ?? LAYOUT_DEVICE_HEIGHT;
  const topHalf = hOf(0) / 2;
  const botHalf = hOf(railCount - 1) / 2;
  const minCenterY = bounds.y + topHalf + (options?.hasTopCables ? 30 : 8);
  const maxCenterY = bounds.bottom - botHalf - (options?.hasBottomCables ? 30 : 8);

  if (railCount === 1) {
    const withTopDuct = bounds.y + topHalf + (options?.hasTopCables ? 86 : 58);
    const preferred =
      withTopDuct <= bounds.bottom - botHalf - (options?.hasBottomCables ? 64 : 12)
        ? withTopDuct
        : Math.max(minCenterY, bounds.y + topHalf + 14);
    const y = Math.min(maxCenterY, preferred);
    return y <= maxCenterY ? [Math.round(y)] : null;
  }

  // Prefer reserving room for Top Trunking, Inter-Rail 3.5cm ducts, Bottom Trunking, and cable entry glands; fall back gracefully if tight
  const topCableExtra = options?.hasTopCables ? 34 : 8;
  const botCableExtra = options?.hasBottomCables ? 38 : 6;
  const plans = [
    { topReserve: topCableExtra + LAYOUT_DUCT_WIDTH_PX + 10, bottomReserve: botCableExtra + LAYOUT_DUCT_WIDTH_PX + 14, interRailPad: 24, withDuct: true },
    { topReserve: topCableExtra + LAYOUT_DUCT_WIDTH_PX + 8, bottomReserve: botCableExtra + LAYOUT_DUCT_WIDTH_PX + 10, interRailPad: 14, withDuct: true },
    { topReserve: options?.hasTopCables ? 38 : 12, bottomReserve: botCableExtra + LAYOUT_DUCT_WIDTH_PX + 10, interRailPad: 12, withDuct: true },
    { topReserve: options?.hasTopCables ? 28 : 12, bottomReserve: options?.hasBottomCables ? 28 : 12, interRailPad: 20, withDuct: false },
  ];
  for (const { topReserve, bottomReserve, interRailPad, withDuct } of plans) {
    const startMin = Math.max(minCenterY, bounds.y + topHalf + topReserve);
    const maxLastCenterY = bounds.bottom - botHalf - bottomReserve;
    const availSpan = maxLastCenterY - startMin;
    if (availSpan <= 0) continue;

    const minGaps: number[] = [];
    let sumMinGaps = 0;
    for (let i = 0; i < railCount - 1; i++) {
      const gap = hOf(i) / 2 + hOf(i + 1) / 2 + (withDuct ? LAYOUT_DUCT_WIDTH_PX + interRailPad : interRailPad);
      minGaps.push(gap);
      sumMinGaps += gap;
    }
    if (availSpan < sumMinGaps) continue;

    const extra = availSpan - sumMinGaps;
    const perGapExtra = Math.min(36, Math.floor(extra / (railCount - 1)));
    const spareAfterGaps = Math.max(0, extra - perGapExtra * (railCount - 1));
    const startY = Math.round(startMin + Math.min(18, spareAfterGaps * 0.2));
    const ys: number[] = [startY];
    for (let i = 0; i < railCount - 1; i++) {
      ys.push(Math.round(ys[i] + minGaps[i] + perGapExtra));
    }
    if (ys[ys.length - 1] <= maxCenterY && ys[0] >= minCenterY) {
      return ys;
    }
  }

  return null;
}

function adaptAndPlaceBusbars(
  busbars: BusbarBlock[],
  wires: WireConnection[],
  bounds: ActivePanelBounds,
  rails: DinRail[],
  components: PanelComponent[],
  ducts: CableDuct[],
  leftBusColumns: 1 | 2,
  adaptiveBusbarSize: boolean
): { busbars: BusbarBlock[]; wires: WireConnection[] } | null {
  if (busbars.length === 0) {
    return { busbars: [], wires };
  }

  const nextWires = wires.map((w) => ({ ...w }));

  const orderWeight = (kind: BusbarBlock['kind']) => {
    switch (kind) {
      case 'N':
        return 0;
      case 'PE':
        return 1;
      case 'L':
      case 'L1':
        return 2;
      case 'L2':
        return 3;
      case 'L3':
        return 4;
      case 'DC24_PLUS':
        return 5;
      case 'DC12_PLUS':
        return 6;
      case 'DC5_PLUS':
        return 7;
      case 'GND_DC':
      case 'DC24_MINUS':
        return 8;
      default:
        return 9;
    }
  };

  const sortedBusbars = [...busbars]
    .map((b) => ({ ...b }))
    .sort((a, b) => orderWeight(a.kind) - orderWeight(b.kind));

  // Adaptively shrink bloated busbar pin counts while keeping all connected pins remapped sequentially
  for (const b of sortedBusbars) {
    const pinIndices = new Set<number>();
    for (const w of nextWires) {
      if (w.fromId === b.id) {
        const m = w.fromTerminal.match(/^pin-(\d+)$/);
        if (m) pinIndices.add(Number(m[1]));
      }
      if (w.toId === b.id) {
        const m = w.toTerminal.match(/^pin-(\d+)$/);
        if (m) pinIndices.add(Number(m[1]));
      }
    }
    const sortedPins = Array.from(pinIndices).sort((a, bIdx) => a - bIdx);
    const pinMap = new Map<string, string>();
    sortedPins.forEach((oldIdx, newIdx) => {
      pinMap.set(`pin-${oldIdx}`, `pin-${newIdx}`);
    });
    for (const w of nextWires) {
      if (w.fromId === b.id && pinMap.has(w.fromTerminal)) {
        w.fromTerminal = pinMap.get(w.fromTerminal)!;
      }
      if (w.toId === b.id && pinMap.has(w.toTerminal)) {
        w.toTerminal = pinMap.get(w.toTerminal)!;
      }
    }

    if (adaptiveBusbarSize) {
      const usedCount = sortedPins.length;
      const desired = Math.max(4, Math.min(28, usedCount + 2));
      b.terminalsCount = desired;
    }
    b.orientation = 'vertical';
  }

  const colXs = leftBusColumns === 2 ? [bounds.x + 8, bounds.x + 39] : [bounds.x + 8];
  const minCenterY = bounds.y + 26;
  const placed: BusbarBlock[] = [];

  for (const b of sortedBusbars) {
    let foundPos: { x: number; y: number; orientation: 'vertical' | 'horizontal'; terminalsCount: number } | null = null;
    const isPhaseOrDcCol =
      b.kind === 'L' ||
      b.kind === 'L1' ||
      b.kind === 'L2' ||
      b.kind === 'L3' ||
      b.kind === 'DC24_PLUS' ||
      b.kind === 'DC12_PLUS' ||
      b.kind === 'DC5_PLUS';
    const preferredCols =
      leftBusColumns === 2 && isPhaseOrDcCol ? [colXs[1], colXs[0]] : colXs;

    // Try vertical columns on the far left (respecting left riser clearance)
    for (const colX of preferredCols) {
      const maxY = bounds.bottom - (b.terminalsCount * 18 + 14);
      for (let tryY = minCenterY; tryY <= maxY; tryY += 8) {
        const probe: BusbarBlock = { ...b, orientation: 'vertical', x: colX, y: tryY };
        if (
          isBusbarPositionValid(
            {
              settings: { panelWidthMm: bounds.widthMm, panelHeightMm: bounds.heightMm },
              rails,
              components,
              ducts,
              busbars: placed,
            },
            probe
          )
        ) {
          foundPos = { x: colX, y: tryY, orientation: 'vertical', terminalsCount: b.terminalsCount };
          break;
        }
      }
      if (foundPos) break;
    }

    // Fallback to antiOverlap's general optimal busbar placement (e.g. bottom horizontal strip if needed)
    if (!foundPos) {
      const opt = findOptimalNewBusbarPlacement(
        {
          settings: { panelWidthMm: bounds.widthMm, panelHeightMm: bounds.heightMm },
          rails,
          components,
          ducts,
          busbars: placed,
        },
        b.kind,
        b.terminalsCount
      );
      if (opt) {
        foundPos = opt;
      } else {
        const res = resolveBusbarPosition(
          {
            settings: { panelWidthMm: bounds.widthMm, panelHeightMm: bounds.heightMm },
            rails,
            components,
            ducts,
            busbars: placed,
          },
          { ...b, orientation: 'vertical', x: colXs[0], y: minCenterY }
        );
        const probe = { ...b, orientation: 'vertical' as const, x: res.x, y: res.y };
        if (
          isBusbarPositionValid(
            {
              settings: { panelWidthMm: bounds.widthMm, panelHeightMm: bounds.heightMm },
              rails,
              components,
              ducts,
              busbars: placed,
            },
            probe
          )
        ) {
          foundPos = { ...probe, orientation: 'vertical' };
        }
      }
    }

    if (!foundPos) {
      return null;
    }

    placed.push({
      ...b,
      orientation: foundPos.orientation,
      x: foundPos.x,
      y: foundPos.y,
      terminalsCount: foundPos.terminalsCount,
    });
  }

  return { busbars: placed, wires: nextWires };
}

export function tryRelayoutToTargetSize(
  project: PanelProject,
  targetWidthMm: number,
  targetHeightMm: number,
  options: RelayoutOptions = {}
): RelayoutAttemptResult {
  const widthMm = Math.max(MIN_PANEL_WIDTH_MM, Math.min(MAX_PANEL_WIDTH_MM, Math.round(targetWidthMm)));
  const heightMm = Math.max(MIN_PANEL_HEIGHT_MM, Math.min(MAX_PANEL_HEIGHT_MM, Math.round(targetHeightMm)));

  const groupSimilar = options.groupSimilar ?? true;
  const adaptiveBusbarSize = options.adaptiveBusbarSize ?? true;
  const baseSettings = {
    ...project.settings,
    panelWidthMm: widthMm,
    panelHeightMm: heightMm,
  };
  const bounds = getActivePanelBounds({
    settings: baseSettings,
    rails: [],
    components: [],
    ducts: [],
    busbars: [],
  });

  const rawDinComps = project.components.filter((c) => !isPanelDoorMounted(c));
  const rawDoorComps = project.components.filter((c) => isPanelDoorMounted(c));
  const orderedComps = (groupSimilar
    ? sortComponentsTopDownGrouped(rawDinComps)
    : [...rawDinComps]
  ).map((c) => ({ ...c }));

  const usedModules = Number(orderedComps.reduce((s, c) => s + c.modules, 0).toFixed(2));
  const emptyMetrics: RelayoutMetrics = {
    widthMm,
    heightMm,
    areaMm2: widthMm * heightMm,
    railsCount: 0,
    modulesPerRail: 0,
    usedModules,
    totalCapacityModules: 0,
    railUtilizationPct: 0,
    emptyBottomMm: heightMm,
    isVertical: heightMm >= widthMm,
    hasFullInterRailDucts: false,
  };

  const hasTopCables = (project.cables || []).some((c) => c.entrySide === 'top');
  const hasBottomCables = (project.cables || []).some((c) => c.entrySide === 'bottom');
  const hasPhaseBusbars = project.busbars.some(
    (b) => b.kind === 'L' || b.kind === 'L1' || b.kind === 'L2' || b.kind === 'L3'
  );

  const rightMargins = widthMm >= 500 ? [62, 15] : [15];
  const basePlans: Array<{ busCols: 1 | 2; railX: number }> = hasPhaseBusbars
    ? [
        { busCols: 2, railX: bounds.x + 136 }, // dual busbar columns: Col 1 (PE, N), Col 2 (L1, L2, L3)
        { busCols: 1, railX: bounds.x + 106 },
        { busCols: 1, railX: bounds.x + 90 },
      ]
    : [
        { busCols: 1, railX: bounds.x + 106 }, // standard 120px left margin (fits 8m in 300mm, 12m in 400mm)
        { busCols: 1, railX: bounds.x + 90 },  // compact 104px left margin (squeezes +0.3..1 module when tight)
        { busCols: 2, railX: bounds.x + 136 }, // dual busbar columns for 3+ tall busbars
      ];
  const columnPlans = basePlans.flatMap((bp) =>
    rightMargins.map((rightMargin) => ({ ...bp, rightMargin }))
  );

  let bestFailReason = `Enclosure ${widthMm}×${heightMm}mm is too small for the current components.`;

  for (const plan of columnPlans) {
    const usableRailWidth = bounds.right - plan.rightMargin - plan.railX;
    const rawModsPerRail = Math.floor(usableRailWidth / LAYOUT_MOD_WIDTH);
    const maxModsPerRail = Math.min(36, rawModsPerRail);
    const modsPerRail =
      typeof options.requestedModulesPerRail === 'number'
        ? Math.min(options.requestedModulesPerRail, maxModsPerRail)
        : maxModsPerRail;

    if (modsPerRail < 4) {
      bestFailReason = `Width ${widthMm}mm cannot host a 4-module DIN rail.`;
      continue;
    }

    const packed = packComponentsAcrossRails(orderedComps, modsPerRail);
    if (!packed) {
      const widest = orderedComps.reduce((m, c) => Math.max(m, c.modules), 0);
      bestFailReason = `Widest device (${widest}m) exceeds ${modsPerRail}m rail width inside ${widthMm}mm.`;
      continue;
    }

    const minNeededRails = Math.max(1, packed.railsNeeded);
    const preferredRails =
      typeof options.requestedRailCount === 'number'
        ? Math.max(minNeededRails, options.requestedRailCount)
        : orderedComps.length === 0
        ? Math.max(2, Math.min(project.rails.length || 2, 2))
        : minNeededRails;

    // Try preferredRails down to minNeededRails so we never reject a valid tight count
    const candidateRailCounts = Array.from(
      new Set([preferredRails, minNeededRails])
    ).filter((cnt) => cnt >= minNeededRails && cnt <= 6);

    for (const rCount of candidateRailCounts) {
      const railHeights = Array.from({ length: rCount }, () => LAYOUT_DEVICE_HEIGHT);
      for (const p of packed.placements) {
        if (p.railIndex < rCount) {
          railHeights[p.railIndex] = Math.max(
            railHeights[p.railIndex],
            getComponentHeightPx(p.comp)
          );
        }
      }
      const yPositions = computeVerticalRailPositions(bounds, rCount, railHeights, {
        hasTopCables,
        hasBottomCables,
      });
      if (!yPositions) {
        bestFailReason = `Height ${heightMm}mm cannot vertically fit ${rCount} DIN rail(s) (${usedModules}m total).`;
        continue;
      }

      const candidateRails: DinRail[] = yPositions.map((yPos, idx) => ({
        id: project.rails[idx]?.id || `rail-${idx + 1}`,
        name: options.railNames?.[idx] || project.rails[idx]?.name || `Rail ${idx + 1}`,
        modulesCapacity: modsPerRail,
        x: plan.railX,
        y: yPos,
      }));

      const placedComps: PanelComponent[] = packed.placements.map((p) => ({
        ...p.comp,
        railId: candidateRails[p.railIndex].id,
        positionMod: p.posMod,
      }));

      // Verify all rails stay inside active bounds (including tall MCCBs)
      if (candidateRails.some((r) => !isRailWithinBounds(r, bounds, placedComps))) {
        bestFailReason = `DIN rail overflows ${widthMm}×${heightMm}mm active bounds.`;
        continue;
      }

      // Build seamless perimeter/inter-rail 3.5cm ducts (including Top Trunking & cable clearances)
      const builtDucts = buildAutoDuctsForRails(candidateRails, true, bounds, placedComps, {
        hasTopCables,
        hasBottomCables,
      }).filter((d) =>
        isDuctPositionValid(
          {
            settings: baseSettings,
            rails: candidateRails,
            components: placedComps,
            ducts: [],
            busbars: [],
          },
          d
        )
      );

      // Ensure no duct overlaps same-orientation ducts
      const cleanDucts: CableDuct[] = [];
      for (const d of builtDucts) {
        if (
          isDuctPositionValid(
            {
              settings: baseSettings,
              rails: candidateRails,
              components: placedComps,
              ducts: cleanDucts,
              busbars: [],
            },
            d
          )
        ) {
          cleanDucts.push(d);
        }
      }

      const busResult = adaptAndPlaceBusbars(
        project.busbars,
        project.wires,
        bounds,
        candidateRails,
        placedComps,
        cleanDucts,
        plan.busCols,
        adaptiveBusbarSize
      );

      if (!busResult) {
        bestFailReason = `Busbars cannot fit cleanly without overlapping ducts/rails in ${widthMm}×${heightMm}mm.`;
        continue;
      }

      const placedDoorComps: PanelComponent[] = rawDoorComps.map((dc, dIdx) => {
        const pos = getDoorMountedComponentPosition(dc, bounds, dIdx);
        return {
          ...dc,
          mountType: 'panel_door',
          mountX: pos.x,
          mountY: pos.y,
        };
      });

      const candidateProject: PanelProject = {
        ...project,
        settings: baseSettings,
        rails: candidateRails,
        components: [...placedComps, ...placedDoorComps],
        ducts: cleanDucts,
        busbars: busResult.busbars,
        combBusbars: [],
        wires: busResult.wires,
      };

      const overflows = checkPanelBoundaryOverflows(candidateProject);
      if (overflows.length > 0) {
        bestFailReason = overflows[0].reason;
        continue;
      }

      const lastRailH = getRailHeightForComponents(
        candidateRails[candidateRails.length - 1].id,
        placedComps
      );
      const lastBottomPx = candidateRails[candidateRails.length - 1].y + lastRailH / 2;
      const emptyBottomMm = Math.max(0, Math.round((bounds.bottom - lastBottomPx) / PANEL_PX_PER_MM));
      const totalCap = candidateRails.reduce((s, r) => s + r.modulesCapacity, 0);
      const railUtilizationPct = totalCap > 0 ? Math.round((usedModules / totalCap) * 100) : 0;
      const interRailCount = cleanDucts.filter((d) => d.label.startsWith('Inter-Rail')).length;
      const hasFullInterRailDucts =
        candidateRails.length <= 1 || interRailCount >= candidateRails.length - 1;

      return {
        fits: true,
        project: candidateProject,
        metrics: {
          widthMm,
          heightMm,
          areaMm2: widthMm * heightMm,
          railsCount: candidateRails.length,
          modulesPerRail: modsPerRail,
          usedModules,
          totalCapacityModules: totalCap,
          railUtilizationPct,
          emptyBottomMm,
          isVertical: heightMm >= widthMm,
          hasFullInterRailDucts,
        },
      };
    }
  }

  return {
    fits: false,
    project,
    metrics: emptyMetrics,
    reason: bestFailReason,
  };
}

export function findOptimalPanelDimensions(
  project: PanelProject,
  options?: {
    preferVertical?: boolean;
    keepSpareCapacityPct?: number;
    groupSimilar?: boolean;
  }
): OptimalPanelSizeResult {
  const preferVertical = options?.preferVertical ?? true;
  const minSparePct = Math.max(0, Math.min(40, options?.keepSpareCapacityPct ?? 0));
  const curDims = getPanelDimensionsMm(project);

  // Deduplicate standard candidates (include current enclosure size too as baseline comparison)
  const candidates: Array<{ widthMm: number; heightMm: number }> = [
    ...STANDARD_ENCLOSURE_SIZES.map((s) => ({ widthMm: s.widthMm, heightMm: s.heightMm })),
  ];
  if (!candidates.some((c) => c.widthMm === curDims.widthMm && c.heightMm === curDims.heightMm)) {
    candidates.push({ widthMm: curDims.widthMm, heightMm: curDims.heightMm });
  }

  // Sort candidates by area ascending, then vertical orientation preference
  candidates.sort((a, b) => {
    const areaDiff = a.widthMm * a.heightMm - b.widthMm * b.heightMm;
    if (areaDiff !== 0) return areaDiff;
    const aVert = a.heightMm >= a.widthMm ? 0 : 1;
    const bVert = b.heightMm >= b.widthMm ? 0 : 1;
    return preferVertical ? aVert - bVert : bVert - aVert;
  });

  const testedCandidates: OptimalPanelSizeResult['testedCandidates'] = [];
  const validResults: RelayoutAttemptResult[] = [];

  for (const cand of candidates) {
    const res = tryRelayoutToTargetSize(project, cand.widthMm, cand.heightMm, {
      groupSimilar: options?.groupSimilar ?? true,
      adaptiveBusbarSize: true,
    });
    testedCandidates.push({
      widthMm: cand.widthMm,
      heightMm: cand.heightMm,
      fits: res.fits,
      railsCount: res.metrics.railsCount,
      modulesPerRail: res.metrics.modulesPerRail,
      railUtilizationPct: res.metrics.railUtilizationPct,
      reason: res.reason,
    });
    if (res.fits) {
      validResults.push(res);
    }
  }

  // Fallback synthetic search if project exceeds even 1000×1200mm standard cabinets
  if (validResults.length === 0) {
    for (let h = 800; h <= MAX_PANEL_HEIGHT_MM; h += 100) {
      for (let w = 800; w <= MAX_PANEL_WIDTH_MM; w += 100) {
        const res = tryRelayoutToTargetSize(project, w, h, {
          groupSimilar: options?.groupSimilar ?? true,
          adaptiveBusbarSize: true,
        });
        testedCandidates.push({
          widthMm: w,
          heightMm: h,
          fits: res.fits,
          railsCount: res.metrics.railsCount,
          modulesPerRail: res.metrics.modulesPerRail,
          railUtilizationPct: res.metrics.railUtilizationPct,
          reason: res.reason,
        });
        if (res.fits) {
          validResults.push(res);
          break;
        }
      }
      if (validResults.length > 0) break;
    }
  }

  if (validResults.length === 0) {
    return { best: null, testedCandidates };
  }

  // Filter for requested spare capacity if achievable; otherwise allow tightest fit
  const withSpare =
    minSparePct > 0
      ? validResults.filter((r) => 100 - r.metrics.railUtilizationPct >= minSparePct)
      : validResults;
  const pool = withSpare.length > 0 ? withSpare : validResults;

  // Score candidates: smallest enclosure area wins, tie-broken cleanly by vertical proportion and rail efficiency
  pool.sort((a, b) => {
    const scoreOf = (r: RelayoutAttemptResult) => {
      let score = r.metrics.areaMm2;
      if (preferVertical && !r.metrics.isVertical) {
        score += 35000; // Prefer standard vertical enclosures over landscape equivalents of same area
      }
      if (!preferVertical && r.metrics.isVertical) {
        score += 35000;
      }
      if (!r.metrics.hasFullInterRailDucts) {
        score += 90000; // Prefer standard sizes that leave clean vertical room for Inter-Rail 3.5cm ducts
      }
      // Slight preference for higher rail utilization (less wasted empty space)
      score -= r.metrics.railUtilizationPct * 120;
      return score;
    };
    return scoreOf(a) - scoreOf(b);
  });

  return {
    best: pool[0],
    testedCandidates,
  };
}
