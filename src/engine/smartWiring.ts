import {
  findOptimalNewBusbarPlacement,
  isBusbarPositionValid,
  isPanelDoorMounted,
  resolveBusbarPosition,
} from './antiOverlap.ts';
import type {
  BusbarBlock,
  PanelProject,
  WireConnection,
  WireType,
} from '../types/panel.ts';

export const MAX_WIRES_PER_PORT = 2;

export function getTerminalWireCount(
  wires: WireConnection[],
  entityId: string,
  terminalId: string
): number {
  let count = 0;
  for (const w of wires) {
    if (w.fromId === entityId && w.fromTerminal === terminalId) count++;
    if (w.toId === entityId && w.toTerminal === terminalId) count++;
  }
  return count;
}

export function isDoorExternalWire(
  project: Pick<PanelProject, 'components'>,
  wire: Pick<WireConnection, 'fromId' | 'toId'>
): boolean {
  const fromComp = project.components.find((c) => c.id === wire.fromId);
  const toComp = project.components.find((c) => c.id === wire.toId);
  return Boolean(
    (fromComp && isPanelDoorMounted(fromComp)) ||
      (toComp && isPanelDoorMounted(toComp))
  );
}

export function isExternalWire(
  project: Pick<PanelProject, 'components' | 'cables'>,
  wire: Pick<WireConnection, 'fromId' | 'toId'>
): boolean {
  if (isDoorExternalWire(project, wire)) return true;
  const cables = project.cables || [];
  return cables.some((c) => c.id === wire.fromId || c.id === wire.toId);
}

export type CanonicalBusbarKind =
  | 'N'
  | 'PE'
  | 'GND_DC'
  | 'DC24_PLUS'
  | 'DC12_PLUS'
  | 'DC5_PLUS'
  | 'L1'
  | 'L2'
  | 'L3';

export interface BusbarKindSpec {
  kind: CanonicalBusbarKind;
  shortLabel: string;
  label: string;
  description: string;
  color: BusbarBlock['color'];
  holderHex: string;
  wireType: WireType;
  terminalRole: 'N' | 'PE' | 'DC_MINUS' | 'DC_PLUS' | 'L1' | 'L2' | 'L3';
  voltageV: number;
}

export const BUSBAR_KIND_OPTIONS: BusbarKindSpec[] = [
  {
    kind: 'N',
    shortLabel: 'N',
    label: 'N',
    description: 'Neutral Bar',
    color: 'blue',
    holderHex: '#1D4ED8',
    wireType: 'N',
    terminalRole: 'N',
    voltageV: 0,
  },
  {
    kind: 'PE',
    shortLabel: 'PE',
    label: 'PE',
    description: 'Protective Earth',
    color: 'green',
    holderHex: '#15803D',
    wireType: 'PE',
    terminalRole: 'PE',
    voltageV: 0,
  },
  {
    kind: 'GND_DC',
    shortLabel: 'GND DC',
    label: 'GND DC',
    description: 'DC Ground / 0V',
    color: 'slate',
    holderHex: '#334155',
    wireType: 'DC0',
    terminalRole: 'DC_MINUS',
    voltageV: 0,
  },
  {
    kind: 'DC24_PLUS',
    shortLabel: '24V DC',
    label: '24V DC',
    description: '+24VDC Supply',
    color: 'red',
    holderHex: '#DC2626',
    wireType: 'DC24',
    terminalRole: 'DC_PLUS',
    voltageV: 24,
  },
  {
    kind: 'DC12_PLUS',
    shortLabel: '12VDC',
    label: '12VDC',
    description: '+12VDC Supply',
    color: 'orange',
    holderHex: '#EA580C',
    wireType: 'DC12',
    terminalRole: 'DC_PLUS',
    voltageV: 12,
  },
  {
    kind: 'DC5_PLUS',
    shortLabel: '5VDC',
    label: '5VDC',
    description: '+5VDC Logic Supply',
    color: 'purple',
    holderHex: '#7C3AED',
    wireType: 'DC5',
    terminalRole: 'DC_PLUS',
    voltageV: 5,
  },
  {
    kind: 'L1',
    shortLabel: 'L1',
    label: 'L1',
    description: 'Phase L1 (230V)',
    color: 'brown',
    holderHex: '#8B5A2B',
    wireType: 'L1',
    terminalRole: 'L1',
    voltageV: 230,
  },
  {
    kind: 'L2',
    shortLabel: 'L2',
    label: 'L2',
    description: 'Phase L2 (230V)',
    color: 'slate',
    holderHex: '#1E293B',
    wireType: 'L2',
    terminalRole: 'L2',
    voltageV: 230,
  },
  {
    kind: 'L3',
    shortLabel: 'L3',
    label: 'L3',
    description: 'Phase L3 (230V)',
    color: 'gray',
    holderHex: '#475569',
    wireType: 'L3',
    terminalRole: 'L3',
    voltageV: 230,
  },
];

