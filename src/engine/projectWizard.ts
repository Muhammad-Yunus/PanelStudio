import {
  clampDuctToBounds,
  ENCLOSURE_PAD_PX,
  findOptimalNewBusbarPlacement,
  getActivePanelBounds,
  getCatalogItemHeightPx,
  getRailHeightForComponents,
  isPanelDoorMounted,
  LAYOUT_DEVICE_HEIGHT,
  LAYOUT_DUCT_WIDTH_PX,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  PANEL_PX_PER_MM,
  resolveAllOverlaps,
} from './antiOverlap.ts';
import {
  alignFieldCablesToTargets,
  isRegularDistributionTopology,
  normalizeRegularDistributionDirections,
  rerouteAllPanelWires,
} from './aiPanelActions.ts';
import { buildAutoDuctsForRails, computeVerticalRailPositions } from './autoRelayout.ts';
import { buildDefaultCable, findBestTargetForCable, getRecommendedFeederMm2 } from './cables.ts';
import { getTerminalsForComponent } from './electricalSolver.ts';
import { connectWireRespectingBranchLimit } from './smartWiring.ts';
import type {
  BusbarBlock,
  CatalogItem,
  DinRail,
  PanelCable,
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
const RAIL_LEFT_X_3PH = ENCLOSURE_PAD_PX + 136; // 150px leaves dual left busbar columns (PE/N + L1/L2/L3) + Left Riser duct
const RAIL_START_Y = 132;
const RAIL_STEP_Y = 240;

export function getWizardEnclosureMm(
  config: Pick<WizardConfig, 'enclosureId' | 'panelWidthMm' | 'panelHeightMm'>
): {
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

export function computeWizardLimits(
  widthMm: number,
  heightMm: number,
  phases: 1 | 3 = 1
): {
  maxModulesPerRail: number;
  maxRails: number;
} {
  const widthPx = widthMm * PANEL_PX_PER_MM;
  const heightPx = heightMm * PANEL_PX_PER_MM;
  const boundsRight = widthPx - ENCLOSURE_PAD_PX;
  const boundsBottom = heightPx - ENCLOSURE_PAD_PX;
  const railLeftX = phases === 3 ? RAIL_LEFT_X_3PH : RAIL_LEFT_X;
  const rightReserve = widthMm >= 520 ? 64 : 18;
  const usableRailWidthPx = Math.max(MOD_WIDTH * 4, boundsRight - rightReserve - railLeftX);
  const maxModulesPerRail = Math.max(4, Math.floor(usableRailWidthPx / MOD_WIDTH));
  const usableBottomForRailCenter = boundsBottom - 90;
  const maxRails = Math.max(
    1,
    Math.min(6, Math.floor((usableBottomForRailCenter - RAIL_START_Y) / RAIL_STEP_Y) + 1)
  );
  return { maxModulesPerRail, maxRails };
}

function getCategoryOrder(item: CatalogItem): number {
  if (item.type === 'ISOLATOR' || item.type === 'ATS' || item.type === 'CHANGEOVER') return 0;
  if (item.type === 'MCB' && (item.defaultPoles === '3P' || item.defaultPoles === '4P')) return 0;
  if (item.type === 'RCD' || item.type === 'RCBO' || item.type === 'VOLTAGE_RELAY' || item.type === 'SPD') return 1;
  if (item.type === 'METER' || item.type === 'MULTIFUNCTION_RELAY') return 2;
  if (item.type === 'MCB' || item.type === 'AFDD' || item.type === 'FUSE') return 3;
  if (item.type === 'CONTACTOR' || item.type === 'CONTACTOR_SWITCH') return 4;
  if (item.type === 'INDICATOR') return 4;
  if (item.type === 'DC_PSU' || item.type === 'CROSS_MODULE') return 5;
  if (item.type === 'ESTOP_STATION') return 6;
  if (item.type === 'PLC_CPU' || item.type === 'PLC_IO') return 7;
  if (item.type === 'MODBUS_GATEWAY' || item.type === 'ETH_SWITCH') return 8;
  return 9;
}

function isAutomationTier(item: CatalogItem): boolean {
  return getCategoryOrder(item) >= 7;
}

function computeExactRequiredHeightPx(
  railHeights: number[],
  options: { autoDucting: boolean; hasTopCables: boolean; hasBottomCables: boolean }
): number {
  if (railHeights.length === 0) return MIN_PANEL_HEIGHT_MM * PANEL_PX_PER_MM;
  const topReserve = options.autoDucting
    ? (options.hasTopCables ? 34 : 8) + LAYOUT_DUCT_WIDTH_PX + 8
    : options.hasTopCables
    ? 30
    : 12;
  const bottomReserve = options.autoDucting
    ? (options.hasBottomCables ? 38 : 6) + LAYOUT_DUCT_WIDTH_PX + 10
    : options.hasBottomCables
    ? 32
    : 12;
  const interClearance = options.autoDucting ? LAYOUT_DUCT_WIDTH_PX + 16 : 26;

  let totalH = topReserve + bottomReserve + ENCLOSURE_PAD_PX * 2;
  for (let i = 0; i < railHeights.length; i++) {
    totalH += railHeights[i];
    if (i < railHeights.length - 1) {
      totalH += interClearance;
    }
  }
  return totalH;
}

function simulateNeededRailHeights(
  dinItems: CatalogItem[],
  modulesPerRail: number,
  separateAutoRail: boolean
): number[] {
  if (dinItems.length === 0) return [LAYOUT_DEVICE_HEIGHT];
  const heights: number[] = [LAYOUT_DEVICE_HEIGHT];
  let rIdx = 0;
  let cursor = 0;
  let movedAuto = false;

  for (const item of dinItems) {
    if (separateAutoRail && !movedAuto && isAutomationTier(item)) {
      if (cursor > 0) {
        rIdx += 1;
        cursor = 0;
        heights[rIdx] = LAYOUT_DEVICE_HEIGHT;
      }
      movedAuto = true;
    }
    if (cursor + item.defaultModules > modulesPerRail + 0.01 && cursor > 0) {
      rIdx += 1;
      cursor = 0;
      heights[rIdx] = LAYOUT_DEVICE_HEIGHT;
    }
    heights[rIdx] = Math.max(heights[rIdx] ?? LAYOUT_DEVICE_HEIGHT, getCatalogItemHeightPx(item));
    cursor += item.defaultModules;
  }
  return heights;
}

export interface WizardGenerationReport {
  project: PanelProject;
  overflowedItemsCount: number;
  verticalOverflow: boolean;
  overflowReason?: string;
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

  // Separate selected items into physical DIN/Door components vs Field Cables (top/bottom enclosure glands)
  const cableInItems: CatalogItem[] = [];
  const cableOutItems: CatalogItem[] = [];
  const expanded: CatalogItem[] = [];

  for (const sel of config.items) {
    if (sel.qty <= 0) continue;
    const cat = catalog.find((c) => c.id === sel.catalogId);
    if (!cat || cat.type === 'WIRING_DUCT') continue;
    for (let i = 0; i < sel.qty; i++) {
      if (cat.type === 'CABLE_IN') {
        cableInItems.push(cat);
      } else if (cat.type === 'CABLE_OUT') {
        cableOutItems.push(cat);
      } else {
        expanded.push(cat);
      }
    }
  }

  expanded.sort((a, b) => getCategoryOrder(a) - getCategoryOrder(b));

  const dinExpanded = expanded.filter((i) => i.defaultMountType !== 'panel_door');
  const hasThreePhaseItems = dinExpanded.some(
    (i) => i.defaultPoles === '3P' || i.defaultPoles === '4P'
  );
  const effectivePhases: 1 | 3 = config.phases === 3 || hasThreePhaseItems ? 3 : 1;

  const limits = computeWizardLimits(widthMm, heightMm, effectivePhases);
  const modulesPerRail = Math.max(4, Math.min(limits.maxModulesPerRail, config.modulesPerRail));
  const boundedRailsCount = Math.max(1, Math.min(limits.maxRails, config.railCount));

  const powerMods = dinExpanded
    .filter((i) => !isAutomationTier(i))
    .reduce((acc, i) => acc + i.defaultModules, 0);
  const autoMods = dinExpanded
    .filter((i) => isAutomationTier(i))
    .reduce((acc, i) => acc + i.defaultModules, 0);

  const powerRailsNeeded = Math.max(1, Math.ceil(powerMods / modulesPerRail));
  const autoRailsNeeded = autoMods > 0 ? Math.ceil(autoMods / modulesPerRail) : 0;
  const separateAutoRail =
    powerMods > 0 && autoMods > 0 && powerRailsNeeded + autoRailsNeeded <= boundedRailsCount;

  const bounds = getActivePanelBounds({
    settings: { panelWidthMm: widthMm, panelHeightMm: heightMm },
    rails: [],
    components: [],
    ducts: [],
    busbars: [],
  });
  const useDualBusCol = effectivePhases === 3 && dinExpanded.length >= 2;
  const railLeftX = useDualBusCol ? RAIL_LEFT_X_3PH : RAIL_LEFT_X;

  // Create logical DIN rails (vertical Y will be computed once per-rail component heights are known)
  const rails: DinRail[] = [];
  for (let i = 0; i < boundedRailsCount; i++) {
    const n = i + 1;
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
      x: railLeftX,
      y: RAIL_START_Y + (n - 1) * RAIL_STEP_Y,
    });
  }

  // Place DIN & Panel-Door components (never Cable In / Cable Out as DIN boxes)
  const components: PanelComponent[] = [];
  const typeCounters: Record<string, number> = {};
  let currentRailIdx = 0;
  let cursorMod = 0;
  let movedToAutoRail = false;
  let overflowedItemsCount = 0;

  let doorIdx = 0;
  for (const item of expanded) {
    typeCounters[item.type] = (typeCounters[item.type] || 0) + 1;
    const countNum = typeCounters[item.type];
    const totalSame = expanded.filter((e) => e.id === item.id).length;
    const compName = totalSame > 1 ? `${item.name} #${countNum}` : item.name;

    if (item.defaultMountType === 'panel_door') {
      const cols = Math.max(1, Math.floor((bounds.w - 40) / 62));
      const col = doorIdx % cols;
      const row = Math.floor(doorIdx / cols);
      const doorX = Math.max(bounds.x + 8, Math.round(bounds.right - 68 - col * 62));
      const doorY = Math.round(bounds.y + 10 + row * 62);
      doorIdx += 1;

      components.push({
        id: `wiz-cmp-${components.length + 1}`,
        catalogId: item.id,
        type: item.type,
        brand: item.brand,
        series: item.series,
        sku: item.sku,
        railId: rails[0]?.id || 'rail-1',
        positionMod: 0,
        mountType: 'panel_door',
        mountX: doorX,
        mountY: doorY,
        modules: item.defaultModules,
        heightPx: item.defaultHeightPx ?? 54,
        poles: item.defaultPoles,
        name: compName,
        ratingA: item.defaultRatingA,
        curve: item.defaultCurve,
        breakingCapacityKa: item.defaultBreakingKa,
        zone: 'Panel Door',
        supplyDirection: 'top',
        sourceId: null,
        sourceRole: 'Grid',
        loadKw: item.defaultLoadKw,
        cableCrossSectionMm2: item.defaultCableMm2,
        cableConductors: item.defaultCableConductors,
        cableLengthM: 1.2,
        cableInstallMethod: 'free_air',
        criticalCircuit: false,
        isOn: true,
        tripped: false,
        indicatorColor: 'green',
      });
      continue;
    }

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

    const isAuto = item.category === 'AUTOMATION';
    const zone =
      item.type === 'PLC_CPU' ||
      item.type === 'PLC_IO' ||
      item.type === 'MODBUS_GATEWAY' ||
      item.type === 'ETH_SWITCH'
        ? 'PLC Control'
        : item.type === 'TERMINAL_BLOCK'
        ? 'Field Terminations'
        : item.type === 'ESTOP_STATION'
        ? 'Safety'
        : item.type === 'DC_PSU'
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
      mountType: item.defaultMountType || 'din_rail',
      modules: item.defaultModules,
      heightPx: getCatalogItemHeightPx(item),
      poles: item.defaultPoles,
      name: compName,
      ratingA: item.defaultRatingA,
      curve: item.defaultCurve,
      breakingCapacityKa: item.defaultBreakingKa,
      rcdSensitivityMa: item.defaultRcdMa,
      rcdType: item.defaultRcdMa ? 'A' : undefined,
      zone,
      supplyDirection:
        item.type === 'DC_PSU' ||
        ((item.defaultPoles === '3P' || item.defaultPoles === '4P') &&
          (item.defaultRatingA >= 100 ||
            item.id === 'cat-mcb-schneider-nsx250n' ||
            item.series?.includes('NSX')))
          ? 'bottom'
          : 'top',
      sourceId: null,
      sourceRole: isAuto || item.type === 'DC_PSU' ? '24V_PSU' : 'Grid',
      loadKw: item.defaultLoadKw,
      cableCrossSectionMm2: item.defaultCableMm2,
      cableConductors: item.defaultCableConductors,
      cableLengthM: item.type === 'MCB' ? 10 : 1.5,
      cableInstallMethod: item.type === 'MCB' ? 'tray' : 'free_air',
      criticalCircuit:
        item.type === 'PLC_CPU' || item.type === 'DC_PSU' || item.type === 'ESTOP_STATION',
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
          : item.type === 'TERMINAL_BLOCK'
          ? `X${countNum}`
          : undefined,
      indicatorColor: undefined,
    };

    components.push(comp);
    cursorMod += item.defaultModules;
  }

  // Determine whether this is a standard distribution panel (bottom-in, top-out convention)
  const tempForTopology: PanelProject = {
    id: 'tmp',
    name: 'tmp',
    description: '',
    settings: {
      preset: `${effectivePhases}ph ${effectivePhases === 3 ? 400 : 230}V · ${config.grounding}`,
      panelWidthMm: widthMm,
      panelHeightMm: heightMm,
      phases: effectivePhases,
      voltageV: effectivePhases === 3 ? 400 : 230,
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
    ducts: [],
    components,
    busbars: [],
    combBusbars: [],
    wires: [],
    cables: [],
    plcProgram: [],
  };
  const isRegularDist = isRegularDistributionTopology(tempForTopology);
  if (isRegularDist) {
    normalizeRegularDistributionDirections(tempForTopology);
  }

  const hasBottomCables =
    cableInItems.length > 0 || (!isRegularDist && cableOutItems.length > 0);
  const hasTopCables = isRegularDist && cableOutItems.length > 0;

  // Compute true per-rail heights (respecting NSX250N 322px, NDR-240 192px, etc.) and position rails vertically
  const railHeights = rails.map((r) => getRailHeightForComponents(r.id, components));
  const yPositions = computeVerticalRailPositions(bounds, rails.length, railHeights, {
    hasTopCables,
    hasBottomCables,
  });

  if (yPositions && yPositions.length === rails.length) {
    rails.forEach((r, idx) => {
      r.y = yPositions[idx];
    });
  } else {
    // Tight fallback positions purely for overflow preview rendering
    let curY = bounds.y + railHeights[0] / 2 + (hasTopCables ? 30 : 10);
    for (let i = 0; i < rails.length; i++) {
      const maxCenter = Math.max(
        bounds.y + railHeights[i] / 2 + 8,
        bounds.bottom - railHeights[i] / 2 - 8
      );
      rails[i].y = Math.round(Math.min(maxCenter, curY));
      if (i + 1 < rails.length) {
        curY = rails[i].y + railHeights[i] / 2 + railHeights[i + 1] / 2 + 24;
      }
    }
  }

  // Check if inter-rail 3.5cm ducts fit cleanly when autoDucting is enabled
  let droppedInterRailDuct = false;
  if (config.autoDucting && rails.length >= 2) {
    for (let i = 0; i < rails.length - 1; i++) {
      const rBot = rails[i].y + railHeights[i] / 2;
      const nextTop = rails[i + 1].y - railHeights[i + 1] / 2;
      if (nextTop - rBot < LAYOUT_DUCT_WIDTH_PX + 10) {
        droppedInterRailDuct = true;
        break;
      }
    }
  }

  const activeBounds = getActivePanelBounds({
    settings: { panelWidthMm: widthMm, panelHeightMm: heightMm },
    rails,
    components,
    ducts: [],
    busbars: [],
  });

  // Build 3.5cm Auto Ducting strictly AFTER rail Y positions reflect tall devices
  const rawDucts = config.autoDucting
    ? buildAutoDuctsForRails(rails, true, activeBounds, components, {
        hasTopCables,
        hasBottomCables,
      })
    : [];
  const ducts = rawDucts.map((d) => clampDuctToBounds(d, activeBounds));

  // Build initial Busbars along left column (fallback when autoWiring is off)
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

  const nTerms = Math.max(5, Math.min(10, components.length + 3));
  const peTerms = Math.max(5, Math.min(10, components.length + 2));
  const peBus = placeWizBusbar('bus-pe-wiz', 'PE', 'PE', 'green', peTerms);
  const nBus = placeWizBusbar('bus-n-wiz', 'N', 'N', 'blue', nTerms);

  const needsDcBus = components.some(
    (c) =>
      c.type === 'DC_PSU' ||
      c.type === 'PLC_CPU' ||
      c.type === 'PLC_IO' ||
      c.type === 'MODBUS_GATEWAY' ||
      c.type === 'ETH_SWITCH' ||
      c.type === 'TERMINAL_BLOCK' ||
      c.type === 'ESTOP_STATION'
  );
  const dcTerms = Math.max(4, Math.min(8, components.length + 2));
  let dcPlusBus: BusbarBlock | null = null;
  let dcMinusBus: BusbarBlock | null = null;
  if (needsDcBus) {
    dcPlusBus = placeWizBusbar('bus-24p-wiz', 'DC24_PLUS', '+24V', 'red', dcTerms);
    dcMinusBus = placeWizBusbar('bus-24m-wiz', 'DC24_MINUS', '0V', 'slate', dcTerms);
  }

  const cableSummary =
    cableInItems.length + cableOutItems.length > 0
      ? ` · ${cableInItems.length + cableOutItems.length} field cables`
      : '';

  const draftProject: PanelProject = {
    id: `wiz-proj-${Date.now()}`,
    name: config.projectName.trim() || 'Custom Control Panel',
    description: `${widthMm}×${heightMm}mm · ${rails.length}-rail (${modulesPerRail} mod/rail) panel with ${components.length} components${cableSummary}${config.autoDucting ? ' & 3.5cm ducting' : ''}.`,
    settings: {
      preset: `${effectivePhases}ph ${effectivePhases === 3 ? 400 : 230}V · ${config.grounding}`,
      panelWidthMm: widthMm,
      panelHeightMm: heightMm,
      phases: effectivePhases,
      voltageV: effectivePhases === 3 ? 400 : 230,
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
    combBusbars: [],
    wires: [],
    cables: [],
    plcProgram: [],
  };

  // Instantiate real PanelCable gland entries (top / bottom of enclosure)
  const mainIncomerCandidate =
    components.find(
      (c) =>
        !isPanelDoorMounted(c) &&
        ((c.poles === '3P' || c.poles === '4P') &&
          (c.type === 'ATS' || c.type === 'ISOLATOR' || c.type === 'MCB' || c.type === 'RCD'))
    ) ||
    components.find(
      (c) =>
        !isPanelDoorMounted(c) &&
        (c.type === 'ISOLATOR' || c.type === 'RCD' || c.type === 'MCB' || c.type === 'ATS')
    );

  const cables: PanelCable[] = [];
  draftProject.cables = cables;

  const incomerFeederMm2 = mainIncomerCandidate
    ? getRecommendedFeederMm2(mainIncomerCandidate)
    : effectivePhases === 3
    ? 16
    : 10;

  for (const inCat of cableInItems) {
    const isArmoured = inCat.id.includes('nyfgby');
    const cbl = buildDefaultCable(draftProject, {
      direction: 'in',
      cableType: isArmoured || effectivePhases === 3 ? 'NYFGBY' : 'NYM',
      cores: effectivePhases === 3 ? 5 : 3,
      crossSectionMm2: incomerFeederMm2,
      entrySide: 'bottom',
      phaseAssignment: effectivePhases === 3 ? '3P' : 'L1',
      targetEntityId: mainIncomerCandidate?.id,
      destinationNote: effectivePhases === 3 ? 'Main Grid 3×400V + N + PE' : 'Main Supply 230V',
    });
    cables.push(cbl);
  }

  for (const outCat of cableOutItems) {
    const isArmoured = outCat.id.includes('nyfgby');
    const target = findBestTargetForCable(
      draftProject,
      'out',
      outCat.defaultCableConductors || 3,
      undefined
    );
    const is3pTarget = Boolean(target && (target.poles === '3P' || target.poles === '4P'));
    const entrySide: 'top' | 'bottom' =
      target?.supplyDirection === 'bottom' ? 'top' : isRegularDist ? 'top' : 'bottom';
    const cbl = buildDefaultCable(draftProject, {
      direction: 'out',
      cableType: isArmoured || is3pTarget ? 'NYFGBY' : 'NYM',
      cores: is3pTarget ? 5 : 3,
      crossSectionMm2: target?.cableCrossSectionMm2 || (is3pTarget ? 6 : 2.5),
      entrySide,
      phaseAssignment: is3pTarget ? '3P' : 'L1',
      targetEntityId: target?.id,
      destinationNote: target ? `${target.name} Load` : 'Field Load Circuit',
    });
    cables.push(cbl);
  }

  if (config.autoWiring && components.length > 0) {
    rerouteAllPanelWires(draftProject, {
      ensureCables: false,
      usePhaseBusbars: effectivePhases === 3,
    });

    // Wire automation/specialty blocks not covered by core distribution reroute (Voltage Relay, E-Stop, Terminal Block, Service Socket)
    const addExtraWire = (
      fromId: string,
      fromTerminal: string,
      toId: string,
      toTerminal: string,
      wireType: WireType,
      crossSectionMm2 = 1.5
    ) => {
      const alreadyConnected = draftProject.wires.some(
        (w) =>
          (w.fromId === fromId && w.fromTerminal === fromTerminal) ||
          (w.toId === toId && w.toTerminal === toTerminal)
      );
      if (alreadyConnected) return;
      connectWireRespectingBranchLimit(
        draftProject,
        { fromId, fromTerminal, toId, toTerminal, wireType, crossSectionMm2 },
        { idPrefix: 'ww' }
      );
    };

    const curNBus = draftProject.busbars.find((b) => b.kind === 'N') || nBus;
    const curDcPlus = draftProject.busbars.find((b) => b.kind === 'DC24_PLUS') || dcPlusBus;
    const curDcMinus = draftProject.busbars.find((b) => b.kind === 'DC24_MINUS') || dcMinusBus;
    const primaryPlc = components.find((c) => c.type === 'PLC_CPU');
    const branchBreakers = components.filter(
      (c) =>
        !isPanelDoorMounted(c) &&
        c.id !== mainIncomerCandidate?.id &&
        (c.type === 'MCB' || c.type === 'RCBO' || c.type === 'AFDD' || c.type === 'FUSE')
    );
    const acSupply = branchBreakers[0] || mainIncomerCandidate || components[0];

    const psus = components.filter((c) => c.type === 'DC_PSU');
    const estops = components.filter((c) => c.type === 'ESTOP_STATION');
    if (curDcPlus && curDcMinus) {
      for (const es of estops) {
        es.sourceId = psus[0]?.id || null;
        es.sourceRole = '24V_PSU';
        addExtraWire(curDcPlus.id, 'pin-0', es.id, 'top-0', 'DC24', 1.5);
        addExtraWire(es.id, 'bot-0', curDcMinus.id, 'pin-0', 'DC0', 1.5);
      }
    }

    const plcDiTerms = primaryPlc
      ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DI')
      : [];
    const plcDoTerms = primaryPlc
      ? getTerminalsForComponent(primaryPlc).filter((t) => t.role === 'DO')
      : [];
    let diIdx = 0;
    let doIdx = 0;

    for (const tb of components.filter((c) => c.type === 'TERMINAL_BLOCK')) {
      const tbTops = getTerminalsForComponent(tb).filter((t) => t.side === 'top');
      if (curDcPlus && tbTops[0]?.role === 'DC_PLUS') {
        addExtraWire(curDcPlus.id, 'pin-0', tb.id, tbTops[0].id, 'DC24', 1.5);
      }
      if (curDcMinus && tbTops[1]?.role === 'DC_MINUS') {
        addExtraWire(tb.id, tbTops[1].id, curDcMinus.id, 'pin-0', 'DC0', 1.5);
      }
      for (const tt of tbTops) {
        if (tt.role === 'SIGNAL' && primaryPlc && plcDiTerms[diIdx]) {
          addExtraWire(tb.id, tt.id, primaryPlc.id, plcDiTerms[diIdx].id, 'SIGNAL', 0.75);
          diIdx++;
        } else if (tt.role === 'SIGNAL' && primaryPlc && plcDoTerms[doIdx]) {
          addExtraWire(primaryPlc.id, plcDoTerms[doIdx].id, tb.id, tt.id, 'SIGNAL', 0.75);
          doIdx++;
        }
      }
    }

    for (const sock of components.filter((c) => c.type === 'SERVICE_SOCKET')) {
      if (!acSupply) continue;
      sock.sourceId = acSupply.id;
      sock.sourceRole = 'Grid';
      const terms = getTerminalsForComponent(sock);
      const lIn = terms.find((t) => t.role === 'L1');
      const nIn = terms.find((t) => t.role === 'N');
      const supSide = acSupply.supplyDirection === 'bottom' ? 'top' : 'bottom';
      const supL1 = getTerminalsForComponent(acSupply).find(
        (t) => t.side === supSide && t.role === 'L1'
      );
      if (supL1 && lIn) addExtraWire(acSupply.id, supL1.id, sock.id, lIn.id, 'L1', 1.5);
      if (nIn && curNBus) addExtraWire(sock.id, nIn.id, curNBus.id, 'pin-0', 'N', 1.5);
    }

    for (const vr of components.filter((c) => c.type === 'VOLTAGE_RELAY')) {
      if (!acSupply || vr.id === mainIncomerCandidate?.id) continue;
      const terms = getTerminalsForComponent(vr);
      const lIn = terms.find((t) => t.side === 'top' && t.role === 'L1');
      const nIn = terms.find((t) => t.side === 'top' && t.role === 'N');
      const supSide = acSupply.supplyDirection === 'bottom' ? 'top' : 'bottom';
      const supL1 = getTerminalsForComponent(acSupply).find(
        (t) => t.side === supSide && t.role === 'L1'
      );
      if (supL1 && lIn) addExtraWire(acSupply.id, supL1.id, vr.id, lIn.id, 'L1', 1.5);
      if (nIn && curNBus) addExtraWire(curNBus.id, 'pin-0', vr.id, nIn.id, 'N', 1.5);
    }
  } else {
    void peBus;
  }

  alignFieldCablesToTargets(draftProject);
  const project = resolveAllOverlaps(draftProject);
  alignFieldCablesToTargets(project);

  // Calculate exact required dimensions considering true component heights, 3.5cm ducts, and cable glands
  const targetMods = Math.max(config.modulesPerRail, modulesPerRail);
  const rightExtraPx = targetMods <= 8 ? 36 : 78;
  const requiredWidthMm = Math.max(
    widthMm,
    Math.ceil((railLeftX + targetMods * MOD_WIDTH + rightExtraPx) / PANEL_PX_PER_MM / 10) * 10
  );

  const simSeparateAuto =
    powerMods > 0 && autoMods > 0 && Math.max(config.railCount, boundedRailsCount) >= powerRailsNeeded + autoRailsNeeded;
  const packedHeights = simulateNeededRailHeights(dinExpanded, Math.min(limits.maxModulesPerRail, targetMods), simSeparateAuto);
  const effectiveNeededRails = Math.max(config.railCount, packedHeights.length);
  const fullRailHeights: number[] = Array.from({ length: effectiveNeededRails }, (_, i) =>
    Math.max(railHeights[i] ?? LAYOUT_DEVICE_HEIGHT, packedHeights[i] ?? LAYOUT_DEVICE_HEIGHT)
  );
  const exactRequiredPx = computeExactRequiredHeightPx(fullRailHeights, {
    autoDucting: config.autoDucting,
    hasTopCables,
    hasBottomCables,
  });
  const computedReqHeightMm = Math.ceil(exactRequiredPx / PANEL_PX_PER_MM / 10) * 10;
  const requiredHeightMm = Math.max(heightMm, computedReqHeightMm);

  const verticalOverflow =
    yPositions === null ||
    droppedInterRailDuct ||
    config.railCount > limits.maxRails;

  const tallestMm = Math.round(Math.max(...fullRailHeights) / PANEL_PX_PER_MM);
  let overflowReason: string | undefined;
  if (overflowedItemsCount > 0) {
    overflowReason = `${overflowedItemsCount} DIN component(s) exceed ${boundedRailsCount}×${modulesPerRail}m rail capacity (${widthMm}×${heightMm}mm).`;
  } else if (verticalOverflow) {
    overflowReason =
      tallestMm > 80
        ? `Height (${heightMm}mm) is too compact for ${effectiveNeededRails} rails with ${tallestMm}mm tall device${config.autoDucting ? ' & 3.5cm ducts' : ''}.`
        : `Height (${heightMm}mm) is too compact for ${effectiveNeededRails} DIN rails${config.autoDucting ? ' & 3.5cm ducting' : ''}.`;
  } else if (config.modulesPerRail > limits.maxModulesPerRail) {
    overflowReason = `${config.modulesPerRail}m/rail exceeds active width (${widthMm}mm, max ${limits.maxModulesPerRail}m).`;
  }

  return {
    project,
    overflowedItemsCount,
    verticalOverflow,
    overflowReason,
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
