import { COMPONENT_CATALOG } from '../data/catalog.ts';
import { checkPanelBoundaryOverflows, isPanelDoorMounted } from './antiOverlap.ts';
import { getCableCoreTerminals } from './cables.ts';
import type {
  ComponentElectricalState,
  PanelComponent,
  PanelProject,
  SimulationResult,
  TerminalDef,
  TerminalElectricalState,
  ValidationIssue,
} from '../types/panel.ts';

const BASE_AMPACITY_MM2: Record<number, { in_wall: number; conduit: number; tray: number; free_air: number }> = {
  0.5: { in_wall: 7, conduit: 8, tray: 9, free_air: 10 },
  0.75: { in_wall: 9, conduit: 10, tray: 11, free_air: 12 },
  1.5: { in_wall: 15.5, conduit: 17.5, tray: 20, free_air: 22 },
  2.5: { in_wall: 21, conduit: 24, tray: 27, free_air: 30 },
  4: { in_wall: 28, conduit: 32, tray: 36, free_air: 40 },
  6: { in_wall: 36, conduit: 41, tray: 46, free_air: 51 },
  10: { in_wall: 50, conduit: 57, tray: 63, free_air: 70 },
  16: { in_wall: 68, conduit: 76, tray: 85, free_air: 94 },
  25: { in_wall: 89, conduit: 101, tray: 112, free_air: 125 },
  35: { in_wall: 110, conduit: 125, tray: 138, free_air: 154 },
  50: { in_wall: 134, conduit: 151, tray: 168, free_air: 188 },
  70: { in_wall: 171, conduit: 192, tray: 213, free_air: 239 },
  95: { in_wall: 207, conduit: 232, tray: 258, free_air: 290 },
  120: { in_wall: 239, conduit: 269, tray: 299, free_air: 336 },
};

function getTempFactor(tempC: number): number {
  if (tempC <= 25) return 1.06;
  if (tempC <= 30) return 1.0;
  if (tempC <= 35) return 0.94;
  if (tempC <= 40) return 0.87;
  return 0.79;
}

export function getCableMaxAmpacity(comp: PanelComponent, ambientTempC: number, groupingFactor: number): number {
  if (comp.cableCrossSectionMm2 <= 0) return 0;
  const closestKey = Object.keys(BASE_AMPACITY_MM2)
    .map(Number)
    .reduce((prev, curr) =>
      Math.abs(curr - comp.cableCrossSectionMm2) < Math.abs(prev - comp.cableCrossSectionMm2) ? curr : prev
    );
  const table = BASE_AMPACITY_MM2[closestKey];
  const base = table[comp.cableInstallMethod] ?? table.in_wall;
  return Number((base * getTempFactor(ambientTempC) * Math.max(0.5, Math.min(1, groupingFactor))).toFixed(1));
}

export function getTerminalLocalCoords(
  term: TerminalDef,
  allTerminals: TerminalDef[],
  deviceHeight = 152,
  modWidth = 52
): { cx: number; cy: number; hasTwoTier: boolean } {
  const hasTwoTier = allTerminals.some((t) => t.side === term.side && t.tier === 1);
  const cx = term.slotOffset * modWidth;
  const singleRowOffset = deviceHeight > 220 ? 14.5 : 9.5;
  if (term.side === 'top') {
    const cy = hasTwoTier ? (term.tier === 1 ? 23 : 9) : singleRowOffset;
    return { cx, cy, hasTwoTier };
  }
  const cy = hasTwoTier
    ? term.tier === 1
      ? deviceHeight - 23
      : deviceHeight - 9
    : deviceHeight - singleRowOffset;
  return { cx, cy, hasTwoTier };
}

