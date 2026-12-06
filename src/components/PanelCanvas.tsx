import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Columns3, Flag, Maximize2, Minus, Plus, Route, Wrench, Zap } from 'lucide-react';
import {
  clampDoorMountedPosition,
  DOOR_PANEL_GAP_PX,
  DOOR_PANEL_WIDTH_PX,
  DOOR_PILOT_SIZE_PX,
  findNearestFreeSlotOnRail,
  getActivePanelBounds,
  getBusbarRect,
  getCatalogItemHeightPx,
  getComponentHeightPx,
  getComponentRect,
  getDoorMountedComponentPosition,
  getDoorMountedRect,
  getDuctRect,
  getRailHeightForComponents,
  isPanelDoorMounted,
  rectsOverlap,
  type ActivePanelBounds,
  type CanvasSelection,
  type SelectionDragSnapshot,
} from '../engine/antiOverlap.ts';
import { getTerminalLocalCoords, getTerminalsForComponent } from '../engine/electricalSolver.ts';
import {
  clampCablePosition,
  FIELD_CABLE_SPECS,
  getCableCoreTerminals,
  getCableGlandWidthPx,
  getCableTerminalCoords,
  getFieldCableSheathWidthPx,
} from '../engine/cables.ts';
import {
  getBusbarKindSpec,
  isDoorExternalWire,
  isExternalWire,
} from '../engine/smartWiring.ts';
import { isIssueAutoFixable } from '../engine/panelAutoFix.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  DinRail,
  PanelCable,
  PanelProject,
  SimulationResult,
  TerminalDef,
  WireConnection,
  WireType,
} from '../types/panel.ts';
import { DEVICE_HEIGHT, DinComponentSvg, MOD_WIDTH } from './DinComponentSvg.tsx';

const RAIL_LEFT_X = 95;
const DUCT_WIDTH_PX = 42; // 3.5cm (35mm) PVC slotted wiring duct at panel scale

interface PanelCanvasProps {
  project: PanelProject;
  simulation: SimulationResult;
  activeTool: 'select' | 'pan' | 'wire';
  pendingPlaceCatalogItem: CatalogItem | null;
  selectedComponentId: string | null;
  selectedWireId: string | null;
  selectedBusbarId: string | null;
  selectedDuctId: string | null;
  selectedRailId: string | null;
  selectedCableId: string | null;
  multiSelection: CanvasSelection;
  showIkOverlay: boolean;
  showCoOverlay: boolean;
  diagnosticsOpen: boolean;
  onToggleDiagnostics: () => void;
  onAutoRoute: () => void;
  onAutoFix: (issueId?: string) => void;
  onSelectComponent: (id: string | null) => void;
  onSelectWire: (id: string | null) => void;
  onSelectBusbar: (id: string | null) => void;
  onSelectDuct: (id: string | null) => void;
  onSelectRail: (id: string | null) => void;
  onSelectCable: (id: string | null) => void;
  onSetMultiSelection: (next: CanvasSelection) => void;
  onMoveSelectionGroup: (
    selection: CanvasSelection,
    snapshot: SelectionDragSnapshot,
    dxPx: number,
    dyPx: number
  ) => void;
  onPlaceCatalogItem: (item: CatalogItem, railId: string, posMod: number, pt?: { x: number; y: number }) => void;
  onMoveComponent: (id: string, railId: string, posMod: number, doorPos?: { mountX: number; mountY: number }) => void;
  onMoveBusbar: (id: string, x: number, y: number) => void;
  onMoveDuct: (id: string, x: number, y: number) => void;
  onResizeDuct: (id: string, x: number, y: number, lengthPx: number, edge: 'start' | 'end') => void;
  onMoveRail: (id: string, x: number, y: number) => void;
  onResizeRail: (id: string, modulesCapacity: number) => void;
  onMoveCable: (id: string, x: number, entrySide?: 'top' | 'bottom') => void;
  onToggleBreaker: (id: string) => void;
  onTestRcd: (id: string) => void;
  onCreateWire: (wire: Omit<WireConnection, 'id'>) => void;
  onUpdateWire: (id: string, patch: Partial<WireConnection>) => void;
  onDeleteWire: (id: string) => void;
}

const EMPTY_MULTI_SELECTION: CanvasSelection = {
  components: [],
  rails: [],
  ducts: [],
  busbars: [],
};

const WIRE_COLORS: Record<WireType, string> = {
  L1: '#8B5A2B',
  L2: '#1E293B',
  L3: '#64748B',
  N: '#3B82F6',
  PE: '#22C55E',
  DC24: '#EF4444',
  DC12: '#EA580C',
  DC5: '#7C3AED',
  DC0: '#334155',
  SIGNAL: '#F59E0B',
};

function getWireStrokeWidth(mm2?: number): number {
  const a = mm2 ?? 2.5;
  if (a <= 0.75) return 1.75;
  if (a <= 1.5) return 2.0;
  if (a <= 2.5) return 2.1;
  if (a <= 4) return 2.8;
  if (a <= 6) return 3.6;
  if (a <= 10) return 4.9;
  if (a <= 16) return 6.4;
  if (a <= 25) return 8.2;
  if (a <= 35) return 9.8;
  if (a <= 50) return 11.2;
  if (a <= 70) return 12.1;
  return 12.6; // 95-120mm² main feeder = 6x standard 2.1px wire
}

interface EndpointCoord {
  x: number;
  y: number;
  side: 'top' | 'bottom';
  exitDir: 'up' | 'down' | 'left' | 'right';
  tier?: 0 | 1;
}

function getTerminalCoords(
  project: PanelProject,
  entityId: string,
  terminalId: string
): EndpointCoord | null {
  const comp = project.components.find((c) => c.id === entityId);
  if (comp) {
    const terms = getTerminalsForComponent(comp);
    const term = terms.find((t) => t.id === terminalId);
    if (!term) return null;
    const compH = getComponentHeightPx(comp);
    const { cx, cy } = getTerminalLocalCoords(term, terms, compH, MOD_WIDTH);
    if (isPanelDoorMounted(comp)) {
      const bounds = getActivePanelBounds(project);
      const pos = getDoorMountedComponentPosition(comp, bounds);
      return {
        x: pos.x + cx,
        y: pos.y + cy,
        side: term.side,
        exitDir: term.side === 'top' ? 'up' : 'down',
        tier: term.tier,
      };
    }
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) return null;
    const devTopY = rail.y - compH / 2;
    const railX = rail.x ?? RAIL_LEFT_X;
    return {
      x: railX + comp.positionMod * MOD_WIDTH + cx,
      y: devTopY + cy,
      side: term.side,
      exitDir: term.side === 'top' ? 'up' : 'down',
      tier: term.tier,
    };
  }
  const bus = project.busbars.find((b) => b.id === entityId);
  if (bus) {
    const idx = Number(terminalId.replace('pin-', '')) || 0;
    const clampedIdx = Math.max(0, Math.min(bus.terminalsCount - 1, idx));
    const isVertical = bus.orientation ? bus.orientation === 'vertical' : bus.kind === 'PE';
    const ducts = project.ducts || [];

    if (isVertical) {
      const px = bus.x + 11;
      const py = bus.y + 14 + clampedIdx * 18;
      const vDucts = ducts.filter((d) => d.orientation === 'vertical');
      const nearestV =
        vDucts.length > 0
          ? vDucts.reduce((best, curr) =>
              Math.abs(curr.x + DUCT_WIDTH_PX / 2 - px) < Math.abs(best.x + DUCT_WIDTH_PX / 2 - px) ? curr : best
            )
          : null;
      const exitDir: 'left' | 'right' = nearestV && nearestV.x + DUCT_WIDTH_PX / 2 >= px ? 'right' : 'left';
      return {
        x: px,
        y: py,
        side: 'top',
        exitDir,
      };
    }

    const px = bus.x + 14 + clampedIdx * 18;
    const py = bus.y + 11;
    const firstRailY = project.rails[0]?.y ?? 186;
    const isAbovePanel = py < firstRailY - DEVICE_HEIGHT / 2;
    return {
      x: px,
      y: py,
      side: isAbovePanel ? 'bottom' : 'top',
      exitDir: isAbovePanel ? 'down' : 'up',
    };
  }
  const cable = (project.cables || []).find((c) => c.id === entityId);
  if (cable) {
    return getCableTerminalCoords(project, cable, terminalId);
  }
  return null;
}

function snapToDuctSlotX(x: number, duct: CableDuct): number {
  const rel = x - duct.x - 14;
  const snapped = duct.x + 14 + Math.round(rel / 14) * 14;
  return Math.max(duct.x + 14, Math.min(duct.x + duct.lengthPx - 14, snapped));
}

type BoxRect = { x: number; y: number; w: number; h: number };

function segmentHitsComponentRects(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rects: BoxRect[]
): boolean {
  if (rects.length === 0) return false;
  const minX = Math.min(ax, bx);
  const maxX = Math.max(ax, bx);
  const minY = Math.min(ay, by);
  const maxY = Math.max(ay, by);
  const isHorizontal = Math.abs(ay - by) < 0.6;
  const isVertical = Math.abs(ax - bx) < 0.6;

  for (const r of rects) {
    const innerLeft = r.x + 3;
    const innerRight = r.x + r.w - 3;
    if (innerRight <= innerLeft) continue;

    if (isHorizontal) {
      if (ay > r.y + 3 && ay < r.y + r.h - 3 && maxX > innerLeft && minX < innerRight) {
        return true;
      }
    } else if (isVertical) {
      // Allow wire entry into top/bottom terminal screw pockets, forbid crossing middle faceplate/body
      const bodyTop = r.y + 26;
      const bodyBot = r.y + r.h - 26;
      if (ax > innerLeft && ax < innerRight && maxY > bodyTop && minY < bodyBot) {
        return true;
      }
    } else {
      if (maxX > innerLeft && minX < innerRight && maxY > r.y + 6 && minY < r.y + r.h - 6) {
        return true;
      }
    }
  }
  return false;
}

function findDirectionalHorizontalDuct(
  pt: { x: number; y: number; exitDir: 'up' | 'down' | 'left' | 'right' },
  ducts: CableDuct[],
  componentRects: BoxRect[] = []
): CableDuct | null {
  if (pt.exitDir !== 'up' && pt.exitDir !== 'down') return null;
  const hDucts = ducts.filter(
    (d) =>
      d.orientation === 'horizontal' &&
      pt.x >= d.x - 24 &&
      pt.x <= d.x + d.lengthPx + 24
  );
  if (hDucts.length === 0) return null;

  // Strictly match the side the terminal faces AND verify the vertical drop never crosses any component body
  const directional = hDucts.filter((d) => {
    const midY = d.y + DUCT_WIDTH_PX / 2;
    const correctSide = pt.exitDir === 'up' ? midY <= pt.y + 8 : midY >= pt.y - 8;
    if (!correctSide) return false;
    return !segmentHitsComponentRects(pt.x, pt.y, pt.x, midY, componentRects);
  });

  if (directional.length === 0) return null;
  return directional.reduce((best, curr) => {
    const bestDist = Math.abs(best.y + DUCT_WIDTH_PX / 2 - pt.y);
    const currDist = Math.abs(curr.y + DUCT_WIDTH_PX / 2 - pt.y);
    return currDist < bestDist ? curr : best;
  });
}

function findClearHorizontalLaneY(
  pt: { x: number; y: number; exitDir: 'up' | 'down' | 'left' | 'right'; tier?: 0 | 1 },
  targetX: number,
  wireIndex: number,
  componentRects: BoxRect[],
  bounds?: ActivePanelBounds
): number {
  const dir = pt.exitDir;
  if (dir === 'left' || dir === 'right') return pt.y;
  const minY = bounds ? bounds.y + 8 : 16;
  const maxY = bounds ? bounds.bottom - 8 : 1200;
  const baseOffset = (pt.tier === 1 ? 26 : 14) + (wireIndex % 4) * 3.5;
  const sign = dir === 'up' ? -1 : 1;

  for (let extra = 0; extra <= 48; extra += 6) {
    const candY = Math.max(minY, Math.min(maxY, pt.y + sign * (baseOffset + extra)));
    if (
      !segmentHitsComponentRects(pt.x, pt.y, pt.x, candY, componentRects) &&
      !segmentHitsComponentRects(pt.x, candY, targetX, candY, componentRects)
    ) {
      return candY;
    }
  }
  return Math.max(minY, Math.min(maxY, pt.y + sign * baseOffset));
}

function findNearestVerticalDuct(x1: number, x2: number, ducts: CableDuct[]): CableDuct | null {
  const vDucts = ducts.filter((d) => d.orientation === 'vertical');
  if (vDucts.length === 0) return null;
  const avgX = (x1 + x2) / 2;
  return vDucts.reduce((best, curr) => {
    const bDist = Math.abs(best.x + DUCT_WIDTH_PX / 2 - avgX);
    const cDist = Math.abs(curr.x + DUCT_WIDTH_PX / 2 - avgX);
    return cDist < bDist ? curr : best;
  });
}

function clampWirePoint(
  pt: { x: number; y: number },
  bounds?: ActivePanelBounds
): { x: number; y: number } {
  if (!bounds) return pt;
  const minX = bounds.x + 6;
  const maxX = Math.max(minX, bounds.right - 6);
  const minY = bounds.y + 6;
  const maxY = Math.max(minY, bounds.bottom - 6);
  return {
    x: Math.max(minX, Math.min(maxX, pt.x)),
    y: Math.max(minY, Math.min(maxY, pt.y)),
  };
}

function isPointOutsideBounds(
  pt: { x: number; y: number },
  bounds?: ActivePanelBounds
): boolean {
  if (!bounds) return false;
  return (
    pt.x < bounds.x - 4 ||
    pt.x > bounds.right + 4 ||
    pt.y < bounds.y - 4 ||
    pt.y > bounds.bottom + 4
  );
}

interface ExternalDoorRouteResult {
  pathD: string;
  grommetPt?: { x: number; y: number; side: 'left' | 'right' | 'top' | 'bottom' };
}

function findBestHorizontalDuctForSpan(
  yRef: number,
  x1: number,
  x2: number,
  ducts: CableDuct[],
  componentRects: BoxRect[] = []
): CableDuct | null {
  const hDucts = ducts.filter((d) => d.orientation === 'horizontal');
  if (hDucts.length === 0) return null;
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const spanning = hDucts.filter(
    (d) => d.x - 36 <= minX && d.x + d.lengthPx + 36 >= maxX
  );
  const pool = spanning.length > 0 ? spanning : hDucts;
  return pool.reduce((best, curr) => {
    const bMidY = best.y + DUCT_WIDTH_PX / 2;
    const cMidY = curr.y + DUCT_WIDTH_PX / 2;
    const bHits = segmentHitsComponentRects(x1, yRef, x1, bMidY, componentRects) ? 1 : 0;
    const cHits = segmentHitsComponentRects(x1, yRef, x1, cMidY, componentRects) ? 1 : 0;
    if (bHits !== cHits) return cHits < bHits ? curr : best;
    return Math.abs(cMidY - yRef) < Math.abs(bMidY - yRef) ? curr : best;
  });
}

