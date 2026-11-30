import React from 'react';
import { BRAND_META } from '../data/catalog.ts';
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
      ? 3.7
      : hasTwoTier
      ? 4.4
      : density === 'compact'
      ? 5.6
      : 7.0;
  const innerR = outerR * 0.69;
  const cross = outerR * 0.37;

  // Keep labels inside the recessed terminal hood, clear of wire exits and shoulder lines
  const labelY =
    side === 'top'
      ? hasTwoTier
        ? cy + outerR + 5.6
        : cy + outerR + 7.2
      : hasTwoTier
      ? cy - outerR - 2.2
      : cy - outerR - 2.8;

  const fontSize =
    density === 'dense'
      ? label.length >= 4
        ? '3.9'
        : '4.4'
      : hasTwoTier
      ? label.length >= 4
        ? '4.6'
        : '5.3'
      : density === 'compact'
      ? '6.2'
      : '7.0';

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
        fill="#CBD5E1"
        stroke={isWireStart ? '#2563EB' : isHovered ? '#3B82F6' : faulted ? '#EF4444' : '#94A3B8'}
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
        fill="#475569"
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
  onClick,
}: {
  x: number;
  y: number;
  w: number;
  isOn: boolean;
  tripped: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  const closed = isOn && !tripped;
  return (
    <g onClick={onClick} className="cursor-pointer">
      {/* Status indicator window above lever */}
      <rect
        x={x + w / 2 - 9}
        y={y - 11}
        width={18}
        height={6}
        rx={1.5}
        fill={closed ? '#DC2626' : '#16A34A'}
        stroke="#475569"
        strokeWidth={0.6}
      />
      {/* Recessed pocket */}
      <rect
        x={x + 4}
        y={y - 2}
        width={w - 8}
        height={24}
        rx={2}
        fill="#CBD5E1"
        stroke="#94A3B8"
        strokeWidth={0.7}
      />
      {/* Sculpted black dolly handle */}
      <rect
        x={x + 6}
        y={closed ? y : y + 10}
        width={w - 12}
        height={11}
        rx={2}
        fill="#1E293B"
        stroke="#0F172A"
        strokeWidth={0.8}
      />
      {/* Grip ridge */}
      <line
        x1={x + 9}
        y1={closed ? y + 5.5 : y + 15.5}
        x2={x + w - 9}
        y2={closed ? y + 5.5 : y + 15.5}
        stroke="#475569"
        strokeWidth={1.2}
      />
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
  const h = DEVICE_HEIGHT;
  const brandMeta = BRAND_META[component.brand];
  const isClosed = component.isOn && !component.tripped;
  const isEnergized = elecState?.energized ?? false;
  const hasTwoTierTop = terminals.some((t) => t.side === 'top' && t.tier === 1);
  const hasTwoTierBot = terminals.some((t) => t.side === 'bottom' && t.tier === 1);
  const topShoulderY = hasTwoTierTop ? 36 : 26.5;
  const botShoulderY = h - (hasTwoTierBot ? 36 : 26.5);

  // Blanking plate special render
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

  return (
    <g
      onClick={onSelect}
      onPointerDown={onDragStart}
      className="cursor-grab active:cursor-grabbing"
    >
      {/* Drop shadow & housing body */}
      <rect
        x={1}
        y={2}
        width={w - 2}
        height={h}
        rx={4}
        fill="rgba(15, 23, 42, 0.14)"
      />
      <rect
        x={1}
        y={0}
        width={w - 2}
        height={h}
        rx={3.5}
        fill="url(#bodyGrad)"
        stroke={selected ? '#2563EB' : component.tripped ? '#DC2626' : '#94A3B8'}
        strokeWidth={selected ? 2.2 : component.tripped ? 1.8 : 1}
      />

      {/* Top and Bottom stepped DIN shoulder */}
      <rect
        x={2}
        y={topShoulderY}
        width={w - 4}
        height={botShoulderY - topShoulderY}
        fill="#F8FAFC"
        opacity={0.55}
      />
      <line x1={2} y1={topShoulderY} x2={w - 2} y2={topShoulderY} stroke="#CBD5E1" strokeWidth={1} />
      <line x1={2} y1={botShoulderY} x2={w - 2} y2={botShoulderY} stroke="#CBD5E1" strokeWidth={1} />

      {/* Brand stripe at top shoulder */}
      <rect x={4} y={topShoulderY + 1.5} width={w - 8} height={2.5} rx={1} fill={brandMeta.accentColor} />
      {!hasTwoTierTop && (
        <text
          x={6}
          y={topShoulderY + 11}
          fontSize="6.5"
          fontWeight="700"
          fill="#475569"
          className="select-none"
        >
          {brandMeta.short}
        </text>
      )}

      {/* Multi-pole vertical divider hairlines */}
      {Array.from({ length: Math.max(0, Math.floor(component.modules) - 1) }).map((_, idx) => {
        if (
          component.type === 'PLC_CPU' ||
          component.type === 'METER' ||
          component.type === 'DC_PSU' ||
          component.type === 'MODBUS_GATEWAY' ||
          component.type === 'ETH_SWITCH' ||
          component.type === 'SERVICE_SOCKET' ||
          component.type === 'SPD'
        ) {
          return null;
        }
        return (
          <line
            key={idx}
            x1={(idx + 1) * MOD_WIDTH}
            y1={topShoulderY + 3}
            x2={(idx + 1) * MOD_WIDTH}
            y2={botShoulderY - 2}
            stroke="#E2E8F0"
            strokeWidth={1}
          />
        );
      })}

      {/* ================= DEVICE-SPECIFIC FRONT PANELS ================= */}
      {(component.type === 'MCB' || component.type === 'RCBO' || component.type === 'AFDD' || component.type === 'ISOLATOR') && (
        <g>
          {/* Toggle lever centered */}
          <BreakerToggleLever
            x={w > 60 ? 6 : 5}
            y={56}
            w={w > 60 ? w - 12 : w - 10}
            isOn={component.isOn}
            tripped={component.tripped}
            onClick={onToggleBreaker}
          />
          {/* Curve + Rating e.g. C16 / B10 / C40 */}
          <text
            x={w / 2}
            y={98}
            textAnchor="middle"
            fontSize="12.5"
            fontWeight="700"
            fill="#0F172A"
            className="select-none font-mono-tabular"
          >
            {component.type === 'ISOLATOR'
              ? `${component.ratingA}A`
              : `${component.curve || 'C'}${component.ratingA}`}
          </text>
          {/* Breaking capacity box [6000] / [50000] */}
          {component.breakingCapacityKa > 0 && (() => {
            const boxW = component.breakingCapacityKa >= 10 ? 38 : 32;
            return (
              <g>
                <rect
                  x={w / 2 - boxW / 2}
                  y={104}
                  width={boxW}
                  height={13}
                  rx={1.5}
                  fill="#FFFFFF"
                  stroke="#64748B"
                  strokeWidth={0.9}
                />
                <text
                  x={w / 2}
                  y={113.5}
                  textAnchor="middle"
                  fontSize="8.5"
                  fontWeight="600"
                  fill="#1E293B"
                  className="select-none font-mono-tabular"
                >
                  {component.breakingCapacityKa * 1000}
                </text>
              </g>
            );
          })()}
          {component.type === 'RCBO' && (
            <text x={w / 2} y={121} textAnchor="middle" fontSize="7.5" fontWeight="600" fill="#475569">
              {component.rcdSensitivityMa || 30}mA
            </text>
          )}
        </g>
      )}

      {component.type === 'RCD' && (
        <g>
          {/* Yellow T Test button */}
          <g onClick={onTestRcd} className="cursor-pointer">
            <rect
              x={10}
              y={52}
              width={20}
              height={16}
              rx={2.5}
              fill="#FACC15"
              stroke="#CA8A04"
              strokeWidth={0.8}
            />
            <text x={20} y={63.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#1E293B">
              T
            </text>
          </g>
          <BreakerToggleLever
            x={w / 2 - 2}
            y={54}
            w={w / 2 - 4}
            isOn={component.isOn}
            tripped={component.tripped}
            onClick={onToggleBreaker}
          />
          <text
            x={w / 2}
            y={96}
            textAnchor="middle"
            fontSize="13"
            fontWeight="700"
            fill="#0F172A"
            className="select-none font-mono-tabular"
          >
            {component.ratingA}A
          </text>
          <text
            x={w / 2}
            y={114}
            textAnchor="middle"
            fontSize="10"
            fontWeight="600"
            fill="#334155"
            className="select-none font-mono-tabular"
          >
            {component.rcdSensitivityMa || 30}mA
          </text>
        </g>
      )}

      {component.type === 'SPD' && (
        <g>
          {/* Two orange/red replaceable T2 cartridges */}
          {[0, 1].map((idx) => (
            <g key={idx}>
              <rect
                x={6 + idx * (w / 2 - 4)}
                y={38}
                width={w / 2 - 8}
                height={76}
                rx={3}
                fill="#EA580C"
                stroke="#C2410C"
                strokeWidth={1}
              />
              {/* T2 Badge */}
              <rect
                x={w / 4 - 9 + idx * (w / 2 - 2)}
                y={56}
                width={18}
                height={12}
                rx={1.5}
                fill="rgba(255,255,255,0.22)"
                stroke="#FED7AA"
                strokeWidth={0.7}
              />
              <text
                x={w / 4 + idx * (w / 2 - 2)}
                y={65}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#FFFFFF"
              >
                T2
              </text>
              {/* Status flag window (green = healthy) */}
              <rect
                x={w / 4 - 8 + idx * (w / 2 - 2)}
                y={43}
                width={16}
                height={5}
                rx={1}
                fill="#22C55E"
                stroke="#14532D"
                strokeWidth={0.5}
              />
            </g>
          ))}
        </g>
      )}

      {(component.type === 'VOLTAGE_RELAY' ||
        component.type === 'CURRENT_RELAY' ||
        component.type === 'TIME_RELAY' ||
        component.type === 'PHASE_RELAY' ||
        component.type === 'MULTIFUNCTION_RELAY') && (
        <g>
          <text
            x={w / 2}
            y={48}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#0F172A"
            className="font-mono-tabular"
          >
            {component.ratingA}A
          </text>
          {/* Digital OLED display window */}
          <rect x={8} y={54} width={w - 16} height={36} rx={3} fill="#0F172A" stroke="#334155" strokeWidth={1} />
          <text
            x={w / 2}
            y={71}
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill={isClosed && (elecState?.supplyOk ?? true) ? '#38BDF8' : '#64748B'}
            className="font-mono-tabular"
          >
            {isClosed ? `${elecState?.voltageV || 230}V` : 'OFF'}
          </text>
          <text
            x={w / 2}
            y={84}
            textAnchor="middle"
            fontSize="8"
            fontWeight="600"
            fill="#94A3B8"
            className="font-mono-tabular"
          >
            {isClosed ? `${elecState?.currentA ?? 0}A` : 'OPEN'}
          </text>
          {/* Micro control buttons */}
          <circle cx={w / 2 - 14} cy={104} r={4.5} fill="#1E293B" />
          <circle cx={w / 2} cy={104} r={4.5} fill="#1E293B" />
          <circle cx={w / 2 + 14} cy={104} r={4.5} fill="#1E293B" />
        </g>
      )}

      {component.type === 'SERVICE_SOCKET' && (
        <g>
          {/* Schuko circular socket well */}
          <circle cx={w / 2} cy={76} r={32} fill="#CBD5E1" stroke="#94A3B8" strokeWidth={1.2} />
          <circle cx={w / 2} cy={76} r={25} fill="#94A3B8" opacity={0.35} />
          {/* Left & right pin holes */}
          <circle cx={w / 2 - 11} cy={76} r={4} fill="#1E293B" />
          <circle cx={w / 2 + 11} cy={76} r={4} fill="#1E293B" />
          {/* Top & bottom PE ground clips */}
          <rect x={w / 2 - 2.5} y={48} width={5} height={7} rx={1} fill="#64748B" />
          <rect x={w / 2 - 2.5} y={97} width={5} height={7} rx={1} fill="#64748B" />
          <text x={w / 2} y={66} textAnchor="middle" fontSize="8" fontWeight="700" fill="#475569">
            16A
          </text>
          <text x={w / 2} y={88} textAnchor="middle" fontSize="7" fontWeight="600" fill="#475569">
            250V~
          </text>
        </g>
      )}

      {(component.type === 'DC_PSU' || component.type === 'LED_PSU') && (
        <g>
          {component.brand === 'meanwell' ? (
            <g>
              {/* Metallic brushed aluminum body for MEAN WELL NDR-240-24 */}
              <rect x={4} y={39} width={w - 8} height={h - 67} rx={2.5} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.9} />
              {/* Cooling louver slots */}
              {[0, 1].map((i) => (
                <rect key={i} x={10} y={42.5 + i * 4} width={w - 20} height={1.8} rx={0.8} fill="#64748B" opacity={0.65} />
              ))}
              {/* Blue MEAN WELL specification panel */}
              <rect x={8} y={52} width={w - 16} height={54} rx={2} fill="#0F4C81" stroke="#0C3B66" strokeWidth={0.8} />
              <text x={14} y={64} fontSize="8.5" fontWeight="800" fill="#FFFFFF">
                MEAN WELL
              </text>
              <text x={14} y={74} fontSize="7.5" fontWeight="700" fill="#BAE6FD" className="font-mono-tabular">
                {component.series}
              </text>
              <text x={14} y={84} fontSize="6.5" fill="#E0F2FE" className="font-mono-tabular">
                OUT: 24VDC {component.ratingA}A
              </text>
              <text x={14} y={93} fontSize="6.5" fill="#93C5FD" className="font-mono-tabular">
                {Math.round(component.ratingA * 24)}W · PFC
              </text>
              {/* Orange +V ADJ trimpot & DC OK LED */}
              <circle cx={w - 24} cy={66} r={5} fill="#F97316" stroke="#C2410C" strokeWidth={0.8} />
              <line x1={w - 26.5} y1={66} x2={w - 21.5} y2={66} stroke="#FFFFFF" strokeWidth={1.1} />
              <text x={w - 24} y={77} textAnchor="middle" fontSize="5" fill="#E0F2FE">
                +V ADJ
              </text>
              <circle
                cx={w - 24}
                cy={91}
                r={4}
                fill={isEnergized ? '#22C55E' : '#475569'}
                stroke="#0F172A"
                strokeWidth={0.6}
              />
              <text x={w - 24} y={101} textAnchor="middle" fontSize="5.2" fontWeight="700" fill="#FFFFFF">
                DC OK
              </text>
              {/* Bottom louver slots */}
              {[0, 1].map((i) => (
                <rect key={i} x={10} y={110 + i * 4.5} width={w - 20} height={2} rx={0.8} fill="#64748B" opacity={0.65} />
              ))}
            </g>
          ) : (
            <g>
              {[0, 1, 2, 3].map((i) => (
                <rect key={i} x={10} y={43 + i * 5.5} width={w - 20} height={2.2} rx={1} fill="#94A3B8" opacity={0.6} />
              ))}
              <circle
                cx={16}
                cy={76}
                r={4}
                fill={isEnergized ? '#22C55E' : '#64748B'}
                stroke="#1E293B"
                strokeWidth={0.6}
              />
              <text x={24} y={79} fontSize="7.5" fontWeight="700" fill="#334155">
                DC OK
              </text>
              <text
                x={w / 2}
                y={99}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="#0F172A"
                className="font-mono-tabular"
              >
                24VDC
              </text>
              <text x={w / 2} y={113} textAnchor="middle" fontSize="8.5" fontWeight="600" fill="#475569">
                {component.ratingA}A · {Math.round(component.ratingA * 24)}W
              </text>
            </g>
          )}
        </g>
      )}

      {component.type === 'PLC_CPU' && (() => {
        const diTerminals = terminals.filter((t) => t.role === 'DI');
        const doTerminals = terminals.filter((t) => t.role === 'DO');
        const ledAvailW = Math.max(40, w - 76);
        const maxLeds = Math.max(2, Math.min(8, Math.floor(ledAvailW / 17)));
        const ledStep = Math.min(18, Math.floor(ledAvailW / Math.max(1, maxLeds)));

        return (
          <g onClick={onToggleBreaker} className="cursor-pointer">
            {/* Dark anthracite PLC front bezel */}
            <rect
              x={6}
              y={40}
              width={w - 12}
              height={73}
              rx={3}
              fill={component.brand === 'mitsubishi' ? '#27272A' : '#1E293B'}
              stroke="#0F172A"
              strokeWidth={1}
            />
            {component.brand === 'mitsubishi' && (
              <g transform="translate(11, 44)">
                <polygon points="4,0 6,3.5 2,3.5" fill="#E60012" />
                <polygon points="2,3.5 4,7 0,7" fill="#E60012" />
                <polygon points="6,3.5 8,7 4,7" fill="#E60012" />
              </g>
            )}
            <text x={component.brand === 'mitsubishi' ? 23 : 12} y={50.5} fontSize="8" fontWeight="700" fill="#F1F5F9">
              {component.series}
            </text>
            {/* Status LEDs: PWR / RUN / ERR */}
            <g>
              <circle cx={16} cy={61} r={2.8} fill={elecState?.supplyOk ? '#22C55E' : '#475569'} />
              <text x={22} y={63.2} fontSize="6" fill="#CBD5E1">
                PWR
              </text>
              <circle
                cx={48}
                cy={61}
                r={2.8}
                fill={isClosed && elecState?.supplyOk ? '#22C55E' : elecState?.supplyOk ? '#FACC15' : '#475569'}
              />
              <text x={54} y={63.2} fontSize="6" fill="#CBD5E1">
                RUN
              </text>
              <circle cx={80} cy={61} r={2.8} fill={component.tripped ? '#EF4444' : '#475569'} />
              <text x={86} y={63.2} fontSize="6" fill="#CBD5E1">
                ERR
              </text>
            </g>

            {/* Live DI LED Row */}
            <text x={11} y={76} fontSize="6" fontWeight="600" fill="#94A3B8">
              {component.brand === 'mitsubishi' ? 'IN' : 'DI'}
            </text>
            {diTerminals.slice(0, maxLeds).map((t, idx) => {
              const active = isClosed && (elecState?.terminals[t.id]?.energized || elecState?.supplyOk);
              return (
                <g key={t.id}>
                  <rect
                    x={28 + idx * ledStep}
                    y={70}
                    width={Math.min(10, ledStep - 4)}
                    height={5.5}
                    rx={1}
                    fill={active ? '#22C55E' : '#334155'}
                  />
                  <text x={28 + idx * ledStep + Math.min(5, (ledStep - 4) / 2)} y={82.5} textAnchor="middle" fontSize="5" fill="#94A3B8">
                    {t.label}
                  </text>
                </g>
              );
            })}

            {/* Live DO LED Row */}
            <text x={11} y={98} fontSize="6" fontWeight="600" fill="#94A3B8">
              {component.brand === 'mitsubishi' ? 'OUT' : 'DO'}
            </text>
            {doTerminals.slice(0, maxLeds).map((t, idx) => {
              const active = isClosed && Boolean(elecState?.terminals[t.id]?.energized);
              return (
                <g key={t.id}>
                  <rect
                    x={28 + idx * ledStep}
                    y={92}
                    width={Math.min(10, ledStep - 4)}
                    height={5.5}
                    rx={1}
                    fill={active ? '#F59E0B' : '#334155'}
                  />
                  <text x={28 + idx * ledStep + Math.min(5, (ledStep - 4) / 2)} y={104.5} textAnchor="middle" fontSize="5" fill="#94A3B8">
                    {t.label}
                  </text>
                </g>
              );
            })}

            {/* Ethernet RJ45 + RS485 Port */}
            <rect x={w - 38} y={84} width={24} height={22} rx={2} fill="#0F172A" stroke="#475569" strokeWidth={0.8} />
            <rect x={w - 33} y={89} width={14} height={11} rx={1} fill="#334155" />
          </g>
        );
      })()}

      {component.type === 'MODBUS_GATEWAY' && (
        <g>
          {/* MOXA industrial teal/dark-slate metallic chassis */}
          <rect x={5} y={40} width={w - 10} height={74} rx={3} fill="#0F4C5C" stroke="#06283D" strokeWidth={1} />
          <rect x={8} y={43} width={w - 16} height={14} rx={1.5} fill="#065F46" />
          <text x={w / 2} y={52.5} textAnchor="middle" fontSize="7" fontWeight="800" fill="#ECFDF5">
            MGate MB3170
          </text>
          {/* Status LEDs */}
          {[
            { label: 'PWR1', on: isEnergized, color: '#22C55E' },
            { label: 'RDY', on: isEnergized, color: '#22C55E' },
            { label: 'ETH', on: isEnergized, color: '#F59E0B' },
            { label: 'TX/RX', on: isEnergized, color: '#38BDF8' },
          ].map((led, idx) => (
            <g key={led.label}>
              <circle cx={15} cy={63 + idx * 8} r={2.2} fill={led.on ? led.color : '#334155'} />
              <text x={21} y={65 + idx * 8} fontSize="5.3" fontWeight="600" fill="#CBD5E1">
                {led.label}
              </text>
            </g>
          ))}
          {/* Ethernet RJ45 + Serial DB9 */}
          <rect x={w - 35} y={61} width={22} height={17} rx={2} fill="#1E293B" stroke="#94A3B8" strokeWidth={0.8} />
          <rect x={w - 30} y={65} width={12} height={9} rx={1} fill="#0F172A" />
          <rect x={w - 37} y={83} width={26} height={13} rx={3} fill="#CBD5E1" stroke="#475569" strokeWidth={0.8} />
          <text x={w - 24} y={91.5} textAnchor="middle" fontSize="5.3" fontWeight="700" fill="#0F172A">
            RS-485
          </text>
          <text x={w / 2} y={108} textAnchor="middle" fontSize="5.8" fontWeight="700" fill="#99F6E4">
            MODBUS TCP/RTU
          </text>
        </g>
      )}

      {component.type === 'ETH_SWITCH' && (
        <g>
          {/* MOXA EDS-305 5-port industrial DIN Ethernet Switch */}
          <rect x={5} y={40} width={w - 10} height={74} rx={3} fill="#1E293B" stroke="#0F172A" strokeWidth={1} />
          <rect x={8} y={43} width={w - 16} height={13} rx={1.5} fill="#047857" />
          <text x={w / 2} y={52} textAnchor="middle" fontSize="7.2" fontWeight="800" fill="#FFFFFF">
            EDS-305 5P
          </text>
          {/* Top Power/Fault LEDs */}
          <circle cx={18} cy={62} r={2.3} fill={isEnergized ? '#22C55E' : '#475569'} />
          <text x={24} y={64} fontSize="5.2" fill="#CBD5E1">
            P1
          </text>
          <circle cx={44} cy={62} r={2.3} fill={isEnergized ? '#22C55E' : '#475569'} />
          <text x={50} y={64} fontSize="5.2" fill="#CBD5E1">
            P2
          </text>
          <circle cx={72} cy={62} r={2.3} fill="#475569" />
          <text x={78} y={64} fontSize="5.2" fill="#CBD5E1">
            FLT
          </text>
          {/* 5 Metallic RJ45 Ethernet Ports */}
          {[0, 1, 2, 3, 4].map((portIdx) => {
            const px = 11 + (portIdx % 3) * 28;
            const py = portIdx < 3 ? 69 : 90;
            return (
              <g key={portIdx}>
                <rect x={px} y={py} width={23} height={17} rx={2} fill="#CBD5E1" stroke="#64748B" strokeWidth={0.8} />
                <rect x={px + 4} y={py + 4} width={15} height={9} rx={1} fill="#0F172A" />
                <circle cx={px + 4} cy={py + 2.3} r={1.3} fill={isEnergized && portIdx < 3 ? '#22C55E' : '#64748B'} />
                <circle cx={px + 19} cy={py + 2.3} r={1.3} fill={isEnergized && portIdx < 2 ? '#F59E0B' : '#64748B'} />
                <text x={px + 11.5} y={py + 11} textAnchor="middle" fontSize="5" fontWeight="700" fill="#94A3B8">
                  P{portIdx + 1}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {(component.type === 'SOLENOID_VALVE' || component.type === 'VACUUM_GRIPPER') && (
        <g>
          <rect x={6} y={40} width={w - 12} height={76} rx={3} fill="#E0F2FE" stroke="#7DD3FC" strokeWidth={0.9} />
          <text x={w / 2} y={55} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#0369A1">
            {component.type === 'VACUUM_GRIPPER' ? 'VACUUM 5/2' : 'VALVE 5/2'}
          </text>
          {/* Solenoid coil activation LED */}
          <circle
            cx={w / 2 - 14}
            cy={74}
            r={5}
            fill={elecState?.terminals['top-0']?.energized ? '#F97316' : '#94A3B8'}
          />
          <circle
            cx={w / 2 + 14}
            cy={74}
            r={5}
            fill={elecState?.terminals['top-1']?.energized ? '#F97316' : '#94A3B8'}
          />
          <text x={w / 2 - 14} y={90} textAnchor="middle" fontSize="7" fontWeight="600" fill="#0F172A">
            SOL A
          </text>
          <text x={w / 2 + 14} y={90} textAnchor="middle" fontSize="7" fontWeight="600" fill="#0F172A">
            SOL B
          </text>
          {/* Pneumatic ports P / A / B */}
          <circle cx={w / 2 - 18} cy={106} r={4} fill="#1E293B" />
          <circle cx={w / 2} cy={106} r={4} fill="#0284C7" />
          <circle cx={w / 2 + 18} cy={106} r={4} fill="#1E293B" />
        </g>
      )}

      {(component.type === 'PROXIMITY_SENSOR' ||
        component.type === 'RELAY_INTERFACE' ||
        component.type === 'ESTOP_STATION' ||
        component.type === 'CONTACTOR' ||
        component.type === 'CONTACTOR_SWITCH' ||
        component.type === 'INDICATOR' ||
        component.type === 'FUSE' ||
        component.type === 'ATS' ||
        component.type === 'CHANGEOVER' ||
        component.type === 'PHASE_SELECTOR' ||
        component.type === 'METER' ||
        component.type === 'CROSS_MODULE' ||
        component.type === 'PLC_IO' ||
        component.type === 'TERMINAL_BLOCK') && (
        <g>
          {component.type === 'INDICATOR' ? (
            <g>
              <circle
                cx={w / 2}
                cy={74}
                r={12}
                fill={
                  isEnergized
                    ? component.indicatorColor === 'red'
                      ? '#EF4444'
                      : component.indicatorColor === 'amber'
                      ? '#F59E0B'
                      : '#22C55E'
                    : '#94A3B8'
                }
                stroke="#475569"
                strokeWidth={1.2}
              />
              <text x={w / 2} y={104} textAnchor="middle" fontSize="8" fontWeight="700" fill="#334155">
                230V
              </text>
            </g>
          ) : component.type === 'ESTOP_STATION' ? (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              <rect x={8} y={42} width={w - 16} height={72} rx={3} fill="#FEF08A" stroke="#CA8A04" strokeWidth={1} />
              <circle
                cx={w / 2}
                cy={72}
                r={18}
                fill={isClosed ? '#DC2626' : '#991B1B'}
                stroke="#7F1D1D"
                strokeWidth={1.5}
              />
              <text x={w / 2} y={75} textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#FFFFFF">
                {isClosed ? 'ARMED' : 'STOP'}
              </text>
              <text x={w / 2} y={104} textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#713F12">
                SIL3 E-STOP
              </text>
            </g>
          ) : component.type === 'METER' ? (
            <g>
              {/* Backlit Schneider PowerLogic / Acti9 Energy Meter LCD */}
              <rect
                x={w < 70 ? 5 : 8}
                y={41}
                width={w - (w < 70 ? 10 : 16)}
                height={43}
                rx={3}
                fill="#0F172A"
                stroke="#334155"
                strokeWidth={1}
              />
              <rect
                x={w < 70 ? 7 : 12}
                y={44.5}
                width={w - (w < 70 ? 14 : 24)}
                height={36}
                rx={2}
                fill={isEnergized ? '#064E3B' : '#1E293B'}
              />
              <text
                x={w / 2}
                y={59.5}
                textAnchor="middle"
                fontSize={w > 130 ? '13' : w < 70 ? '8' : '10.5'}
                fontWeight="700"
                fill={isEnergized ? '#6EE7B7' : '#64748B'}
                className="font-mono-tabular"
              >
                {isEnergized ? `${(elecState?.currentA || 0).toFixed(1)}A` : '0.0A'}
              </text>
              <text
                x={w / 2}
                y={73}
                textAnchor="middle"
                fontSize={w > 130 ? '8.5' : w < 70 ? '6.5' : '7.5'}
                fill={isEnergized ? '#A7F3D0' : '#64748B'}
                className="font-mono-tabular"
              >
                {component.series.includes('3255')
                  ? isEnergized
                    ? `3~ ${elecState?.voltageV || 400}V · RS485`
                    : '3~ --- V'
                  : isEnergized
                  ? `${elecState?.voltageV || 230}V`
                  : '--- V'}
              </text>
              {/* Pulse LED & Tactical Buttons */}
              <circle cx={w < 70 ? 12 : 18} cy={93} r={2.8} fill={isEnergized ? '#22C55E' : '#94A3B8'} />
              {w > 130 && (
                <>
                  <rect x={w / 2 - 22} y={89} width={12} height={8} rx={1.5} fill="#334155" />
                  <rect x={w / 2 - 6} y={89} width={12} height={8} rx={1.5} fill="#334155" />
                  <rect x={w / 2 + 10} y={89} width={12} height={8} rx={1.5} fill="#334155" />
                </>
              )}
              <text x={w / 2} y={110} textAnchor="middle" fontSize={w < 70 ? '5.8' : '7.5'} fontWeight="700" fill="#334155">
                {w < 70 ? 'iEM2050' : component.series}
              </text>
            </g>
          ) : component.type === 'CONTACTOR' ? (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              <rect x={5} y={40} width={w - 10} height={73} rx={2.5} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={0.9} />
              {/* Contactor mechanical flag */}
              <rect
                x={w / 2 - 9}
                y={49}
                width={18}
                height={12}
                rx={2}
                fill={isClosed ? '#DC2626' : '#CBD5E1'}
                stroke="#64748B"
                strokeWidth={0.7}
              />
              <text x={w / 2} y={58} textAnchor="middle" fontSize="7.5" fontWeight="800" fill={isClosed ? '#FFFFFF' : '#334155'}>
                {isClosed ? 'ON' : 'OFF'}
              </text>
              <text x={w / 2} y={78} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#0F172A" className="font-mono-tabular">
                {component.ratingA}A
              </text>
              <text x={w / 2} y={91} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#475569">
                {component.series}
              </text>
              <circle cx={w / 2} cy={103} r={3} fill={isClosed && isEnergized ? '#22C55E' : '#94A3B8'} />
            </g>
          ) : (
            <g onClick={onToggleBreaker} className="cursor-pointer">
              <rect x={6} y={42} width={w - 12} height={70} rx={2.5} fill="#F1F5F9" stroke="#CBD5E1" strokeWidth={0.9} />
              <circle
                cx={w / 2}
                cy={60}
                r={4.5}
                fill={isEnergized ? '#22C55E' : '#94A3B8'}
              />
              <text
                x={w / 2}
                y={82}
                textAnchor="middle"
                fontSize={w < 60 ? '8' : '9.5'}
                fontWeight="700"
                fill="#0F172A"
                className="font-mono-tabular"
              >
                {component.plcAddress || `${component.ratingA}A`}
              </text>
              <text x={w / 2} y={98} textAnchor="middle" fontSize="7" fontWeight="600" fill="#64748B">
                {component.type.replace('_', ' ').slice(0, 10)}
              </text>
            </g>
          )}
        </g>
      )}

      {/* Screw Terminals (Top & Bottom) */}
      {terminals.map((term) => {
        const { cx, cy, hasTwoTier } = getTerminalLocalCoords(term, terminals, h, MOD_WIDTH);
        const tState = elecState?.terminals[term.id];
        const key = `${component.id}::${term.id}`;
        const sameSideCount = terminals.filter((t) => t.side === term.side).length;
        const density: 'standard' | 'compact' | 'dense' =
          sameSideCount >= 14 || sameSideCount / Math.max(0.5, component.modules) >= 2.6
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
  return (
    <svg viewBox="0 0 36 32" className="w-8 h-7 shrink-0 rounded-[3px] bg-slate-200 border border-slate-400/50">
      <rect x="0" y="0" width="36" height="32" fill="#E2E8F0" />
      <rect x="0" y="5" width="36" height="2" fill={brandMeta.accentColor} />
      {item.type === 'BUSBAR' ? (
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
      ) : item.type === 'MODBUS_GATEWAY' || item.type === 'ETH_SWITCH' ? (
        <>
          <rect x="4" y="8" width="28" height="19" rx="1.5" fill="#0F4C5C" stroke="#065F46" strokeWidth="0.7" />
          <rect x="7" y="13" width="9" height="8" rx="1" fill="#0F172A" />
          <rect x="19" y="13" width="9" height="8" rx="1" fill="#0F172A" />
          <circle cx="9" cy="11" r="1.2" fill="#22C55E" />
        </>
      ) : item.type === 'SPD' ? (
        <>
          <rect x="4" y="8" width="12" height="18" rx="1.5" fill="#EA580C" />
          <rect x="20" y="8" width="12" height="18" rx="1.5" fill="#EA580C" />
        </>
      ) : item.type === 'PLC_CPU' ? (
        <>
          <rect x="3" y="8" width="30" height="19" rx="1.5" fill="#1E293B" />
          <circle cx="8" cy="13" r="1.5" fill="#22C55E" />
          <circle cx="14" cy="13" r="1.5" fill="#FACC15" />
          <rect x="7" y="18" width="22" height="5" rx="1" fill="#334155" />
        </>
      ) : item.type === 'VOLTAGE_RELAY' || item.type === 'METER' ? (
        <>
          <rect x="5" y="9" width="26" height="15" rx="1.5" fill="#0F172A" />
          <text x="18" y="19" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#38BDF8">
            {item.type === 'METER' ? 'kWh' : '230'}
          </text>
        </>
      ) : item.type === 'DC_PSU' || item.type === 'LED_PSU' ? (
        <>
          <rect x="4" y="8" width="28" height="18" rx="1.5" fill={item.brand === 'meanwell' ? '#0F4C81' : '#F8FAFC'} stroke="#94A3B8" strokeWidth="0.7" />
          <circle cx="9" cy="17" r="2" fill="#22C55E" />
          <text x="21" y="19" textAnchor="middle" fontSize="6" fontWeight="700" fill={item.brand === 'meanwell' ? '#FFFFFF' : '#0F172A'}>
            24V
          </text>
        </>
      ) : item.type === 'SOLENOID_VALVE' || item.type === 'VACUUM_GRIPPER' ? (
        <>
          <rect x="4" y="8" width="28" height="18" rx="1.5" fill="#E0F2FE" stroke="#0284C7" strokeWidth="0.7" />
          <circle cx="12" cy="17" r="2.2" fill="#F97316" />
          <circle cx="24" cy="17" r="2.2" fill="#0284C7" />
        </>
      ) : (
        <>
          <rect x="4" y="8" width="28" height="19" rx="1" fill="#F8FAFC" />
          <rect x="11" y="12" width="14" height="8" rx="1" fill="#1E293B" />
          {item.type === 'RCD' && <rect x="5" y="12" width="5" height="6" rx="1" fill="#FACC15" />}
        </>
      )}
    </svg>
  );
};
