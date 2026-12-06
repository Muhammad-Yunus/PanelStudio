import {
  checkPanelBoundaryOverflows,
  getActivePanelBounds,
  getPanelDimensionsMm,
  isPanelDoorMounted,
  resolveAllOverlaps,
  resolveBusbarPosition,
} from './antiOverlap.ts';
import {
  alignFieldCablesToTargets,
  arrangePractitionerThreePhaseFlow,
  ensureBusbar,
  isRegularDistributionTopology,
  isThreePhaseDistributionTopology,
  normalizeRegularDistributionDirections,
  rerouteAllPanelWires,
} from './aiPanelActions.ts';
import { buildAutoDuctsForRails, findOptimalPanelDimensions } from './autoRelayout.ts';
import { autoWireCableToPanel, getRecommendedFeederMm2, suggestGlandSize } from './cables.ts';
import {
  getCableMaxAmpacity,
  getTerminalsForComponent,
  solvePanelSimulation,
} from './electricalSolver.ts';
import {
  connectWireRespectingBranchLimit,
  MAX_WIRES_PER_PORT,
} from './smartWiring.ts';
import type {
  BusbarBlock,
  PanelComponent,
  PanelProject,
  SimulationResult,
  WireConnection,
  WireType,
} from '../types/panel.ts';

const STANDARD_WIRE_MM2 = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120];
const STANDARD_ICU_KA = [6, 10, 15, 25, 36, 50];

export interface AutoRouteOutcome {
  project: PanelProject;
  wireCount: number;
  busbarCount: number;
  ductCount: number;
  actionsTaken: string[];
  summary: string;
}

export interface AutoFixOutcome {
  project: PanelProject;
  fixedCount: number;
  remainingIssues: number;
  actionsTaken: string[];
  summary: string;
}

function cloneProject(p: PanelProject): PanelProject {
  return JSON.parse(JSON.stringify(p)) as PanelProject;
}

export function isIssueAutoFixable(issueId: string): boolean {
  return (
    issueId.startsWith('missing-busbar-') ||
    issueId === 'missing-ducting' ||
    issueId === 'unwired-components' ||
    issueId.startsWith('cable-unwired-') ||
    issueId.startsWith('terminal-crowding-') ||
    issueId.startsWith('cable-overheat-') ||
    issueId.startsWith('field-cable-overheat-') ||
    issueId.startsWith('zs-trip-') ||
    issueId.startsWith('breaking-cap-') ||
    issueId.startsWith('missing-rcd-') ||
    issueId.startsWith('plc-no-power-') ||
    issueId.startsWith('plc-no-com-') ||
    issueId.startsWith('coil-no-return-') ||
    issueId === 'panel-overload' ||
    issueId === 'short-circuit-detected' ||
    issueId.startsWith('boundary-overflow-')
  );
}

function ensureDuctingIfMissing(project: PanelProject): boolean {
  if ((project.ducts || []).length > 0) return false;
  const bounds = getActivePanelBounds(project);
  project.ducts = buildAutoDuctsForRails(project.rails, true, bounds, project.components, {
    hasTopCables: (project.cables || []).some((c) => c.entrySide === 'top'),
    hasBottomCables: (project.cables || []).some((c) => c.entrySide === 'bottom'),
  });
  return (project.ducts || []).length > 0;
}

function findPrimaryIncomer(project: PanelProject): PanelComponent | undefined {
  const railOrder = new Map(project.rails.map((r, idx) => [r.id, idx]));
  const activeComps = project.components.filter(
    (c) => c.type !== 'BLANKING_PLATE' && !isPanelDoorMounted(c)
  );
  if (activeComps.length === 0) return undefined;

  const score = (c: PanelComponent): number => {
    const isMulti = c.poles === '3P' || c.poles === '4P' ? 100 : 0;
    const isHeavy =
      c.type === 'MCB' &&
      (c.ratingA >= 100 || c.catalogId === 'cat-mcb-schneider-nsx250n' || c.series?.includes('NSX'));
    const typeScore =
      c.type === 'ATS'
        ? 55
        : isHeavy
        ? 50
        : c.type === 'ISOLATOR'
        ? 45
        : c.type === 'MCB'
        ? 35
        : c.type === 'RCBO'
        ? 30
        : c.type === 'RCD'
        ? 25
        : c.type === 'AFDD'
        ? 20
        : c.type === 'FUSE'
        ? 15
        : 0;
    const ratingBonus = Math.min(20, (c.ratingA || 0) / 25);
    const posPenalty = (railOrder.get(c.railId) ?? 0) * 5 + c.positionMod * 0.2;
    return isMulti + typeScore + ratingBonus - posPenalty;
  };

  return [...activeComps].sort((a, b) => score(b) - score(a))[0];
}

