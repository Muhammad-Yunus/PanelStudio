import { COMPONENT_CATALOG } from '../data/catalog.ts';
import { checkPanelBoundaryOverflows } from './antiOverlap.ts';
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
  if (term.side === 'top') {
    const cy = hasTwoTier ? (term.tier === 1 ? 23 : 9) : 9.5;
    return { cx, cy, hasTwoTier };
  }
  const cy = hasTwoTier ? (term.tier === 1 ? deviceHeight - 23 : deviceHeight - 9) : deviceHeight - 9.5;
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
      { id: 'top-n1', label: 'N', side: 'top', slotOffset: 0.27 * m, role: 'N', tier: 0 },
      { id: 'top-n2', label: 'N', side: 'top', slotOffset: 0.73 * m, role: 'N', tier: 0 },
      { id: 'top-p-', label: 'P-', side: 'top', slotOffset: 0.27 * m, role: 'SIGNAL', tier: 1 },
      { id: 'top-p+', label: 'P+', side: 'top', slotOffset: 0.73 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-b', label: 'B', side: 'bottom', slotOffset: 0.27 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-a', label: 'A', side: 'bottom', slotOffset: 0.73 * m, role: 'SIGNAL', tier: 1 },
      { id: 'bot-lin', label: 'Lin', side: 'bottom', slotOffset: 0.27 * m, role: 'L1', tier: 0 },
      { id: 'bot-lout', label: 'Lout', side: 'bottom', slotOffset: 0.73 * m, role: 'L1', tier: 0 },
    ];
  }
  if (
    cat &&
    cat.terminals.length > 0 &&
    comp.poles === cat.defaultPoles &&
    (comp.type === 'PLC_CPU' ||
      comp.type === 'PLC_IO' ||
      comp.type === 'DC_PSU' ||
      comp.type === 'LED_PSU' ||
      comp.type === 'MODBUS_GATEWAY' ||
      comp.type === 'ETH_SWITCH' ||
      comp.type === 'METER' ||
      comp.type === 'ESTOP_STATION')
  ) {
    const ratio = comp.modules / Math.max(0.5, cat.defaultModules);
    return cat.terminals.map((t) => ({ ...t, slotOffset: Number((t.slotOffset * ratio).toFixed(2)) }));
  }
  if (comp.poles === '1P') {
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
    return [
      { id: 'top-0', label: 'L1', side: 'top', slotOffset: left, role: 'L1' },
      { id: 'top-1', label: 'N', side: 'top', slotOffset: right, role: 'N' },
      { id: 'bot-0', label: 'L1', side: 'bottom', slotOffset: left, role: 'L1' },
      { id: 'bot-1', label: 'N', side: 'bottom', slotOffset: right, role: 'N' },
    ];
  }
  if (comp.poles === '3P') {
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

  // Connect wires
  for (const w of wires) {
    connectNodes(nodeKey(w.fromId, w.fromTerminal), nodeKey(w.toId, w.toTerminal));
  }

  // Internal pass-through connections inside closed switching/metering devices (power poles only)
  const passThroughDevice = (c: PanelComponent): boolean => {
    if (!c.isOn || c.tripped) return false;
    if (c.type === 'BLANKING_PLATE' || c.type === 'SPD') return false;
    if (c.type === 'DC_PSU' || c.type === 'LED_PSU') return false;
    if (
      c.type === 'PLC_CPU' ||
      c.type === 'PLC_IO' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'SOLENOID_VALVE' ||
      c.type === 'VACUUM_GRIPPER' ||
      c.type === 'PROXIMITY_SENSOR' ||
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
    if (passThroughDevice(c)) {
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

  const rootDevices = components.filter(
    (c) => !c.sourceId && c.type !== 'BLANKING_PLATE' && (c.type === 'MCB' || c.type === 'ISOLATOR' || c.type === 'RCD')
  );
  const primaryIncomer =
    rootDevices.sort((a, b) => a.positionMod - b.positionMod)[0] ||
    components.find((c) => c.type !== 'BLANKING_PLATE');

  if (primaryIncomer) {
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
    const isFedByComponent = wires.some((w) => {
      if (w.toId === bus.id) {
        return components.some((c) => c.id === w.fromId);
      }
      if (w.fromId === bus.id) {
        const comp = components.find((c) => c.id === w.toId);
        if (!comp) return false;
        const outSide = comp.supplyDirection === 'bottom' ? 'top' : 'bottom';
        return getTerminalsForComponent(comp).some(
          (t) => t.id === w.toTerminal && t.side === outSide
        );
      }
      return false;
    });

    if (bus.kind === 'L1' || bus.kind === 'L2' || bus.kind === 'L3' || bus.kind === 'L') {
      const isDownstreamDistributionBus = bus.id.startsWith('bus-dist-') || isFedByComponent;
      if (!isDownstreamDistributionBus) {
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

  // If primaryIncomer is 1P (no N terminal), seed incoming Neutral on the first N busbar
  const incomerHasN = primaryIncomer
    ? getTerminalsForComponent(primaryIncomer).some(
        (t) => t.side === (primaryIncomer.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'N'
      )
    : false;
  if (!incomerHasN) {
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
    if (c.type === 'DC_PSU' || c.type === 'LED_PSU') {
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

  // Validate sensors & solenoid valves have complete 0V / +24V circuits
  for (const c of components) {
    if (c.type === 'SOLENOID_VALVE' || c.type === 'VACUUM_GRIPPER' || c.type === 'RELAY_INTERFACE') {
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
          title: `Actuator «${c.name}» missing 0V return`,
          description: `Control signal is wired to ${c.name}, but terminal 0V (A2) has no continuity back to the 24VDC PSU negative bus.`,
          clause: 'IEC 60204-1',
          componentId: c.id,
        });
      }
    }
    if (c.type === 'PROXIMITY_SENSOR') {
      const has24 = potentialMap.get(nodeKey(c.id, 'top-0'))?.has('DC24') ?? false;
      const outWired = wires.some(
        (w) =>
          (w.fromId === c.id && w.fromTerminal === 'bot-0') ||
          (w.toId === c.id && w.toTerminal === 'bot-0')
      );
      if (outWired && !has24) {
        issues.push({
          id: `sensor-no-24v-${c.id}`,
          severity: 'warning',
          category: 'SIGNAL',
          title: `Sensor «${c.name}» unpowered`,
          description: `Sensor output is wired to PLC DI, but +24V supply terminal has no energized 24VDC feed.`,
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
      c.type === 'SOLENOID_VALVE' ||
      c.type === 'VACUUM_GRIPPER' ||
      c.type === 'PROXIMITY_SENSOR' ||
      c.type === 'ESTOP_STATION' ||
      (c.poles === '24VDC' && !terms.some((t) => t.role === 'L1'));
    const supplyOk =
      c.type === 'BLANKING_PLATE'
        ? false
        : c.type === 'DC_PSU' || c.type === 'LED_PSU'
        ? hasPhaseSupply && hasNeutral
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
    energizedWireIds,
    faultedWireIds,
    plcPowerOk,
    plcSignalContinuity,
  };
}
