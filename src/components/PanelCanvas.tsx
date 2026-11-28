import React, { useMemo, useRef, useState } from 'react';
import { Columns3, Flag, Maximize2, Minus, Plus, Zap } from 'lucide-react';
import {
  findNearestFreeSlotOnRail,
  getActivePanelBounds,
  type ActivePanelBounds,
} from '../engine/antiOverlap.ts';
import { getTerminalsForComponent } from '../engine/electricalSolver.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  CombBusbar,
  DinRail,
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
  showIkOverlay: boolean;
  showCoOverlay: boolean;
  diagnosticsOpen: boolean;
  onToggleDiagnostics: () => void;
  onSelectComponent: (id: string | null) => void;
  onSelectWire: (id: string | null) => void;
  onSelectBusbar: (id: string | null) => void;
  onSelectDuct: (id: string | null) => void;
  onPlaceCatalogItem: (item: CatalogItem, railId: string, posMod: number, pt?: { x: number; y: number }) => void;
  onMoveComponent: (id: string, railId: string, posMod: number) => void;
  onMoveBusbar: (id: string, x: number, y: number) => void;
  onMoveDuct: (id: string, x: number, y: number) => void;
  onToggleBreaker: (id: string) => void;
  onTestRcd: (id: string) => void;
  onCreateWire: (wire: Omit<WireConnection, 'id'>) => void;
  onDeleteWire: (id: string) => void;
}

const WIRE_COLORS: Record<WireType, string> = {
  L1: '#8B5A2B',
  L2: '#1E293B',
  L3: '#64748B',
  N: '#3B82F6',
  PE: '#22C55E',
  DC24: '#EF4444',
  DC0: '#334155',
  SIGNAL: '#F59E0B',
};

interface EndpointCoord {
  x: number;
  y: number;
  side: 'top' | 'bottom';
  exitDir: 'up' | 'down' | 'left' | 'right';
}