function connectMissingBusbarsInPanel(project: PanelProject, actionsTaken: string[]): void {
  const activeComps = project.components.filter((c) => c.type !== 'BLANKING_PLATE');
  if (activeComps.length === 0) return;

  const addedLabels: string[] = [];
  const hadPe = project.busbars.some((b) => b.kind === 'PE');
  const hadN = project.busbars.some((b) => b.kind === 'N');

  const peBus = ensureBusbar(project, 'PE', 'PE', 'green');
  if (!hadPe) addedLabels.push('PE');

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
    ) || (project.cables || []).some((cbl) => cbl.cores >= 2);

  let nBus: BusbarBlock | null = project.busbars.find((b) => b.kind === 'N') || null;
  if (needsNeutralBus && !hadN) {
    nBus = ensureBusbar(project, 'N', 'N', 'blue');
    addedLabels.push('N');
  }

  const incomer = findPrimaryIncomer(project);
  const incomerFeederMm2 = incomer ? getRecommendedFeederMm2(incomer) : 6;
  const isHeavy3pIncomer = Boolean(
    incomer &&
      (incomer.poles === '3P' || incomer.poles === '4P') &&
      (incomer.ratingA >= 100 ||
        incomer.catalogId === 'cat-mcb-schneider-nsx250n' ||
        incomer.series?.includes('NSX'))
  );
  const addWire = (
    fromId: string,
    fromTerminal: string,
    toId: string,
    toTerminal: string,
    wireType: WireType,
    mm2 = 2.5
  ) => {
    connectWireRespectingBranchLimit(
      project,
      { fromId, fromTerminal, toId, toTerminal, wireType, crossSectionMm2: mm2 },
      { idPrefix: 'fix-w' }
    );
  };

  // Wire Neutral output of incomer/RCD to N busbar if newly added & un-fed
  if (nBus && incomer) {
    const nBusHasIncomerFeed = project.wires.some(
      (w) =>
        w.wireType === 'N' &&
        ((w.fromId === nBus!.id && w.toId === incomer.id) ||
          (w.toId === nBus!.id && w.fromId === incomer.id))
    );
    if (!nBusHasIncomerFeed) {
      const outSide = incomer.supplyDirection === 'bottom' ? 'top' : 'bottom';
      const outN = getTerminalsForComponent(incomer).find(
        (t) => t.side === outSide && t.role === 'N'
      );
      if (outN) {
        addWire(incomer.id, outN.id, nBus.id, 'pin-0', 'N', incomerFeederMm2);
      }
    }
  }

  // Wire PE terminals of devices (SPD, PSU, PLC, Gateway, Switch) to PE busbar if missing
  for (const c of activeComps) {
    const peTerm = getTerminalsForComponent(c).find((t) => t.role === 'PE');
    if (!peTerm) continue;
    const alreadyPe = project.wires.some(
      (w) =>
        (w.fromId === c.id && w.fromTerminal === peTerm.id) ||
        (w.toId === c.id && w.toTerminal === peTerm.id)
    );
    if (!alreadyPe) {
      addWire(c.id, peTerm.id, peBus.id, 'pin-0', 'PE', 2.5);
    }
  }

  // 3-Phase distribution busbars (L1, L2, L3)
  const has3pHardware =
    project.settings.phases === 3 ||
    activeComps.some((c) => c.poles === '3P' || c.poles === '4P');
  const branchBreakers = activeComps.filter(
    (c) =>
      c.id !== incomer?.id &&
      (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE') &&
      c.poles !== '3P' &&
      c.poles !== '4P'
  );
  if (has3pHardware && (branchBreakers.length >= 2 || isHeavy3pIncomer)) {
    const phaseSpecs: Array<{
      kind: 'L1' | 'L2' | 'L3';
      label: 'L1' | 'L2' | 'L3';
      color: BusbarBlock['color'];
    }> = [
      { kind: 'L1', label: 'L1', color: 'brown' },
      { kind: 'L2', label: 'L2', color: 'slate' },
      { kind: 'L3', label: 'L3', color: 'gray' },
    ];
    for (const ps of phaseSpecs) {
      const existing = project.busbars.find(
        (b) => b.kind === ps.kind || (b.kind === 'L' && b.label === ps.label)
      );
      if (!existing) {
        const created = ensureBusbar(
          project,
          ps.kind,
          ps.label,
          ps.color,
          `bus-dist-${ps.label.toLowerCase()}`
        );
        addedLabels.push(ps.label);
        if (incomer) {
          const outSide = incomer.supplyDirection === 'bottom' ? 'top' : 'bottom';
          const outPh = getTerminalsForComponent(incomer).find(
            (t) => t.side === outSide && t.role === ps.kind
          );
          if (outPh) {
            addWire(incomer.id, outPh.id, created.id, 'pin-0', ps.kind, incomerFeederMm2);
          }
        }
      } else if (incomer) {
        const hasFeed = project.wires.some(
          (w) =>
            w.wireType === ps.kind &&
            ((w.fromId === incomer.id && w.toId === existing.id) ||
              (w.toId === incomer.id && w.fromId === existing.id))
        );
        if (hasFeed) {
          for (const w of project.wires) {
            if (
              w.wireType === ps.kind &&
              ((w.fromId === incomer.id && w.toId === existing.id) ||
                (w.toId === incomer.id && w.fromId === existing.id)) &&
              w.crossSectionMm2 < incomerFeederMm2
            ) {
              w.crossSectionMm2 = incomerFeederMm2;
            }
          }
        }
      }
    }
  }

  // 24VDC control busbars (+24V, 0V)
  const needsDc = activeComps.some(
    (c) =>
      c.type === 'DC_PSU' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'ESTOP_STATION' ||
      (c.type === 'PLC_CPU' && !getTerminalsForComponent(c).some((t) => t.role === 'L1'))
  );
  if (needsDc) {
    const had24P = project.busbars.some((b) => b.kind === 'DC24_PLUS');
    const had24M = project.busbars.some((b) => b.kind === 'DC24_MINUS');
    const dcPlus = ensureBusbar(project, 'DC24_PLUS', '+24V', 'red');
    const dcMinus = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
    if (!had24P) addedLabels.push('+24V');
    if (!had24M) addedLabels.push('0V');

    const psu = activeComps.find((c) => c.type === 'DC_PSU');
    if (psu && (!had24P || !had24M)) {
      const terms = getTerminalsForComponent(psu);
      const pTerm = terms.find((t) => t.role === 'DC_PLUS');
      const mTerm = terms.find((t) => t.role === 'DC_MINUS');
      if (pTerm && !had24P) addWire(psu.id, pTerm.id, dcPlus.id, 'pin-0', 'DC24', 2.5);
      if (mTerm && !had24M) addWire(psu.id, mTerm.id, dcMinus.id, 'pin-0', 'DC0', 2.5);
    }
  }

  // Re-ensure each busbar resolves cleanly inside bounds
  for (const b of project.busbars) {
    const pos = resolveBusbarPosition(project, b, b.id);
    b.x = pos.x;
    b.y = pos.y;
  }

  if (addedLabels.length > 0) {
    actionsTaken.push(`Added missing busbar(s): ${addedLabels.join(', ')}`);
  }
}

