export type BrandId =
  | 'schneider'
  | 'abb'
  | 'siemens'
  | 'mitsubishi'
  | 'meanwell'
  | 'chint'
  | 'moxa'
  | 'hager'
  | 'omron'
  | 'festo';

export type ComponentCategory =
  | 'PROTECTION'
  | 'SWITCHING'
  | 'MONITORING'
  | 'METERING'
  | 'POWER_SUPPLY'
  | 'AUTOMATION'
  | 'INFRASTRUCTURE';

export type DeviceType =
  | 'MCB'
  | 'RCD'
  | 'RCBO'
  | 'SPD'
  | 'AFDD'
  | 'FUSE'
  | 'ISOLATOR'
  | 'CONTACTOR'
  | 'ATS'
  | 'CONTACTOR_SWITCH'
  | 'CHANGEOVER'
  | 'PHASE_SELECTOR'
  | 'VOLTAGE_RELAY'
  | 'TIME_RELAY'
  | 'CURRENT_RELAY'
  | 'PHASE_RELAY'
  | 'MULTIFUNCTION_RELAY'
  | 'METER'
  | 'INDICATOR'
  | 'DC_PSU'
  | 'CROSS_MODULE'
  | 'PLC_CPU'
  | 'PLC_IO'
  | 'MODBUS_GATEWAY'
  | 'ETH_SWITCH'
  | 'RELAY_INTERFACE'
  | 'ESTOP_STATION'
  | 'TERMINAL_BLOCK'
  | 'BLANKING_PLATE'
  | 'SERVICE_SOCKET'
  | 'WIRING_DUCT'
  | 'BUSBAR'
  | 'CABLE_IN'
  | 'CABLE_OUT';

export type MountType = 'din_rail' | 'panel_door' | 'backplate';

export type TerminalRole =
  | 'L1'
  | 'L2'
  | 'L3'
  | 'N'
  | 'PE'
  | 'DC_PLUS'
  | 'DC_MINUS'
  | 'COIL_A1'
  | 'COIL_A2'
  | 'DI'
  | 'DO'
  | 'COM'
  | 'NO'
  | 'NC'
  | 'SIGNAL';

export interface TerminalDef {
  id: string;
  label: string;
  side: 'top' | 'bottom';
  slotOffset: number; // module units from component left edge
  role: TerminalRole;
  tier?: 0 | 1; // 0 = outer edge row (default), 1 = inner staggered row for dense terminal strips
}

export interface CatalogItem {
  id: string;
  type: DeviceType;
  category: ComponentCategory;
  name: string;
  shortDesc: string;
  brand: BrandId;
  series: string;
  sku: string;
  defaultPoles: '1P' | '2P' | '3P' | '4P' | '24VDC';
  defaultModules: number;
  defaultHeightPx?: number;
  defaultMountType?: MountType;
  requiresThreePhase?: boolean;
  defaultRatingA: number;
  defaultCurve?: 'B' | 'C' | 'D';
  defaultBreakingKa: number;
  defaultRcdMa?: number;
  defaultLoadKw: number;
  defaultCableMm2: number;
  defaultCableConductors: number;
  terminals: TerminalDef[];
  specsSummary: string;
}

export interface PanelComponent {
  id: string;
  catalogId: string;
  type: DeviceType;
  brand: BrandId;
  series: string;
  sku: string;
  mountType?: MountType;
  mountX?: number;
  mountY?: number;
  railId: string;
  positionMod: number;
  modules: number;
  heightPx?: number;
  poles: '1P' | '2P' | '3P' | '4P' | '24VDC';
  name: string;
  ratingA: number;
  curve?: 'B' | 'C' | 'D';
  breakingCapacityKa: number;
  rcdSensitivityMa?: number;
  rcdType?: 'AC' | 'A' | 'F' | 'B';
  zone: string;
  supplyDirection: 'top' | 'bottom';
  sourceId?: string | null;
  sourceRole:
    | 'Grid'
    | 'Transformer'
    | 'Generator'
    | 'Inverter'
    | 'UPS'
    | 'Solar'
    | 'Battery'
    | '24V_PSU'
    | 'Other';
  loadKw: number;
  cableCrossSectionMm2: number;
  cableConductors: number;
  cableLengthM: number;
  cableInstallMethod: 'in_wall' | 'conduit' | 'tray' | 'free_air';
  criticalCircuit: boolean;
  isOn: boolean;
  tripped: boolean;
  tripReason?: string;
  plcAddress?: string;
  indicatorColor?: 'green' | 'red' | 'amber' | 'blue';
}

export interface BusbarBlock {
  id: string;
  kind:
    | 'N'
    | 'PE'
    | 'GND_DC'
    | 'DC24_PLUS'
    | 'DC12_PLUS'
    | 'DC5_PLUS'
    | 'L1'
    | 'L2'
    | 'L3'
    | 'L'
    | 'DC24_MINUS';
  label: string;
  x: number;
  y: number;
  terminalsCount: number;
  color: 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'orange' | 'purple' | 'brown' | 'gray';
  orientation?: 'horizontal' | 'vertical';
}