export function normalizeBusbarKind(
  kind: BusbarBlock['kind'],
  label?: string
): CanonicalBusbarKind {
  if (kind === 'DC24_MINUS' || kind === 'GND_DC') return 'GND_DC';
  if (kind === 'L1' || kind === 'L2' || kind === 'L3') return kind;
  if (kind === 'L') {
    const upper = (label || '').trim().toUpperCase();
    if (upper.startsWith('L2')) return 'L2';
    if (upper.startsWith('L3')) return 'L3';
    return 'L1';
  }
  if (
    kind === 'N' ||
    kind === 'PE' ||
    kind === 'DC24_PLUS' ||
    kind === 'DC12_PLUS' ||
    kind === 'DC5_PLUS'
  ) {
    return kind;
  }
  return 'N';
}

export function getBusbarKindSpec(
  kind: BusbarBlock['kind'],
  label?: string
): BusbarKindSpec {
  const canonical = normalizeBusbarKind(kind, label);
  return BUSBAR_KIND_OPTIONS.find((o) => o.kind === canonical) || BUSBAR_KIND_OPTIONS[0];
}

export function isPhaseBusbarKind(kind: BusbarBlock['kind']): boolean {
  return kind === 'L' || kind === 'L1' || kind === 'L2' || kind === 'L3';
}

export function busbarMatchesSignalKind(
  bus: Pick<BusbarBlock, 'kind' | 'label'>,
  targetKind: BusbarBlock['kind']
): boolean {
  return normalizeBusbarKind(bus.kind, bus.label) === normalizeBusbarKind(targetKind, bus.label);
}

export function getSignalBusbarSpec(
  wireType: WireType,
  preferredLabel?: string
): { kind: BusbarBlock['kind']; label: string; color: BusbarBlock['color'] } {
  switch (wireType) {
    case 'N':
      return { kind: 'N', label: preferredLabel || 'N', color: 'blue' };
    case 'PE':
      return { kind: 'PE', label: preferredLabel || 'PE', color: 'green' };
    case 'DC24':
      return { kind: 'DC24_PLUS', label: preferredLabel || '24V DC', color: 'red' };
    case 'DC12':
      return { kind: 'DC12_PLUS', label: preferredLabel || '12VDC', color: 'orange' };
    case 'DC5':
      return { kind: 'DC5_PLUS', label: preferredLabel || '5VDC', color: 'purple' };
    case 'DC0':
      return { kind: 'GND_DC', label: preferredLabel || 'GND DC', color: 'slate' };
    case 'L2':
      return { kind: 'L2', label: preferredLabel || 'L2', color: 'slate' };
    case 'L3':
      return { kind: 'L3', label: preferredLabel || 'L3', color: 'gray' };
    case 'SIGNAL':
      return { kind: 'L1', label: preferredLabel || 'COM', color: 'amber' };
    case 'L1':
    default:
      return { kind: 'L1', label: preferredLabel || 'L1', color: 'brown' };
  }
}