export function getTerminalsForComponent(comp: PanelComponent): TerminalDef[] {
  const cat = COMPONENT_CATALOG.find((c) => c.id === comp.catalogId);
  if (cat && comp.modules === cat.defaultModules && comp.poles === cat.defaultPoles) {
    return cat.terminals;
  }
  // Dynamic terminal generation when poles/modules customized
  if (comp.type === 'BLANKING_PLATE' || comp.type === 'WIRING_DUCT') return [];
  if (comp.type === 'SPD') {
    const scale = comp.modules / 2;
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: 0.5 * scale, role: 'L1' },
      { id: 'top-1', label: 'N', side: 'top', slotOffset: 1.5 * scale, role: 'N' },
      { id: 'bot-0', label: 'PE', side: 'bottom', slotOffset: 1.0 * scale, role: 'PE' },
    ];
  }
  if (comp.catalogId === 'cat-meter-iem2050' || (comp.type === 'METER' && comp.modules <= 1.2)) {
    const m = comp.modules;
    return [
      { id: 'top-lin', label: 'L-IN', side: 'top', slotOffset: 0.27 * m, role: 'L1', tier: 0 },
      { id: 'top-lout', label: 'L-OUT', side: 'top', slotOffset: 0.73 * m, role: 'L1', tier: 0 },
      { id: 'top-p+', label: 'P+', side: 'top', slotOffset: 0.27 * m, role: 'SIGNAL', tier: 1 },
      { id: 'top-p-', label: 'P-', side: 'top', slotOffset: 0.73 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-b', label: 'D0-', side: 'bottom', slotOffset: 0.27 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-a', label: 'D1+', side: 'bottom', slotOffset: 0.73 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-n1', label: 'N-IN', side: 'bottom', slotOffset: 0.27 * m, role: 'N', tier: 0 },
      { id: 'bot-n2', label: 'N-OUT', side: 'bottom', slotOffset: 0.73 * m, role: 'N', tier: 0 },
    ];
  }
  if (
    cat &&
    cat.terminals.length > 0 &&
    comp.poles === cat.defaultPoles &&
    (comp.type === 'PLC_CPU' ||
      comp.type === 'PLC_IO' ||
      comp.type === 'DC_PSU' ||
      comp.type === 'MODBUS_GATEWAY' ||
      comp.type === 'ETH_SWITCH' ||
      comp.type === 'METER' ||
      comp.type === 'TERMINAL_BLOCK' ||
      comp.type === 'ESTOP_STATION')
  ) {
    const ratio = comp.modules / Math.max(0.5, cat.defaultModules);
    return cat.terminals.map((t) => ({ ...t, slotOffset: Number((t.slotOffset * ratio).toFixed(2)) }));
  }
  if (comp.poles === '1P') {
    if (comp.type === 'RELAY_INTERFACE') {
      const cx = Number((comp.modules * 0.5).toFixed(2));
      return [
        { id: 'top-0', label: 'A1', side: 'top', slotOffset: cx, role: 'COIL_A1', tier: 0 },
        { id: 'top-1', label: '11', side: 'top', slotOffset: cx, role: 'COM', tier: 1 },
        { id: 'bot-0', label: 'A2', side: 'bottom', slotOffset: cx, role: 'COIL_A2', tier: 0 },
        { id: 'bot-1', label: '14', side: 'bottom', slotOffset: cx, role: 'NO', tier: 1 },
      ];
    }
    if (comp.type === 'CONTACTOR' && comp.modules <= 1.2) {
      return [
        { id: 'top-0', label: '1', side: 'top', slotOffset: 0.3 * comp.modules, role: 'L1', tier: 0 },
        { id: 'top-1', label: 'A1', side: 'top', slotOffset: 0.72 * comp.modules, role: 'COIL_A1', tier: 1 },
        { id: 'bot-0', label: '2', side: 'bottom', slotOffset: 0.3 * comp.modules, role: 'L1', tier: 0 },
        { id: 'bot-1', label: 'A2', side: 'bottom', slotOffset: 0.72 * comp.modules, role: 'COIL_A2', tier: 1 },
      ];
    }
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: comp.modules / 2, role: 'L1' },
      { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: comp.modules / 2, role: 'L1' },
    ];
  }
  if (comp.poles === '2P') {
    if (comp.type === 'CONTACTOR') {
      const scale = comp.modules / 2;
      return [
        { id: 'top-0', label: '1', side: 'top', slotOffset: 0.36 * scale, role: 'L1' },
        { id: 'top-2', label: '3', side: 'top', slotOffset: 1.0 * scale, role: 'L2' },
        { id: 'top-1', label: 'A1', side: 'top', slotOffset: 1.64 * scale, role: 'COIL_A1' },
        { id: 'bot-0', label: '2', side: 'bottom', slotOffset: 0.36 * scale, role: 'L1' },
        { id: 'bot-2', label: '4', side: 'bottom', slotOffset: 1.0 * scale, role: 'L2' },
        { id: 'bot-1', label: 'A2', side: 'bottom', slotOffset: 1.64 * scale, role: 'COIL_A2' },
      ];
    }
    if (comp.modules < 1.8) {
      return [
        { id: 'top-0', label: 'L1', side: 'top', slotOffset: 0.3 * comp.modules, role: 'L1', tier: 0 },
        { id: 'top-1', label: 'N', side: 'top', slotOffset: 0.7 * comp.modules, role: 'N', tier: 1 },
        { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: 0.3 * comp.modules, role: 'L1', tier: 0 },
        { id: 'bot-1', label: 'N', side: 'bottom', slotOffset: 0.7 * comp.modules, role: 'N', tier: 1 },
      ];
    }
    const left = 0.5;
    const right = comp.modules - 0.5;
    if (comp.catalogId === 'cat-rcd-abb' || comp.series?.includes('F202')) {
      return [
        { id: 'top-0', label: 'N', side: 'top', slotOffset: left, role: 'N' },
        { id: 'top-1', label: 'L1', side: 'top', slotOffset: right, role: 'L1' },
        { id: 'bot-0', label: 'N', side: 'bottom', slotOffset: left, role: 'N' },
        { id: 'bot-1', label: 'L1', side: 'bottom', slotOffset: right, role: 'L1' },
      ];
    }
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: left, role: 'L1' },
      { id: 'top-1', label: 'N', side: 'top', slotOffset: right, role: 'N' },
      { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: left, role: 'L1' },
      { id: 'bot-1', label: 'N', side: 'bottom', slotOffset: right, role: 'N' },
    ];
  }
  if (comp.poles === '3P') {
    if (comp.catalogId === 'cat-mcb-schneider-nsx250n' || comp.series?.includes('NSX250')) {
      const scale = comp.modules / 4;
      return [
        { id: 'top-0', label: '1', side: 'top', slotOffset: 0.72 * scale, role: 'L1' },
        { id: 'top-1', label: '3', side: 'top', slotOffset: 2.0 * scale, role: 'L2' },
        { id: 'top-2', label: '5', side: 'top', slotOffset: 3.28 * scale, role: 'L3' },
        { id: 'bot-0', label: '2', side: 'bottom', slotOffset: 0.72 * scale, role: 'L1' },
        { id: 'bot-1', label: '4', side: 'bottom', slotOffset: 2.0 * scale, role: 'L2' },
        { id: 'bot-2', label: '6', side: 'bottom', slotOffset: 3.28 * scale, role: 'L3' },
      ];
    }
    if (comp.type === 'CONTACTOR') {
      const scale = comp.modules / 2;
      return [
        { id: 'top-0', label: '1', side: 'top', slotOffset: 0.32 * scale, role: 'L1', tier: 0 },
        { id: 'top-2', label: '3', side: 'top', slotOffset: 0.78 * scale, role: 'L2', tier: 1 },
        { id: 'top-3', label: '5', side: 'top', slotOffset: 1.24 * scale, role: 'L3', tier: 0 },
        { id: 'top-1', label: 'A1', side: 'top', slotOffset: 1.68 * scale, role: 'COIL_A1', tier: 1 },
        { id: 'bot-0', label: '2', side: 'bottom', slotOffset: 0.32 * scale, role: 'L1', tier: 0 },
        { id: 'bot-2', label: '4', side: 'bottom', slotOffset: 0.78 * scale, role: 'L2', tier: 1 },
        { id: 'bot-3', label: '6', side: 'bottom', slotOffset: 1.24 * scale, role: 'L3', tier: 0 },
        { id: 'bot-1', label: 'A2', side: 'bottom', slotOffset: 1.68 * scale, role: 'COIL_A2', tier: 1 },
      ];
    }
    const scale = comp.modules / 3;
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: 0.5 * scale, role: 'L1' },
      { id: 'top-1', label: 'L2', side: 'top', slotOffset: 1.5 * scale, role: 'L2' },
      { id: 'top-2', label: 'L3', side: 'top', slotOffset: 2.5 * scale, role: 'L3' },
      { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: 0.5 * scale, role: 'L1' },
      { id: 'bot-1', label: 'L2', side: 'bottom', slotOffset: 1.5 * scale, role: 'L2' },
      { id: 'bot-2', label: 'L3', side: 'bottom', slotOffset: 2.5 * scale, role: 'L3' },
    ];
  }
  if (comp.poles === '4P') {
    const scale = comp.modules / 4;
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: 0.5 * scale, role: 'L1' },
      { id: 'top-1', label: 'L2', side: 'top', slotOffset: 1.5 * scale, role: 'L2' },
      { id: 'top-2', label: 'L3', side: 'top', slotOffset: 2.5 * scale, role: 'L3' },
      { id: 'top-3', label: 'N', side: 'top', slotOffset: 3.5 * scale, role: 'N' },
      { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: 0.5 * scale, role: 'L1' },
      { id: 'bot-1', label: 'L2', side: 'bottom', slotOffset: 1.5 * scale, role: 'L2' },
      { id: 'bot-2', label: 'L3', side: 'bottom', slotOffset: 2.5 * scale, role: 'L3' },
      { id: 'bot-3', label: 'N', side: 'bottom', slotOffset: 3.5 * scale, role: 'N' },
    ];
  }
  return cat?.terminals ?? [];
}