function getTerminalCoords(
  project: PanelProject,
  entityId: string,
  terminalId: string
): EndpointCoord | null {
  const comp = project.components.find((c) => c.id === entityId);
  if (comp) {
    const rail = project.rails.find((r) => r.id === comp.railId);
    if (!rail) return null;
    const terms = getTerminalsForComponent(comp);
    const term = terms.find((t) => t.id === terminalId);
    if (!term) return null;
    const devTopY = rail.y - DEVICE_HEIGHT / 2;
    const railX = rail.x ?? RAIL_LEFT_X;
    return {
      x: railX + (comp.positionMod + term.slotOffset) * MOD_WIDTH,
      y: term.side === 'top' ? devTopY + 12 : devTopY + DEVICE_HEIGHT - 12,
      side: term.side,
      exitDir: term.side === 'top' ? 'up' : 'down',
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
  return null;
}

function snapToDuctSlotX(x: number, duct: CableDuct): number {
  const rel = x - duct.x - 14;
  const snapped = duct.x + 14 + Math.round(rel / 14) * 14;
  return Math.max(duct.x + 14, Math.min(duct.x + duct.lengthPx - 14, snapped));
}

function findDirectionalHorizontalDuct(
  pt: { x: number; y: number; exitDir: 'up' | 'down' | 'left' | 'right' },
  ducts: CableDuct[]
): CableDuct | null {
  if (pt.exitDir !== 'up' && pt.exitDir !== 'down') return null;
  const hDucts = ducts.filter(
    (d) =>
      d.orientation === 'horizontal' &&
      pt.x >= d.x - 24 &&
      pt.x <= d.x + d.lengthPx + 24
  );
  if (hDucts.length === 0) return null;

  // Strictly match the side the terminal faces so wires NEVER cross component bodies
  const directional = hDucts.filter((d) => {
    const midY = d.y + DUCT_WIDTH_PX / 2;
    return pt.exitDir === 'up' ? midY <= pt.y + 8 : midY >= pt.y - 8;
  });

  if (directional.length === 0) return null;
  return directional.reduce((best, curr) => {
    const bestDist = Math.abs(best.y + DUCT_WIDTH_PX / 2 - pt.y);
    const currDist = Math.abs(curr.y + DUCT_WIDTH_PX / 2 - pt.y);
    return currDist < bestDist ? curr : best;
  });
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

function buildRoundedOrthogonalPath(
  p1: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  p2: { x: number; y: number; side?: 'top' | 'bottom'; exitDir?: 'up' | 'down' | 'left' | 'right' },
  wireIndex: number,
  ducts: CableDuct[] = [],
  bounds?: ActivePanelBounds
): string {
  const r = 7;
  const dir1 = p1.exitDir ?? (p1.side === 'bottom' ? 'down' : 'up');
  const dir2 = p2.exitDir ?? (p2.side === 'bottom' ? 'down' : 'up');
  const rawPoints: Array<{ x: number; y: number }> = [{ x: p1.x, y: p1.y }];

  const d1 = findDirectionalHorizontalDuct({ x: p1.x, y: p1.y, exitDir: dir1 }, ducts);
  const d2 = findDirectionalHorizontalDuct({ x: p2.x, y: p2.y, exitDir: dir2 }, ducts);

  const vDuct =
    dir1 === 'left' || dir1 === 'right'
      ? findNearestVerticalDuct(p1.x, p1.x, ducts)
      : dir2 === 'left' || dir2 === 'right'
      ? findNearestVerticalDuct(p2.x, p2.x, ducts)
      : findNearestVerticalDuct(p1.x, p2.x, ducts);
  const rawLaneX = vDuct
    ? vDuct.x + 9 + (wireIndex % 6) * 4.5
    : Math.min(p1.x, p2.x) - 34 - (wireIndex % 4) * 5;
  const laneX = bounds
    ? Math.max(bounds.x + 8, Math.min(bounds.right - 8, rawLaneX))
    : rawLaneX;

  const rawLaneY1 = d1
    ? d1.y + 9 + (wireIndex % 6) * 4.5
    : dir1 === 'left' || dir1 === 'right'
    ? p1.y
    : p1.y + (dir1 === 'up' ? -24 - (wireIndex % 4) * 4 : 24 + (wireIndex % 4) * 4);
  const laneY1 = bounds
    ? Math.max(bounds.y + 8, Math.min(bounds.bottom - 8, rawLaneY1))
    : rawLaneY1;

  const rawLaneY2 = d2
    ? d2.y + 9 + ((wireIndex + 2) % 6) * 4.5
    : dir2 === 'left' || dir2 === 'right'
    ? p2.y
    : p2.y + (dir2 === 'up' ? -24 - ((wireIndex + 1) % 4) * 4 : 24 + ((wireIndex + 1) % 4) * 4);
  const laneY2 = bounds
    ? Math.max(bounds.y + 8, Math.min(bounds.bottom - 8, rawLaneY2))
    : rawLaneY2;

  if (d1 && d2 && d1.id === d2.id) {
    // Both terminals feed into the SAME 3.5cm horizontal duct
    const slotX1 = snapToDuctSlotX(p1.x, d1);
    const slotX2 = snapToDuctSlotX(p2.x, d2);
    const step1Y = p1.y + (dir1 === 'up' ? -14 : 14);
    const step2Y = p2.y + (dir2 === 'up' ? -14 : 14);

    if (Math.abs(slotX1 - p1.x) > 1) {
      rawPoints.push({ x: p1.x, y: step1Y });
      rawPoints.push({ x: slotX1, y: step1Y });
    }
    rawPoints.push({ x: slotX1, y: laneY1 });
    rawPoints.push({ x: slotX2, y: laneY1 });
    if (Math.abs(slotX2 - p2.x) > 1) {
      rawPoints.push({ x: slotX2, y: step2Y });
      rawPoints.push({ x: p2.x, y: step2Y });
    }
    rawPoints.push({ x: p2.x, y: p2.y });
  } else if (!d1 && !d2 && dir1 === dir2 && (dir1 === 'up' || dir1 === 'down') && Math.abs(p1.y - p2.y) < 12) {
    // Both terminals sit on the same outer rail side with no outer horizontal duct
    rawPoints.push({ x: p1.x, y: laneY1 });
    rawPoints.push({ x: p2.x, y: laneY1 });
    rawPoints.push({ x: p2.x, y: p2.y });
  } else if (ducts.length > 0) {
    // Route via horizontal ducts and vertical riser duct (never crossing component bodies)
    if (d1) {
      const slotX1 = snapToDuctSlotX(p1.x, d1);
      const step1Y = p1.y + (dir1 === 'up' ? -14 : 14);
      if (Math.abs(slotX1 - p1.x) > 1) {
        rawPoints.push({ x: p1.x, y: step1Y });
        rawPoints.push({ x: slotX1, y: step1Y });
      }
      rawPoints.push({ x: slotX1, y: laneY1 });
      rawPoints.push({ x: laneX, y: laneY1 });
    } else if (dir1 === 'left' || dir1 === 'right') {
      rawPoints.push({ x: laneX, y: p1.y });
    } else {
      rawPoints.push({ x: p1.x, y: laneY1 });
      rawPoints.push({ x: laneX, y: laneY1 });
    }

    if (d2) {
      const slotX2 = snapToDuctSlotX(p2.x, d2);
      const step2Y = p2.y + (dir2 === 'up' ? -14 : 14);
      rawPoints.push({ x: laneX, y: laneY2 });
      rawPoints.push({ x: slotX2, y: laneY2 });
      if (Math.abs(slotX2 - p2.x) > 1) {
        rawPoints.push({ x: slotX2, y: step2Y });
        rawPoints.push({ x: p2.x, y: step2Y });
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
    if (Math.abs(laneY1 - laneY2) < 4) {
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

export const PanelCanvas: React.FC<PanelCanvasProps> = ({
  project,
  simulation,
  activeTool,
  pendingPlaceCatalogItem,
  selectedComponentId,
  selectedWireId,
  selectedBusbarId,
  selectedDuctId,
  showIkOverlay,
  showCoOverlay,
  diagnosticsOpen,
  onToggleDiagnostics,
  onSelectComponent,
  onSelectWire,
  onSelectBusbar,
  onSelectDuct,
  onPlaceCatalogItem,
  onMoveComponent,
  onMoveBusbar,
  onMoveDuct,
  onToggleBreaker,
  onTestRcd,
  onCreateWire,
  onDeleteWire,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [ductCoverTranslucent, setDuctCoverTranslucent] = useState(false);
  const panOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [draggingComp, setDraggingComp] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origPosMod: number;
    origRailId: string;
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

  const [wireStart, setWireStart] = useState<{
    entityId: string;
    terminalId: string;
    role: string;
    x: number;
    y: number;
  } | null>(null);
  const [hoveredTerminalKey, setHoveredTerminalKey] = useState<string | null>(null);
  const [cursorSvgPos, setCursorSvgPos] = useState<{ x: number; y: number } | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ railId: string; posMod: number; valid: boolean } | null>(null);

  const ducts = useMemo(() => project.ducts || [], [project.ducts]);

  const panelBounds = useMemo(() => getActivePanelBounds(project), [project]);
  const sheetWidth = panelBounds.widthPx;
  const sheetHeight = panelBounds.heightPx;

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

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'pan' || e.button === 1) {
      setIsPanning(true);
      panOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }
    if (pendingPlaceCatalogItem?.type === 'WIRING_DUCT') {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      onPlaceCatalogItem(pendingPlaceCatalogItem, project.rails[0]?.id || 'rail-1', 0, pt);
      return;
    }
    if (e.target === svgRef.current) {
      onSelectComponent(null);
      onSelectWire(null);
      onSelectBusbar(null);
      onSelectDuct(null);
      if (wireStart) setWireStart(null);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPanning) {
      setPan({
        x: panOrigin.current.panX + (e.clientX - panOrigin.current.x),
        y: panOrigin.current.panY + (e.clientY - panOrigin.current.y),
      });
      return;
    }

    const pt = clientToSvgCoords(e.clientX, e.clientY);
    if (wireStart) {
      setCursorSvgPos(pt);
    }

    if (draggingComp && activeTool === 'select') {
      const dx = (e.clientX - draggingComp.startClientX) / zoom;
      const dy = (e.clientY - draggingComp.startClientY) / zoom;
      const deltaMod = Math.round((dx / MOD_WIDTH) * 2) / 2;
      const comp = project.components.find((c) => c.id === draggingComp.id);
      if (comp) {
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

    if (pendingPlaceCatalogItem && pendingPlaceCatalogItem.type !== 'WIRING_DUCT') {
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
        const freeSlot = findNearestFreeSlotOnRail(
          project,
          nearestRail.id,
          pendingPlaceCatalogItem.defaultModules,
          clamped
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
    setIsPanning(false);
    setDraggingComp(null);
    setDraggingBusbar(null);
    setDraggingDuct(null);
  };

  const inferWireType = (roleA: string, roleB: string): WireType => {
    const pair = `${roleA}|${roleB}`;
    if (pair.includes('PE')) return 'PE';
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
      setWireStart({ entityId, terminalId, role, x: coords.x, y: coords.y });
      setCursorSvgPos({ x: coords.x, y: coords.y });
      return;
    }

    if (wireStart.entityId === entityId && wireStart.terminalId === terminalId) {
      setWireStart(null);
      return;
    }

    const wireType = inferWireType(wireStart.role, role);
    onCreateWire({
      fromId: wireStart.entityId,
      fromTerminal: wireStart.terminalId,
      toId: entityId,
      toTerminal: terminalId,
      wireType,
      crossSectionMm2: wireType === 'SIGNAL' || wireType === 'DC24' || wireType === 'DC0' ? 1.5 : 2.5,
    });
    setWireStart(null);
    setCursorSvgPos(null);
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
        item.type === 'WIRING_DUCT'
          ? clamped
          : findNearestFreeSlotOnRail(project, rail.id, item.defaultModules, clamped) ?? clamped;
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
      const nearestRail =
        project.rails.reduce((prev, curr) =>
          Math.abs(curr.y - pt.y) < Math.abs(prev.y - pt.y) ? curr : prev
        ) || project.rails[0];
      if (!nearestRail) return;
      const railX = nearestRail.x ?? RAIL_LEFT_X;
      const rawMod = Math.floor(((pt.x - railX) / MOD_WIDTH) * 2) / 2;
      const clamped = Math.max(0, Math.min(nearestRail.modulesCapacity - item.defaultModules, rawMod));
      const freeSlot =
        item.type === 'WIRING_DUCT'
          ? clamped
          : findNearestFreeSlotOnRail(project, nearestRail.id, item.defaultModules, clamped) ?? clamped;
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
              Click destination terminal to finish wire (Esc to cancel)
            </span>
          )}
          {pendingPlaceCatalogItem && (
            <span className="text-xs text-emerald-800 bg-[#E4F6EC] border border-emerald-300 dark:text-emerald-400 dark:bg-emerald-950/60 dark:border-emerald-500/30 px-2.5 py-0.5 rounded whitespace-nowrap">
              {pendingPlaceCatalogItem.type === 'WIRING_DUCT'
                ? `Click anywhere on panel backplate to place ${pendingPlaceCatalogItem.name}`
                : `Click a DIN rail slot to place ${pendingPlaceCatalogItem.name}`}
            </span>
          )}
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
              onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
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
              onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              title="Zoom in"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              title="Reset view"
            >
              <Maximize2 className="w-3 h-3" />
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
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
              Validation Diagnostics · {simulation.issues.length}
            </span>
            <button
              type="button"
              onClick={onToggleDiagnostics}
              className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
            >
              Collapse
            </button>
          </div>
          {simulation.issues.length === 0 ? (
            <div className="text-xs text-emerald-700 dark:text-emerald-400 py-2">
              All IEC 60364 thermal, breaking capacity, loop impedance, and PLC signal continuity checks passed.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {simulation.issues.map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => {
                    if (issue.componentId) onSelectComponent(issue.componentId);
                  }}
                  className="text-left p-2.5 rounded-md bg-white hover:bg-[#EDF2FA] dark:bg-[#131C2E]/80 dark:hover:bg-[#19243A] border border-[#D8E2F0] dark:border-slate-800/90 transition-colors flex flex-col justify-between gap-2"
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
                    <Flag className="w-3 h-3 text-slate-400 dark:text-slate-600" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main White Engineering Drawing Sheet Viewport */}
      <div className="flex-1 overflow-auto p-3 sm:p-5 flex items-start justify-center dark-scroll">
        <div
          className="bg-[#FFFFFF] rounded-sm shadow-md dark:shadow-2xl border border-[#CBD6E6] dark:border-slate-300/60 overflow-hidden transition-transform duration-75"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'top center',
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
            className={`block select-none ${
              activeTool === 'pan' ? 'cursor-grab active:cursor-grabbing' : activeTool === 'wire' ? 'cursor-crosshair' : ''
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

            <pattern id="sheetDots" width="26" height="26" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="0.7" fill="#CBD5E1" opacity="0.55" />
            </pattern>
            {/* Outer Enclosure Steel Rim */}
            <rect x="0" y="0" width={sheetWidth} height={sheetHeight} fill="#EEF3FA" />
            {/* Active Panel Backplate Area */}
            <rect
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="#FAFCFF"
            />
            <rect
              x={panelBounds.x}
              y={panelBounds.y}
              width={panelBounds.w}
              height={panelBounds.h}
              rx={4}
              fill="url(#sheetDots)"
            />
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

            {/* ================= 3.5CM SLOTTED PVC WIRING DUCTING (BACK TROUGH + FINGER SLOTS) ================= */}
            {ducts.map((duct) => {
              const isH = duct.orientation === 'horizontal';
              const w = isH ? duct.lengthPx : DUCT_WIDTH_PX;
              const h = isH ? DUCT_WIDTH_PX : duct.lengthPx;
              const isSelected = selectedDuctId === duct.id;
              const teethCount = Math.max(2, Math.floor((duct.lengthPx - 14) / 14));
              return (
                <g
                  key={duct.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectDuct(duct.id);
                    onSelectComponent(null);
                    onSelectWire(null);
                    onSelectBusbar(null);
                  }}
                  onPointerDown={(e) => {
                    if (activeTool !== 'select') return;
                    e.stopPropagation();
                    setDraggingDuct({
                      id: duct.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: duct.x,
                      origY: duct.y,
                    });
                  }}
                  className="cursor-grab active:cursor-grabbing"
                >
                  {/* Outer PVC duct body */}
                  <rect
                    x={duct.x}
                    y={duct.y}
                    width={w}
                    height={h}
                    rx={3}
                    fill="#CBD5E1"
                    stroke={isSelected ? '#4F6BED' : '#94A3B8'}
                    strokeWidth={isSelected ? 2 : 1}
                  />
                  {/* Recessed inner wiring channel trough */}
                  <rect
                    x={isH ? duct.x + 2 : duct.x + 7}
                    y={isH ? duct.y + 7 : duct.y + 2}
                    width={isH ? w - 4 : w - 14}
                    height={isH ? h - 14 : h - 4}
                    rx={1.5}
                    fill="#E2E8F0"
                    stroke="#94A3B8"
                    strokeWidth={0.6}
                  />
                  {/* Spine mounting punch slots */}
                  {Array.from({ length: Math.max(1, Math.floor(duct.lengthPx / 120)) }).map((_, sIdx) => (
                    <rect
                      key={sIdx}
                      x={isH ? duct.x + 48 + sIdx * 120 : duct.x + w / 2 - 2.5}
                      y={isH ? duct.y + h / 2 - 2.5 : duct.y + 48 + sIdx * 120}
                      width={isH ? 14 : 5}
                      height={isH ? 5 : 14}
                      rx={2.5}
                      fill="#94A3B8"
                      opacity={0.55}
                    />
                  ))}
                  {/* Slotted PVC teeth / fingers on both sides */}
                  {Array.from({ length: teethCount }).map((_, tIdx) => {
                    const pos = 7 + tIdx * 14;
                    return isH ? (
                      <g key={tIdx}>
                        <rect x={duct.x + pos} y={duct.y} width={6.5} height={8} rx={1} fill="#B8C4D4" stroke="#94A3B8" strokeWidth={0.4} />
                        <rect x={duct.x + pos} y={duct.y + h - 8} width={6.5} height={8} rx={1} fill="#B8C4D4" stroke="#94A3B8" strokeWidth={0.4} />
                      </g>
                    ) : (
                      <g key={tIdx}>
                        <rect x={duct.x} y={duct.y + pos} width={8} height={6.5} rx={1} fill="#B8C4D4" stroke="#94A3B8" strokeWidth={0.4} />
                        <rect x={duct.x + w - 8} y={duct.y + pos} width={8} height={6.5} rx={1} fill="#B8C4D4" stroke="#94A3B8" strokeWidth={0.4} />
                      </g>
                    );
                  })}
                  {/* 3.5cm engineering label */}
                  <text
                    x={isH ? duct.x + w - 6 : duct.x + w / 2}
                    y={isH ? duct.y + h / 2 + 2.5 : duct.y + 12}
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

            {/* ================= DIN RAILS ================= */}
            {project.rails.map((rail) => {
              const railX = rail.x ?? RAIL_LEFT_X;
              const railWidth = rail.modulesCapacity * MOD_WIDTH + 30;
              const slotCount = Math.floor(rail.modulesCapacity);
              return (
                <g
                  key={rail.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleRailDrop(e, rail)}
                  onClick={() => {
                    if (pendingPlaceCatalogItem && hoverSlot && hoverSlot.railId === rail.id) {
                      onPlaceCatalogItem(pendingPlaceCatalogItem, rail.id, hoverSlot.posMod);
                    }
                  }}
                >
                  <text
                    x={railX - 4}
                    y={rail.y - DEVICE_HEIGHT / 2 - 22}
                    fontSize="13"
                    fontWeight="600"
                    fill="#334155"
                  >
                    {rail.name}
                  </text>

                  <rect
                    x={railX - 15}
                    y={rail.y - 24}
                    width={railWidth}
                    height={48}
                    rx={2}
                    fill="url(#dinRailGrad)"
                    stroke="#94A3B8"
                    strokeWidth={0.8}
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

                  {hoverSlot && hoverSlot.railId === rail.id && pendingPlaceCatalogItem && (
                    <rect
                      x={railX + hoverSlot.posMod * MOD_WIDTH}
                      y={rail.y - DEVICE_HEIGHT / 2}
                      width={pendingPlaceCatalogItem.defaultModules * MOD_WIDTH}
                      height={DEVICE_HEIGHT}
                      rx={4}
                      fill={hoverSlot.valid ? 'rgba(79, 107, 237, 0.14)' : 'rgba(239, 68, 68, 0.14)'}
                      stroke={hoverSlot.valid ? '#4F6BED' : '#EF4444'}
                      strokeWidth={1.8}
                      strokeDasharray="4 3"
                    />
                  )}
                </g>
              );
            })}

            {/* ================= COMB BUSBARS ================= */}
            {project.combBusbars.map((comb: CombBusbar) => {
              const rail = project.rails.find((r) => r.id === comb.railId);
              if (!rail) return null;
              const railX = rail.x ?? RAIL_LEFT_X;
              const x = railX + comb.startMod * MOD_WIDTH + 10;
              const width = Math.max(MOD_WIDTH, (comb.endMod - comb.startMod + 0.65) * MOD_WIDTH);
              const y = comb.side === 'top' ? rail.y - DEVICE_HEIGHT / 2 - 20 : rail.y + DEVICE_HEIGHT / 2 + 8;
              return (
                <g key={comb.id}>
                  <rect
                    x={x}
                    y={y}
                    width={width}
                    height={14}
                    rx={2}
                    fill="#94A3B8"
                    stroke="#475569"
                    strokeWidth={0.9}
                  />
                  <rect x={x + 2} y={y + 2} width={width - 4} height={4} fill="#E2E8F0" opacity={0.7} />
                  <text
                    x={x + width / 2}
                    y={y + 10.5}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontWeight="700"
                    fill="#0F172A"
                    className="font-mono-tabular"
                  >
                    {comb.ratingA}A
                  </text>
                </g>
              );
            })}

            {/* ================= WIRES (ROUTED THROUGH 3.5CM DUCTING & TERMINAL SLOTS) ================= */}
            {project.wires.map((wire, idx) => {
              const p1 = getTerminalCoords(project, wire.fromId, wire.fromTerminal);
              const p2 = getTerminalCoords(project, wire.toId, wire.toTerminal);
              if (!p1 || !p2) return null;
              const pathD = buildRoundedOrthogonalPath(p1, p2, idx, ducts, panelBounds);
              const isSelected = selectedWireId === wire.id;
              const isEnergized = simulation.energizedWireIds[wire.id];
              const isFaulted = simulation.faultedWireIds[wire.id];
              const baseColor = isFaulted ? '#EF4444' : WIRE_COLORS[wire.wireType] || '#3B82F6';

              return (
                <g
                  key={wire.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectWire(wire.id);
                    onSelectComponent(null);
                    onSelectBusbar(null);
                    onSelectDuct(null);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onDeleteWire(wire.id);
                  }}
                  className="cursor-pointer"
                >
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth={12} />
                  {/* Subtle physical depth shadow inside duct */}
                  <path d={pathD} fill="none" stroke="rgba(15,23,42,0.14)" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
                  {isSelected && (
                    <path d={pathD} fill="none" stroke="#4F6BED" strokeWidth={6} strokeLinecap="round" opacity={0.35} />
                  )}
                  {isEnergized && !isFaulted && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={baseColor}
                      strokeWidth={4.5}
                      strokeLinecap="round"
                      opacity={0.22}
                    />
                  )}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={baseColor}
                    strokeWidth={isSelected ? 3 : 2.1}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}

            {/* Translucent snap-on PVC duct cover layer when Covered mode is active */}
            {ductCoverTranslucent &&
              ducts.map((duct) => {
                const isH = duct.orientation === 'horizontal';
                const w = isH ? duct.lengthPx : DUCT_WIDTH_PX;
                const h = isH ? DUCT_WIDTH_PX : duct.lengthPx;
                return (
                  <rect
                    key={`cover-${duct.id}`}
                    x={isH ? duct.x + 1 : duct.x + 5}
                    y={isH ? duct.y + 5 : duct.y + 1}
                    width={isH ? w - 2 : w - 10}
                    height={isH ? h - 10 : h - 2}
                    rx={2}
                    fill="#DCE4EF"
                    stroke="#94A3B8"
                    strokeWidth={0.7}
                    opacity={0.48}
                    className="pointer-events-none"
                  />
                );
              })}

            {wireStart && cursorSvgPos && (
              <path
                d={buildRoundedOrthogonalPath(
                  { x: wireStart.x, y: wireStart.y, side: 'top' },
                  clampWirePoint({ x: cursorSvgPos.x, y: cursorSvgPos.y }, panelBounds),
                  0,
                  ducts,
                  panelBounds
                )}
                fill="none"
                stroke="#4F6BED"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
            )}

            {/* ================= DIN RAIL COMPONENTS ================= */}
            {project.components.map((comp) => {
              const rail = project.rails.find((r) => r.id === comp.railId);
              if (!rail) return null;
              const railX = rail.x ?? RAIL_LEFT_X;
              const x = railX + comp.positionMod * MOD_WIDTH;
              const y = rail.y - DEVICE_HEIGHT / 2;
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
                    selected={selectedComponentId === comp.id}
                    showIkOverlay={showIkOverlay}
                    wiringActive={activeTool === 'wire' || wireStart !== null}
                    hoveredTerminalKey={hoveredTerminalKey}
                    activeWireStartKey={
                      wireStart ? `${wireStart.entityId}::${wireStart.terminalId}` : null
                    }
                    onSelect={(e) => {
                      e.stopPropagation();
                      onSelectComponent(comp.id);
                      onSelectWire(null);
                      onSelectBusbar(null);
                      onSelectDuct(null);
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
                      if (activeTool !== 'select') return;
                      e.stopPropagation();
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

            {/* ================= MOVABLE N / PE / 24V BUSBAR BLOCKS ================= */}
            {project.busbars.map((bus: BusbarBlock) => {
              const isVertical = bus.orientation ? bus.orientation === 'vertical' : bus.kind === 'PE';
              const w = isVertical ? 22 : bus.terminalsCount * 18 + 10;
              const h = isVertical ? bus.terminalsCount * 18 + 10 : 22;
              const holderColor =
                bus.color === 'green'
                  ? '#15803D'
                  : bus.color === 'blue'
                  ? '#1D4ED8'
                  : bus.color === 'red'
                  ? '#DC2626'
                  : bus.color === 'amber'
                  ? '#A16207'
                  : '#334155';
              const isSelected = selectedBusbarId === bus.id;

              return (
                <g
                  key={bus.id}
                  transform={`translate(${bus.x}, ${bus.y})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectBusbar(bus.id);
                    onSelectComponent(null);
                    onSelectWire(null);
                    onSelectDuct(null);
                  }}
                  onPointerDown={(e) => {
                    if (activeTool !== 'select') return;
                    e.stopPropagation();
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
                    width={Math.max(22, bus.label.length * 8 + 8)}
                    height={16}
                    rx={2.5}
                    fill="#334155"
                  />
                  <text
                    x={isVertical ? 12 : Math.max(22, bus.label.length * 8 + 8) / 2}
                    y={isVertical ? -11 : h + 17}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="700"
                    fill="#F8FAFC"
                  >
                    {bus.label}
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
                      bus.kind === 'PE'
                        ? 'PE'
                        : bus.kind === 'N'
                        ? 'N'
                        : bus.kind === 'DC24_PLUS'
                        ? 'DC_PLUS'
                        : bus.kind === 'DC24_MINUS'
                        ? 'DC_MINUS'
                        : 'L1';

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