function tryGrowBusbarTerminals(
  project: PanelProject,
  bus: BusbarBlock,
  neededTerminals: number
): boolean {
  if (neededTerminals <= bus.terminalsCount) return true;
  if (neededTerminals > 30) return false;
  const expanded: BusbarBlock = { ...bus, terminalsCount: neededTerminals };
  if (isBusbarPositionValid(project, expanded, bus.id)) {
    bus.terminalsCount = neededTerminals;
    return true;
  }
  const shifted = resolveBusbarPosition(project, expanded, bus.id);
  const moved: BusbarBlock = { ...expanded, x: shifted.x, y: shifted.y };
  if (isBusbarPositionValid(project, moved, bus.id)) {
    bus.terminalsCount = neededTerminals;
    bus.x = moved.x;
    bus.y = moved.y;
    return true;
  }
  return false;
}

export function allocateBusbarPin(
  project: PanelProject,
  bus: BusbarBlock,
  preferUnused = true,
  maxPerPin = MAX_WIRES_PER_PORT
): string | null {
  if (preferUnused) {
    for (let i = 0; i < bus.terminalsCount; i++) {
      const pinId = `pin-${i}`;
      if (getTerminalWireCount(project.wires, bus.id, pinId) === 0) {
        return pinId;
      }
    }
  }

  // Try growing busbar smoothly if all current pins are occupied
  const prevCount = bus.terminalsCount;
  if (tryGrowBusbarTerminals(project, bus, prevCount + 2)) {
    return `pin-${prevCount}`;
  }

  // Fallback: pick pin with fewest wires while staying strictly < 3 (<= maxPerPin, i.e. <= 2)
  let bestPin: string | null = null;
  let bestCount = Infinity;
  for (let i = 0; i < bus.terminalsCount; i++) {
    const pinId = `pin-${i}`;
    const c = getTerminalWireCount(project.wires, bus.id, pinId);
    if (c < maxPerPin && c < bestCount) {
      bestCount = c;
      bestPin = pinId;
    }
  }
  return bestPin;
}

function busbarFeedsOrBelongsToOrigin(
  project: PanelProject,
  bus: BusbarBlock,
  originEntityId: string,
  originTerminalId: string
): boolean {
  return project.wires.some(
    (w) =>
      (w.fromId === originEntityId && w.fromTerminal === originTerminalId && w.toId === bus.id) ||
      (w.toId === originEntityId && w.toTerminal === originTerminalId && w.fromId === bus.id)
  );
}

function isBusbarCompletelyEmpty(project: PanelProject, bus: BusbarBlock): boolean {
  return !project.wires.some((w) => w.fromId === bus.id || w.toId === bus.id);
}

function createDistributionBusbar(
  project: PanelProject,
  wireType: WireType,
  preferredLabel?: string
): BusbarBlock | null {
  const spec = getSignalBusbarSpec(wireType, preferredLabel);
  const canonical = normalizeBusbarKind(spec.kind, spec.label);
  const sameKindCount = project.busbars.filter(
    (b) => normalizeBusbarKind(b.kind, b.label) === canonical
  ).length;
  const label =
    isPhaseBusbarKind(spec.kind) &&
    project.busbars.some((b) => isPhaseBusbarKind(b.kind) && b.label === spec.label)
      ? `${spec.label}-${sameKindCount + 1}`
      : spec.label;

  for (const desiredTerms of [6, 4]) {
    const opt = findOptimalNewBusbarPlacement(project, spec.kind, desiredTerms);
    if (opt) {
      const bus: BusbarBlock = {
        id: `bus-dist-${wireType.toLowerCase()}-${project.busbars.length + 1}-${Date.now().toString(36).slice(-3)}`,
        kind: spec.kind,
        label,
        orientation: opt.orientation,
        x: opt.x,
        y: opt.y,
        terminalsCount: opt.terminalsCount,
        color: spec.color,
      };
      if (isBusbarPositionValid(project, bus)) {
        project.busbars.push(bus);
        return bus;
      }
    }
  }
  return null;
}