function nodeKey(entityId: string, terminalId: string): string {
  return `${entityId}::${terminalId}`;
}

export function solvePanelSimulation(project: PanelProject): SimulationResult {
  const issues: ValidationIssue[] = [];
  const { settings, components, busbars, wires } = project;
  const cables = project.cables || [];

  // Build Union-Find / Adjacency graph of directly bridged electrical nodes
  const adjacency = new Map<string, Set<string>>();
  const ensureNode = (k: string) => {
    if (!adjacency.has(k)) adjacency.set(k, new Set());
  };
  const connectNodes = (a: string, b: string) => {
    ensureNode(a);
    ensureNode(b);
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  };

  // Connect all pins on the same busbar together
  for (const bus of busbars) {
    for (let i = 0; i < bus.terminalsCount; i++) {
      const k = nodeKey(bus.id, `pin-${i}`);
      ensureNode(k);
      if (i > 0) {
        connectNodes(nodeKey(bus.id, `pin-0`), k);
      }
    }
  }

  // Register nodes for field cables (Cable In / Cable Out)
  for (const cbl of cables) {
    for (const core of getCableCoreTerminals(cbl)) {
      ensureNode(nodeKey(cbl.id, core.id));
    }
  }

  // Connect wires
  for (const w of wires) {
    connectNodes(nodeKey(w.fromId, w.fromTerminal), nodeKey(w.toId, w.toTerminal));
  }

  // Internal pass-through connections inside closed switching/metering devices (power poles only)
  const passThroughDevice = (c: PanelComponent): boolean => {
    if (!c.isOn || c.tripped) return false;
    if (c.type === 'BLANKING_PLATE' || c.type === 'SPD' || c.type === 'TERMINAL_BLOCK') return false;
    if (c.type === 'DC_PSU') return false;
    if (
      c.type === 'PLC_CPU' ||
      c.type === 'PLC_IO' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'RELAY_INTERFACE' ||
      c.type === 'ESTOP_STATION' ||
      c.type === 'INDICATOR'
    ) {
      return false;
    }
    return true;
  };

  for (const c of components) {
    const terms = getTerminalsForComponent(c);
    for (const t of terms) ensureNode(nodeKey(c.id, t.id));
    if (c.type === 'TERMINAL_BLOCK' && c.isOn && !c.tripped) {
      const tops = terms.filter((t) => t.side === 'top');
      const bots = terms.filter((t) => t.side === 'bottom');
      for (let i = 0; i < Math.min(tops.length, bots.length); i++) {
        connectNodes(nodeKey(c.id, tops[i].id), nodeKey(c.id, bots[i].id));
      }
    } else if (passThroughDevice(c)) {
      const powerRoles = new Set(['L1', 'L2', 'L3', 'N']);
      const byRole = new Map<string, TerminalDef[]>();
      for (const t of terms) {
        if (!powerRoles.has(t.role)) continue;
        if (!byRole.has(t.role)) byRole.set(t.role, []);
        byRole.get(t.role)!.push(t);
      }
      for (const group of byRole.values()) {
        for (let i = 1; i < group.length; i++) {
          connectNodes(nodeKey(c.id, group[0].id), nodeKey(c.id, group[i].id));
        }
      }
    }
  }

  // Seed potentials from Origin Grid Supply (first root device or main MCB/Isolator)
  const potentialMap = new Map<string, Set<TerminalElectricalState['potential']>>();
  const addPotential = (k: string, p: TerminalElectricalState['potential']) => {
    if (!potentialMap.has(k)) potentialMap.set(k, new Set());
    potentialMap.get(k)!.add(p);
  };

  // Seed Grid supply onto Cable In core terminals first
  const cablesIn = cables.filter((c) => c.direction === 'in');
  for (const cbl of cablesIn) {
    for (const core of getCableCoreTerminals(cbl)) {
      if (
        core.role === 'L1' ||
        core.role === 'L2' ||
        core.role === 'L3' ||
        core.role === 'N' ||
        core.role === 'PE'
      ) {
        addPotential(nodeKey(cbl.id, core.id), core.role);
      }
    }
  }

  const cableInIds = new Set(cablesIn.map((c) => c.id));
  const hasWiredCableIn = wires.some((w) => cableInIds.has(w.fromId) || cableInIds.has(w.toId));

  const rootDevices = components.filter(
    (c) =>
      !c.sourceId &&
      c.type !== 'BLANKING_PLATE' &&
      !isPanelDoorMounted(c) &&
      (c.type === 'MCB' ||
        c.type === 'ISOLATOR' ||
        c.type === 'RCD' ||
        c.type === 'ATS' ||
        c.type === 'RCBO' ||
        c.type === 'AFDD' ||
        c.type === 'FUSE')
  );
  const primaryIncomer =
    rootDevices.sort((a, b) => a.positionMod - b.positionMod)[0] ||
    components.find((c) => c.type !== 'BLANKING_PLATE' && !isPanelDoorMounted(c));

  // If no incoming field cable feeds the panel yet, fallback-seed Grid origin directly on primaryIncomer
  if (primaryIncomer && !hasWiredCableIn) {
    const terms = getTerminalsForComponent(primaryIncomer);
    const supplySide = primaryIncomer.supplyDirection === 'bottom' ? 'bottom' : 'top';
    const supplyTerms = terms.filter((t) => t.side === supplySide);
    for (const t of supplyTerms) {
      if (t.role === 'L1') addPotential(nodeKey(primaryIncomer.id, t.id), 'L1');
      if (t.role === 'L2') addPotential(nodeKey(primaryIncomer.id, t.id), 'L2');
      if (t.role === 'L3') addPotential(nodeKey(primaryIncomer.id, t.id), 'L3');
      if (t.role === 'N') addPotential(nodeKey(primaryIncomer.id, t.id), 'N');
    }
  }

  // Seed PE Busbars as Earth Grounded & upstream Grid Origin L1/L2/L3 + standalone DC12/DC5 busbars
  for (const bus of busbars) {
    if (bus.terminalsCount <= 0) continue;
    if (bus.kind === 'PE') {
      addPotential(nodeKey(bus.id, 'pin-0'), 'PE');
    }
    const isAcFeederDevice = (c: PanelComponent): boolean =>
      c.type === 'MCB' ||
      c.type === 'ISOLATOR' ||
      c.type === 'RCD' ||
      c.type === 'ATS' ||
      c.type === 'RCBO' ||
      c.type === 'AFDD' ||
      c.type === 'FUSE' ||
      c.type === 'CROSS_MODULE' ||
      c.type === 'TERMINAL_BLOCK' ||
      c.type === 'CHANGEOVER' ||
      c.type === 'PHASE_SELECTOR';
    const isPhaseBus = bus.kind === 'L1' || bus.kind === 'L2' || bus.kind === 'L3' || bus.kind === 'L';
    const isFedByComponent = wires.some((w) => {
      if (w.toId === bus.id) {
        if (cableInIds.has(w.fromId)) return true;
        const comp = components.find((c) => c.id === w.fromId);
        return Boolean(comp && (!isPhaseBus || isAcFeederDevice(comp)));
      }
      if (w.fromId === bus.id) {
        if (cableInIds.has(w.toId)) return true;
        const comp = components.find((c) => c.id === w.toId);
        if (!comp) return false;
        if (isPhaseBus && !isAcFeederDevice(comp)) return false;
        const outSide = comp.supplyDirection === 'bottom' ? 'top' : 'bottom';
        return getTerminalsForComponent(comp).some(
          (t) => t.id === w.toTerminal && t.side === outSide
        );
      }
      return false;
    });

    if (bus.kind === 'L1' || bus.kind === 'L2' || bus.kind === 'L3' || bus.kind === 'L') {
      const isDownstreamDistributionBus = bus.id.startsWith('bus-dist-') || isFedByComponent;
      if (!isDownstreamDistributionBus && !hasWiredCableIn) {
        if (bus.kind === 'L1' || bus.label === 'L1') addPotential(nodeKey(bus.id, 'pin-0'), 'L1');
        if (bus.kind === 'L2' || bus.label === 'L2') addPotential(nodeKey(bus.id, 'pin-0'), 'L2');
        if (bus.kind === 'L3' || bus.label === 'L3') addPotential(nodeKey(bus.id, 'pin-0'), 'L3');
      }
    }

    if (bus.kind === 'DC12_PLUS' && !isFedByComponent) {
      addPotential(nodeKey(bus.id, 'pin-0'), 'DC12');
    }
    if (bus.kind === 'DC5_PLUS' && !isFedByComponent) {
      addPotential(nodeKey(bus.id, 'pin-0'), 'DC5');
    }
    if (bus.kind === 'GND_DC' && !isFedByComponent) {
      addPotential(nodeKey(bus.id, 'pin-0'), 'DC0');
    }
  }

  // If primaryIncomer is 1P/3P (no N terminal) and no Cable In wired N yet, seed incoming Neutral on main N busbar
  const incomerHasN = primaryIncomer
    ? getTerminalsForComponent(primaryIncomer).some(
        (t) => t.side === (primaryIncomer.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'N'
      )
    : false;
  const nBusFedByCableIn = wires.some(
    (w) =>
      (cableInIds.has(w.fromId) && busbars.some((b) => b.id === w.toId && b.kind === 'N')) ||
      (cableInIds.has(w.toId) && busbars.some((b) => b.id === w.fromId && b.kind === 'N'))
  );
  if (!incomerHasN && !nBusFedByCableIn) {
    const mainNBus = busbars.find((b) => b.kind === 'N');
    if (mainNBus && mainNBus.terminalsCount > 0) {
      addPotential(nodeKey(mainNBus.id, 'pin-0'), 'N');
    }
  }

  // BFS Flood fill AC potentials
  const propagate = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [k, pots] of potentialMap.entries()) {
        const neighbors = adjacency.get(k);
        if (!neighbors) continue;
        for (const n of neighbors) {
          for (const p of pots) {
            if (!potentialMap.has(n)) potentialMap.set(n, new Set());
            if (!potentialMap.get(n)!.has(p)) {
              potentialMap.get(n)!.add(p);
              changed = true;
            }
          }
        }
      }
    }
  };

  propagate();

  // Check DC Power Supplies (230VAC L1+N -> 24VDC +24V / 0V across all output terminals)
  let plcPowerOk = false;
  for (const c of components) {
    if (c.type === 'DC_PSU') {
      const terms = getTerminalsForComponent(c);
      const lTerm = terms.find((t) => t.role === 'L1');
      const nTerm = terms.find((t) => t.role === 'N');
      const hasL = lTerm ? potentialMap.get(nodeKey(c.id, lTerm.id))?.has('L1') : false;
      const hasN = nTerm ? potentialMap.get(nodeKey(c.id, nTerm.id))?.has('N') : false;
      if (hasL && hasN && c.isOn && !c.tripped) {
        for (const dcPlus of terms.filter((t) => t.role === 'DC_PLUS')) {
          addPotential(nodeKey(c.id, dcPlus.id), 'DC24');
        }
        for (const dcMinus of terms.filter((t) => t.role === 'DC_MINUS')) {
          addPotential(nodeKey(c.id, dcMinus.id), 'DC0');
        }
      }
    }
  }

  propagate();

  // Check E-Stop Safety Relay pass-through if 24VDC powered & active
  for (const c of components) {
    if (c.type === 'ESTOP_STATION' && c.isOn && !c.tripped) {
      const p24 = potentialMap.get(nodeKey(c.id, 'top-0'))?.has('DC24');
      const p0 = potentialMap.get(nodeKey(c.id, 'bot-0'))?.has('DC0');
      if (p24 && p0) {
        addPotential(nodeKey(c.id, 'bot-1'), 'DC24');
      }
    }
  }

  propagate();

  // Check PLC CPU power & signal propagation (supports both AC -MR/ES and DC -MT/ES CPUs)
  const plcSignalContinuity: Record<string, { connected: boolean; energized: boolean; reason?: string }> = {};
  const plcCpus = components.filter((c) => c.type === 'PLC_CPU');
  for (const plc of plcCpus) {
    const terms = getTerminalsForComponent(plc);
    const lTerm = terms.find((t) => t.role === 'L1');
    const nTerm = terms.find((t) => t.role === 'N');
    const dcPlusTerm = terms.find((t) => t.role === 'DC_PLUS');
    const dcMinusTerm = terms.find((t) => t.role === 'DC_MINUS');
    const comTerm = terms.find((t) => t.role === 'COM');

    const isAcPlc = Boolean(lTerm && nTerm);
    const hasSupplyPrimary = isAcPlc
      ? Boolean(lTerm && potentialMap.get(nodeKey(plc.id, lTerm.id))?.has('L1'))
      : Boolean(dcPlusTerm && potentialMap.get(nodeKey(plc.id, dcPlusTerm.id))?.has('DC24'));
    const hasSupplyReturn = isAcPlc
      ? Boolean(nTerm && potentialMap.get(nodeKey(plc.id, nTerm.id))?.has('N'))
      : Boolean(dcMinusTerm && potentialMap.get(nodeKey(plc.id, dcMinusTerm.id))?.has('DC0'));

    const comPots = comTerm ? potentialMap.get(nodeKey(plc.id, comTerm.id)) : undefined;
    const hasCom = Boolean(comPots?.has('DC24') || comPots?.has('L1'));

    if (hasSupplyPrimary && hasSupplyReturn) {
      plcPowerOk = true;
    } else {
      issues.push({
        id: `plc-no-power-${plc.id}`,
        severity: 'critical',
        category: 'SIGNAL',
        title: `PLC «${plc.name}» missing ${isAcPlc ? '100-240VAC' : '24VDC'} supply`,
        description: isAcPlc
          ? !hasSupplyPrimary
            ? 'Terminal L on the PLC CPU is not receiving AC phase supply.'
            : 'Terminal N on the PLC CPU is not connected to the Neutral bus.'
          : !hasSupplyPrimary
          ? 'Terminal +24V on the PLC CPU is not receiving regulated 24VDC from an energized DC PSU.'
          : 'Terminal 0V reference on the PLC CPU is not connected to the 0V DC return bus.',
        clause: 'IEC 61131-2',
        componentId: plc.id,
      });
    }

    if (!hasCom) {
      issues.push({
        id: `plc-no-com-${plc.id}`,
        severity: 'warning',
        category: 'SIGNAL',
        title: `PLC «${plc.name}» Output COM unpowered`,
        description:
          'Digital Output COM terminal is not energized (+24V or L1). Solenoid valves and actuators will remain de-energized.',
        clause: 'IEC 60204-1',
        componentId: plc.id,
      });
    }

    // Validate each wired I/O terminal
    for (const t of terms) {
      if (t.role === 'DI' || t.role === 'DO') {
        const k = nodeKey(plc.id, t.id);
        const connectedWires = wires.filter(
          (w) => nodeKey(w.fromId, w.fromTerminal) === k || nodeKey(w.toId, w.toTerminal) === k
        );
        const connected = connectedWires.length > 0;
        const energized = t.role === 'DO' ? plcPowerOk && hasCom && connected : plcPowerOk && connected;
        plcSignalContinuity[t.label] = {
          connected,
          energized,
          reason: !connected
            ? 'Open terminal (no field wire)'
            : !plcPowerOk
            ? 'PLC 24VDC offline'
            : t.role === 'DO' && !hasCom
            ? 'Safety COM open'
            : undefined,
        };
        if (connected && t.role === 'DO') {
          addPotential(k, hasCom ? 'SIGNAL_HIGH' : 'SIGNAL_LOW');
        }
      }
    }
  }

  propagate();

  // Validate interface relays have complete 0V / +24V circuits
  for (const c of components) {
    if (c.type === 'RELAY_INTERFACE') {
      const a1Wired = wires.some(
        (w) =>
          (w.fromId === c.id && w.fromTerminal === 'top-0') ||
          (w.toId === c.id && w.toTerminal === 'top-0')
      );
      const a2ZeroV = potentialMap.get(nodeKey(c.id, 'bot-0'))?.has('DC0') ?? false;
      if (a1Wired && !a2ZeroV) {
        issues.push({
          id: `coil-no-return-${c.id}`,
          severity: 'critical',
          category: 'SIGNAL',
          title: `Relay «${c.name}» missing 0V return`,
          description: `Control signal is wired to ${c.name}, but coil A2/0V has no continuity back to the 24VDC PSU negative bus.`,
          clause: 'IEC 60204-1',
          componentId: c.id,
        });
      }
    }
  }

  // Detect Dead Short Circuits
  const faultedNodes = new Set<string>();
  for (const [k, pots] of potentialMap.entries()) {
    const hasPhase = pots.has('L1') || pots.has('L2') || pots.has('L3');
    const hasDcPlus = pots.has('DC24') || pots.has('DC12') || pots.has('DC5');
    if ((hasPhase && pots.has('N')) || (hasPhase && pots.has('PE')) || (hasDcPlus && pots.has('DC0'))) {
      faultedNodes.add(k);
    }
  }
  if (faultedNodes.size > 0) {
    issues.push({
      id: 'short-circuit-detected',
      severity: 'critical',
      category: 'SAFETY',
      title: 'Direct short-circuit path detected',
      description:
        'A phase conductor or +24VDC rail is directly bridged to Neutral, Earth (PE), or 0V without an intervening load or open switch.',
      clause: 'IEC 60364-4-43',
    });
  }

  // Compute Electrical States per Component & Safety Validations
  const componentStates: Record<string, ComponentElectricalState> = {};
  let totalLoadKw = 0;

  const u0 = settings.voltageV === 400 ? 230 : settings.voltageV;
  const zOrigin =
    settings.faultMode === 'Measured Ze'
      ? Math.max(0.05, settings.zeOhm)
      : u0 / (Math.max(0.5, settings.ikOriginKa) * 1000);

  for (const c of components) {
    const terms = getTerminalsForComponent(c);
    const termStates: Record<string, TerminalElectricalState> = {};
    let hasPhaseSupply = false;
    let hasNeutral = false;
    let hasDc24 = false;
    let hasSignalHigh = false;

    for (const t of terms) {
      const k = nodeKey(c.id, t.id);
      const pots = potentialMap.get(k);
      const faulted = faultedNodes.has(k);
      let potential: TerminalElectricalState['potential'] = 'FLOAT';
      let voltageV = 0;
      let energized = false;

      if (pots?.has('L1')) {
        potential = 'L1';
        voltageV = u0;
        energized = true;
        hasPhaseSupply = true;
      } else if (pots?.has('L2')) {
        potential = 'L2';
        voltageV = u0;
        energized = true;
        hasPhaseSupply = true;
      } else if (pots?.has('L3')) {
        potential = 'L3';
        voltageV = u0;
        energized = true;
        hasPhaseSupply = true;
      } else if (pots?.has('DC24')) {
        potential = 'DC24';
        voltageV = 24;
        energized = true;
        hasDc24 = true;
      } else if (pots?.has('DC12')) {
        potential = 'DC12';
        voltageV = 12;
        energized = true;
      } else if (pots?.has('DC5')) {
        potential = 'DC5';
        voltageV = 5;
        energized = true;
      } else if (pots?.has('SIGNAL_HIGH')) {
        potential = 'SIGNAL_HIGH';
        voltageV = 24;
        energized = true;
        hasSignalHigh = true;
      } else if (pots?.has('N')) {
        potential = 'N';
        hasNeutral = true;
      } else if (pots?.has('PE')) {
        potential = 'PE';
      } else if (pots?.has('DC0')) {
        potential = 'DC0';
      }

      termStates[t.id] = { energized, potential, voltageV, faulted };
    }

    const hasAcPower = Boolean(
      terms.some((t) => t.role === 'L1') &&
        terms.some((t) => potentialMap.get(nodeKey(c.id, t.id))?.has('L1')) &&
        (!terms.some((t) => t.role === 'N') ||
          terms.some((t) => potentialMap.get(nodeKey(c.id, t.id))?.has('N')))
    );
    const isDcDevice =
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'ESTOP_STATION' ||
      (c.poles === '24VDC' && !terms.some((t) => t.role === 'L1'));
    const supplyOk =
      c.type === 'BLANKING_PLATE'
        ? false
        : c.type === 'DC_PSU'
        ? hasPhaseSupply && hasNeutral
        : c.type === 'INDICATOR'
        ? hasPhaseSupply || hasDc24 || hasSignalHigh
        : c.type === 'TERMINAL_BLOCK'
        ? hasPhaseSupply || hasDc24 || hasSignalHigh
        : c.type === 'PLC_CPU' && terms.some((t) => t.role === 'L1')
        ? hasAcPower
        : isDcDevice
        ? hasDc24 &&
          (!terms.some((t) => t.role === 'DC_MINUS') ||
            terms.some((t) => potentialMap.get(nodeKey(c.id, t.id))?.has('DC0')))
        : hasPhaseSupply;

    const active = supplyOk && c.isOn && !c.tripped;
    const currentA = active ? Number(((c.loadKw * 1000) / (isDcDevice && c.type !== 'DC_PSU' ? 24 : u0)).toFixed(1)) : 0;
    const loadPct = c.ratingA > 0 ? Math.min(100, Math.round((currentA / c.ratingA) * 100)) : 0;

    if (active) {
      totalLoadKw += c.loadKw;
    }

    const cableZ = c.cableCrossSectionMm2 > 0 ? (2 * 0.0225 * c.cableLengthM) / c.cableCrossSectionMm2 : 0;
    const loopImpedanceOhm = Number((zOrigin + cableZ).toFixed(3));
    const shortCircuitKa = Number((u0 / (loopImpedanceOhm * 1000)).toFixed(2));
    const cableMaxAmpacityA = getCableMaxAmpacity(c, settings.ambientTempC, settings.groupingFactor);

    componentStates[c.id] = {
      energized: active,
      supplyOk,
      voltageV: isDcDevice ? (active ? 24 : 0) : active ? u0 : 0,
      currentA,
      loadPercent: loadPct,
      shortCircuitKa,
      loopImpedanceOhm,
      cableMaxAmpacityA,
      terminals: termStates,
    };

    // Cable thermal protection check (IEC 60364-4-43)
    if (
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD') &&
      c.sourceId !== null &&
      c.cableCrossSectionMm2 > 0 &&
      c.ratingA > cableMaxAmpacityA
    ) {
      issues.push({
        id: `cable-overheat-${c.id}`,
        severity: 'critical',
        category: 'SAFETY',
        title: `Cable «${c.name}» may overheat and catch fire`,
        description: `The ${c.cableCrossSectionMm2}mm² cable (${c.cableInstallMethod.replace('_', ' ')}) can handle up to ${cableMaxAmpacityA}A, but the breaker trips only at ${c.ratingA}A. Replace the cable or reduce the breaker rating.`,
        clause: 'IEC 60364-4-43',
        componentId: c.id,
      });
    }

    // Breaking capacity Icu vs Ik at origin
    if (
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'FUSE') &&
      c.breakingCapacityKa > 0 &&
      c.breakingCapacityKa < settings.ikOriginKa
    ) {
      issues.push({
        id: `breaking-cap-${c.id}`,
        severity: 'critical',
        category: 'SAFETY',
        title: `Insufficient breaking capacity on «${c.name}»`,
        description: `Prospective short-circuit current at origin is ${settings.ikOriginKa} kA, exceeding the device's Icu (${c.breakingCapacityKa} kA). Upgrade to a 10 kA or 15 kA device.`,
        clause: 'IEC 60364-4-43',
        componentId: c.id,
      });
    }

    // Wet Zone RCD check
    if (
      (c.type === 'MCB' || c.type === 'SERVICE_SOCKET') &&
      (c.zone === 'Bathroom' || c.zone === 'Kitchen')
    ) {
      const parent = components.find((p) => p.id === c.sourceId);
      const hasRcd = parent && (parent.type === 'RCD' || parent.type === 'RCBO');
      if (!hasRcd && c.type !== 'SERVICE_SOCKET') {
        issues.push({
          id: `missing-rcd-${c.id}`,
          severity: 'warning',
          category: 'COMPLIANCE',
          title: `Wet zone «${c.name}» lacks 30mA RCD parent`,
          description: `Circuits in ${c.zone} require 30mA residual current protection per IEC 60364-4-41.`,
          clause: 'IEC 60364-4-41',
          componentId: c.id,
        });
      }
    }

    // Magnetic disconnection check (Zs * Ia <= U0)
    if (c.type === 'MCB' && c.curve && c.ratingA > 0 && c.cableLengthM > 1) {
      const mult = c.curve === 'B' ? 5 : c.curve === 'C' ? 10 : 20;
      const ia = c.ratingA * mult;
      if (loopImpedanceOhm * ia > u0) {
        issues.push({
          id: `zs-trip-${c.id}`,
          severity: 'warning',
          category: 'COORDINATION',
          title: `Loop impedance too high for «${c.name}»`,
          description: `Calculated Zs (${loopImpedanceOhm} Ω) prevents instantaneous magnetic trip (${ia}A) at ${u0}V. Use curve B or increase cable cross-section.`,
          clause: 'IEC 60364-4-41',
          componentId: c.id,
        });
      }
    }

    // Tripped or switched-off warning
    if (c.tripped || !c.isOn) {
      issues.push({
        id: `device-off-${c.id}`,
        severity: 'info',
        category: 'COORDINATION',
        title: `«${c.name}» is ${c.tripped ? 'TRIPPED' : 'switched OFF'}`,
        description: c.tripReason || 'Downstream circuits and loads fed by this device are de-energized.',
        componentId: c.id,
      });
    }
  }

  // Check if regime isn't confirmed yet
  if (!settings.regimeConfirmed) {
    issues.push({
      id: 'regime-unconfirmed',
      severity: 'info',
      category: 'COMPLIANCE',
      title: `Validation regime (${settings.regime}) unconfirmed`,
      description: 'Confirm your regional electrical standard in Panel settings to lock compliance thresholds.',
    });
  }

  // Wire energization map
  const energizedWireIds: Record<string, boolean> = {};
  const faultedWireIds: Record<string, boolean> = {};
  for (const w of wires) {
    const k1 = nodeKey(w.fromId, w.fromTerminal);
    const k2 = nodeKey(w.toId, w.toTerminal);
    const p1 = potentialMap.get(k1);
    const p2 = potentialMap.get(k2);
    const isEnergized = Boolean(
      p1?.has('L1') ||
        p1?.has('L2') ||
        p1?.has('L3') ||
        p1?.has('DC24') ||
        p1?.has('DC12') ||
        p1?.has('DC5') ||
        p1?.has('SIGNAL_HIGH') ||
        p2?.has('L1') ||
        p2?.has('L2') ||
        p2?.has('L3') ||
        p2?.has('DC24') ||
        p2?.has('DC12') ||
        p2?.has('DC5') ||
        p2?.has('SIGNAL_HIGH')
    );
    energizedWireIds[w.id] = isEnergized;
    faultedWireIds[w.id] = faultedNodes.has(k1) || faultedNodes.has(k2);
  }

  const totalLoadRounded = Number(totalLoadKw.toFixed(2));
  const totalCurrentA = Number(((totalLoadRounded * 1000) / u0).toFixed(1));
  const panelUtilizationPct =
    settings.maxPowerKw > 0 ? Math.min(100, Math.round((totalLoadRounded / settings.maxPowerKw) * 100)) : 0;

  if (totalLoadRounded > settings.maxPowerKw) {
    issues.push({
      id: 'panel-overload',
      severity: 'critical',
      category: 'SAFETY',
      title: 'Panel supply capacity exceeded',
      description: `Active demand (${totalLoadRounded} kW) exceeds configured panel supply capacity (${settings.maxPowerKw} kW).`,
      clause: 'IEC 60364-3',
    });
  }

  // Terminal crowding check: max 2 conductors per terminal port (IEC 61439-1)
  const portWireCounts = new Map<string, { entityId: string; terminalId: string; count: number }>();
  for (const w of wires) {
    const k1 = nodeKey(w.fromId, w.fromTerminal);
    const e1 = portWireCounts.get(k1);
    if (e1) e1.count += 1;
    else portWireCounts.set(k1, { entityId: w.fromId, terminalId: w.fromTerminal, count: 1 });

    const k2 = nodeKey(w.toId, w.toTerminal);
    const e2 = portWireCounts.get(k2);
    if (e2) e2.count += 1;
    else portWireCounts.set(k2, { entityId: w.toId, terminalId: w.toTerminal, count: 1 });
  }
  for (const entry of portWireCounts.values()) {
    if (entry.count > 2) {
      const comp = components.find((c) => c.id === entry.entityId);
      const bus = busbars.find((b) => b.id === entry.entityId);
      const entityLabel = comp ? comp.name : bus ? `Busbar ${bus.label}` : entry.entityId;
      issues.push({
        id: `terminal-crowding-${entry.entityId}-${entry.terminalId}`,
        severity: 'warning',
        category: 'COMPLIANCE',
        title: `Crowded terminal on «${entityLabel}» (${entry.count} wires on ${entry.terminalId})`,
        description: `More than 2 conductors are stacked on a single port. Branch circuits using a dedicated signal busbar or tap a spare terminal with fewer than 2 wires.`,
        clause: 'IEC 61439-1',
        componentId: comp?.id,
      });
    }
  }

  // Required Busbar, Ducting & Unwired Equipment Checks
  const activeComps = components.filter((c) => c.type !== 'BLANKING_PLATE');
  if (activeComps.length > 0) {
    const hasPeBus = busbars.some((b) => b.kind === 'PE');
    if (!hasPeBus) {
      issues.push({
        id: 'missing-busbar-pe',
        severity: 'warning',
        category: 'COMPLIANCE',
        title: 'Missing Protective Earth (PE) Busbar',
        description:
          'Panel has active electrical equipment but no PE grounding terminal bar. Add a PE busbar for protective bonding and SPD/field cable earth termination.',
        clause: 'IEC 60364-5-54',
      });
    }

    const needsNeutralBus =
      activeComps.some(
        (c) =>
          getTerminalsForComponent(c).some((t) => t.role === 'N') ||
          c.poles === '1P' ||
          c.poles === '2P' ||
          c.poles === '4P' ||
          c.type === 'DC_PSU' ||
          c.type === 'CONTACTOR' ||
          c.type === 'INDICATOR'
      ) || cables.some((cbl) => cbl.cores >= 2);
    const hasNBus = busbars.some((b) => b.kind === 'N');
    if (needsNeutralBus && !hasNBus) {
      issues.push({
        id: 'missing-busbar-n',
        severity: 'warning',
        category: 'COMPLIANCE',
        title: 'Missing Neutral (N) Busbar',
        description:
          'Panel circuits require a Neutral distribution block (N) for 230V loads, RCDs, meters, or outgoing NYM/NYFGBY neutral cores.',
        clause: 'IEC 61439-1',
      });
    }

    const has3pHardware =
      settings.phases === 3 ||
      activeComps.some((c) => c.poles === '3P' || c.poles === '4P');
    const branchBreakerCount = activeComps.filter(
      (c) =>
        (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE') &&
        c.poles !== '3P' &&
        c.poles !== '4P'
    ).length;
    const hasHeavy3pIncomer = activeComps.some(
      (c) =>
        (c.poles === '3P' || c.poles === '4P') &&
        (c.ratingA >= 100 ||
          c.catalogId === 'cat-mcb-schneider-nsx250n' ||
          c.series?.includes('NSX'))
    );
    if (has3pHardware && (branchBreakerCount >= 2 || hasHeavy3pIncomer)) {
      const hasL1 = busbars.some((b) => b.kind === 'L1' || (b.kind === 'L' && b.label === 'L1'));
      const hasL2 = busbars.some((b) => b.kind === 'L2' || (b.kind === 'L' && b.label === 'L2'));
      const hasL3 = busbars.some((b) => b.kind === 'L3' || (b.kind === 'L' && b.label === 'L3'));
      const missingPhases = [
        !hasL1 ? 'L1' : null,
        !hasL2 ? 'L2' : null,
        !hasL3 ? 'L3' : null,
      ].filter(Boolean);
      if (missingPhases.length > 0) {
        issues.push({
          id: 'missing-busbar-phases',
          severity: 'warning',
          category: 'COMPLIANCE',
          title: `Missing 3-Phase Distribution Busbar (${missingPhases.join(', ')})`,
          description: `3-phase distribution panel with ${branchBreakerCount} branch breakers is missing ${missingPhases.join('/')} busbar(s) for balanced phase distribution.`,
          clause: 'IEC 61439-1',
        });
      }
    }

    const needsDcBus = activeComps.some(
      (c) =>
        c.type === 'DC_PSU' ||
        c.type === 'MODBUS_GATEWAY' ||
        c.type === 'ETH_SWITCH' ||
        c.type === 'ESTOP_STATION' ||
        (c.type === 'PLC_CPU' && !getTerminalsForComponent(c).some((t) => t.role === 'L1'))
    );
    if (needsDcBus) {
      const has24P = busbars.some((b) => b.kind === 'DC24_PLUS');
      const has24M = busbars.some((b) => b.kind === 'DC24_MINUS');
      if (!has24P || !has24M) {
        const missingDc = [!has24P ? '+24V' : null, !has24M ? '0V' : null].filter(Boolean);
        issues.push({
          id: 'missing-busbar-dc',
          severity: 'warning',
          category: 'SIGNAL',
          title: `Missing 24VDC Control Busbar (${missingDc.join(', ')})`,
          description: `24VDC automation equipment requires ${missingDc.join(' and ')} distribution busbar(s) for clean control power branching.`,
          clause: 'IEC 60204-1',
        });
      }
    }

    if ((project.ducts || []).length === 0) {
      issues.push({
        id: 'missing-ducting',
        severity: 'info',
        category: 'COMPLIANCE',
        title: 'Missing 3.5cm Slotted Wiring Ducts',
        description:
          'No PVC wiring ducts/trunking channels are placed inside the enclosure. Run Auto-Route to generate perimeter and inter-rail trunking.',
        clause: 'IEC 61439-1',
      });
    }

    const unwiredComps = activeComps.filter(
      (c) =>
        getTerminalsForComponent(c).length > 0 &&
        !wires.some((w) => w.fromId === c.id || w.toId === c.id)
    );
    if (unwiredComps.length > 0) {
      const preview = unwiredComps
        .slice(0, 3)
        .map((c) => c.name)
        .join(', ');
      issues.push({
        id: 'unwired-components',
        severity: 'warning',
        category: 'COMPLIANCE',
        title: `${unwiredComps.length} component(s) have no wiring`,
        description: `Unwired device(s): ${preview}${unwiredComps.length > 3 ? ` +${unwiredComps.length - 3} more` : ''}. Run Auto-Route or Auto-Fix to complete internal connections.`,
        clause: 'IEC 60364-5-52',
        componentId: unwiredComps[0].id,
      });
    }
  }

  // Enclosure active panel area boundary enforcement audit
  const boundaryOverflows = checkPanelBoundaryOverflows(project);
  for (const ov of boundaryOverflows) {
    issues.push({
      id: `boundary-overflow-${ov.entityKind}-${ov.id}`,
      severity: 'critical',
      category: 'COMPLIANCE',
      title: `Enclosure boundary overflow: ${ov.label}`,
      description: ov.reason,
      clause: 'IEC 61439-1',
      componentId: ov.entityKind === 'component' ? ov.id : undefined,
    });
  }

  // Evaluate Field Cable states (Cable In / Cable Out) & ampacity compliance
  const cableStates: Record<string, { energized: boolean; terminals: Record<string, TerminalElectricalState> }> = {};
  for (const cbl of cables) {
    const cores = getCableCoreTerminals(cbl);
    const termStates: Record<string, TerminalElectricalState> = {};
    let cableEnergized = false;
    let liveCoresCount = 0;
    let wiredLiveCoresCount = 0;

    for (const core of cores) {
      const k = nodeKey(cbl.id, core.id);
      const pots = potentialMap.get(k);
      const faulted = faultedNodes.has(k);
      let potential: TerminalElectricalState['potential'] = 'FLOAT';
      let voltageV = 0;
      let energized = false;

      if (pots?.has('L1')) {
        potential = 'L1';
        voltageV = u0;
        energized = true;
      } else if (pots?.has('L2')) {
        potential = 'L2';
        voltageV = u0;
        energized = true;
      } else if (pots?.has('L3')) {
        potential = 'L3';
        voltageV = u0;
        energized = true;
      } else if (pots?.has('SIGNAL_HIGH')) {
        potential = 'SIGNAL_HIGH';
        voltageV = 24;
        energized = true;
      } else if (pots?.has('N')) {
        potential = 'N';
      } else if (pots?.has('PE')) {
        potential = 'PE';
      }

      if (energized) cableEnergized = true;
      termStates[core.id] = { energized, potential, voltageV, faulted };

      if (core.role === 'L1' || core.role === 'L2' || core.role === 'L3') {
        liveCoresCount++;
        const isWired = wires.some(
          (w) =>
            (w.fromId === cbl.id && w.fromTerminal === core.id) ||
            (w.toId === cbl.id && w.toTerminal === core.id)
        );
        if (isWired) wiredLiveCoresCount++;
      }
    }

    cableStates[cbl.id] = { energized: cableEnergized, terminals: termStates };

    if (liveCoresCount > 0 && wiredLiveCoresCount === 0) {
      issues.push({
        id: `cable-unwired-${cbl.id}`,
        severity: 'warning',
        category: 'COMPLIANCE',
        title: `Field cable «${cbl.label} (${cbl.cableType})» is not wired`,
        description: `${cbl.direction === 'in' ? 'Incoming feeder' : 'Outgoing field'} cable cores have no wire termination inside the enclosure.`,
        clause: 'IEC 60364-5-52',
      });
    }

    if (cbl.direction === 'out' && cbl.targetEntityId && cbl.crossSectionMm2 > 0) {
      const targetComp = components.find((comp) => comp.id === cbl.targetEntityId);
      if (targetComp && targetComp.ratingA > 0) {
        const ampProbe: PanelComponent = {
          ...targetComp,
          cableCrossSectionMm2: cbl.crossSectionMm2,
          cableInstallMethod: cbl.installMethod === 'underground' ? 'tray' : cbl.installMethod,
        };
        const cblAmp = getCableMaxAmpacity(ampProbe, settings.ambientTempC, settings.groupingFactor);
        if (cblAmp > 0 && targetComp.ratingA > cblAmp) {
          issues.push({
            id: `field-cable-overheat-${cbl.id}`,
            severity: 'critical',
            category: 'SAFETY',
            title: `Outgoing cable «${cbl.label} (${cbl.cableType} ${cbl.cores}×${cbl.crossSectionMm2}mm²)» undersized`,
            description: `Cable ampacity (${cblAmp}A) is below ${targetComp.name} rating (${targetComp.ratingA}A). Increase cable mm² or lower breaker rating.`,
            clause: 'IEC 60364-4-43',
            componentId: targetComp.id,
          });
        }
      }
    }
  }

  const criticalCount = issues.filter((i) => i.severity === 'critical').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return {
    issues,
    criticalCount,
    warningCount,
    infoCount,
    totalLoadKw: totalLoadRounded,
    totalCurrentA,
    panelUtilizationPct,
    componentStates,
    cableStates,
    energizedWireIds,
    faultedWireIds,
    plcPowerOk,
    plcSignalContinuity,
  };
}
