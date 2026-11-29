import {
  clampDuctToBounds,
  ENCLOSURE_PAD_PX,
  findOptimalNewBusbarPlacement,
  getActivePanelBounds,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  PANEL_PX_PER_MM,
  resolveAllOverlaps,
} from './antiOverlap.ts';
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
  WireType,
} from '../types/panel.ts';

export interface EnclosureSizeOption {
  id: 'vertical-std' | 'compact-12' | 'standard-16' | 'industrial-18' | 'wide-24';
  label: string;
  dimensionsMm: string;
  widthMm: number;
  heightMm: number;
  modulesPerRail: number;
  recommendedRails: number;
  description: string;
}

export const ENCLOSURE_SIZES: EnclosureSizeOption[] = [
  {
    id: 'vertical-std',
    label: 'Vertical Standard',
    dimensionsMm: '300 × 400 mm',
    widthMm: 300,
    heightMm: 400,
    modulesPerRail: 8,
    recommendedRails: 2,
    description: 'Default 30×40cm vertical enclosure (left busbar & duct, 8 mod/rail)',
  },
  {
    id: 'compact-12',
    label: 'Compact Box',
    dimensionsMm: '480 × 360 mm',
    widthMm: 480,
    heightMm: 360,
    modulesPerRail: 12,
    recommendedRails: 2,
    description: 'Residential or compact sub-panel (12 mod/rail)',
  },
  {
    id: 'standard-16',
    label: 'Standard Control',
    dimensionsMm: '560 × 400 mm',
    widthMm: 560,
    heightMm: 400,
    modulesPerRail: 16,
    recommendedRails: 2,
    description: 'Automation & distribution enclosure (16 mod/rail)',
  },
  {
    id: 'industrial-18',
    label: 'Industrial Panel',
    dimensionsMm: '620 × 540 mm',
    widthMm: 620,
    heightMm: 540,
    modulesPerRail: 18,
    recommendedRails: 3,
    description: 'Multi-rail PLC & switchgear board (18 mod/rail)',
  },
  {
    id: 'wide-24',
    label: 'Wide Cabinet',
    dimensionsMm: '800 × 560 mm',
    widthMm: 800,
    heightMm: 560,
    modulesPerRail: 24,
    recommendedRails: 3,
    description: 'Large factory automation cabinet (24 mod/rail)',
  },
];

export interface WizardItemSelection {
  catalogId: string;
  qty: number;
}

export interface WizardConfig {
  projectName: string;
  enclosureId: EnclosureSizeOption['id'];
  panelWidthMm?: number;
  panelHeightMm?: number;
  modulesPerRail: number;
  railCount: number;
  phases: 1 | 3;
  grounding: 'TN-C-S' | 'TN-S' | 'TT';
  maxPowerKw: number;
  autoDucting: boolean;
  autoWiring: boolean;
  items: WizardItemSelection[];
}

const MOD_WIDTH = 52;
const RAIL_LEFT_X = 120;
const RAIL_START_Y = 132;
const RAIL_STEP_Y = 240;

export function getWizardEnclosureMm(config: Pick<WizardConfig, 'enclosureId' | 'panelWidthMm' | 'panelHeightMm'>): {
  widthMm: number;
  heightMm: number;
} {
  const preset = ENCLOSURE_SIZES.find((e) => e.id === config.enclosureId) || ENCLOSURE_SIZES[0];
  const widthMm = Math.max(
    MIN_PANEL_WIDTH_MM,
    Math.min(MAX_PANEL_WIDTH_MM, Math.round(config.panelWidthMm || preset.widthMm))
  );
  const heightMm = Math.max(
    MIN_PANEL_HEIGHT_MM,
    Math.min(MAX_PANEL_HEIGHT_MM, Math.round(config.panelHeightMm || preset.heightMm))
  );
  return { widthMm, heightMm };
}

export function computeWizardLimits(widthMm: number, heightMm: number): {
  maxModulesPerRail: number;
  maxRails: number;
} {
  const widthPx = widthMm * PANEL_PX_PER_MM;
  const heightPx = heightMm * PANEL_PX_PER_MM;
  const boundsRight = widthPx - ENCLOSURE_PAD_PX;
  const boundsBottom = heightPx - ENCLOSURE_PAD_PX;
  // Reserve left vertical busbar column (x=20..48) + vertical 3.5cm riser (x=54..96) -> rail starts at 120px
  const rightReserve = widthMm >= 520 ? 64 : 22;
  const usableRailWidthPx = Math.max(MOD_WIDTH * 4, boundsRight - rightReserve - RAIL_LEFT_X);
  const maxModulesPerRail = Math.max(4, Math.floor(usableRailWidthPx / MOD_WIDTH));
  // Each rail uses 152px height around rail center (rail.y + 82 <= boundsBottom)
  const usableBottomForRailCenter = boundsBottom - 90;
  const maxRails = Math.max(
    1,
    Math.min(6, Math.floor((usableBottomForRailCenter - RAIL_START_Y) / RAIL_STEP_Y) + 1)
  );
  return { maxModulesPerRail, maxRails };
}