function findMatchingExistingBusbar(
  project: PanelProject,
  wireType: WireType,
  originEntityId?: string,
  originTerminalId?: string
): BusbarBlock | null {
  const spec = getSignalBusbarSpec(wireType);
  const canonicalSpec = normalizeBusbarKind(spec.kind, spec.label);

  // 1. Busbar already connected directly to this exact origin port
  if (originEntityId && originTerminalId) {
    const direct = project.busbars.find(
      (b) =>
        normalizeBusbarKind(b.kind, b.label) === canonicalSpec &&
        busbarFeedsOrBelongsToOrigin(project, b, originEntityId, originTerminalId)
    );
    if (direct) return direct;
  }

  // 2. For shared busbars (N, PE, 24V DC, 12VDC, 5VDC, GND DC), reuse matching block that still has room
  if (!isPhaseBusbarKind(spec.kind)) {
    const shared = project.busbars.find(
      (b) => normalizeBusbarKind(b.kind, b.label) === canonicalSpec
    );
    if (shared) return shared;
  }

  // 3. For phase/signal busbars, only reuse an unused empty matching block so separate breaker groups never short together
  const emptyMatching = project.busbars.find(
    (b) =>
      normalizeBusbarKind(b.kind, b.label) === canonicalSpec &&
      b.label.startsWith(spec.label) &&
      isBusbarCompletelyEmpty(project, b)
  );
  if (emptyMatching) return emptyMatching;

  return null;
}

function findAvailableDaisyChainTap(
  project: PanelProject,
  originId: string,
  originTerminal: string,
  wireType: WireType,
  excludeTargetId: string
): { entityId: string; terminalId: string } | null {
  // BFS across directly wired terminals of the same signal type looking for a pin/terminal with < MAX_WIRES_PER_PORT connections
  const visited = new Set<string>([`${originId}::${originTerminal}`]);
  const queue: Array<{ entityId: string; terminalId: string }> = [
    { entityId: originId, terminalId: originTerminal },
  ];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const w of project.wires) {
      if (w.wireType !== wireType) continue;
      let nextEntity: string | null = null;
      let nextTerm: string | null = null;
      if (w.fromId === cur.entityId && w.fromTerminal === cur.terminalId) {
        nextEntity = w.toId;
        nextTerm = w.toTerminal;
      } else if (w.toId === cur.entityId && w.toTerminal === cur.terminalId) {
        nextEntity = w.fromId;
        nextTerm = w.fromTerminal;
      }
      if (!nextEntity || !nextTerm) continue;
      const key = `${nextEntity}::${nextTerm}`;
      if (visited.has(key)) continue;
      visited.add(key);

      if (nextEntity !== excludeTargetId) {
        const bus = project.busbars.find((b) => b.id === nextEntity);
        if (bus) {
          const pin = allocateBusbarPin(project, bus, true, MAX_WIRES_PER_PORT);
          if (pin) return { entityId: bus.id, terminalId: pin };
        } else if (getTerminalWireCount(project.wires, nextEntity, nextTerm) < MAX_WIRES_PER_PORT) {
          return { entityId: nextEntity, terminalId: nextTerm };
        }
      }

      queue.push({ entityId: nextEntity, terminalId: nextTerm });
    }
  }

  return null;
}

export interface ConnectWireOutcome {
  wiresAdded: WireConnection[];
  createdBusbar?: BusbarBlock;
  reboundViaBusbar?: BusbarBlock;
  tapStrategy: 'direct' | 'busbar-pin' | 'promoted-busbar' | 'daisy-tap' | 'duplicate-skipped';
  note?: string;
}