function wireUnwiredComponent(
  project: PanelProject,
  comp: PanelComponent,
  incomer?: PanelComponent
): boolean {
  const before = project.wires.length;
  const terms = getTerminalsForComponent(comp);
  if (terms.length === 0) return false;

  const nBus = project.busbars.find((b) => b.kind === 'N') || ensureBusbar(project, 'N', 'N', 'blue');
  const peBus = project.busbars.find((b) => b.kind === 'PE') || ensureBusbar(project, 'PE', 'PE', 'green');
  const l1Bus = project.busbars.find((b) => b.kind === 'L1' || (b.kind === 'L' && b.label === 'L1'));

  const addW = (
    fromId: string,
    fromTerminal: string,
    toId: string,
    toTerminal: string,
    wireType: WireType,
    mm2 = 2.5
  ) => {
    connectWireRespectingBranchLimit(
      project,
      { fromId, fromTerminal, toId, toTerminal, wireType, crossSectionMm2: mm2 },
      { idPrefix: 'fix-w' }
    );
  };

  const feeder =
    (comp.sourceId ? project.components.find((c) => c.id === comp.sourceId) : undefined) ||
    project.components.find(
      (c) =>
        c.id !== comp.id &&
        (c.type === 'RCD' || c.type === 'ISOLATOR' || c.type === 'MCB')
    ) ||
    incomer;

  const inSide = comp.supplyDirection === 'bottom' ? 'bottom' : 'top';
  const fOutSide = feeder?.supplyDirection === 'bottom' ? 'top' : 'bottom';

  // DC supply devices
  if (
    comp.type === 'MODBUS_GATEWAY' ||
    comp.type === 'ETH_SWITCH' ||
    comp.type === 'ESTOP_STATION' ||
    (comp.poles === '24VDC' && !terms.some((t) => t.role === 'L1'))
  ) {
    const dcP = ensureBusbar(project, 'DC24_PLUS', '+24V', 'red');
    const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
    const pTerm = terms.find((t) => t.role === 'DC_PLUS');
    const mTerm = terms.find((t) => t.role === 'DC_MINUS');
    const comTerm = terms.find((t) => t.role === 'COM');
    if (pTerm) addW(dcP.id, 'pin-0', comp.id, pTerm.id, 'DC24', 1.0);
    if (mTerm) addW(comp.id, mTerm.id, dcM.id, 'pin-0', 'DC0', 1.0);
    if (comTerm) addW(dcP.id, 'pin-0', comp.id, comTerm.id, 'DC24', 1.0);
  }

  // AC Phase inputs (for non-primary-incomer or components expecting upstream supply)
  if (comp.id !== incomer?.id && comp.type !== 'INDICATOR') {
    for (const ph of ['L1', 'L2', 'L3'] as const) {
      const targetIn = terms.find((t) => t.side === inSide && t.role === ph);
      if (!targetIn) continue;
      const matchingBus = project.busbars.find(
        (b) => b.kind === ph || (b.kind === 'L' && b.label === ph)
      );
      if (matchingBus) {
        addW(matchingBus.id, 'pin-0', comp.id, targetIn.id, ph, comp.cableCrossSectionMm2 || 2.5);
      } else if (feeder) {
        const fOut = getTerminalsForComponent(feeder).find(
          (t) => t.side === fOutSide && t.role === ph
        );
        if (fOut) {
          if (!comp.sourceId) comp.sourceId = feeder.id;
          addW(feeder.id, fOut.id, comp.id, targetIn.id, ph, comp.cableCrossSectionMm2 || 2.5);
        }
      }
    }
  }

  // Neutral input/return
  if (comp.type !== 'INDICATOR') {
    const nTerm = terms.find((t) => t.side === inSide && t.role === 'N') || terms.find((t) => t.role === 'N');
    if (nTerm) {
      addW(nBus.id, 'pin-0', comp.id, nTerm.id, 'N', comp.cableCrossSectionMm2 || 2.5);
    }
  }

  // Earth bonding
  const peTerm = terms.find((t) => t.role === 'PE');
  if (peTerm) {
    addW(comp.id, peTerm.id, peBus.id, 'pin-0', 'PE', 2.5);
  }

  // DC PSU output to 24VDC busbars
  if (comp.type === 'DC_PSU') {
    const dcP = ensureBusbar(project, 'DC24_PLUS', '+24V', 'red');
    const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
    const pTerm = terms.find((t) => t.role === 'DC_PLUS');
    const mTerm = terms.find((t) => t.role === 'DC_MINUS');
    if (pTerm) addW(comp.id, pTerm.id, dcP.id, 'pin-0', 'DC24', 2.5);
    if (mTerm) addW(comp.id, mTerm.id, dcM.id, 'pin-0', 'DC0', 2.5);
  }

  // Contactor / Relay coil return + optional PLC signal
  const a2 = terms.find((t) => t.role === 'COIL_A2');
  if (a2) {
    if (comp.type === 'CONTACTOR') {
      addW(comp.id, a2.id, nBus.id, 'pin-0', 'N', 1.5);
    } else {
      const dcM = ensureBusbar(project, 'DC24_MINUS', '0V', 'slate');
      addW(comp.id, a2.id, dcM.id, 'pin-0', 'DC0', 0.75);
    }
  }

  // Indicator return
  if (comp.type === 'INDICATOR') {
    const x1 = terms.find((t) => t.side === 'top') || terms[0];
    const x2 = terms.find((t) => t.side === 'bottom') || terms[1];
    if (x1 && x2) {
      if (l1Bus) {
        addW(l1Bus.id, 'pin-0', comp.id, x1.id, 'L1', 1.5);
        addW(comp.id, x2.id, nBus.id, 'pin-0', 'N', 1.5);
      } else if (feeder && feeder.id !== comp.id) {
        const fOut = getTerminalsForComponent(feeder).find(
          (t) => t.side === fOutSide && t.role === 'L1'
        );
        if (fOut) {
          addW(feeder.id, fOut.id, comp.id, x1.id, 'L1', 1.5);
          addW(comp.id, x2.id, nBus.id, 'pin-0', 'N', 1.5);
        }
      }
    }
  }

  return project.wires.length > before;
}

