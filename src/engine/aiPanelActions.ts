import { z } from 'zod';
import { COMPONENT_CATALOG } from '../data/catalog.ts';
import {
  checkPanelBoundaryOverflows,
  clampDuctToBounds,
  findNearestFreeSlotOnRail,
  findOptimalNewBusbarPlacement,
  findOptimalNewRailPlacement,
  findSmartSlotForComponent,
  getActivePanelBounds,
  getPanelDimensionsMm,
  isDuctPositionValid,
  isRailWithinBounds,
  isSlotFreeOnRail,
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
  findOptimalPanelDimensions,
  tryRelayoutToTargetSize,
} from './autoRelayout.ts';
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
  CombBusbar,
  DinRail,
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

  const optimal = findOptimalNewBusbarPlacement(project, kind, 6);
  if (optimal) {
    const newBus: BusbarBlock = {
      id: `bus-ai-${kind.toLowerCase()}-${project.busbars.length + 1}`,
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
    id: `bus-ai-${kind.toLowerCase()}-${project.busbars.length + 1}`,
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

function rerouteAllPanelWires(project: PanelProject, rebuildCombs: boolean): void {
  const components = project.components.filter((c) => c.type !== 'BLANKING_PLATE');
  // Remove previously auto-created distribution busbars so repeated reroutes never accumulate duplicates
  project.busbars = project.busbars.filter((b) => !b.id.startsWith('bus-dist-'));
  project.wires = [];

  if (components.length === 0) {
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
    if (inL1) addWire(l1Bus.id, 'pin-0', mainIncomer.id, inL1.id, 'L1', 6);
  }

  const rcd = components.find((c) => c.type === 'RCD' && c.id !== mainIncomer.id);
  const meter3p = components.find((c) => c.type === 'METER' && (c.poles === '3P' || c.poles === '4P'));
  const meter1pList = components.filter((c) => c.type === 'METER' && c.poles !== '3P' && c.poles !== '4P');

  if (rcd) {
    const outL1 = getPowerOut(activeFeeder, 'L1');
    const inL1 = getPowerIn(rcd, 'L1');
    const inN = getPowerIn(rcd, 'N');
    if (outL1 && inL1) addWire(activeFeeder.id, outL1.id, rcd.id, inL1.id, 'L1', 6);
    if (inN) addWire(nBus.id, 'pin-0', rcd.id, inN.id, 'N', 6);
    rcd.sourceId = activeFeeder.id;
    activeFeeder = rcd;
  }

  const feederN = getPowerOut(activeFeeder, 'N');
  if (feederN) addWire(activeFeeder.id, feederN.id, nBus.id, 'pin-0', 'N', 6);

  if (meter3p) {
    const terms = getTerminalsForComponent(meter3p);
    const l1 = terms.find((t) => t.side === 'top' && t.role === 'L1');
    const l2 = terms.find((t) => t.side === 'top' && t.role === 'L2');
    const l3 = terms.find((t) => t.side === 'top' && t.role === 'L3');
    const vn = terms.find((t) => t.side === 'top' && t.role === 'N');
    if (l1) {
      if (l1Bus) addWire(l1Bus.id, 'pin-0', meter3p.id, l1.id, 'L1', 6);
      else {
        const out = getPowerOut(activeFeeder, 'L1');
        if (out) addWire(activeFeeder.id, out.id, meter3p.id, l1.id, 'L1', 6);
      }
    }
    if (l2 && l2Bus) addWire(l2Bus.id, 'pin-0', meter3p.id, l2.id, 'L2', 6);
    if (l3 && l3Bus) addWire(l3Bus.id, 'pin-0', meter3p.id, l3.id, 'L3', 6);
    if (vn) addWire(nBus.id, 'pin-0', meter3p.id, vn.id, 'N', 4);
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
          if (bN) addWire(nBus.id, 'pin-0', br.id, bN.id, 'N', 2.5);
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
          if (bN) addWire(nBus.id, 'pin-0', br.id, bN.id, 'N', 2.5);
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
      if (phaseBus) addWire(phaseBus.id, 'pin-0', m.id, inL.id, phaseType, 2.5);
      else {
        const sup = getPowerOut(acSupply, 'L1');
        if (sup) addWire(acSupply.id, sup.id, m.id, inL.id, 'L1', 2.5);
      }
    }
    if (inN) addWire(nBus.id, 'pin-0', m.id, inN.id, 'N', 2.5);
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
    if (nIn) addWire(nBus.id, 'pin-0', psu.id, nIn.id, 'N', 2.5);
    if (peIn) addWire(psu.id, peIn.id, peBus.id, 'pin-0', 'PE', 2.5);
    if (dcPlusBus && dcMinusBus) {
      const dcP = terms.find((t) => t.role === 'DC_PLUS');
      const dcM = terms.find((t) => t.role === 'DC_MINUS');
      if (dcP) addWire(psu.id, dcP.id, dcPlusBus.id, 'pin-0', 'DC24', 2.5);
      if (dcM) addWire(psu.id, dcM.id, dcMinusBus.id, 'pin-0', 'DC0', 2.5);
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
        // Daisy-chain RS-485 meters cleanly into gateway (max 2 wires per RS-485 terminal)
        for (let i = 0; i < mTargets.length; i++) {
          const cur = mTargets[i];
          const curSig = getTerminalsForComponent(cur).find((t) => t.role === 'SIGNAL');
          if (!curSig) continue;
          if (i + 1 < mTargets.length) {
            const nxt = mTargets[i + 1];
            const nxtSig = getTerminalsForComponent(nxt).find((t) => t.role === 'SIGNAL');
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
  for (const k of components.filter((c) => c.type === 'CONTACTOR' || c.type === 'SOLENOID_VALVE' || c.type === 'VACUUM_GRIPPER')) {
    const terms = getTerminalsForComponent(k);
    const a1 = terms.find((t) => t.role === 'COIL_A1');
    const a2 = terms.find((t) => t.role === 'COIL_A2');
    if (k.type === 'CONTACTOR') {
      const inL = terms.find((t) => t.side === 'top' && t.role === 'L1');
      const sup = getPowerOut(acSupply, 'L1');
      if (sup && inL) addWire(acSupply.id, sup.id, k.id, inL.id, 'L1', 1.5);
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
    b.terminalsCount = Math.max(4, Math.min(28, sorted.length + 2));
    const resolved = resolveBusbarPosition(project, b, b.id);
    b.x = resolved.x;
    b.y = resolved.y;
  }

  if (rebuildCombs) project.combBusbars = combBusbars;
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

  const l1 = terms.find((t) => t.side === (comp.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'L1');
  const n = terms.find((t) => t.side === (comp.supplyDirection === 'bottom' ? 'bottom' : 'top') && t.role === 'N');
  if (l1 && feeder) {
    const fOut = getTerminalsForComponent(feeder).find((t) => t.side === 'bottom' && t.role === 'L1');
    if (fOut) {
      comp.sourceId = feeder.id;
      addW(feeder.id, fOut.id, comp.id, l1.id, 'L1', comp.cableCrossSectionMm2 || 2.5);
    }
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
      const baseX = next.rails[0]?.x ?? 120;
      const startY = next.rails[0]?.y ?? 132;
      const targetRails = action.railCount ?? next.rails.length;
      const targetCap = action.modulesPerRail ?? next.rails[0]?.modulesCapacity ?? 8;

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
              Math.ceil((baseX + targetCap * MOD_WIDTH + 40) / PANEL_PX_PER_MM)
            )
          : next.settings.panelWidthMm;

      const desiredHeightMm =
        typeof action.panelHeightMm === 'number'
          ? action.panelHeightMm
          : action.railCount !== undefined
          ? Math.max(
              next.settings.panelHeightMm,
              Math.ceil((startY + (targetRails - 1) * 240 + 110) / PANEL_PX_PER_MM)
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

      let directWorked = false;
      if (!action.reflowComponents) {
        const rebuiltRails: DinRail[] = [];
        for (let i = 0; i < targetRails; i++) {
          const old = next.rails[i];
          const railX = old?.x ?? baseX;
          const candidateRail: DinRail = {
            id: old?.id || `rail-${i + 1}`,
            name: action.railNames?.[i] || old?.name || `Rail ${i + 1}`,
            modulesCapacity: targetCap,
            y: startY + i * 240,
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

          if (!overflowBlocked) {
            next.components = placed;
            next.ducts = buildAutoDuctsForRails(next.rails, true, bounds);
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
        if (action.rerouteWires && next.components.length > 0) {
          rerouteAllPanelWires(next, true);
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
        rerouteAllPanelWires(next, true);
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
          const requestedRail =
            typeof req.railIndex === 'number' && next.rails[req.railIndex]
              ? next.rails[req.railIndex]
              : undefined;

          let smart = findSmartSlotForComponent(
            next,
            cat.type,
            mods,
            requestedRail?.id,
            i === 0 ? req.positionMod : undefined
          );

          let targetRail = smart
            ? next.rails.find((r) => r.id === smart.railId)
            : requestedRail || next.rails[0];
          let pos: number | null = smart ? smart.posMod : null;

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
              const overflowCheck = checkPanelBoundaryOverflows({
                settings: next.settings,
                rails: candidateRails,
                components: next.components,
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