export function connectWireRespectingBranchLimit(
  project: PanelProject,
  wireInput: Omit<WireConnection, 'id'>,
  options?: { idPrefix?: string; preferredBusbarLabel?: string }
): ConnectWireOutcome {
  const prefix = options?.idPrefix || 'w';
  const makeWireId = () =>
    `${prefix}-${Date.now().toString(36)}-${project.wires.length + 1}-${Math.random().toString(36).slice(2, 5)}`;

  let { fromId, fromTerminal, toId, toTerminal } = wireInput;
  const { wireType, crossSectionMm2, label, routeToNearestDuct, waypoints } = wireInput;
  const routingOverrides: Partial<Pick<WireConnection, 'routeToNearestDuct' | 'waypoints'>> = {
    ...(routeToNearestDuct !== undefined ? { routeToNearestDuct } : {}),
    ...(waypoints && waypoints.length > 0 ? { waypoints } : {}),
  };

  if (fromId === toId && fromTerminal === toTerminal) {
    return { wiresAdded: [], tapStrategy: 'duplicate-skipped' };
  }

  // If either endpoint is a busbar, ensure we treat any wire between that busbar (on any pin) and the same target terminal as a duplicate
  let fromBus = project.busbars.find((b) => b.id === fromId) || null;
  let toBus = project.busbars.find((b) => b.id === toId) || null;

  const endpointPairAlreadyConnected = (
    aId: string,
    aTerm: string,
    bId: string,
    bTerm: string,
    aIsBus: boolean,
    bIsBus: boolean
  ): boolean =>
    project.wires.some((w) => {
      const matchAB =
        w.fromId === aId &&
        (aIsBus || w.fromTerminal === aTerm) &&
        w.toId === bId &&
        (bIsBus || w.toTerminal === bTerm);
      const matchBA =
        w.toId === aId &&
        (aIsBus || w.toTerminal === aTerm) &&
        w.fromId === bId &&
        (bIsBus || w.fromTerminal === bTerm);
      return (matchAB || matchBA) && (!aIsBus && !bIsBus ? true : w.wireType === wireType);
    });

  // Skip exact duplicate connection (and same-busbar-to-same-terminal duplicate across pins)
  const duplicate = endpointPairAlreadyConnected(
    fromId,
    fromTerminal,
    toId,
    toTerminal,
    Boolean(fromBus),
    Boolean(toBus)
  );
  if (duplicate) {
    return { wiresAdded: [], tapStrategy: 'duplicate-skipped' };
  }

  // If either endpoint is already a busbar, ensure we pick an uncrowded pin on that busbar
  if (fromBus && getTerminalWireCount(project.wires, fromId, fromTerminal) >= 1) {
    const cleanPin = allocateBusbarPin(project, fromBus, true, MAX_WIRES_PER_PORT);
    if (cleanPin) {
      fromTerminal = cleanPin;
    } else {
      // Create overflow busbar linked by 1 jumper if original busbar is completely full
      const nextBus = createDistributionBusbar(project, wireType, options?.preferredBusbarLabel);
      if (nextBus) {
        const bridgePinA = allocateBusbarPin(project, fromBus, false, MAX_WIRES_PER_PORT + 1);
        const bridgePinB = allocateBusbarPin(project, nextBus, true, MAX_WIRES_PER_PORT);
        if (bridgePinA && bridgePinB) {
          project.wires.push({
            id: makeWireId(),
            fromId: fromBus.id,
            fromTerminal: bridgePinA,
            toId: nextBus.id,
            toTerminal: bridgePinB,
            wireType,
            crossSectionMm2: Math.max(2.5, crossSectionMm2),
          });
          fromBus = nextBus;
          fromId = nextBus.id;
          fromTerminal = allocateBusbarPin(project, nextBus, true, MAX_WIRES_PER_PORT) || 'pin-1';
        }
      }
    }
  }

  if (toBus && getTerminalWireCount(project.wires, toId, toTerminal) >= 1) {
    const cleanPin = allocateBusbarPin(project, toBus, true, MAX_WIRES_PER_PORT);
    if (cleanPin) {
      toTerminal = cleanPin;
    } else {
      const nextBus = createDistributionBusbar(project, wireType, options?.preferredBusbarLabel);
      if (nextBus) {
        const bridgePinA = allocateBusbarPin(project, toBus, false, MAX_WIRES_PER_PORT + 1);
        const bridgePinB = allocateBusbarPin(project, nextBus, true, MAX_WIRES_PER_PORT);
        if (bridgePinA && bridgePinB) {
          project.wires.push({
            id: makeWireId(),
            fromId: toBus.id,
            fromTerminal: bridgePinA,
            toId: nextBus.id,
            toTerminal: bridgePinB,
            wireType,
            crossSectionMm2: Math.max(2.5, crossSectionMm2),
          });
          toBus = nextBus;
          toId = nextBus.id;
          toTerminal = allocateBusbarPin(project, nextBus, true, MAX_WIRES_PER_PORT) || 'pin-1';
        }
      }
    }
  }

  // If either component endpoint is already feeding a matching signal distribution busbar on that exact port,
  // route new branches straight through that busbar instead of adding extra parallel conductors onto the origin terminal
  if (!fromBus && !toBus) {
    const spec = getSignalBusbarSpec(wireType);
    const findAttachedDistBus = (entityId: string, termId: string): BusbarBlock | null => {
      for (const w of project.wires) {
        if (w.wireType !== wireType) continue;
        const otherId =
          w.fromId === entityId && w.fromTerminal === termId
            ? w.toId
            : w.toId === entityId && w.toTerminal === termId
            ? w.fromId
            : null;
        if (!otherId) continue;
        const canonicalSpec = normalizeBusbarKind(spec.kind, spec.label);
        const bus = project.busbars.find(
          (b) =>
            b.id === otherId &&
            normalizeBusbarKind(b.kind, b.label) === canonicalSpec &&
            (!isPhaseBusbarKind(b.kind) ||
              b.id.startsWith('bus-dist-') ||
              b.label.startsWith(spec.label))
        );
        if (bus) return bus;
      }
      return null;
    };

    const fromAttachedBus = findAttachedDistBus(fromId, fromTerminal);
    if (fromAttachedBus) {
      if (endpointPairAlreadyConnected(fromAttachedBus.id, 'pin-0', toId, toTerminal, true, false)) {
        return { wiresAdded: [], tapStrategy: 'duplicate-skipped' };
      }
      const pin = allocateBusbarPin(project, fromAttachedBus, true, MAX_WIRES_PER_PORT);
      if (pin) {
        const created: WireConnection = {
          id: makeWireId(),
          fromId: fromAttachedBus.id,
          fromTerminal: pin,
          toId,
          toTerminal,
          wireType,
          crossSectionMm2,
          label,
          ...routingOverrides,
        };
        project.wires.push(created);
        return {
          wiresAdded: [created],
          reboundViaBusbar: fromAttachedBus,
          tapStrategy: 'busbar-pin',
          note: `Routed branch via ${fromAttachedBus.label} busbar (${pin}) to keep feeder terminal clean.`,
        };
      }
    }

    const toAttachedBus = findAttachedDistBus(toId, toTerminal);
    if (toAttachedBus) {
      if (endpointPairAlreadyConnected(fromId, fromTerminal, toAttachedBus.id, 'pin-0', false, true)) {
        return { wiresAdded: [], tapStrategy: 'duplicate-skipped' };
      }
      const pin = allocateBusbarPin(project, toAttachedBus, true, MAX_WIRES_PER_PORT);
      if (pin) {
        const created: WireConnection = {
          id: makeWireId(),
          fromId,
          fromTerminal,
          toId: toAttachedBus.id,
          toTerminal: pin,
          wireType,
          crossSectionMm2,
          label,
          ...routingOverrides,
        };
        project.wires.push(created);
        return {
          wiresAdded: [created],
          reboundViaBusbar: toAttachedBus,
          tapStrategy: 'busbar-pin',
          note: `Routed branch via ${toAttachedBus.label} busbar (${pin}) to keep feeder terminal clean.`,
        };
      }
    }
  }

  const fromCount = fromBus ? 0 : getTerminalWireCount(project.wires, fromId, fromTerminal);
  const toCount = toBus ? 0 : getTerminalWireCount(project.wires, toId, toTerminal);

  // Direct point-to-point wire is valid if BOTH component ports will remain <= MAX_WIRES_PER_PORT (2)
  if (fromCount < MAX_WIRES_PER_PORT && toCount < MAX_WIRES_PER_PORT) {
    const created: WireConnection = {
      id: makeWireId(),
      fromId,
      fromTerminal,
      toId,
      toTerminal,
      wireType,
      crossSectionMm2,
      label,
      ...routingOverrides,
    };
    project.wires.push(created);
    return {
      wiresAdded: [created],
      tapStrategy: fromBus || toBus ? 'busbar-pin' : 'direct',
      reboundViaBusbar: fromBus || toBus || undefined,
    };
  }

  // At least one component port has >= 2 wires already -> branch via a matching distribution busbar!
  const overloadedIsFrom = fromCount >= MAX_WIRES_PER_PORT;
  const hubId = overloadedIsFrom ? fromId : toId;
  const hubTerminal = overloadedIsFrom ? fromTerminal : toTerminal;
  const leafId = overloadedIsFrom ? toId : fromId;
  const leafTerminal = overloadedIsFrom ? toTerminal : fromTerminal;

  // 1. Check if hub is already connected to a busbar on that port
  const attachedBusIds = new Set<string>();
  for (const w of project.wires) {
    if (w.fromId === hubId && w.fromTerminal === hubTerminal) {
      if (project.busbars.some((b) => b.id === w.toId)) attachedBusIds.add(w.toId);
    }
    if (w.toId === hubId && w.toTerminal === hubTerminal) {
      if (project.busbars.some((b) => b.id === w.fromId)) attachedBusIds.add(w.fromId);
    }
  }

  for (const bId of attachedBusIds) {
    const existingBus = project.busbars.find((b) => b.id === bId);
    if (!existingBus) continue;
    const freePin = allocateBusbarPin(project, existingBus, true, MAX_WIRES_PER_PORT);
    if (freePin) {
      const created: WireConnection = {
        id: makeWireId(),
        fromId: overloadedIsFrom ? existingBus.id : leafId,
        fromTerminal: overloadedIsFrom ? freePin : leafTerminal,
        toId: overloadedIsFrom ? leafId : existingBus.id,
        toTerminal: overloadedIsFrom ? leafTerminal : freePin,
        wireType,
        crossSectionMm2,
        label,
        ...routingOverrides,
      };
      project.wires.push(created);
      return {
        wiresAdded: [created],
        reboundViaBusbar: existingBus,
        tapStrategy: 'busbar-pin',
        note: `Port "${hubTerminal}" already has 2 branches — tapped ${existingBus.label} (${freePin}) instead.`,
      };
    }
  }

  // 2. Find an empty matching busbar or create a brand-new distribution busbar for this signal,
  //    then promote the hub's existing outgoing wires cleanly onto that busbar!
  const beforeBusCount = project.busbars.length;
  const distBus =
    findMatchingExistingBusbar(project, wireType, hubId, hubTerminal) ||
    createDistributionBusbar(project, wireType, options?.preferredBusbarLabel);

  if (distBus) {
    const createdNew = project.busbars.length > beforeBusCount;
    const alreadyFed = busbarFeedsOrBelongsToOrigin(project, distBus, hubId, hubTerminal);

    // Move existing point-to-point wires on hubTerminal onto distBus pins so hubTerminal drops to 1 feeder wire
    if (!alreadyFed) {
      for (const w of project.wires) {
        if (w.wireType !== wireType) continue;
        if (w.fromId === hubId && w.fromTerminal === hubTerminal) {
          const movedPin = allocateBusbarPin(project, distBus, true, MAX_WIRES_PER_PORT);
          if (movedPin) {
            w.fromId = distBus.id;
            w.fromTerminal = movedPin;
          }
        } else if (w.toId === hubId && w.toTerminal === hubTerminal) {
          const movedPin = allocateBusbarPin(project, distBus, true, MAX_WIRES_PER_PORT);
          if (movedPin) {
            w.toId = distBus.id;
            w.toTerminal = movedPin;
          }
        }
      }

      const feederPin = allocateBusbarPin(project, distBus, true, MAX_WIRES_PER_PORT) || 'pin-0';
      const feederWire: WireConnection = {
        id: makeWireId(),
        fromId: hubId,
        fromTerminal: hubTerminal,
        toId: distBus.id,
        toTerminal: feederPin,
        wireType,
        crossSectionMm2: Math.max(2.5, crossSectionMm2),
      };
      project.wires.push(feederWire);
    }

    const leafPin = allocateBusbarPin(project, distBus, true, MAX_WIRES_PER_PORT);
    if (leafPin) {
      const leafWire: WireConnection = {
        id: makeWireId(),
        fromId: overloadedIsFrom ? distBus.id : leafId,
        fromTerminal: overloadedIsFrom ? leafPin : leafTerminal,
        toId: overloadedIsFrom ? leafId : distBus.id,
        toTerminal: overloadedIsFrom ? leafTerminal : leafPin,
        wireType,
        crossSectionMm2,
        label,
        ...routingOverrides,
      };
      project.wires.push(leafWire);
      return {
        wiresAdded: [leafWire],
        createdBusbar: createdNew ? distBus : undefined,
        reboundViaBusbar: distBus,
        tapStrategy: 'promoted-busbar',
        note: `${createdNew ? `Created ${distBus.label} busbar` : `Used ${distBus.label} busbar`} to avoid >2 stacked wires on one port.`,
      };
    }
  }

  // 3. Fallback: tap from a connected sibling pin in the same electrical signal that still has < 2 wires ("dibawah tiga")
  const daisy = findAvailableDaisyChainTap(project, hubId, hubTerminal, wireType, leafId);
  if (daisy) {
    const created: WireConnection = {
      id: makeWireId(),
      fromId: overloadedIsFrom ? daisy.entityId : leafId,
      fromTerminal: overloadedIsFrom ? daisy.terminalId : leafTerminal,
      toId: overloadedIsFrom ? leafId : daisy.entityId,
      toTerminal: overloadedIsFrom ? leafTerminal : daisy.terminalId,
      wireType,
      crossSectionMm2,
      label,
      ...routingOverrides,
    };
    project.wires.push(created);
    return {
      wiresAdded: [created],
      tapStrategy: 'daisy-tap',
      note: `Tapped spare downstream terminal (${daisy.terminalId}) with < 2 wires to avoid stacking > 2 wires on one port.`,
    };
  }

  // Last resort if panel is physically too tight for another busbar AND no spare sibling pin exists
  const fallback: WireConnection = {
    id: makeWireId(),
    fromId,
    fromTerminal,
    toId,
    toTerminal,
    wireType,
    crossSectionMm2,
    label,
    ...routingOverrides,
  };
  project.wires.push(fallback);
  return {
    wiresAdded: [fallback],
    tapStrategy: 'direct',
    note: 'Connected directly because enclosure had no spare busbar placement room.',
  };
}
