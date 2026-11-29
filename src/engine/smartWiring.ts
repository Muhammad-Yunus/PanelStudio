import {
  findOptimalNewBusbarPlacement,
  isBusbarPositionValid,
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
      return { kind: 'DC24_PLUS', label: preferredLabel || '+24V', color: 'red' };
    case 'DC0':
      return { kind: 'DC24_MINUS', label: preferredLabel || '0V', color: 'slate' };
    case 'L2':
      return { kind: 'L', label: preferredLabel || 'L2', color: 'slate' };
    case 'L3':
      return { kind: 'L', label: preferredLabel || 'L3', color: 'slate' };
    case 'SIGNAL':
      return { kind: 'L', label: preferredLabel || 'COM', color: 'amber' };
    case 'L1':
    default:
      return { kind: 'L', label: preferredLabel || 'L1', color: 'amber' };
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
  const sameKindCount = project.busbars.filter((b) => b.kind === spec.kind).length;
  const label =
    spec.kind === 'L' && project.busbars.some((b) => b.kind === 'L' && b.label === spec.label)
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

  // 1. Busbar already connected directly to this exact origin port
  if (originEntityId && originTerminalId) {
    const direct = project.busbars.find(
      (b) =>
        b.kind === spec.kind &&
        busbarFeedsOrBelongsToOrigin(project, b, originEntityId, originTerminalId)
    );
    if (direct) return direct;
  }

  // 2. For global shared busbars (N, PE, +24V, 0V), reuse matching block that still has room
  if (spec.kind !== 'L') {
    const shared = project.busbars.find((b) => b.kind === spec.kind);
    if (shared) return shared;
  }

  // 3. For phase/signal busbars, only reuse an unused empty matching block so separate breaker groups never short together
  const emptyMatching = project.busbars.find(
    (b) => b.kind === spec.kind && b.label.startsWith(spec.label) && isBusbarCompletelyEmpty(project, b)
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
  const { wireType, crossSectionMm2, label } = wireInput;

  // Skip exact duplicate connection
  const duplicate = project.wires.some(
    (w) =>
      (w.fromId === fromId &&
        w.fromTerminal === fromTerminal &&
        w.toId === toId &&
        w.toTerminal === toTerminal) ||
      (w.fromId === toId &&
        w.fromTerminal === toTerminal &&
        w.toId === fromId &&
        w.toTerminal === fromTerminal)
  );
  if (duplicate) {
    return { wiresAdded: [], tapStrategy: 'duplicate-skipped' };
  }

  // If either endpoint is already a busbar, ensure we pick an uncrowded pin on that busbar
  let fromBus = project.busbars.find((b) => b.id === fromId) || null;
  let toBus = project.busbars.find((b) => b.id === toId) || null;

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
  };
  project.wires.push(fallback);
  return {
    wiresAdded: [fallback],
    tapStrategy: 'direct',
    note: 'Connected directly because enclosure had no spare busbar placement room.',
  };
}
