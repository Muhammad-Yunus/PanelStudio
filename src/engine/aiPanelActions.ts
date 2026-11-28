import { z } from 'zod';
import { COMPONENT_CATALOG } from '../data/catalog.ts';
import {
  type ActivePanelBounds,
  checkPanelBoundaryOverflows,
  clampDuctToBounds,
  findNearestFreeSlotOnRail,
  getActivePanelBounds,
  getPanelDimensionsMm,
  isDuctPositionValid,
  isRailWithinBounds,
  isSlotFreeOnRail,
  LAYOUT_DUCT_WIDTH_PX,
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
import { getTerminalsForComponent } from './electricalSolver.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  CombBusbar,
  DinRail,
  PanelComponent,
  PanelProject,
  WireConnection,
  WireType,
} from '../types/panel.ts';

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
  }),
  z.object({
    type: z.literal('remove_components'),
    componentIds: z.array(z.string()).optional(),
    matchNameOrType: z.string().max(80).optional(),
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
      cableCrossSectionMm2: z.number().min(0.5).max(35).optional(),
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
    rebuildCombBusbars: z.boolean().optional().default(true),
    rebuildDuctingFirst: z.boolean().optional().default(false),
  }),
]);

export type AiPanelAction = z.infer<typeof aiActionSchema>;

const MOD_WIDTH = 52;

function cloneProject(p: PanelProject): PanelProject {
  return JSON.parse(JSON.stringify(p)) as PanelProject;
}