function getCategoryOrder(item: CatalogItem): number {
  if (item.type === 'ISOLATOR' || item.type === 'ATS' || item.type === 'CHANGEOVER') return 0;
  if (item.type === 'RCD' || item.type === 'RCBO' || item.type === 'VOLTAGE_RELAY' || item.type === 'SPD') return 1;
  if (item.type === 'METER' || item.type === 'MULTIFUNCTION_RELAY') return 2;
  if (item.type === 'MCB' || item.type === 'AFDD' || item.type === 'FUSE') return 3;
  if (item.type === 'CONTACTOR' || item.type === 'CONTACTOR_SWITCH' || item.type === 'INDICATOR') return 4;
  if (item.type === 'DC_PSU' || item.type === 'LED_PSU' || item.type === 'CROSS_MODULE') return 5;
  if (item.type === 'ESTOP_STATION') return 6;
  if (item.type === 'PLC_CPU' || item.type === 'PLC_IO') return 7;
  if (item.type === 'MODBUS_GATEWAY' || item.type === 'ETH_SWITCH') return 8;
  return 9;
}

function isAutomationTier(item: CatalogItem): boolean {
  return getCategoryOrder(item) >= 7;
}

function buildAutoDucts(rails: DinRail[], widthMm: number, heightMm: number): CableDuct[] {
  const sheetWidth = widthMm * PANEL_PX_PER_MM;
  const sheetHeight = heightMm * PANEL_PX_PER_MM;
  const rightMarginX = sheetWidth - ENCLOSURE_PAD_PX - 6;
  // Reserve far-left column (x=18..48) for vertical busbars, then vertical 3.5cm duct at x=54
  const leftDuctX = 54;
  const hLen = Math.max(200, rightMarginX - leftDuctX);
  const topY = ENCLOSURE_PAD_PX + 6;
  const lastRailY = rails[rails.length - 1]?.y ?? RAIL_START_Y;
  const maxBotY = sheetHeight - ENCLOSURE_PAD_PX - 48;
  const botDuctY = Math.min(maxBotY, lastRailY + 100);
  const canFitBottomDuct = botDuctY >= lastRailY + 84;
  const vEndY = Math.max(topY + 160, Math.min(sheetHeight - ENCLOSURE_PAD_PX - 6, canFitBottomDuct ? botDuctY + 42 : lastRailY + 80));
  const vLen = vEndY - topY;
  const rightX = rightMarginX - 42;

  const ducts: CableDuct[] = [
    {
      id: 'duct-wiz-left',
      label: 'Left Riser',
      orientation: 'vertical',
      x: leftDuctX,
      y: topY,
      lengthPx: vLen,
      widthMm: 35,
    },
  ];

  for (let i = 0; i < rails.length - 1; i++) {
    const gapMid = Math.round((rails[i].y + rails[i + 1].y) / 2 - 21);
    ducts.push({
      id: `duct-wiz-mid-${i + 1}`,
      label: `Inter-Rail ${i + 1}`,
      orientation: 'horizontal',
      x: leftDuctX,
      y: gapMid,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  if (canFitBottomDuct) {
    ducts.push({
      id: 'duct-wiz-bot',
      label: 'Bottom Trunking',
      orientation: 'horizontal',
      x: leftDuctX,
      y: botDuctY,
      lengthPx: hLen,
      widthMm: 35,
    });
  }

  if (widthMm >= 520) {
    ducts.push({
      id: 'duct-wiz-right',
      label: 'Right Riser',
      orientation: 'vertical',
      x: rightX,
      y: topY,
      lengthPx: vLen,
      widthMm: 35,
    });
  }

  return ducts;
}

export interface WizardGenerationReport {
  project: PanelProject;
  overflowedItemsCount: number;
  widthMm: number;
  heightMm: number;
  maxFittingModulesPerRail: number;
  maxFittingRails: number;
  requiredWidthMm: number;
  requiredHeightMm: number;
}

export function generateWizardWithReport(
  config: WizardConfig,
  catalog: CatalogItem[]
): WizardGenerationReport {
  const { widthMm, heightMm } = getWizardEnclosureMm(config);
  const limits = computeWizardLimits(widthMm, heightMm);
  const modulesPerRail = Math.max(4, Math.min(limits.maxModulesPerRail, config.modulesPerRail));
  const boundedRailsCount = Math.max(1, Math.min(limits.maxRails, config.railCount));

  // Expand requested quantities into flat ordered catalog items
  const expanded: CatalogItem[] = [];
  for (const sel of config.items) {
    if (sel.qty <= 0) continue;
    const cat = catalog.find((c) => c.id === sel.catalogId);
    if (!cat || cat.type === 'WIRING_DUCT') continue;
    for (let i = 0; i < sel.qty; i++) {
      expanded.push(cat);
    }
  }

  expanded.sort((a, b) => getCategoryOrder(a) - getCategoryOrder(b));

  // Pre-calculate automation modules to decide if we can cleanly start PLC/Automation on a dedicated lower rail
  const powerMods = expanded
    .filter((i) => !isAutomationTier(i))
    .reduce((acc, i) => acc + i.defaultModules, 0);
  const autoMods = expanded
    .filter((i) => isAutomationTier(i))
    .reduce((acc, i) => acc + i.defaultModules, 0);

  const powerRailsNeeded = Math.max(1, Math.ceil(powerMods / modulesPerRail));
  const autoRailsNeeded = autoMods > 0 ? Math.ceil(autoMods / modulesPerRail) : 0;
  const separateAutoRail =
    powerMods > 0 && autoMods > 0 && powerRailsNeeded + autoRailsNeeded <= boundedRailsCount;

  // Create DIN rails strictly bounded within enclosure height
  const rails: DinRail[] = [];
  const ensureRail = (idx: number): boolean => {
    if (idx >= boundedRailsCount) return false;
    while (rails.length <= idx) {
      const n = rails.length + 1;
      const roleLabel =
        n === 1
          ? 'Main Distribution & Protection'
          : separateAutoRail && n > powerRailsNeeded
          ? 'PLC, Network & Automation I/O'
          : 'Sub-circuits & Control';
      rails.push({
        id: `rail-${n}`,
        name: `Rail ${n} — ${roleLabel}`,
        modulesCapacity: modulesPerRail,
        x: RAIL_LEFT_X,
        y: RAIL_START_Y + (n - 1) * RAIL_STEP_Y,
      });
    }
    return true;
  };

  for (let i = 0; i < boundedRailsCount; i++) {
    ensureRail(i);
  }

  // Auto-place components across DIN rails strictly inside active panel area (no overflow)
  const components: PanelComponent[] = [];
  const typeCounters: Record<string, number> = {};
  let currentRailIdx = 0;
  let cursorMod = 0;
  let movedToAutoRail = false;
  let overflowedItemsCount = 0;

  for (const item of expanded) {
    if (separateAutoRail && !movedToAutoRail && isAutomationTier(item)) {
      if (cursorMod > 0 && currentRailIdx + 1 < boundedRailsCount) {
        currentRailIdx = Math.max(currentRailIdx + 1, powerRailsNeeded);
        cursorMod = 0;
      }
      movedToAutoRail = true;
    }

    while (
      currentRailIdx < rails.length &&
      cursorMod + item.defaultModules > rails[currentRailIdx].modulesCapacity + 0.01
    ) {
      currentRailIdx += 1;
      cursorMod = 0;
    }

    if (currentRailIdx >= rails.length) {
      overflowedItemsCount += 1;
      continue;
    }

    typeCounters[item.type] = (typeCounters[item.type] || 0) + 1;
    const countNum = typeCounters[item.type];
    const totalSame = expanded.filter((e) => e.id === item.id).length;
    const compName = totalSame > 1 ? `${item.name} #${countNum}` : item.name;

    const isAuto = item.category === 'AUTOMATION';
    const zone =
      item.type === 'PLC_CPU' || item.type === 'PLC_IO' || item.type === 'MODBUS_GATEWAY' || item.type === 'ETH_SWITCH'
        ? 'PLC Control'
        : item.type === 'PROXIMITY_SENSOR'
        ? 'Sensors'
        : item.type === 'SOLENOID_VALVE' || item.type === 'VACUUM_GRIPPER'
        ? 'Pneumatics'
        : item.type === 'ESTOP_STATION'
        ? 'Safety'
        : item.type === 'DC_PSU' || item.type === 'LED_PSU'
        ? 'PLC Control'
        : 'Input';

    const comp: PanelComponent = {
      id: `wiz-cmp-${components.length + 1}`,
      catalogId: item.id,
      type: item.type,
      brand: item.brand,
      series: item.series,
      sku: item.sku,
      railId: rails[currentRailIdx].id,
      positionMod: Number(cursorMod.toFixed(2)),
      modules: item.defaultModules,
      poles: item.defaultPoles,
      name: compName,
      ratingA: item.defaultRatingA,
      curve: item.defaultCurve,
      breakingCapacityKa: item.defaultBreakingKa,
      rcdSensitivityMa: item.defaultRcdMa,
      rcdType: item.defaultRcdMa ? 'A' : undefined,
      zone,
      supplyDirection: item.type === 'DC_PSU' ? 'bottom' : 'top',
      sourceId: null,
      sourceRole: isAuto || item.type === 'DC_PSU' ? '24V_PSU' : 'Grid',
      loadKw: item.defaultLoadKw,
      cableCrossSectionMm2: item.defaultCableMm2,
      cableConductors: item.defaultCableConductors,
      cableLengthM: item.type === 'MCB' ? 10 : 1.5,
      cableInstallMethod: item.type === 'MCB' ? 'tray' : 'free_air',
      criticalCircuit: item.type === 'PLC_CPU' || item.type === 'DC_PSU' || item.type === 'ESTOP_STATION',
      isOn: true,
      tripped: false,
      plcAddress:
        item.type === 'PLC_CPU'
          ? 'CPU'
          : item.type === 'DC_PSU'
          ? '24VDC'
          : item.type === 'MODBUS_GATEWAY'
          ? 'RS485'
          : item.type === 'ETH_SWITCH'
          ? 'ETH'
          : item.type === 'SOLENOID_VALVE'
          ? 'Y0/Y1'
          : item.type === 'VACUUM_GRIPPER'
          ? 'Y2'
          : item.type === 'PROXIMITY_SENSOR'
          ? `X${countNum - 1}`
          : undefined,
      indicatorColor: item.type === 'INDICATOR' ? 'green' : undefined,
    };

    components.push(comp);
    cursorMod += item.defaultModules;
  }

  const activeBounds = getActivePanelBounds({
    settings: { panelWidthMm: widthMm, panelHeightMm: heightMm },
    rails,
    components,
    ducts: [],
    busbars: [],
  });

  // Build 3.5cm Auto Ducting strictly inside active panel area
  const rawDucts = config.autoDucting ? buildAutoDucts(rails, widthMm, heightMm) : [];
  const ducts = rawDucts.map((d) => clampDuctToBounds(d, activeBounds));

  // Place Busbars vertically along left column (far left -> duct -> DIN rails)
  const busbars: BusbarBlock[] = [];
  const placeWizBusbar = (
    id: string,
    kind: BusbarBlock['kind'],
    label: string,
    color: BusbarBlock['color'],
    requestedTerms: number
  ): BusbarBlock => {
    const partial = {
      settings: { panelWidthMm: widthMm, panelHeightMm: heightMm },
      rails,
      components,
      ducts,
      busbars,
    };
    const best = findOptimalNewBusbarPlacement(partial, kind, requestedTerms);
    const blk: BusbarBlock = best
      ? {
          id,
          kind,
          label,
          orientation: best.orientation,
          x: best.x,
          y: best.y,
          terminalsCount: best.terminalsCount,
          color,
        }
      : {
          id,
          kind,
          label,
          orientation: 'vertical',
          x: 22,
          y: 42 + busbars.length * 140,
          terminalsCount: Math.min(6, requestedTerms),
          color,
        };
    busbars.push(blk);
    return blk;
  };

  const needsDcBus = components.some(
    (c) =>
      c.type === 'DC_PSU' ||
      c.type === 'LED_PSU' ||
      c.type === 'PLC_CPU' ||
      c.type === 'PLC_IO' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'SOLENOID_VALVE' ||
      c.type === 'VACUUM_GRIPPER' ||
      c.type === 'PROXIMITY_SENSOR' ||
      c.type === 'ESTOP_STATION'
  );

  const nTerms = Math.max(5, Math.min(10, components.length + 3));
  const peTerms = Math.max(5, Math.min(10, components.length + 2));
  const dcTerms = Math.max(4, Math.min(8, components.length + 2));

  const peBus = placeWizBusbar('bus-pe-wiz', 'PE', 'PE', 'green', peTerms);
  const nBus = placeWizBusbar('bus-n-wiz', 'N', 'N', 'blue', nTerms);

  let dcPlusBus: BusbarBlock | null = null;
  let dcMinusBus: BusbarBlock | null = null;
  if (needsDcBus) {
    dcPlusBus = placeWizBusbar('bus-24p-wiz', 'DC24_PLUS', '+24V', 'red', dcTerms);
    dcMinusBus = placeWizBusbar('bus-24m-wiz', 'DC24_MINUS', '0V', 'slate', dcTerms);
  }

  // Auto Wiring & Comb Busbars
  const combBusbars: CombBusbar[] = [];
  const draftProject: PanelProject = {
    id: `wiz-proj-${Date.now()}`,
    name: config.projectName.trim() || 'Custom Control Panel',
    description: `${widthMm}×${heightMm}mm · ${rails.length}-rail (${modulesPerRail} mod/rail) panel with ${components.length} components${config.autoDucting ? ' & 3.5cm ducting' : ''}.`,
    settings: {
      preset: `${config.phases}ph ${config.phases === 3 ? 400 : 230}V · ${config.grounding}`,
      panelWidthMm: widthMm,
      panelHeightMm: heightMm,
      phases: config.phases,
      voltageV: config.phases === 3 ? 400 : 230,
      grounding: config.grounding,
      penSection: 'Input',
      frequencyHz: 50,
      regime: 'IEC',
      regimeConfirmed: true,
      maxPowerKw: config.maxPowerKw,
      ambientTempC: 30,
      groupingFactor: 1.0,
      faultMode: 'PSCC at origin',
      ikOriginKa: 6,
      zeOhm: 0.35,
    },
    rails,
    ducts,
    components,
    busbars,
    combBusbars,
    wires: [],
    plcProgram: [],
  };

  if (config.autoWiring && components.length > 0) {
    const addWire = (
      fromId: string,
      fromTerminal: string,
      toId: string,
      toTerminal: string,
      wireType: WireType,
      crossSectionMm2 = 2.5
    ) => {
      connectWireRespectingBranchLimit(
        draftProject,
        { fromId, fromTerminal, toId, toTerminal, wireType, crossSectionMm2 },
        { idPrefix: 'ww' }
      );
    };

    // Identify main incomer & upstream distribution spine
    const incomerCandidates = components.filter(
      (c) => c.type === 'ISOLATOR' || c.type === 'RCD' || c.type === 'MCB' || c.type === 'ATS'
    );
    const mainIncomer = incomerCandidates[0] || components[0];
    mainIncomer.sourceId = null;
    mainIncomer.sourceRole = 'Grid';

    const vr = components.find((c) => c.type === 'VOLTAGE_RELAY' && c.id !== mainIncomer.id);
    const spd = components.find((c) => c.type === 'SPD');
    const mainMeter = components.find((c) => c.type === 'METER');
    const rcds = components.filter((c) => c.type === 'RCD' && c.id !== mainIncomer.id);

    let activeFeeder: PanelComponent = mainIncomer;

    const getPowerOutputTerminal = (comp: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
      const terms = getTerminalsForComponent(comp);
      const outSide = comp.supplyDirection === 'bottom' ? 'top' : 'bottom';
      return terms.find((t) => t.side === outSide && t.role === role) || terms.find((t) => t.role === role);
    };

    const getPowerInputTerminal = (comp: PanelComponent, role: 'L1' | 'L2' | 'L3' | 'N') => {
      const terms = getTerminalsForComponent(comp);
      const inSide = comp.supplyDirection === 'bottom' ? 'bottom' : 'top';
      return terms.find((t) => t.side === inSide && t.role === role) || terms.find((t) => t.role === role);
    };

    const connectAcPair = (fromComp: PanelComponent, toComp: PanelComponent, mm2 = 6) => {
      toComp.sourceId = fromComp.id;
      toComp.sourceRole = 'Grid';

      const fromL1 = getPowerOutputTerminal(fromComp, 'L1');
      const toL1 = getPowerInputTerminal(toComp, 'L1');
      if (fromL1 && toL1) {
        addWire(fromComp.id, fromL1.id, toComp.id, toL1.id, 'L1', mm2);
      }

      if (config.phases === 3) {
        const fromL2 = getPowerOutputTerminal(fromComp, 'L2');
        const toL2 = getPowerInputTerminal(toComp, 'L2');
        if (fromL2 && toL2) addWire(fromComp.id, fromL2.id, toComp.id, toL2.id, 'L2', mm2);

        const fromL3 = getPowerOutputTerminal(fromComp, 'L3');
        const toL3 = getPowerInputTerminal(toComp, 'L3');
        if (fromL3 && toL3) addWire(fromComp.id, fromL3.id, toComp.id, toL3.id, 'L3', mm2);
      }

      const toN = getPowerInputTerminal(toComp, 'N');
      if (toN) {
        const fromN = getPowerOutputTerminal(fromComp, 'N');
        if (fromN) {
          addWire(fromComp.id, fromN.id, toComp.id, toN.id, 'N', mm2);
        } else {
          addWire(nBus.id, 'pin-0', toComp.id, toN.id, 'N', mm2);
        }
      }
    };

    if (vr) {
      connectAcPair(activeFeeder, vr, 6);
      activeFeeder = vr;
    }

    if (spd) {
      spd.sourceId = activeFeeder.id;
      const fL1 = getPowerOutputTerminal(activeFeeder, 'L1');
      const sL1 = getPowerInputTerminal(spd, 'L1');
      if (fL1 && sL1) addWire(activeFeeder.id, fL1.id, spd.id, sL1.id, 'L1', 6);
      const fN = getPowerOutputTerminal(activeFeeder, 'N');
      const sN = getPowerInputTerminal(spd, 'N');
      if (sN) {
        if (fN) addWire(activeFeeder.id, fN.id, spd.id, sN.id, 'N', 6);
        else addWire(nBus.id, 'pin-0', spd.id, sN.id, 'N', 6);
      }
      const sPe = getTerminalsForComponent(spd).find((t) => t.role === 'PE');
      if (sPe) addWire(spd.id, sPe.id, peBus.id, 'pin-0', 'PE', 6);
    }

    if (rcds.length > 0) {
      connectAcPair(activeFeeder, rcds[0], 6);
      activeFeeder = rcds[0];
    }

    if (mainMeter && mainMeter.id !== activeFeeder.id) {
      connectAcPair(activeFeeder, mainMeter, 6);
      activeFeeder = mainMeter;
    }

    // Reserve main bus feeder N connection from activeFeeder N output
    const feederN = getPowerOutputTerminal(activeFeeder, 'N');
    if (feederN) {
      addWire(activeFeeder.id, feederN.id, nBus.id, 'pin-0', 'N', 6);
    }

    // Connect branch MCB / RCBO / AFDD / FUSE per rail, grouping contiguous 1P MCBs under 63A comb busbars
    const branchBreakers = components.filter(
      (c) =>
        c.id !== mainIncomer.id &&
        (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
    );

    const railBranchGroups = new Map<string, PanelComponent[]>();
    for (const br of branchBreakers) {
      const arr = railBranchGroups.get(br.railId) || [];
      arr.push(br);
      railBranchGroups.set(br.railId, arr);
    }

    for (const [railId, group] of railBranchGroups.entries()) {
      group.sort((a, b) => a.positionMod - b.positionMod);

      // Build comb-busbar runs of contiguous 1P MCBs where sum(ratingA) <= 63A
      let run: PanelComponent[] = [];
      let runSumA = 0;

      const flushRun = () => {
        if (run.length === 0) return;
        const first = run[0];
        if (run.length >= 2) {
          const last = run[run.length - 1];
          combBusbars.push({
            id: `comb-wiz-${combBusbars.length + 1}`,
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
          // Feed the first MCB in the comb from activeFeeder
          const fL1 = getPowerOutputTerminal(activeFeeder, 'L1');
          const bL1 = getPowerInputTerminal(first, 'L1');
          if (fL1 && bL1) addWire(activeFeeder.id, fL1.id, first.id, bL1.id, 'L1', 6);
          for (const item of run) {
            item.sourceId = activeFeeder.id;
            item.sourceRole = 'Grid';
          }
        } else {
          connectAcPair(activeFeeder, first, 2.5);
        }
        run = [];
        runSumA = 0;
      };

      for (const br of group) {
        const canComb = br.type === 'MCB' && br.poles === '1P' && br.modules === 1;
        const prev = run[run.length - 1];
        const contiguous = prev ? Math.abs(prev.positionMod + prev.modules - br.positionMod) < 0.05 : true;
        if (canComb && contiguous && runSumA + br.ratingA <= 63) {
          run.push(br);
          runSumA += br.ratingA;
        } else {
          flushRun();
          if (canComb) {
            run.push(br);
            runSumA = br.ratingA;
          } else {
            connectAcPair(activeFeeder, br, 2.5);
          }
        }
      }
      flushRun();
    }

    // Choose a dedicated AC branch breaker if available, otherwise activeFeeder
    const acBranchSupply = branchBreakers[0] || activeFeeder;
    const secondaryAcSupply = branchBreakers[1] || acBranchSupply;

    // Wire PSUs (MEAN WELL / Schneider / Omron)
    const psus = components.filter((c) => c.type === 'DC_PSU' || c.type === 'LED_PSU');
    for (const psu of psus) {
      psu.sourceId = acBranchSupply.id;
      psu.sourceRole = 'Grid';
      const terms = getTerminalsForComponent(psu);
      const lIn = terms.find((t) => t.role === 'L1');
      const nIn = terms.find((t) => t.role === 'N');
      const peIn = terms.find((t) => t.role === 'PE');
      const supL1 = getPowerOutputTerminal(acBranchSupply, 'L1');
      if (supL1 && lIn) addWire(acBranchSupply.id, supL1.id, psu.id, lIn.id, 'L1', 2.5);
      if (nIn) addWire(nBus.id, 'pin-0', psu.id, nIn.id, 'N', 2.5);
      if (peIn) addWire(psu.id, peIn.id, peBus.id, 'pin-0', 'PE', 2.5);

      if (dcPlusBus && dcMinusBus) {
        const dcP = terms.find((t) => t.role === 'DC_PLUS');
        const dcM = terms.find((t) => t.role === 'DC_MINUS');
        if (dcP) addWire(psu.id, dcP.id, dcPlusBus.id, 'pin-0', 'DC24', 2.5);
        if (dcM) addWire(psu.id, dcM.id, dcMinusBus.id, 'pin-0', 'DC0', 2.5);
      }
    }

    // Wire E-Stop Safety Relay
    const estops = components.filter((c) => c.type === 'ESTOP_STATION');
    if (dcPlusBus && dcMinusBus) {
      for (const es of estops) {
        es.sourceId = psus[0]?.id || null;
        es.sourceRole = '24V_PSU';
        addWire(dcPlusBus.id, 'pin-0', es.id, 'top-0', 'DC24', 1.5);
        addWire(es.id, 'bot-0', dcMinusBus.id, 'pin-0', 'DC0', 1.5);
      }
    }

    // Wire PLC CPUs
    const plcs = components.filter((c) => c.type === 'PLC_CPU');
    const primaryPlc = plcs[0];
    for (const plc of plcs) {
      const terms = getTerminalsForComponent(plc);
      const lTerm = terms.find((t) => t.role === 'L1');
      const nTerm = terms.find((t) => t.role === 'N');
      const peTerm = terms.find((t) => t.role === 'PE');
      const dcP = terms.find((t) => t.role === 'DC_PLUS');
      const dcM = terms.find((t) => t.role === 'DC_MINUS');
      const comTerm = terms.find((t) => t.role === 'COM');

      if (lTerm && nTerm) {
        plc.sourceId = secondaryAcSupply.id;
        plc.sourceRole = 'Grid';
        const supL1 = getPowerOutputTerminal(secondaryAcSupply, 'L1');
        if (supL1) addWire(secondaryAcSupply.id, supL1.id, plc.id, lTerm.id, 'L1', 1.5);
        addWire(nBus.id, 'pin-0', plc.id, nTerm.id, 'N', 1.5);
        if (peTerm) addWire(plc.id, peTerm.id, peBus.id, 'pin-0', 'PE', 1.5);
      } else if (dcP && dcM && dcPlusBus && dcMinusBus) {
        plc.sourceId = psus[0]?.id || null;
        plc.sourceRole = '24V_PSU';
        addWire(dcPlusBus.id, 'pin-0', plc.id, dcP.id, 'DC24', 1.5);
        addWire(plc.id, dcM.id, dcMinusBus.id, 'pin-0', 'DC0', 1.5);
      }

      if (comTerm) {
        if (estops[0]) {
          addWire(estops[0].id, 'bot-1', plc.id, comTerm.id, 'DC24', 1.5);
        } else if (dcPlusBus) {
          addWire(dcPlusBus.id, 'pin-0', plc.id, comTerm.id, 'DC24', 1.5);
        } else {
          const supL1 = getPowerOutputTerminal(secondaryAcSupply, 'L1');
          if (supL1) addWire(secondaryAcSupply.id, supL1.id, plc.id, comTerm.id, 'L1', 1.5);
        }
      }
    }

    // Wire MOXA Gateways & Ethernet Switches
    const gateways = components.filter((c) => c.type === 'MODBUS_GATEWAY' || c.type === 'ETH_SWITCH');
    for (const gw of gateways) {
      gw.sourceId = psus[0]?.id || null;
      gw.sourceRole = '24V_PSU';
      const terms = getTerminalsForComponent(gw);
      const vPlus = terms.find((t) => t.role === 'DC_PLUS');
      const vMinus = terms.find((t) => t.role === 'DC_MINUS');
      const fg = terms.find((t) => t.role === 'PE');
      if (vPlus && dcPlusBus) addWire(dcPlusBus.id, 'pin-0', gw.id, vPlus.id, 'DC24', 0.75);
      if (vMinus && dcMinusBus) addWire(gw.id, vMinus.id, dcMinusBus.id, 'pin-0', 'DC0', 0.75);
      if (fg) addWire(gw.id, fg.id, peBus.id, 'pin-0', 'PE', 1.5);

      if (gw.type === 'MODBUS_GATEWAY' && mainMeter) {
        const meterRs485 = getTerminalsForComponent(mainMeter).find((t) => t.role === 'SIGNAL');
        const gwRs485 = terms.find((t) => t.role === 'SIGNAL');
        if (meterRs485 && gwRs485) {
          addWire(mainMeter.id, meterRs485.id, gw.id, gwRs485.id, 'SIGNAL', 0.75);
        }
      }
    }

    // Wire Sensors -> PLC DI & Actuators/Contactors <- PLC DO
    const plcDiTerms = primaryPlc
      ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DI')
      : [];
    const plcDoTerms = primaryPlc
      ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DO')
      : [];
    let diIdx = 0;
    let doIdx = 0;

    for (const sens of components.filter((c) => c.type === 'PROXIMITY_SENSOR')) {
      sens.sourceId = psus[0]?.id || null;
      sens.sourceRole = '24V_PSU';
      if (dcPlusBus) addWire(dcPlusBus.id, 'pin-0', sens.id, 'top-0', 'DC24', 0.75);
      if (primaryPlc && plcDiTerms[diIdx]) {
        addWire(sens.id, 'bot-0', primaryPlc.id, plcDiTerms[diIdx].id, 'SIGNAL', 0.75);
        diIdx++;
      }
    }

    const actuators = components.filter(
      (c) =>
        c.type === 'SOLENOID_VALVE' ||
        c.type === 'VACUUM_GRIPPER' ||
        c.type === 'RELAY_INTERFACE' ||
        c.type === 'CONTACTOR'
    );
    for (const act of actuators) {
      const terms = getTerminalsForComponent(act);
      const a1 = terms.find((t) => t.role === 'COIL_A1');
      const a2 = terms.find((t) => t.role === 'COIL_A2');

      if (act.type === 'CONTACTOR') {
        act.sourceId = secondaryAcSupply.id;
        act.sourceRole = 'Grid';
        const l1In = terms.find((t) => t.side === 'top' && t.role === 'L1');
        const supL1 = getPowerOutputTerminal(secondaryAcSupply, 'L1');
        if (supL1 && l1In) addWire(secondaryAcSupply.id, supL1.id, act.id, l1In.id, 'L1', 1.5);
        if (a1 && primaryPlc && plcDoTerms.length > 0) {
          const doTerm =
            plcDoTerms.find(
              (t) => getTerminalWireCount(draftProject.wires, primaryPlc.id, t.id) < MAX_WIRES_PER_PORT
            ) || plcDoTerms[doIdx % plcDoTerms.length];
          addWire(primaryPlc.id, doTerm.id, act.id, a1.id, 'SIGNAL', 0.75);
          doIdx++;
        }
        if (a2) addWire(act.id, a2.id, nBus.id, 'pin-0', 'N', 1.5);
      } else {
        act.sourceId = primaryPlc?.id || psus[0]?.id || null;
        act.sourceRole = '24V_PSU';
        if (a1 && primaryPlc && plcDoTerms.length > 0) {
          const doTerm =
            plcDoTerms.find(
              (t) => getTerminalWireCount(draftProject.wires, primaryPlc.id, t.id) < MAX_WIRES_PER_PORT
            ) || plcDoTerms[doIdx % plcDoTerms.length];
          addWire(primaryPlc.id, doTerm.id, act.id, a1.id, 'SIGNAL', 0.75);
          doIdx++;
        }
        if (a2 && dcMinusBus) {
          addWire(act.id, a2.id, dcMinusBus.id, 'pin-0', 'DC0', 0.75);
        }
      }
    }

    // Wire Indicators & Service Sockets
    for (const ind of components.filter((c) => c.type === 'INDICATOR' || c.type === 'SERVICE_SOCKET')) {
      ind.sourceId = acBranchSupply.id;
      ind.sourceRole = 'Grid';
      const terms = getTerminalsForComponent(ind);
      const lIn = terms.find((t) => t.role === 'L1');
      const nIn = terms.find((t) => t.role === 'N');
      const supL1 = getPowerOutputTerminal(acBranchSupply, 'L1');
      if (supL1 && lIn) addWire(acBranchSupply.id, supL1.id, ind.id, lIn.id, 'L1', 1.5);
      if (nIn) addWire(ind.id, nIn.id, nBus.id, 'pin-0', 'N', 1.5);
    }
  }

  const project = resolveAllOverlaps(draftProject);

  const rightExtraPx = Math.max(config.modulesPerRail, modulesPerRail) <= 8 ? 36 : 78;
  const requiredWidthMm = Math.max(
    widthMm,
    Math.ceil((RAIL_LEFT_X + Math.max(config.modulesPerRail, modulesPerRail) * MOD_WIDTH + rightExtraPx) / PANEL_PX_PER_MM)
  );
  const totalReqMods = expanded.reduce((s, i) => s + i.defaultModules, 0);
  const neededRailsForItems = Math.max(
    config.railCount,
    Math.ceil(totalReqMods / Math.max(4, Math.min(limits.maxModulesPerRail, config.modulesPerRail)))
  );
  const requiredHeightMm = Math.max(
    heightMm,
    Math.ceil((RAIL_START_Y + (neededRailsForItems - 1) * RAIL_STEP_Y + 94 + ENCLOSURE_PAD_PX) / PANEL_PX_PER_MM)
  );

  return {
    project,
    overflowedItemsCount,
    widthMm,
    heightMm,
    maxFittingModulesPerRail: limits.maxModulesPerRail,
    maxFittingRails: limits.maxRails,
    requiredWidthMm: Math.min(MAX_PANEL_WIDTH_MM, requiredWidthMm),
    requiredHeightMm: Math.min(MAX_PANEL_HEIGHT_MM, requiredHeightMm),
  };
}

export function generateProjectFromWizard(
  config: WizardConfig,
  catalog: CatalogItem[]
): PanelProject {
  return generateWizardWithReport(config, catalog).project;
}