function computeExternalDoorWireRoute(
  p1: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right'; tier?: 0 | 1 },
  p2: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right'; tier?: 0 | 1 },
  wireIndex: number,
  ducts: CableDuct[] = [],
  bounds?: ActivePanelBounds,
  componentRects: BoxRect[] = []
): ExternalDoorRouteResult {
  const r = 7;
  const dir1 = p1.exitDir ?? (p1.side === 'bottom' ? 'down' : 'up');
  const dir2 = p2.exitDir ?? (p2.side === 'bottom' ? 'down' : 'up');
  const p1Out = isPointOutsideBounds(p1, bounds);
  const p2Out = isPointOutsideBounds(p2, bounds);

  // Case 1: Both endpoints are already outside the enclosure (e.g. door-to-door jumper)
  if ((p1Out && p2Out) || !bounds) {
    const off1 = p1.y + (dir1 === 'down' ? 14 + (wireIndex % 3) * 3 : -14 - (wireIndex % 3) * 3);
    const off2 = p2.y + (dir2 === 'down' ? 14 + (wireIndex % 3) * 3 : -14 - (wireIndex % 3) * 3);
    const pts: Array<{ x: number; y: number }> = [{ x: p1.x, y: p1.y }];
    if (Math.abs(p1.x - p2.x) <= 2 && dir1 !== dir2) {
      pts.push({ x: p2.x, y: p2.y });
    } else if (Math.abs(off1 - off2) <= 4) {
      pts.push({ x: p1.x, y: off1 });
      pts.push({ x: p2.x, y: off1 });
      pts.push({ x: p2.x, y: p2.y });
    } else {
      const corridorX = Math.max(p1.x, p2.x) + 32 + (wireIndex % 4) * 4;
      pts.push({ x: p1.x, y: off1 });
      pts.push({ x: corridorX, y: off1 });
      pts.push({ x: corridorX, y: off2 });
      pts.push({ x: p2.x, y: off2 });
      pts.push({ x: p2.x, y: p2.y });
    }
    return { pathD: roundSmoothPoints(pts, r) };
  }

  // Case 2: One endpoint is internal (pInt) and one endpoint is external on the Panel Door (pExt)
  const reverse = p1Out && !p2Out;
  const pInt = reverse ? p2 : p1;
  const pExt = reverse ? p1 : p2;
  const dirInt = reverse ? dir2 : dir1;
  const dirExt = reverse ? dir1 : dir2;

  // Choose nearest enclosure wall toward pExt
  let wallSide: 'left' | 'right' | 'top' | 'bottom' = 'right';
  if (pExt.x >= bounds.right && pExt.y >= -48 && pExt.y <= bounds.heightPx + 48) {
    wallSide = 'right';
  } else if (pExt.x <= bounds.x && pExt.y >= -48 && pExt.y <= bounds.heightPx + 48) {
    wallSide = 'left';
  } else if (pExt.y <= bounds.y) {
    wallSide = 'top';
  } else if (pExt.y >= bounds.bottom) {
    wallSide = 'bottom';
  } else {
    const dists: Array<{ side: 'left' | 'right' | 'top' | 'bottom'; d: number }> = [
      { side: 'right', d: Math.abs(pExt.x - bounds.widthPx) },
      { side: 'left', d: Math.abs(pExt.x - 0) },
      { side: 'top', d: Math.abs(pExt.y - 0) },
      { side: 'bottom', d: Math.abs(pExt.y - bounds.heightPx) },
    ];
    dists.sort((a, b) => a.d - b.d);
    wallSide = dists[0].side;
  }

  const pts: Array<{ x: number; y: number }> = [{ x: pInt.x, y: pInt.y }];
  let grommetPt: { x: number; y: number; side: 'left' | 'right' | 'top' | 'bottom' };

  if (wallSide === 'right' || wallSide === 'left') {
    const isRight = wallSide === 'right';
    const wallX = isRight ? bounds.widthPx : 0;
    const vDucts = ducts.filter((d) => d.orientation === 'vertical');
    const edgeVDuct =
      vDucts.length > 0
        ? vDucts.reduce((best, curr) => {
            const bestDist = Math.abs((best.x + DUCT_WIDTH_PX / 2) - (isRight ? bounds.right : bounds.x));
            const currDist = Math.abs((curr.x + DUCT_WIDTH_PX / 2) - (isRight ? bounds.right : bounds.x));
            return currDist < bestDist ? curr : best;
          })
        : null;
    const useEdgeDuct =
      edgeVDuct &&
      (isRight
        ? edgeVDuct.x + DUCT_WIDTH_PX / 2 >= bounds.right - 96
        : edgeVDuct.x + DUCT_WIDTH_PX / 2 <= bounds.x + 96);
    const defaultRiserX = isRight
      ? bounds.right - 10 - (wireIndex % 4) * 3.5
      : bounds.x + 10 + (wireIndex % 4) * 3.5;
    let riserX = useEdgeDuct
      ? edgeVDuct.x + 9 + (wireIndex % 6) * 4.5
      : defaultRiserX;
    riserX = Math.max(bounds.x + 8, Math.min(bounds.right - 8, riserX));

    const grommetY = Math.round(
      Math.max(bounds.y + 20, Math.min(bounds.bottom - 20, pExt.y + ((wireIndex % 5) - 2) * 3))
    );
    grommetPt = { x: wallX, y: grommetY, side: wallSide };

    const nearVDuct = findNearestVerticalDuct(pInt.x, pInt.x, ducts);
    const nearVDuctX = nearVDuct
      ? clampWirePoint({ x: nearVDuct.x + 9 + (wireIndex % 6) * 4.5, y: pInt.y }, bounds).x
      : dirInt === 'right'
      ? Math.min(bounds.right - 10, pInt.x + 28)
      : dirInt === 'left'
      ? Math.max(bounds.x + 10, pInt.x - 28)
      : riserX;

    const dInt = findDirectionalHorizontalDuct(
      { x: pInt.x, y: pInt.y, exitDir: dirInt },
      ducts,
      componentRects
    );

    let riserEntryY = pInt.y;

    // Internal duct routing -> exit-side vertical riser
    if (dirInt === 'left' || dirInt === 'right') {
      // Side-facing internal terminals (e.g. vertical PE/N/L1 busbars) must enter nearest vertical duct first,
      // then travel via nearest horizontal trunking duct to the door-side riser rather than crossing open rails.
      const alreadyAtExitRiser =
        nearVDuct &&
        ((useEdgeDuct && edgeVDuct && nearVDuct.id === edgeVDuct.id) ||
          Math.abs(nearVDuctX - riserX) <= DUCT_WIDTH_PX);

      if (alreadyAtExitRiser) {
        riserEntryY = clampWirePoint({ x: riserX, y: pInt.y }, bounds).y;
        pts.push({ x: riserX, y: riserEntryY });
      } else {
        pts.push(clampWirePoint({ x: nearVDuctX, y: pInt.y }, bounds));
        const bestHDuct = findBestHorizontalDuctForSpan(
          pInt.y,
          nearVDuctX,
          riserX,
          ducts,
          componentRects
        );
        if (bestHDuct) {
          const hLaneY = clampWirePoint(
            { x: nearVDuctX, y: bestHDuct.y + 9 + (wireIndex % 6) * 4.5 },
            bounds
          ).y;
          pts.push({ x: nearVDuctX, y: hLaneY });
          riserEntryY = hLaneY;
        } else {
          const topCorrY = bounds.y + 10 + (wireIndex % 4) * 3.5;
          const botCorrY = bounds.bottom - 10 - (wireIndex % 4) * 3.5;
          const corrY = Math.abs(pInt.y - topCorrY) <= Math.abs(pInt.y - botCorrY) ? topCorrY : botCorrY;
          pts.push({ x: nearVDuctX, y: corrY });
          riserEntryY = corrY;
        }
      }
    } else if (dInt) {
      const laneYInt = Math.max(
        bounds.y + 8,
        Math.min(bounds.bottom - 8, dInt.y + 9 + (wireIndex % 6) * 4.5)
      );
      const slotX = snapToDuctSlotX(pInt.x, dInt);
      const clear = pInt.tier === 1 ? 28 : 18;
      const stepY = pInt.y + (dirInt === 'up' ? -clear : clear);
      if (Math.abs(slotX - pInt.x) > 1 && !segmentHitsComponentRects(pInt.x, stepY, slotX, stepY, componentRects)) {
        pts.push(clampWirePoint({ x: pInt.x, y: stepY }, bounds));
        pts.push(clampWirePoint({ x: slotX, y: stepY }, bounds));
        pts.push(clampWirePoint({ x: slotX, y: laneYInt }, bounds));
      } else {
        pts.push(clampWirePoint({ x: pInt.x, y: laneYInt }, bounds));
      }

      const ductReachesRiser = riserX >= dInt.x - 24 && riserX <= dInt.x + dInt.lengthPx + 24;
      if (ductReachesRiser) {
        riserEntryY = laneYInt;
      } else {
        const connectorV = findNearestVerticalDuct(dInt.x + dInt.lengthPx / 2, nearVDuctX, ducts);
        const connX = connectorV
          ? clampWirePoint({ x: connectorV.x + 9 + (wireIndex % 6) * 4.5, y: laneYInt }, bounds).x
          : nearVDuctX;
        const bestHDuct = findBestHorizontalDuctForSpan(laneYInt, connX, riserX, ducts, componentRects);
        if (bestHDuct && bestHDuct.id !== dInt.id) {
          const hLaneY = clampWirePoint(
            { x: connX, y: bestHDuct.y + 9 + (wireIndex % 6) * 4.5 },
            bounds
          ).y;
          pts.push({ x: connX, y: laneYInt });
          pts.push({ x: connX, y: hLaneY });
          riserEntryY = hLaneY;
        } else {
          riserEntryY = laneYInt;
        }
      }
    } else {
      const laneYInt = findClearHorizontalLaneY(
        { x: pInt.x, y: pInt.y, exitDir: dirInt, tier: pInt.tier },
        riserX,
        wireIndex,
        componentRects,
        bounds
      );
      pts.push(clampWirePoint({ x: pInt.x, y: laneYInt }, bounds));
      const directBlocked = segmentHitsComponentRects(pInt.x, laneYInt, riserX, laneYInt, componentRects);
      const bestHDuct = findBestHorizontalDuctForSpan(laneYInt, nearVDuctX, riserX, ducts, componentRects);
      if (directBlocked && nearVDuct && bestHDuct) {
        const hLaneY = clampWirePoint(
          { x: nearVDuctX, y: bestHDuct.y + 9 + (wireIndex % 6) * 4.5 },
          bounds
        ).y;
        pts.push({ x: nearVDuctX, y: laneYInt });
        pts.push({ x: nearVDuctX, y: hLaneY });
        riserEntryY = hLaneY;
      } else {
        riserEntryY = laneYInt;
      }
    }

    if (segmentHitsComponentRects(riserX, riserEntryY, riserX, grommetY, componentRects)) {
      const fallbackEdge = isRight ? bounds.right - 8 : bounds.x + 8;
      if (!segmentHitsComponentRects(fallbackEdge, riserEntryY, fallbackEdge, grommetY, componentRects)) {
        riserX = fallbackEdge;
      }
    }

    pts.push(clampWirePoint({ x: riserX, y: riserEntryY }, bounds));
    pts.push(clampWirePoint({ x: riserX, y: grommetY }, bounds));
    pts.push({ x: wallX, y: grommetY });

    // Exterior door harness run (NEVER clamped inside bounds, avoids crossing lens)
    const extCorridorX = isRight
      ? wallX + 7 + (wireIndex % 4) * 2.5
      : wallX - 7 - (wireIndex % 4) * 2.5;
    const extApproachY =
      dirExt === 'down'
        ? pExt.y + 13 + (wireIndex % 3) * 3
        : pExt.y - 13 - (wireIndex % 3) * 3;
    pts.push({ x: extCorridorX, y: grommetY });
    pts.push({ x: extCorridorX, y: extApproachY });
    pts.push({ x: pExt.x, y: extApproachY });
    pts.push({ x: pExt.x, y: pExt.y });
  } else {
    // Top / Bottom exterior mount
    const isTop = wallSide === 'top';
    const wallY = isTop ? 0 : bounds.heightPx;
    const hDucts = ducts.filter((d) => d.orientation === 'horizontal');
    const edgeHDuct =
      hDucts.length > 0
        ? hDucts.reduce((best, curr) => {
            const bestDist = Math.abs((best.y + DUCT_WIDTH_PX / 2) - (isTop ? bounds.y : bounds.bottom));
            const currDist = Math.abs((curr.y + DUCT_WIDTH_PX / 2) - (isTop ? bounds.y : bounds.bottom));
            return currDist < bestDist ? curr : best;
          })
        : null;
    const dInt = findDirectionalHorizontalDuct(
      { x: pInt.x, y: pInt.y, exitDir: dirInt },
      ducts,
      componentRects
    );
    const laneYInt = dInt
      ? Math.max(bounds.y + 8, Math.min(bounds.bottom - 8, dInt.y + 9 + (wireIndex % 6) * 4.5))
      : findClearHorizontalLaneY(
          { x: pInt.x, y: pInt.y, exitDir: dirInt, tier: pInt.tier },
          pExt.x,
          wireIndex,
          componentRects,
          bounds
        );
    const vDuct =
      dirInt === 'left' || dirInt === 'right'
        ? findNearestVerticalDuct(pInt.x, pInt.x, ducts)
        : findNearestVerticalDuct(pInt.x, pExt.x, ducts);
    let riserX = vDuct ? vDuct.x + 9 + (wireIndex % 6) * 4.5 : pInt.x;
    riserX = Math.max(bounds.x + 10, Math.min(bounds.right - 10, riserX));
    const exitLaneY = edgeHDuct
      ? edgeHDuct.y + 9 + (wireIndex % 5) * 4
      : isTop
      ? bounds.y + 10
      : bounds.bottom - 10;
    const grommetX = Math.round(
      Math.max(bounds.x + 24, Math.min(bounds.right - 24, pExt.x + ((wireIndex % 5) - 2) * 3))
    );
    grommetPt = { x: grommetX, y: wallY, side: wallSide };

    if (dirInt === 'left' || dirInt === 'right') {
      pts.push(clampWirePoint({ x: riserX, y: pInt.y }, bounds));
    } else if (dInt) {
      const slotX = snapToDuctSlotX(pInt.x, dInt);
      const clear = pInt.tier === 1 ? 28 : 18;
      const stepY = pInt.y + (dirInt === 'up' ? -clear : clear);
      if (Math.abs(slotX - pInt.x) > 1 && !segmentHitsComponentRects(pInt.x, stepY, slotX, stepY, componentRects)) {
        pts.push(clampWirePoint({ x: pInt.x, y: stepY }, bounds));
        pts.push(clampWirePoint({ x: slotX, y: stepY }, bounds));
        pts.push(clampWirePoint({ x: slotX, y: laneYInt }, bounds));
      } else {
        pts.push(clampWirePoint({ x: pInt.x, y: laneYInt }, bounds));
      }
      pts.push(clampWirePoint({ x: riserX, y: laneYInt }, bounds));
    } else {
      pts.push(clampWirePoint({ x: pInt.x, y: laneYInt }, bounds));
      pts.push(clampWirePoint({ x: riserX, y: laneYInt }, bounds));
    }
    pts.push(clampWirePoint({ x: riserX, y: exitLaneY }, bounds));
    pts.push(clampWirePoint({ x: grommetX, y: exitLaneY }, bounds));
    pts.push({ x: grommetX, y: wallY });

    const extCorridorY = isTop
      ? wallY - 10 - (wireIndex % 4) * 3
      : wallY + 10 + (wireIndex % 4) * 3;
    const extApproachY =
      dirExt === 'down'
        ? pExt.y + 13 + (wireIndex % 3) * 3
        : pExt.y - 13 - (wireIndex % 3) * 3;
    pts.push({ x: grommetX, y: extCorridorY });
    pts.push({ x: pExt.x, y: extCorridorY });
    if (Math.abs(extApproachY - extCorridorY) > 2) {
      pts.push({ x: pExt.x + (pExt.x >= grommetX ? 28 : -28), y: extCorridorY });
      pts.push({ x: pExt.x + (pExt.x >= grommetX ? 28 : -28), y: extApproachY });
      pts.push({ x: pExt.x, y: extApproachY });
    }
    pts.push({ x: pExt.x, y: pExt.y });
  }

  const ordered = reverse ? [...pts].reverse() : pts;
  return { pathD: roundSmoothPoints(ordered, r), grommetPt };
}

function buildRoundedOrthogonalPath(
  p1: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right'; tier?: 0 | 1 },
  p2: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right'; tier?: 0 | 1 },
  wireIndex: number,
  ducts: CableDuct[] = [],
  bounds?: ActivePanelBounds,
  componentRects: BoxRect[] = []
): string {
  if (isPointOutsideBounds(p1, bounds) || isPointOutsideBounds(p2, bounds)) {
    return computeExternalDoorWireRoute(p1, p2, wireIndex, ducts, bounds, componentRects).pathD;
  }
  const r = 7;
  const dir1 = p1.exitDir ?? (p1.side === 'bottom' ? 'down' : 'up');
  const dir2 = p2.exitDir ?? (p2.side === 'bottom' ? 'down' : 'up');
  const rawPoints: Array<{ x: number; y: number }> = [{ x: p1.x, y: p1.y }];

  const d1 = findDirectionalHorizontalDuct({ x: p1.x, y: p1.y, exitDir: dir1 }, ducts, componentRects);
  const d2 = findDirectionalHorizontalDuct({ x: p2.x, y: p2.y, exitDir: dir2 }, ducts, componentRects);

  const vDuct =
    dir1 === 'left' || dir1 === 'right'
      ? findNearestVerticalDuct(p1.x, p1.x, ducts)
      : dir2 === 'left' || dir2 === 'right'
      ? findNearestVerticalDuct(p2.x, p2.x, ducts)
      : findNearestVerticalDuct(p1.x, p2.x, ducts);
  const rawLaneX = vDuct
    ? vDuct.x + 9 + (wireIndex % 6) * 4.5
    : Math.min(p1.x, p2.x) - 34 - (wireIndex % 4) * 5;
  let laneX = bounds
    ? Math.max(bounds.x + 8, Math.min(bounds.right - 8, rawLaneX))
    : rawLaneX;

  const laneY1 = d1
    ? Math.max(bounds ? bounds.y + 8 : 16, Math.min(bounds ? bounds.bottom - 8 : 1200, d1.y + 9 + (wireIndex % 6) * 4.5))
    : findClearHorizontalLaneY({ x: p1.x, y: p1.y, exitDir: dir1, tier: p1.tier }, laneX, wireIndex, componentRects, bounds);

  const laneY2 = d2
    ? Math.max(bounds ? bounds.y + 8 : 16, Math.min(bounds ? bounds.bottom - 8 : 1200, d2.y + 9 + ((wireIndex + 2) % 6) * 4.5))
    : findClearHorizontalLaneY({ x: p2.x, y: p2.y, exitDir: dir2, tier: p2.tier }, laneX, wireIndex + 1, componentRects, bounds);

  // Ensure vertical riser laneX never crosses component bodies when fallback column is used
  if (segmentHitsComponentRects(laneX, laneY1, laneX, laneY2, componentRects)) {
    const safeLeft = bounds ? bounds.x + 10 : 20;
    const safeRight = bounds ? bounds.right - 10 : laneX + 80;
    if (!segmentHitsComponentRects(safeLeft, laneY1, safeLeft, laneY2, componentRects)) {
      laneX = safeLeft;
    } else if (!segmentHitsComponentRects(safeRight, laneY1, safeRight, laneY2, componentRects)) {
      laneX = safeRight;
    }
  }

  // Direct unobstructed connection when two facing terminals sit across the same gap/gland zone (e.g. Bottom Cable IN -> Main MCB 3P bottom)
  const midDirectY = Math.round((p1.y + p2.y) / 2 + ((wireIndex % 3) - 1) * 4);
  const facesAcrossUnobstructedGap =
    ((dir1 === 'up' && dir2 === 'down' && p1.y >= p2.y) ||
      (dir1 === 'down' && dir2 === 'up' && p1.y <= p2.y)) &&
    Math.abs(p1.y - p2.y) <= 130 &&
    Math.abs(p1.x - p2.x) <= 170 &&
    !segmentHitsComponentRects(p1.x, p1.y, p1.x, midDirectY, componentRects) &&
    !segmentHitsComponentRects(p1.x, midDirectY, p2.x, midDirectY, componentRects) &&
    !segmentHitsComponentRects(p2.x, midDirectY, p2.x, p2.y, componentRects);

  if (facesAcrossUnobstructedGap) {
    if (Math.abs(p1.x - p2.x) <= 1.5) {
      rawPoints.push({ x: p2.x, y: p2.y });
    } else {
      rawPoints.push({ x: p1.x, y: midDirectY });
      rawPoints.push({ x: p2.x, y: midDirectY });
      rawPoints.push({ x: p2.x, y: p2.y });
    }
  } else if (d1 && d2 && d1.id === d2.id) {
    // Both terminals feed into the SAME 3.5cm horizontal duct
    const slotX1 = snapToDuctSlotX(p1.x, d1);
    const slotX2 = snapToDuctSlotX(p2.x, d2);
    const clear1 = p1.tier === 1 ? 28 : 18;
    const clear2 = p2.tier === 1 ? 28 : 18;
    const step1Y = p1.y + (dir1 === 'up' ? -clear1 : clear1);
    const step2Y = p2.y + (dir2 === 'up' ? -clear2 : clear2);

    if (Math.abs(slotX1 - p1.x) > 1 && !segmentHitsComponentRects(p1.x, step1Y, slotX1, step1Y, componentRects)) {
      rawPoints.push({ x: p1.x, y: step1Y });
      rawPoints.push({ x: slotX1, y: step1Y });
      rawPoints.push({ x: slotX1, y: laneY1 });
    } else {
      rawPoints.push({ x: p1.x, y: laneY1 });
    }
    if (Math.abs(slotX2 - p2.x) > 1 && !segmentHitsComponentRects(slotX2, step2Y, p2.x, step2Y, componentRects)) {
      rawPoints.push({ x: slotX2, y: laneY1 });
      rawPoints.push({ x: slotX2, y: step2Y });
      rawPoints.push({ x: p2.x, y: step2Y });
    } else {
      rawPoints.push({ x: p2.x, y: laneY1 });
    }
    rawPoints.push({ x: p2.x, y: p2.y });
  } else if (
    !d1 &&
    !d2 &&
    dir1 === dir2 &&
    (dir1 === 'up' || dir1 === 'down') &&
    Math.abs(p1.y - p2.y) < 16 &&
    !segmentHitsComponentRects(p1.x, laneY1, p2.x, laneY1, componentRects)
  ) {
    // Both terminals sit on the same unobstructed outer side
    rawPoints.push({ x: p1.x, y: laneY1 });
    rawPoints.push({ x: p2.x, y: laneY1 });
    rawPoints.push({ x: p2.x, y: p2.y });
  } else if (ducts.length > 0) {
    // Route via unobstructed horizontal ducts/corridors and vertical riser duct (never crossing component bodies)
    if (d1) {
      const slotX1 = snapToDuctSlotX(p1.x, d1);
      const clear1 = p1.tier === 1 ? 28 : 18;
      const step1Y = p1.y + (dir1 === 'up' ? -clear1 : clear1);
      if (Math.abs(slotX1 - p1.x) > 1 && !segmentHitsComponentRects(p1.x, step1Y, slotX1, step1Y, componentRects)) {
        rawPoints.push({ x: p1.x, y: step1Y });
        rawPoints.push({ x: slotX1, y: step1Y });
        rawPoints.push({ x: slotX1, y: laneY1 });
      } else {
        rawPoints.push({ x: p1.x, y: laneY1 });
      }
      rawPoints.push({ x: laneX, y: laneY1 });
    } else if (dir1 === 'left' || dir1 === 'right') {
      rawPoints.push({ x: laneX, y: p1.y });
    } else {
      rawPoints.push({ x: p1.x, y: laneY1 });
      rawPoints.push({ x: laneX, y: laneY1 });
    }

    if (d2) {
      const slotX2 = snapToDuctSlotX(p2.x, d2);
      const clear2 = p2.tier === 1 ? 28 : 18;
      const step2Y = p2.y + (dir2 === 'up' ? -clear2 : clear2);
      rawPoints.push({ x: laneX, y: laneY2 });
      if (Math.abs(slotX2 - p2.x) > 1 && !segmentHitsComponentRects(slotX2, step2Y, p2.x, step2Y, componentRects)) {
        rawPoints.push({ x: slotX2, y: laneY2 });
        rawPoints.push({ x: slotX2, y: step2Y });
        rawPoints.push({ x: p2.x, y: step2Y });
      } else {
        rawPoints.push({ x: p2.x, y: laneY2 });
      }
      rawPoints.push({ x: p2.x, y: p2.y });
    } else if (dir2 === 'left' || dir2 === 'right') {
      rawPoints.push({ x: laneX, y: p2.y });
      rawPoints.push({ x: p2.x, y: p2.y });
    } else {
      rawPoints.push({ x: laneX, y: laneY2 });
      rawPoints.push({ x: p2.x, y: laneY2 });
      rawPoints.push({ x: p2.x, y: p2.y });
    }
  } else {
    // Fallback when no ducts exist: exit outward away from component bodies
    if (Math.abs(laneY1 - laneY2) < 4 && !segmentHitsComponentRects(p1.x, laneY1, p2.x, laneY1, componentRects)) {
      rawPoints.push({ x: p1.x, y: laneY1 });
      rawPoints.push({ x: p2.x, y: laneY1 });
    } else {
      rawPoints.push({ x: p1.x, y: laneY1 });
      rawPoints.push({ x: laneX, y: laneY1 });
      rawPoints.push({ x: laneX, y: laneY2 });
      rawPoints.push({ x: p2.x, y: laneY2 });
    }
    rawPoints.push({ x: p2.x, y: p2.y });
  }

  // Strictly clamp every wire vertex inside active panel enclosure area
  const points = rawPoints.map((pt) => clampWirePoint(pt, bounds));
  return roundSmoothPoints(points, r);
}

