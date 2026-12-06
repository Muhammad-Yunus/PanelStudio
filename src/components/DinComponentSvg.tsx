import React from 'react';
import { BRAND_META } from '../data/catalog.ts';
import { getComponentHeightPx } from '../engine/antiOverlap.ts';
import { getTerminalLocalCoords } from '../engine/electricalSolver.ts';
import type {
  CatalogItem,
  ComponentElectricalState,
  PanelComponent,
  TerminalDef,
} from '../types/panel.ts';

export const MOD_WIDTH = 52; // px per 1 DIN module (18mm)
export const DEVICE_HEIGHT = 152; // px total height of standard DIN device

interface DinComponentSvgProps {
  component: PanelComponent;
  terminals: TerminalDef[];
  elecState?: ComponentElectricalState;
  selected: boolean;
  showIkOverlay: boolean;
  wiringActive: boolean;
  hoveredTerminalKey: string | null;
  activeWireStartKey: string | null;
  onSelect: (e: React.MouseEvent) => void;
  onToggleBreaker: (e: React.MouseEvent) => void;
  onTestRcd: (e: React.MouseEvent) => void;
  onTerminalClick: (terminal: TerminalDef, e: React.MouseEvent) => void;
  onTerminalHover: (terminal: TerminalDef | null) => void;
  onDragStart: (e: React.PointerEvent) => void;
}

function ScrewTerminal({
  cx,
  cy,
  label,
  role,
  side,
  hasTwoTier,
  density,
  darkHousing,
  energized,
  faulted,
  isHovered,
  isWireStart,
  wiringActive,
  onClick,
  onEnter,
  onLeave,
}: {
  cx: number;
  cy: number;
  label: string;
  role: string;
  side: 'top' | 'bottom';
  hasTwoTier: boolean;
  density: 'standard' | 'compact' | 'dense';
  darkHousing?: boolean;
  energized: boolean;
  faulted: boolean;
  isHovered: boolean;
  isWireStart: boolean;
  wiringActive: boolean;
  onClick: (e: React.MouseEvent) => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const outerR =
    density === 'dense'
      ? 3.5
      : hasTwoTier
      ? 4.3
      : density === 'compact'
      ? 5.4
      : 6.9;
  const innerR = outerR * 0.69;
  const cross = outerR * 0.37;

  const labelY =
    side === 'top'
      ? hasTwoTier
        ? cy + outerR + 5.2
        : cy + outerR + 7.1
      : hasTwoTier
      ? cy - outerR - 2.1
      : cy - outerR - 2.8;

  const fontSize =
    density === 'dense'
      ? label.length >= 4
        ? '3.8'
        : '4.3'
      : hasTwoTier
      ? label.length >= 4
        ? '4.4'
        : '5.1'
      : density === 'compact'
      ? '5.9'
      : '6.8';

  return (
    <g
      className="cursor-crosshair"
      onClick={onClick}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <title>{`${label} (${role})`}</title>

      {/* Outer recessed plastic well */}
      <circle
        cx={cx}
        cy={cy}
        r={outerR}
        fill={darkHousing ? '#475569' : '#CBD5E1'}
        stroke={isWireStart ? '#2563EB' : isHovered ? '#3B82F6' : faulted ? '#EF4444' : darkHousing ? '#64748B' : '#94A3B8'}
        strokeWidth={isWireStart || isHovered ? 1.8 : 0.9}
      />

      {/* Metallic screw head */}
      <circle cx={cx} cy={cy} r={innerR} fill="url(#screwGrad)" stroke="#64748B" strokeWidth={0.6} />

      {/* Pozidriv cross slot */}
      <path
        d={`M${cx - cross} ${cy} H${cx + cross} M${cx} ${cy - cross} V${cy + cross}`}
        stroke="#475569"
        strokeWidth={density === 'dense' ? 0.85 : hasTwoTier ? 0.95 : 1.15}
        strokeLinecap="round"
      />

      {/* Live energized / wiring highlight ring */}
      {(wiringActive || isHovered || isWireStart || energized) && (
        <circle
          cx={cx}
          cy={cy}
          r={outerR + 1.5}
          fill="none"
          stroke={
            isWireStart
              ? '#2563EB'
              : isHovered
              ? '#60A5FA'
              : faulted
              ? '#EF4444'
              : energized
              ? 'rgba(34,197,94,0.45)'
              : 'rgba(59,130,246,0.28)'
          }
          strokeWidth={isWireStart || isHovered ? 1.6 : 0.9}
          strokeDasharray={wiringActive && !isHovered && !isWireStart ? '2 2' : undefined}
        />
      )}

      {/* Terminal label inside hood */}
      <text
        x={cx}
        y={labelY}
        textAnchor="middle"
        fontSize={fontSize}
        fontWeight="700"
        fill={darkHousing ? '#CBD5E1' : '#475569'}
        className="select-none font-mono-tabular pointer-events-none"
      >
        {label}
      </text>
    </g>
  );
}

function BreakerToggleLever({
  x,
  y,
  w,
  isOn,
  tripped,
  handleColor = '#1E293B',
  handleStroke = '#0F172A',
  accentStyle = 'standard',
  onClick,
}: {
  x: number;
  y: number;
  w: number;
  isOn: boolean;
  tripped: boolean;
  handleColor?: string;
  handleStroke?: string;
  accentStyle?: 'standard' | 'abb' | 'siemens' | 'hager';
  onClick: (e: React.MouseEvent) => void;
}) {
  const closed = isOn && !tripped;
  return (
    <g onClick={onClick} className="cursor-pointer">
      {/* Status indicator window above lever */}
      <rect
        x={x + w / 2 - 9}
        y={y - 10}
        width={18}
        height={5.8}
        rx={1.5}
        fill={tripped ? '#F59E0B' : closed ? '#DC2626' : '#16A34A'}
        stroke="#475569"
        strokeWidth={0.6}
      />
      <text
        x={x + w / 2}
        y={y - 5.4}
        textAnchor="middle"
        fontSize="4.6"
        fontWeight="800"
        fill="#FFFFFF"
        className="select-none font-mono-tabular"
      >
        {tripped ? 'TRIP' : closed ? 'I' : 'O'}
      </text>
      {/* Recessed pocket */}
      <rect
        x={x + 3}
        y={y - 2}
        width={w - 6}
        height={24}
        rx={2.5}
        fill={accentStyle === 'siemens' ? '#D1D5DB' : '#CBD5E1'}
        stroke="#94A3B8"
        strokeWidth={0.7}
      />
      {/* Sculpted dolly handle */}
      <rect
        x={x + 5}
        y={closed ? y : y + 10}
        width={w - 10}
        height={11}
        rx={2}
        fill={handleColor}
        stroke={handleStroke}
        strokeWidth={0.8}
      />
      {/* Grip ridge */}
      <line
        x1={x + 8}
        y1={closed ? y + 5.5 : y + 15.5}
        x2={x + w - 8}
        y2={closed ? y + 5.5 : y + 15.5}
        stroke={handleColor === '#DC2626' ? '#FCA5A5' : accentStyle === 'abb' ? '#60A5FA' : '#64748B'}
        strokeWidth={1.2}
      />
    </g>
  );
}

/** Small slotted rotary potentiometer dial used on ABB/Omron/Zelio/Siemens monitoring relays */
function RotaryDial({
  cx,
  cy,
  r,
  angleDeg = -35,
  ringColor = '#64748B',
  dialColor = '#E2E8F0',
  slotColor = '#0F172A',
  label,
  subText,
}: {
  cx: number;
  cy: number;
  r: number;
  angleDeg?: number;
  ringColor?: string;
  dialColor?: string;
  slotColor?: string;
  label?: string;
  subText?: string;
}) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r + 1.8} fill="#FFFFFF" stroke={ringColor} strokeWidth={0.7} strokeDasharray="1.5 1.8" />
      <circle cx={cx} cy={cy} r={r} fill={dialColor} stroke="#475569" strokeWidth={0.8} />
      <g transform={`rotate(${angleDeg} ${cx} ${cy})`}>
        <line x1={cx} y1={cy - r + 1.5} x2={cx} y2={cy + r - 1.5} stroke={slotColor} strokeWidth={1.5} strokeLinecap="round" />
        <polygon points={`${cx},${cy - r + 1} ${cx - 1.7},${cy - r + 4} ${cx + 1.7},${cy - r + 4}`} fill="#DC2626" />
      </g>
      {label && (
        <text x={cx} y={cy - r - 3.2} textAnchor="middle" fontSize="4.6" fontWeight="700" fill="#334155" className="select-none">
          {label}
        </text>
      )}
      {subText && (
        <text x={cx} y={cy + r + 6} textAnchor="middle" fontSize="4.5" fontWeight="600" fill="#475569" className="select-none font-mono-tabular">
          {subText}
        </text>
      )}
    </g>
  );
}