export function buildAutoDuctsForRails(
  rails: DinRail[],
  includeVertical = true,
  bounds?: ActivePanelBounds
): CableDuct[] {
  if (rails.length === 0) return [];
  const minRailX = Math.min(...rails.map((r) => r.x ?? 95));
  const maxRightX = Math.max(...rails.map((r) => (r.x ?? 95) + r.modulesCapacity * MOD_WIDTH));
  const rawStartX = Math.max(bounds ? bounds.x + 4 : 18, minRailX - 42);
  const rawRightX = bounds ? Math.min(bounds.right - 4, maxRightX + 26) : maxRightX + 26;
  const hLen = Math.max(240, rawRightX - rawStartX);
  const topY = Math.max(bounds ? bounds.y + 4 : 24, rails[0].y - 156);
  const lastY = rails[rails.length - 1].y;
  const rawBotY = lastY + 98;
  const botY = bounds ? Math.min(bounds.bottom - LAYOUT_DUCT_WIDTH_PX - 4, rawBotY) : rawBotY;
  const vLen = Math.max(120, botY + LAYOUT_DUCT_WIDTH_PX - topY);

  const rawDucts: CableDuct[] = [
    {
      id: 'duct-ai-top',
      label: 'Top Trunking',
      orientation: 'horizontal',
      x: rawStartX,
      y: topY,
      lengthPx: hLen,
      widthMm: 35,
    },
  ];

  for (let i = 0; i < rails.length - 1; i++) {
    rawDucts.push({
      id: `duct-ai-mid-${i + 1}`,
      label: `Inter-Rail ${i + 1}`,
      orientation: 'horizontal',
      x: rawStartX,
      y: rails[i].y + 102,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  rawDucts.push({
    id: 'duct-ai-bot',
    label: 'Bottom Trunking',
    orientation: 'horizontal',
    x: rawStartX,
    y: botY,
    lengthPx: hLen,
    widthMm: 35,
  });

  if (includeVertical) {
    rawDucts.push(
      {
        id: 'duct-ai-left',
        label: 'Left Riser',
        orientation: 'vertical',
        x: rawStartX,
        y: topY,
        lengthPx: vLen,
        widthMm: 35,
      },
      {
        id: 'duct-ai-right',
        label: 'Right Riser',
        orientation: 'vertical',
        x: rawStartX + hLen - LAYOUT_DUCT_WIDTH_PX,
        y: topY,
        lengthPx: vLen,
        widthMm: 35,
      }
    );
  }

  return bounds ? rawDucts.map((d) => clampDuctToBounds(d, bounds)) : rawDucts;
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

function ensureBusbar(
  project: PanelProject,
  kind: BusbarBlock['kind'],
  label: string,
  color: BusbarBlock['color']
): BusbarBlock {
  const existing = project.busbars.find(
    (b) => b.kind === kind && (kind !== 'L' || b.label === label)
  );
  if (existing) return existing;

  const bounds = getActivePanelBounds(project);
  const lastY = project.rails[project.rails.length - 1]?.y ?? 456;
  const maxRightX = Math.max(...project.rails.map((r) => (r.x ?? 95) + r.modulesCapacity * MOD_WIDTH));
  const draftBus: BusbarBlock = {
    id: `bus-ai-${kind.toLowerCase()}-${project.busbars.length + 1}`,
    kind,
    label,
    x: Math.min(
      bounds.right - 200,
      Math.max(
        bounds.x + 12,
        kind === 'PE'
          ? Math.max(520, maxRightX - 240)
          : kind === 'DC24_PLUS'
          ? 360
          : kind === 'DC24_MINUS'
          ? 540
          : 120
      )
    ),
    y: Math.min(bounds.bottom - 50, lastY + 165),
    terminalsCount: 16,
    color,
    orientation: 'horizontal',
  };
  const resolved = resolveBusbarPosition(project, draftBus);
  const newBus: BusbarBlock = { ...draftBus, x: resolved.x, y: resolved.y };
  project.busbars.push(newBus);
  return newBus;
}

function rerouteAllPanelWires(project: PanelProject, rebuildCombs: boolean): void {
  const components = project.components.filter((c) => c.type !== 'BLANKING_PLATE');
  if (components.length === 0) {
    project.wires = [];
    if (rebuildCombs) project.combBusbars = [];
    return;
  }

  const nBus = ensureBusbar(project, 'N', 'N', 'blue');
  const peBus = ensureBusbar(project, 'PE', 'PE', 'green');

  const needsDc = components.some(
    (c) =>
      c.type === 'DC_PSU' ||
      c.type === 'LED_PSU' ||
      c.type === 'PLC_CPU' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'SOLENOID_VALVE' ||
      c.type === 'VACUUM_GRIPPER' ||
      c.type === 'PROXIMITY_SENSOR' ||
      c.type === 'ESTOP_STATION'
  );
  const dcPlusBus = needsDc ? ensureBusbar(project, 'DC24_PLUS', '+24V', 'red') : null;
  const dcMinusBus = needsDc ? ensureBusbar(project, 'DC24_MINUS', '0V', 'slate') : null;

  // Ensure busbar terminal capacities fit
  for (const b of project.busbars) {
    b.terminalsCount = Math.max(b.terminalsCount, Math.min(38, components.length + 6));
  }

  const pinCounters: Record<string, number> = {};
  const nextPin = (bus: BusbarBlock): string => {
    const idx = pinCounters[bus.id] || 0;
    pinCounters[bus.id] = idx + 1;
    return `pin-${Math.min(bus.terminalsCount - 1, idx)}`;
  };

  const wires: WireConnection[] = [];
  const addWire = (
    fromId: string,
    fromTerminal: string,
    toId: string,
    toTerminal: string,
    wireType: WireType,
    crossSectionMm2 = 2.5
  ) => {
    wires.push({
      id: `ai-w-${wires.length + 1}`,
      fromId,
      fromTerminal,
      toId,
      toTerminal,
      wireType,
      crossSectionMm2,
    });
  };

  const getPowerOut = (c: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
    const side = c.supplyDirection === 'bottom' ? 'top' : 'bottom';
    const terms = getTerminalsForComponent(c);
    return terms.find((t) => t.side === side && t.role === role) || terms.find((t) => t.role === role);
  };
  const getPowerIn = (c: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
    const side = c.supplyDirection === 'bottom' ? 'bottom' : 'top';
    const terms = getTerminalsForComponent(c);
    return terms.find((t) => t.side === side && t.role === role) || terms.find((t) => t.role === role);
  };

  const l1Bus = project.busbars.find((b) => b.kind === 'L' && b.label === 'L1');
  const l2Bus = project.busbars.find((b) => b.kind === 'L' && b.label === 'L2');
  const l3Bus = project.busbars.find((b) => b.kind === 'L' && b.label === 'L3');

  const incomerCandidates = components.filter(
    (c) => c.type === 'ISOLATOR' || c.type === 'RCD' || c.type === 'MCB' || c.type === 'ATS'
  );
  const mainIncomer = incomerCandidates[0] || components[0];
  let activeFeeder = mainIncomer;

  if (l1Bus) {
    const inL1 = getPowerIn(mainIncomer, 'L1');
    if (inL1) addWire(l1Bus.id, nextPin(l1Bus), mainIncomer.id, inL1.id, 'L1', 6);
  }

  const rcd = components.find((c) => c.type === 'RCD' && c.id !== mainIncomer.id);
  const meter3p = components.find((c) => c.type === 'METER' && (c.poles === '3P' || c.poles === '4P'));
  const meter1pList = components.filter((c) => c.type === 'METER' && c.poles !== '3P' && c.poles !== '4P');

  if (rcd) {
    const outL1 = getPowerOut(activeFeeder, 'L1');
    const inL1 = getPowerIn(rcd, 'L1');
    const inN = getPowerIn(rcd, 'N');
    if (outL1 && inL1) addWire(activeFeeder.id, outL1.id, rcd.id, inL1.id, 'L1', 6);
    if (inN) addWire(nBus.id, nextPin(nBus), rcd.id, inN.id, 'N', 6);
    rcd.sourceId = activeFeeder.id;
    activeFeeder = rcd;
  }

  const feederN = getPowerOut(activeFeeder, 'N');
  if (feederN) addWire(activeFeeder.id, feederN.id, nBus.id, nextPin(nBus), 'N', 6);

  if (meter3p) {
    const terms = getTerminalsForComponent(meter3p);
    const l1 = terms.find((t) => t.side === 'top' && t.role === 'L1');
    const l2 = terms.find((t) => t.side === 'top' && t.role === 'L2');
    const l3 = terms.find((t) => t.side === 'top' && t.role === 'L3');
    const vn = terms.find((t) => t.side === 'top' && t.role === 'N');
    if (l1) {
      if (l1Bus) addWire(l1Bus.id, nextPin(l1Bus), meter3p.id, l1.id, 'L1', 6);
      else {
        const out = getPowerOut(activeFeeder, 'L1');
        if (out) addWire(activeFeeder.id, out.id, meter3p.id, l1.id, 'L1', 6);
      }
    }
    if (l2 && l2Bus) addWire(l2Bus.id, nextPin(l2Bus), meter3p.id, l2.id, 'L2', 6);
    if (l3 && l3Bus) addWire(l3Bus.id, nextPin(l3Bus), meter3p.id, l3.id, 'L3', 6);
    if (vn) addWire(nBus.id, nextPin(nBus), meter3p.id, vn.id, 'N', 4);
  }

  // Group branch MCBs/RCBOs/AFDDs per rail with optional comb busbars
  const combBusbars: CombBusbar[] = rebuildCombs ? [] : [...project.combBusbars];
  const branchBreakers = components.filter(
    (c) =>
      c.id !== mainIncomer.id &&
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
  );

  const byRail = new Map<string, PanelComponent[]>();
  for (const br of branchBreakers) {
    const list = byRail.get(br.railId) || [];
    list.push(br);
    byRail.set(br.railId, list);
  }

  for (const [railId, list] of byRail.entries()) {
    list.sort((a, b) => a.positionMod - b.positionMod);
    let run: PanelComponent[] = [];
    let runSum = 0;

    const flush = () => {
      if (run.length === 0) return;
      const first = run[0];
      if (rebuildCombs && run.length >= 2) {
        const last = run[run.length - 1];
        combBusbars.push({
          id: `comb-ai-${combBusbars.length + 1}`,
          railId,
          side: 'top',
          startMod: first.positionMod,
          endMod: last.positionMod + last.modules - 0.5,
          poles: '1P',
          ratingA: 63,
          brand: 'schneider',
          partNumber: 'A9XPH112',
          conductor: 'L1',
        });
        const fL1 = getPowerOut(activeFeeder, 'L1');
        const bL1 = getPowerIn(first, 'L1');
        if (fL1 && bL1) addWire(activeFeeder.id, fL1.id, first.id, bL1.id, 'L1', 6);
        for (const r of run) r.sourceId = activeFeeder.id;
      } else {
        for (const br of run) {
          const fL1 = getPowerOut(activeFeeder, 'L1');
          const bL1 = getPowerIn(br, 'L1');
          if (fL1 && bL1) addWire(activeFeeder.id, fL1.id, br.id, bL1.id, 'L1', 2.5);
          const bN = getPowerIn(br, 'N');
          if (bN) addWire(nBus.id, nextPin(nBus), br.id, bN.id, 'N', 2.5);
          br.sourceId = activeFeeder.id;
        }
      }
      run = [];
      runSum = 0;
    };

    for (const br of list) {
      const canComb = br.type === 'MCB' && br.poles === '1P' && br.modules === 1;
      const prev = run[run.length - 1];
      const contiguous = prev ? Math.abs(prev.positionMod + prev.modules - br.positionMod) < 0.05 : true;
      if (canComb && contiguous && runSum + br.ratingA <= 63) {
        run.push(br);
        runSum += br.ratingA;
      } else {
        flush();
        if (canComb) {
          run.push(br);
          runSum = br.ratingA;
        } else {
          const fL1 = getPowerOut(activeFeeder, 'L1');
          const bL1 = getPowerIn(br, 'L1');
          if (fL1 && bL1) addWire(activeFeeder.id, fL1.id, br.id, bL1.id, 'L1', 2.5);
          const bN = getPowerIn(br, 'N');
          if (bN) addWire(nBus.id, nextPin(nBus), br.id, bN.id, 'N', 2.5);
          br.sourceId = activeFeeder.id;
        }
      }
    }
    flush();
  }

  const acSupply = branchBreakers[0] || activeFeeder;

  // Wire 1P Meters
  meter1pList.forEach((m, idx) => {
    const phaseType: WireType = idx % 3 === 0 ? 'L1' : idx % 3 === 1 ? 'L2' : 'L3';
    const phaseBus = idx % 3 === 0 ? l1Bus : idx % 3 === 1 ? l2Bus : l3Bus;
    const inL = getPowerIn(m, 'L1');
    const inN = getPowerIn(m, 'N');
    if (inL) {
      if (phaseBus) addWire(phaseBus.id, nextPin(phaseBus), m.id, inL.id, phaseType, 2.5);
      else {
        const sup = getPowerOut(acSupply, 'L1');
        if (sup) addWire(acSupply.id, sup.id, m.id, inL.id, 'L1', 2.5);
      }
    }
    if (inN) addWire(nBus.id, nextPin(nBus), m.id, inN.id, 'N', 2.5);
  });

  // Wire PSUs
  const psus = components.filter((c) => c.type === 'DC_PSU' || c.type === 'LED_PSU');
  for (const psu of psus) {
    const terms = getTerminalsForComponent(psu);
    const lIn = terms.find((t) => t.role === 'L1');
    const nIn = terms.find((t) => t.role === 'N');
    const peIn = terms.find((t) => t.role === 'PE');
    const sup = getPowerOut(acSupply, 'L1');
    if (sup && lIn) addWire(acSupply.id, sup.id, psu.id, lIn.id, 'L1', 2.5);
    if (nIn) addWire(nBus.id, nextPin(nBus), psu.id, nIn.id, 'N', 2.5);
    if (peIn) addWire(psu.id, peIn.id, peBus.id, nextPin(peBus), 'PE', 2.5);
    if (dcPlusBus && dcMinusBus) {
      const dcP = terms.find((t) => t.role === 'DC_PLUS');
      const dcM = terms.find((t) => t.role === 'DC_MINUS');
      if (dcP) addWire(psu.id, dcP.id, dcPlusBus.id, nextPin(dcPlusBus), 'DC24', 2.5);
      if (dcM) addWire(psu.id, dcM.id, dcMinusBus.id, nextPin(dcMinusBus), 'DC0', 2.5);
    }
    psu.sourceId = acSupply.id;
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
      const sup = getPowerOut(acSupply, 'L1');
      if (sup) addWire(acSupply.id, sup.id, plc.id, lIn.id, 'L1', 1.5);
      addWire(nBus.id, nextPin(nBus), plc.id, nIn.id, 'N', 1.5);
      if (peIn) addWire(plc.id, peIn.id, peBus.id, nextPin(peBus), 'PE', 1.5);
    } else if (dcP && dcM && dcPlusBus && dcMinusBus) {
      addWire(dcPlusBus.id, nextPin(dcPlusBus), plc.id, dcP.id, 'DC24', 1.5);
      addWire(plc.id, dcM.id, dcMinusBus.id, nextPin(dcMinusBus), 'DC0', 1.5);
    }
    if (comTerm && dcPlusBus) {
      addWire(dcPlusBus.id, nextPin(dcPlusBus), plc.id, comTerm.id, 'DC24', 1.5);
    }
  }

  const gateways = components.filter((c) => c.type === 'MODBUS_GATEWAY' || c.type === 'ETH_SWITCH');
  for (const gw of gateways) {
    const terms = getTerminalsForComponent(gw);
    const vp = terms.find((t) => t.role === 'DC_PLUS');
    const vm = terms.find((t) => t.role === 'DC_MINUS');
    const fg = terms.find((t) => t.role === 'PE');
    if (vp && dcPlusBus) addWire(dcPlusBus.id, nextPin(dcPlusBus), gw.id, vp.id, 'DC24', 0.75);
    if (vm && dcMinusBus) addWire(gw.id, vm.id, dcMinusBus.id, nextPin(dcMinusBus), 'DC0', 0.75);
    if (fg) addWire(gw.id, fg.id, peBus.id, nextPin(peBus), 'PE', 1.5);
    if (gw.type === 'MODBUS_GATEWAY') {
      const gwSig = terms.find((t) => t.role === 'SIGNAL');
      const mTargets = [meter3p, meter1pList[0]].filter((m): m is PanelComponent => Boolean(m));
      for (const mt of mTargets) {
        const mSig = getTerminalsForComponent(mt).find((t) => t.role === 'SIGNAL');
        if (mSig && gwSig) addWire(mt.id, mSig.id, gw.id, gwSig.id, 'SIGNAL', 0.75);
      }
    }
  }

  const plcDo = primaryPlc ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DO') : [];
  let doIdx = 0;
  for (const k of components.filter((c) => c.type === 'CONTACTOR' || c.type === 'SOLENOID_VALVE' || c.type === 'VACUUM_GRIPPER')) {
    const terms = getTerminalsForComponent(k);
    const a1 = terms.find((t) => t.role === 'COIL_A1');
    const a2 = terms.find((t) => t.role === 'COIL_A2');
    if (k.type === 'CONTACTOR') {
      const inL = terms.find((t) => t.side === 'top' && t.role === 'L1');
      const sup = getPowerOut(acSupply, 'L1');
      if (sup && inL) addWire(acSupply.id, sup.id, k.id, inL.id, 'L1', 1.5);
      if (a2) addWire(k.id, a2.id, nBus.id, nextPin(nBus), 'N', 1.5);
    } else if (a2 && dcMinusBus) {
      addWire(k.id, a2.id, dcMinusBus.id, nextPin(dcMinusBus), 'DC0', 0.75);
    }
    if (a1 && primaryPlc && plcDo.length > 0) {
      addWire(primaryPlc.id, plcDo[doIdx % plcDo.length].id, k.id, a1.id, 'SIGNAL', 0.75);
      doIdx++;
    }
  }

  project.wires = wires;
  if (rebuildCombs) project.combBusbars = combBusbars;
}

function autoWireSingleComponent(project: PanelProject, comp: PanelComponent): void {
  const nBus = ensureBusbar(project, 'N', 'N', 'blue');
  const peBus = ensureBusbar(project, 'PE', 'PE', 'green');
  const terms = getTerminalsForComponent(comp);
  const existingPinCount = project.wires.length;
  const pin = (bus: BusbarBlock) => `pin-${(existingPinCount + 1) % Math.max(1, bus.terminalsCount)}`;

  const feeder =
    project.components.find(
      (c) => c.id !== comp.id && (c.type === 'RCD' || c.type === 'ISOLATOR' || c.type === 'MCB')
    ) || null;
  const plc = project.components.find((c) => c.id !== comp.id && c.type === 'PLC_CPU');

  const addW = (fromId: string, fromT: string, toId: string, toT: string, wireType: WireType, mm2 = 2.5) => {
    project.wires.push({
      id: `ai-w-${Date.now()}-${project.wires.length + 1}`,
      fromId,
      fromTerminal: fromT,
      toId,
      toTerminal: toT,
      wireType,
      crossSectionMm2: mm2,
    });
  };

  if (comp.poles === '24VDC' || comp.type === 'MODBUS_GATEWAY' || comp.type === 'ETH_SWITCH') {
    const dcP = ensureBusbar(project, 'DC24_PLUS', '+24V', 'red');
    const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
    const pTerm = terms.find((t) => t.role === 'DC_PLUS');
    const mTerm = terms.find((t) => t.role === 'DC_MINUS');
    const peTerm = terms.find((t) => t.role === 'PE');
    if (pTerm) addW(dcP.id, pin(dcP), comp.id, pTerm.id, 'DC24', 0.75);
    if (mTerm) addW(comp.id, mTerm.id, dcM.id, pin(dcM), 'DC0', 0.75);
    if (peTerm) addW(comp.id, peTerm.id, peBus.id, pin(peBus), 'PE', 1.5);
  }

  const l1 = terms.find((t) => t.side === (comp.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'L1');
  const n = terms.find((t) => t.side === (comp.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'N');
  if (l1 && feeder) {
    const fOut = getTerminalsForComponent(feeder).find((t) => t.side === 'bottom' && t.role === 'L1');
    if (fOut) {
      comp.sourceId = feeder.id;
      addW(feeder.id, fOut.id, comp.id, l1.id, 'L1', comp.cableCrossSectionMm2 || 2.5);
    }
  }
  if (n) addW(nBus.id, pin(nBus), comp.id, n.id, 'N', comp.cableCrossSectionMm2 || 2.5);

  const a1 = terms.find((t) => t.role === 'COIL_A1');
  const a2 = terms.find((t) => t.role === 'COIL_A2');
  if (a1 && plc) {
    const plcDo = getTerminalsForComponent(plc).filter((t) => t.role === 'DO');
    if (plcDo.length > 0) {
      addW(plc.id, plcDo[project.wires.length % plcDo.length].id, comp.id, a1.id, 'SIGNAL', 0.75);
    }
  }
  if (a2) {
    if (comp.type === 'CONTACTOR') addW(comp.id, a2.id, nBus.id, pin(nBus), 'N', 1.5);
    else {
      const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
      addW(comp.id, a2.id, dcM.id, pin(dcM), 'DC0', 0.75);
    }
  }
}

export function applyAiPanelActions(
  currentProject: PanelProject,
  actions: AiPanelAction[],
  catalog: CatalogItem[] = COMPONENT_CATALOG
): { project: PanelProject; changeLog: string[] } {
  const next = cloneProject(currentProject);
  if (!next.ducts) next.ducts = [];
  const initDims = getPanelDimensionsMm(next);
  next.settings.panelWidthMm = initDims.widthMm;
  next.settings.panelHeightMm = initDims.heightMm;
  const changeLog: string[] = [];

  for (const action of actions) {
    if (action.type === 'resize_panel') {
      const preResizeSnapshot = cloneProject(next);
      const baseX = next.rails[0]?.x ?? 95;
      const startY = next.rails[0]?.y ?? 186;
      const targetRails = action.railCount ?? next.rails.length;
      const targetCap = action.modulesPerRail ?? next.rails[0]?.modulesCapacity ?? 16;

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

      const desiredWidthMm =
        typeof action.panelWidthMm === 'number'
          ? action.panelWidthMm
          : action.modulesPerRail !== undefined
          ? Math.max(
              next.settings.panelWidthMm,
              Math.ceil((baseX + targetCap * MOD_WIDTH + 54) / PANEL_PX_PER_MM)
            )
          : next.settings.panelWidthMm;

      const desiredHeightMm =
        typeof action.panelHeightMm === 'number'
          ? action.panelHeightMm
          : action.railCount !== undefined
          ? Math.max(
              next.settings.panelHeightMm,
              Math.ceil((startY + (targetRails - 1) * 270 + 76 + 170) / PANEL_PX_PER_MM)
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

      const bounds = getActivePanelBounds(next);

      const rebuiltRails: DinRail[] = [];
      for (let i = 0; i < targetRails; i++) {
        const old = next.rails[i];
        const railX = old?.x ?? baseX;
        const candidateRail: DinRail = {
          id: old?.id || `rail-${i + 1}`,
          name: action.railNames?.[i] || old?.name || `Rail ${i + 1}`,
          modulesCapacity: targetCap,
          y: startY + i * 270,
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

      if (rebuiltRails.length === 0) {
        Object.assign(next, preResizeSnapshot);
        changeLog.push(
          `Blocked resize_panel to ${desiredWidthMm}×${desiredHeightMm}mm: too small for DIN rails.`
        );
        continue;
      }

      next.rails = rebuiltRails;

      // Place existing components strictly inside active enclosure bounds
      const validRailIds = new Set(next.rails.map((r) => r.id));
      let overflowBlocked = false;
      const placed: PanelComponent[] = [];

      if (action.reflowComponents) {
        let rIdx = 0;
        let cursor = 0;
        for (const comp of next.components) {
          while (
            rIdx < next.rails.length &&
            cursor + comp.modules > next.rails[rIdx].modulesCapacity + 0.01
          ) {
            rIdx++;
            cursor = 0;
          }
          if (rIdx >= next.rails.length) {
            overflowBlocked = true;
            break;
          }
          placed.push({
            ...comp,
            railId: next.rails[rIdx].id,
            positionMod: cursor,
          });
          cursor += comp.modules;
        }
      } else {
        for (const comp of next.components) {
          let targetRail = validRailIds.has(comp.railId)
            ? next.rails.find((r) => r.id === comp.railId)!
            : next.rails[next.rails.length - 1];
          let slot = findNearestFreeSlotOnRail(
            { settings: next.settings, rails: next.rails, components: placed, ducts: [], busbars: [] },
            targetRail.id,
            comp.modules,
            comp.positionMod
          );
          if (slot === null) {
            for (const candidateRail of next.rails) {
              const s = findNearestFreeSlotOnRail(
                { settings: next.settings, rails: next.rails, components: placed, ducts: [], busbars: [] },
                candidateRail.id,
                comp.modules,
                0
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
      }

      if (overflowBlocked) {
        Object.assign(next, preResizeSnapshot);
        changeLog.push(
          `Blocked resize_panel to ${desiredWidthMm}×${desiredHeightMm}mm: existing components would overflow active panel area.`
        );
        continue;
      }

      next.components = placed;
      next.ducts = buildAutoDuctsForRails(next.rails, true, bounds);
      const lastRailY = next.rails[next.rails.length - 1]?.y ?? startY;
      next.busbars = next.busbars.map((b) => {
        const shiftedY =
          b.orientation !== 'vertical' && b.y >= startY && b.y < lastRailY + 140
            ? Math.min(bounds.bottom - 50, lastRailY + 165)
            : b.y;
        const pos = resolveBusbarPosition(
          {
            settings: next.settings,
            rails: next.rails,
            components: next.components,
            ducts: next.ducts || [],
            busbars: [],
          },
          { ...b, y: shiftedY }
        );
        return { ...b, x: pos.x, y: pos.y };
      });
      changeLog.push(
        `Resized panel enclosure to ${bounds.widthMm}×${bounds.heightMm}mm (${next.rails.length} DIN rail(s) × ${next.rails[0]?.modulesCapacity ?? targetCap}m)`
      );
    }

    if (action.type === 'add_components') {
      const bounds = getActivePanelBounds(next);
      let addedCount = 0;
      let blockedCount = 0;

      for (const req of action.items) {
        const cat =
          catalog.find((c) => c.id === req.catalogId) ||
          catalog.find(
            (c) =>
              c.name.toLowerCase().includes(req.catalogId.toLowerCase()) ||
              c.sku.toLowerCase() === req.catalogId.toLowerCase()
          );
        if (!cat || cat.type === 'WIRING_DUCT') continue;

        for (let i = 0; i < req.qty; i++) {
          const mods = req.modules ?? cat.defaultModules;
          let targetRail =
            typeof req.railIndex === 'number' && next.rails[req.railIndex]
              ? next.rails[req.railIndex]
              : next.rails[0];

          let pos = targetRail
            ? findFreeSlotOnRail(
                next,
                targetRail,
                mods,
                i === 0 ? req.positionMod : undefined
              )
            : null;

          if (pos === null) {
            for (const candidateRail of next.rails) {
              const candidatePos = findFreeSlotOnRail(next, candidateRail, mods);
              if (candidatePos !== null) {
                targetRail = candidateRail;
                pos = candidatePos;
                break;
              }
            }
          }

          if (pos === null) {
            // Only add an expansion rail if it fits strictly inside active enclosure bounds
            const newRailNum = next.rails.length + 1;
            const prevRail = next.rails[next.rails.length - 1];
            const candidateRail: DinRail = {
              id: `rail-${newRailNum}`,
              name: `Rail ${newRailNum} — AI Expansion`,
              modulesCapacity: prevRail?.modulesCapacity ?? 16,
              y: (prevRail?.y ?? 186) + 270,
              x: prevRail?.x ?? 95,
            };
            const maxFit = maxFittingModulesOnRail(candidateRail, bounds);
            if (maxFit >= Math.ceil(mods)) {
              candidateRail.modulesCapacity = Math.min(candidateRail.modulesCapacity, maxFit);
            }

            if (isRailWithinBounds(candidateRail, bounds) && candidateRail.modulesCapacity >= mods) {
              const candidateRails = [...next.rails, candidateRail];
              const candidateDucts = buildAutoDuctsForRails(candidateRails, true, bounds);
              const overflowCheck = checkPanelBoundaryOverflows({
                settings: next.settings,
                rails: candidateRails,
                components: next.components,
                ducts: candidateDucts,
                busbars: next.busbars,
              });
              if (overflowCheck.length === 0) {
                next.rails = candidateRails;
                next.ducts = candidateDucts;
                targetRail = candidateRail;
                pos = 0;
              }
            }
          }

          if (pos === null || !targetRail) {
            blockedCount++;
            continue;
          }

          const newComp: PanelComponent = {
            id: `ai-cmp-${Date.now()}-${next.components.length + 1}-${i}`,
            catalogId: cat.id,
            type: cat.type,
            brand: cat.brand,
            series: cat.series,
            sku: cat.sku,
            railId: targetRail.id,
            positionMod: pos,
            modules: mods,
            poles: cat.defaultPoles,
            name: req.name ? (req.qty > 1 ? `${req.name} #${i + 1}` : req.name) : `${cat.name} #${next.components.length + 1}`,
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

          next.components.push(newComp);
          if (action.autoWire) {
            autoWireSingleComponent(next, newComp);
          }
          addedCount++;
        }
      }
      if (addedCount > 0) changeLog.push(`Added ${addedCount} component(s) to DIN rails`);
      if (blockedCount > 0) {
        changeLog.push(
          `Blocked ${blockedCount} component(s): active panel enclosure (${bounds.widthMm}×${bounds.heightMm}mm) is full. Emit resize_panel with larger panelWidthMm/panelHeightMm first.`
        );
      }
    }

    if (action.type === 'remove_components') {
      const idSet = new Set(action.componentIds || []);
      const q = action.matchNameOrType?.trim().toLowerCase();
      const before = next.components.length;
      const removedIds = new Set<string>();
      next.components = next.components.filter((c) => {
        const matchId = idSet.has(c.id);
        const matchQuery =
          Boolean(q) && (c.name.toLowerCase().includes(q!) || c.type.toLowerCase() === q);
        if (matchId || matchQuery) {
          removedIds.add(c.id);
          return false;
        }
        return true;
      });
      next.wires = next.wires.filter((w) => !removedIds.has(w.fromId) && !removedIds.has(w.toId));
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
        if (!isSlotFreeOnRail(next, target.railId, desiredPos, target.modules, target.id)) {
          const safePos = findNearestFreeSlotOnRail(next, target.railId, target.modules, desiredPos, target.id);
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
        next.ducts = buildAutoDuctsForRails(next.rails, action.mode !== 'horizontal-only', bounds);
      }
      changeLog.push(`Rebuilt ${next.ducts.length} slotted 3.5cm ducting channel(s)`);
    }

    if (action.type === 'reroute_wires') {
      if (action.rebuildDuctingFirst) {
        next.ducts = buildAutoDuctsForRails(next.rails, true, getActivePanelBounds(next));
      }
      rerouteAllPanelWires(next, action.rebuildCombBusbars);
      changeLog.push(
        `Rerouted ${next.wires.length} conductor/signal wires${action.rebuildCombBusbars ? ` & ${next.combBusbars.length} comb busbars` : ''}`
      );
    }
  }

  // Final anti-overlap & active enclosure bounds pass
  const normalized = resolveAllOverlaps(next);
  return { project: normalized, changeLog };
}