export interface CombBusbar {
  id: string;
  railId: string;
  side: 'top' | 'bottom';
  startMod: number;
  endMod: number;
  poles: '1P' | '2P' | '3P' | '4P';
  ratingA: number;
  brand: BrandId;
  partNumber: string;
  conductor: 'L1' | 'L2' | 'L3' | 'L1+N';
}

export type WireType = 'L1' | 'L2' | 'L3' | 'N' | 'PE' | 'DC24' | 'DC12' | 'DC5' | 'DC0' | 'SIGNAL';

export interface WireConnection {
  id: string;
  fromId: string;
  fromTerminal: string;
  toId: string;
  toTerminal: string;
  wireType: WireType;
  crossSectionMm2: number;
  label?: string;
  routeToNearestDuct?: boolean;
  waypoints?: Array<{ x: number; y: number }>;
}

export interface CableDuct {
  id: string;
  label: string;
  orientation: 'horizontal' | 'vertical';
  x: number;
  y: number;
  lengthPx: number;
  widthMm: number; // 35 = 3.5cm slotted PVC duct
  coverOpen?: boolean;
}

export interface DinRail {
  id: string;
  name: string;
  modulesCapacity: number;
  y: number;
  x?: number;
}

export interface PanelSettings {
  preset: string;
  panelWidthMm: number;
  panelHeightMm: number;
  phases: 1 | 2 | 3;
  voltageV: 230 | 400;
  grounding: 'TN-C-S' | 'TN-S' | 'TT';
  penSection: 'Panel' | 'Input';
  frequencyHz: 50 | 60;
  regime: 'IEC' | 'PUIL' | 'PUE';
  regimeConfirmed: boolean;
  maxPowerKw: number;
  ambientTempC: number;
  groupingFactor: number;
  faultMode: 'PSCC at origin' | 'Measured Ze';
  ikOriginKa: number;
  zeOhm: number;
  routeToNearestDucting?: boolean;
}

export interface PlcRung {
  id: string;
  label: string;
  inputs: { address: string; normallyClosed?: boolean; description: string }[];
  output: { address: string; description: string; latched?: boolean };
}

export type FieldCableType = 'NYM' | 'NYY' | 'NYFGBY' | 'NYMHY' | 'N2XY' | 'NYA' | 'LIYCY';

export type FieldCableDirection = 'in' | 'out';

export interface PanelCable {
  id: string;
  direction: FieldCableDirection;
  cableType: FieldCableType;
  label: string;
  cores: number;
  crossSectionMm2: number;
  lengthM: number;
  installMethod: 'in_wall' | 'conduit' | 'tray' | 'free_air' | 'underground';
  glandSize?: string;
  entrySide: 'top' | 'bottom';
  x: number;
  targetEntityId?: string;
  phaseAssignment?: 'L1' | 'L2' | 'L3' | '3P';
  destinationNote?: string;
}

export interface PanelProject {
  id: string;
  name: string;
  description: string;
  settings: PanelSettings;
  rails: DinRail[];
  components: PanelComponent[];
  busbars: BusbarBlock[];
  combBusbars: CombBusbar[];
  ducts?: CableDuct[];
  cables?: PanelCable[];
  wires: WireConnection[];
  plcProgram: PlcRung[];
  isPublic?: boolean;
  shareSlug?: string | null;
  updatedAt?: string;
}

export interface ValidationIssue {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'SAFETY' | 'SIGNAL' | 'COORDINATION' | 'COMPLIANCE';
  title: string;
  description: string;
  clause?: string;
  componentId?: string;
  wireId?: string;
}

export interface TerminalElectricalState {
  energized: boolean;
  potential:
    | 'L1'
    | 'L2'
    | 'L3'
    | 'N'
    | 'PE'
    | 'DC24'
    | 'DC12'
    | 'DC5'
    | 'DC0'
    | 'SIGNAL_HIGH'
    | 'SIGNAL_LOW'
    | 'FLOAT';
  voltageV: number;
  faulted: boolean;
}

export interface ComponentElectricalState {
  energized: boolean;
  supplyOk: boolean;
  voltageV: number;
  currentA: number;
  loadPercent: number;
  shortCircuitKa: number;
  loopImpedanceOhm: number;
  cableMaxAmpacityA: number;
  terminals: Record<string, TerminalElectricalState>;
}

export interface SimulationResult {
  issues: ValidationIssue[];
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  totalLoadKw: number;
  totalCurrentA: number;
  panelUtilizationPct: number;
  componentStates: Record<string, ComponentElectricalState>;
  cableStates?: Record<string, { energized: boolean; terminals: Record<string, TerminalElectricalState> }>;
  energizedWireIds: Record<string, boolean>;
  faultedWireIds: Record<string, boolean>;
  plcPowerOk: boolean;
  plcSignalContinuity: Record<string, { connected: boolean; energized: boolean; reason?: string }>;
}