export const DinComponentSvg: React.FC<DinComponentSvgProps> = ({
  component,
  terminals,
  elecState,
  selected,
  showIkOverlay,
  wiringActive,
  hoveredTerminalKey,
  activeWireStartKey,
  onSelect,
  onToggleBreaker,
  onTestRcd,
  onTerminalClick,
  onTerminalHover,
  onDragStart,
}) => {
  const w = component.modules * MOD_WIDTH;
  const h = getComponentHeightPx(component);
  const brandMeta = BRAND_META[component.brand];
  const isClosed = component.isOn && !component.tripped;
  const isEnergized = elecState?.energized ?? false;
  const isMccbNsx =
    component.catalogId === 'cat-mcb-schneider-nsx250n' ||
    component.series?.includes('NSX250');

  const isActi9Family =
    !isMccbNsx &&
    component.brand === 'schneider' &&
    (component.series?.includes('Acti9') ||
      component.series?.includes('Resi9') ||
      component.catalogId === 'cat-mcb-schneider' ||
      component.catalogId === 'cat-mcb-schneider-3p' ||
      component.catalogId === 'cat-rcd-schneider' ||
      component.catalogId === 'cat-contactor-schneider' ||
      component.catalogId === 'cat-changeover-schneider' ||
      component.catalogId === 'cat-meter-iem2050' ||
      component.catalogId === 'cat-meter-schneider' ||
      component.catalogId === 'cat-service-socket');

  const hasTopTerms = terminals.some((t) => t.side === 'top');
  const hasBotTerms = terminals.some((t) => t.side === 'bottom');
  const hasTwoTierTop = terminals.some((t) => t.side === 'top' && t.tier === 1);
  const hasTwoTierBot = terminals.some((t) => t.side === 'bottom' && t.tier === 1);

  const topShoulderY = !hasTopTerms ? 8 : hasTwoTierTop ? 36 : 26.5;
  const botShoulderY = !hasBotTerms ? h - 8 : h - (hasTwoTierBot ? 36 : 26.5);
  const bodyTop = topShoulderY + 4;
  const bodyBot = botShoulderY - 4;
  const bodyH = Math.max(40, bodyBot - bodyTop);
  const midY = (bodyTop + bodyBot) / 2;

  // 1. Blanking plate special render
  if (component.type === 'BLANKING_PLATE') {
    return (
      <g
        onClick={onSelect}
        onPointerDown={onDragStart}
        className="cursor-grab active:cursor-grabbing"
      >
        <defs>
          <pattern id={`hatch-${component.id}`} width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="8" stroke="#CBD5E1" strokeWidth="2.5" />
          </pattern>
        </defs>
        <rect
          x={1}
          y={0}
          width={w - 2}
          height={h}
          rx={3}
          fill="#E2E8F0"
          stroke={selected ? '#2563EB' : '#94A3B8'}
          strokeWidth={selected ? 2 : 1}
        />
        <rect x={4} y={4} width={w - 8} height={h - 8} rx={2} fill={`url(#hatch-${component.id})`} opacity={0.85} />
      </g>
    );
  }

  // 2. Door-Mounted 22mm Circular Pilot Lamp (Schneider Harmony XB4)
  if (component.type === 'INDICATOR' || component.mountType === 'panel_door') {
    const cx = 27;
    const cy = 27;
    const lampColor =
      component.indicatorColor === 'red'
        ? { lit: '#EF4444', dark: '#991B1B', rim: '#FCA5A5', glow: 'rgba(239,68,68,0.45)' }
        : component.indicatorColor === 'amber'
        ? { lit: '#F59E0B', dark: '#B45309', rim: '#FDE68A', glow: 'rgba(245,158,11,0.45)' }
        : component.indicatorColor === 'blue'
        ? { lit: '#3B82F6', dark: '#1D4ED8', rim: '#BFDBFE', glow: 'rgba(59,130,246,0.45)' }
        : { lit: '#22C55E', dark: '#15803D', rim: '#BBF7D0', glow: 'rgba(34,197,94,0.45)' };
    const litNow = isClosed && isEnergized;

    return (
      <g
        onClick={onSelect}
        onPointerDown={onDragStart}
        className="cursor-grab active:cursor-grabbing"
      >
        <defs>
          <radialGradient id={`pilot-lens-${component.id}`} cx="38%" cy="32%" r="65%">
            <stop offset="0%" stopColor={litNow ? '#FFFFFF' : '#CBD5E1'} stopOpacity={litNow ? 0.92 : 0.4} />
            <stop offset="35%" stopColor={litNow ? lampColor.lit : lampColor.dark} />
            <stop offset="100%" stopColor={litNow ? lampColor.dark : '#334155'} />
          </radialGradient>
          <linearGradient id={`pilot-bezel-${component.id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="45%" stopColor="#94A3B8" />
            <stop offset="100%" stopColor="#475569" />
          </linearGradient>
        </defs>

        <rect
          x={9}
          y={1.5}
          width={36}
          height={51}
          rx={5}
          fill="#334155"
          stroke="#1E293B"
          strokeWidth={0.8}
          opacity={0.92}
        />

        {litNow && (
          <circle cx={cx} cy={cy} r={24} fill={lampColor.glow} className="pointer-events-none" />
        )}
        {selected && (
          <circle
            cx={cx}
            cy={cy}
            r={23.5}
            fill="none"
            stroke="#2563EB"
            strokeWidth={2}
            strokeDasharray="3.5 2.5"
          />
        )}

        <circle
          cx={cx}
          cy={cy}
          r={19.5}
          fill={`url(#pilot-bezel-${component.id})`}
          stroke="#334155"
          strokeWidth={1}
        />
        <circle cx={cx} cy={cy} r={16.5} fill="#1E293B" stroke="#0F172A" strokeWidth={0.8} />

        <circle
          cx={cx}
          cy={cy}
          r={14}
          fill={`url(#pilot-lens-${component.id})`}
          stroke={litNow ? lampColor.rim : '#475569'}
          strokeWidth={0.9}
        />
        <circle
          cx={cx}
          cy={cy}
          r={9.5}
          fill="none"
          stroke={litNow ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.16)'}
          strokeWidth={0.7}
        />
        <circle
          cx={cx}
          cy={cy}
          r={5}
          fill="none"
          stroke={litNow ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.14)'}
          strokeWidth={0.6}
        />
        <ellipse
          cx={cx - 4.5}
          cy={cy - 5}
          rx={4.5}
          ry={2.3}
          transform={`rotate(-28 ${cx - 4.5} ${cy - 5})`}
          fill="#FFFFFF"
          opacity={litNow ? 0.72 : 0.35}
        />

        {terminals.map((term) => {
          const { cx: tx, cy: ty, hasTwoTier } = getTerminalLocalCoords(term, terminals, h, MOD_WIDTH);
          const tState = elecState?.terminals[term.id];
          const key = `${component.id}::${term.id}`;
          return (
            <ScrewTerminal
              key={term.id}
              cx={tx}
              cy={ty}
              label={term.label}
              role={term.role}
              side={term.side}
              hasTwoTier={hasTwoTier}
              density="compact"
              darkHousing
              energized={tState?.energized ?? false}
              faulted={tState?.faulted ?? false}
              isHovered={hoveredTerminalKey === key}
              isWireStart={activeWireStartKey === key}
              wiringActive={wiringActive}
              onClick={(e) => onTerminalClick(term, e)}
              onEnter={() => onTerminalHover(term)}
              onLeave={() => onTerminalHover(null)}
            />
          );
        })}

        <rect x={4} y={56} width={46} height={13} rx={2} fill="#0F172A" stroke="#475569" strokeWidth={0.6} />
        <text
          x={cx}
          y={65}
          textAnchor="middle"
          fontSize="6.8"
          fontWeight="700"
          fill="#F8FAFC"
          className="select-none"
        >
          {component.name.length > 10 ? component.name.slice(0, 10) + '…' : component.name}
        </text>
      </g>
    );
  }

  // 3. Dedicated Schneider ComPacT NSX250N 3P MCCB Render (105x161mm scaled to 208x322px, Backplate Bolted)
  if (isMccbNsx) {
    const sx = w / 208;
    const sy = h / 322;
    const toggleY = component.tripped ? 88 : isClosed ? 63 : 112;
    const thermalImA = Math.round(component.ratingA * 10);

    return (
      <g
        onClick={onSelect}
        onPointerDown={onDragStart}
        className="cursor-grab active:cursor-grabbing"
      >
        <g transform={`scale(${sx}, ${sy})`}>
          {[
            { x: -6, y: 12 },
            { x: 204, y: 12 },
            { x: -6, y: 294 },
            { x: 204, y: 294 },
          ].map((lug, idx) => (
            <g key={idx}>
              <rect x={lug.x} y={lug.y} width={10} height={16} rx={2} fill="#64748B" stroke="#334155" strokeWidth={0.8} />
              <circle cx={lug.x + 5} cy={lug.y + 8} r={3.1} fill="#E2E8F0" stroke="#334155" strokeWidth={0.7} />
              <line x1={lug.x + 3} y1={lug.y + 8} x2={lug.x + 7} y2={lug.y + 8} stroke="#475569" strokeWidth={0.8} />
            </g>
          ))}
          <rect x={2} y={3} width={204} height={321} rx={5} fill="rgba(15, 23, 42, 0.22)" />
          <rect
            x={1}
            y={0}
            width={206}
            height={322}
            rx={5}
            fill="#323E4D"
            stroke={selected ? '#2563EB' : component.tripped ? '#DC2626' : '#1E293B'}
            strokeWidth={selected ? 2.4 : component.tripped ? 2 : 1.2}
          />
          <rect x={4} y={2} width={200} height={38} rx={3} fill="#25303C" />
          <rect x={4} y={282} width={200} height={38} rx={3} fill="#25303C" />
          <rect x={67} y={1} width={4} height={37} rx={1} fill="#3F4D5E" stroke="#1E293B" strokeWidth={0.6} />
          <rect x={137} y={1} width={4} height={37} rx={1} fill="#3F4D5E" stroke="#1E293B" strokeWidth={0.6} />
          <rect x={67} y={284} width={4} height={37} rx={1} fill="#3F4D5E" stroke="#1E293B" strokeWidth={0.6} />
          <rect x={137} y={284} width={4} height={37} rx={1} fill="#3F4D5E" stroke="#1E293B" strokeWidth={0.6} />

          <rect x={122} y={4} width={26} height={11} rx={1.5} fill="#3D4A5B" />
          <text x={135} y={12} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#CBD5E1">
            250N
          </text>
          <circle cx={10} cy={8} r={3.2} fill="#CBD5E1" stroke="#475569" strokeWidth={0.6} />
          <circle cx={136} cy={27} r={3.6} fill="#E2E8F0" stroke="#475569" strokeWidth={0.6} />
          <circle cx={72} cy={295} r={3.6} fill="#E2E8F0" stroke="#475569" strokeWidth={0.6} />

          <line x1={2} y1={41} x2={206} y2={41} stroke="#1E293B" strokeWidth={1.2} />
          <line x1={2} y1={281} x2={206} y2={281} stroke="#1E293B" strokeWidth={1.2} />

          <rect
            x={10}
            y={46}
            width={188}
            height={176}
            rx={4}
            fill="#3B4756"
            stroke="#222C38"
            strokeWidth={1}
          />
          <circle cx={14} cy={132} r={3.3} fill="#1E293B" stroke="#64748B" strokeWidth={0.6} />
          <circle cx={194} cy={132} r={3.3} fill="#1E293B" stroke="#64748B" strokeWidth={0.6} />

          <g className="select-none">
            <text x={22} y={64} fontSize="10.5" fontWeight="800" fill="#FFFFFF">
              Schneider
            </text>
            <rect x={22} y={67.5} width={26} height={7} rx={2} fill="#16A34A" />
            <text x={51} y={73.5} fontSize="7.2" fontWeight="700" fill="#86EFAC">
              Electric
            </text>
            <text x={22} y={85} fontSize="6.5" fontWeight="600" fill="#CBD5E1">
              Compact
            </text>
            <text x={22} y={96} fontSize="9.5" fontWeight="800" fill="#FFFFFF">
              NSX250N
            </text>
            <text x={22} y={106} fontSize="5.8" fontWeight="600" fill="#E2E8F0" className="font-mono-tabular">
              Ui 800V   Uimp 8kV
            </text>
            <line x1={22} y1={109} x2={96} y2={109} stroke="#94A3B8" strokeWidth={0.5} />
            <text x={22} y={116.5} fontSize="5.3" fontWeight="700" fill="#CBD5E1" className="font-mono-tabular">
              Ue(V)    Icu(kA) Ics
            </text>
            <line x1={22} y1={119} x2={96} y2={119} stroke="#94A3B8" strokeWidth={0.5} />
            {[
              ['240', '~', '90', '90'],
              ['415', '~', '50', '50'],
              ['440', '~', '50', '50'],
              ['500', '~', '36', '36'],
              ['690', '~', '10', '10'],
            ].map(([ue, ac, icu, ics], idx) => {
              const ry = 127 + idx * 8.2;
              return (
                <text key={ue} x={22} y={ry} fontSize="5.6" fill="#E2E8F0" className="font-mono-tabular">
                  {`${ue}   ${ac}   ${icu}   ${ics}`}
                </text>
              );
            })}
            <line x1={22} y1={165} x2={96} y2={165} stroke="#94A3B8" strokeWidth={0.5} />
            <text x={22} y={173} fontSize="5.4" fontWeight="600" fill="#CBD5E1">
              50/60Hz       cat A
            </text>
            <path d="M 45 181 H 54 L 62 177 M 63 181 H 72" stroke="#FFFFFF" strokeWidth={0.9} fill="none" />
            <circle cx={59} cy={179} r={1.2} fill="#FFFFFF" />
            <line x1={22} y1={186} x2={96} y2={186} stroke="#94A3B8" strokeWidth={0.5} />
            <text x={22} y={194.5} fontSize="6.4" fontWeight="800" fill="#FFFFFF">
              IEC / EN 60947-2
            </text>
            <text x={22} y={204} fontSize="5.3" fill="#CBD5E1" className="font-mono-tabular">
              240V ~ 90kA · 415V ~ 50kA
            </text>
          </g>

          <g onClick={onToggleBreaker} className="cursor-pointer">
            <title>Click to toggle NSX250N ON / OFF</title>
            <rect
              x={106}
              y={56}
              width={42}
              height={118}
              rx={3}
              fill="#0F172A"
              stroke="#1E293B"
              strokeWidth={1.2}
            />
            <rect
              x={152}
              y={104}
              width={18}
              height={14}
              rx={2}
              fill={component.tripped ? '#F59E0B' : isClosed ? '#DC2626' : '#16A34A'}
              stroke="#1E293B"
              strokeWidth={0.7}
            />
            <text x={161} y={114} textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#FFFFFF">
              {component.tripped ? 'T' : isClosed ? 'I' : 'O'}
            </text>

            <rect
              x={111}
              y={toggleY}
              width={32}
              height={54}
              rx={3}
              fill="#1E293B"
              stroke="#475569"
              strokeWidth={0.9}
            />
            <circle cx={127} cy={toggleY + 11} r={3.5} fill="#0F172A" stroke="#64748B" strokeWidth={0.6} />
            <path
              d={`M ${125} ${toggleY + 11} H ${129} M ${127} ${toggleY + 9} V ${toggleY + 13}`}
              stroke="#94A3B8"
              strokeWidth={0.7}
            />
            <line
              x1={115}
              y1={toggleY + 30}
              x2={139}
              y2={toggleY + 30}
              stroke="#475569"
              strokeWidth={1.5}
            />
          </g>

          <g onClick={onTestRcd} className="cursor-pointer">
            <title>Push to trip test</title>
            <circle cx={112} cy={199} r={9.5} fill="#EA580C" stroke="#9A3412" strokeWidth={1} />
            <text x={112} y={201.5} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#FFFFFF" className="select-none">
              Trip
            </text>
          </g>

          <rect x={129} y={192} width={48} height={14} rx={7} fill="#F8FAFC" stroke="#64748B" strokeWidth={0.8} />
          <text x={153} y={201.5} textAnchor="middle" fontSize="7" fontWeight="700" fill="#0F172A" className="font-mono-tabular select-none">
            {component.ratingA}A
          </text>

          <rect x={10} y={227} width={188} height={48} rx={2.5} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.9} />
          <line x1={90} y1={230} x2={90} y2={272} stroke="#94A3B8" strokeWidth={0.7} />
          <line x1={146} y1={230} x2={146} y2={272} stroke="#94A3B8" strokeWidth={0.7} />

          <text x={22} y={240} fontSize="7" fontWeight="700" fill="#334155">
            Ir
          </text>
          <circle cx={60} cy={251} r={11} fill="#2563EB" stroke="#1D4ED8" strokeWidth={0.9} />
          <circle cx={60} cy={251} r={6.5} fill="#3B82F6" />
          <line x1={60} y1={245} x2={60} y2={256} stroke="#FFFFFF" strokeWidth={1.6} strokeLinecap="round" />
          <text x={60} y={271} textAnchor="middle" fontSize="6" fontWeight="700" fill="#334155">
            A
          </text>

          <text x={96} y={240} fontSize="6.5" fontWeight="700" fill="#334155">
            Im
          </text>
          <text x={118} y={248} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#1E293B" className="font-mono-tabular">
            {thermalImA}A
          </text>
          <text x={169} y={243} textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#0F172A">
            TM 250 D
          </text>
          <text x={169} y={253} textAnchor="middle" fontSize="6" fontWeight="600" fill="#334155" className="font-mono-tabular">
            {component.ratingA}A/40°C
          </text>
          <path d="M 154 247 V 264 H 188 M 157 248 Q 163 258 171 258 V 263 H 184" fill="none" stroke="#475569" strokeWidth={0.9} />
          <text x={170} y={271} textAnchor="middle" fontSize="5.5" fontWeight="600" fill="#475569">
            Ir   Im
          </text>
        </g>

        {terminals.map((term) => {
          const { cx, cy, hasTwoTier } = getTerminalLocalCoords(term, terminals, h, MOD_WIDTH);
          const tState = elecState?.terminals[term.id];
          const key = `${component.id}::${term.id}`;
          return (
            <ScrewTerminal
              key={term.id}
              cx={cx}
              cy={cy}
              label={term.label}
              role={term.role}
              side={term.side}
              hasTwoTier={hasTwoTier}
              density="standard"
              darkHousing
              energized={tState?.energized ?? false}
              faulted={tState?.faulted ?? false}
              isHovered={hoveredTerminalKey === key}
              isWireStart={activeWireStartKey === key}
              wiringActive={wiringActive}
              onClick={(e) => onTerminalClick(term, e)}
              onEnter={() => onTerminalHover(term)}
              onLeave={() => onTerminalHover(null)}
            />
          );
        })}

        <text
          x={w / 2}
          y={h + 13}
          textAnchor="middle"
          fontSize="8.5"
          fontWeight="600"
          fill="#334155"
          className="select-none"
        >
          {component.name.length > Math.floor(w / 5)
            ? component.name.slice(0, Math.floor(w / 5)) + '…'
            : component.name}
        </text>

        {showIkOverlay && elecState && (
          <g>
            <rect
              x={2}
              y={-22}
              width={Math.max(50, w - 4)}
              height={17}
              rx={3}
              fill="#0F172A"
              stroke="#3B82F6"
              strokeWidth={0.9}
            />
            <text
              x={Math.max(50, w - 4) / 2 + 2}
              y={-10.5}
              textAnchor="middle"
              fontSize="8"
              fontWeight="600"
              fill="#93C5FD"
              className="font-mono-tabular"
            >
              {elecState.shortCircuitKa}kA · {elecState.loopImpedanceOhm}Ω
            </text>
          </g>
        )}
      </g>
    );
  }

  // Determine housing base color per authentic product datasheet
  const isSlimRelay = component.type === 'RELAY_INTERFACE' || component.modules <= 0.6;
  const isOmronBeige = component.catalogId === 'cat-time-relay';
  const isWhiteBody =
    isActi9Family ||
    component.catalogId === 'cat-rcbo-hager' ||
    component.catalogId === 'cat-contactor-chint-nch8' ||
    component.catalogId === 'cat-contactor-switch-hager' ||
    component.catalogId === 'cat-meter-iem3255' ||
    component.catalogId === 'cat-dc-psu-schneider';
  const isSiemensGrey = component.brand === 'siemens';
  const isAbbLightGrey = component.brand === 'abb' && component.type !== 'SPD';
  const isDarkBody =
    component.catalogId === 'cat-spd-abb' ||
    component.type === 'ETH_SWITCH' ||
    component.catalogId === 'cat-plc-schneider' ||
    component.catalogId?.startsWith('cat-plc-mitsubishi-fx5') ||
    component.catalogId === 'cat-plc-io-mitsubishi';

  const bodyFill = isWhiteBody
    ? '#FFFFFF'
    : isOmronBeige
    ? '#EBE4D1'
    : isSiemensGrey
    ? '#EAECEF'
    : isAbbLightGrey
    ? '#F1F5F9'
    : 'url(#bodyGrad)';

  const bodyStroke = selected
    ? '#2563EB'
    : component.tripped
    ? '#DC2626'
    : isWhiteBody
    ? '#CBD5E1'
    : isOmronBeige
    ? '#B5AA92'
    : '#94A3B8';

  const centerFill = isWhiteBody
    ? '#FFFFFF'
    : isOmronBeige
    ? '#F2ECDD'
    : isSiemensGrey
    ? '#E5E8EC'
    : isDarkBody
    ? '#1E293B'
    : '#F8FAFC';

  return (
    <g
      onClick={onSelect}
      onPointerDown={onDragStart}
      className="cursor-grab active:cursor-grabbing"
    >
      {/* Yellow DIN rail locking tabs on Schneider Acti9 devices */}
      {isActi9Family && component.modules >= 1 && (
        <g className="pointer-events-none">
          {Array.from({ length: Math.max(1, Math.round(component.modules)) }).map((_, idx) => {
            const clipCx = (idx + 0.5) * (w / Math.max(1, Math.round(component.modules)));
            return (
              <g key={idx}>
                <rect
                  x={clipCx - 6.5}
                  y={-2.5}
                  width={13}
                  height={3.2}
                  rx={1}
                  fill="#FACC15"
                  stroke="#CA8A04"
                  strokeWidth={0.6}
                />
                <rect
                  x={clipCx - 6}
                  y={h - 0.6}
                  width={12}
                  height={3}
                  rx={1}
                  fill="#FACC15"
                  stroke="#CA8A04"
                  strokeWidth={0.6}
                />
              </g>
            );
          })}
        </g>
      )}

      {/* Drop shadow & main enclosure silhouette */}
      <rect x={1} y={2} width={w - 2} height={h} rx={isSlimRelay ? 2.5 : 4} fill="rgba(15, 23, 42, 0.14)" />
      <rect
        x={1}
        y={0}
        width={w - 2}
        height={h}
        rx={isSlimRelay ? 2 : 3.5}
        fill={bodyFill}
        stroke={bodyStroke}
        strokeWidth={selected ? 2.2 : component.tripped ? 1.8 : 1}
      />

      {/* Stepped top & bottom terminal hood shoulder lines */}
      <rect
        x={2}
        y={topShoulderY}
        width={w - 4}
        height={botShoulderY - topShoulderY}
        rx={isSlimRelay ? 1 : 0}
        fill={centerFill}
        opacity={isWhiteBody || isDarkBody ? 1 : 0.72}
      />
      {hasTopTerms && (
        <line x1={2} y1={topShoulderY} x2={w - 2} y2={topShoulderY} stroke={isWhiteBody ? '#E2E8F0' : '#CBD5E1'} strokeWidth={1} />
      )}
      {hasBotTerms && (
        <line x1={2} y1={botShoulderY} x2={w - 2} y2={botShoulderY} stroke={isWhiteBody ? '#E2E8F0' : '#CBD5E1'} strokeWidth={1} />
      )}

      {/* Multi-pole vertical divider hairlines (strictly modular breakers/switches) */}
      {!isSlimRelay &&
        Array.from({ length: Math.max(0, Math.floor(component.modules) - 1) }).map((_, idx) => {
          if (
            component.type === 'PLC_CPU' ||
            component.type === 'PLC_IO' ||
            component.type === 'METER' ||
            component.type === 'DC_PSU' ||
            component.type === 'MODBUS_GATEWAY' ||
            component.type === 'ETH_SWITCH' ||
            component.type === 'SERVICE_SOCKET' ||
            component.type === 'CROSS_MODULE' ||
            component.type === 'ATS' ||
            component.type === 'VOLTAGE_RELAY' ||
            component.type === 'MULTIFUNCTION_RELAY' ||
            component.type === 'ESTOP_STATION'
          ) {
            return null;
          }
          return (
            <line
              key={idx}
              x1={(idx + 1) * MOD_WIDTH}
              y1={topShoulderY + 2}
              x2={(idx + 1) * MOD_WIDTH}
              y2={botShoulderY - 2}
              stroke="#E2E8F0"
              strokeWidth={1}
            />
          );
        })}

      {/* ================= DEVICE-SPECIFIC AUTHENTIC FRONT PANELS ================= */}

      {/* A. Schneider Acti9 iC60N MCB (1P & 3P) */}
      {isActi9Family && component.type === 'MCB' && (
        <g>
          <rect x={2} y={topShoulderY} width={w - 4} height={11.5} fill="#F8FAFC" />
          <line x1={2} y1={topShoulderY + 11.5} x2={w - 2} y2={topShoulderY + 11.5} stroke="#E2E8F0" strokeWidth={0.9} />
          <text x={6} y={topShoulderY + 5.6} fontSize="4.2" fontWeight="600" fill="#64748B" className="select-none font-mono-tabular">
            {`IEC/EN 60898-1 · ${(component.breakingCapacityKa || 6) * 1000}`}
          </text>
          <text x={6} y={topShoulderY + 10.2} fontSize="4.2" fontWeight="700" fill="#475569" className="select-none font-mono-tabular">
            {`${component.ratingA}A  ${component.poles === '3P' || component.poles === '4P' ? '400V~' : '230V~'}`}
          </text>
          <path
            d={`M ${w - 13} ${topShoulderY + 8.8} H ${w - 9.5} L ${w - 6.5} ${topShoulderY + 5.5} M ${w - 6} ${topShoulderY + 8.8} H ${w - 3.5}`}
            fill="none"
            stroke="#64748B"
            strokeWidth={0.7}
          />

          <g className="select-none">
            <text
              x={w > 70 ? w / 2 : 6}
              y={50}
              textAnchor={w > 70 ? 'middle' : 'start'}
              fontSize="8.6"
              fontWeight="800"
              letterSpacing="-0.2"
              fill="#009E49"
            >
              Schneider
            </text>
            <text
              x={w > 70 ? w / 2 + 6 : 19}
              y={56.5}
              textAnchor={w > 70 ? 'middle' : 'start'}
              fontSize="6.1"
              fontWeight="700"
              fill="#009E49"
            >
              Electric
            </text>
            <text
              x={w > 70 ? w / 2 : 6}
              y={66.2}
              textAnchor={w > 70 ? 'middle' : 'start'}
              fontSize="6.6"
              fontWeight="700"
              fill="#334155"
              className="font-mono-tabular"
            >
              {`iC60N ${component.curve || 'C'} ${component.ratingA}A`}
            </text>
          </g>

          <rect
            x={w > 70 ? w / 2 - 14 : 15}
            y={71}
            width={w > 70 ? 28 : w - 30}
            height={3.6}
            rx={1}
            fill={component.tripped ? '#DC2626' : '#E2E8F0'}
            stroke={component.tripped ? '#991B1B' : '#CBD5E1'}
            strokeWidth={0.6}
          />
          <line x1={2} y1={76.8} x2={w - 2} y2={76.8} stroke="#E2E8F0" strokeWidth={0.9} />

          <g onClick={onToggleBreaker} className="cursor-pointer">
            <title>{`Click to toggle ${component.name} (${isClosed ? 'ON' : 'OFF'})`}</title>
            <rect x={6} y={79} width={w - 12} height={42} rx={7} fill="#F1F5F9" stroke="#CBD5E1" strokeWidth={0.9} />
            <rect x={10} y={81} width={w - 20} height={38} rx={5} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={0.7} />

            {!isClosed ? (
              <g>
                <rect x={11} y={81.5} width={w - 22} height={9.5} rx={2.5} fill="#16A34A" stroke="#15803D" strokeWidth={0.6} />
                <text x={w / 2} y={88.3} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#052E16" opacity={0.78} className="select-none font-mono-tabular">
                  O·OFF
                </text>
              </g>
            ) : (
              <g>
                <rect x={11} y={109} width={w - 22} height={9.5} rx={2.5} fill="#DC2626" stroke="#991B1B" strokeWidth={0.6} />
                <text x={w / 2} y={115.8} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#FFFFFF" className="select-none font-mono-tabular">
                  I·ON
                </text>
              </g>
            )}

            <rect x={12} y={isClosed ? 95 : 92} width={w - 24} height={13} rx={2} fill="#F8FAFC" stroke="#E2E8F0" strokeWidth={0.6} />
            <rect x={4.5} y={isClosed ? 82 : 103.5} width={w - 9} height={14} rx={2} fill="#4B5563" stroke="#374151" strokeWidth={0.9} />
            <rect x={5.5} y={isClosed ? 83 : 104.5} width={w - 11} height={3.2} rx={1} fill="#6B7280" opacity={0.65} />
            <line x1={7} y1={isClosed ? 94.5 : 116} x2={w - 7} y2={isClosed ? 94.5 : 116} stroke="#1F2937" strokeWidth={0.9} />
          </g>
        </g>
      )}

      {/* B. ABB System pro M S201 MCB & ABB SD203 Isolator */}
      {((component.brand === 'abb' && component.type === 'MCB') || component.type === 'ISOLATOR') && (
        <g>
          {/* Red ABB corporate wordmark + top step bevel */}
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          <text x={w > 80 ? 10 : w / 2} y={topShoulderY + 11.5} textAnchor={w > 80 ? 'start' : 'middle'} fontSize="8.5" fontWeight="900" fill="#E11D48" className="select-none">
            ABB
          </text>
          <text x={w > 80 ? w - 8 : w / 2} y={topShoulderY + 18.5} textAnchor={w > 80 ? 'end' : 'middle'} fontSize="5.4" fontWeight="700" fill="#475569" className="select-none font-mono-tabular">
            {component.type === 'ISOLATOR' ? 'SD203 400V~' : `S201 ${component.curve || 'C'}${component.ratingA}`}
          </text>

          {/* Iconic ABB toggle pocket: dark blue handle on MCB, vivid RED handle on SD203 isolator */}
          <BreakerToggleLever
            x={w > 80 ? 8 : 5}
            y={58}
            w={w > 80 ? w - 16 : w - 10}
            isOn={component.isOn}
            tripped={component.tripped}
            handleColor={component.type === 'ISOLATOR' ? '#DC2626' : '#1E3A8A'}
            handleStroke={component.type === 'ISOLATOR' ? '#991B1B' : '#1E293B'}
            accentStyle="abb"
            onClick={onToggleBreaker}
          />

          {/* ABB Rating & Real CPI / Breaking Capacity */}
          <text x={w / 2} y={96} textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#0F172A" className="select-none font-mono-tabular">
            {component.type === 'ISOLATOR' ? `${component.ratingA}A` : `${component.curve || 'C'}${component.ratingA}`}
          </text>
          {component.type === 'ISOLATOR' ? (
            <path d={`M ${w / 2 - 14} 110 H ${w / 2 - 4} L ${w / 2 + 5} 103 M ${w / 2 + 6} 110 H ${w / 2 + 15}`} fill="none" stroke="#334155" strokeWidth={1.1} />
          ) : (
            <g>
              <rect x={w / 2 - 16} y={103} width={32} height={12} rx={1.5} fill="#FFFFFF" stroke="#64748B" strokeWidth={0.9} />
              <text x={w / 2} y={111.8} textAnchor="middle" fontSize="7.8" fontWeight="700" fill="#1E293B" className="select-none font-mono-tabular">
                {(component.breakingCapacityKa || 6) * 1000}
              </text>
            </g>
          )}
        </g>
      )}

      {/* C. Siemens SENTRON 5SY6 MCB */}
      {component.brand === 'siemens' && component.type === 'MCB' && (
        <g>
          {/* Petrol-teal Siemens header */}
          <rect x={2} y={topShoulderY} width={w - 4} height={11} fill="#009999" />
          <text x={w / 2} y={topShoulderY + 7.8} textAnchor="middle" fontSize="6.6" fontWeight="800" fill="#FFFFFF" className="select-none">
            SIEMENS
          </text>
          <text x={w / 2} y={45} textAnchor="middle" fontSize="5.8" fontWeight="700" fill="#334155" className="select-none font-mono-tabular">
            5SY6 · 230/400V
          </text>
          <BreakerToggleLever
            x={5}
            y={58}
            w={w - 10}
            isOn={component.isOn}
            tripped={component.tripped}
            handleColor="#334155"
            accentStyle="siemens"
            onClick={onToggleBreaker}
          />
          <text x={w / 2} y={97} textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#0F172A" className="select-none font-mono-tabular">
            {`${component.curve || 'C'}${component.ratingA}`}
          </text>
          <rect x={w / 2 - 18} y={104} width={36} height={12} rx={1.5} fill="#FFFFFF" stroke="#475569" strokeWidth={0.9} />
          <text x={w / 2} y={113} textAnchor="middle" fontSize="7.8" fontWeight="700" fill="#0F172A" className="select-none font-mono-tabular">
            {(component.breakingCapacityKa || 10) * 1000}
          </text>
        </g>
      )}

      {/* D. Siemens SENTRON 5SM6 AFDD (2M Asymmetrical Split: Left Arc Detector + Right MCB) */}
      {component.type === 'AFDD' && (
        <g>
          <rect x={2} y={topShoulderY} width={w - 4} height={10} fill="#009999" />
          <text x={w / 2} y={topShoulderY + 7.2} textAnchor="middle" fontSize="6.8" fontWeight="800" fill="#FFFFFF" className="select-none">
            SIEMENS 5SM6 AFDD
          </text>
          {/* Left 1M AFDD detection unit */}
          <rect x={5} y={41} width={MOD_WIDTH - 9} height={74} rx={2} fill="#DDE3E9" stroke="#94A3B8" strokeWidth={0.8} />
          <circle cx={15} cy={52} r={3.2} fill={isClosed && isEnergized ? '#22C55E' : component.tripped ? '#EF4444' : '#64748B'} stroke="#334155" strokeWidth={0.6} />
          <text x={21} y={54} fontSize="5.4" fontWeight="700" fill="#334155">
            {component.tripped ? 'ARC' : 'OK'}
          </text>
          {/* Blue oval TEST button */}
          <g onClick={onTestRcd} className="cursor-pointer">
            <rect x={11} y={62} width={30} height={14} rx={4} fill="#0284C7" stroke="#0369A1" strokeWidth={0.8} />
            <text x={26} y={71.5} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#FFFFFF">
              TEST
            </text>
          </g>
          <text x={26} y={91} textAnchor="middle" fontSize="6.2" fontWeight="700" fill="#0F172A">
            AFDD 230V~
          </text>
          <text x={26} y={103} textAnchor="middle" fontSize="5.5" fontWeight="600" fill="#475569">
            IEC 62606
          </text>
          {/* Right 1M 5SY MCB Switch Pole */}
          <BreakerToggleLever
            x={MOD_WIDTH + 4}
            y={58}
            w={MOD_WIDTH - 9}
            isOn={component.isOn}
            tripped={component.tripped}
            handleColor="#334155"
            accentStyle="siemens"
            onClick={onToggleBreaker}
          />
          <text x={MOD_WIDTH + MOD_WIDTH / 2} y={97} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#0F172A" className="select-none font-mono-tabular">
            {`${component.curve || 'C'}${component.ratingA}`}
          </text>
          <rect x={MOD_WIDTH + 8} y={104} width={MOD_WIDTH - 16} height={11} rx={1.5} fill="#FFFFFF" stroke="#64748B" strokeWidth={0.8} />
          <text x={MOD_WIDTH + MOD_WIDTH / 2} y={112} textAnchor="middle" fontSize="7" fontWeight="700" fill="#1E293B" className="font-mono-tabular">
            {(component.breakingCapacityKa || 6) * 1000}
          </text>
        </g>
      )}

      {/* E. Hager RCBO (AD916J) */}
      {component.type === 'RCBO' && (
        <g>
          <text x={8} y={topShoulderY + 11} fontSize="9.5" fontWeight="900" fill="#0055A4" className="select-none">
            hager
          </text>
          <text x={w - 8} y={topShoulderY + 10.5} textAnchor="end" fontSize="6" fontWeight="700" fill="#475569" className="font-mono-tabular">
            {component.series || 'AD916J'}
          </text>
          {/* Left pole: grey test & earth-fault flag block */}
          <rect x={7} y={44} width={MOD_WIDTH - 12} height={74} rx={2} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.7} />
          <g onClick={onTestRcd} className="cursor-pointer">
            <rect x={12} y={52} width={28} height={15} rx={2.5} fill="#CBD5E1" stroke="#475569" strokeWidth={0.8} />
            <text x={26} y={62.5} textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#0055A4">
              T
            </text>
          </g>
          {/* Yellow/Blue earth-fault indicator window */}
          <rect x={16} y={73} width={20} height={8} rx={1.5} fill={component.tripped ? '#FACC15' : '#0055A4'} stroke="#475569" strokeWidth={0.6} />
          <text x={26} y={96} textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
            {`${component.curve || 'C'}${component.ratingA}`}
          </text>
          <text x={26} y={108} textAnchor="middle" fontSize="6.8" fontWeight="700" fill="#475569" className="font-mono-tabular">
            {component.rcdSensitivityMa || 30}mA
          </text>
          {/* Right pole: toggle lever */}
          <BreakerToggleLever
            x={MOD_WIDTH + 3}
            y={58}
            w={MOD_WIDTH - 8}
            isOn={component.isOn}
            tripped={component.tripped}
            handleColor="#1E293B"
            accentStyle="hager"
            onClick={onToggleBreaker}
          />
          <rect x={MOD_WIDTH + 9} y={100} width={MOD_WIDTH - 18} height={12} rx={1.5} fill="#FFFFFF" stroke="#64748B" strokeWidth={0.8} />
          <text x={MOD_WIDTH + MOD_WIDTH / 2} y={108.8} textAnchor="middle" fontSize="7.2" fontWeight="700" fill="#1E293B" className="font-mono-tabular">
            {(component.breakingCapacityKa || 6) * 1000}
          </text>
        </g>
      )}

      {/* F. RCDs: Schneider Acti9 iID vs ABB F202 */}
      {component.type === 'RCD' && (
        component.brand === 'schneider' ? (
          <g>
            {/* Authentic Schneider Acti9 iID */}
            <text x={7} y={topShoulderY + 11.5} fontSize="7.8" fontWeight="800" fill="#009E49" className="select-none">
              Schneider
            </text>
            <text x={7} y={topShoulderY + 17.5} fontSize="5.8" fontWeight="700" fill="#009E49" className="select-none">
              Electric · iID
            </text>
            {/* Yellow/grey T Test button on left */}
            <g onClick={onTestRcd} className="cursor-pointer">
              <rect x={11} y={53} width={28} height={16} rx={2.5} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.8} />
              <rect x={14} y={55.5} width={22} height={11} rx={1.8} fill="#FACC15" stroke="#CA8A04" strokeWidth={0.7} />
              <text x={25} y={64} textAnchor="middle" fontSize="8.2" fontWeight="800" fill="#1E293B">
                T
              </text>
            </g>
            {/* VisiTrip red fault window */}
            <rect x={15} y={73} width={20} height={6.5} rx={1} fill={component.tripped ? '#DC2626' : '#FFFFFF'} stroke="#CBD5E1" strokeWidth={0.6} />
            <text x={25} y={96} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
              {component.ratingA}A
            </text>
            <text x={25} y={110} textAnchor="middle" fontSize="8.2" fontWeight="700" fill="#334155" className="font-mono-tabular">
              {component.rcdSensitivityMa || 30}mA
            </text>
            {/* Right Acti9 Rocker */}
            <BreakerToggleLever
              x={MOD_WIDTH + 3}
              y={58}
              w={MOD_WIDTH - 8}
              isOn={component.isOn}
              tripped={component.tripped}
              handleColor="#4B5563"
              handleStroke="#374151"
              onClick={onToggleBreaker}
            />
          </g>
        ) : (
          <g>
            {/* Authentic ABB F202 (N on left, L1 on right, blue Test button) */}
            <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
            <text x={8} y={topShoulderY + 12} fontSize="8.5" fontWeight="900" fill="#E11D48" className="select-none">
              ABB
            </text>
            <text x={w - 8} y={topShoulderY + 11.5} textAnchor="end" fontSize="6" fontWeight="700" fill="#334155" className="font-mono-tabular">
              F202 A
            </text>
            {/* Blue T test button */}
            <g onClick={onTestRcd} className="cursor-pointer">
              <rect x={11} y={53} width={26} height={15} rx={2.5} fill="#0284C7" stroke="#0369A1" strokeWidth={0.8} />
              <text x={24} y={63.5} textAnchor="middle" fontSize="9" fontWeight="800" fill="#FFFFFF">
                T
              </text>
            </g>
            <text x={24} y={94} textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
              {component.ratingA}A
            </text>
            <text x={24} y={108} textAnchor="middle" fontSize="8" fontWeight="700" fill="#475569" className="font-mono-tabular">
              IΔn {component.rcdSensitivityMa || 30}mA
            </text>
            <BreakerToggleLever
              x={MOD_WIDTH + 3}
              y={58}
              w={MOD_WIDTH - 8}
              isOn={component.isOn}
              tripped={component.tripped}
              handleColor="#1E3A8A"
              accentStyle="abb"
              onClick={onToggleBreaker}
            />
          </g>
        )
      )}

      {/* G. ABB OVR T2 Surge Arrester (Grey Pluggable Cartridges + Green/Red Optical Windows) */}
      {component.type === 'SPD' && (
        <g>
          {/* Dark grey base cradle visible around cartridges */}
          <rect x={3} y={topShoulderY + 1} width={w - 6} height={botShoulderY - topShoulderY - 2} rx={2.5} fill="#334155" stroke="#1E293B" strokeWidth={0.8} />
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          {[0, 1].map((idx) => {
            const cxLeft = 6 + idx * (w / 2 - 3.5);
            const cW = w / 2 - 8.5;
            return (
              <g key={idx}>
                {/* Removable light-grey OVR T2 varistor cartridge */}
                <rect x={cxLeft} y={topShoulderY + 7} width={cW} height={botShoulderY - topShoulderY - 14} rx={2.5} fill="#F1F5F9" stroke="#64748B" strokeWidth={0.9} />
                {/* Red ABB emblem */}
                <text x={cxLeft + cW / 2} y={topShoulderY + 17} textAnchor="middle" fontSize="6.5" fontWeight="900" fill="#E11D48" className="select-none">
                  ABB
                </text>
                {/* Optical health indicator window (Green = OK, Red = Replace) */}
                <rect x={cxLeft + cW / 2 - 9} y={topShoulderY + 21} width={18} height={6} rx={1.2} fill={component.tripped ? '#EF4444' : '#22C55E'} stroke="#1E293B" strokeWidth={0.6} />
                <text x={cxLeft + cW / 2} y={topShoulderY + 42} textAnchor="middle" fontSize="6.8" fontWeight="800" fill="#0F172A">
                  OVR
                </text>
                <text x={cxLeft + cW / 2} y={topShoulderY + 52} textAnchor="middle" fontSize="6.2" fontWeight="700" fill="#475569" className="font-mono-tabular">
                  T2 40kA
                </text>
                <text x={cxLeft + cW / 2} y={topShoulderY + 63} textAnchor="middle" fontSize="5.4" fontWeight="700" fill="#64748B" className="font-mono-tabular">
                  275V~
                </text>
                {/* Cartridge release thumb notch */}
                <rect x={cxLeft + 5} y={botShoulderY - 16} width={cW - 10} height={5} rx={1.5} fill="#CBD5E1" stroke="#94A3B8" strokeWidth={0.6} />
              </g>
            );
          })}
        </g>
      )}

      {/* H. ABB E 91/32 Fuse Disconnector */}
      {component.type === 'FUSE' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          <text x={w / 2} y={topShoulderY + 11} textAnchor="middle" fontSize="7.5" fontWeight="900" fill="#E11D48" className="select-none">
            ABB
          </text>
          {/* Tilt-out hinged cylindrical fuse carrier drawer */}
          <rect x={6} y={44} width={w - 12} height={70} rx={2.5} fill="#E2E8F0" stroke="#64748B" strokeWidth={0.9} />
          <rect x={10} y={49} width={w - 20} height={46} rx={2.5} fill={isClosed ? '#F8FAFC' : '#FEE2E2'} stroke="#475569" strokeWidth={1} />
          {/* Blown-fuse indicator neon LED */}
          <circle cx={w / 2} cy={59} r={3.4} fill={isClosed && isEnergized ? '#22C55E' : !isClosed ? '#EF4444' : '#94A3B8'} stroke="#334155" strokeWidth={0.6} />
          <text x={w / 2} y={75} textAnchor="middle" fontSize="8.8" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
            {component.ratingA}A
          </text>
          <text x={w / 2} y={88} textAnchor="middle" fontSize="5.5" fontWeight="700" fill="#475569">
            E 91/32
          </text>
          {/* Finger-pull drawer tab */}
          <rect x={12} y={100} width={w - 24} height={8} rx={1.5} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.7} />
        </g>
      )}

      {/* I. Contactors & Impulse Switches: Schneider Acti9 iCT vs CHINT NCH8 vs Hager EPN510 */}
      {(component.type === 'CONTACTOR' || component.type === 'CONTACTOR_SWITCH') && (
        component.catalogId === 'cat-contactor-schneider' ? (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            <text x={8} y={topShoulderY + 11.5} fontSize="7.5" fontWeight="800" fill="#009E49" className="select-none">
              Schneider iCT
            </text>
            {/* Central mechanical state flag + Auto/I/O override slider */}
            <rect x={12} y={53} width={w - 24} height={30} rx={2.5} fill="#E2E8F0" stroke="#64748B" strokeWidth={0.8} />
            <rect x={w / 2 - 14} y={57} width={28} height={11} rx={1.5} fill={isClosed ? '#DC2626' : '#16A34A'} stroke="#334155" strokeWidth={0.6} />
            <text x={w / 2} y={65} textAnchor="middle" fontSize="6.5" fontWeight="800" fill="#FFFFFF">
              {isClosed ? 'I · ON' : 'O · OFF'}
            </text>
            <text x={w / 2} y={78} textAnchor="middle" fontSize="5.4" fontWeight="700" fill="#334155">
              O · AUTO · I
            </text>
            <text x={w / 2} y={96} textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
              {`${component.ratingA}A · 3NO`}
            </text>
            <text x={w / 2} y={108} textAnchor="middle" fontSize="6" fontWeight="600" fill="#475569">
              230V~ COIL
            </text>
          </g>
        ) : component.catalogId === 'cat-contactor-switch-hager' ? (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            <text x={w / 2} y={topShoulderY + 11} textAnchor="middle" fontSize="8" fontWeight="900" fill="#0055A4" className="select-none">
              hager
            </text>
            <text x={w / 2} y={topShoulderY + 18.5} textAnchor="middle" fontSize="5.4" fontWeight="700" fill="#475569">
              EPN510
            </text>
            {/* Signature Hager orange manual override slide tab */}
            <rect x={8} y={58} width={w - 16} height={22} rx={2} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.7} />
            <rect
              x={w / 2 - 9}
              y={isClosed ? 59.5 : 68}
              width={18}
              height={10.5}
              rx={2}
              fill="#F97316"
              stroke="#C2410C"
              strokeWidth={0.8}
            />
            <text x={w / 2} y={93} textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
              {component.ratingA}A
            </text>
            {/* Impulse relay schematic */}
            <path d={`M ${w / 2 - 11} 104 H ${w / 2 - 4} L ${w / 2 + 4} 99 M ${w / 2 + 5} 104 H ${w / 2 + 12}`} fill="none" stroke="#475569" strokeWidth={0.9} />
          </g>
        ) : (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            {/* CHINT NCH8-8A Sculpted Contactor */}
            <rect x={2} y={topShoulderY} width={w - 4} height={11} fill="#005BAC" />
            <text x={w / 2} y={topShoulderY + 8} textAnchor="middle" fontSize="6.6" fontWeight="800" fill="#FFFFFF" className="select-none">
              CHINT
            </text>
            {/* Recessed indicator flag window */}
            <rect x={w / 2 - 11} y={54} width={22} height={13} rx={2} fill={isClosed ? '#DC2626' : '#CBD5E1'} stroke="#475569" strokeWidth={0.8} />
            <text x={w / 2} y={63.5} textAnchor="middle" fontSize="7" fontWeight="800" fill={isClosed ? '#FFFFFF' : '#1E293B'}>
              {isClosed ? 'ON' : 'OFF'}
            </text>
            <text x={w / 2} y={82} textAnchor="middle" fontSize="8.8" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
              {`${component.ratingA}A 1P`}
            </text>
            <text x={w / 2} y={95} textAnchor="middle" fontSize="5.8" fontWeight="700" fill="#475569">
              NCH8-8A
            </text>
            <circle cx={w / 2} cy={106} r={3} fill={isClosed && isEnergized ? '#22C55E' : '#94A3B8'} />
          </g>
        )
      )}

      {/* J. Changeover Switch: Schneider Acti9 iSSW (Linear 3-position I-0-II switch) */}
      {component.type === 'CHANGEOVER' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <text x={w / 2} y={topShoulderY + 11.5} textAnchor="middle" fontSize="6.8" fontWeight="800" fill="#009E49" className="select-none">
            Schneider iSSW
          </text>
          <text x={w / 2} y={topShoulderY + 18} textAnchor="middle" fontSize="5.4" fontWeight="700" fill="#334155">
            I - 0 - II
          </text>
          {/* Vertical 3-position linear rocker cavity */}
          <rect x={11} y={48} width={w - 22} height={54} rx={3} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.8} />
          <text x={17} y={58} fontSize="5.5" fontWeight="700" fill="#16A34A">
            I
          </text>
          <text x={17} y={76} fontSize="5.5" fontWeight="700" fill="#475569">
            0
          </text>
          <text x={16} y={96} fontSize="5.5" fontWeight="700" fill="#DC2626">
            II
          </text>
          <rect
            x={21}
            y={isClosed ? 52 : 81}
            width={17}
            height={14}
            rx={2}
            fill="#1E293B"
            stroke="#0F172A"
            strokeWidth={0.8}
          />
          <text x={w / 2} y={114} textAnchor="middle" fontSize="7.2" fontWeight="800" fill="#0F172A" className="font-mono-tabular">
            {`${component.ratingA}A`}
          </text>
        </g>
      )}

      {/* K. ABB OTM40F3C Motorized ATS (4M: Dark Motor Operator + Grey Rotary Switch Deck) */}
      {component.type === 'ATS' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          {/* Left dark motor operator housing */}
          <rect x={5} y={topShoulderY + 5} width={76} height={botShoulderY - topShoulderY - 10} rx={2.5} fill="#27313D" stroke="#0F172A" strokeWidth={0.9} />
          <text x={12} y={topShoulderY + 17} fontSize="7.5" fontWeight="900" fill="#EF4444">
            ABB
          </text>
          <text x={35} y={topShoulderY + 17} fontSize="6" fontWeight="700" fill="#CBD5E1">
            OTM40F3C
          </text>
          {[
            { lbl: 'PWR', on: isEnergized, col: '#22C55E' },
            { lbl: 'SRC I', on: isClosed && isEnergized, col: '#22C55E' },
            { lbl: 'SRC II', on: !isClosed && isEnergized, col: '#F59E0B' },
          ].map((led, idx) => (
            <g key={led.lbl}>
              <circle cx={15} cy={topShoulderY + 30 + idx * 11} r={2.5} fill={led.on ? led.col : '#475569'} />
              <text x={22} y={topShoulderY + 32 + idx * 11} fontSize="5.5" fontWeight="700" fill="#E2E8F0">
                {led.lbl}
              </text>
            </g>
          ))}
          <rect x={12} y={botShoulderY - 26} width={58} height={14} rx={2} fill="#1E293B" stroke="#475569" strokeWidth={0.7} />
          <text x={41} y={botShoulderY - 16.5} textAnchor="middle" fontSize="6" fontWeight="700" fill="#FACC15">
            {isClosed ? 'AUTO · SOURCE I' : 'MAN · SOURCE II'}
          </text>

          {/* Right grey rotary cam transfer deck */}
          <rect x={85} y={topShoulderY + 5} width={w - 90} height={botShoulderY - topShoulderY - 10} rx={2.5} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.8} />
          <circle cx={145} cy={midY} r={24} fill="#FACC15" stroke="#CA8A04" strokeWidth={1.1} />
          <circle cx={145} cy={midY} r={19} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.8} />
          <rect
            x={141}
            y={midY - 17}
            width={8}
            height={34}
            rx={2}
            fill="#DC2626"
            stroke="#7F1D1D"
            strokeWidth={0.8}
            transform={`rotate(${isClosed ? -40 : 40} 145 ${midY})`}
          />
          <text x={145} y={botShoulderY - 12} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#1E293B">
            {`${component.ratingA}A 4P ATS`}
          </text>
        </g>
      )}

      {/* L. ABB CM-MPS Phase Monitoring Selector (1.5M, 3 Rotary Dials, NO OLED) */}
      {component.type === 'PHASE_SELECTOR' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          <text x={7} y={topShoulderY + 12} fontSize="7.2" fontWeight="900" fill="#E11D48">
            ABB
          </text>
          <text x={w - 6} y={topShoulderY + 11.5} textAnchor="end" fontSize="5.4" fontWeight="700" fill="#334155">
            CM-MPS
          </text>
          {/* 3 LEDs U / R / F */}
          {[
            { c: isEnergized ? '#22C55E' : '#94A3B8', t: 'U' },
            { c: isClosed && isEnergized ? '#F59E0B' : '#94A3B8', t: 'R' },
            { c: !isClosed ? '#EF4444' : '#94A3B8', t: 'F' },
          ].map((led, i) => (
            <g key={led.t}>
              <circle cx={15 + i * 24} cy={56} r={2.3} fill={led.c} stroke="#334155" strokeWidth={0.5} />
              <text x={20 + i * 24} y={58} fontSize="5.2" fontWeight="700" fill="#334155">
                {led.t}
              </text>
            </g>
          ))}
          {/* 3 Authentic Slotted Potentiometer Dials */}
          <RotaryDial cx={22} cy={76} r={6.5} angleDeg={-25} label="U>" />
          <RotaryDial cx={55} cy={76} r={6.5} angleDeg={20} label="U<" />
          <RotaryDial cx={39} cy={100} r={6.5} angleDeg={-10} label="Tv(s)" />
        </g>
      )}

      {/* M. Monitoring Relays: Authentic Electromechanical vs Digital per Datasheet */}
      {component.type === 'VOLTAGE_RELAY' && (
        <g>
          {/* Schneider Resi9 VR63 Digital Protector */}
          <text x={8} y={topShoulderY + 11.5} fontSize="7.5" fontWeight="800" fill="#009E49" className="select-none">
            Schneider Resi9
          </text>
          <rect x={8} y={52} width={w - 16} height={38} rx={3} fill="#0F172A" stroke="#334155" strokeWidth={1} />
          <text x={w / 2} y={70} textAnchor="middle" fontSize="12.5" fontWeight="700" fill={isClosed ? '#F87171' : '#64748B'} className="font-mono-tabular">
            {isClosed ? `${elecState?.voltageV || 230}V` : 'OFF'}
          </text>
          <text x={w / 2} y={83} textAnchor="middle" fontSize="8" fontWeight="700" fill="#4ADE80" className="font-mono-tabular">
            {isClosed ? `${elecState?.currentA ?? 0}A` : 'TRIP'}
          </text>
          <rect x={16} y={96} width={18} height={9} rx={2} fill="#334155" />
          <text x={25} y={102.5} textAnchor="middle" fontSize="4.8" fontWeight="700" fill="#F8FAFC">
            SET
          </text>
          <circle cx={52} cy={100.5} r={4.5} fill="#334155" />
          <circle cx={68} cy={100.5} r={4.5} fill="#334155" />
          <text x={w / 2} y={117} textAnchor="middle" fontSize="6.4" fontWeight="700" fill="#334155">
            {`VR63 · ${component.ratingA}A`}
          </text>
        </g>
      )}

      {component.type === 'TIME_RELAY' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          {/* Authentic Omron H3DE-M2 Warm-Beige Tall 1.5M Timer Relay (Orange TIME dial + Grey MODE dial) */}
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#005EB8" />
          <text x={7} y={topShoulderY + 12} fontSize="7.4" fontWeight="900" fill="#005EB8">
            OMRON
          </text>
          <text x={w - 6} y={topShoulderY + 11.5} textAnchor="end" fontSize="5.4" fontWeight="700" fill="#475569">
            H3DE-M2
          </text>
          <circle cx={15} cy={49} r={2.4} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
          <text x={21} y={51} fontSize="5" fontWeight="700" fill="#334155">
            PWR
          </text>
          <circle cx={46} cy={49} r={2.4} fill={isClosed && isEnergized ? '#F59E0B' : '#94A3B8'} />
          <text x={52} y={51} fontSize="5" fontWeight="700" fill="#334155">
            OUT
          </text>
          {/* Large signature Omron Orange TIME dial */}
          <RotaryDial cx={w / 2} cy={74} r={13} angleDeg={30} dialColor="#F97316" ringColor="#C2410C" slotColor="#FFFFFF" label="TIME (0.1s–120h)" />
          {/* Lower Mode / Range dial */}
          <RotaryDial cx={w / 2} cy={112} r={9.5} angleDeg={-45} dialColor="#CBD5E1" label="MODE" subText="A · B · C · D" />
        </g>
      )}

      {component.type === 'CURRENT_RELAY' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          {/* Authentic ABB CM-SRS Light-Grey Current Relay (3 vertical potentiometers) */}
          <rect x={2} y={topShoulderY} width={w - 4} height={2.5} fill="#FF000F" />
          <text x={7} y={topShoulderY + 11.5} fontSize="7.2" fontWeight="900" fill="#E11D48">
            ABB
          </text>
          <text x={w - 6} y={topShoulderY + 11.5} textAnchor="end" fontSize="5.4" fontWeight="700" fill="#334155">
            CM-SRS
          </text>
          <circle cx={16} cy={49} r={2.2} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
          <circle cx={38} cy={49} r={2.2} fill={isClosed && isEnergized ? '#F59E0B' : '#94A3B8'} />
          <circle cx={60} cy={49} r={2.2} fill={!isClosed ? '#EF4444' : '#94A3B8'} />
          <RotaryDial cx={w / 2} cy={66} r={7.2} angleDeg={-20} label="Imax (A)" />
          <RotaryDial cx={w / 2} cy={89} r={6.5} angleDeg={35} label="Hyst (%)" />
          <RotaryDial cx={w / 2} cy={110} r={6.5} angleDeg={0} label="Tv (s)" />
        </g>
      )}

      {component.type === 'PHASE_RELAY' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          {/* Authentic Siemens SIRIUS 3UG4512 */}
          <rect x={2} y={topShoulderY} width={w - 4} height={10} fill="#009999" />
          <text x={w / 2} y={topShoulderY + 7.2} textAnchor="middle" fontSize="6" fontWeight="800" fill="#FFFFFF">
            SIEMENS SIRIUS
          </text>
          <text x={w / 2} y={46} textAnchor="middle" fontSize="5.8" fontWeight="700" fill="#334155">
            3UG4512
          </text>
          <circle cx={18} cy={56} r={2.3} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
          <text x={24} y={58} fontSize="4.8" fontWeight="700" fill="#334155">
            PWR
          </text>
          <circle cx={46} cy={56} r={2.3} fill={!isClosed ? '#EF4444' : '#94A3B8'} />
          <text x={52} y={58} fontSize="4.8" fontWeight="700" fill="#334155">
            ERR
          </text>
          <RotaryDial cx={w / 2} cy={80} r={10} angleDeg={15} dialColor="#CBD5E1" label="Umin / Seq" />
          {/* 3-phase printed diagram */}
          <path d={`M 16 108 H 62 M 26 103 L 39 113 L 52 103`} fill="none" stroke="#475569" strokeWidth={0.8} />
          <text x={w / 2} y={119} textAnchor="middle" fontSize="5.2" fontWeight="700" fill="#475569">
            L1·L2·L3 400V~
          </text>
        </g>
      )}

      {component.type === 'MULTIFUNCTION_RELAY' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          {/* Schneider Zelio RM4-TR34 with translucent smoked cover & 3 green/white dials */}
          <text x={8} y={topShoulderY + 11} fontSize="7.4" fontWeight="800" fill="#009E49">
            Schneider Zelio
          </text>
          <text x={w - 8} y={topShoulderY + 11} textAnchor="end" fontSize="5.6" fontWeight="700" fill="#475569">
            RM4-TR34
          </text>
          <rect x={8} y={47} width={w - 16} height={68} rx={3} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.9} />
          <circle cx={20} cy={55} r={2.5} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
          <text x={26} y={57} fontSize="5.2" fontWeight="700" fill="#334155">
            Un
          </text>
          <circle cx={62} cy={55} r={2.5} fill={isClosed && isEnergized ? '#F59E0B' : '#94A3B8'} />
          <text x={68} y={57} fontSize="5.2" fontWeight="700" fill="#334155">
            R
          </text>
          <RotaryDial cx={30} cy={75} r={7.5} angleDeg={-30} dialColor="#86EFAC" ringColor="#16A34A" label="U>" />
          <RotaryDial cx={74} cy={75} r={7.5} angleDeg={25} dialColor="#86EFAC" ringColor="#16A34A" label="U<" />
          <RotaryDial cx={52} cy={99} r={7.5} angleDeg={0} dialColor="#F8FAFC" ringColor="#64748B" label="Tt (s)" />
        </g>
      )}

      {/* N. Service Socket Outlet (Schneider Acti9 iPC Schuko) */}
      {component.type === 'SERVICE_SOCKET' && (
        <g>
          <text x={8} y={topShoulderY + 10.5} fontSize="7.4" fontWeight="800" fill="#009E49" className="select-none">
            Schneider Acti9 iPC
          </text>
          <circle cx={w / 2} cy={midY + 3} r={31} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={1.2} />
          <circle cx={w / 2} cy={midY + 3} r={24} fill="#CBD5E1" stroke="#94A3B8" strokeWidth={0.8} />
          <circle cx={w / 2 - 11} cy={midY + 3} r={4} fill="#1E293B" />
          <circle cx={w / 2 + 11} cy={midY + 3} r={4} fill="#1E293B" />
          <rect x={w / 2 - 2.5} y={midY - 24} width={5} height={7} rx={1} fill="#64748B" />
          <rect x={w / 2 - 2.5} y={midY + 23} width={5} height={7} rx={1} fill="#64748B" />
          <text x={w / 2} y={midY - 8} textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#475569">
            16A
          </text>
          <text x={w / 2} y={midY + 17} textAnchor="middle" fontSize="6.8" fontWeight="600" fill="#475569">
            250V~
          </text>
        </g>
      )}

      {/* O. DC Power Supplies (3 Distinct Authentic Silhouettes, Height-Aware) */}
      {component.type === 'DC_PSU' && (
        component.brand === 'meanwell' ? (
          <g>
            {/* MEAN WELL NDR-240-24 Aluminum Chassis (H=192, Top DC / Bot AC) */}
            <rect x={4} y={bodyTop} width={w - 8} height={bodyH} rx={2.5} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.9} />
            {[0, 1, 2].map((i) => (
              <rect key={i} x={10} y={bodyTop + 4 + i * 4.5} width={w - 20} height={2} rx={0.8} fill="#64748B" opacity={0.65} />
            ))}
            <rect x={8} y={bodyTop + 20} width={w - 16} height={Math.max(58, bodyH - 42)} rx={2.5} fill="#0F4C81" stroke="#0C3B66" strokeWidth={0.9} />
            <text x={14} y={bodyTop + 34} fontSize="8.5" fontWeight="800" fill="#FFFFFF">
              MEAN WELL
            </text>
            <text x={14} y={bodyTop + 45} fontSize="7.5" fontWeight="700" fill="#BAE6FD" className="font-mono-tabular">
              {component.series}
            </text>
            <text x={14} y={bodyTop + 57} fontSize="6.8" fill="#E0F2FE" className="font-mono-tabular">
              {`OUT: 24VDC ${component.ratingA}A`}
            </text>
            <text x={14} y={bodyTop + 68} fontSize="6.5" fill="#93C5FD" className="font-mono-tabular">
              {`${Math.round(component.ratingA * 24)}W · IN: 100-240V~`}
            </text>
            <circle cx={w - 24} cy={bodyTop + 36} r={5.2} fill="#F97316" stroke="#C2410C" strokeWidth={0.8} />
            <line x1={w - 26.5} y1={bodyTop + 36} x2={w - 21.5} y2={bodyTop + 36} stroke="#FFFFFF" strokeWidth={1.1} />
            <text x={w - 24} y={bodyTop + 47} textAnchor="middle" fontSize="5" fill="#E0F2FE">
              +V ADJ
            </text>
            <circle cx={w - 24} cy={bodyTop + 62} r={4} fill={isEnergized ? '#22C55E' : '#475569'} stroke="#0F172A" strokeWidth={0.6} />
            <text x={w - 24} y={bodyTop + 72} textAnchor="middle" fontSize="5.2" fontWeight="700" fill="#FFFFFF">
              DC OK
            </text>
            {[0, 1].map((i) => (
              <rect key={i} x={10} y={bodyBot - 13 + i * 5} width={w - 20} height={2} rx={0.8} fill="#64748B" opacity={0.65} />
            ))}
          </g>
        ) : component.brand === 'omron' ? (
          <g>
            {/* Omron S8VK-C06024 Metallic Black/Slate (2M, Top AC / Bot DC) */}
            <rect x={4} y={bodyTop} width={w - 8} height={bodyH} rx={2.5} fill="#334155" stroke="#0F172A" strokeWidth={0.9} />
            {[0, 1, 2].map((i) => (
              <rect key={i} x={9} y={bodyTop + 4 + i * 4.2} width={w - 18} height={1.8} rx={0.8} fill="#0F172A" />
            ))}
            <rect x={8} y={bodyTop + 19} width={w - 16} height={bodyH - 36} rx={2} fill="#1E293B" stroke="#475569" strokeWidth={0.7} />
            <text x={w / 2} y={bodyTop + 31} textAnchor="middle" fontSize="7.4" fontWeight="800" fill="#38BDF8">
              OMRON S8VK
            </text>
            <circle cx={17} cy={bodyTop + 43} r={3.5} fill={isEnergized ? '#22C55E' : '#64748B'} />
            <text x={25} y={bodyTop + 45.5} fontSize="6.4" fontWeight="700" fill="#E2E8F0">
              DC ON
            </text>
            <circle cx={w - 19} cy={bodyTop + 43} r={4} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.7} />
            <line x1={w - 21} y1={bodyTop + 43} x2={w - 17} y2={bodyTop + 43} stroke="#0F172A" strokeWidth={1} />
            <text x={w / 2} y={bodyTop + 59} textAnchor="middle" fontSize="6.8" fontWeight="700" fill="#CBD5E1" className="font-mono-tabular">
              {`24VDC · ${component.ratingA}A (${Math.round(component.ratingA * 24)}W)`}
            </text>
            {[0, 1].map((i) => (
              <rect key={i} x={9} y={bodyBot - 11 + i * 4.5} width={w - 18} height={2} rx={0.8} fill="#0F172A" />
            ))}
          </g>
        ) : (
          <g>
            {/* Schneider Modicon ABLM1A24025 Class II Modular White/Anthracite (3M) */}
            <rect x={2} y={topShoulderY} width={w - 4} height={10} fill="#1E293B" />
            <text x={10} y={topShoulderY + 7.2} fontSize="6.5" fontWeight="800" fill="#4ADE80">
              Schneider Modicon
            </text>
            {[0, 1].map((i) => (
              <rect key={i} x={10} y={bodyTop + 12 + i * 5} width={w - 20} height={2} rx={1} fill="#CBD5E1" />
            ))}
            {/* Anthracite central status module */}
            <rect x={10} y={bodyTop + 26} width={w - 20} height={38} rx={2.5} fill="#334155" stroke="#1E293B" strokeWidth={0.8} />
            <circle cx={24} cy={bodyTop + 39} r={3.8} fill={isEnergized ? '#22C55E' : '#64748B'} stroke="#0F172A" strokeWidth={0.6} />
            <text x={32} y={bodyTop + 41.5} fontSize="6.4" fontWeight="700" fill="#F8FAFC">
              DC OK
            </text>
            <circle cx={w - 24} cy={bodyTop + 39} r={4.2} fill="#CBD5E1" stroke="#475569" strokeWidth={0.7} />
            <line x1={w - 26} y1={bodyTop + 39} x2={w - 22} y2={bodyTop + 39} stroke="#0F172A" strokeWidth={1.1} />
            <text x={w / 2} y={bodyTop + 56} textAnchor="middle" fontSize="8.8" fontWeight="800" fill="#FFFFFF" className="font-mono-tabular">
              {`24VDC · ${component.ratingA}A`}
            </text>
            <text x={w / 2} y={bodyBot - 4} textAnchor="middle" fontSize="6.2" fontWeight="700" fill="#475569">
              {`ABLM1A24025 · ${Math.round(component.ratingA * 24)}W Class II`}
            </text>
          </g>
        )
      )}

      {/* P. Meters (iEM2050 1M · iEM2150 2M · PowerLogic iEM3255 5M, Height-Aware) */}
      {component.type === 'METER' && (
        component.catalogId === 'cat-meter-iem3255' ? (
          <g>
            {/* Top Center Grey 4-Pin Pluggable Terminal Block (V0, NC, B-, A+) + Upper DIN Housing Vents */}
            <rect x={87} y={0.5} width={86} height={25.5} rx={2} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.9} />
            {[109.7, 130, 150.8].map((vx) => (
              <line key={vx} x1={vx} y1={1} x2={vx} y2={25.5} stroke="#94A3B8" strokeWidth={0.6} />
            ))}
            {[188, 197, 206, 215, 224].map((vx) => (
              <rect key={vx} x={vx} y={4} width={4} height={8} rx={0.8} fill="#CBD5E1" />
            ))}

            {/* Upper Stepped Faceplate Bevel & Standards Band */}
            <rect x={2} y={topShoulderY} width={w - 4} height={9} fill="#F1F5F9" />
            <text x={12} y={topShoulderY + 6.8} fontSize="4.6" fontWeight="700" fill="#64748B" className="select-none font-mono-tabular">
              CE · M21 · 0120 · EAC
            </text>
            {/* Signature Schneider Green Top Stripe */}
            <rect x={6} y={topShoulderY + 9.5} width={w - 12} height={3.5} rx={0.8} fill="#009E49" />

            {/* Left Brand, Model & Nameplate Specs */}
            <text x={11} y={topShoulderY + 22} fontSize="8.8" fontWeight="800" fill="#009E49" className="select-none">
              Schneider
            </text>
            <text x={11} y={topShoulderY + 29} fontSize="6.4" fontWeight="700" fill="#009E49" className="select-none">
              Electric
            </text>
            <text x={11} y={topShoulderY + 39} fontSize="7.4" fontWeight="800" fill="#334155" className="select-none">
              iEM3255
            </text>
            <text x={11} y={topShoulderY + 75} fontSize="5.1" fontWeight="600" fill="#475569" className="select-none font-mono-tabular">
              3×100V(173V)...3×277V(480V)~
            </text>
            <text x={11} y={topShoulderY + 83} fontSize="5.1" fontWeight="600" fill="#475569" className="select-none font-mono-tabular">
              50/60Hz, 10VA · Uimp 6kV
            </text>
            <text x={11} y={topShoulderY + 91} fontSize="5.0" fontWeight="600" fill="#475569" className="select-none font-mono-tabular">
              0,05-5(6)A · Cl. 0,5S (Cl. C)
            </text>
            <text x={11} y={botShoulderY - 5} fontSize="4.7" fontWeight="600" fill="#64748B" className="select-none font-mono-tabular">
              S/N: 1016202080
            </text>

            {/* Center-Left Metrological LEDs (ON & 5000 imp/kWh) */}
            <text x={114} y={topShoulderY + 27} textAnchor="end" fontSize="5.2" fontWeight="700" fill="#475569" className="select-none">
              ON
            </text>
            <rect x={117} y={topShoulderY + 22} width={5.5} height={5.5} rx={1} fill={isEnergized ? '#22C55E' : '#334155'} stroke="#1E293B" strokeWidth={0.5} />
            <text x={114} y={topShoulderY + 41} textAnchor="end" fontSize="4.8" fontWeight="700" fill="#475569" className="select-none">
              5000 imp/kWh
            </text>
            <rect x={117} y={topShoulderY + 36} width={5.5} height={5.5} rx={1} fill={isEnergized ? '#EF4444' : '#334155'} stroke="#1E293B" strokeWidth={0.5} />

            {/* Right Wide Backlit Monochrome LCD Display */}
            <rect x={128} y={topShoulderY + 17} width={w - 138} height={47} rx={2.5} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.9} />
            <rect
              x={131}
              y={topShoulderY + 20}
              width={w - 144}
              height={41}
              rx={1.5}
              fill={isEnergized ? '#A7BE9B' : '#7D8B78'}
              stroke="#475569"
              strokeWidth={0.7}
            />
            <text x={131 + (w - 144) / 2} y={topShoulderY + 38} textAnchor="middle" fontSize="13.5" fontWeight="800" fill="#0F172A" className="font-mono-tabular select-none">
              {isEnergized ? `${(elecState?.currentA || 0).toFixed(1)} A` : '0.0 A'}
            </text>
            <text x={131 + (w - 144) / 2} y={topShoulderY + 52} textAnchor="middle" fontSize="7.4" fontWeight="700" fill="#1E293B" className="font-mono-tabular select-none">
              {isEnergized ? `3~ ${elecState?.voltageV || 400}V · kWh` : '3~ --- V · STANDBY'}
            </text>

            {/* 3 Grey Tactile Navigation Keys Below LCD: ∇, OK, ESC + Config/Reset */}
            {[
              { lbl: '∇', x: 129 },
              { lbl: 'OK', x: 168 },
              { lbl: 'ESC', x: 207 },
            ].map((btn) => (
              <g key={btn.lbl}>
                <rect x={btn.x} y={topShoulderY + 71} width={31} height={13} rx={2} fill="#94A3B8" stroke="#475569" strokeWidth={0.8} />
                <text x={btn.x + 15.5} y={topShoulderY + 80} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#0F172A" className="select-none">
                  {btn.lbl}
                </text>
              </g>
            ))}
            <path d={`M 183.5 ${topShoulderY + 85} V ${topShoulderY + 90} H 222.5 V ${topShoulderY + 85}`} fill="none" stroke="#475569" strokeWidth={0.75} />
            <rect x={191} y={topShoulderY + 86.5} width={24} height={6} fill="#FFFFFF" />
            <text x={203} y={topShoulderY + 91.2} textAnchor="middle" fontSize="4.8" fontWeight="700" fill="#334155" className="select-none">
              Config
            </text>
            <text x={222.5} y={topShoulderY + 91.2} textAnchor="middle" fontSize="4.6" fontWeight="600" fill="#475569" className="select-none">
              Reset
            </text>

            {/* Bottom Terminal Skirt Details: High-Voltage Warning Triangle, V1..Vn Slot & (I1)(I2)(I3) Group Labels */}
            <polygon
              points={`13,${botShoulderY + 7} 7,${botShoulderY + 18} 19,${botShoulderY + 18}`}
              fill="#FFFFFF"
              stroke="#334155"
              strokeWidth={0.8}
            />
            <text x={13} y={botShoulderY + 16.5} textAnchor="middle" fontSize="6.5" fontWeight="800" fill="#334155" className="select-none">
              ⚡
            </text>
            <rect x={20} y={botShoulderY + 11.2} width={77} height={13} rx={2.5} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.7} />
            {[
              { lbl: '(I1)', cx: 2.44 * MOD_WIDTH },
              { lbl: '(I2)', cx: 3.34 * MOD_WIDTH },
              { lbl: '(I3)', cx: 4.24 * MOD_WIDTH },
            ].map((grp) => (
              <text
                key={grp.lbl}
                x={grp.cx}
                y={botShoulderY + 1.5}
                textAnchor="middle"
                fontSize="5.2"
                fontWeight="800"
                fill="#1E293B"
                className="select-none font-mono-tabular"
              >
                {grp.lbl}
              </text>
            ))}
          </g>
        ) : (
          <g>
            {/* Acti9 iEM2050 (1M, H=164) or iEM2150 (2M, H=152) */}
            <text x={w / 2} y={topShoulderY + 10.5} textAnchor="middle" fontSize={w < 70 ? '6.2' : '7.8'} fontWeight="800" fill="#009E49" className="select-none">
              {w < 70 ? 'Schneider' : 'Schneider Acti9'}
            </text>
            <rect x={w < 70 ? 5 : 9} y={topShoulderY + 14} width={w - (w < 70 ? 10 : 18)} height={Math.max(40, bodyH - 34)} rx={3} fill="#0F172A" stroke="#334155" strokeWidth={1} />
            <rect x={w < 70 ? 7.5 : 13} y={topShoulderY + 17.5} width={w - (w < 70 ? 15 : 26)} height={Math.max(33, bodyH - 41)} rx={2} fill={isEnergized ? '#064E3B' : '#1E293B'} />
            <text x={w / 2} y={topShoulderY + 34} textAnchor="middle" fontSize={w < 70 ? '8.5' : '11.5'} fontWeight="700" fill={isEnergized ? '#6EE7B7' : '#64748B'} className="font-mono-tabular">
              {isEnergized ? `${(elecState?.currentA || 0).toFixed(1)}A` : '0.0A'}
            </text>
            <text x={w / 2} y={topShoulderY + 46} textAnchor="middle" fontSize={w < 70 ? '6.2' : '7.8'} fill={isEnergized ? '#A7F3D0' : '#64748B'} className="font-mono-tabular">
              {isEnergized ? `${elecState?.voltageV || 230}V` : '--- V'}
            </text>
            <circle cx={w < 70 ? 12 : 18} cy={botShoulderY - 12} r={2.6} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
            <text x={w < 70 ? w / 2 + 5 : w / 2} y={botShoulderY - 9.5} textAnchor="middle" fontSize={w < 70 ? '5.6' : '7.2'} fontWeight="700" fill="#334155">
              {w < 70 ? 'iEM2050' : 'iEM2150'}
            </text>
          </g>
        )
      )}

      {/* Q. PLCs (Siemens S7-1200 · Schneider Modicon M221 · Mitsubishi FX5U · Mitsubishi Alpha2) */}
      {component.type === 'PLC_CPU' && (() => {
        const diTerminals = terminals.filter((t) => t.role === 'DI');
        const doTerminals = terminals.filter((t) => t.role === 'DO');

        if (component.catalogId === 'cat-plc-siemens') {
          // Authentic Siemens SIMATIC S7-1200 CPU 1214C (6M, H=164)
          return (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              {/* Top & Bottom hinged dark charcoal I/O terminal cover doors */}
              <rect x={4} y={topShoulderY + 1} width={w - 8} height={9} rx={1.5} fill="#27313D" />
              <rect x={4} y={botShoulderY - 10} width={w - 8} height={9} rx={1.5} fill="#27313D" />
              {/* Left Status LED Column (RUN/STOP · ERROR · MAINT) */}
              <rect x={8} y={topShoulderY + 14} width={66} height={bodyH - 28} rx={2} fill="#DDE3E9" stroke="#94A3B8" strokeWidth={0.8} />
              <text x={13} y={topShoulderY + 25} fontSize="6.5" fontWeight="800" fill="#009999">
                SIEMENS
              </text>
              <text x={13} y={topShoulderY + 34} fontSize="6" fontWeight="700" fill="#1E293B">
                S7-1200 1214C
              </text>
              {[
                { lbl: 'RUN/STOP', on: isClosed && elecState?.supplyOk, col: '#22C55E', off: '#F59E0B' },
                { lbl: 'ERROR', on: component.tripped, col: '#EF4444', off: '#94A3B8' },
                { lbl: 'MAINT', on: false, col: '#F59E0B', off: '#94A3B8' },
              ].map((led, idx) => (
                <g key={led.lbl}>
                  <rect x={14} y={topShoulderY + 42 + idx * 12} width={6} height={5} rx={1} fill={led.on ? led.col : elecState?.supplyOk && idx === 0 ? led.off : '#64748B'} />
                  <text x={24} y={topShoulderY + 46.5 + idx * 12} fontSize="5.4" fontWeight="700" fill="#334155">
                    {led.lbl}
                  </text>
                </g>
              ))}
              {/* Right DI / DQ LED matrices + PROFINET RJ45 */}
              <rect x={80} y={topShoulderY + 14} width={w - 88} height={bodyH - 28} rx={2} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={0.8} />
              <text x={87} y={topShoulderY + 24} fontSize="5.8" fontWeight="700" fill="#334155">
                DI a.0..b.5
              </text>
              {diTerminals.slice(0, 14).map((t, idx) => (
                <rect
                  key={t.id}
                  x={87 + (idx % 7) * 20}
                  y={topShoulderY + 28 + Math.floor(idx / 7) * 9}
                  width={12}
                  height={5}
                  rx={1}
                  fill={isClosed && (elecState?.terminals[t.id]?.energized || elecState?.supplyOk) ? '#22C55E' : '#CBD5E1'}
                />
              ))}
              <text x={87} y={topShoulderY + 54} fontSize="5.8" fontWeight="700" fill="#334155">
                DQ a.0..b.1
              </text>
              {doTerminals.slice(0, 10).map((t, idx) => (
                <rect
                  key={t.id}
                  x={87 + (idx % 5) * 20}
                  y={topShoulderY + 58 + Math.floor(idx / 5) * 9}
                  width={12}
                  height={5}
                  rx={1}
                  fill={isClosed && elecState?.terminals[t.id]?.energized ? '#F59E0B' : '#CBD5E1'}
                />
              ))}
              {/* PROFINET RJ45 Port + MC Card Hatch */}
              <rect x={w - 50} y={botShoulderY - 36} width={34} height={20} rx={2} fill="#1E293B" stroke="#475569" strokeWidth={0.8} />
              <rect x={w - 43} y={botShoulderY - 32} width={20} height={12} rx={1} fill="#0F172A" />
              <text x={w - 33} y={botShoulderY - 39} textAnchor="middle" fontSize="4.8" fontWeight="700" fill="#475569">
                PROFINET
              </text>
            </g>
          );
        }

        if (component.catalogId === 'cat-plc-mitsubishi-alpha') {
          // Authentic Mitsubishi ALPHA2 XL AL2-14MR-D (7M: Backlit 4-Line HMI LCD + Keypad)
          return (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              <rect x={6} y={bodyTop} width={w - 12} height={bodyH} rx={3} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.9} />
              <text x={14} y={bodyTop + 12} fontSize="7.5" fontWeight="900" fill="#E60012">
                MITSUBISHI ALPHA2
              </text>
              {/* Backlit 4-line HMI LCD */}
              <rect x={14} y={bodyTop + 17} width={w * 0.52} height={bodyH - 25} rx={3} fill="#1E293B" stroke="#475569" strokeWidth={1} />
              <rect x={19} y={bodyTop + 21} width={w * 0.52 - 10} height={bodyH - 33} rx={2} fill={elecState?.supplyOk ? '#115E59' : '#334155'} />
              <text x={25} y={bodyTop + 34} fontSize="8" fontWeight="700" fill={elecState?.supplyOk ? '#99F6E4' : '#94A3B8'} className="font-mono-tabular">
                {isClosed && elecState?.supplyOk ? 'AL2-14MR RUN' : 'AL2-14MR STOP'}
              </text>
              <text x={25} y={bodyTop + 46} fontSize="6.6" fill="#CBD5E1" className="font-mono-tabular">
                {`IN:8  OUT:6 (RLY)`}
              </text>
              {/* Keypad buttons: ESC / OK / + / - / 4-way cursor */}
              <g transform={`translate(${w * 0.52 + 24}, ${bodyTop + 19})`}>
                {[
                  { x: 0, y: 0, l: 'ESC' },
                  { x: 34, y: 0, l: 'OK' },
                  { x: 0, y: 20, l: '+' },
                  { x: 34, y: 20, l: '-' },
                ].map((b) => (
                  <g key={b.l}>
                    <rect x={b.x} y={b.y} width={26} height={15} rx={2} fill="#334155" stroke="#0F172A" strokeWidth={0.7} />
                    <text x={b.x + 13} y={b.y + 10} textAnchor="middle" fontSize="6" fontWeight="700" fill="#F8FAFC">
                      {b.l}
                    </text>
                  </g>
                ))}
                <circle cx={92} cy={18} r={16} fill="#475569" stroke="#1E293B" strokeWidth={0.8} />
                <text x={92} y={10} textAnchor="middle" fontSize="5.5" fill="#F8FAFC">
                  ▲
                </text>
                <text x={92} y={29} textAnchor="middle" fontSize="5.5" fill="#F8FAFC">
                  ▼
                </text>
                <text x={82} y={20} textAnchor="middle" fontSize="5.5" fill="#F8FAFC">
                  ◀
                </text>
                <text x={102} y={20} textAnchor="middle" fontSize="5.5" fill="#F8FAFC">
                  ▶
                </text>
              </g>
            </g>
          );
        }

        if (component.catalogId === 'cat-plc-schneider') {
          // Authentic Schneider Modicon M221 TM221CE16R (5M: Anthracite + Vivid Green Banner + Dual RJ45 + USB/SD)
          return (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              <rect x={5} y={bodyTop} width={w - 10} height={bodyH} rx={3} fill="#1E293B" stroke="#0F172A" strokeWidth={1} />
              <rect x={5} y={bodyTop} width={w - 10} height={13} rx={2} fill="#16A34A" />
              <text x={12} y={bodyTop + 9.2} fontSize="7.4" fontWeight="800" fill="#FFFFFF">
                Schneider Modicon M221
              </text>
              {/* Left USB / SD hatch + RUN/STOP */}
              <rect x={11} y={bodyTop + 18} width={44} height={bodyH - 24} rx={2} fill="#334155" stroke="#475569" strokeWidth={0.7} />
              <circle cx={19} cy={bodyTop + 26} r={2.4} fill={elecState?.supplyOk ? '#22C55E' : '#64748B'} />
              <text x={25} y={bodyTop + 28} fontSize="5.4" fontWeight="700" fill="#E2E8F0">
                PWR
              </text>
              <circle cx={19} cy={bodyTop + 36} r={2.4} fill={isClosed && elecState?.supplyOk ? '#22C55E' : '#F59E0B'} />
              <text x={25} y={bodyTop + 38} fontSize="5.4" fontWeight="700" fill="#E2E8F0">
                RUN
              </text>
              <rect x={16} y={bodyTop + 46} width={16} height={9} rx={1} fill="#0F172A" />
              <text x={35} y={bodyTop + 52.5} fontSize="4.6" fill="#CBD5E1">
                USB
              </text>
              {/* Right IN/OUT LED matrix + ETH/SL1 RJ45 jacks */}
              {diTerminals.slice(0, 8).map((t, idx) => (
                <rect key={t.id} x={64 + idx * 14} y={bodyTop + 21} width={9} height={5} rx={1} fill={isClosed && elecState?.supplyOk ? '#22C55E' : '#334155'} />
              ))}
              {doTerminals.slice(0, 7).map((t, idx) => (
                <rect key={t.id} x={64 + idx * 14} y={bodyTop + 31} width={9} height={5} rx={1} fill={isClosed && elecState?.terminals[t.id]?.energized ? '#F59E0B' : '#334155'} />
              ))}
              <rect x={w - 64} y={bodyTop + 42} width={22} height={18} rx={2} fill="#0F172A" stroke="#64748B" strokeWidth={0.7} />
              <text x={w - 53} y={bodyTop + 66} textAnchor="middle" fontSize="4.8" fill="#94A3B8">
                ETH
              </text>
              <rect x={w - 36} y={bodyTop + 42} width={22} height={18} rx={2} fill="#0F172A" stroke="#64748B" strokeWidth={0.7} />
              <text x={w - 25} y={bodyTop + 66} textAnchor="middle" fontSize="4.8" fill="#94A3B8">
                SL1
              </text>
            </g>
          );
        }

        // Mitsubishi MELSEC iQ-F FX5U Family (16MR/32MR/48MR/64MR/32MT)
        const ledAvailW = Math.max(40, w - 82);
        const maxLeds = Math.max(4, Math.min(10, Math.floor(ledAvailW / 16)));
        const ledStep = Math.min(18, Math.floor(ledAvailW / Math.max(1, maxLeds)));
        return (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            <rect x={5} y={bodyTop} width={w - 10} height={bodyH} rx={3} fill="#27272A" stroke="#0F172A" strokeWidth={1} />
            <g transform={`translate(11, ${bodyTop + 5})`}>
              <polygon points="4,0 6,3.5 2,3.5" fill="#E60012" />
              <polygon points="2,3.5 4,7 0,7" fill="#E60012" />
              <polygon points="6,3.5 8,7 4,7" fill="#E60012" />
            </g>
            <text x={23} y={bodyTop + 11.5} fontSize="8" fontWeight="700" fill="#F1F5F9">
              {component.series}
            </text>
            <g>
              <circle cx={16} cy={bodyTop + 21} r={2.6} fill={elecState?.supplyOk ? '#22C55E' : '#475569'} />
              <text x={22} y={bodyTop + 23.2} fontSize="5.8" fill="#CBD5E1">
                PWR
              </text>
              <circle cx={48} cy={bodyTop + 21} r={2.6} fill={isClosed && elecState?.supplyOk ? '#22C55E' : elecState?.supplyOk ? '#FACC15' : '#475569'} />
              <text x={54} y={bodyTop + 23.2} fontSize="5.8" fill="#CBD5E1">
                RUN
              </text>
              <circle cx={80} cy={bodyTop + 21} r={2.6} fill={component.tripped ? '#EF4444' : '#475569'} />
              <text x={86} y={bodyTop + 23.2} fontSize="5.8" fill="#CBD5E1">
                ERR
              </text>
            </g>

            <text x={11} y={bodyTop + 36} fontSize="5.8" fontWeight="600" fill="#94A3B8">
              IN
            </text>
            {diTerminals.slice(0, maxLeds).map((t, idx) => {
              const active = isClosed && (elecState?.terminals[t.id]?.energized || elecState?.supplyOk);
              return (
                <g key={t.id}>
                  <rect x={28 + idx * ledStep} y={bodyTop + 30} width={Math.min(10, ledStep - 4)} height={5.2} rx={1} fill={active ? '#22C55E' : '#3F3F46'} />
                  <text x={28 + idx * ledStep + Math.min(5, (ledStep - 4) / 2)} y={bodyTop + 42} textAnchor="middle" fontSize="4.8" fill="#94A3B8">
                    {t.label}
                  </text>
                </g>
              );
            })}

            <text x={11} y={bodyTop + 57} fontSize="5.8" fontWeight="600" fill="#94A3B8">
              OUT
            </text>
            {doTerminals.slice(0, maxLeds).map((t, idx) => {
              const active = isClosed && Boolean(elecState?.terminals[t.id]?.energized);
              return (
                <g key={t.id}>
                  <rect x={28 + idx * ledStep} y={bodyTop + 51} width={Math.min(10, ledStep - 4)} height={5.2} rx={1} fill={active ? '#F59E0B' : '#3F3F46'} />
                  <text x={28 + idx * ledStep + Math.min(5, (ledStep - 4) / 2)} y={bodyTop + 63} textAnchor="middle" fontSize="4.8" fill="#94A3B8">
                    {t.label}
                  </text>
                </g>
              );
            })}

            {/* Built-in Ethernet RJ45 + RS485 Green Block */}
            <rect x={w - 42} y={bodyTop + 41} width={18} height={17} rx={1.5} fill="#0F172A" stroke="#52525B" strokeWidth={0.8} />
            <rect x={w - 21} y={bodyTop + 41} width={11} height={17} rx={1.5} fill="#15803D" stroke="#22C55E" strokeWidth={0.6} />
          </g>
        );
      })()}

      {/* R. PLC Expansion I/O: ABB AC500 DX581 vs Mitsubishi FX5-16EX */}
      {component.type === 'PLC_IO' && (
        component.brand === 'abb' ? (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            {/* ABB AC500-eCo DX581 (4M Light Grey + Vivid Safety-Yellow/Orange Left Strip) */}
            <rect x={5} y={bodyTop} width={w - 10} height={bodyH} rx={2.5} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.9} />
            <rect x={5} y={bodyTop} width={14} height={bodyH} rx={2} fill="#F59E0B" />
            <text x={24} y={bodyTop + 12} fontSize="7.4" fontWeight="900" fill="#E11D48">
              ABB AC500 DX581
            </text>
            {/* Input & Output LED arrays */}
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <g key={i}>
                <rect x={26 + i * 21} y={bodyTop + 22} width={14} height={6} rx={1} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
                <text x={33 + i * 21} y={bodyTop + 36} textAnchor="middle" fontSize="5" fontWeight="700" fill="#475569">
                  I{i}
                </text>
                <rect x={26 + i * 21} y={bodyTop + 44} width={14} height={6} rx={1} fill={isClosed && isEnergized ? '#F59E0B' : '#94A3B8'} />
                <text x={33 + i * 21} y={bodyTop + 58} textAnchor="middle" fontSize="5" fontWeight="700" fill="#475569">
                  Q{i}
                </text>
              </g>
            ))}
          </g>
        ) : (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            {/* Mitsubishi MELSEC FX5-16EX/ES (2.5M Dark Charcoal) */}
            <rect x={5} y={bodyTop} width={w - 10} height={bodyH} rx={2.5} fill="#27272A" stroke="#0F172A" strokeWidth={0.9} />
            <g transform={`translate(11, ${bodyTop + 5})`}>
              <polygon points="3.5,0 5,3 2,3" fill="#E60012" />
              <polygon points="2,3 3.5,6 0.5,6" fill="#E60012" />
              <polygon points="5,3 6.5,6 3.5,6" fill="#E60012" />
            </g>
            <text x={22} y={bodyTop + 11.5} fontSize="7" fontWeight="700" fill="#F1F5F9">
              FX5-16EX
            </text>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <g key={i}>
                <rect x={12 + i * 13.5} y={bodyTop + 22} width={9} height={6} rx={1} fill={isEnergized ? '#22C55E' : '#3F3F46'} />
                <rect x={12 + i * 13.5} y={bodyTop + 34} width={9} height={6} rx={1} fill={isEnergized ? '#22C55E' : '#3F3F46'} />
              </g>
            ))}
            <text x={w / 2} y={bodyBot - 6} textAnchor="middle" fontSize="6.2" fontWeight="700" fill="#94A3B8">
              16PT DC INPUT
            </text>
          </g>
        )
      )}

      {/* S. MOXA MGate MB3170 Modbus Gateway (1.5M = 29×125mm slim portrait front view) */}
      {component.type === 'MODBUS_GATEWAY' && (() => {
        const isSlimFront = w <= 115;
        const rimW = isSlimFront ? 4 : 0;
        const bezelX = isSlimFront ? 2 + rimW : 4;
        const bezelW = isSlimFront ? w - rimW * 2 - 4 : w - 8;
        const bezelCenterX = bezelX + bezelW / 2;
        const portH = Math.min(22, Math.max(16, Math.round(bodyH * 0.115)));
        const portW = Math.min(25, Math.max(18, bezelW - 26));
        const portX = bezelCenterX - portW / 2;
        const ledBoxH = Math.min(40, Math.max(34, Math.round(bodyH * 0.22)));
        const badgeY = bodyTop + ledBoxH + 6;
        const port1Y = badgeY + 21;
        const port2Y = port1Y + portH + 15;

        const topTs = terminals.filter((t) => t.side === 'top');
        const botTs = terminals.filter((t) => t.side === 'bottom');
        const topXs = topTs.map((t) => t.slotOffset * MOD_WIDTH);
        const botXs = botTs.map((t) => t.slotOffset * MOD_WIDTH);
        const gxTop = topXs.length > 0 ? Math.max(3, Math.min(...topXs) - 8) : 4;
        const gwTop = topXs.length > 0 ? Math.min(w - gxTop - 3, Math.max(...topXs) - Math.min(...topXs) + 16) : Math.max(36, w - 8);
        const gxBot = botXs.length > 0 ? Math.max(3, Math.min(...botXs) - 8) : 4;
        const gwBot = botXs.length > 0 ? Math.min(w - gxBot - 3, Math.max(...botXs) - Math.min(...botXs) + 16) : Math.max(36, w - 8);

        return (
          <g>
            {/* Compact Top & Bottom Green Pluggable Euroblock Headers */}
            {hasTopTerms && (
              <g>
                <rect
                  x={gxTop}
                  y={1.5}
                  width={Math.max(36, gwTop)}
                  height={topShoulderY - 3}
                  rx={2.5}
                  fill="#15803D"
                  stroke="#14532D"
                  strokeWidth={0.9}
                />
                <rect
                  x={gxTop + 2.5}
                  y={4}
                  width={Math.max(30, gwTop - 5)}
                  height={topShoulderY - 12}
                  rx={1.5}
                  fill="#16A34A"
                  opacity={0.75}
                />
              </g>
            )}
            {hasBotTerms && (
              <g>
                <rect
                  x={gxBot}
                  y={botShoulderY + 1.5}
                  width={Math.max(36, gwBot)}
                  height={h - botShoulderY - 3}
                  rx={2.5}
                  fill="#15803D"
                  stroke="#14532D"
                  strokeWidth={0.9}
                />
                <rect
                  x={gxBot + 2.5}
                  y={botShoulderY + 8}
                  width={Math.max(30, gwBot - 5)}
                  height={h - botShoulderY - 12}
                  rx={1.5}
                  fill="#16A34A"
                  opacity={0.75}
                />
              </g>
            )}

            {/* Outer Light-Gray Molded Housing Edge Frame (29mm front silhouette) */}
            <rect
              x={2}
              y={bodyTop}
              width={w - 4}
              height={bodyH}
              rx={2.5}
              fill="#CBD5E1"
              stroke="#94A3B8"
              strokeWidth={0.85}
            />

            {/* Main Dark Front Bezel (1:1 match to reference photo) */}
            <rect
              x={bezelX}
              y={bodyTop}
              width={bezelW}
              height={bodyH}
              rx={2.2}
              fill="#111827"
              stroke="#0F172A"
              strokeWidth={0.9}
            />

            {/* Top Stepped Dark LED Block (PWR1, PWR2, RDY, P1) */}
            <rect
              x={bezelX + 2}
              y={bodyTop + 2.5}
              width={bezelW - 4}
              height={ledBoxH}
              rx={1.5}
              fill="#1E293B"
            />
            {[
              { label: 'PWR1', on: isEnergized, color: '#22C55E' },
              { label: 'PWR2', on: false, color: '#22C55E' },
              { label: 'RDY', on: isEnergized, color: '#22C55E' },
              { label: 'P1', on: isEnergized, color: '#F59E0B' },
            ].map((led, idx) => {
              const ly = bodyTop + 9 + idx * ((ledBoxH - 12) / 3);
              return (
                <g key={led.label}>
                  <circle
                    cx={bezelX + 11}
                    cy={ly}
                    r={2.1}
                    fill={led.on ? led.color : '#334155'}
                    stroke="#0F172A"
                    strokeWidth={0.6}
                  />
                  <text x={bezelX + 19.5} y={ly + 1.8} fontSize="4.8" fontWeight="700" fill="#CBD5E1" className="font-mono-tabular">
                    {led.label}
                  </text>
                </g>
              );
            })}

            {/* Bright Cyan/Teal MOXA Badge */}
            <rect
              x={bezelX + 2.5}
              y={badgeY}
              width={bezelW - 5}
              height={15}
              rx={1.5}
              fill="#00B4B8"
            />
            <text
              x={bezelCenterX}
              y={badgeY + 10.6}
              textAnchor="middle"
              fontSize="8.2"
              fontWeight="900"
              fill="#FFFFFF"
              letterSpacing="1"
            >
              MOXA
            </text>

            {/* Stacked Vertical RJ45 Ports: Ethernet 1 & Ethernet 2 */}
            {[
              { name: 'Ethernet 1', py: port1Y, active: isEnergized },
              { name: 'Ethernet 2', py: port2Y, active: false },
            ].map((port) => (
              <g key={port.name}>
                <rect
                  x={portX}
                  y={port.py}
                  width={portW}
                  height={portH}
                  rx={2}
                  fill="#CBD5E1"
                  stroke="#64748B"
                  strokeWidth={0.9}
                />
                <rect
                  x={portX + 3.2}
                  y={port.py + 3.2}
                  width={portW - 6.4}
                  height={portH - 6.4}
                  rx={1.2}
                  fill="#0F172A"
                />
                {/* Gold RJ45 pins & link LEDs */}
                <rect x={portX + 4.8} y={port.py + portH - 5.6} width={portW - 9.6} height={1.7} fill="#D97706" opacity={0.85} />
                <circle cx={portX + 4.8} cy={port.py + 4.8} r={1.2} fill={port.active ? '#22C55E' : '#475569'} />
                <circle cx={portX + portW - 4.8} cy={port.py + 4.8} r={1.2} fill={port.active ? '#F59E0B' : '#475569'} />
                <text
                  x={bezelCenterX}
                  y={port.py + portH + 7.8}
                  textAnchor="middle"
                  fontSize="4.9"
                  fontWeight="600"
                  fill="#CBD5E1"
                >
                  {port.name}
                </text>
              </g>
            ))}

            {/* Bottom MGate MB3170 Label on Bezel */}
            <text
              x={bezelCenterX}
              y={bodyBot - 13}
              textAnchor="middle"
              fontSize="5.8"
              fontWeight="700"
              fontStyle="italic"
              fill="#E2E8F0"
            >
              MGate
            </text>
            <text
              x={bezelCenterX}
              y={bodyBot - 4.5}
              textAnchor="middle"
              fontSize="6.2"
              fontWeight="800"
              fill="#FFFFFF"
            >
              MB3170
            </text>
          </g>
        );
      })()}

      {/* T. MOXA EDS-205 (25×100mm, 1M) & MOXA EDS-305 (54×135mm, 3M) Industrial Ethernet Switches */}
      {component.type === 'ETH_SWITCH' && (() => {
        const isEds205 =
          component.catalogId === 'cat-moxa-eds205' ||
          component.series?.includes('EDS-205') ||
          w <= 72;

        if (isEds205) {
          const finW = 6;
          const faceX = 3 + finW;
          const faceW = w - faceX - 2.5;
          const portW = Math.min(25, Math.max(16, faceW - 14));
          const portH = Math.min(20, Math.max(14, Math.floor((bodyH - 42) / 5.7)));
          const portGap = 3.2;
          const portsTopY = bodyTop + 26;
          const portX = faceX + faceW - portW - 3.5;

          return (
            <g>
              {/* Top Green 3-Pin Phoenix Power/Ground Block (V+, V-, FG) */}
              {hasTopTerms && (
                <g>
                  <rect
                    x={4}
                    y={1.5}
                    width={w - 8}
                    height={topShoulderY - 3}
                    rx={2.5}
                    fill="#15803D"
                    stroke="#14532D"
                    strokeWidth={0.9}
                  />
                  <rect
                    x={6}
                    y={3.5}
                    width={w - 12}
                    height={topShoulderY - 9}
                    rx={1.5}
                    fill="#16A34A"
                    opacity={0.72}
                  />
                </g>
              )}

              {/* Left Slim Ribbed Metallic Cooling Fins (Matching Photo 2 Reference) */}
              <rect
                x={2.5}
                y={bodyTop}
                width={finW}
                height={bodyH}
                rx={1.2}
                fill="#475569"
                stroke="#334155"
                strokeWidth={0.7}
              />
              {Array.from({ length: Math.max(8, Math.floor(bodyH / 4.5)) }).map((_, i) => (
                <line
                  key={i}
                  x1={3}
                  y1={bodyTop + 3.5 + i * 4.5}
                  x2={2.5 + finW - 0.5}
                  y2={bodyTop + 3.5 + i * 4.5}
                  stroke="#64748B"
                  strokeWidth={0.75}
                />
              ))}

              {/* Main Narrow Dark Anthracite Front Faceplate */}
              <rect
                x={faceX}
                y={bodyTop}
                width={faceW}
                height={bodyH}
                rx={1.5}
                fill="#27272A"
                stroke="#0F172A"
                strokeWidth={0.9}
              />

              {/* Top Cyan/Teal MOXA Badge */}
              <rect
                x={faceX + 2.5}
                y={bodyTop + 3.5}
                width={faceW - 5}
                height={11.5}
                rx={1.2}
                fill="#00B4B8"
              />
              <text
                x={faceX + faceW / 2}
                y={bodyTop + 11.4}
                textAnchor="middle"
                fontSize="6.6"
                fontWeight="900"
                fill="#FFFFFF"
                letterSpacing="0.8"
              >
                MOXA
              </text>

              {/* Power LED 'P' below MOXA badge */}
              <circle
                cx={faceX + 7}
                cy={bodyTop + 20}
                r={2}
                fill={isEnergized ? '#EAB308' : '#3F3F46'}
                stroke="#0F172A"
                strokeWidth={0.5}
              />
              <text x={faceX + 12.5} y={bodyTop + 21.8} fontSize="4.6" fontWeight="700" fill="#CBD5E1">
                P
              </text>

              {/* 5 Vertically Stacked RJ45 Ports (5 at top -> 1 at bottom, Photo 2) */}
              {[5, 4, 3, 2, 1].map((portNum, idx) => {
                const py = portsTopY + idx * (portH + portGap);
                const active = isEnergized && portNum >= 2;
                return (
                  <g key={portNum}>
                    <text
                      x={faceX + 4.8}
                      y={py + portH / 2 + 2.2}
                      textAnchor="middle"
                      fontSize="5.4"
                      fontWeight="800"
                      fill="#E2E8F0"
                      className="font-mono-tabular"
                    >
                      {portNum}
                    </text>
                    <rect
                      x={portX}
                      y={py}
                      width={portW}
                      height={portH}
                      rx={1.5}
                      fill="#94A3B8"
                      stroke="#475569"
                      strokeWidth={0.7}
                    />
                    <rect
                      x={portX + 2.8}
                      y={py + 2.5}
                      width={portW - 5.6}
                      height={portH - 5}
                      rx={1}
                      fill="#0F172A"
                    />
                    <rect x={portX + 4.5} y={py + portH - 4.8} width={portW - 9} height={1.4} fill="#D97706" opacity={0.85} />
                    <circle cx={portX + portW - 4.2} cy={py + 4} r={1.2} fill={active ? '#22C55E' : '#334155'} />
                    <circle cx={portX + portW - 4.2} cy={py + portH - 4.2} r={1.2} fill={active ? '#F59E0B' : '#334155'} />
                  </g>
                );
              })}

              {/* Bottom Model Caption */}
              <text
                x={faceX + faceW / 2}
                y={bodyBot - 4.5}
                textAnchor="middle"
                fontSize="5.2"
                fontWeight="800"
                fill="#E2E8F0"
                className="font-mono-tabular"
              >
                EDS-205
              </text>
            </g>
          );
        }
        const finW = 10;
        const faceX = 4 + finW;
        const faceW = w - faceX - 4;
        const blueW = Math.round(faceW * 0.56);
        const topDeckH = 18;
        const faceTop = bodyTop + topDeckH;
        const faceBot = bodyBot;
        const portW = Math.min(34, Math.max(22, Math.round(faceW * 0.25)));
        const portH = Math.min(30, Math.max(20, Math.round((faceBot - faceTop) * 0.165)));
        const colLeftX = faceX + 18;
        const colRightX = colLeftX + portW + 12;
        const row5Y = faceTop + Math.round((faceBot - faceTop) * 0.42);
        const row34Y = row5Y + portH + 9;
        const row12Y = row34Y + portH + 7;

        const renderRj45 = (portNum: number, px: number, py: number, labelSide: 'left' | 'right', active: boolean) => (
          <g key={portNum}>
            <rect
              x={px}
              y={py}
              width={portW}
              height={portH}
              rx={2}
              fill="#CBD5E1"
              stroke="#64748B"
              strokeWidth={0.9}
            />
            <rect
              x={px + 4}
              y={py + 4}
              width={portW - 8}
              height={portH - 8}
              rx={1.2}
              fill="#0F172A"
            />
            <rect x={px + 6} y={py + portH - 7} width={portW - 12} height={1.8} fill="#D97706" opacity={0.85} />
            <circle cx={px + 5.5} cy={py + 5} r={1.4} fill={active ? '#22C55E' : '#475569'} />
            <circle cx={px + portW - 5.5} cy={py + 5} r={1.4} fill={active ? '#F59E0B' : '#475569'} />
            <text
              x={labelSide === 'left' ? px - 5.5 : px + portW + 5.5}
              y={py + portH / 2 + 2.5}
              textAnchor="middle"
              fontSize="6.6"
              fontWeight="800"
              fill="#E2E8F0"
              className="font-mono-tabular"
            >
              {portNum}
            </text>
          </g>
        );

        return (
          <g>
            {/* Top Green 6-Pin Phoenix Terminal Block + Chassis Ground Screw Pad */}
            {hasTopTerms && (
              <g>
                <rect
                  x={10}
                  y={1.5}
                  width={Math.max(60, w * 0.72)}
                  height={topShoulderY - 3}
                  rx={3}
                  fill="#15803D"
                  stroke="#14532D"
                  strokeWidth={1}
                />
                <rect
                  x={w * 0.78}
                  y={2}
                  width={Math.max(18, w * 0.18)}
                  height={topShoulderY - 4}
                  rx={2.5}
                  fill="#334155"
                  stroke="#64748B"
                  strokeWidth={0.8}
                />
              </g>
            )}

            {/* Left Brushed Aluminum Ribbed Heatsink Edge (Matching Photo 2) */}
            <rect
              x={3}
              y={bodyTop}
              width={finW}
              height={bodyH}
              rx={1.5}
              fill="#CBD5E1"
              stroke="#94A3B8"
              strokeWidth={0.8}
            />
            {Array.from({ length: Math.max(8, Math.floor(bodyH / 6)) }).map((_, i) => (
              <line
                key={i}
                x1={3.5}
                y1={bodyTop + 4 + i * 6}
                x2={3 + finW - 0.5}
                y2={bodyTop + 4 + i * 6}
                stroke="#94A3B8"
                strokeWidth={0.9}
              />
            ))}

            {/* Top Dark Metallic Deck with Blue DIP Switch (1-5 PORT ALARM) */}
            <rect
              x={faceX}
              y={bodyTop}
              width={faceW}
              height={topDeckH}
              fill="#1E293B"
              stroke="#0F172A"
              strokeWidth={0.8}
            />
            <rect
              x={faceX + 8}
              y={bodyTop + 3.5}
              width={44}
              height={11}
              rx={1.2}
              fill="#0284C7"
              stroke="#38BDF8"
              strokeWidth={0.6}
            />
            {[0, 1, 2, 3, 4].map((d) => (
              <rect key={d} x={faceX + 12 + d * 7.8} y={bodyTop + 5.5} width={4} height={6.5} rx={0.6} fill="#F8FAFC" />
            ))}
            <text x={faceX + 58} y={bodyTop + 10.5} fontSize="4.6" fontWeight="700" fill="#94A3B8">
              ON · DIP 1-5 PORT ALARM
            </text>

            {/* Main Dark Charcoal Front Chassis */}
            <rect
              x={faceX}
              y={faceTop}
              width={faceW}
              height={faceBot - faceTop}
              rx={1.5}
              fill="#18181B"
              stroke="#0F172A"
              strokeWidth={0.9}
            />

            {/* Signature Moxa Diagonal Blue Split Strip on Left (Matching Photo 2) */}
            <path
              d={`M ${faceX} ${faceTop + 14} L ${faceX + faceW} ${faceTop} L ${faceX + faceW} ${faceTop + 16} L ${faceX + blueW} ${faceTop + 29} L ${faceX + blueW} ${faceBot} L ${faceX} ${faceBot} Z`}
              fill="#0284C7"
            />

            {/* Top MOXA Logo */}
            <text
              x={faceX + 34}
              y={faceTop + 21}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="900"
              fill="#FFFFFF"
              letterSpacing="1"
            >
              MOXA
            </text>

            {/* Vertical "EtherDevice Switch" Text on Right Dark Column */}
            <text
              x={faceX + faceW - 10}
              y={faceTop + 72}
              textAnchor="middle"
              fontSize="7"
              fontWeight="600"
              fill="#CBD5E1"
              transform={`rotate(-90 ${faceX + faceW - 10} ${faceTop + 72})`}
            >
              EtherDevice Switch
            </text>

            {/* Status LEDs on Blue Strip (PWR1, PWR2, FAULT) */}
            {[
              { label: 'PWR1', on: isEnergized, color: '#22C55E' },
              { label: 'PWR2', on: false, color: '#22C55E' },
              { label: 'FAULT', on: false, color: '#F59E0B' },
            ].map((led, idx) => {
              const ly = faceTop + 37 + idx * 12.5;
              return (
                <g key={led.label}>
                  <circle cx={faceX + 16} cy={ly} r={2.3} fill={led.on ? led.color : '#334155'} stroke="#0F172A" strokeWidth={0.5} />
                  <text x={faceX + 23} y={ly + 1.8} fontSize="5.4" fontWeight="700" fill="#E0F2FE">
                    {led.label}
                  </text>
                </g>
              );
            })}

            {/* 5 Ethernet Ports matching Photo 2 layout: Port 5 solo above 2x2 (3,4 / 1,2) */}
            {renderRj45(5, colLeftX, row5Y, 'left', isEnergized)}
            {renderRj45(3, colLeftX, row34Y, 'left', isEnergized)}
            {renderRj45(4, colRightX, row34Y, 'right', isEnergized)}
            {renderRj45(1, colLeftX, row12Y, 'left', isEnergized)}
            {renderRj45(2, colRightX, row12Y, 'right', false)}

            {/* Tiny 100M / 10M port speed marks */}
            <text x={colRightX + portW + 1} y={row34Y + portH + 3} fontSize="4" fontWeight="700" fill="#F59E0B">
              100M
            </text>
            <text x={colRightX + portW + 1} y={row12Y + portH + 2} fontSize="4" fontWeight="700" fill="#38BDF8">
              10M
            </text>

            {/* Bottom EDS-305 model caption */}
            <text
              x={faceX + 24}
              y={faceBot - 5}
              textAnchor="middle"
              fontSize="6.4"
              fontWeight="800"
              fill="#FFFFFF"
            >
              EDS-305
            </text>
          </g>
        );
      })()}

      {/* U. Omron G2RV-SR700 Ultra-Slim 0.5M Interface Relay (26px wide!) */}
      {component.type === 'RELAY_INTERFACE' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <rect x={3.5} y={bodyTop} width={w - 7} height={bodyH} rx={1.8} fill="#E2E8F0" stroke="#94A3B8" strokeWidth={0.8} />
          {/* Translucent Amber/Orange Plug-in Omron Relay Window */}
          <rect x={5.5} y={bodyTop + 10} width={w - 11} height={32} rx={1.5} fill="#FDBA74" fillOpacity={0.78} stroke="#EA580C" strokeWidth={0.7} />
          {/* Coil LED */}
          <circle cx={w / 2} cy={bodyTop + 18} r={2.5} fill={isClosed && isEnergized ? '#22C55E' : '#475569'} />
          {/* Iconic Blue Plastic Ejection Latch Clip */}
          <rect x={4.5} y={midY + 4} width={w - 9} height={11} rx={1.5} fill="#0284C7" stroke="#0369A1" strokeWidth={0.7} />
          <text
            x={w / 2}
            y={bodyBot - 8}
            textAnchor="middle"
            fontSize="5"
            fontWeight="800"
            fill="#0F172A"
            transform={`rotate(-90 ${w / 2} ${bodyBot - 14})`}
          >
            G2RV 24V
          </text>
        </g>
      )}

      {/* V. Schneider Preventa XPSUAB11AP Safety Relay (1.5M, H=164) */}
      {component.type === 'ESTOP_STATION' && (
        <g onClick={onToggleBreaker} className="cursor-pointer">
          <rect x={4} y={bodyTop} width={w - 8} height={bodyH} rx={2.5} fill="#334155" stroke="#1E293B" strokeWidth={0.9} />
          {/* Vivid Safety Yellow top hood */}
          <rect x={5} y={bodyTop + 1} width={w - 10} height={16} rx={1.5} fill="#FACC15" stroke="#CA8A04" strokeWidth={0.7} />
          <text x={w / 2} y={bodyTop + 11.5} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#713F12">
            Preventa XPS
          </text>
          {[
            { label: 'PWR', on: isEnergized, col: '#22C55E' },
            { label: 'K1', on: isClosed && isEnergized, col: '#22C55E' },
            { label: 'K2', on: isClosed && isEnergized, col: '#22C55E' },
            { label: 'ERR', on: !isClosed, col: '#EF4444' },
          ].map((led, idx) => (
            <g key={led.label}>
              <circle cx={13} cy={bodyTop + 26 + idx * 10} r={2.2} fill={led.on ? led.col : '#64748B'} />
              <text x={19} y={bodyTop + 28 + idx * 10} fontSize="5.2" fontWeight="700" fill="#F8FAFC">
                {led.label}
              </text>
            </g>
          ))}
          <rect x={w - 30} y={bodyTop + 26} width={20} height={24} rx={2} fill={isClosed ? '#16A34A' : '#DC2626'} stroke="#0F172A" strokeWidth={0.7} />
          <text x={w - 20} y={bodyTop + 40} textAnchor="middle" fontSize="5.8" fontWeight="800" fill="#FFFFFF">
            {isClosed ? 'SAFE' : 'TRIP'}
          </text>
          <RotaryDial cx={22} cy={bodyBot - 15} r={5.5} angleDeg={-15} dialColor="#CBD5E1" />
          <RotaryDial cx={w - 22} cy={bodyBot - 15} r={5.5} angleDeg={20} dialColor="#FACC15" />
        </g>
      )}

      {/* W. Linergy FM 4-Bar Cross-Module (4M, H=164) */}
      {component.type === 'CROSS_MODULE' && (
        <g>
          <rect x={5} y={bodyTop} width={w - 10} height={bodyH} rx={3} fill="#E0F2FE" stroke="#0284C7" strokeWidth={0.9} fillOpacity={0.68} />
          {[0, 1, 2, 3].map((barIdx) => {
            const step = (bodyH - 14) / 4;
            const by = bodyTop + 8 + barIdx * step;
            const barColors = ['#92400E', '#B45309', '#D97706', '#2563EB'];
            return (
              <g key={barIdx}>
                <rect x={10} y={by} width={w - 20} height={Math.min(12, step - 6)} rx={1.5} fill={barColors[barIdx]} opacity={0.9} />
                {[0, 1, 2, 3].map((sc) => (
                  <circle key={sc} cx={22 + sc * ((w - 44) / 3)} cy={by + Math.min(12, step - 6) / 2} r={3} fill="#FEF08A" stroke="#713F12" strokeWidth={0.6} />
                ))}
              </g>
            );
          })}
        </g>
      )}

      {/* X. Terminal Blocks: PT 2.5 Push-In Strip vs Omron XW5T Field Strip */}
      {component.type === 'TERMINAL_BLOCK' && (
        component.brand === 'omron' ? (
          <g>
            {/* Omron XW5T Screw-Clamp Field I/O Strip (Grey + Blue 0V rail + test comb) */}
            <rect x={4} y={bodyTop} width={w - 8} height={bodyH} rx={2} fill="#E2E8F0" stroke="#64748B" strokeWidth={0.9} />
            {[0, 1, 2, 3].map((sIdx) => {
              const sliceW = (w - 10) / 4;
              const sx = 5 + sIdx * sliceW;
              const isBlue = sIdx === 3;
              return (
                <g key={sIdx}>
                  <rect x={sx} y={bodyTop + 2} width={sliceW - 1} height={bodyH - 4} rx={1} fill={isBlue ? '#BFDBFE' : '#F1F5F9'} stroke="#94A3B8" strokeWidth={0.6} />
                  <rect x={sx + 2} y={midY - 6} width={sliceW - 5} height={12} rx={1} fill="#FFFFFF" stroke="#94A3B8" strokeWidth={0.5} />
                  <text x={sx + sliceW / 2} y={midY + 2} textAnchor="middle" fontSize="5.4" fontWeight="700" fill="#0F172A" className="font-mono-tabular">
                    {isBlue ? '0V' : `CH${sIdx + 1}`}
                  </text>
                </g>
              );
            })}
            <rect x={8} y={bodyTop + 9} width={w - 16} height={3.5} rx={1} fill="#0284C7" opacity={0.75} />
          </g>
        ) : (
          <g>
            {/* PT 2.5 Push-In 4-Way Modular Strip w/ Orange Spring Pushers */}
            <rect x={4} y={bodyTop} width={w - 8} height={bodyH} rx={2} fill="#D6D3D1" stroke="#78716C" strokeWidth={0.9} />
            {[0, 1, 2, 3].map((sIdx) => {
              const sliceW = (w - 10) / 4;
              const sx = 5 + sIdx * sliceW;
              return (
                <g key={sIdx}>
                  <rect x={sx} y={bodyTop + 2} width={sliceW - 1} height={bodyH - 4} rx={1} fill="#E7E5E4" stroke="#A8A29E" strokeWidth={0.6} />
                  <rect x={sx + sliceW / 2 - 2.8} y={bodyTop + 6} width={5.6} height={4.5} rx={0.8} fill="#F97316" stroke="#C2410C" strokeWidth={0.5} />
                  <rect x={sx + sliceW / 2 - 2.8} y={bodyBot - 10.5} width={5.6} height={4.5} rx={0.8} fill="#F97316" stroke="#C2410C" strokeWidth={0.5} />
                  <rect x={sx + 1.5} y={midY - 5.5} width={sliceW - 4} height={11} rx={1} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={0.5} />
                  <text x={sx + sliceW / 2} y={midY + 2.2} textAnchor="middle" fontSize="5.6" fontWeight="700" fill="#1E293B" className="font-mono-tabular">
                    {sIdx + 1}
                  </text>
                </g>
              );
            })}
            <rect x={8} y={bodyTop + 17} width={w - 16} height={3.5} rx={1} fill="#B45309" opacity={0.75} />
          </g>
        )
      )}

      {/* Screw Terminals (Top & Bottom) */}
      {terminals.map((term) => {
        const { cx, cy, hasTwoTier } = getTerminalLocalCoords(term, terminals, h, MOD_WIDTH);
        const tState = elecState?.terminals[term.id];
        const key = `${component.id}::${term.id}`;
        const sameSideCount = terminals.filter((t) => t.side === term.side).length;
        const density: 'standard' | 'compact' | 'dense' =
          w <= 30 || sameSideCount >= 14 || sameSideCount / Math.max(0.5, component.modules) >= 2.6
            ? 'dense'
            : sameSideCount / Math.max(0.5, component.modules) > 1.3
            ? 'compact'
            : 'standard';
        return (
          <ScrewTerminal
            key={term.id}
            cx={cx}
            cy={cy}
            label={term.label}
            role={term.role}
            side={term.side}
            hasTwoTier={hasTwoTier}
            density={density}
            darkHousing={isDarkBody || component.type === 'MODBUS_GATEWAY'}
            energized={tState?.energized ?? false}
            faulted={tState?.faulted ?? false}
            isHovered={hoveredTerminalKey === key}
            isWireStart={activeWireStartKey === key}
            wiringActive={wiringActive}
            onClick={(e) => onTerminalClick(term, e)}
            onEnter={() => onTerminalHover(term)}
            onLeave={() => onTerminalHover(null)}
          />
        );
      })}

      {/* Component Name Caption below housing */}
      {!isSlimRelay && (
        <text
          x={w / 2}
          y={h + 10}
          textAnchor="middle"
          fontSize="7.8"
          fontWeight="600"
          fill="#334155"
          className="select-none"
        >
          {component.name.length > Math.floor(w / 4.8)
            ? component.name.slice(0, Math.floor(w / 4.8)) + '…'
            : component.name}
        </text>
      )}

      {/* Ik Short-Circuit / Loop Impedance Badge when Ik overlay is active */}
      {showIkOverlay && elecState && (
        <g>
          <rect
            x={2}
            y={-22}
            width={Math.max(50, w - 4)}
            height={17}
            rx={3}
            fill="#0F172A"
            stroke="#3B82F6"
            strokeWidth={0.9}
          />
          <text
            x={Math.max(50, w - 4) / 2 + 2}
            y={-10.5}
            textAnchor="middle"
            fontSize="8"
            fontWeight="600"
            fill="#93C5FD"
            className="font-mono-tabular"
          >
            {elecState.shortCircuitKa}kA · {elecState.loopImpedanceOhm}Ω
          </text>
        </g>
      )}
    </g>
  );
};