function roundSmoothPoints(points: Array<{ x: number; y: number }>, r = 7): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length <= 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);

    if (len1 < 0.5 || len2 < 0.5) continue;

    const rad = Math.min(r, len1 / 2, len2 / 2);
    if (rad < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const startArcX = curr.x - (dx1 / len1) * rad;
    const startArcY = curr.y - (dy1 / len1) * rad;
    const endArcX = curr.x + (dx2 / len2) * rad;
    const endArcY = curr.y + (dy2 / len2) * rad;

    d += ` L ${startArcX} ${startArcY} Q ${curr.x} ${curr.y} ${endArcX} ${endArcY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function getFreeWireVertices(
  p1: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  p2: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  waypoints?: Array<{ x: number; y: number }>
): Array<{ x: number; y: number }> {
  if (waypoints && waypoints.length > 0) {
    return [{ x: p1.x, y: p1.y }, ...waypoints, { x: p2.x, y: p2.y }];
  }
  if (Math.abs(p1.x - p2.x) <= 3 || Math.abs(p1.y - p2.y) <= 3) {
    return [{ x: p1.x, y: p1.y }, { x: p2.x, y: p2.y }];
  }
  const dir1 = p1.exitDir ?? (p1.side === 'bottom' ? 'down' : 'up');
  const dir2 = p2.exitDir ?? (p2.side === 'bottom' ? 'down' : 'up');
  if ((dir1 === 'left' || dir1 === 'right') && (dir2 === 'up' || dir2 === 'down')) {
    return [{ x: p1.x, y: p1.y }, { x: p2.x, y: p1.y }, { x: p2.x, y: p2.y }];
  }
  if ((dir1 === 'up' || dir1 === 'down') && (dir2 === 'left' || dir2 === 'right')) {
    return [{ x: p1.x, y: p1.y }, { x: p1.x, y: p2.y }, { x: p2.x, y: p2.y }];
  }
  if (dir1 === 'left' || dir1 === 'right') {
    const midX = Math.round((p1.x + p2.x) / 2);
    return [{ x: p1.x, y: p1.y }, { x: midX, y: p1.y }, { x: midX, y: p2.y }, { x: p2.x, y: p2.y }];
  }
  if (dir1 === dir2 && Math.abs(p1.y - p2.y) < 16) {
    const offY = p1.y + (dir1 === 'up' ? -18 : 18);
    return [{ x: p1.x, y: p1.y }, { x: p1.x, y: offY }, { x: p2.x, y: offY }, { x: p2.x, y: p2.y }];
  }
  const midY = Math.round((p1.y + p2.y) / 2);
  return [{ x: p1.x, y: p1.y }, { x: p1.x, y: midY }, { x: p2.x, y: midY }, { x: p2.x, y: p2.y }];
}

function buildFreeWirePath(
  p1: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  p2: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  waypoints?: Array<{ x: number; y: number }>
): string {
  const vertices = getFreeWireVertices(p1, p2, waypoints);
  return roundSmoothPoints(vertices, 7);
}

export const PanelCanvas: React.FC<PanelCanvasProps> = ({
  project,
  simulation,
  activeTool,
  pendingPlaceCatalogItem,
  selectedComponentId,
  selectedWireId,
  selectedBusbarId,
  selectedDuctId,
  selectedRailId,
  selectedCableId,
  multiSelection,
  showIkOverlay,
  showCoOverlay,
  diagnosticsOpen,
  onToggleDiagnostics,
  onAutoRoute,
  onAutoFix,
  onSelectComponent,
  onSelectWire,
  onSelectBusbar,
  onSelectDuct,
  onSelectRail,
  onSelectCable,
  onSetMultiSelection,
  onMoveSelectionGroup,
  onPlaceCatalogItem,
  onMoveComponent,
  onMoveBusbar,
  onMoveDuct,
  onResizeDuct,
  onMoveRail,
  onResizeRail,
  onMoveCable,
  onToggleBreaker,
  onTestRcd,
  onCreateWire,
  onUpdateWire,
  onDeleteWire,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  zoomRef.current = zoom;
  panRef.current = pan;

  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [ductCoverTranslucent, setDuctCoverTranslucent] = useState(false);
  const panOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const suppressNextClickRef = useRef(false);
  const lastFittedSheetRef = useRef<{ w: number; h: number } | null>(null);

  const [draggingComp, setDraggingComp] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origPosMod: number;
    origRailId: string;
    isDoor?: boolean;
    origMountX?: number;
    origMountY?: number;
  } | null>(null);

  const [draggingBusbar, setDraggingBusbar] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [draggingDuct, setDraggingDuct] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [resizingDuct, setResizingDuct] = useState<{
    id: string;
    edge: 'start' | 'end';
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origLengthPx: number;
  } | null>(null);

  const [draggingRail, setDraggingRail] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [resizingRail, setResizingRail] = useState<{
    id: string;
    startClientX: number;
    origModules: number;
  } | null>(null);

  const [draggingCable, setDraggingCable] = useState<{
    id: string;
    startClientX: number;
    origX: number;
  } | null>(null);

  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    additive: boolean;
    base: CanvasSelection;
  } | null>(null);

  const [draggingGroup, setDraggingGroup] = useState<{
    startClientX: number;
    startClientY: number;
    snapshot: SelectionDragSnapshot;
  } | null>(null);

  const [wireStart, setWireStart] = useState<{
    entityId: string;
    terminalId: string;
    role: string;
    x: number;
    y: number;
    side?: 'top' | 'bottom';
    exitDir?: 'up' | 'down' | 'left' | 'right';
    tier?: 0 | 1;
  } | null>(null);
  const wireStartRef = useRef(wireStart);
  wireStartRef.current = wireStart;
  const suppressContextMenuUntilRef = useRef(0);
  const [hoveredTerminalKey, setHoveredTerminalKey] = useState<string | null>(null);
  const [cursorSvgPos, setCursorSvgPos] = useState<{ x: number; y: number } | null>(null);
  const [draftWaypoints, setDraftWaypoints] = useState<Array<{ x: number; y: number }>>([]);
  const [draggingWaypoint, setDraggingWaypoint] = useState<{
    wireId: string;
    waypointIndex: number;
    waypoints: Array<{ x: number; y: number }>;
  } | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ railId: string; posMod: number; valid: boolean } | null>(null);

  const useNearestDuctForPanel = project.settings.routeToNearestDucting !== false;

  const cancelWireDraft = useCallback(() => {
    setWireStart(null);
    setCursorSvgPos(null);
    setDraftWaypoints([]);
    setHoveredTerminalKey(null);
  }, []);

  const multiCompSet = useMemo(() => new Set(multiSelection.components), [multiSelection.components]);
  const multiRailSet = useMemo(() => new Set(multiSelection.rails), [multiSelection.rails]);
  const multiDuctSet = useMemo(() => new Set(multiSelection.ducts), [multiSelection.ducts]);
  const multiBusSet = useMemo(() => new Set(multiSelection.busbars), [multiSelection.busbars]);
  const multiTotalCount =
    multiSelection.components.length +
    multiSelection.rails.length +
    multiSelection.ducts.length +
    multiSelection.busbars.length;

  const ducts = useMemo(() => project.ducts || [], [project.ducts]);

  const ductRenderGeoms = useMemo(() => {
    return ducts.map((duct) => {
      const isH = duct.orientation === 'horizontal';
      const w = isH ? duct.lengthPx : DUCT_WIDTH_PX;
      const h = isH ? DUCT_WIDTH_PX : duct.lengthPx;
      const perp = ducts.filter((o) => o.id !== duct.id && o.orientation !== duct.orientation);

      let tx1 = duct.x + 7;
      let ty1 = duct.y + 7;
      let tx2 = duct.x + w - 7;
      let ty2 = duct.y + h - 7;

      if (isH) {
        for (const v of perp) {
          const overlapsTroughY = v.y < ty2 && v.y + v.lengthPx > ty1;
          if (!overlapsTroughY) continue;
          if (v.x + DUCT_WIDTH_PX >= duct.x - 1 && v.x < duct.x + 8) {
            tx1 = Math.min(tx1, v.x + DUCT_WIDTH_PX - 7);
          }
          if (v.x <= duct.x + w + 1 && v.x + DUCT_WIDTH_PX > duct.x + w - 8) {
            tx2 = Math.max(tx2, v.x + 7);
          }
        }
      } else {
        for (const hD of perp) {
          const overlapsTroughX = hD.x < tx2 && hD.x + hD.lengthPx > tx1;
          if (!overlapsTroughX) continue;
          if (hD.y + DUCT_WIDTH_PX >= duct.y - 1 && hD.y < duct.y + 8) {
            ty1 = Math.min(ty1, hD.y + DUCT_WIDTH_PX - 7);
          }
          if (hD.y <= duct.y + h + 1 && hD.y + DUCT_WIDTH_PX > duct.y + h - 8) {
            ty2 = Math.max(ty2, hD.y + 7);
          }
        }
      }

      const troughRect = {
        x: tx1,
        y: ty1,
        w: Math.max(12, tx2 - tx1),
        h: Math.max(12, ty2 - ty1),
      };

      // Pick non-overlapping label coordinates
      let labelX = isH ? duct.x + w - 8 : duct.x + w / 2;
      let labelY = isH ? duct.y + h / 2 + 2.5 : duct.y + 14;
      if (isH) {
        for (let guard = 0; guard < 6; guard++) {
          const hit = perp.find((v) => labelX >= v.x - 6 && labelX <= v.x + DUCT_WIDTH_PX + 6 && v.y < duct.y + h && v.y + v.lengthPx > duct.y);
          if (!hit) break;
          labelX = hit.x - 8;
        }
        labelX = Math.max(duct.x + 48, labelX);
      } else {
        for (let guard = 0; guard < 12; guard++) {
          const hit = perp.find((hD) => labelY >= hD.y - 4 && labelY <= hD.y + DUCT_WIDTH_PX + 8 && hD.x < duct.x + w && hD.x + hD.lengthPx > duct.x);
          if (!hit) break;
          labelY = hit.y + DUCT_WIDTH_PX + 12;
        }
        if (labelY > duct.y + h - 8) labelY = duct.y + 14;
      }

      return { duct, isH, w, h, perp, troughRect, labelX, labelY };
    });
  }, [ducts]);

  const panelBounds = useMemo(() => getActivePanelBounds(project), [project]);
  const componentRects = useMemo(() => {
    const railMap = new Map(project.rails.map((r) => [r.id, r]));
    return project.components
      .filter((c) => !isPanelDoorMounted(c))
      .map((c) => {
        const rail = railMap.get(c.railId);
        return rail ? getComponentRect(c, rail) : null;
      })
      .filter((r): r is BoxRect => Boolean(r));
  }, [project.components, project.rails]);
  const cableStaggerMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const side of ['top', 'bottom'] as const) {
      const list = (project.cables || [])
        .filter((c) => c.entrySide === side)
        .sort((a, b) => a.x - b.x);
      let prevX = -Infinity;
      let tier = 0;
      for (const c of list) {
        if (c.x - prevX < 145) {
          tier = (tier + 1) % 2;
        } else {
          tier = 0;
        }
        map.set(c.id, tier);
        prevX = c.x;
      }
    }
    return map;
  }, [project.cables]);
  const sheetWidth = panelBounds.widthPx;
  const sheetHeight = panelBounds.heightPx;

  const doorComponents = useMemo(
    () => project.components.filter((c) => isPanelDoorMounted(c)),
    [project.components]
  );
  const showDoorPanelLeaf =
    doorComponents.length > 0 || pendingPlaceCatalogItem?.defaultMountType === 'panel_door';
  const doorPanelExtraRightPx = useMemo(() => {
    if (!showDoorPanelLeaf) return 0;
    let maxRight = sheetWidth + DOOR_PANEL_GAP_PX + DOOR_PANEL_WIDTH_PX;
    for (const c of doorComponents) {
      const pos = getDoorMountedComponentPosition(c, panelBounds);
      maxRight = Math.max(maxRight, pos.x + DOOR_PILOT_SIZE_PX + 18);
    }
    return Math.max(0, maxRight - sheetWidth);
  }, [showDoorPanelLeaf, doorComponents, panelBounds, sheetWidth]);

  const fitToView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = vp.getBoundingClientRect();
    const availW = Math.max(200, rect.width - 48);
    const availH = Math.max(200, rect.height - 96);
    const totalFitW = sheetWidth + doorPanelExtraRightPx;
    const rawFit = Math.min(availW / totalFitW, availH / sheetHeight, 1.15);
    const nextZoom = Number(Math.max(0.25, Math.min(2.5, rawFit)).toFixed(2));
    setZoom(nextZoom);
    setPan({
      x: doorPanelExtraRightPx > 0 ? -Math.round((doorPanelExtraRightPx * nextZoom) / 2) : 0,
      y: 0,
    });
  }, [sheetWidth, sheetHeight, doorPanelExtraRightPx]);

  // Auto-fit canvas viewport on initial load or enclosure resize
  useEffect(() => {
    const prev = lastFittedSheetRef.current;
    if (prev && prev.w === sheetWidth && prev.h === sheetHeight) return;
    lastFittedSheetRef.current = { w: sheetWidth, h: sheetHeight };
    const id = requestAnimationFrame(() => {
      fitToView();
    });
    return () => cancelAnimationFrame(id);
  }, [sheetWidth, sheetHeight, fitToView]);

  // Clear wire draft when switching projects
  useEffect(() => {
    cancelWireDraft();
  }, [project.id, cancelWireDraft]);

  // Cancel active wire draft with Right-click or Escape, and Spacebar hold for quick Hand/Pan navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && wireStartRef.current) {
        cancelWireDraft();
        return;
      }
      if (e.key === 'Backspace' && wireStartRef.current) {
        setDraftWaypoints((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
        return;
      }
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (target && target.tagName === 'BUTTON') return;
      e.preventDefault();
      setSpacePressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    const onWindowPointerDownCapture = (e: PointerEvent) => {
      if (e.button === 2 && wireStartRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressContextMenuUntilRef.current = Date.now() + 2500;
        cancelWireDraft();
      }
    };
    const onWindowPointerUpCapture = (e: PointerEvent) => {
      if (e.button === 2 && suppressContextMenuUntilRef.current > Date.now()) {
        window.setTimeout(() => {
          suppressContextMenuUntilRef.current = 0;
        }, 120);
      }
    };
    const onWindowContextMenuCapture = (e: MouseEvent) => {
      if (wireStartRef.current || Date.now() < suppressContextMenuUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
        suppressContextMenuUntilRef.current = 0;
        if (wireStartRef.current) cancelWireDraft();
      }
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onWindowPointerDownCapture, true);
    window.addEventListener('pointerup', onWindowPointerUpCapture, true);
    window.addEventListener('contextmenu', onWindowContextMenuCapture, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onWindowPointerDownCapture, true);
      window.removeEventListener('pointerup', onWindowPointerUpCapture, true);
      window.removeEventListener('contextmenu', onWindowContextMenuCapture, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [cancelWireDraft]);

  // Smooth cursor-anchored zoom + Shift/Trackpad pan
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey) {
        const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        setPan((p) => ({ x: p.x - delta, y: p.y }));
        return;
      }
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > 2) {
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
        return;
      }
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const rect = vp.getBoundingClientRect();
      const factor = e.ctrlKey || e.metaKey ? Math.exp(-e.deltaY * 0.008) : Math.exp(-e.deltaY * 0.0018);
      const nextZoom = Number(Math.max(0.25, Math.min(2.5, curZoom * factor)).toFixed(3));
      if (Math.abs(nextZoom - curZoom) < 0.0005) return;

      const cursorRelX = e.clientX - (rect.left + rect.width / 2);
      const cursorRelY = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextZoom / curZoom;
      setZoom(nextZoom);
      setPan({
        x: cursorRelX - (cursorRelX - curPan.x) * ratio,
        y: cursorRelY - (cursorRelY - curPan.y) * ratio,
      });
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  const relativeOverlays = useMemo(() => {
    interface Ruler {
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      label: string;
      color: string;
    }
    interface Guide {
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
    }

    const rulers: Ruler[] = [];
    const guides: Guide[] = [];

    const activeRailId = draggingRail?.id ?? resizingRail?.id ?? null;
    const activeDuctId = draggingDuct?.id ?? resizingDuct?.id ?? null;

    if (!activeRailId && !activeDuctId) {
      return { rulers, guides };
    }

    const fmtMm = (px: number) => `${Math.round(Math.max(0, px) / 2)}mm`;

    if (activeRailId) {
      const rail = project.rails.find((r) => r.id === activeRailId);
      if (rail) {
        const rX = rail.x ?? RAIL_LEFT_X;
        const rW = rail.modulesCapacity * MOD_WIDTH;
        const rRight = rX + rW;
        const rH = getRailHeightForComponents(rail.id, project.components);
        const rTop = rail.y - rH / 2;
        const rBot = rail.y + rH / 2;

        // 1. Nearest DIN rails (above, below, left, right) + edge alignment guides
        let nearestAbove: { rail: DinRail; gap: number; midX: number; bot: number } | null = null;
        let nearestBelow: { rail: DinRail; gap: number; midX: number; top: number } | null = null;
        let nearestLeft: { rail: DinRail; gap: number; midY: number; right: number } | null = null;
        let nearestRight: { rail: DinRail; gap: number; midY: number; left: number } | null = null;

        for (const other of project.rails) {
          if (other.id === rail.id) continue;
          const oX = other.x ?? RAIL_LEFT_X;
          const oW = other.modulesCapacity * MOD_WIDTH;
          const oRight = oX + oW;
          const oH = getRailHeightForComponents(other.id, project.components);
          const oTop = other.y - oH / 2;
          const oBot = other.y + oH / 2;

          if (Math.abs(rX - oX) <= 2) {
            guides.push({
              key: `g-rl-${other.id}`,
              x1: oX,
              y1: Math.min(rTop, oTop) - 8,
              x2: oX,
              y2: Math.max(rBot, oBot) + 8,
              color: '#4F6BED',
            });
          }
          if (Math.abs(rRight - oRight) <= 2) {
            guides.push({
              key: `g-rr-${other.id}`,
              x1: oRight,
              y1: Math.min(rTop, oTop) - 8,
              x2: oRight,
              y2: Math.max(rBot, oBot) + 8,
              color: '#4F6BED',
            });
          }

          const horizOverlap = oX < rRight + 80 && oRight > rX - 80;
          if (horizOverlap) {
            const ox1 = Math.max(rX, oX);
            const ox2 = Math.min(rRight, oRight);
            const midX = ox2 > ox1 ? (ox1 + ox2) / 2 : rX + rW / 2;
            if (other.y < rail.y) {
              const gap = Math.max(0, rTop - oBot);
              if (!nearestAbove || gap < nearestAbove.gap) {
                nearestAbove = { rail: other, gap, midX, bot: oBot };
              }
            } else if (other.y > rail.y) {
              const gap = Math.max(0, oTop - rBot);
              if (!nearestBelow || gap < nearestBelow.gap) {
                nearestBelow = { rail: other, gap, midX, top: oTop };
              }
            }
          }

          const vertOverlap = oTop < rBot && oBot > rTop;
          if (vertOverlap) {
            const midY = (Math.max(rTop, oTop) + Math.min(rBot, oBot)) / 2;
            if (oRight + 15 <= rX - 15) {
              const gap = rX - 15 - (oRight + 15);
              if (!nearestLeft || gap < nearestLeft.gap) {
                nearestLeft = { rail: other, gap, midY, right: oRight + 15 };
              }
            } else if (oX - 15 >= rRight + 15) {
              const gap = oX - 15 - (rRight + 15);
              if (!nearestRight || gap < nearestRight.gap) {
                nearestRight = { rail: other, gap, midY, left: oX - 15 };
              }
            }
          }
        }

        if (nearestAbove) {
          rulers.push({
            key: `r-rail-up-${nearestAbove.rail.id}`,
            x1: nearestAbove.midX,
            y1: nearestAbove.bot,
            x2: nearestAbove.midX,
            y2: rTop,
            label: fmtMm(nearestAbove.gap),
            color: '#4F6BED',
          });
        }
        if (nearestBelow) {
          rulers.push({
            key: `r-rail-dn-${nearestBelow.rail.id}`,
            x1: nearestBelow.midX,
            y1: rBot,
            x2: nearestBelow.midX,
            y2: nearestBelow.top,
            label: fmtMm(nearestBelow.gap),
            color: '#4F6BED',
          });
        }
        if (nearestLeft) {
          rulers.push({
            key: `r-rail-lt-${nearestLeft.rail.id}`,
            x1: nearestLeft.right,
            y1: nearestLeft.midY,
            x2: rX - 15,
            y2: nearestLeft.midY,
            label: fmtMm(nearestLeft.gap),
            color: '#4F6BED',
          });
        }
        if (nearestRight) {
          rulers.push({
            key: `r-rail-rt-${nearestRight.rail.id}`,
            x1: rRight + 15,
            y1: nearestRight.midY,
            x2: nearestRight.left,
            y2: nearestRight.midY,
            label: fmtMm(nearestRight.gap),
            color: '#4F6BED',
          });
        }

        // 2. Nearest Ducts relative to active DIN rail
        let dAbove: { id: string; gap: number; midX: number; bot: number } | null = null;
        let dBelow: { id: string; gap: number; midX: number; top: number } | null = null;
        let dLeft: { id: string; gap: number; midY: number; right: number; targetX: number } | null = null;
        let dRightRel: { id: string; gap: number; midY: number; left: number; startX: number } | null = null;

        for (const d of ducts) {
          const dW = d.orientation === 'horizontal' ? d.lengthPx : DUCT_WIDTH_PX;
          const dH = d.orientation === 'horizontal' ? DUCT_WIDTH_PX : d.lengthPx;
          const dRight = d.x + dW;
          const dBot = d.y + dH;

          if (d.orientation === 'horizontal' && d.x < rRight && dRight > rX) {
            const ox1 = Math.max(rX, d.x);
            const ox2 = Math.min(rRight, dRight);
            const midX = (ox1 + ox2) / 2;
            const offsetMidX = Math.max(rX + 26, Math.min(rRight - 26, midX - 54));
            if (dBot <= rTop + 2) {
              const gap = Math.max(0, rTop - dBot);
              if (!dAbove || gap < dAbove.gap) {
                dAbove = { id: d.id, gap, midX: offsetMidX, bot: dBot };
              }
            } else if (d.y >= rBot - 2) {
              const gap = Math.max(0, d.y - rBot);
              if (!dBelow || gap < dBelow.gap) {
                dBelow = { id: d.id, gap, midX: offsetMidX, top: d.y };
              }
            }
          }

          if (d.orientation === 'vertical' && d.y < rBot && dBot > rTop) {
            const midY = (Math.max(rTop, d.y) + Math.min(rBot, dBot)) / 2;
            const railEdgeL = rX - 15 >= dRight ? rX - 15 : rX;
            const railEdgeR = rRight + 15 <= d.x ? rRight + 15 : rRight;
            if (dRight <= railEdgeL) {
              const gap = railEdgeL - dRight;
              if (!dLeft || gap < dLeft.gap) {
                dLeft = { id: d.id, gap, midY, right: dRight, targetX: railEdgeL };
              }
            } else if (d.x >= railEdgeR) {
              const gap = d.x - railEdgeR;
              if (!dRightRel || gap < dRightRel.gap) {
                dRightRel = { id: d.id, gap, midY, left: d.x, startX: railEdgeR };
              }
            }
          }
        }

        if (dAbove) {
          rulers.push({
            key: `r-rduct-up-${dAbove.id}`,
            x1: dAbove.midX,
            y1: dAbove.bot,
            x2: dAbove.midX,
            y2: rTop,
            label: fmtMm(dAbove.gap),
            color: '#0D9488',
          });
        }
        if (dBelow) {
          rulers.push({
            key: `r-rduct-dn-${dBelow.id}`,
            x1: dBelow.midX,
            y1: rBot,
            x2: dBelow.midX,
            y2: dBelow.top,
            label: fmtMm(dBelow.gap),
            color: '#0D9488',
          });
        }
        if (dLeft) {
          rulers.push({
            key: `r-rduct-lt-${dLeft.id}`,
            x1: dLeft.right,
            y1: dLeft.midY,
            x2: dLeft.targetX,
            y2: dLeft.midY,
            label: fmtMm(dLeft.gap),
            color: '#0D9488',
          });
        }
        if (dRightRel) {
          rulers.push({
            key: `r-rduct-rt-${dRightRel.id}`,
            x1: dRightRel.startX,
            y1: dRightRel.midY,
            x2: dRightRel.left,
            y2: dRightRel.midY,
            label: fmtMm(dRightRel.gap),
            color: '#0D9488',
          });
        }
      }
    }

    if (activeDuctId) {
      const duct = ducts.find((d) => d.id === activeDuctId);
      if (duct) {
        const dIsH = duct.orientation === 'horizontal';
        const dW = dIsH ? duct.lengthPx : DUCT_WIDTH_PX;
        const dH = dIsH ? DUCT_WIDTH_PX : duct.lengthPx;
        const dRight = duct.x + dW;
        const dBot = duct.y + dH;

        // 1. Spacing between active duct and other ducts + flush junction alignment guides
        let oAbove: { id: string; gap: number; midX: number; bot: number } | null = null;
        let oBelow: { id: string; gap: number; midX: number; top: number } | null = null;
        let oLeft: { id: string; gap: number; midY: number; right: number } | null = null;
        let oRightRel: { id: string; gap: number; midY: number; left: number } | null = null;

        for (const other of ducts) {
          if (other.id === duct.id) continue;
          const oIsH = other.orientation === 'horizontal';
          const oW = oIsH ? other.lengthPx : DUCT_WIDTH_PX;
          const oH = oIsH ? DUCT_WIDTH_PX : other.lengthPx;
          const oRight = other.x + oW;
          const oBot = other.y + oH;

          // Alignment guides against perpendicular ducts (flush L/T corners)
          if (other.orientation !== duct.orientation) {
            for (const xEdge of [other.x, oRight]) {
              if (Math.abs(duct.x - xEdge) <= 1 || Math.abs(dRight - xEdge) <= 1) {
                guides.push({
                  key: `g-dx-${other.id}-${xEdge}`,
                  x1: xEdge,
                  y1: Math.min(duct.y, other.y) - 6,
                  x2: xEdge,
                  y2: Math.max(dBot, oBot) + 6,
                  color: '#0D9488',
                });
              }
            }
            for (const yEdge of [other.y, oBot]) {
              if (Math.abs(duct.y - yEdge) <= 1 || Math.abs(dBot - yEdge) <= 1) {
                guides.push({
                  key: `g-dy-${other.id}-${yEdge}`,
                  x1: Math.min(duct.x, other.x) - 6,
                  y1: yEdge,
                  x2: Math.max(dRight, oRight) + 6,
                  y2: yEdge,
                  color: '#0D9488',
                });
              }
            }
          }

          if (other.x < dRight && oRight > duct.x) {
            const midX = (Math.max(duct.x, other.x) + Math.min(dRight, oRight)) / 2;
            if (oBot <= duct.y) {
              const gap = duct.y - oBot;
              if (!oAbove || gap < oAbove.gap) {
                oAbove = { id: other.id, gap, midX, bot: oBot };
              }
            } else if (other.y >= dBot) {
              const gap = other.y - dBot;
              if (!oBelow || gap < oBelow.gap) {
                oBelow = { id: other.id, gap, midX, top: other.y };
              }
            }
          }

          if (other.y < dBot && oBot > duct.y) {
            const midY = (Math.max(duct.y, other.y) + Math.min(dBot, oBot)) / 2;
            if (oRight <= duct.x) {
              const gap = duct.x - oRight;
              if (!oLeft || gap < oLeft.gap) {
                oLeft = { id: other.id, gap, midY, right: oRight };
              }
            } else if (other.x >= dRight) {
              const gap = other.x - dRight;
              if (!oRightRel || gap < oRightRel.gap) {
                oRightRel = { id: other.id, gap, midY, left: other.x };
              }
            }
          }
        }

        if (oAbove) {
          rulers.push({
            key: `r-dduct-up-${oAbove.id}`,
            x1: oAbove.midX,
            y1: oAbove.bot,
            x2: oAbove.midX,
            y2: duct.y,
            label: fmtMm(oAbove.gap),
            color: '#0D9488',
          });
        }
        if (oBelow) {
          rulers.push({
            key: `r-dduct-dn-${oBelow.id}`,
            x1: oBelow.midX,
            y1: dBot,
            x2: oBelow.midX,
            y2: oBelow.top,
            label: fmtMm(oBelow.gap),
            color: '#0D9488',
          });
        }
        if (oLeft) {
          rulers.push({
            key: `r-dduct-lt-${oLeft.id}`,
            x1: oLeft.right,
            y1: oLeft.midY,
            x2: duct.x,
            y2: oLeft.midY,
            label: fmtMm(oLeft.gap),
            color: '#0D9488',
          });
        }
        if (oRightRel) {
          rulers.push({
            key: `r-dduct-rt-${oRightRel.id}`,
            x1: dRight,
            y1: oRightRel.midY,
            x2: oRightRel.left,
            y2: oRightRel.midY,
            label: fmtMm(oRightRel.gap),
            color: '#0D9488',
          });
        }

        // 2. Spacing between active duct and nearest DIN rails
        let rAbove: { id: string; gap: number; midX: number; bot: number } | null = null;
        let rBelow: { id: string; gap: number; midX: number; top: number } | null = null;
        let rLeft: { id: string; gap: number; midY: number; right: number } | null = null;
        let rRightRel: { id: string; gap: number; midY: number; left: number } | null = null;

        for (const rail of project.rails) {
          const rX = rail.x ?? RAIL_LEFT_X;
          const rW = rail.modulesCapacity * MOD_WIDTH;
          const rRightEdge = rX + rW;
          const rH = getRailHeightForComponents(rail.id, project.components);
          const rTop = rail.y - rH / 2;
          const rBot = rail.y + rH / 2;

          if (dIsH && rX < dRight && rRightEdge > duct.x) {
            const ox1 = Math.max(duct.x, rX);
            const ox2 = Math.min(dRight, rRightEdge);
            const midX = (ox1 + ox2) / 2;
            if (rBot <= duct.y + 2) {
              const gap = Math.max(0, duct.y - rBot);
              if (!rAbove || gap < rAbove.gap) {
                rAbove = { id: rail.id, gap, midX, bot: rBot };
              }
            } else if (rTop >= dBot - 2) {
              const gap = Math.max(0, rTop - dBot);
              if (!rBelow || gap < rBelow.gap) {
                rBelow = { id: rail.id, gap, midX, top: rTop };
              }
            }
          }

          if (!dIsH && rTop < dBot && rBot > duct.y) {
            const midY = (Math.max(duct.y, rTop) + Math.min(dBot, rBot)) / 2;
            const edgeL = rRightEdge + 15 <= duct.x ? rRightEdge + 15 : rRightEdge;
            const edgeR = rX - 15 >= dRight ? rX - 15 : rX;
            if (edgeL <= duct.x) {
              const gap = duct.x - edgeL;
              if (!rLeft || gap < rLeft.gap) {
                rLeft = { id: rail.id, gap, midY, right: edgeL };
              }
            } else if (edgeR >= dRight) {
              const gap = edgeR - dRight;
              if (!rRightRel || gap < rRightRel.gap) {
                rRightRel = { id: rail.id, gap, midY, left: edgeR };
              }
            }
          }
        }

        if (rAbove) {
          rulers.push({
            key: `r-drail-up-${rAbove.id}`,
            x1: rAbove.midX,
            y1: rAbove.bot,
            x2: rAbove.midX,
            y2: duct.y,
            label: fmtMm(rAbove.gap),
            color: '#4F6BED',
          });
        }
        if (rBelow) {
          rulers.push({
            key: `r-drail-dn-${rBelow.id}`,
            x1: rBelow.midX,
            y1: dBot,
            x2: rBelow.midX,
            y2: rBelow.top,
            label: fmtMm(rBelow.gap),
            color: '#4F6BED',
          });
        }
        if (rLeft) {
          rulers.push({
            key: `r-drail-lt-${rLeft.id}`,
            x1: rLeft.right,
            y1: rLeft.midY,
            x2: duct.x,
            y2: rLeft.midY,
            label: fmtMm(rLeft.gap),
            color: '#4F6BED',
          });
        }
        if (rRightRel) {
          rulers.push({
            key: `r-drail-rt-${rRightRel.id}`,
            x1: dRight,
            y1: rRightRel.midY,
            x2: rRightRel.left,
            y2: rRightRel.midY,
            label: fmtMm(rRightRel.gap),
            color: '#4F6BED',
          });
        }
      }
    }

    return { rulers, guides };
  }, [draggingRail, resizingRail, draggingDuct, resizingDuct, project.rails, project.components, ducts]);

  const captureSelectionSnapshot = useCallback(
    (sel: CanvasSelection): SelectionDragSnapshot => ({
      rails: project.rails
        .filter((r) => sel.rails.includes(r.id))
        .map((r) => ({ id: r.id, x: r.x ?? RAIL_LEFT_X, y: r.y })),
      ducts: (project.ducts || [])
        .filter((d) => sel.ducts.includes(d.id))
        .map((d) => ({ id: d.id, x: d.x, y: d.y })),
      busbars: project.busbars
        .filter((b) => sel.busbars.includes(b.id))
        .map((b) => ({ id: b.id, x: b.x, y: b.y })),
      components: project.components
        .filter((c) => sel.components.includes(c.id))
        .map((c) => ({ id: c.id, railId: c.railId, positionMod: c.positionMod })),
    }),
    [project.rails, project.ducts, project.busbars, project.components]
  );

  const toggleEntityInMultiSelection = useCallback(
    (kind: keyof CanvasSelection, id: string) => {
      const base: CanvasSelection = {
        components: [...multiSelection.components],
        rails: [...multiSelection.rails],
        ducts: [...multiSelection.ducts],
        busbars: [...multiSelection.busbars],
      };
      if (selectedComponentId && !base.components.includes(selectedComponentId)) {
        base.components.push(selectedComponentId);
      }
      if (selectedRailId && !base.rails.includes(selectedRailId)) {
        base.rails.push(selectedRailId);
      }
      if (selectedDuctId && !base.ducts.includes(selectedDuctId)) {
        base.ducts.push(selectedDuctId);
      }
      if (selectedBusbarId && !base.busbars.includes(selectedBusbarId)) {
        base.busbars.push(selectedBusbarId);
      }

      const list = base[kind];
      const nextList = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      const nextSel: CanvasSelection = { ...base, [kind]: nextList };

      onSetMultiSelection(nextSel);
      onSelectComponent(null);
      onSelectWire(null);
      onSelectBusbar(null);
      onSelectDuct(null);
      onSelectRail(null);
      onSelectCable(null);
    },
    [
      multiSelection,
      selectedComponentId,
      selectedRailId,
      selectedDuctId,
      selectedBusbarId,
      onSetMultiSelection,
      onSelectComponent,
      onSelectWire,
      onSelectBusbar,
      onSelectDuct,
      onSelectRail,
      onSelectCable,
    ]
  );

  const computeMarqueeMatches = useCallback(
    (m: { startX: number; startY: number; curX: number; curY: number; additive: boolean; base: CanvasSelection }): CanvasSelection => {
      const rx = Math.min(m.startX, m.curX);
      const ry = Math.min(m.startY, m.curY);
      const rw = Math.abs(m.curX - m.startX);
      const rh = Math.abs(m.curY - m.startY);
      const box = { x: rx, y: ry, w: rw, h: rh };

      const compIds = new Set<string>(m.additive ? m.base.components : []);
      const railIds = new Set<string>(m.additive ? m.base.rails : []);
      const ductIds = new Set<string>(m.additive ? m.base.ducts : []);
      const busIds = new Set<string>(m.additive ? m.base.busbars : []);

      for (const comp of project.components) {
        if (isPanelDoorMounted(comp)) {
          if (rectsOverlap(box, getDoorMountedRect(comp, panelBounds))) {
            compIds.add(comp.id);
          }
          continue;
        }
        const rail = project.rails.find((r) => r.id === comp.railId);
        if (!rail) continue;
        if (rectsOverlap(box, getComponentRect(comp, rail))) {
          compIds.add(comp.id);
        }
      }
      for (const rail of project.rails) {
        const railX = rail.x ?? RAIL_LEFT_X;
        const railRect = {
          x: railX - 15,
          y: rail.y - 24,
          w: rail.modulesCapacity * MOD_WIDTH + 30,
          h: 48,
        };
        if (rectsOverlap(box, railRect)) {
          railIds.add(rail.id);
        }
      }
      for (const duct of ducts) {
        if (rectsOverlap(box, getDuctRect(duct))) {
          ductIds.add(duct.id);
        }
      }
      for (const bus of project.busbars) {
        if (rectsOverlap(box, getBusbarRect(bus))) {
          busIds.add(bus.id);
        }
      }

      return {
        components: Array.from(compIds),
        rails: Array.from(railIds),
        ducts: Array.from(ductIds),
        busbars: Array.from(busIds),
      };
    },
    [project.components, project.rails, project.busbars, ducts]
  );

  const clientToSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = sheetWidth / rect.width;
    const scaleY = sheetHeight / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool === 'pan' || spacePressed || e.button === 1) {
      e.preventDefault();
      setIsPanning(true);
      panOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setPan({
      x: panOrigin.current.panX + (e.clientX - panOrigin.current.x),
      y: panOrigin.current.panY + (e.clientY - panOrigin.current.y),
    });
  };

  const commitDraggedWaypoint = useCallback(() => {
    if (!draggingWaypoint) return;
    onUpdateWire(draggingWaypoint.wireId, {
      routeToNearestDuct: false,
      waypoints: draggingWaypoint.waypoints,
    });
    setDraggingWaypoint(null);
  }, [draggingWaypoint, onUpdateWire]);

  const handleViewportPointerUp = () => {
    if (isPanning) setIsPanning(false);
    commitDraggedWaypoint();
    setDraggingComp(null);
    setDraggingBusbar(null);
    setDraggingDuct(null);
    setResizingDuct(null);
    setDraggingRail(null);
    setResizingRail(null);
    setDraggingCable(null);
    setDraggingGroup(null);
    if (marquee) {
      setMarquee(null);
    }
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'pan' || spacePressed || e.button === 1) {
      return;
    }
    if (
      pendingPlaceCatalogItem?.type === 'WIRING_DUCT' ||
      pendingPlaceCatalogItem?.type === 'BUSBAR' ||
      pendingPlaceCatalogItem?.type === 'CABLE_IN' ||
      pendingPlaceCatalogItem?.type === 'CABLE_OUT' ||
      pendingPlaceCatalogItem?.defaultMountType === 'panel_door'
    ) {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      onPlaceCatalogItem(pendingPlaceCatalogItem, project.rails[0]?.id || 'rail-1', 0, pt);
      return;
    }
    if (wireStart && e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      suppressContextMenuUntilRef.current = Date.now() + 2500;
      cancelWireDraft();
      return;
    }
    const targetEl = e.target as Element | null;
    const isCanvasBg =
      e.target === svgRef.current || targetEl?.getAttribute('data-canvas-bg') === 'true';
    if (isCanvasBg && e.button === 0) {
      if (wireStart) {
        if (!useNearestDuctForPanel) {
          const pt = clientToSvgCoords(e.clientX, e.clientY);
          const clampedPt = {
            x: Math.max(-220, Math.min(sheetWidth + 360, Math.round(pt.x))),
            y: Math.max(-160, Math.min(sheetHeight + 160, Math.round(pt.y))),
          };
          setDraftWaypoints((prev) => [...prev, clampedPt]);
          return;
        }
        cancelWireDraft();
      }
      if (activeTool === 'select' && !pendingPlaceCatalogItem) {
        const pt = clientToSvgCoords(e.clientX, e.clientY);
        const base: CanvasSelection = e.shiftKey
          ? {
              components: [...multiSelection.components],
              rails: [...multiSelection.rails],
              ducts: [...multiSelection.ducts],
              busbars: [...multiSelection.busbars],
            }
          : EMPTY_MULTI_SELECTION;
        if (!e.shiftKey) {
          onSetMultiSelection(EMPTY_MULTI_SELECTION);
          onSelectComponent(null);
          onSelectWire(null);
          onSelectBusbar(null);
          onSelectDuct(null);
          onSelectRail(null);
          onSelectCable(null);
        }
        setMarquee({
          startX: pt.x,
          startY: pt.y,
          curX: pt.x,
          curY: pt.y,
          additive: e.shiftKey,
          base,
        });
      } else {
        onSetMultiSelection(EMPTY_MULTI_SELECTION);
        onSelectComponent(null);
        onSelectWire(null);
        onSelectBusbar(null);
        onSelectDuct(null);
        onSelectRail(null);
        onSelectCable(null);
      }
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPanning) return;

    const pt = clientToSvgCoords(e.clientX, e.clientY);
    if (wireStart) {
      setCursorSvgPos(pt);
    }

    if (draggingWaypoint) {
      const clampedX = Math.max(-220, Math.min(sheetWidth + 360, Math.round(pt.x)));
      const clampedY = Math.max(-160, Math.min(sheetHeight + 160, Math.round(pt.y)));
      setDraggingWaypoint((prev) => {
        if (!prev) return prev;
        const nextWps = prev.waypoints.map((wp, idx) =>
          idx === prev.waypointIndex ? { x: clampedX, y: clampedY } : wp
        );
        return { ...prev, waypoints: nextWps };
      });
      return;
    }

    if (marquee && activeTool === 'select') {
      const nextMarquee = { ...marquee, curX: pt.x, curY: pt.y };
      setMarquee(nextMarquee);
      if (Math.hypot(pt.x - marquee.startX, pt.y - marquee.startY) > 4) {
        suppressNextClickRef.current = true;
        onSetMultiSelection(computeMarqueeMatches(nextMarquee));
      }
      return;
    }

    if (draggingGroup && activeTool === 'select') {
      if (
        Math.hypot(e.clientX - draggingGroup.startClientX, e.clientY - draggingGroup.startClientY) >
        3
      ) {
        suppressNextClickRef.current = true;
      }
      const dx = (e.clientX - draggingGroup.startClientX) / zoom;
      const dy = (e.clientY - draggingGroup.startClientY) / zoom;
      onMoveSelectionGroup(multiSelection, draggingGroup.snapshot, dx, dy);
      return;
    }

    if (draggingComp && activeTool === 'select') {
      const dx = (e.clientX - draggingComp.startClientX) / zoom;
      const dy = (e.clientY - draggingComp.startClientY) / zoom;
      const comp = project.components.find((c) => c.id === draggingComp.id);
      if (comp) {
        if (draggingComp.isDoor || isPanelDoorMounted(comp)) {
          const clamped = clampDoorMountedPosition(
            (draggingComp.origMountX ?? comp.mountX ?? sheetWidth + 36) + dx,
            (draggingComp.origMountY ?? comp.mountY ?? panelBounds.y + 18) + dy,
            panelBounds
          );
          onMoveComponent(comp.id, comp.railId, comp.positionMod, {
            mountX: clamped.x,
            mountY: clamped.y,
          });
        } else {
          const deltaMod = Math.round((dx / MOD_WIDTH) * 2) / 2;
          const origRail = project.rails.find((r) => r.id === draggingComp.origRailId);
          const targetY = (origRail?.y ?? 186) + dy;
          const nearestRail = project.rails.reduce((prev, curr) =>
            Math.abs(curr.y - targetY) < Math.abs(prev.y - targetY) ? curr : prev
          );
          const maxPos = Math.max(0, nearestRail.modulesCapacity - comp.modules);
          const nextMod = Math.max(0, Math.min(maxPos, draggingComp.origPosMod + deltaMod));
          if (nextMod !== comp.positionMod || nearestRail.id !== comp.railId) {
            onMoveComponent(comp.id, nearestRail.id, nextMod);
          }
        }
      }
    }

    if (draggingBusbar && activeTool === 'select') {
      const dx = (e.clientX - draggingBusbar.startClientX) / zoom;
      const dy = (e.clientY - draggingBusbar.startClientY) / zoom;
      onMoveBusbar(
        draggingBusbar.id,
        Math.round(draggingBusbar.origX + dx),
        Math.round(draggingBusbar.origY + dy)
      );
    }

    if (draggingDuct && activeTool === 'select') {
      const dx = (e.clientX - draggingDuct.startClientX) / zoom;
      const dy = (e.clientY - draggingDuct.startClientY) / zoom;
      onMoveDuct(
        draggingDuct.id,
        Math.round(draggingDuct.origX + dx),
        Math.round(draggingDuct.origY + dy)
      );
    }

    if (resizingDuct && activeTool === 'select') {
      const dx = (e.clientX - resizingDuct.startClientX) / zoom;
      const dy = (e.clientY - resizingDuct.startClientY) / zoom;
      const duct = ducts.find((d) => d.id === resizingDuct.id);
      if (duct) {
        if (duct.orientation === 'horizontal') {
          if (resizingDuct.edge === 'end') {
            onResizeDuct(
              duct.id,
              resizingDuct.origX,
              resizingDuct.origY,
              Math.round(resizingDuct.origLengthPx + dx),
              'end'
            );
          } else {
            const nextX = Math.round(resizingDuct.origX + dx);
            const nextLen = Math.round(resizingDuct.origLengthPx - dx);
            onResizeDuct(duct.id, nextX, resizingDuct.origY, nextLen, 'start');
          }
        } else {
          if (resizingDuct.edge === 'end') {
            onResizeDuct(
              duct.id,
              resizingDuct.origX,
              resizingDuct.origY,
              Math.round(resizingDuct.origLengthPx + dy),
              'end'
            );
          } else {
            const nextY = Math.round(resizingDuct.origY + dy);
            const nextLen = Math.round(resizingDuct.origLengthPx - dy);
            onResizeDuct(duct.id, resizingDuct.origX, nextY, nextLen, 'start');
          }
        }
      }
    }

    if (draggingRail && activeTool === 'select') {
      const dx = (e.clientX - draggingRail.startClientX) / zoom;
      const dy = (e.clientY - draggingRail.startClientY) / zoom;
      onMoveRail(
        draggingRail.id,
        Math.round(draggingRail.origX + dx),
        Math.round(draggingRail.origY + dy)
      );
    }

    if (resizingRail && activeTool === 'select') {
      const dx = (e.clientX - resizingRail.startClientX) / zoom;
      const deltaMod = Math.round(dx / MOD_WIDTH);
      const nextModules = Math.max(2, resizingRail.origModules + deltaMod);
      const rail = project.rails.find((r) => r.id === resizingRail.id);
      if (rail && nextModules !== rail.modulesCapacity) {
        onResizeRail(resizingRail.id, nextModules);
      }
    }

    if (draggingCable && activeTool === 'select') {
      const dx = (e.clientX - draggingCable.startClientX) / zoom;
      onMoveCable(draggingCable.id, clampCablePosition(project, draggingCable.origX + dx));
    }

    if (
      pendingPlaceCatalogItem &&
      pendingPlaceCatalogItem.type !== 'WIRING_DUCT' &&
      pendingPlaceCatalogItem.type !== 'BUSBAR' &&
      pendingPlaceCatalogItem.type !== 'CABLE_IN' &&
      pendingPlaceCatalogItem.type !== 'CABLE_OUT' &&
      pendingPlaceCatalogItem.defaultMountType !== 'panel_door'
    ) {
      const nearestRail = project.rails.reduce((prev, curr) =>
        Math.abs(curr.y - pt.y) < Math.abs(prev.y - pt.y) ? curr : prev
      );
      if (Math.abs(nearestRail.y - pt.y) < 110) {
        const railX = nearestRail.x ?? RAIL_LEFT_X;
        const rawMod = Math.floor(((pt.x - railX) / MOD_WIDTH) * 2) / 2;
        const clamped = Math.max(
          0,
          Math.min(nearestRail.modulesCapacity - pendingPlaceCatalogItem.defaultModules, rawMod)
        );
        const itemH = getCatalogItemHeightPx(pendingPlaceCatalogItem);
        const freeSlot = findNearestFreeSlotOnRail(
          project,
          nearestRail.id,
          pendingPlaceCatalogItem.defaultModules,
          clamped,
          undefined,
          itemH
        );
        setHoverSlot({
          railId: nearestRail.id,
          posMod: freeSlot ?? clamped,
          valid: freeSlot !== null,
        });
      } else {
        setHoverSlot(null);
      }
    } else if (hoverSlot) {
      setHoverSlot(null);
    }
  };

  const handleSvgPointerUp = () => {
    commitDraggedWaypoint();
    if (marquee) {
      if (Math.hypot(marquee.curX - marquee.startX, marquee.curY - marquee.startY) > 4) {
        onSetMultiSelection(computeMarqueeMatches(marquee));
      }
      setMarquee(null);
    }
    setIsPanning(false);
    setDraggingComp(null);
    setDraggingBusbar(null);
    setDraggingDuct(null);
    setResizingDuct(null);
    setDraggingRail(null);
    setResizingRail(null);
    setDraggingCable(null);
    setDraggingGroup(null);
  };

  const inferWireType = (roleA: string, roleB: string): WireType => {
    const pair = `${roleA}|${roleB}`;
    if (pair.includes('PE')) return 'PE';
    if (pair.includes('DC12')) return 'DC12';
    if (pair.includes('DC5')) return 'DC5';
    if (pair.includes('DC_PLUS') || pair.includes('DC24')) return 'DC24';
    if (pair.includes('DC_MINUS') || pair.includes('DC0') || pair.includes('COIL_A2')) return 'DC0';
    if (pair.includes('DI') || pair.includes('DO') || pair.includes('SIGNAL') || pair.includes('COIL_A1')) return 'SIGNAL';
    if (pair.includes('N')) return 'N';
    if (pair.includes('L2')) return 'L2';
    if (pair.includes('L3')) return 'L3';
    return 'L1';
  };

  const handleTerminalAction = (
    entityId: string,
    terminalId: string,
    role: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    const coords = getTerminalCoords(project, entityId, terminalId);
    if (!coords) return;

    if (!wireStart) {
      setWireStart({
        entityId,
        terminalId,
        role,
        x: coords.x,
        y: coords.y,
        side: coords.side,
        exitDir: coords.exitDir,
        tier: coords.tier,
      });
      setCursorSvgPos({ x: coords.x, y: coords.y });
      return;
    }

    if (wireStart.entityId === entityId && wireStart.terminalId === terminalId) {
      cancelWireDraft();
      return;
    }

    const wireType = inferWireType(wireStart.role, role);
    onCreateWire({
      fromId: wireStart.entityId,
      fromTerminal: wireStart.terminalId,
      toId: entityId,
      toTerminal: terminalId,
      wireType,
      crossSectionMm2:
        wireType === 'SIGNAL' ||
        wireType === 'DC24' ||
        wireType === 'DC12' ||
        wireType === 'DC5' ||
        wireType === 'DC0'
          ? 1.5
          : 2.5,
      ...(draftWaypoints.length > 0
        ? {
            routeToNearestDuct: false,
            waypoints: draftWaypoints,
          }
        : {}),
    });
    cancelWireDraft();
  };

  const handleRailDrop = (e: React.DragEvent, rail: DinRail) => {
    e.preventDefault();
    e.stopPropagation();
    const raw = e.dataTransfer.getData('application/panel-catalog-id');
    if (!raw) return;
    try {
      const item = JSON.parse(raw) as CatalogItem;
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      const railX = rail.x ?? RAIL_LEFT_X;
      const rawMod = Math.floor(((pt.x - railX) / MOD_WIDTH) * 2) / 2;
      const clamped = Math.max(0, Math.min(rail.modulesCapacity - item.defaultModules, rawMod));
      const freeSlot =
        item.type === 'WIRING_DUCT' ||
        item.type === 'BUSBAR' ||
        item.type === 'CABLE_IN' ||
        item.type === 'CABLE_OUT' ||
        item.defaultMountType === 'panel_door'
          ? clamped
          : findNearestFreeSlotOnRail(
              project,
              rail.id,
              item.defaultModules,
              clamped,
              undefined,
              getCatalogItemHeightPx(item)
            ) ?? clamped;
      onPlaceCatalogItem(item, rail.id, freeSlot, pt);
    } catch {
      // ignore invalid drag payload
    }
  };

  const handleSvgDrop = (e: React.DragEvent<SVGSVGElement>) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/panel-catalog-id');
    if (!raw) return;
    try {
      const item = JSON.parse(raw) as CatalogItem;
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      if (
        item.type === 'WIRING_DUCT' ||
        item.type === 'BUSBAR' ||
        item.type === 'CABLE_IN' ||
        item.type === 'CABLE_OUT' ||
        item.defaultMountType === 'panel_door'
      ) {
        onPlaceCatalogItem(item, project.rails[0]?.id || '', 0, pt);
        return;
      }
      if (project.rails.length === 0) return;
      const nearestRail = project.rails.reduce((prev, curr) =>
        Math.abs(curr.y - pt.y) < Math.abs(prev.y - pt.y) ? curr : prev
      );
      const railX = nearestRail.x ?? RAIL_LEFT_X;
      const rawMod = Math.floor(((pt.x - railX) / MOD_WIDTH) * 2) / 2;
      const clamped = Math.max(0, Math.min(nearestRail.modulesCapacity - item.defaultModules, rawMod));
      const freeSlot =
        findNearestFreeSlotOnRail(
          project,
          nearestRail.id,
          item.defaultModules,
          clamped,
          undefined,
          getCatalogItemHeightPx(item)
        ) ?? clamped;
      onPlaceCatalogItem(item, nearestRail.id, freeSlot, pt);
    } catch {
      // ignore invalid drag payload
    }
  };

  const selectedHierarchyIds = useMemo(() => {
    if (!showCoOverlay || !selectedComponentId) return new Set<string>();
    const set = new Set<string>([selectedComponentId]);
    let curr = project.components.find((c) => c.id === selectedComponentId);
    while (curr?.sourceId) {
      set.add(curr.sourceId);
      curr = project.components.find((c) => c.id === curr?.sourceId);
    }
    for (const c of project.components) {
      if (c.sourceId === selectedComponentId) set.add(c.id);
    }
    return set;
  }, [showCoOverlay, selectedComponentId, project.components]);

  const fixableIssuesCount = useMemo(
    () => simulation.issues.filter((i) => isIssueAutoFixable(i.id)).length,
    [simulation.issues]
  );

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#E6EDF7] dark:bg-[#080C16] relative overflow-hidden transition-colors">
      {/* Canvas Top Validation & Standard Bar */}
      <div className="h-10 px-3 bg-[#F3F6FC] dark:bg-[#0E1525] border-b border-[#D6E0EE] dark:border-slate-800/80 flex items-center justify-between gap-4 shrink-0 z-20 transition-colors">
        <button
          type="button"
          onClick={onToggleDiagnostics}
          className="flex items-center gap-3 px-2 py-1 rounded hover:bg-[#E4ECF7] dark:hover:bg-slate-800/70 transition-colors text-xs font-medium whitespace-nowrap shrink-0"
        >
          {simulation.criticalCount === 0 && simulation.warningCount === 0 && simulation.infoCount === 0 ? (
            <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
              <span className="w-2.5 h-2.5 bg-emerald-400 dark:bg-emerald-500 rounded-[2px] inline-block" />
              All good
            </span>
          ) : (
            <span className="flex items-center gap-3 font-mono-tabular">
              {simulation.criticalCount > 0 && (
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 bg-rose-400 dark:bg-red-500 rounded-[2px] inline-block" />
                  {simulation.criticalCount}
                </span>
              )}
              {simulation.warningCount > 0 && (
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 bg-amber-400 dark:bg-amber-500 rounded-[2px] inline-block" />
                  {simulation.warningCount}
                </span>
              )}
              {simulation.infoCount > 0 && (
                <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                  <span className="w-2.5 h-2.5 bg-indigo-400 dark:bg-blue-500 rounded-[2px] inline-block" />
                  {simulation.infoCount}
                </span>
              )}
              {simulation.criticalCount === 0 && simulation.warningCount === 0 && (
                <span className="text-emerald-700 dark:text-emerald-400 font-sans">All good</span>
              )}
            </span>
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {wireStart && (
            <span className="text-xs text-indigo-700 bg-[#E6EDFF] border border-indigo-300 dark:text-blue-400 dark:bg-blue-950/60 dark:border-blue-500/30 px-2.5 py-0.5 rounded whitespace-nowrap">
              {useNearestDuctForPanel
                ? 'Click destination terminal to finish wire (Right-click or Esc to cancel)'
                : 'Free routing: click canvas to add bend points, click destination terminal to finish (Backspace undo · Esc cancel)'}
            </span>
          )}
          {pendingPlaceCatalogItem && (
            <span className="text-xs text-emerald-800 bg-[#E4F6EC] border border-emerald-300 dark:text-emerald-400 dark:bg-emerald-950/60 dark:border-emerald-500/30 px-2.5 py-0.5 rounded whitespace-nowrap">
              {pendingPlaceCatalogItem.type === 'CABLE_IN' || pendingPlaceCatalogItem.type === 'CABLE_OUT'
                ? `Click top or bottom enclosure wall to place ${pendingPlaceCatalogItem.name}`
                : pendingPlaceCatalogItem.defaultMountType === 'panel_door'
                ? `Click outside the panel enclosure (Panel Door) to place ${pendingPlaceCatalogItem.name}`
                : pendingPlaceCatalogItem.type === 'WIRING_DUCT' || pendingPlaceCatalogItem.type === 'BUSBAR'
                ? `Click anywhere on panel backplate to place ${pendingPlaceCatalogItem.name}`
                : `Click a DIN rail slot to place ${pendingPlaceCatalogItem.name}`}
            </span>
          )}
          <button
            type="button"
            onClick={onAutoRoute}
            disabled={project.components.length === 0}
            className="px-2.5 py-1 rounded border text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap bg-[#EDF4FF] hover:bg-[#DFEAFE] border-indigo-300 text-indigo-700 disabled:opacity-40 disabled:pointer-events-none dark:bg-blue-950/60 dark:hover:bg-blue-900/70 dark:border-blue-500/40 dark:text-blue-300"
            title="Auto-Route: tata ducting 3.5cm, busbar, kabel internal, & kabel masuk/keluar"
          >
            <Route className="w-3.5 h-3.5" />
            <span>Auto-Route</span>
          </button>
          <button
            type="button"
            onClick={() => onAutoFix()}
            disabled={fixableIssuesCount === 0}
            className={`px-2.5 py-1 rounded border text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              fixableIssuesCount > 0
                ? 'bg-[#FEF3DE] hover:bg-[#FDE6BD] border-amber-300 text-amber-800 dark:bg-amber-950/70 dark:hover:bg-amber-900/80 dark:border-amber-500/50 dark:text-amber-300'
                : 'bg-white border-[#D4DFED] text-slate-400 opacity-55 cursor-not-allowed dark:bg-[#131C2E] dark:border-slate-800 dark:text-slate-500'
            }`}
            title={
              fixableIssuesCount > 0
                ? `Auto-Fix ${fixableIssuesCount} masalah (busbar kurang, kabel unwired, kapasitas, overflow)`
                : 'Tidak ada masalah yang perlu di-Auto-Fix'
            }
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Auto-Fix</span>
            {fixableIssuesCount > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200 font-mono-tabular text-[10px]">
                {fixableIssuesCount}
              </span>
            )}
          </button>
          {ducts.length > 0 && (
            <button
              type="button"
              onClick={() => setDuctCoverTranslucent((v) => !v)}
              className={`px-2 py-1 rounded border text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                ductCoverTranslucent
                  ? 'bg-[#E6EDFF] border-indigo-300 text-indigo-700 dark:bg-blue-950/60 dark:border-blue-500/40 dark:text-blue-300'
                  : 'bg-white border-[#D4DFED] text-slate-600 dark:bg-[#131C2E] dark:border-slate-800 dark:text-slate-300'
              }`}
              title="Toggle 3.5cm Slotted Duct Cover Visibility"
            >
              <Columns3 className="w-3 h-3" />
              <span className="hidden md:inline">
                Duct 3.5cm: {ductCoverTranslucent ? 'Covered' : 'Open'}
              </span>
            </button>
          )}
          <div className="flex items-center gap-1 bg-white dark:bg-[#131C2E] border border-[#D4DFED] dark:border-slate-800 rounded px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.1).toFixed(2))))}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              title="Zoom out"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-[11px] font-mono-tabular text-slate-700 dark:text-slate-300 w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.1).toFixed(2))))}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              title="Zoom in"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={fitToView}
              className="px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 hover:text-indigo-700 dark:text-slate-300 dark:hover:text-white flex items-center gap-1 border-l border-[#D4DFED] dark:border-slate-800 ml-0.5 pl-1.5"
              title="Fit enclosure to viewport"
            >
              <Maximize2 className="w-3 h-3" />
              <span className="hidden xl:inline">Fit</span>
            </button>
          </div>
          <span className="px-2.5 py-1 rounded bg-white dark:bg-[#151F33] border border-[#D4DFED] dark:border-slate-800 text-[11px] font-mono-tabular font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            {panelBounds.widthMm}×{panelBounds.heightMm}mm · {project.settings.regime} · {project.settings.voltageV}V
          </span>
        </div>
      </div>

      {/* Expandable Safety & Signal Validation Diagnostics Drawer */}
      {diagnosticsOpen && (
        <div className="bg-[#F5F8FD] dark:bg-[#0E1525] border-b border-[#D6E0EE] dark:border-slate-800 px-4 py-3 z-20 max-h-64 overflow-y-auto dark-scroll">
          <div className="flex items-center justify-between mb-2.5 gap-3">
            <span className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
              Validation Diagnostics · {simulation.issues.length}
            </span>
            <div className="flex items-center gap-2">
              {fixableIssuesCount > 0 && (
                <button
                  type="button"
                  onClick={() => onAutoFix()}
                  className="px-2.5 py-1 rounded bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 dark:bg-amber-950/80 dark:hover:bg-amber-900 dark:border-amber-500/50 dark:text-amber-200 text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <Wrench className="w-3 h-3" />
                  <span>Auto-Fix All ({fixableIssuesCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={onToggleDiagnostics}
                className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              >
                Collapse
              </button>
            </div>
          </div>
          {simulation.issues.length === 0 ? (
            <div className="text-xs text-emerald-700 dark:text-emerald-400 py-2">
              All IEC 60364 thermal, breaking capacity, loop impedance, and PLC signal continuity checks passed.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {simulation.issues.map((issue) => {
                const canFix = isIssueAutoFixable(issue.id);
                return (
                  <div
                    key={issue.id}
                    onClick={() => {
                      if (issue.componentId) onSelectComponent(issue.componentId);
                    }}
                    className={`text-left p-2.5 rounded-md bg-white hover:bg-[#EDF2FA] dark:bg-[#131C2E]/80 dark:hover:bg-[#19243A] border border-[#D8E2F0] dark:border-slate-800/90 transition-colors flex flex-col justify-between gap-2 ${
                      issue.componentId ? 'cursor-pointer' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-start gap-2 mb-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-[2px] mt-1 shrink-0 ${
                            issue.severity === 'critical'
                              ? 'bg-rose-400 dark:bg-red-500'
                              : issue.severity === 'warning'
                              ? 'bg-amber-400 dark:bg-amber-500'
                              : 'bg-indigo-400 dark:bg-blue-500'
                          }`}
                        />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                          {issue.title}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed pl-4.5">
                        {issue.description}
                      </p>
                    </div>
                    <div className="flex items-center justify-between pl-4.5 text-[10px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                      <span>{issue.clause || issue.category}</span>
                      <div className="flex items-center gap-2">
                        {canFix && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAutoFix(issue.id);
                            }}
                            className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 dark:bg-amber-950/70 dark:hover:bg-amber-900 dark:border-amber-500/40 dark:text-amber-200 font-sans text-[10.5px] font-semibold flex items-center gap-1 transition-colors"
                          >
                            <Wrench className="w-2.5 h-2.5" />
                            <span>Fix</span>
                          </button>
                        )}
                        <Flag className="w-3 h-3 text-slate-400 dark:text-slate-600" />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main White Engineering Drawing Sheet Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerLeave={handleViewportPointerUp}
        className={`flex-1 relative overflow-hidden flex items-center justify-center select-none ${
          activeTool === 'pan' || spacePressed
            ? isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : ''
        }`}
      >
        {multiTotalCount > 1 && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-md bg-white/95 dark:bg-[#131C2E]/95 border border-indigo-300 dark:border-blue-500/40 shadow-md text-[11px] text-slate-700 dark:text-slate-200 flex items-center gap-2.5 whitespace-nowrap">
            <span className="font-semibold text-indigo-700 dark:text-blue-300 font-mono-tabular">
              {multiTotalCount} selected
            </span>
            <span className="text-slate-400">·</span>
            <span>Drag any selected item to move &amp; align together</span>
            <button
              type="button"
              onClick={() => onSetMultiSelection(EMPTY_MULTI_SELECTION)}
              className="text-[10.5px] font-medium text-indigo-600 hover:text-indigo-800 dark:text-blue-400 dark:hover:text-blue-200 underline"
            >
              Clear (Esc)
            </button>
          </div>
        )}
        <div
          className="bg-[#FFFFFF] rounded-sm shadow-md dark:shadow-2xl border border-[#CBD6E6] dark:border-slate-300/60 overflow-visible shrink-0"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            width: sheetWidth,
            minWidth: sheetWidth,
            height: sheetHeight,
          }}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${sheetWidth} ${sheetHeight}`}
            width={sheetWidth}
            height={sheetHeight}
            overflow="visible"
            className={`block select-none overflow-visible ${
              activeTool === 'pan' || spacePressed
                ? isPanning
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : activeTool === 'wire'
                ? 'cursor-crosshair'
                : ''
            }`}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerLeave={handleSvgPointerUp}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleSvgDrop}
          >
            <defs>
              <clipPath id="activePanelAreaClip">
                <rect
                  x={panelBounds.x}
                  y={panelBounds.y}
                  width={panelBounds.w}
                  height={panelBounds.h}
                  rx={4}
                />
              </clipPath>
              <linearGradient id="dinRailGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#D1D5DB" />
                <stop offset="18%" stopColor="#F3F4F6" />
                <stop offset="50%" stopColor="#9CA3AF" />
                <stop offset="82%" stopColor="#E5E7EB" />
                <stop offset="100%" stopColor="#9CA3AF" />
              </linearGradient>
              <linearGradient id="bodyGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F1F5F9" />
                <stop offset="50%" stopColor="#E2E8F0" />
                <stop offset="100%" stopColor="#CBD5E1" />
              </linearGradient>
              <linearGradient id="screwGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F8FAFC" />
                <stop offset="50%" stopColor="#CBD5E1" />
                <stop offset="100%" stopColor="#94A3B8" />
              </linearGradient>
              <linearGradient id="brassGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FDE047" />
                <stop offset="50%" stopColor="#CA8A04" />
                <stop offset="100%" stopColor="#A16207" />
              </linearGradient>
            </defs>

            <pattern
              id="panelMinorGrid"
              x={panelBounds.x}
              y={panelBounds.y}
              width="20"
              height="20"
              patternUnits="userSpaceOnUse"
            >
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#E3EBF5" strokeWidth="0.7" />
            </pattern>
            <pattern
              id="panelMajorGrid"
              x={panelBounds.x}
              y={panelBounds.y}
              width="100"
              height="100"
              patternUnits="userSpaceOnUse"
            >
              <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#CEDAE9" strokeWidth="1" />
            </pattern>
            {/* Outer Enclosure Steel Rim */}
            <rect
              data-canvas-bg="true"
              x="0"
              y="0"
              width={sheetWidth}
              height={sheetHeight}
              fill="#EEF3FA"
            />
            {/* Active Panel Backplate Area */}
            <rect
              data-canvas-bg="true"
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="#FAFCFF"
            />
            <rect
              data-canvas-bg="true"
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="url(#panelMinorGrid)"
            />
            <rect
              data-canvas-bg="true"
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="url(#panelMajorGrid)"
            />
            {/* Subtle 100mm millimeter scale markers along active panel border */}
            <g className="pointer-events-none select-none font-mono-tabular">
              {Array.from({ length: Math.floor(panelBounds.w / 200) }).map((_, idx) => {
                const mm = (idx + 1) * 100;
                const gx = panelBounds.x + mm * 2;
                return (
                  <text
                    key={`gx-${mm}`}
                    x={gx + 3}
                    y={panelBounds.y + 10}
                    fontSize="7.5"
                    fontWeight="600"
                    fill="#94A3B8"
                  >
                    {mm}
                  </text>
                );
              })}
              {Array.from({ length: Math.floor(panelBounds.h / 200) }).map((_, idx) => {
                const mm = (idx + 1) * 100;
                const gy = panelBounds.y + mm * 2;
                return (
                  <text
                    key={`gy-${mm}`}
                    x={panelBounds.x + 4}
                    y={gy - 3}
                    fontSize="7.5"
                    fontWeight="600"
                    fill="#94A3B8"
                  >
                    {mm}
                  </text>
                );
              })}
            </g>
            <rect
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="none"
              stroke="#94A3B8"
              strokeWidth={1.2}
              strokeDasharray="6 4"
            />
            <text
              x={panelBounds.right - 8}
              y={panelBounds.bottom - 6}
              textAnchor="end"
              fontSize="9"
              fontWeight="600"
              fill="#64748B"
              className="select-none font-mono-tabular"
            >
              Active Enclosure Area · {panelBounds.widthMm} × {panelBounds.heightMm} mm
            </text>

            {/* ================= EXTERIOR HINGED PANEL DOOR LEAF (OUTSIDE ENCLOSURE) ================= */}
            {showDoorPanelLeaf && (() => {
              const doorX = sheetWidth + DOOR_PANEL_GAP_PX;
              let doorMaxR = doorX + DOOR_PANEL_WIDTH_PX;
              let doorMinY = 0;
              let doorMaxB = sheetHeight;
              for (const dc of doorComponents) {
                const pos = getDoorMountedComponentPosition(dc, panelBounds);
                if (pos.x >= sheetWidth) {
                  doorMaxR = Math.max(doorMaxR, pos.x + DOOR_PILOT_SIZE_PX + 18);
                  doorMinY = Math.min(doorMinY, pos.y - 20);
                  doorMaxB = Math.max(doorMaxB, pos.y + DOOR_PILOT_SIZE_PX + 28);
                }
              }
              const doorW = Math.max(DOOR_PANEL_WIDTH_PX, doorMaxR - doorX);
              const doorH = Math.max(sheetHeight, doorMaxB - doorMinY);
              const hingeY1 = Math.min(sheetHeight - 36, 40);
              const hingeY2 = Math.max(hingeY1 + 40, sheetHeight - 54);
              return (
                <g>
                  {/* Steel hinge straps bridging enclosure right rim to exterior Panel Door */}
                  {[hingeY1, hingeY2].map((hy, hIdx) => (
                    <g key={`door-hinge-${hIdx}`} className="pointer-events-none">
                      <rect
                        x={sheetWidth - 3}
                        y={hy}
                        width={DOOR_PANEL_GAP_PX + 6}
                        height={12}
                        rx={2}
                        fill="#CBD5E1"
                        stroke="#64748B"
                        strokeWidth={0.9}
                      />
                      <circle cx={sheetWidth + DOOR_PANEL_GAP_PX / 2} cy={hy + 6} r={2.4} fill="#475569" />
                    </g>
                  ))}
                  <rect
                    data-canvas-bg="true"
                    x={doorX}
                    y={doorMinY}
                    width={doorW}
                    height={doorH}
                    rx={4}
                    fill="#F1F5F9"
                    stroke="#94A3B8"
                    strokeWidth={1.3}
                  />
                  <rect
                    data-canvas-bg="true"
                    x={doorX + 6}
                    y={doorMinY + 6}
                    width={doorW - 12}
                    height={doorH - 12}
                    rx={3}
                    fill="#F8FAFC"
                    stroke="#CBD5E1"
                    strokeWidth={0.9}
                    strokeDasharray="5 3"
                  />
                  <text
                    x={doorX + doorW / 2}
                    y={doorMinY + 17}
                    textAnchor="middle"
                    fontSize="7.8"
                    fontWeight="700"
                    fill="#475569"
                    className="select-none font-mono-tabular pointer-events-none"
                  >
                    PANEL DOOR · EXT
                  </text>
                </g>
              );
            })()}

            {/* ================= 3.5CM SLOTTED PVC WIRING DUCTING (SEAMLESS CONNECTED NETWORK) ================= */}
            {ductRenderGeoms.length > 0 && (
              <g>
                {/* Layer 1: Unified outer PVC border + solid backing (eliminates junction overlap lines) */}
                {ductRenderGeoms.map(({ duct, w, h }) => (
                  <rect
                    key={`duct-ob-${duct.id}`}
                    x={duct.x - 0.8}
                    y={duct.y - 0.8}
                    width={w + 1.6}
                    height={h + 1.6}
                    rx={3.5}
                    fill="#94A3B8"
                    className="pointer-events-none"
                  />
                ))}
                {ductRenderGeoms.map(({ duct, w, h }) => (
                  <rect
                    key={`duct-of-${duct.id}`}
                    x={duct.x}
                    y={duct.y}
                    width={w}
                    height={h}
                    rx={3}
                    fill="#CBD5E1"
                    className="pointer-events-none"
                  />
                ))}

                {/* Layer 2: Unified recessed inner wiring channel trough */}
                {ductRenderGeoms.map(({ duct, troughRect }) => (
                  <rect
                    key={`duct-tb-${duct.id}`}
                    x={troughRect.x - 0.7}
                    y={troughRect.y - 0.7}
                    width={troughRect.w + 1.4}
                    height={troughRect.h + 1.4}
                    rx={2}
                    fill="#94A3B8"
                    className="pointer-events-none"
                  />
                ))}
                {ductRenderGeoms.map(({ duct, troughRect }) => (
                  <rect
                    key={`duct-tf-${duct.id}`}
                    x={troughRect.x}
                    y={troughRect.y}
                    width={troughRect.w}
                    height={troughRect.h}
                    rx={1.5}
                    fill="#E2E8F0"
                    className="pointer-events-none"
                  />
                ))}

                {/* Layer 3: Junction-aware punch slots, PVC finger teeth, and clear labels */}
                {ductRenderGeoms.map(({ duct, isH, w, h, perp, labelX, labelY }) => {
                  const teethCount = Math.max(2, Math.floor((duct.lengthPx - 14) / 14));
                  const slotsCount = Math.max(1, Math.floor(duct.lengthPx / 120));
                  return (
                    <g key={`duct-det-${duct.id}`} className="pointer-events-none">
                      {Array.from({ length: slotsCount }).map((_, sIdx) => {
                        const sx = isH ? duct.x + 48 + sIdx * 120 : duct.x + w / 2 - 2.5;
                        const sy = isH ? duct.y + h / 2 - 2.5 : duct.y + 48 + sIdx * 120;
                        const sw = isH ? 14 : 5;
                        const sh = isH ? 5 : 14;
                        const insideJunction = perp.some(
                          (o) =>
                            sx + sw > (isH ? o.x : o.x) &&
                            sx < (isH ? o.x + DUCT_WIDTH_PX : o.x + o.lengthPx) &&
                            sy + sh > o.y &&
                            sy < (isH ? o.y + o.lengthPx : o.y + DUCT_WIDTH_PX)
                        );
                        if (insideJunction) return null;
                        return (
                          <rect
                            key={sIdx}
                            x={sx}
                            y={sy}
                            width={sw}
                            height={sh}
                            rx={2.5}
                            fill="#94A3B8"
                            opacity={0.55}
                          />
                        );
                      })}

                      {Array.from({ length: teethCount }).map((_, tIdx) => {
                        const pos = 7 + tIdx * 14;
                        if (isH) {
                          const x1 = duct.x + pos;
                          const x2 = x1 + 6.5;
                          const skipTop = perp.some(
                            (v) =>
                              x2 > v.x + 1 &&
                              x1 < v.x + DUCT_WIDTH_PX - 1 &&
                              v.y < duct.y - 1 &&
                              v.y + v.lengthPx > duct.y + 2
                          );
                          const skipBot = perp.some(
                            (v) =>
                              x2 > v.x + 1 &&
                              x1 < v.x + DUCT_WIDTH_PX - 1 &&
                              v.y + v.lengthPx > duct.y + h + 1 &&
                              v.y < duct.y + h - 2
                          );
                          return (
                            <g key={tIdx}>
                              {!skipTop && (
                                <rect
                                  x={x1}
                                  y={duct.y}
                                  width={6.5}
                                  height={8}
                                  rx={1}
                                  fill="#B8C4D4"
                                  stroke="#94A3B8"
                                  strokeWidth={0.4}
                                />
                              )}
                              {!skipBot && (
                                <rect
                                  x={x1}
                                  y={duct.y + h - 8}
                                  width={6.5}
                                  height={8}
                                  rx={1}
                                  fill="#B8C4D4"
                                  stroke="#94A3B8"
                                  strokeWidth={0.4}
                                />
                              )}
                            </g>
                          );
                        }
                        const y1 = duct.y + pos;
                        const y2 = y1 + 6.5;
                        const skipLeft = perp.some(
                          (hD) =>
                            y2 > hD.y + 1 &&
                            y1 < hD.y + DUCT_WIDTH_PX - 1 &&
                            hD.x < duct.x - 1 &&
                            hD.x + hD.lengthPx > duct.x + 2
                        );
                        const skipRight = perp.some(
                          (hD) =>
                            y2 > hD.y + 1 &&
                            y1 < hD.y + DUCT_WIDTH_PX - 1 &&
                            hD.x + hD.lengthPx > duct.x + w + 1 &&
                            hD.x < duct.x + w - 2
                        );
                        return (
                          <g key={tIdx}>
                            {!skipLeft && (
                              <rect
                                x={duct.x}
                                y={y1}
                                width={8}
                                height={6.5}
                                rx={1}
                                fill="#B8C4D4"
                                stroke="#94A3B8"
                                strokeWidth={0.4}
                              />
                            )}
                            {!skipRight && (
                              <rect
                                x={duct.x + w - 8}
                                y={y1}
                                width={8}
                                height={6.5}
                                rx={1}
                                fill="#B8C4D4"
                                stroke="#94A3B8"
                                strokeWidth={0.4}
                              />
                            )}
                          </g>
                        );
                      })}

                      <text
                        x={labelX}
                        y={labelY}
                        textAnchor={isH ? 'end' : 'middle'}
                        fontSize="7"
                        fontWeight="700"
                        fill="#64748B"
                        className="select-none font-mono-tabular"
                      >
                        {isH ? `${duct.label} · 3.5cm` : '3.5cm'}
                      </text>
                    </g>
                  );
                })}

                {/* Layer 4: Interactive selection, drag-move, and canvas drag-to-resize handles */}
                {ductRenderGeoms.map(({ duct, isH, w, h }) => {
                  const isSelected = selectedDuctId === duct.id || multiDuctSet.has(duct.id);
                  const isManipulating =
                    draggingDuct?.id === duct.id || resizingDuct?.id === duct.id;
                  const canDragDuct = activeTool === 'select' && !pendingPlaceCatalogItem && !spacePressed;
                  return (
                    <g key={`duct-hit-${duct.id}`}>
                      <rect
                        x={duct.x}
                        y={duct.y}
                        width={w}
                        height={h}
                        rx={3}
                        fill="transparent"
                        stroke={isSelected || isManipulating ? '#4F6BED' : 'none'}
                        strokeWidth={isSelected || isManipulating ? 2 : 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (suppressNextClickRef.current) {
                            suppressNextClickRef.current = false;
                            return;
                          }
                          if (e.shiftKey) {
                            toggleEntityInMultiSelection('ducts', duct.id);
                            return;
                          }
                          onSetMultiSelection(EMPTY_MULTI_SELECTION);
                          onSelectDuct(duct.id);
                          onSelectComponent(null);
                          onSelectWire(null);
                          onSelectBusbar(null);
                          onSelectRail(null);
                          onSelectCable(null);
                        }}
                        onPointerDown={(e) => {
                          if (!canDragDuct || e.button !== 0 || e.shiftKey) return;
                          e.stopPropagation();
                          if (multiTotalCount > 1 && multiDuctSet.has(duct.id)) {
                            setDraggingGroup({
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              snapshot: captureSelectionSnapshot(multiSelection),
                            });
                            return;
                          }
                          onSetMultiSelection(EMPTY_MULTI_SELECTION);
                          onSelectDuct(duct.id);
                          onSelectComponent(null);
                          onSelectWire(null);
                          onSelectBusbar(null);
                          onSelectRail(null);
                          onSelectCable(null);
                          setDraggingDuct({
                            id: duct.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origX: duct.x,
                            origY: duct.y,
                          });
                        }}
                        className={
                          wireStart
                            ? 'pointer-events-none'
                            : canDragDuct
                            ? 'cursor-grab active:cursor-grabbing'
                            : undefined
                        }
                      />

                      {canDragDuct &&
                        (['start', 'end'] as const).map((edge) => {
                          const isStart = edge === 'start';
                          const handleX = isH
                            ? isStart
                              ? duct.x - 4
                              : duct.x + w - 4
                            : duct.x + w / 2 - 12;
                          const handleY = isH
                            ? duct.y + h / 2 - 12
                            : isStart
                            ? duct.y - 4
                            : duct.y + h - 4;
                          const handleW = isH ? 8 : 24;
                          const handleH = isH ? 24 : 8;
                          const hitX = isH
                            ? isStart
                              ? duct.x - 7
                              : duct.x + w - 7
                            : duct.x;
                          const hitY = isH
                            ? duct.y
                            : isStart
                            ? duct.y - 7
                            : duct.y + h - 7;
                          const hitW = isH ? 14 : w;
                          const hitH = isH ? h : 14;
                          const activeHandle =
                            isSelected ||
                            (resizingDuct?.id === duct.id && resizingDuct.edge === edge);

                          return (
                            <g
                              key={edge}
                              className={isH ? 'cursor-ew-resize' : 'cursor-ns-resize'}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                onSelectDuct(duct.id);
                                onSelectComponent(null);
                                onSelectWire(null);
                                onSelectBusbar(null);
                                onSelectRail(null);
                                onSelectCable(null);
                                setResizingDuct({
                                  id: duct.id,
                                  edge,
                                  startClientX: e.clientX,
                                  startClientY: e.clientY,
                                  origX: duct.x,
                                  origY: duct.y,
                                  origLengthPx: duct.lengthPx,
                                });
                              }}
                            >
                              <rect x={hitX} y={hitY} width={hitW} height={hitH} fill="transparent" />
                              <rect
                                x={handleX}
                                y={handleY}
                                width={handleW}
                                height={handleH}
                                rx={2.5}
                                fill={activeHandle ? '#4F6BED' : '#CBD5E1'}
                                stroke={activeHandle ? '#312E81' : '#64748B'}
                                strokeWidth={0.9}
                                opacity={activeHandle ? 1 : 0.72}
                              />
                              {isH ? (
                                <line
                                  x1={handleX + handleW / 2}
                                  y1={handleY + 6}
                                  x2={handleX + handleW / 2}
                                  y2={handleY + handleH - 6}
                                  stroke={activeHandle ? '#FFFFFF' : '#475569'}
                                  strokeWidth={1.1}
                                  strokeLinecap="round"
                                />
                              ) : (
                                <line
                                  x1={handleX + 6}
                                  y1={handleY + handleH / 2}
                                  x2={handleX + handleW - 6}
                                  y2={handleY + handleH / 2}
                                  stroke={activeHandle ? '#FFFFFF' : '#475569'}
                                  strokeWidth={1.1}
                                  strokeLinecap="round"
                                />
                              )}
                            </g>
                          );
                        })}

                      {resizingDuct?.id === duct.id && (
                        <g className="pointer-events-none">
                          <rect
                            x={isH ? duct.x + w / 2 - 44 : duct.x + w + 8}
                            y={isH ? Math.max(panelBounds.y + 4, duct.y - 24) : duct.y + h / 2 - 10}
                            width={88}
                            height={18}
                            rx={3}
                            fill="#1E293B"
                          />
                          <text
                            x={isH ? duct.x + w / 2 : duct.x + w + 52}
                            y={isH ? Math.max(panelBounds.y + 4, duct.y - 24) + 12 : duct.y + h / 2 + 2.5}
                            textAnchor="middle"
                            fontSize="9"
                            fontWeight="600"
                            fill="#F8FAFC"
                            className="font-mono-tabular"
                          >
                            {duct.lengthPx}px · {Math.round(duct.lengthPx / 2)}mm
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* ================= DIN RAILS ================= */}
            {project.rails.map((rail) => {
              const railX = rail.x ?? RAIL_LEFT_X;
              const railWidth = rail.modulesCapacity * MOD_WIDTH + 30;
              const slotCount = Math.floor(rail.modulesCapacity);
              const railH = getRailHeightForComponents(rail.id, project.components);
              const isSelected = selectedRailId === rail.id || multiRailSet.has(rail.id);
              const isManipulating = draggingRail?.id === rail.id || resizingRail?.id === rail.id;
              const canDragRail = activeTool === 'select' && !pendingPlaceCatalogItem && !spacePressed;
              return (
                <g
                  key={rail.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleRailDrop(e, rail)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    if (pendingPlaceCatalogItem && hoverSlot && hoverSlot.railId === rail.id) {
                      onPlaceCatalogItem(pendingPlaceCatalogItem, rail.id, hoverSlot.posMod);
                      return;
                    }
                    if (e.shiftKey) {
                      toggleEntityInMultiSelection('rails', rail.id);
                      return;
                    }
                    onSetMultiSelection(EMPTY_MULTI_SELECTION);
                    onSelectRail(rail.id);
                    onSelectComponent(null);
                    onSelectWire(null);
                    onSelectBusbar(null);
                    onSelectDuct(null);
                    onSelectCable(null);
                  }}
                  onPointerDown={(e) => {
                    if (!canDragRail || e.button !== 0 || e.shiftKey) return;
                    e.stopPropagation();
                    if (multiTotalCount > 1 && multiRailSet.has(rail.id)) {
                      setDraggingGroup({
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        snapshot: captureSelectionSnapshot(multiSelection),
                      });
                      return;
                    }
                    setDraggingRail({
                      id: rail.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: railX,
                      origY: rail.y,
                    });
                  }}
                  className={
                    wireStart && !pendingPlaceCatalogItem
                      ? 'pointer-events-none'
                      : canDragRail
                      ? 'cursor-grab active:cursor-grabbing'
                      : undefined
                  }
                >
                  {/* Component envelope guide while selected / moving / resizing */}
                  {(isSelected || isManipulating) && (
                    <rect
                      x={railX}
                      y={rail.y - railH / 2}
                      width={rail.modulesCapacity * MOD_WIDTH}
                      height={railH}
                      rx={3}
                      fill="rgba(79, 107, 237, 0.04)"
                      stroke="#4F6BED"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                      className="pointer-events-none"
                    />
                  )}

                  {(() => {
                    const railTopY = rail.y - railH / 2;
                    let labelY = railTopY - 14;
                    const horzDucts = (project.ducts || []).filter(
                      (d) => d.orientation === 'horizontal'
                    );
                    const overlappingDuct = horzDucts.find(
                      (d) =>
                        labelY - 11 <= d.y + 43 &&
                        labelY + 3 >= d.y - 2 &&
                        railX < d.x + d.lengthPx &&
                        railX + 180 > d.x
                    );
                    const compactMode = Boolean(overlappingDuct);
                    if (overlappingDuct) {
                      labelY = Math.max(overlappingDuct.y + 42 + 9, railTopY - 3);
                      if (labelY > railTopY - 2) {
                        labelY = railTopY - 3;
                      }
                    }
                    const vertLeftDuct = (project.ducts || []).find(
                      (d) => d.orientation === 'vertical' && d.x < railX && d.x + 42 > railX - 18
                    );
                    const labelX = vertLeftDuct ? Math.max(railX, vertLeftDuct.x + 48) : railX - 4;
                    const labelText = `${rail.name} · ${rail.modulesCapacity}m · ${rail.modulesCapacity * 18}mm`;
                    const approxPillW = Math.min(rail.modulesCapacity * MOD_WIDTH, labelText.length * 5.9 + 14);
                    return (
                      <g className="pointer-events-none select-none">
                        {compactMode && (
                          <rect
                            x={labelX - 5}
                            y={labelY - 10}
                            width={approxPillW}
                            height={13}
                            rx={3}
                            fill="rgba(248, 250, 252, 0.92)"
                            stroke="rgba(148, 163, 184, 0.45)"
                            strokeWidth={0.6}
                          />
                        )}
                        <text
                          x={labelX}
                          y={labelY}
                          fontSize={compactMode ? '10' : '12.5'}
                          fontWeight="600"
                          fill={isSelected ? '#4338CA' : '#334155'}
                        >
                          {rail.name}
                          <tspan
                            dx={6}
                            fontSize={compactMode ? '9.5' : '10.5'}
                            fontWeight="500"
                            fill="#64748B"
                            className="font-mono-tabular"
                          >
                            {rail.modulesCapacity}m · {rail.modulesCapacity * 18}mm
                          </tspan>
                        </text>
                      </g>
                    );
                  })()}

                  <rect
                    x={railX - 15}
                    y={rail.y - 24}
                    width={railWidth}
                    height={48}
                    rx={2}
                    fill="url(#dinRailGrad)"
                    stroke={isSelected || isManipulating ? '#4F6BED' : '#94A3B8'}
                    strokeWidth={isSelected || isManipulating ? 2 : 0.8}
                  />
                  <line
                    x1={railX - 15}
                    y1={rail.y - 16}
                    x2={railX - 15 + railWidth}
                    y2={rail.y - 16}
                    stroke="#64748B"
                    strokeWidth={0.7}
                    opacity={0.5}
                  />
                  <line
                    x1={railX - 15}
                    y1={rail.y + 16}
                    x2={railX - 15 + railWidth}
                    y2={rail.y + 16}
                    stroke="#64748B"
                    strokeWidth={0.7}
                    opacity={0.5}
                  />

                  {/* Subtle left move grip dots */}
                  <g className="pointer-events-none" opacity={isSelected ? 0.9 : 0.45}>
                    <line x1={railX - 10} y1={rail.y - 8} x2={railX - 10} y2={rail.y + 8} stroke="#475569" strokeWidth={1.3} strokeLinecap="round" />
                    <line x1={railX - 6} y1={rail.y - 8} x2={railX - 6} y2={rail.y + 8} stroke="#475569" strokeWidth={1.3} strokeLinecap="round" />
                  </g>

                  {Array.from({ length: slotCount }).map((_, idx) => (
                    <rect
                      key={idx}
                      x={railX + idx * MOD_WIDTH + MOD_WIDTH / 2 - 12}
                      y={rail.y - 4.5}
                      width={24}
                      height={9}
                      rx={4.5}
                      fill="#475569"
                      stroke="#334155"
                      strokeWidth={0.7}
                    />
                  ))}

                  {/* Right-edge resize handle for adjusting DIN rail width */}
                  {canDragRail && (
                    <g
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectRail(rail.id);
                        onSelectComponent(null);
                        onSelectWire(null);
                        onSelectBusbar(null);
                        onSelectDuct(null);
                        onSelectCable(null);
                        setResizingRail({
                          id: rail.id,
                          startClientX: e.clientX,
                          origModules: rail.modulesCapacity,
                        });
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="cursor-ew-resize"
                    >
                      <rect
                        x={railX - 15 + railWidth - 6}
                        y={rail.y - 24}
                        width={14}
                        height={48}
                        fill="transparent"
                      />
                      <rect
                        x={railX - 15 + railWidth - 4}
                        y={rail.y - 14}
                        width={8}
                        height={28}
                        rx={2.5}
                        fill={isSelected || resizingRail?.id === rail.id ? '#4F6BED' : '#CBD5E1'}
                        stroke={isSelected || resizingRail?.id === rail.id ? '#312E81' : '#64748B'}
                        strokeWidth={0.9}
                      />
                      <line
                        x1={railX - 15 + railWidth}
                        y1={rail.y - 7}
                        x2={railX - 15 + railWidth}
                        y2={rail.y + 7}
                        stroke={isSelected || resizingRail?.id === rail.id ? '#FFFFFF' : '#475569'}
                        strokeWidth={1.1}
                        strokeLinecap="round"
                      />
                    </g>
                  )}

                  {hoverSlot && hoverSlot.railId === rail.id && pendingPlaceCatalogItem && (() => {
                    const hoverH = getCatalogItemHeightPx(pendingPlaceCatalogItem);
                    return (
                      <rect
                        x={railX + hoverSlot.posMod * MOD_WIDTH}
                        y={rail.y - hoverH / 2}
                        width={pendingPlaceCatalogItem.defaultModules * MOD_WIDTH}
                        height={hoverH}
                        rx={4}
                        fill={hoverSlot.valid ? 'rgba(79, 107, 237, 0.14)' : 'rgba(239, 68, 68, 0.14)'}
                        stroke={hoverSlot.valid ? '#4F6BED' : '#EF4444'}
                        strokeWidth={1.8}
                        strokeDasharray="4 3"
                      />
                    );
                  })()}
                </g>
              );
            })}

            {/* ================= WIRES (INTERNAL DUCTED + EXTERNAL DOOR HARNESS / FREE ROUTES) ================= */}
            {(() => {
              const grommets = new Map<string, { x: number; y: number; side: 'left' | 'right' | 'top' | 'bottom' }>();
              const renderedWires = project.wires
                .map((wire, idx) => ({ wire, idx }))
                .sort(
                  (a, b) =>
                    (b.wire.crossSectionMm2 ?? 2.5) - (a.wire.crossSectionMm2 ?? 2.5) ||
                    a.idx - b.idx
                )
                .map(({ wire, idx }) => {
                  const p1 = getTerminalCoords(project, wire.fromId, wire.fromTerminal);
                  const p2 = getTerminalCoords(project, wire.toId, wire.toTerminal);
                  if (!p1 || !p2) return null;
                  const wireIsDoorExt = isDoorExternalWire(project, wire);
                  const wireIsExt = wireIsDoorExt || isExternalWire(project, wire);
                  const wireUseNearestDuct =
                    wire.routeToNearestDuct ?? useNearestDuctForPanel;
                  const activeWaypoints =
                    draggingWaypoint?.wireId === wire.id
                      ? draggingWaypoint.waypoints
                      : wire.waypoints;
                  let pathD: string;
                  if (wireUseNearestDuct) {
                    if (wireIsDoorExt || isPointOutsideBounds(p1, panelBounds) || isPointOutsideBounds(p2, panelBounds)) {
                      const extRoute = computeExternalDoorWireRoute(
                        p1,
                        p2,
                        idx,
                        ducts,
                        panelBounds,
                        componentRects
                      );
                      pathD = extRoute.pathD;
                      if (extRoute.grommetPt) {
                        const gKey = `${extRoute.grommetPt.side}-${Math.round(extRoute.grommetPt.x / 10)}-${Math.round(extRoute.grommetPt.y / 14)}`;
                        if (!grommets.has(gKey)) {
                          grommets.set(gKey, extRoute.grommetPt);
                        }
                      }
                    } else {
                      pathD = buildRoundedOrthogonalPath(p1, p2, idx, ducts, panelBounds, componentRects);
                    }
                  } else {
                    pathD = buildFreeWirePath(p1, p2, activeWaypoints);
                  }
                  const isSelected = selectedWireId === wire.id;
                  const isEnergized = simulation.energizedWireIds[wire.id];
                  const isFaulted = simulation.faultedWireIds[wire.id];
                  const baseColor = isFaulted ? '#EF4444' : WIRE_COLORS[wire.wireType] || '#3B82F6';
                  const wireBaseW = getWireStrokeWidth(wire.crossSectionMm2);
                  const strokeW = isSelected ? wireBaseW + 1.2 : wireBaseW;

                  return (
                    <g
                      key={wire.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectWire(wire.id);
                        onSelectComponent(null);
                        onSelectBusbar(null);
                        onSelectDuct(null);
                        onSelectRail(null);
                        onSelectCable(null);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onDeleteWire(wire.id);
                      }}
                      className={wireStart ? 'pointer-events-none' : 'cursor-pointer'}
                    >
                      <path d={pathD} fill="none" stroke="transparent" strokeWidth={Math.max(12, strokeW + 8)} />
                      {/* External flexible door-harness jacket / sheath underlay */}
                      {wireIsDoorExt && (
                        <path
                          d={pathD}
                          fill="none"
                          stroke="#475569"
                          strokeWidth={strokeW + 3.2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray="4 2.5"
                          opacity={0.34}
                        />
                      )}
                      {/* Subtle physical depth shadow inside duct */}
                      <path
                        d={pathD}
                        fill="none"
                        stroke={wireIsExt ? 'rgba(15,23,42,0.2)' : 'rgba(15,23,42,0.16)'}
                        strokeWidth={strokeW + 1.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {isSelected && (
                        <path
                          d={pathD}
                          fill="none"
                          stroke="#4F6BED"
                          strokeWidth={strokeW + 4.4}
                          strokeLinecap="round"
                          opacity={0.35}
                        />
                      )}
                      {isEnergized && !isFaulted && (
                        <path
                          d={pathD}
                          fill="none"
                          stroke={baseColor}
                          strokeWidth={strokeW + 3.0}
                          strokeLinecap="round"
                          opacity={0.22}
                        />
                      )}
                      <path
                        d={pathD}
                        fill="none"
                        stroke={baseColor}
                        strokeWidth={strokeW}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  );
                });

              return (
                <g>
                  {renderedWires}
                  {/* Rubber Door Harness Pass-Through Grommets on Enclosure Rim */}
                  {Array.from(grommets.entries()).map(([gKey, gp]) => {
                    const isHorizWall = gp.side === 'top' || gp.side === 'bottom';
                    return (
                      <g key={`door-grommet-${gKey}`} className="pointer-events-none">
                        {isHorizWall ? (
                          <>
                            <rect
                              x={gp.x - 10}
                              y={gp.y - 4.5}
                              width={20}
                              height={9}
                              rx={2.5}
                              fill="#334155"
                              stroke="#0F172A"
                              strokeWidth={0.9}
                            />
                            <rect x={gp.x - 7} y={gp.y - 2} width={14} height={4} rx={1} fill="#64748B" />
                          </>
                        ) : (
                          <>
                            <rect
                              x={gp.x - 4.5}
                              y={gp.y - 10}
                              width={9}
                              height={20}
                              rx={2.5}
                              fill="#334155"
                              stroke="#0F172A"
                              strokeWidth={0.9}
                            />
                            <rect x={gp.x - 2} y={gp.y - 7} width={4} height={14} rx={1} fill="#64748B" />
                          </>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })()}

            {/* Translucent snap-on PVC duct cover layer when Covered mode is active */}
            {ductCoverTranslucent && ductRenderGeoms.length > 0 && (
              <g opacity={0.48} className="pointer-events-none">
                {ductRenderGeoms.map(({ duct, troughRect }) => (
                  <rect
                    key={`cover-b-${duct.id}`}
                    x={troughRect.x - 2.5}
                    y={troughRect.y - 2.5}
                    width={troughRect.w + 5}
                    height={troughRect.h + 5}
                    rx={2.5}
                    fill="#94A3B8"
                  />
                ))}
                {ductRenderGeoms.map(({ duct, troughRect }) => (
                  <rect
                    key={`cover-f-${duct.id}`}
                    x={troughRect.x - 1.5}
                    y={troughRect.y - 1.5}
                    width={troughRect.w + 3}
                    height={troughRect.h + 3}
                    rx={2}
                    fill="#DCE4EF"
                  />
                ))}
              </g>
            )}

            {wireStart && cursorSvgPos && (
              <g className="pointer-events-none">
                <path
                  d={
                    useNearestDuctForPanel
                      ? buildRoundedOrthogonalPath(
                          {
                            x: wireStart.x,
                            y: wireStart.y,
                            side: wireStart.side ?? 'top',
                            exitDir: wireStart.exitDir,
                            tier: wireStart.tier,
                          },
                          isPointOutsideBounds(wireStart, panelBounds) ||
                            isPointOutsideBounds(cursorSvgPos, panelBounds)
                            ? { x: cursorSvgPos.x, y: cursorSvgPos.y }
                            : clampWirePoint({ x: cursorSvgPos.x, y: cursorSvgPos.y }, panelBounds),
                          0,
                          ducts,
                          panelBounds,
                          componentRects
                        )
                      : buildFreeWirePath(
                          {
                            x: wireStart.x,
                            y: wireStart.y,
                            side: wireStart.side ?? 'top',
                            exitDir: wireStart.exitDir,
                          },
                          { x: cursorSvgPos.x, y: cursorSvgPos.y },
                          draftWaypoints.length > 0 ? draftWaypoints : undefined
                        )
                  }
                  fill="none"
                  stroke="#4F6BED"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
                {!useNearestDuctForPanel &&
                  draftWaypoints.map((wp, idx) => (
                    <circle
                      key={`draft-wp-${idx}`}
                      cx={wp.x}
                      cy={wp.y}
                      r={4}
                      fill="#FFFFFF"
                      stroke="#4F6BED"
                      strokeWidth={1.8}
                    />
                  ))}
              </g>
            )}

            {/* ================= DIN RAIL & BACKPLATE COMPONENTS ================= */}
            {project.components
              .filter((comp) => !isPanelDoorMounted(comp))
              .map((comp) => {
                const rail = project.rails.find((r) => r.id === comp.railId);
                if (!rail) return null;
                const railX = rail.x ?? RAIL_LEFT_X;
                const compH = getComponentHeightPx(comp);
                const x = railX + comp.positionMod * MOD_WIDTH;
                const y = rail.y - compH / 2;
              const terms = getTerminalsForComponent(comp);
              const dimmed =
                showCoOverlay &&
                selectedComponentId &&
                selectedHierarchyIds.size > 0 &&
                !selectedHierarchyIds.has(comp.id);

              return (
                <g
                  key={comp.id}
                  transform={`translate(${x}, ${y})`}
                  opacity={dimmed ? 0.35 : 1}
                >
                  <DinComponentSvg
                    component={comp}
                    terminals={terms}
                    elecState={simulation.componentStates[comp.id]}
                    selected={selectedComponentId === comp.id || multiCompSet.has(comp.id)}
                    showIkOverlay={showIkOverlay}
                    wiringActive={activeTool === 'wire' || wireStart !== null}
                    hoveredTerminalKey={hoveredTerminalKey}
                    activeWireStartKey={
                      wireStart ? `${wireStart.entityId}::${wireStart.terminalId}` : null
                    }
                    onSelect={(e) => {
                      e.stopPropagation();
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
                        return;
                      }
                      if (e.shiftKey) {
                        toggleEntityInMultiSelection('components', comp.id);
                        return;
                      }
                      onSetMultiSelection(EMPTY_MULTI_SELECTION);
                      onSelectComponent(comp.id);
                      onSelectWire(null);
                      onSelectBusbar(null);
                      onSelectDuct(null);
                      onSelectRail(null);
                      onSelectCable(null);
                    }}
                    onToggleBreaker={(e) => {
                      e.stopPropagation();
                      onToggleBreaker(comp.id);
                    }}
                    onTestRcd={(e) => {
                      e.stopPropagation();
                      onTestRcd(comp.id);
                    }}
                    onTerminalClick={(term: TerminalDef, e) =>
                      handleTerminalAction(comp.id, term.id, term.role, e)
                    }
                    onTerminalHover={(term) =>
                      setHoveredTerminalKey(term ? `${comp.id}::${term.id}` : null)
                    }
                    onDragStart={(e) => {
                      if (activeTool !== 'select' || spacePressed || e.button !== 0 || e.shiftKey) return;
                      e.stopPropagation();
                      if (multiTotalCount > 1 && multiCompSet.has(comp.id)) {
                        setDraggingGroup({
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          snapshot: captureSelectionSnapshot(multiSelection),
                        });
                        return;
                      }
                      setDraggingComp({
                        id: comp.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origPosMod: comp.positionMod,
                        origRailId: comp.railId,
                      });
                    }}
                  />
                </g>
              );
            })}

            {/* ================= MOVABLE DISTRIBUTION BUSBAR BLOCKS ================= */}
            {project.busbars.map((bus: BusbarBlock) => {
              const isVertical = bus.orientation ? bus.orientation === 'vertical' : bus.kind === 'PE';
              const w = isVertical ? 22 : bus.terminalsCount * 18 + 10;
              const h = isVertical ? bus.terminalsCount * 18 + 10 : 22;
              const busSpec = getBusbarKindSpec(bus.kind, bus.label);
              const holderColor =
                bus.color === 'green'
                  ? '#15803D'
                  : bus.color === 'blue'
                  ? '#1D4ED8'
                  : bus.color === 'red'
                  ? '#DC2626'
                  : bus.color === 'orange'
                  ? '#EA580C'
                  : bus.color === 'purple'
                  ? '#7C3AED'
                  : bus.color === 'brown'
                  ? '#8B5A2B'
                  : bus.color === 'gray'
                  ? '#475569'
                  : bus.color === 'amber'
                  ? '#A16207'
                  : bus.color === 'slate'
                  ? '#334155'
                  : busSpec.holderHex;
              const isSelected = selectedBusbarId === bus.id || multiBusSet.has(bus.id);
              const badgeText = bus.label || busSpec.label;

              return (
                <g
                  key={bus.id}
                  transform={`translate(${bus.x}, ${bus.y})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    if (e.shiftKey) {
                      toggleEntityInMultiSelection('busbars', bus.id);
                      return;
                    }
                    onSetMultiSelection(EMPTY_MULTI_SELECTION);
                    onSelectBusbar(bus.id);
                    onSelectComponent(null);
                    onSelectWire(null);
                    onSelectDuct(null);
                    onSelectRail(null);
                    onSelectCable(null);
                  }}
                  onPointerDown={(e) => {
                    if (activeTool !== 'select' || spacePressed || e.button !== 0 || e.shiftKey) return;
                    e.stopPropagation();
                    if (multiTotalCount > 1 && multiBusSet.has(bus.id)) {
                      setDraggingGroup({
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        snapshot: captureSelectionSnapshot(multiSelection),
                      });
                      return;
                    }
                    setDraggingBusbar({
                      id: bus.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: bus.x,
                      origY: bus.y,
                    });
                  }}
                  className="cursor-grab active:cursor-grabbing"
                >
                  <rect
                    x={-3}
                    y={-3}
                    width={w + 6}
                    height={h + 6}
                    rx={4}
                    fill={holderColor}
                    stroke={isSelected ? '#4F6BED' : '#1E293B'}
                    strokeWidth={isSelected ? 2 : 0.8}
                  />
                  <rect x={1} y={1} width={w - 2} height={h - 2} rx={2} fill="url(#brassGrad)" />
                  <rect
                    x={isVertical ? 1 : 0}
                    y={isVertical ? -22 : h + 6}
                    width={Math.max(22, badgeText.length * 7.2 + 8)}
                    height={16}
                    rx={2.5}
                    fill={holderColor}
                  />
                  <text
                    x={isVertical ? 12 : Math.max(22, badgeText.length * 7.2 + 8) / 2}
                    y={isVertical ? -11 : h + 17}
                    textAnchor="middle"
                    fontSize="9"
                    fontWeight="700"
                    fill="#F8FAFC"
                  >
                    {badgeText}
                  </text>

                  {Array.from({ length: bus.terminalsCount }).map((_, idx) => {
                    const cx = isVertical ? 11 : 14 + idx * 18;
                    const cy = isVertical ? 14 + idx * 18 : 11;
                    const pinId = `pin-${idx}`;
                    const key = `${bus.id}::${pinId}`;
                    const hovered = hoveredTerminalKey === key;
                    const start =
                      wireStart?.entityId === bus.id && wireStart?.terminalId === pinId;
                    const role =
                      busSpec.kind === 'DC12_PLUS'
                        ? 'DC12'
                        : busSpec.kind === 'DC5_PLUS'
                        ? 'DC5'
                        : busSpec.terminalRole;

                    return (
                      <g
                        key={pinId}
                        className="cursor-crosshair"
                        onClick={(e) => handleTerminalAction(bus.id, pinId, role, e)}
                        onMouseEnter={() => setHoveredTerminalKey(key)}
                        onMouseLeave={() => setHoveredTerminalKey(null)}
                      >
                        <circle
                          cx={cx}
                          cy={cy}
                          r={6.5}
                          fill="#FEF08A"
                          stroke={start ? '#4F6BED' : hovered ? '#3B82F6' : '#854D0E'}
                          strokeWidth={start || hovered ? 2 : 0.9}
                        />
                        <path
                          d={`M${cx - 3} ${cy} H${cx + 3} M${cx} ${cy - 3} V${cy + 3}`}
                          stroke="#713F12"
                          strokeWidth={1.2}
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* ================= PANEL DOOR MOUNTED HARDWARE (Ø22mm PILOT LAMPS) ================= */}
            {project.components
              .filter((comp) => isPanelDoorMounted(comp))
              .map((comp) => {
                const pos = getDoorMountedComponentPosition(comp, panelBounds);
                const terms = getTerminalsForComponent(comp);
                const dimmed =
                  showCoOverlay &&
                  selectedComponentId &&
                  selectedHierarchyIds.size > 0 &&
                  !selectedHierarchyIds.has(comp.id);

                return (
                  <g
                    key={comp.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={dimmed ? 0.35 : 1}
                  >
                    <DinComponentSvg
                      component={comp}
                      terminals={terms}
                      elecState={simulation.componentStates[comp.id]}
                      selected={selectedComponentId === comp.id || multiCompSet.has(comp.id)}
                      showIkOverlay={showIkOverlay}
                      wiringActive={activeTool === 'wire' || wireStart !== null}
                      hoveredTerminalKey={hoveredTerminalKey}
                      activeWireStartKey={
                        wireStart ? `${wireStart.entityId}::${wireStart.terminalId}` : null
                      }
                      onSelect={(e) => {
                        e.stopPropagation();
                        if (suppressNextClickRef.current) {
                          suppressNextClickRef.current = false;
                          return;
                        }
                        if (e.shiftKey) {
                          toggleEntityInMultiSelection('components', comp.id);
                          return;
                        }
                        onSetMultiSelection(EMPTY_MULTI_SELECTION);
                        onSelectComponent(comp.id);
                        onSelectWire(null);
                        onSelectBusbar(null);
                        onSelectDuct(null);
                        onSelectRail(null);
                        onSelectCable(null);
                      }}
                      onToggleBreaker={(e) => {
                        e.stopPropagation();
                        onToggleBreaker(comp.id);
                      }}
                      onTestRcd={(e) => {
                        e.stopPropagation();
                        onTestRcd(comp.id);
                      }}
                      onTerminalClick={(term: TerminalDef, e) =>
                        handleTerminalAction(comp.id, term.id, term.role, e)
                      }
                      onTerminalHover={(term) =>
                        setHoveredTerminalKey(term ? `${comp.id}::${term.id}` : null)
                      }
                      onDragStart={(e) => {
                        if (activeTool !== 'select' || spacePressed || e.button !== 0 || e.shiftKey) return;
                        e.stopPropagation();
                        if (multiTotalCount > 1 && multiCompSet.has(comp.id)) {
                          setDraggingGroup({
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            snapshot: captureSelectionSnapshot(multiSelection),
                          });
                          return;
                        }
                        setDraggingComp({
                          id: comp.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origPosMod: comp.positionMod,
                          origRailId: comp.railId,
                          isDoor: true,
                          origMountX: pos.x,
                          origMountY: pos.y,
                        });
                      }}
                    />
                  </g>
                );
              })}

            {/* ================= EXTERNAL FIELD CABLES (CABLE IN & CABLE OUT) ================= */}
            {(project.cables || []).map((cable: PanelCable) => {
              const cores = getCableCoreTerminals(cable);
              const spec = FIELD_CABLE_SPECS[cable.cableType] || FIELD_CABLE_SPECS.NYM;
              const sheathW = getFieldCableSheathWidthPx(cable);
              const glandW = getCableGlandWidthPx(cores.length, sheathW);
              const coreStrokeW = Math.max(2.1, Math.min(11.5, getWireStrokeWidth(cable.crossSectionMm2)));
              const isTop = cable.entrySide === 'top';
              const isIn = cable.direction === 'in';
              const wallY = isTop ? panelBounds.y : panelBounds.bottom;
              const badgeStagger = cableStaggerMap.get(cable.id) ?? 0;
              const tailExt = (sheathW >= 32 ? 96 : 82) + badgeStagger * 26;
              const sweepDx = isIn ? -34 : 34;
              const outerEndX = cable.x + sweepDx;
              const outerEndY = isTop ? wallY - tailExt : wallY + tailExt;
              const ctrl1X = outerEndX;
              const ctrl1Y = isTop ? wallY - tailExt * 0.48 : wallY + tailExt * 0.48;
              const ctrl2X = cable.x;
              const ctrl2Y = isTop ? wallY - 46 : wallY + 46;
              const glandMouthY = isTop ? wallY - 12 : wallY + 12;
              const outerCableD = `M ${outerEndX} ${outerEndY} C ${ctrl1X} ${ctrl1Y}, ${ctrl2X} ${ctrl2Y}, ${cable.x} ${glandMouthY}`;
              const armorCollarY1 = isTop ? wallY - 22 : wallY + 13;
              const armorCollarH = 9;
              const armorTickCount = Math.max(4, Math.floor((sheathW - 4) / 4));
              const armorTickStep = (sheathW - 6) / Math.max(1, armorTickCount - 1);
              const midLabelPt = {
                x: cable.x + sweepDx * 0.46,
                y: isTop ? wallY - (tailExt * 0.56 + badgeStagger * 6) : wallY + (tailExt * 0.56 + badgeStagger * 6),
              };
              const collarW = Math.max(24, Math.min(48, Math.max(cable.label.length * 4.8 + 10, sheathW * 0.65)));
              const isSelected = selectedCableId === cable.id;
              const cableSim = simulation.cableStates?.[cable.id];
              const isEnergized = Boolean(cableSim?.energized);

              const glandFill =
                spec.glandTone === 'brass'
                  ? '#D97706'
                  : spec.glandTone === 'nickel'
                  ? '#94A3B8'
                  : '#475569';
              const glandStroke =
                spec.glandTone === 'brass'
                  ? '#78350F'
                  : spec.glandTone === 'nickel'
                  ? '#334155'
                  : '#0F172A';
              const specText = `${cable.cableType} ${cable.cores}×${cable.crossSectionMm2}mm²`;

              return (
                <g
                  key={cable.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSetMultiSelection(EMPTY_MULTI_SELECTION);
                    onSelectCable(cable.id);
                    onSelectComponent(null);
                    onSelectWire(null);
                    onSelectBusbar(null);
                    onSelectDuct(null);
                    onSelectRail(null);
                  }}
                  onPointerDown={(e) => {
                    if (activeTool !== 'select' || spacePressed || e.button !== 0 || e.shiftKey) return;
                    e.stopPropagation();
                    setDraggingCable({
                      id: cable.id,
                      startClientX: e.clientX,
                      origX: cable.x,
                    });
                  }}
                  className={activeTool === 'select' ? 'cursor-ew-resize' : 'cursor-pointer'}
                >
                  {/* Selection halo */}
                  {isSelected && (
                    <path
                      d={outerCableD}
                      fill="none"
                      stroke="#4F6BED"
                      strokeWidth={sheathW + 8}
                      strokeLinecap="round"
                      opacity={0.28}
                    />
                  )}

                  {/* Subtle drop shadow under sweeping physical outer cable */}
                  <path
                    d={outerCableD}
                    fill="none"
                    stroke="rgba(15, 23, 42, 0.2)"
                    strokeWidth={sheathW + 3}
                    strokeLinecap="round"
                  />

                  {/* Outer jacket border */}
                  <path
                    d={outerCableD}
                    fill="none"
                    stroke={spec.jacketBorderColor}
                    strokeWidth={sheathW + 2}
                    strokeLinecap="round"
                  />

                  {/* Main PVC/XLPE cable outer jacket */}
                  <path
                    d={outerCableD}
                    fill="none"
                    stroke={spec.jacketColor}
                    strokeWidth={sheathW}
                    strokeLinecap="round"
                  />

                  {/* Longitudinal glossy round-cable shading highlight */}
                  <path
                    d={outerCableD}
                    fill="none"
                    stroke="rgba(255,255,255,0.18)"
                    strokeWidth={Math.max(2, sheathW * 0.28)}
                    strokeLinecap="round"
                  />

                  {/* N2XY XLPE Red Tracer Stripe */}
                  {spec.stripeColor && (
                    <path
                      d={outerCableD}
                      fill="none"
                      stroke={spec.stripeColor}
                      strokeWidth={2.4}
                      strokeLinecap="round"
                      opacity={0.92}
                    />
                  )}

                  {/* NYFGBY Galvanized Steel Wire Armor (SWA) pattern + stripped armor collar */}
                  {spec.armoured && (
                    <>
                      <path
                        d={outerCableD}
                        fill="none"
                        stroke="#94A3B8"
                        strokeWidth={sheathW * 0.65}
                        strokeDasharray="2 3.5"
                        opacity={0.45}
                      />
                      <rect
                        x={cable.x - sheathW / 2 - 1}
                        y={armorCollarY1}
                        width={sheathW + 2}
                        height={armorCollarH}
                        rx={1.5}
                        fill="#CBD5E1"
                        stroke="#475569"
                        strokeWidth={0.9}
                      />
                      {Array.from({ length: armorTickCount }).map((_, aIdx) => (
                        <line
                          key={aIdx}
                          x1={cable.x - sheathW / 2 + 2 + aIdx * armorTickStep}
                          y1={armorCollarY1 + 1}
                          x2={cable.x - sheathW / 2 + 4 + aIdx * armorTickStep}
                          y2={armorCollarY1 + armorCollarH - 1}
                          stroke="#475569"
                          strokeWidth={1}
                        />
                      ))}
                    </>
                  )}

                  {/* LiYCY Tinned-Copper Braided Shield Collar */}
                  {spec.shielded && (
                    <rect
                      x={cable.x - sheathW / 2 - 0.5}
                      y={armorCollarY1}
                      width={sheathW + 1}
                      height={7}
                      rx={1.5}
                      fill="#E2E8F0"
                      stroke="#64748B"
                      strokeWidth={0.8}
                      strokeDasharray="1.5 1.5"
                    />
                  )}

                  {/* Wrap-around yellow/white heat-shrink cable ID collar */}
                  <g transform={`translate(${midLabelPt.x}, ${midLabelPt.y})`}>
                    <rect
                      x={-collarW / 2}
                      y={-5.5}
                      width={collarW}
                      height={11}
                      rx={2}
                      fill={isIn ? '#FEF08A' : '#E0F2FE'}
                      stroke={isIn ? '#CA8A04' : '#0284C7'}
                      strokeWidth={0.8}
                    />
                    <text
                      x={0}
                      y={2.5}
                      textAnchor="middle"
                      fontSize="6.5"
                      fontWeight="800"
                      fill="#0F172A"
                      className="font-mono-tabular select-none"
                    >
                      {cable.label}
                    </text>
                  </g>

                  {/* Hex PG/M Cable Gland Nut + Locknut Collar seated on enclosure wall */}
                  <rect
                    x={cable.x - (sheathW + 10) / 2}
                    y={isTop ? wallY - 14 : wallY + 4}
                    width={sheathW + 10}
                    height={10}
                    rx={2}
                    fill={glandFill}
                    stroke={glandStroke}
                    strokeWidth={0.95}
                  />
                  {/* Hex facet lines */}
                  <line
                    x1={cable.x - (sheathW + 10) / 4}
                    y1={isTop ? wallY - 14 : wallY + 4}
                    x2={cable.x - (sheathW + 10) / 4}
                    y2={isTop ? wallY - 4 : wallY + 14}
                    stroke={glandStroke}
                    strokeWidth={0.7}
                    opacity={0.7}
                  />
                  <line
                    x1={cable.x + (sheathW + 10) / 4}
                    y1={isTop ? wallY - 14 : wallY + 4}
                    x2={cable.x + (sheathW + 10) / 4}
                    y2={isTop ? wallY - 4 : wallY + 14}
                    stroke={glandStroke}
                    strokeWidth={0.7}
                    opacity={0.7}
                  />
                  {/* Enclosure inside locknut */}
                  <rect
                    x={cable.x - glandW / 2}
                    y={wallY - 4}
                    width={glandW}
                    height={9}
                    rx={2}
                    fill="#F8FAFC"
                    stroke={isSelected ? '#4F6BED' : '#475569'}
                    strokeWidth={isSelected ? 1.8 : 1}
                  />

                  {/* Direction & Spec Tag next to cable tail */}
                  <g transform={`translate(${outerEndX}, ${isTop ? outerEndY - 14 : outerEndY + 16})`}>
                    <rect
                      x={-Math.max(52, specText.length * 3.1 + 22)}
                      y={-10}
                      width={Math.max(104, specText.length * 6.2 + 44)}
                      height={20}
                      rx={4}
                      fill={isSelected ? '#EEF2FF' : '#FFFFFF'}
                      stroke={isSelected ? '#4F6BED' : isIn ? '#10B981' : '#3B82F6'}
                      strokeWidth={isSelected ? 1.6 : 1.1}
                    />
                    <rect
                      x={-Math.max(52, specText.length * 3.1 + 22) + 3}
                      y={-7}
                      width={26}
                      height={14}
                      rx={2.5}
                      fill={isIn ? '#059669' : '#2563EB'}
                    />
                    <text
                      x={-Math.max(52, specText.length * 3.1 + 22) + 16}
                      y={3}
                      textAnchor="middle"
                      fontSize="8"
                      fontWeight="800"
                      fill="#FFFFFF"
                    >
                      {isIn ? (isTop ? '↓ IN' : '↑ IN') : isTop ? '↑ OUT' : '↓ OUT'}
                    </text>
                    <text
                      x={13}
                      y={3}
                      textAnchor="middle"
                      fontSize="8.5"
                      fontWeight="700"
                      fill="#1E293B"
                      className="font-mono-tabular select-none"
                    >
                      {specText}
                    </text>
                    {isEnergized && (
                      <circle
                        cx={Math.max(52, specText.length * 3.1 + 22) - 7}
                        cy={0}
                        r={3}
                        fill="#10B981"
                      />
                    )}
                  </g>

                  {/* Inside Rim Stripped Core Breakout Conductors + Bootlace Ferrule Terminals */}
                  {cores.map((core, cIdx) => {
                    const coord = getCableTerminalCoords(project, cable, core.id);
                    if (!coord) return null;
                    const tKey = `${cable.id}::${core.id}`;
                    const hovered = hoveredTerminalKey === tKey;
                    const start =
                      wireStart?.entityId === cable.id && wireStart?.terminalId === core.id;
                    const tState = cableSim?.terminals[core.id];
                    const hasVoltage = Boolean(tState && tState.voltageV > 0);
                    const labelY = isTop ? coord.y + 13 : coord.y - 9;
                    const coreSpreadStep = Math.max(
                      2.1,
                      Math.min(10.5, (sheathW - 8) / Math.max(1, cores.length))
                    );
                    const originX = cable.x + (cIdx - (cores.length - 1) / 2) * coreSpreadStep;
                    const originY = wallY + (isTop ? 5 : -5);
                    const ferruleR = cable.crossSectionMm2 >= 35 ? 7 : 6;

                    return (
                      <g
                        key={core.id}
                        className="cursor-crosshair"
                        onClick={(e) => handleTerminalAction(cable.id, core.id, core.role, e)}
                        onMouseEnter={() => setHoveredTerminalKey(tKey)}
                        onMouseLeave={() => setHoveredTerminalKey(null)}
                      >
                        {/* Sweeping S-curve fanned inner insulated conductor from gland into ferrule */}
                        <path
                          d={`M ${originX} ${originY} C ${originX} ${coord.y - (isTop ? 9 : -9)}, ${coord.x} ${originY + (isTop ? 7 : -7)}, ${coord.x} ${coord.y}`}
                          fill="none"
                          stroke={core.insulationHex}
                          strokeWidth={coreStrokeW}
                          strokeLinecap="round"
                        />
                        {hasVoltage && (
                          <circle
                            cx={coord.x}
                            cy={coord.y}
                            r={ferruleR + 3}
                            fill={core.insulationHex}
                            opacity={0.2}
                          />
                        )}
                        <circle
                          cx={coord.x}
                          cy={coord.y}
                          r={ferruleR}
                          fill="#F8FAFC"
                          stroke={
                            start
                              ? '#4F6BED'
                              : hovered
                              ? '#3B82F6'
                              : core.insulationHex
                          }
                          strokeWidth={start || hovered ? 2.2 : 1.7}
                        />
                        <circle cx={coord.x} cy={coord.y} r={cable.crossSectionMm2 >= 35 ? 3.2 : 2.2} fill={core.insulationHex} />
                        <text
                          x={coord.x}
                          y={labelY}
                          textAnchor="middle"
                          fontSize="7"
                          fontWeight="700"
                          fill="#334155"
                          className="font-mono-tabular select-none pointer-events-none"
                        >
                          {core.label}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* ================= AUTOMATIC RELATIVE SPACING RULERS (ONLY WHILE MOVING/RESIZING) ================= */}
            {(relativeOverlays.guides.length > 0 || relativeOverlays.rulers.length > 0) && (
              <g className="pointer-events-none select-none">
                {relativeOverlays.guides.map((g) => (
                  <line
                    key={g.key}
                    x1={g.x1}
                    y1={g.y1}
                    x2={g.x2}
                    y2={g.y2}
                    stroke={g.color}
                    strokeWidth={1}
                    strokeDasharray="3 3"
                    opacity={0.75}
                  />
                ))}

                {relativeOverlays.rulers.map((r) => {
                  const isVert = Math.abs(r.x1 - r.x2) < 0.5;
                  const mx = (r.x1 + r.x2) / 2;
                  const my = (r.y1 + r.y2) / 2;
                  const badgeW = Math.max(36, r.label.length * 6 + 10);
                  return (
                    <g key={r.key}>
                      <line
                        x1={r.x1}
                        y1={r.y1}
                        x2={r.x2}
                        y2={r.y2}
                        stroke="#FFFFFF"
                        strokeWidth={3}
                        opacity={0.7}
                      />
                      <line
                        x1={r.x1}
                        y1={r.y1}
                        x2={r.x2}
                        y2={r.y2}
                        stroke={r.color}
                        strokeWidth={1.3}
                      />
                      {isVert ? (
                        <>
                          <line x1={r.x1 - 5} y1={r.y1} x2={r.x1 + 5} y2={r.y1} stroke={r.color} strokeWidth={1.3} />
                          <line x1={r.x2 - 5} y1={r.y2} x2={r.x2 + 5} y2={r.y2} stroke={r.color} strokeWidth={1.3} />
                        </>
                      ) : (
                        <>
                          <line x1={r.x1} y1={r.y1 - 5} x2={r.x1} y2={r.y1 + 5} stroke={r.color} strokeWidth={1.3} />
                          <line x1={r.x2} y1={r.y2 - 5} x2={r.x2} y2={r.y2 + 5} stroke={r.color} strokeWidth={1.3} />
                        </>
                      )}
                      <rect
                        x={mx - badgeW / 2}
                        y={my - 8}
                        width={badgeW}
                        height={16}
                        rx={3}
                        fill={r.color}
                      />
                      <text
                        x={mx}
                        y={my + 3}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="700"
                        fill="#FFFFFF"
                        className="font-mono-tabular"
                      >
                        {r.label}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* ================= FREE-ROUTED WIRE BEND & MIDPOINT HANDLES (TOP LAYER) ================= */}
            {selectedWireId &&
              !wireStart &&
              (() => {
                const wire = project.wires.find((w) => w.id === selectedWireId);
                if (!wire) return null;
                const wireUseNearestDuct = wire.routeToNearestDuct ?? useNearestDuctForPanel;
                if (wireUseNearestDuct) return null;
                const p1 = getTerminalCoords(project, wire.fromId, wire.fromTerminal);
                const p2 = getTerminalCoords(project, wire.toId, wire.toTerminal);
                if (!p1 || !p2) return null;
                const activeWaypoints =
                  draggingWaypoint?.wireId === wire.id
                    ? draggingWaypoint.waypoints
                    : wire.waypoints;
                const controlPts = getFreeWireVertices(p1, p2, activeWaypoints);
                const editableBends =
                  controlPts.length > 2 ? controlPts.slice(1, -1) : [];

                return (
                  <g>
                    {controlPts.slice(0, -1).map((segA, segIdx) => {
                      const segB = controlPts[segIdx + 1];
                      if (Math.hypot(segB.x - segA.x, segB.y - segA.y) < 28) return null;
                      const mx = Math.round((segA.x + segB.x) / 2);
                      const my = Math.round((segA.y + segB.y) / 2);
                      return (
                        <g
                          key={`mid-ov-${wire.id}-${segIdx}`}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            const nextWps = [...editableBends];
                            nextWps.splice(segIdx, 0, { x: mx, y: my });
                            setDraggingWaypoint({
                              wireId: wire.id,
                              waypointIndex: segIdx,
                              waypoints: nextWps,
                            });
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="cursor-crosshair"
                        >
                          <circle cx={mx} cy={my} r={8} fill="transparent" />
                          <circle
                            cx={mx}
                            cy={my}
                            r={4.2}
                            fill="#EEF2FF"
                            stroke="#4F6BED"
                            strokeWidth={1.4}
                            opacity={0.95}
                          />
                          <line x1={mx - 2} y1={my} x2={mx + 2} y2={my} stroke="#4F6BED" strokeWidth={1.2} />
                          <line x1={mx} y1={my - 2} x2={mx} y2={my + 2} stroke="#4F6BED" strokeWidth={1.2} />
                        </g>
                      );
                    })}
                    {editableBends.map((wp, wpIdx) => (
                      <g
                        key={`wp-ov-${wire.id}-${wpIdx}`}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          setDraggingWaypoint({
                            wireId: wire.id,
                            waypointIndex: wpIdx,
                            waypoints: editableBends.map((pt) => ({ ...pt })),
                          });
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          const nextWps = editableBends.filter((_, idx2) => idx2 !== wpIdx);
                          onUpdateWire(wire.id, {
                            routeToNearestDuct: false,
                            waypoints: nextWps,
                          });
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="cursor-grab active:cursor-grabbing"
                      >
                        <circle cx={wp.x} cy={wp.y} r={9} fill="transparent" />
                        <circle
                          cx={wp.x}
                          cy={wp.y}
                          r={5.2}
                          fill="#FFFFFF"
                          stroke="#4F6BED"
                          strokeWidth={2}
                        />
                      </g>
                    ))}
                  </g>
                );
              })()}

            {/* ================= MARQUEE BOX SELECTION OVERLAY ================= */}
            {marquee &&
              Math.hypot(marquee.curX - marquee.startX, marquee.curY - marquee.startY) > 3 && (
                <rect
                  x={Math.min(marquee.startX, marquee.curX)}
                  y={Math.min(marquee.startY, marquee.curY)}
                  width={Math.abs(marquee.curX - marquee.startX)}
                  height={Math.abs(marquee.curY - marquee.startY)}
                  rx={2}
                  fill="rgba(79, 107, 237, 0.11)"
                  stroke="#4F6BED"
                  strokeWidth={Math.max(1, 1.3 / zoom)}
                  strokeDasharray="5 3"
                  className="pointer-events-none"
                />
              )}
          </svg>
        </div>
      </div>

      {/* Live PLC 24VDC Signal Continuity Strip when a PLC is placed on rail */}
      {project.components.some((c) => c.type === 'PLC_CPU') && (
        <div className="px-4 py-1.5 bg-[#F3F6FC] dark:bg-[#0E1525] border-t border-[#D6E0EE] dark:border-slate-800 flex items-center justify-between text-[11px] shrink-0 transition-colors">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
              <Zap
                className={`w-3.5 h-3.5 ${
                  simulation.plcPowerOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                }`}
              />
              PLC 24VDC: {simulation.plcPowerOk ? 'Energized (24.0V)' : 'Offline'}
            </span>
            <span className="text-slate-400 dark:text-slate-500">·</span>
            <span className="text-slate-600 dark:text-slate-400 font-mono-tabular">
              I/O Wired: {Object.values(simulation.plcSignalContinuity).filter((s) => s.connected).length}/
              {Object.keys(simulation.plcSignalContinuity).length}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            Click PLC faceplate to toggle RUN/STOP
          </span>
        </div>
      )}
    </div>
  );
};