function fixCrowdedTerminals(
  project: PanelProject,
  targetKey?: { entityId: string; terminalId: string }
): number {
  let fixedTerminals = 0;

  // Iterate cleanly because rewiring modifies project.wires
  for (let pass = 0; pass < 12; pass++) {
    const counts = new Map<string, { entityId: string; terminalId: string; wires: WireConnection[] }>();
    for (const w of project.wires) {
      const k1 = `${w.fromId}::${w.fromTerminal}`;
      if (!counts.has(k1)) counts.set(k1, { entityId: w.fromId, terminalId: w.fromTerminal, wires: [] });
      counts.get(k1)!.wires.push(w);

      const k2 = `${w.toId}::${w.toTerminal}`;
      if (!counts.has(k2)) counts.set(k2, { entityId: w.toId, terminalId: w.toTerminal, wires: [] });
      counts.get(k2)!.wires.push(w);
    }

    const crowded = Array.from(counts.values()).find((entry) => {
      if (entry.wires.length <= MAX_WIRES_PER_PORT) return false;
      if (targetKey) {
        return entry.entityId === targetKey.entityId && entry.terminalId === targetKey.terminalId;
      }
      return true;
    });

    if (!crowded) break;

    const bus = project.busbars.find((b) => b.id === crowded.entityId);
    if (bus) {
      // Spread excess wires on one busbar pin across spare pins (or grow busbar)
      const excess = crowded.wires.slice(1);
      let movedAny = false;
      for (const w of excess) {
        let freeIdx = -1;
        for (let i = 0; i < bus.terminalsCount; i++) {
          const pin = `pin-${i}`;
          const c = project.wires.filter(
            (pw) =>
              (pw.fromId === bus.id && pw.fromTerminal === pin) ||
              (pw.toId === bus.id && pw.toTerminal === pin)
          ).length;
          if (c === 0) {
            freeIdx = i;
            break;
          }
        }
        if (freeIdx === -1 && bus.terminalsCount < 40) {
          freeIdx = bus.terminalsCount;
          bus.terminalsCount += 2;
        }
        if (freeIdx >= 0) {
          const pin = `pin-${freeIdx}`;
          if (w.fromId === bus.id && w.fromTerminal === crowded.terminalId) w.fromTerminal = pin;
          if (w.toId === bus.id && w.toTerminal === crowded.terminalId) w.toTerminal = pin;
          movedAny = true;
        }
      }
      if (!movedAny) break;
      fixedTerminals++;
      continue;
    }

    // Component port with >2 wires: remove wires beyond first one and re-add them via connectWireRespectingBranchLimit
    // which promotes branches onto a matching distribution busbar cleanly
    const wiresOnPort = [...crowded.wires];
    // Keep one feeder/busbar wire attached if possible
    const keepWire =
      wiresOnPort.find(
        (w) =>
          project.busbars.some((b) => b.id === w.fromId || b.id === w.toId) ||
          (w.wireType !== 'SIGNAL' && w.toId === crowded.entityId)
      ) || wiresOnPort[0];

    const excessWires = wiresOnPort.filter((w) => w.id !== keepWire.id);
    const excessIds = new Set(excessWires.map((w) => w.id));
    project.wires = project.wires.filter((w) => !excessIds.has(w.id));

    for (const ew of excessWires) {
      connectWireRespectingBranchLimit(
        project,
        {
          fromId: ew.fromId,
          fromTerminal: ew.fromTerminal,
          toId: ew.toId,
          toTerminal: ew.toTerminal,
          wireType: ew.wireType,
          crossSectionMm2: ew.crossSectionMm2,
          label: ew.label,
        },
        { idPrefix: 'fix-crowd' }
      );
    }
    fixedTerminals++;
  }

  return fixedTerminals;
}