export const ComponentThumbnailSvg: React.FC<{ item: CatalogItem }> = ({ item }) => {
  const brandMeta = BRAND_META[item.brand];
  const isNonDinIcon =
    item.type === 'CABLE_IN' ||
    item.type === 'CABLE_OUT' ||
    item.type === 'INDICATOR' ||
    item.type === 'BUSBAR' ||
    item.type === 'WIRING_DUCT';
  const isArmouredCable = item.id.includes('nyfgby');

  return (
    <svg viewBox="0 0 36 32" className="w-8 h-7 shrink-0 rounded-[3px] bg-slate-200 border border-slate-400/50">
      <rect x="0" y="0" width="36" height="32" fill="#E2E8F0" />
      {!isNonDinIcon && <rect x="0" y="4" width="36" height="2" fill={brandMeta.accentColor} />}

      {item.type === 'CABLE_IN' || item.type === 'CABLE_OUT' ? (
        <>
          <path
            d={item.type === 'CABLE_IN' ? 'M 6 2 C 6 10, 18 8, 18 15' : 'M 30 30 C 30 22, 18 24, 18 17'}
            fill="none"
            stroke={isArmouredCable ? '#0F172A' : '#475569'}
            strokeWidth="6.5"
            strokeLinecap="round"
          />
          {isArmouredCable && (
            <path
              d={item.type === 'CABLE_IN' ? 'M 6 2 C 6 10, 18 8, 18 15' : 'M 30 30 C 30 22, 18 24, 18 17'}
              fill="none"
              stroke="#94A3B8"
              strokeWidth="2.5"
              strokeDasharray="1.8 1.8"
            />
          )}
          <rect x="11" y="13" width="14" height="5.5" rx="1.2" fill="#D97706" stroke="#78350F" strokeWidth="0.7" />
          <path
            d={item.type === 'CABLE_IN' ? 'M 15.5 18.5 Q 11 24 10 29 M 18 18.5 V 29 M 20.5 18.5 Q 25 24 26 29' : 'M 15.5 13 Q 11 8 10 3 M 18 13 V 3 M 20.5 13 Q 25 8 26 3'}
            fill="none"
            stroke="#8B5A2B"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path d={item.type === 'CABLE_IN' ? 'M 18 18.5 V 29' : 'M 18 13 V 3'} fill="none" stroke="#3B82F6" strokeWidth="1.7" strokeLinecap="round" />
          <path d={item.type === 'CABLE_IN' ? 'M 20.5 18.5 Q 25 24 26 29' : 'M 20.5 13 Q 25 8 26 3'} fill="none" stroke="#22C55E" strokeWidth="1.7" strokeLinecap="round" />
        </>
      ) : item.type === 'INDICATOR' ? (
        <>
          <circle cx="18" cy="16" r="11.5" fill="#94A3B8" stroke="#334155" strokeWidth="1" />
          <circle cx="18" cy="16" r="9" fill="#1E293B" />
          <circle cx="18" cy="16" r="7.5" fill="#22C55E" stroke="#86EFAC" strokeWidth="0.7" />
          <ellipse cx="15.5" cy="13.5" rx="2.4" ry="1.2" transform="rotate(-25 15.5 13.5)" fill="#FFFFFF" opacity="0.75" />
        </>
      ) : item.type === 'BUSBAR' ? (
        <>
          <rect x="4" y="10" width="28" height="12" rx="2" fill="#1D4ED8" stroke="#1E293B" strokeWidth="0.7" />
          <rect x="6" y="12" width="24" height="8" rx="1" fill="#EAB308" />
          {[9.5, 14, 18.5, 23, 27].map((bx) => (
            <circle key={bx} cx={bx} cy="16" r="1.5" fill="#FEF08A" stroke="#854D0E" strokeWidth="0.5" />
          ))}
        </>
      ) : item.type === 'WIRING_DUCT' ? (
        <>
          <rect x="3" y="9" width="30" height="14" rx="1.5" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.8" />
          {[6, 11, 16, 21, 26].map((tx) => (
            <rect key={tx} x={tx} y="9" width="2.5" height="14" fill="#94A3B8" />
          ))}
        </>
      ) : item.type === 'BLANKING_PLATE' ? (
        <rect x="10" y="6" width="16" height="21" rx="1" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.8" />
      ) : item.type === 'SERVICE_SOCKET' ? (
        <>
          <rect x="5" y="7" width="26" height="20" rx="1.5" fill="#FFFFFF" stroke="#94A3B8" strokeWidth="0.7" />
          <circle cx="18" cy="17" r="7.5" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.8" />
          <circle cx="15" cy="17" r="1.3" fill="#0F172A" />
          <circle cx="21" cy="17" r="1.3" fill="#0F172A" />
        </>
      ) : item.type === 'CROSS_MODULE' ? (
        <>
          <rect x="4" y="7" width="28" height="20" rx="1.5" fill="#E0F2FE" stroke="#0284C7" strokeWidth="0.7" />
          {[10, 14.5, 19, 23.5].map((y, idx) => (
            <rect key={y} x="7" y={y} width="22" height="2.4" rx="0.6" fill={idx === 3 ? '#2563EB' : '#B45309'} />
          ))}
        </>
      ) : item.type === 'RELAY_INTERFACE' ? (
        <>
          <rect x="12" y="4" width="12" height="25" rx="1.2" fill="#E2E8F0" stroke="#64748B" strokeWidth="0.7" />
          <rect x="14" y="7" width="8" height="9" rx="1" fill="#FDBA74" />
          <rect x="13" y="18" width="10" height="4" rx="0.8" fill="#0284C7" />
        </>
      ) : item.type === 'TERMINAL_BLOCK' ? (
        <>
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <rect x={6 + i * 6} y="8" width="5.2" height="18" rx="0.8" fill={item.brand === 'omron' && i === 3 ? '#BFDBFE' : '#E7E5E4'} stroke="#78716C" strokeWidth="0.6" />
              <rect x={7.2 + i * 6} y="10" width="2.8" height="2.4" fill={item.brand === 'omron' ? '#0284C7' : '#F97316'} />
              <rect x={7.2 + i * 6} y="21.6" width="2.8" height="2.4" fill={item.brand === 'omron' ? '#0284C7' : '#F97316'} />
            </g>
          ))}
        </>
      ) : item.type === 'ESTOP_STATION' ? (
        <>
          <rect x="5" y="7" width="26" height="20" rx="1.5" fill="#334155" stroke="#0F172A" strokeWidth="0.7" />
          <rect x="6" y="8" width="24" height="5" rx="1" fill="#FACC15" />
          <circle cx="11" cy="18" r="1.7" fill="#22C55E" />
          <circle cx="16" cy="18" r="1.7" fill="#22C55E" />
          <rect x="21" y="16" width="7" height="7" rx="1" fill="#16A34A" />
        </>
      ) : item.type === 'MODBUS_GATEWAY' ? (
        <>
          <rect x="11" y="3.5" width="14" height="3" rx="0.7" fill="#16A34A" />
          <rect x="10" y="6.5" width="16" height="20.5" rx="1.2" fill="#111827" stroke="#94A3B8" strokeWidth="0.7" />
          <rect x="11.5" y="11" width="13" height="2.8" rx="0.5" fill="#00B4B8" />
          <rect x="14.5" y="15.5" width="7" height="3.8" rx="0.6" fill="#CBD5E1" />
          <rect x="14.5" y="20.5" width="7" height="3.8" rx="0.6" fill="#CBD5E1" />
          <rect x="11" y="27" width="14" height="3" rx="0.7" fill="#16A34A" />
        </>
      ) : item.type === 'ETH_SWITCH' ? (
        item.id === 'cat-moxa-eds205' ? (
          <>
            <rect x="13" y="3.5" width="10" height="3" rx="0.7" fill="#16A34A" />
            <rect x="11" y="6.5" width="14" height="21" rx="1.2" fill="#27272A" stroke="#64748B" strokeWidth="0.7" />
            <rect x="12.5" y="7.5" width="11" height="2.6" rx="0.5" fill="#00B4B8" />
            {[11.5, 14.5, 17.5, 20.5, 23.5].map((py) => (
              <rect key={py} x="15" y={py} width="7" height="2.2" rx="0.5" fill="#CBD5E1" />
            ))}
          </>
        ) : (
          <>
            <rect x="7" y="3.5" width="18" height="3" rx="0.8" fill="#16A34A" />
            <rect x="6" y="6.5" width="24" height="21" rx="1.5" fill="#18181B" stroke="#64748B" strokeWidth="0.7" />
            <rect x="6" y="6.5" width="13" height="21" rx="1" fill="#0284C7" />
            <rect x="9" y="13" width="6" height="4" rx="0.6" fill="#CBD5E1" />
            <rect x="9" y="18.5" width="6" height="3.8" rx="0.6" fill="#CBD5E1" />
            <rect x="17" y="18.5" width="6" height="3.8" rx="0.6" fill="#CBD5E1" />
            <rect x="9" y="23" width="6" height="3.8" rx="0.6" fill="#CBD5E1" />
            <rect x="17" y="23" width="6" height="3.8" rx="0.6" fill="#CBD5E1" />
          </>
        )
      ) : item.type === 'SPD' ? (
        <>
          <rect x="4" y="7" width="28" height="20" rx="1.5" fill="#334155" />
          <rect x="6" y="9" width="10.5" height="16" rx="1" fill="#F1F5F9" />
          <rect x="19.5" y="9" width="10.5" height="16" rx="1" fill="#F1F5F9" />
          <rect x="8.5" y="11" width="5.5" height="2.2" fill="#22C55E" />
          <rect x="22" y="11" width="5.5" height="2.2" fill="#22C55E" />
        </>
      ) : item.type === 'PLC_CPU' || item.type === 'PLC_IO' ? (
        item.id === 'cat-plc-siemens' ? (
          <>
            <rect x="3" y="7" width="30" height="20" rx="1.5" fill="#E5E7EB" stroke="#94A3B8" strokeWidth="0.7" />
            <rect x="4" y="8" width="28" height="3" fill="#1F293B" />
            <rect x="4" y="23" width="28" height="3" fill="#1F293B" />
            <circle cx="8" cy="16" r="1.5" fill="#22C55E" />
            <rect x="14" y="14" width="15" height="6" rx="1" fill="#94A3B8" />
          </>
        ) : item.id === 'cat-plc-mitsubishi-alpha' ? (
          <>
            <rect x="3" y="7" width="30" height="20" rx="1.5" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.7" />
            <rect x="5" y="11" width="16" height="12" rx="1" fill="#115E59" />
            <circle cx="27" cy="17" r="4" fill="#475569" />
          </>
        ) : item.id === 'cat-plc-io-abb' ? (
          <>
            <rect x="4" y="7" width="28" height="20" rx="1.5" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="0.7" />
            <rect x="4" y="7" width="5" height="20" rx="1" fill="#F59E0B" />
            <rect x="12" y="13" width="16" height="4" rx="0.8" fill="#22C55E" />
          </>
        ) : (
          <>
            <rect x="3" y="7" width="30" height="20" rx="1.5" fill="#1E293B" />
            {item.brand === 'schneider' && <rect x="3" y="7" width="30" height="4" fill="#16A34A" />}
            <circle cx="8" cy="14" r="1.5" fill="#22C55E" />
            <circle cx="14" cy="14" r="1.5" fill="#FACC15" />
            <rect x="7" y="19" width="22" height="5" rx="1" fill="#334155" />
          </>
        )
      ) : item.type === 'TIME_RELAY' ? (
        <>
          <rect x="7" y="6" width="22" height="22" rx="1.5" fill="#EBE4D1" stroke="#B5AA92" strokeWidth="0.7" />
          <circle cx="18" cy="13.5" r="4.5" fill="#F97316" stroke="#C2410C" strokeWidth="0.6" />
          <circle cx="18" cy="22.5" r="3" fill="#CBD5E1" stroke="#475569" strokeWidth="0.6" />
        </>
      ) : item.type === 'CURRENT_RELAY' || item.type === 'PHASE_RELAY' || item.type === 'MULTIFUNCTION_RELAY' || item.type === 'PHASE_SELECTOR' ? (
        <>
          <rect x="6" y="7" width="24" height="20" rx="1.5" fill="#F1F5F9" stroke="#94A3B8" strokeWidth="0.7" />
          <circle cx="13" cy="15" r="3" fill={item.brand === 'schneider' ? '#86EFAC' : '#CBD5E1'} stroke="#475569" strokeWidth="0.6" />
          <circle cx="23" cy="15" r="3" fill={item.brand === 'schneider' ? '#86EFAC' : '#CBD5E1'} stroke="#475569" strokeWidth="0.6" />
          <circle cx="18" cy="22" r="2.8" fill="#E2E8F0" stroke="#475569" strokeWidth="0.6" />
        </>
      ) : item.type === 'VOLTAGE_RELAY' || item.type === 'METER' ? (
        <>
          <rect x="5" y="8" width="26" height="17" rx="1.5" fill={item.brand === 'schneider' ? '#FFFFFF' : '#0F172A'} stroke="#94A3B8" strokeWidth="0.7" />
          <rect x="7" y="10" width="22" height="12" rx="1" fill={item.type === 'METER' ? '#064E3B' : '#0F172A'} />
          <text x="18" y="18.5" textAnchor="middle" fontSize="6" fontWeight="700" fill={item.type === 'METER' ? '#6EE7B7' : '#F87171'}>
            {item.type === 'METER' ? 'kWh' : '230'}
          </text>
        </>
      ) : item.type === 'DC_PSU' ? (
        <>
          <rect x="4" y="7" width="28" height="20" rx="1.5" fill={item.brand === 'meanwell' ? '#0F4C81' : item.brand === 'omron' ? '#334155' : '#F8FAFC'} stroke="#94A3B8" strokeWidth="0.7" />
          <circle cx="9" cy="17" r="2" fill="#22C55E" />
          <text x="21" y="19" textAnchor="middle" fontSize="6" fontWeight="700" fill={item.brand === 'meanwell' || item.brand === 'omron' ? '#FFFFFF' : '#0F172A'}>
            24V
          </text>
        </>
      ) : item.type === 'ATS' || item.type === 'CHANGEOVER' ? (
        <>
          <rect x="5" y="7" width="26" height="20" rx="1.5" fill="#E2E8F0" stroke="#64748B" strokeWidth="0.7" />
          <circle cx="18" cy="17" r="6.5" fill="#FACC15" stroke="#CA8A04" strokeWidth="0.7" />
          <rect x="16.5" y="11" width="3" height="12" rx="0.8" fill="#DC2626" transform="rotate(-35 18 17)" />
        </>
      ) : item.id === 'cat-mcb-schneider-nsx250n' ? (
        <>
          <rect x="7" y="2" width="22" height="28" rx="2" fill="#323E4D" stroke="#1E293B" strokeWidth="0.8" />
          <rect x="9" y="5" width="7" height="3" rx="0.8" fill="#16A34A" />
          <rect x="18" y="6" width="5" height="12" rx="1" fill="#0F172A" />
          <circle cx="17" cy="20" r="1.5" fill="#EA580C" />
          <rect x="9" y="23" width="18" height="4.5" rx="0.8" fill="#E2E8F0" />
        </>
      ) : item.id === 'cat-mcb-schneider' || item.id === 'cat-mcb-schneider-3p' ? (
        <>
          <rect x="12" y="1" width="12" height="2" rx="0.6" fill="#FACC15" />
          <rect x="12" y="29" width="12" height="2" rx="0.6" fill="#FACC15" />
          <rect x="7" y="2.5" width="22" height="27" rx="1.5" fill="#FFFFFF" stroke="#94A3B8" strokeWidth="0.7" />
          <circle cx="18" cy="6.2" r="2.2" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.5" />
          <rect x="10" y="10.5" width="16" height="2.2" rx="0.6" fill="#009E49" />
          <rect x="12" y="16" width="12" height="2.6" rx="0.6" fill="#16A34A" />
          <rect x="10" y="19.5" width="16" height="4" rx="0.8" fill="#4B5563" />
          <circle cx="18" cy="26" r="2.2" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.5" />
        </>
      ) : (
        <>
          <rect x="4" y="7" width="28" height="20" rx="1" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="0.7" />
          <rect
            x="11"
            y="12"
            width="14"
            height="8"
            rx="1"
            fill={item.type === 'ISOLATOR' ? '#DC2626' : item.brand === 'abb' ? '#1E3A8A' : '#1E293B'}
          />
          {item.type === 'RCD' && <rect x="5" y="12" width="5" height="6" rx="1" fill={item.brand === 'abb' ? '#0284C7' : '#FACC15'} />}
          {item.type === 'CONTACTOR_SWITCH' && <rect x="13" y="13" width="10" height="5" rx="1" fill="#F97316" />}
        </>
      )}
    </svg>
  );
};