export function autoRoutePanel(
  currentProject: PanelProject,
  options?: { practitionerFlow?: boolean; ensureCables?: boolean }
): AutoRouteOutcome {
  const next = cloneProject(currentProject);
  if (!next.ducts) next.ducts = [];
  if (!next.cables) next.cables = [];
  const initDims = getPanelDimensionsMm(next);
  next.settings.panelWidthMm = initDims.widthMm;
  next.settings.panelHeightMm = initDims.heightMm;

  const actionsTaken: string[] = [];
  const activeComps = next.components.filter((c) => c.type !== 'BLANKING_PLATE');

  if (activeComps.length === 0) {
    if (ensureDuctingIfMissing(next)) {
      actionsTaken.push(`Added ${next.ducts.length} 3.5cm wiring duct channel(s)`);
    }
    return {
      project: resolveAllOverlaps(next),
      wireCount: next.wires.length,
      busbarCount: next.busbars.length,
      ductCount: next.ducts.length,
      actionsTaken,
      summary:
        actionsTaken.length > 0
          ? 'Auto-Route menyiapkan ducting panel (belum ada komponen DIN untuk dikabelkan).'
          : 'Panel masih kosong — tambahkan komponen terlebih dahulu untuk Auto-Route.',
    };
  }

  const usePractitioner =
    options?.practitionerFlow !== false && isThreePhaseDistributionTopology(next);

  if (usePractitioner) {
    arrangePractitionerThreePhaseFlow(next);
    actionsTaken.push('Menata alur 3-fasa lapangan (Incomer bawah -> Busbar fasa -> Branch MCB atas)');
  } else {
    if (isRegularDistributionTopology(next)) {
      normalizeRegularDistributionDirections(next);
    }
    if (ensureDuctingIfMissing(next)) {
      actionsTaken.push(`Menambahkan ${next.ducts.length} kanal ducting 3.5cm`);
    } else {
      const hasTopCables = (next.cables || []).some((c) => c.entrySide === 'top');
      const firstRailY = next.rails.reduce((m, r) => Math.min(m, r.y), Infinity);
      const hasTopDuct = (next.ducts || []).some(
        (d) => d.orientation === 'horizontal' && d.y < firstRailY
      );
      if (hasTopCables && !hasTopDuct && next.rails.length > 0) {
        const bounds = getActivePanelBounds(next);
        next.ducts = buildAutoDuctsForRails(next.rails, true, bounds, next.components, {
          hasTopCables: true,
          hasBottomCables: (next.cables || []).some((c) => c.entrySide === 'bottom'),
        });
      }
    }
    rerouteAllPanelWires(next, {
      ensureCables: options?.ensureCables ?? false,
      usePhaseBusbars: next.settings.phases === 3,
    });
    alignFieldCablesToTargets(next);
  }

  fixCrowdedTerminals(next);
  const finalProject = resolveAllOverlaps(next);

  actionsTaken.push(
    `Merutekan ${finalProject.wires.length} kabel internal dan ${finalProject.busbars.length} busbar`,
    ...(finalProject.cables && finalProject.cables.length > 0
      ? [`Menyelaraskan ${finalProject.cables.length} kabel masuk/keluar`]
      : [])
  );

  return {
    project: finalProject,
    wireCount: finalProject.wires.length,
    busbarCount: finalProject.busbars.length,
    ductCount: (finalProject.ducts || []).length,
    actionsTaken,
    summary: `Auto-Route selesai: ${finalProject.wires.length} jalur kabel tertata rapi melalui ${(finalProject.ducts || []).length} ducting & ${finalProject.busbars.length} busbar.`,
  };
}

export function autoFixPanel(
  currentProject: PanelProject,
  _simulation?: SimulationResult,
  options?: { issueId?: string }
): AutoFixOutcome {
  let next = cloneProject(currentProject);
  if (!next.ducts) next.ducts = [];
  if (!next.cables) next.cables = [];
  const initDims = getPanelDimensionsMm(next);
  next.settings.panelWidthMm = initDims.widthMm;
  next.settings.panelHeightMm = initDims.heightMm;

  const initialSim = solvePanelSimulation(next);
  const targetIssueId = options?.issueId;
  const actionsTaken: string[] = [];

  const matches = (prefixOrId: string, exact = false): boolean => {
    const issueMatches = initialSim.issues.some((iss) =>
      exact ? iss.id === prefixOrId : iss.id.startsWith(prefixOrId)
    );
    if (!issueMatches) return false;
    if (!targetIssueId) return true;
    return exact ? targetIssueId === prefixOrId : targetIssueId.startsWith(prefixOrId);
  };

  // 1. Direct Short-Circuit Path Cleanup
  if (matches('short-circuit-detected', true)) {
    const busKindById = new Map(next.busbars.map((b) => [b.id, b.kind]));
    const beforeWires = next.wires.length;
    next.wires = next.wires.filter((w) => {
      const kFrom = busKindById.get(w.fromId);
      const kTo = busKindById.get(w.toId);
      const isPhaseWire = w.wireType === 'L1' || w.wireType === 'L2' || w.wireType === 'L3';
      if (isPhaseWire && (kFrom === 'N' || kFrom === 'PE' || kTo === 'N' || kTo === 'PE')) {
        return false;
      }
      if ((w.wireType === 'N' || w.wireType === 'PE') && (kFrom === 'L1' || kFrom === 'L2' || kFrom === 'L3' || kTo === 'L1' || kTo === 'L2' || kTo === 'L3')) {
        return false;
      }
      if (w.wireType === 'DC24' && (kFrom === 'DC24_MINUS' || kFrom === 'GND_DC' || kTo === 'DC24_MINUS' || kTo === 'GND_DC')) {
        return false;
      }
      if (w.wireType === 'DC0' && (kFrom === 'DC24_PLUS' || kTo === 'DC24_PLUS')) {
        return false;
      }
      return true;
    });
    if (next.wires.length < beforeWires) {
      actionsTaken.push(`Menghapus ${beforeWires - next.wires.length} jalur kabel short-circuit`);
    }
  }

  // 2. Panel Overload & Phase Supply Settings
  if (matches('panel-overload', true)) {
    const has3p = next.components.some((c) => c.poles === '3P' || c.poles === '4P');
    if (has3p && next.settings.phases !== 3) {
      next.settings.phases = 3;
      next.settings.voltageV = 400;
      next.settings.preset = `3ph 400V · ${next.settings.grounding}`;
    }
    const targetKw = Math.max(
      next.settings.maxPowerKw,
      Math.ceil((Math.max(initialSim.totalLoadKw, 1) * 1.25) / 5) * 5
    );
    if (targetKw > next.settings.maxPowerKw) {
      next.settings.maxPowerKw = targetKw;
      actionsTaken.push(`Menaikkan kapasitas suplai panel menjadi ${targetKw} kW`);
    }
  }

  // 3. Missing Slotted 3.5cm Ducting
  if (matches('missing-ducting', true)) {
    if (ensureDuctingIfMissing(next)) {
      actionsTaken.push(`Menambahkan ${next.ducts.length} kanal wiring duct 3.5cm`);
    }
  }

  // 4. Missing Required Busbars (PE, N, L1/L2/L3, +24V/0V)
  if (
    !targetIssueId
      ? initialSim.issues.some((i) => i.id.startsWith('missing-busbar-'))
      : targetIssueId.startsWith('missing-busbar-')
  ) {
    connectMissingBusbarsInPanel(next, actionsTaken);
  }

  // 5. Missing Breaking Capacity Icu
  for (const iss of initialSim.issues) {
    if (!iss.id.startsWith('breaking-cap-')) continue;
    if (targetIssueId && targetIssueId !== iss.id) continue;
    const compId = iss.id.slice('breaking-cap-'.length);
    const comp = next.components.find((c) => c.id === compId);
    if (!comp) continue;
    const targetKa =
      STANDARD_ICU_KA.find((v) => v >= next.settings.ikOriginKa) ||
      Math.ceil(next.settings.ikOriginKa);
    if (comp.breakingCapacityKa < targetKa) {
      comp.breakingCapacityKa = targetKa;
      actionsTaken.push(`Menaikkan Icu ${comp.name} menjadi ${targetKa} kA`);
    }
  }

  // 6. Cable Overheat & High Loop Impedance Zs (Components)
  const u0 = next.settings.voltageV === 400 ? 230 : next.settings.voltageV;
  const zOrigin =
    next.settings.faultMode === 'Measured Ze'
      ? Math.max(0.05, next.settings.zeOhm)
      : u0 / (Math.max(0.5, next.settings.ikOriginKa) * 1000);

  for (const iss of initialSim.issues) {
    const isOverheat = iss.id.startsWith('cable-overheat-');
    const isZs = iss.id.startsWith('zs-trip-');
    if (!isOverheat && !isZs) continue;
    if (targetIssueId && targetIssueId !== iss.id) continue;
    const compId = isOverheat
      ? iss.id.slice('cable-overheat-'.length)
      : iss.id.slice('zs-trip-'.length);
    const comp = next.components.find((c) => c.id === compId);
    if (!comp) continue;

    const mult = comp.curve === 'B' ? 5 : comp.curve === 'D' ? 20 : 10;
    const ia = comp.ratingA * mult;
    let upgradedMm2 = comp.cableCrossSectionMm2;
    for (const candMm2 of STANDARD_WIRE_MM2) {
      if (candMm2 < comp.cableCrossSectionMm2) continue;
      const probe: PanelComponent = { ...comp, cableCrossSectionMm2: candMm2 };
      const ampOk =
        getCableMaxAmpacity(probe, next.settings.ambientTempC, next.settings.groupingFactor) >=
        comp.ratingA;
      const zs = zOrigin + (2 * 0.0225 * comp.cableLengthM) / candMm2;
      const zsOk = !isZs || zs * ia <= u0;
      if (ampOk && zsOk) {
        upgradedMm2 = candMm2;
        break;
      }
      upgradedMm2 = candMm2;
    }

    let changedComp = false;
    if (upgradedMm2 > comp.cableCrossSectionMm2) {
      comp.cableCrossSectionMm2 = upgradedMm2;
      changedComp = true;
    }
    if (isZs && comp.type === 'MCB') {
      const zsNow = zOrigin + (2 * 0.0225 * comp.cableLengthM) / Math.max(0.5, comp.cableCrossSectionMm2);
      if (zsNow * ia > u0 && comp.curve !== 'B') {
        comp.curve = 'B';
        changedComp = true;
      }
    }
    if (changedComp) {
      actionsTaken.push(
        `Menyesuaikan kabel ${comp.name} menjadi ${comp.cableCrossSectionMm2}mm²${comp.curve ? ` (Kurva ${comp.curve})` : ''}`
      );
    }
  }

  // 7. Field Cable Overheat (NYM / NYFGBY undersized)
  for (const iss of initialSim.issues) {
    if (!iss.id.startsWith('field-cable-overheat-')) continue;
    if (targetIssueId && targetIssueId !== iss.id) continue;
    const cblId = iss.id.slice('field-cable-overheat-'.length);
    const cbl = (next.cables || []).find((c) => c.id === cblId);
    const targetComp = cbl?.targetEntityId
      ? next.components.find((comp) => comp.id === cbl.targetEntityId)
      : undefined;
    if (!cbl || !targetComp) continue;

    let chosenMm2 = cbl.crossSectionMm2;
    for (const candMm2 of STANDARD_WIRE_MM2) {
      if (candMm2 < cbl.crossSectionMm2) continue;
      const probe: PanelComponent = {
        ...targetComp,
        cableCrossSectionMm2: candMm2,
        cableInstallMethod: cbl.installMethod === 'underground' ? 'conduit' : cbl.installMethod,
      };
      if (
        getCableMaxAmpacity(probe, next.settings.ambientTempC, next.settings.groupingFactor) >=
        targetComp.ratingA
      ) {
        chosenMm2 = candMm2;
        break;
      }
    }
    if (chosenMm2 > cbl.crossSectionMm2) {
      cbl.crossSectionMm2 = chosenMm2;
      cbl.glandSize = suggestGlandSize(cbl.cores, chosenMm2);
      actionsTaken.push(`Menaikkan ukuran kabel ${cbl.label} (${cbl.cableType}) ke ${chosenMm2}mm²`);
    }
  }

  // 8. Wet Zone Missing 30mA RCD Protection
  for (const iss of initialSim.issues) {
    if (!iss.id.startsWith('missing-rcd-')) continue;
    if (targetIssueId && targetIssueId !== iss.id) continue;
    const compId = iss.id.slice('missing-rcd-'.length);
    const comp = next.components.find((c) => c.id === compId);
    if (!comp || comp.type !== 'MCB') continue;

    const existingRcd = next.components.find((c) => c.type === 'RCD' && c.id !== comp.id);
    if (existingRcd) {
      comp.sourceId = existingRcd.id;
      actionsTaken.push(`Menghubungkan sirkuit zona basah ${comp.name} di bawah proteksi ${existingRcd.name}`);
    } else {
      comp.type = 'RCBO';
      comp.rcdSensitivityMa = 30;
      comp.rcdType = 'A';
      actionsTaken.push(`Meng-upgrade ${comp.name} menjadi RCBO 30mA Tipe A untuk proteksi zona basah`);
    }
  }

  // 9. PLC Power, PLC Output COM, Relay Return, Unwired Field Cables & Unwired Components
  const needsWiringFix =
    !targetIssueId
      ? initialSim.issues.some(
          (i) =>
            i.id === 'unwired-components' ||
            i.id.startsWith('plc-no-power-') ||
            i.id.startsWith('plc-no-com-') ||
            i.id.startsWith('coil-no-return-') ||
            i.id.startsWith('cable-unwired-')
        )
      : targetIssueId === 'unwired-components' ||
        targetIssueId.startsWith('plc-no-power-') ||
        targetIssueId.startsWith('plc-no-com-') ||
        targetIssueId.startsWith('coil-no-return-') ||
        targetIssueId.startsWith('cable-unwired-');

  if (needsWiringFix) {
    // Ensure required busbars & ducts exist before adding wires
    connectMissingBusbarsInPanel(next, actionsTaken);
    ensureDuctingIfMissing(next);

    const activeComps = next.components.filter((c) => c.type !== 'BLANKING_PLATE');
    const unwiredComps = activeComps.filter(
      (c) =>
        getTerminalsForComponent(c).length > 0 &&
        !next.wires.some((w) => w.fromId === c.id || w.toId === c.id)
    );

    // If completely unwired or >=50% unwired, perform structured full panel auto-route
    if (
      (next.wires.length === 0 || unwiredComps.length >= Math.max(2, activeComps.length * 0.5)) &&
      (!targetIssueId || targetIssueId === 'unwired-components')
    ) {
      if (isThreePhaseDistributionTopology(next)) {
        arrangePractitionerThreePhaseFlow(next);
      } else {
        if (isRegularDistributionTopology(next)) {
          normalizeRegularDistributionDirections(next);
        }
        rerouteAllPanelWires(next, {
          ensureCables: false,
          usePhaseBusbars: next.settings.phases === 3,
        });
        alignFieldCablesToTargets(next);
      }
      actionsTaken.push(`Melengkapi seluruh pengkabelan (${next.wires.length} jalur) & busbar panel`);
    } else {
      const incomer = findPrimaryIncomer(next);
      let addedSurgical = 0;

      // Unwired components
      if (!targetIssueId || targetIssueId === 'unwired-components') {
        for (const uc of unwiredComps) {
          if (wireUnwiredComponent(next, uc, incomer)) addedSurgical++;
        }
      }

      // PLC COM & Power
      for (const iss of initialSim.issues) {
        if (targetIssueId && targetIssueId !== iss.id) continue;
        if (iss.id.startsWith('plc-no-power-')) {
          const plcId = iss.id.slice('plc-no-power-'.length);
          const plc = next.components.find((c) => c.id === plcId);
          if (plc && wireUnwiredComponent(next, plc, incomer)) addedSurgical++;
        }
        if (iss.id.startsWith('plc-no-com-')) {
          const plcId = iss.id.slice('plc-no-com-'.length);
          const plc = next.components.find((c) => c.id === plcId);
          if (plc) {
            const comTerm = getTerminalsForComponent(plc).find((t) => t.role === 'COM');
            if (comTerm) {
              const dcP = ensureBusbar(next, 'DC24_PLUS', '+24V', 'red');
              connectWireRespectingBranchLimit(
                next,
                {
                  fromId: dcP.id,
                  fromTerminal: 'pin-0',
                  toId: plc.id,
                  toTerminal: comTerm.id,
                  wireType: 'DC24',
                  crossSectionMm2: 1.5,
                },
                { idPrefix: 'fix-com' }
              );
              addedSurgical++;
            }
          }
        }
        if (iss.id.startsWith('coil-no-return-')) {
          const rId = iss.id.slice('coil-no-return-'.length);
          const relay = next.components.find((c) => c.id === rId);
          if (relay) {
            const dcM = ensureBusbar(next, 'DC24_MINUS', '0V', 'slate');
            connectWireRespectingBranchLimit(
              next,
              {
                fromId: relay.id,
                fromTerminal: 'bot-0',
                toId: dcM.id,
                toTerminal: 'pin-0',
                wireType: 'DC0',
                crossSectionMm2: 0.75,
              },
              { idPrefix: 'fix-coil' }
            );
            addedSurgical++;
          }
        }
        if (iss.id.startsWith('cable-unwired-')) {
          const cblId = iss.id.slice('cable-unwired-'.length);
          const cbl = (next.cables || []).find((c) => c.id === cblId);
          if (cbl) {
            autoWireCableToPanel(next, cbl, { idPrefix: 'fix-cbl' });
            addedSurgical++;
          }
        }
      }

      if (addedSurgical > 0) {
        actionsTaken.push(`Melengkapi ${addedSurgical} koneksi perangkat / kabel lapangan`);
      }
    }
  }

  // 10. Crowded Terminals (> 2 wires per terminal)
  if (
    !targetIssueId
      ? initialSim.issues.some((i) => i.id.startsWith('terminal-crowding-'))
      : targetIssueId.startsWith('terminal-crowding-')
  ) {
    let targetKey: { entityId: string; terminalId: string } | undefined;
    if (targetIssueId && targetIssueId.startsWith('terminal-crowding-')) {
      const iss = initialSim.issues.find((i) => i.id === targetIssueId);
      if (iss?.componentId) {
        const prefix = `terminal-crowding-${iss.componentId}-`;
        if (targetIssueId.startsWith(prefix)) {
          targetKey = {
            entityId: iss.componentId,
            terminalId: targetIssueId.slice(prefix.length),
          };
        }
      }
    }
    const fixedPorts = fixCrowdedTerminals(next, targetKey);
    if (fixedPorts > 0) {
      actionsTaken.push(`Memecah ${fixedPorts} terminal padat via busbar distribusi (maks 2 kabel/port)`);
    }
  }

  // 11. Boundary Overflows & Enclosure Sizing
  const hasOverflowIssue =
    initialSim.issues.some((i) => i.id.startsWith('boundary-overflow-')) ||
    checkPanelBoundaryOverflows(next).length > 0;
  if (
    hasOverflowIssue &&
    (!targetIssueId || targetIssueId.startsWith('boundary-overflow-') || targetIssueId.startsWith('missing-busbar-'))
  ) {
    next = resolveAllOverlaps(next);
    alignFieldCablesToTargets(next);

    if (checkPanelBoundaryOverflows(next).length > 0) {
      const opt = findOptimalPanelDimensions(next, { preferVertical: true });
      if (opt.best) {
        const preservedCables = next.cables ? [...next.cables] : [];
        const preservedWires = [...next.wires];
        next = opt.best.project;
        next.cables = preservedCables;
        next.wires = preservedWires;
        alignFieldCablesToTargets(next);
        next = resolveAllOverlaps(next);
        actionsTaken.push(
          `Menyesuaikan ukuran enclosure menjadi ${opt.best.metrics.widthMm}×${opt.best.metrics.heightMm}mm agar semua komponen muat rapi`
        );
      }
    } else if (
      !targetIssueId ||
      targetIssueId.startsWith('boundary-overflow-')
    ) {
      actionsTaken.push('Merapikan posisi komponen/busbar/ducting agar berada di dalam batas panel');
    }
  } else {
    next = resolveAllOverlaps(next);
  }

  const afterSim = solvePanelSimulation(next);
  const fixedCount = Math.max(0, initialSim.issues.length - afterSim.issues.length);

  const summary =
    actionsTaken.length > 0
      ? `Auto-Fix selesai: ${actionsTaken.join('; ')}.`
      : 'Tidak ada masalah yang perlu diperbaiki otomatis.';

  return {
    project: next,
    fixedCount: Math.max(fixedCount, actionsTaken.length),
    remainingIssues: afterSim.issues.length,
    actionsTaken,
    summary,
  };
}
