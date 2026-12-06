import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Sparkles, Trash2, X } from 'lucide-react';
import { BRAND_META } from '../data/catalog.ts';
import {
  clampDoorMountedPosition,
  computeMinRequiredPanelMm,
  getActivePanelBounds,
  getDoorMountedComponentPosition,
  getPanelDimensionsMm,
  getRailHeightForComponents,
  getRailWidthLimits,
  LAYOUT_DEVICE_HEIGHT,
  LAYOUT_MOD_WIDTH,
  LAYOUT_RAIL_LEFT_X,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  type CanvasSelection,
} from '../engine/antiOverlap.ts';
import { findOptimalPanelDimensions } from '../engine/autoRelayout.ts';
import {
  BUSBAR_KIND_OPTIONS,
  getBusbarKindSpec,
  isDoorExternalWire,
  isExternalWire,
  normalizeBusbarKind,
} from '../engine/smartWiring.ts';
import {
  FIELD_CABLE_SPECS,
  FIELD_CABLE_TYPE_LIST,
  suggestGlandSize,
} from '../engine/cables.ts';
import type {
  BrandId,
  BusbarBlock,
  CableDuct,
  ComponentElectricalState,
  DinRail,
  FieldCableDirection,
  FieldCableType,
  PanelCable,
  PanelComponent,
  PanelProject,
  PanelSettings,
  TerminalElectricalState,
  WireConnection,
  WireType,
} from '../types/panel.ts';

interface RightInspectorProps {
  project: PanelProject;
  selectedComponent: PanelComponent | null;
  selectedComponentState: ComponentElectricalState | null;
  selectedWire: WireConnection | null;
  selectedBusbar: BusbarBlock | null;
  selectedDuct: CableDuct | null;
  selectedRail: DinRail | null;
  selectedCable: PanelCable | null;
  selectedCableState?: { energized: boolean; terminals: Record<string, TerminalElectricalState> } | null;
  multiSelection: CanvasSelection;
  inspectorOpen: boolean;
  onCloseInspector: () => void;
  onDeselect: () => void;
  onUpdateSettings: (patch: Partial<PanelSettings>) => void;
  onOptimizePanelSize?: () => void;
  onUpdateComponent: (id: string, patch: Partial<PanelComponent>) => void;
  onDeleteComponent: (id: string) => void;
  onUpdateWire: (id: string, patch: Partial<WireConnection>) => void;
  onDeleteWire: (id: string) => void;
  onUpdateBusbar: (id: string, patch: Partial<BusbarBlock>) => void;
  onDeleteBusbar: (id: string) => void;
  onUpdateDuct: (id: string, patch: Partial<CableDuct>) => void;
  onDeleteDuct: (id: string) => void;
  onUpdateRail: (id: string, patch: Partial<DinRail>) => void;
  onDeleteRail: (id: string) => void;
  onAddCable: (direction: FieldCableDirection) => void;
  onSelectCable: (id: string | null) => void;
  onUpdateCable: (id: string, patch: Partial<PanelCable>) => void;
  onDeleteCable: (id: string) => void;
  onAutoWireCable: (id: string) => void;
}

const SOURCE_ROLES: Array<{ key: PanelComponent['sourceRole']; label: string; dotColor: string }> = [
  { key: 'Grid', label: 'Grid', dotColor: 'bg-indigo-400 dark:bg-blue-500' },
  { key: 'Transformer', label: 'Transformer', dotColor: 'bg-emerald-400 dark:bg-emerald-500' },
  { key: 'Generator', label: 'Generator', dotColor: 'bg-amber-400 dark:bg-amber-500' },
  { key: 'Inverter', label: 'Inverter', dotColor: 'bg-purple-400 dark:bg-violet-500' },
  { key: 'UPS', label: 'UPS', dotColor: 'bg-teal-400 dark:bg-emerald-400' },
  { key: 'Solar', label: 'Solar', dotColor: 'bg-yellow-400' },
  { key: 'Battery', label: 'Battery', dotColor: 'bg-fuchsia-400 dark:bg-purple-500' },
  { key: '24V_PSU', label: '24V PSU', dotColor: 'bg-sky-400 dark:bg-cyan-400' },
];

export const RightInspector: React.FC<RightInspectorProps> = ({
  project,
  selectedComponent,
  selectedComponentState,
  selectedWire,
  selectedBusbar,
  selectedDuct,
  selectedRail,
  selectedCable,
  selectedCableState,
  multiSelection,
  inspectorOpen,
  onCloseInspector,
  onDeselect,
  onUpdateSettings,
  onOptimizePanelSize,
  onUpdateComponent,
  onDeleteComponent,
  onUpdateWire,
  onDeleteWire,
  onUpdateBusbar,
  onDeleteBusbar,
  onUpdateDuct,
  onDeleteDuct,
  onUpdateRail,
  onDeleteRail,
  onAddCable,
  onSelectCable,
  onUpdateCable,
  onDeleteCable,
  onAutoWireCable,
}) => {
  const dimsMm = getPanelDimensionsMm(project);
  const [draftWidthMm, setDraftWidthMm] = useState(String(dimsMm.widthMm));
  const [draftHeightMm, setDraftHeightMm] = useState(String(dimsMm.heightMm));

  useEffect(() => {
    setDraftWidthMm(String(dimsMm.widthMm));
    setDraftHeightMm(String(dimsMm.heightMm));
  }, [dimsMm.widthMm, dimsMm.heightMm]);

  const optimalSizeResult = useMemo(
    () => (inspectorOpen ? findOptimalPanelDimensions(project, { preferVertical: true }) : null),
    [inspectorOpen, project]
  );

  if (!inspectorOpen) return null;

  const { settings } = project;
  const activeBounds = getActivePanelBounds(project);
  const minRequiredMm = computeMinRequiredPanelMm(project);
  const bestOptimal = optimalSizeResult?.best?.fits ? optimalSizeResult.best : null;
  const hasSmallerOptimal =
    bestOptimal !== null && bestOptimal.metrics.areaMm2 < dimsMm.widthMm * dimsMm.heightMm;
  const multiTotalCount =
    multiSelection.components.length +
    multiSelection.rails.length +
    multiSelection.ducts.length +
    multiSelection.busbars.length;
  const showMultiInspector = multiTotalCount > 1 && !selectedWire;

  const commitEnclosureDims = (nextW: number, nextH: number) => {
    const clampedW = Math.max(MIN_PANEL_WIDTH_MM, Math.min(MAX_PANEL_WIDTH_MM, Math.round(nextW)));
    const clampedH = Math.max(MIN_PANEL_HEIGHT_MM, Math.min(MAX_PANEL_HEIGHT_MM, Math.round(nextH)));
    onUpdateSettings({ panelWidthMm: clampedW, panelHeightMm: clampedH });
  };

  const maxCurrentA = Number(
    ((settings.maxPowerKw * 1000) / (settings.phases === 3 ? 400 * 1.732 : settings.voltageV)).toFixed(1)
  );

  const inputCls =
    'bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 focus:border-indigo-400 dark:focus:border-blue-500 rounded-md px-2 py-1 text-xs text-slate-800 dark:text-slate-100 outline-none';
  const segTrackCls =
    'bg-[#EAEFF7] dark:bg-[#151F32] p-0.5 rounded-md border border-[#D4DFED] dark:border-slate-800';
  const segActiveCls =
    'bg-white text-indigo-700 shadow-2xs dark:bg-[#213152] dark:text-white';
  const segIdleCls =
    'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200';

  return (
    <aside className="w-[296px] bg-[#F7FAFE] dark:bg-[#0F1623] border-l border-[#D6E0EE] dark:border-slate-800/90 flex flex-col h-full shrink-0 z-30 transition-colors">
      {/* ================= MULTI-SELECTION INSPECTOR ================= */}
      {showMultiInspector && (
        <>
          <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Multi-Selection Group
              </div>
              <div className="text-[11px] text-indigo-600 dark:text-blue-400 font-mono-tabular">
                {multiTotalCount} items selected
              </div>
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
              title="Clear selection (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-md bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  Components
                </div>
                <div className="text-sm font-bold font-mono-tabular text-slate-800 dark:text-slate-100 mt-0.5">
                  {multiSelection.components.length}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  DIN Rails
                </div>
                <div className="text-sm font-bold font-mono-tabular text-slate-800 dark:text-slate-100 mt-0.5">
                  {multiSelection.rails.length}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  3.5cm Ducts
                </div>
                <div className="text-sm font-bold font-mono-tabular text-slate-800 dark:text-slate-100 mt-0.5">
                  {multiSelection.ducts.length}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase">
                  Busbars
                </div>
                <div className="text-sm font-bold font-mono-tabular text-slate-800 dark:text-slate-100 mt-0.5">
                  {multiSelection.busbars.length}
                </div>
              </div>
            </div>
            <div className="p-2.5 rounded-md bg-[#EBF1FF] border border-[#C6D5FA] text-slate-700 dark:bg-[#10203E] dark:border-blue-500/35 dark:text-slate-300 text-[11px] leading-relaxed">
              Drag any highlighted component, DIN rail, 3.5cm duct, or busbar on the canvas to shift the whole group cleanly within enclosure bounds. Use Shift+Click to add or remove items, or Esc to clear.
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="w-full py-2 px-3 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-700 dark:bg-[#151F32] dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
            >
              Clear selection (Esc)
            </button>
          </div>
        </>
      )}

      {/* ================= WIRE INSPECTOR ================= */}
      {!showMultiInspector && selectedWire && !selectedComponent && (() => {
        const wireIsDoorExt = isDoorExternalWire(project, selectedWire);
        const wireIsExt = isExternalWire(project, selectedWire);
        return (
        <>
          <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {wireIsExt ? 'External Wire' : 'Conductor Wire'}
                </span>
                {wireIsExt && (
                  <span className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-500/40">
                    {wireIsDoorExt ? 'Panel Door Harness' : 'Field Cable'}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                {selectedWire.wireType} · {selectedWire.crossSectionMm2}mm²
              </div>
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
            <div className="space-y-2.5">
              <label className="block">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                  Signal / Conductor Type
                </span>
                <select
                  value={selectedWire.wireType}
                  onChange={(e) => onUpdateWire(selectedWire.id, { wireType: e.target.value as WireType })}
                  className={`w-full ${inputCls}`}
                >
                  <option value="L1">L1 Phase (Brown)</option>
                  <option value="L2">L2 Phase (Black)</option>
                  <option value="L3">L3 Phase (Gray)</option>
                  <option value="N">Neutral N (Blue)</option>
                  <option value="PE">Protective Earth PE (Green)</option>
                  <option value="DC24">+24VDC Supply (Red)</option>
                  <option value="DC12">+12VDC Supply (Orange)</option>
                  <option value="DC5">+5VDC Logic (Purple)</option>
                  <option value="DC0">GND DC / 0V Return (Slate)</option>
                  <option value="SIGNAL">PLC Signal I/O (Amber)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                  Cross-Section (mm²)
                </span>
                <select
                  value={selectedWire.crossSectionMm2}
                  onChange={(e) =>
                    onUpdateWire(selectedWire.id, { crossSectionMm2: Number(e.target.value) })
                  }
                  className={`w-full font-mono-tabular ${inputCls}`}
                >
                  {[0.75, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95].map((mm) => (
                    <option key={mm} value={mm}>
                      {mm} mm²
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {(() => {
              const useNearestDuct =
                selectedWire.routeToNearestDuct ?? project.settings.routeToNearestDucting !== false;
              const bendCount = selectedWire.waypoints?.length ?? 0;
              return (
                <div className="space-y-2 pt-1 border-t border-[#DFE7F2] dark:border-slate-800/80">
                  <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-[#D9E3F0] dark:border-slate-800 bg-white/80 dark:bg-[#131C2E]/80 cursor-pointer hover:border-indigo-300 dark:hover:border-blue-500/40 transition-colors">
                    <input
                      type="checkbox"
                      checked={useNearestDuct}
                      onChange={(e) =>
                        onUpdateWire(selectedWire.id, { routeToNearestDuct: e.target.checked })
                      }
                      className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-800 cursor-pointer"
                    />
                    <span className="min-w-0">
                      <span className="text-[11.5px] font-medium text-slate-800 dark:text-slate-100 block leading-tight">
                        Should be routing to nearest ducting
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 leading-snug">
                        {wireIsDoorExt
                          ? useNearestDuct
                            ? 'Auto-routes through enclosure door-harness grommet to exterior Panel Door.'
                            : 'Free external door-harness routing: drag bend handles freely outside or inside panel.'
                          : useNearestDuct
                          ? 'Auto-snaps wire into the nearest 3.5cm ducting channel.'
                          : 'Free routing active: drag bend handles on canvas without duct snapping.'}
                      </span>
                    </span>
                  </label>
                  {!useNearestDuct && (
                    <div className="flex items-center justify-between gap-2 px-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono-tabular">
                        {bendCount > 0 ? `${bendCount} custom bend${bendCount > 1 ? 's' : ''}` : 'Direct free route'}
                      </span>
                      {bendCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onUpdateWire(selectedWire.id, { waypoints: [] })}
                          className="text-indigo-600 hover:text-indigo-800 dark:text-blue-400 dark:hover:text-blue-300 font-medium underline underline-offset-2"
                        >
                          Reset bends
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
            <button
              type="button"
              onClick={() => onDeleteWire(selectedWire.id)}
              className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete wire
            </button>
          </div>
        </>
        );
      })()}

      {/* ================= BUSBAR INSPECTOR ================= */}
      {!showMultiInspector && selectedBusbar && !selectedComponent && !selectedWire && (() => {
        const curOri: 'vertical' | 'horizontal' = selectedBusbar.orientation
          ? selectedBusbar.orientation
          : selectedBusbar.kind === 'PE'
          ? 'vertical'
          : 'horizontal';
        const activeKind = normalizeBusbarKind(selectedBusbar.kind, selectedBusbar.label);
        const activeSpec = getBusbarKindSpec(selectedBusbar.kind, selectedBusbar.label);

        return (
          <>
            <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3 h-6 rounded-sm shrink-0 border border-slate-900/20"
                  style={{ backgroundColor: activeSpec.holderHex }}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {selectedBusbar.label} Distribution Busbar
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {activeSpec.description} · {selectedBusbar.terminalsCount} pins · {curOri}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onDeselect}
                className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
              <div>
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1.5">
                  Busbar Type / Signal
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {BUSBAR_KIND_OPTIONS.map((opt) => {
                    const isSelectedKind = activeKind === opt.kind;
                    return (
                      <button
                        key={opt.kind}
                        type="button"
                        onClick={() =>
                          onUpdateBusbar(selectedBusbar.id, {
                            kind: opt.kind,
                            label: opt.label,
                            color: opt.color,
                          })
                        }
                        title={opt.description}
                        className={`px-2 py-1.5 rounded-md text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                          isSelectedKind
                            ? 'bg-[#E6EDFF] border-indigo-400 text-indigo-900 dark:bg-[#1D2D4D] dark:border-blue-500 dark:text-white shadow-2xs'
                            : 'bg-white border-[#D4DFED] text-slate-700 hover:bg-[#EDF2FA] dark:bg-[#151F32] dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: opt.holderHex }}
                        />
                        <span className="truncate font-mono-tabular">{opt.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                  Busbar Label
                </span>
                <input
                  type="text"
                  value={selectedBusbar.label}
                  onChange={(e) => onUpdateBusbar(selectedBusbar.id, { label: e.target.value })}
                  className={`w-full ${inputCls}`}
                />
              </label>

              <div>
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                  Orientation
                </span>
                <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                  {(['vertical', 'horizontal'] as const).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => onUpdateBusbar(selectedBusbar.id, { orientation: ori })}
                      className={`py-1 text-xs font-medium rounded capitalize transition-colors ${
                        curOri === ori ? segActiveCls : segIdleCls
                      }`}
                    >
                      {ori}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase mb-1">
                  <span>Terminals (Pins)</span>
                  <span className="font-mono-tabular text-indigo-600 dark:text-blue-400">
                    {selectedBusbar.terminalsCount} pins
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedBusbar.terminalsCount <= 4}
                    onClick={() =>
                      onUpdateBusbar(selectedBusbar.id, {
                        terminalsCount: Math.max(4, selectedBusbar.terminalsCount - 2),
                      })
                    }
                    className="flex-1 py-1 rounded bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-[#EDF2FA] dark:hover:bg-slate-800"
                  >
                    − 2
                  </button>
                  <button
                    type="button"
                    disabled={selectedBusbar.terminalsCount >= 18}
                    onClick={() =>
                      onUpdateBusbar(selectedBusbar.id, {
                        terminalsCount: Math.min(18, selectedBusbar.terminalsCount + 2),
                      })
                    }
                    className="flex-1 py-1 rounded bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-[#EDF2FA] dark:hover:bg-slate-800"
                  >
                    + 2
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400">
                <span>Position: ({Math.round(selectedBusbar.x)}, {Math.round(selectedBusbar.y)})</span>
                <span>{dimsMm.widthMm}×{dimsMm.heightMm}mm</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Standard vertical busbars sit neatly along the far-left enclosure column before the vertical 3.5cm wiring duct. Drag directly on canvas to reposition, or click any brass screw in Wiring mode.
              </p>
              <button
                type="button"
                onClick={() => onDeleteBusbar(selectedBusbar.id)}
                className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete busbar
              </button>
            </div>
          </>
        );
      })()}

      {/* ================= 3.5CM DUCT INSPECTOR ================= */}
      {!showMultiInspector && selectedDuct && !selectedComponent && !selectedWire && !selectedBusbar && (
        <>
          <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Slotted Wiring Duct 3.5cm
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                {selectedDuct.widthMm}mm × 50mm · {selectedDuct.orientation}
              </div>
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
            <label className="block">
              <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                Channel Label
              </span>
              <input
                type="text"
                value={selectedDuct.label}
                onChange={(e) => onUpdateDuct(selectedDuct.id, { label: e.target.value })}
                className={`w-full ${inputCls}`}
              />
            </label>
            <div>
              <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                Orientation
              </span>
              <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                {(['horizontal', 'vertical'] as const).map((ori) => (
                  <button
                    key={ori}
                    type="button"
                    onClick={() => onUpdateDuct(selectedDuct.id, { orientation: ori })}
                    className={`py-1 text-xs font-medium rounded capitalize transition-colors ${
                      selectedDuct.orientation === ori ? segActiveCls : segIdleCls
                    }`}
                  >
                    {ori}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                <span>Channel Length</span>
                <span className="font-mono-tabular text-indigo-600 dark:text-blue-400">
                  {selectedDuct.lengthPx}px · {Math.round(selectedDuct.lengthPx / 2)}mm
                </span>
              </div>
              <div className="flex items-center justify-between text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400">
                <span>Position: ({Math.round(selectedDuct.x)}, {Math.round(selectedDuct.y)})</span>
                <span>{dimsMm.widthMm}×{dimsMm.heightMm}mm</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                Drag either end handle directly on the canvas to resize length, or drag the channel body to reposition and connect seamlessly with perpendicular ducts.
              </p>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Wires connected to DIN components automatically enter the nearest 3.5cm duct finger slot and route along parallel internal lanes.
            </p>
            <button
              type="button"
              onClick={() => onDeleteDuct(selectedDuct.id)}
              className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete duct channel
            </button>
          </div>
        </>
      )}

      {/* ================= DIN RAIL INSPECTOR ================= */}
      {!showMultiInspector && selectedRail && !selectedComponent && !selectedWire && !selectedBusbar && !selectedDuct && (() => {
        const railX = Math.round(selectedRail.x ?? LAYOUT_RAIL_LEFT_X);
        const railY = Math.round(selectedRail.y);
        const mountedOnRail = project.components.filter((c) => c.railId === selectedRail.id);
        const usedMod = Number(mountedOnRail.reduce((sum, c) => sum + c.modules, 0).toFixed(1));
        const widthLimits = getRailWidthLimits(project, selectedRail);
        const minX = activeBounds.x + 15;
        const maxX = Math.max(
          minX,
          Math.round(activeBounds.right - 15 - selectedRail.modulesCapacity * LAYOUT_MOD_WIDTH)
        );
        const railH = getRailHeightForComponents(selectedRail.id, project.components);
        const minY = Math.round(activeBounds.y + railH / 2 + 6);
        const maxY = Math.max(
          minY,
          Math.round(activeBounds.bottom - railH / 2 - 6)
        );
        const centeredX = Math.max(
          minX,
          Math.min(
            maxX,
            Math.round(activeBounds.x + (activeBounds.w - selectedRail.modulesCapacity * LAYOUT_MOD_WIDTH) / 2)
          )
        );
        const canDeleteRail = project.rails.length > 1 && mountedOnRail.length === 0;

        return (
          <>
            <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  DIN Rail (35mm)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {selectedRail.modulesCapacity} mod · {selectedRail.modulesCapacity * 18}mm · {usedMod}/{selectedRail.modulesCapacity} used
                </div>
              </div>
              <button
                type="button"
                onClick={onDeselect}
                className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
              <label className="block">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                  Rail Label
                </span>
                <input
                  type="text"
                  value={selectedRail.name}
                  onChange={(e) => onUpdateRail(selectedRail.id, { name: e.target.value })}
                  className={`w-full ${inputCls}`}
                />
              </label>

              <div className="space-y-2 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
                <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                  <span>Width (Modules)</span>
                  <span className="font-mono-tabular text-indigo-600 dark:text-blue-400">
                    {selectedRail.modulesCapacity}m · {selectedRail.modulesCapacity * 18}mm
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedRail.modulesCapacity <= widthLimits.minModules}
                    onClick={() =>
                      onUpdateRail(selectedRail.id, {
                        modulesCapacity: Math.max(widthLimits.minModules, selectedRail.modulesCapacity - 1),
                      })
                    }
                    className="w-7 h-7 rounded bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-[#EDF2FA] dark:hover:bg-slate-800"
                    title="Decrease width by 1 module (18mm)"
                  >
                    −
                  </button>
                  <input
                    type="range"
                    min={widthLimits.minModules}
                    max={widthLimits.maxModules}
                    step={1}
                    value={Math.min(
                      widthLimits.maxModules,
                      Math.max(widthLimits.minModules, selectedRail.modulesCapacity)
                    )}
                    onChange={(e) =>
                      onUpdateRail(selectedRail.id, { modulesCapacity: Number(e.target.value) })
                    }
                    className="flex-1 accent-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={selectedRail.modulesCapacity >= widthLimits.maxModules}
                    onClick={() =>
                      onUpdateRail(selectedRail.id, {
                        modulesCapacity: Math.min(widthLimits.maxModules, selectedRail.modulesCapacity + 1),
                      })
                    }
                    className="w-7 h-7 rounded bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-[#EDF2FA] dark:hover:bg-slate-800"
                    title="Increase width by 1 module (18mm)"
                  >
                    +
                  </button>
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                  <span>Min: {widthLimits.minModules}m</span>
                  <span>Max: {widthLimits.maxModules}m</span>
                </div>
              </div>

              <div className="space-y-2 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                    Position (px)
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateRail(selectedRail.id, { x: centeredX })}
                    className="px-2 py-0.5 rounded bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 text-[10px] font-medium text-indigo-600 dark:text-blue-400 hover:bg-[#EDF2FA] dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Center X
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                      X ({minX}..{maxX})
                    </span>
                    <input
                      type="number"
                      min={minX}
                      max={maxX}
                      step={8}
                      value={railX}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdateRail(selectedRail.id, { x: Math.round(val) });
                        }
                      }}
                      className={`w-full font-mono-tabular ${inputCls}`}
                    />
                  </label>
                  <label>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                      Y ({minY}..{maxY})
                    </span>
                    <input
                      type="number"
                      min={minY}
                      max={maxY}
                      step={8}
                      value={railY}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          onUpdateRail(selectedRail.id, { y: Math.round(val) });
                        }
                      }}
                      className={`w-full font-mono-tabular ${inputCls}`}
                    />
                  </label>
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Drag the DIN rail directly on the canvas to reposition it horizontally or vertically, or drag its right-side blue handle to resize its module width. Anti-overlap prevents colliding with ducts, busbars, or other rails.
              </p>

              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={!canDeleteRail}
                  onClick={() => onDeleteRail(selectedRail.id)}
                  className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete DIN rail
                </button>
                {!canDeleteRail && (
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    {project.rails.length <= 1
                      ? 'Panel must keep at least one DIN rail.'
                      : `Move or delete the ${mountedOnRail.length} mounted component(s) before deleting this rail.`}
                  </p>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {/* ================= COMPONENT INSPECTOR ================= */}
      {!showMultiInspector && selectedComponent && (
        <>
          <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded bg-[#E6EDFF] border border-[#C6D5FA] text-indigo-700 dark:bg-[#182338] dark:border-slate-700 dark:text-blue-400 flex items-center justify-center text-[10px] font-bold shrink-0">
                {selectedComponent.type.slice(0, 3)}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {selectedComponent.type}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {selectedComponent.mountType === 'panel_door' || selectedComponent.type === 'INDICATOR'
                    ? `Panel Door (External) Ø22mm · ${selectedComponent.poles}`
                    : selectedComponent.mountType === 'backplate'
                    ? `Backplate Bolted · ${selectedComponent.modules} mod · ${selectedComponent.poles}`
                    : `DIN Rail 35mm · ${selectedComponent.modules} mod · ${selectedComponent.poles}`}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
              title="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
            {/* Live State & Switch Toggle */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div>
                <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                  {selectedComponent.type === 'PLC_CPU' ? 'PLC Mode' : 'Breaker / State'}
                </div>
                <div className="text-xs font-medium mt-0.5">
                  {selectedComponent.tripped ? (
                    <span className="text-rose-600 dark:text-red-400">
                      Tripped ({selectedComponent.tripReason || 'Fault'})
                    </span>
                  ) : selectedComponent.isOn ? (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      {selectedComponent.type === 'PLC_CPU' ? 'RUN (Active)' : 'Closed (ON)'}
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">
                      {selectedComponent.type === 'PLC_CPU' ? 'STOP (Halted)' : 'Open (OFF)'}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateComponent(selectedComponent.id, {
                    isOn: selectedComponent.tripped ? true : !selectedComponent.isOn,
                    tripped: false,
                    tripReason: undefined,
                  })
                }
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  selectedComponent.isOn && !selectedComponent.tripped
                    ? 'bg-[#E5F6EC] text-emerald-800 border border-[#B8E6CB] hover:bg-[#D5EFE0] dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-500/50 dark:hover:bg-emerald-900/70'
                    : 'bg-[#EAEFF7] text-slate-700 border border-[#D4DFED] hover:bg-[#DCE5F2] dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700'
                }`}
              >
                {selectedComponent.tripped
                  ? 'Reset Trip'
                  : selectedComponent.type === 'PLC_CPU'
                  ? selectedComponent.isOn
                    ? 'Switch STOP'
                    : 'Switch RUN'
                  : selectedComponent.isOn
                  ? 'Turn OFF'
                  : 'Turn ON'}
              </button>
            </div>

            {/* GENERAL */}
            <div className="space-y-2.5 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                General
              </div>
              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">NAME</span>
                <input
                  type="text"
                  value={selectedComponent.name}
                  onChange={(e) => onUpdateComponent(selectedComponent.id, { name: e.target.value })}
                  className={`col-span-2 ${inputCls}`}
                />
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">BRAND</span>
                <select
                  value={selectedComponent.brand}
                  onChange={(e) =>
                    onUpdateComponent(selectedComponent.id, { brand: e.target.value as BrandId })
                  }
                  className={`col-span-2 ${inputCls}`}
                >
                  {(Object.keys(BRAND_META) as BrandId[]).map((b) => (
                    <option key={b} value={b}>
                      {BRAND_META[b].label}
                    </option>
                  ))}
                </select>
              </div>

              {selectedComponent.ratingA > 0 && (
                <div className="grid grid-cols-3 items-center gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">RATING, A</span>
                  <select
                    value={selectedComponent.ratingA}
                    onChange={(e) =>
                      onUpdateComponent(selectedComponent.id, { ratingA: Number(e.target.value) })
                    }
                    className={`col-span-2 font-mono-tabular ${inputCls}`}
                  >
                    {[1, 2, 5, 6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 320, 400].map((amp) => (
                      <option key={amp} value={amp}>
                        {amp}A
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(selectedComponent.type === 'MCB' ||
                selectedComponent.type === 'RCBO' ||
                selectedComponent.type === 'AFDD') && (
                <div className="grid grid-cols-3 items-center gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">CURVE</span>
                  <select
                    value={selectedComponent.curve || 'C'}
                    onChange={(e) =>
                      onUpdateComponent(selectedComponent.id, {
                        curve: e.target.value as 'B' | 'C' | 'D',
                      })
                    }
                    className={`col-span-2 font-mono-tabular ${inputCls}`}
                  >
                    <option value="B">B (3–5 × In)</option>
                    <option value="C">C (5–10 × In)</option>
                    <option value="D">D (10–20 × In)</option>
                  </select>
                </div>
              )}

              {selectedComponent.breakingCapacityKa > 0 && (
                <div className="grid grid-cols-3 items-center gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">BREAKING, KA</span>
                  <select
                    value={selectedComponent.breakingCapacityKa}
                    onChange={(e) =>
                      onUpdateComponent(selectedComponent.id, {
                        breakingCapacityKa: Number(e.target.value),
                      })
                    }
                    className={`col-span-2 font-mono-tabular ${inputCls}`}
                  >
                    {[6, 10, 15, 25, 40, 50, 65].map((ka) => (
                      <option key={ka} value={ka}>
                        {ka} kA
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">ZONE</span>
                <select
                  value={selectedComponent.zone}
                  onChange={(e) => onUpdateComponent(selectedComponent.id, { zone: e.target.value })}
                  className={`col-span-2 ${inputCls}`}
                >
                  {[
                    'Input',
                    'Living Room',
                    'Bedroom',
                    'Bathroom',
                    'Kitchen',
                    'Service',
                    'PLC Control',
                    'Sensors',
                    'Pneumatics',
                    'Conveyor',
                    'Safety',
                  ].map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* CONNECTION */}
            <div className="space-y-2.5 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Connection
              </div>
              {selectedComponent.type === 'INDICATOR' || selectedComponent.mountType === 'panel_door' ? (
                <div className="space-y-2.5">
                  <div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-1">
                      PILOT LAMP LENS COLOR
                    </div>
                    <div className={`grid grid-cols-4 gap-1 ${segTrackCls}`}>
                      {(['green', 'red', 'amber', 'blue'] as const).map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() =>
                            onUpdateComponent(selectedComponent.id, { indicatorColor: col })
                          }
                          className={`py-1 text-[10.5px] font-semibold capitalize rounded transition-colors ${
                            (selectedComponent.indicatorColor || 'green') === col
                              ? segActiveCls
                              : segIdleCls
                          }`}
                        >
                          {col}
                        </button>
                      ))}
                    </div>
                  </div>
                  {(() => {
                    const resolvedDoorPos = getDoorMountedComponentPosition(selectedComponent, activeBounds);
                    return (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">DOOR X (px)</div>
                      <input
                        type="number"
                        value={Math.round(resolvedDoorPos.x)}
                        onChange={(e) => {
                          const rawX = Number(e.target.value);
                          if (!Number.isFinite(rawX)) return;
                          const clamped = clampDoorMountedPosition(
                            rawX,
                            resolvedDoorPos.y,
                            activeBounds
                          );
                          onUpdateComponent(selectedComponent.id, {
                            mountType: 'panel_door',
                            mountX: clamped.x,
                            mountY: clamped.y,
                          });
                        }}
                        className={`w-full font-mono-tabular ${inputCls}`}
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">DOOR Y (px)</div>
                      <input
                        type="number"
                        value={Math.round(resolvedDoorPos.y)}
                        onChange={(e) => {
                          const rawY = Number(e.target.value);
                          if (!Number.isFinite(rawY)) return;
                          const clamped = clampDoorMountedPosition(
                            resolvedDoorPos.x,
                            rawY,
                            activeBounds
                          );
                          onUpdateComponent(selectedComponent.id, {
                            mountType: 'panel_door',
                            mountX: clamped.x,
                            mountY: clamped.y,
                          });
                        }}
                        className={`w-full font-mono-tabular ${inputCls}`}
                      />
                    </div>
                  </div>
                    );
                  })()}
                </div>
              ) : selectedComponent.type !== 'PLC_CPU' &&
              selectedComponent.type !== 'DC_PSU' &&
              selectedComponent.type !== 'METER' &&
              selectedComponent.type !== 'MODBUS_GATEWAY' &&
              selectedComponent.type !== 'ETH_SWITCH' &&
              selectedComponent.type !== 'CONTACTOR' &&
              selectedComponent.type !== 'TERMINAL_BLOCK' &&
              selectedComponent.type !== 'ESTOP_STATION' &&
              selectedComponent.poles !== '3P' &&
              selectedComponent.poles !== '4P' ? (
                <>
                  <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                    {(['1P', '2P'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() =>
                          onUpdateComponent(selectedComponent.id, {
                            poles: p,
                            modules: p === '1P' ? 1 : 2,
                          })
                        }
                        className={`py-1 text-xs font-semibold rounded transition-colors ${
                          selectedComponent.poles === p ? segActiveCls : segIdleCls
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-1">MODULES (WIDTH)</div>
                    <div className={`grid grid-cols-3 gap-1 ${segTrackCls}`}>
                      {[1, 1.5, 2].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => onUpdateComponent(selectedComponent.id, { modules: m })}
                          className={`py-1 text-xs font-mono-tabular rounded transition-colors ${
                            selectedComponent.modules === m ? segActiveCls : segIdleCls
                          }`}
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between text-[11px] font-mono-tabular px-2 py-1.5 rounded bg-[#EAEFF7] dark:bg-[#151F32] text-slate-600 dark:text-slate-300">
                  <span>SKU: {selectedComponent.sku}</span>
                  <span>{selectedComponent.modules} mod · {selectedComponent.poles}</span>
                </div>
              )}
              <div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-1">
                  SUPPLY DIRECTION
                </div>
                <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateComponent(selectedComponent.id, { supplyDirection: 'top' })
                    }
                    className={`py-1 text-[11px] font-medium rounded flex items-center justify-center gap-1 ${
                      selectedComponent.supplyDirection === 'top' ? segActiveCls : segIdleCls
                    }`}
                  >
                    <ArrowUp className="w-3 h-3" /> From top
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateComponent(selectedComponent.id, { supplyDirection: 'bottom' })
                    }
                    className={`py-1 text-[11px] font-medium rounded flex items-center justify-center gap-1 ${
                      selectedComponent.supplyDirection === 'bottom' ? segActiveCls : segIdleCls
                    }`}
                  >
                    <ArrowDown className="w-3 h-3" /> From bottom
                  </button>
                </div>
              </div>
            </div>

            {/* HIERARCHY */}
            <div className="space-y-2.5 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Hierarchy
              </div>
              <div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-1">SOURCE</div>
                <select
                  value={selectedComponent.sourceId || ''}
                  onChange={(e) =>
                    onUpdateComponent(selectedComponent.id, {
                      sourceId: e.target.value || null,
                    })
                  }
                  className={`w-full ${inputCls}`}
                >
                  <option value="">Grid (no parent)</option>
                  {project.components
                    .filter((c) => c.id !== selectedComponent.id && c.type !== 'BLANKING_PLATE')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.type})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-1">SOURCE ROLE</div>
                <div className="grid grid-cols-3 gap-1">
                  {SOURCE_ROLES.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => onUpdateComponent(selectedComponent.id, { sourceRole: r.key })}
                      className={`px-1.5 py-1 rounded text-[10.5px] flex items-center gap-1.5 border transition-colors ${
                        selectedComponent.sourceRole === r.key
                          ? 'bg-[#E6EDFF] border-indigo-400 text-indigo-800 dark:bg-[#1D2D4D] dark:border-blue-500 dark:text-white'
                          : 'bg-white border-[#D4DFED] text-slate-600 hover:text-slate-900 dark:bg-[#151F32] dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-[1px] ${r.dotColor}`} />
                      <span className="truncate">{r.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* LOAD & CABLE */}
            <div className="space-y-2.5 pb-3 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Load & Cable
              </div>
              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">POWER, kW</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={selectedComponent.loadKw}
                  onChange={(e) =>
                    onUpdateComponent(selectedComponent.id, {
                      loadKw: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className={`col-span-2 font-mono-tabular ${inputCls}`}
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">CURRENT</span>
                <span className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  {selectedComponentState?.currentA ?? 0} A
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">LOAD</span>
                <div className="flex-1 h-1.5 bg-[#E2EAF5] dark:bg-slate-800 rounded overflow-hidden mx-2">
                  <div
                    className={`h-full transition-all ${
                      (selectedComponentState?.loadPercent ?? 0) > 85
                        ? 'bg-rose-400 dark:bg-red-500'
                        : 'bg-emerald-400 dark:bg-emerald-500'
                    }`}
                    style={{ width: `${selectedComponentState?.loadPercent ?? 0}%` }}
                  />
                </div>
                <span className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  {selectedComponentState?.loadPercent ?? 0}%
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    CABLE, mm²
                  </span>
                  <select
                    value={selectedComponent.cableCrossSectionMm2}
                    onChange={(e) =>
                      onUpdateComponent(selectedComponent.id, {
                        cableCrossSectionMm2: Number(e.target.value),
                      })
                    }
                    className={`w-full font-mono-tabular ${inputCls}`}
                  >
                    {[0.75, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120].map((mm) => (
                      <option key={mm} value={mm}>
                        {mm} mm²
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    LENGTH, m
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={selectedComponent.cableLengthM}
                    onChange={(e) =>
                      onUpdateComponent(selectedComponent.id, {
                        cableLengthM: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className={`w-full font-mono-tabular ${inputCls}`}
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                  ROUTING METHOD
                </span>
                <select
                  value={selectedComponent.cableInstallMethod}
                  onChange={(e) =>
                    onUpdateComponent(selectedComponent.id, {
                      cableInstallMethod: e.target.value as PanelComponent['cableInstallMethod'],
                    })
                  }
                  className={`w-full ${inputCls}`}
                >
                  <option value="in_wall">In insulated wall</option>
                  <option value="conduit">In conduit</option>
                  <option value="tray">Cable tray</option>
                  <option value="free_air">Free air / Panel</option>
                </select>
              </label>

              {selectedComponentState && (
                <div className="flex items-center justify-between text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 pt-1">
                  <span>Max Iz: {selectedComponentState.cableMaxAmpacityA}A</span>
                  <span>
                    Ik: {selectedComponentState.shortCircuitKa}kA · Zs:{' '}
                    {selectedComponentState.loopImpedanceOhm}Ω
                  </span>
                </div>
              )}

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedComponent.criticalCircuit}
                  onChange={(e) =>
                    onUpdateComponent(selectedComponent.id, { criticalCircuit: e.target.checked })
                  }
                  className="rounded border-[#C8D5E8] dark:border-slate-700 bg-white dark:bg-[#151F32]"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300">Critical circuit</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => onDeleteComponent(selectedComponent.id)}
              className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              Delete component
            </button>
          </div>
        </>
      )}

      {/* ================= FIELD CABLE INSPECTOR ================= */}
      {!showMultiInspector &&
        selectedCable &&
        !selectedComponent &&
        !selectedWire &&
        !selectedBusbar &&
        !selectedDuct &&
        !selectedRail && (() => {
          const spec = FIELD_CABLE_SPECS[selectedCable.cableType] || FIELD_CABLE_SPECS.NYM;
          const isIn = selectedCable.direction === 'in';
          return (
            <>
              <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-6 h-6 rounded flex items-center justify-center shrink-0 border ${
                      isIn
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-500/40 dark:text-emerald-300'
                        : 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/60 dark:border-blue-500/40 dark:text-blue-300'
                    }`}
                  >
                    {isIn ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {selectedCable.label} · {isIn ? 'Cable In (Supply)' : 'Cable Out (Load)'}
                    </div>
                    <div className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      {selectedCable.cableType} {selectedCable.cores}×{selectedCable.crossSectionMm2}mm² · {selectedCable.glandSize || 'M25'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDeselect}
                  className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
                {/* Live status */}
                <div className="flex items-center justify-between px-2.5 py-2 rounded-md bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Signal State
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      selectedCableState?.energized
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {selectedCableState?.energized
                      ? isIn
                        ? 'Grid Live'
                        : 'Energized'
                      : 'Open / No Supply'}
                  </span>
                </div>

                {/* Direction */}
                <div>
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Direction
                  </span>
                  <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                    {(['in', 'out'] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() =>
                          onUpdateCable(selectedCable.id, {
                            direction: dir,
                            entrySide: dir === 'in' ? 'top' : 'bottom',
                          })
                        }
                        className={`py-1 text-xs font-medium rounded transition-colors ${
                          selectedCable.direction === dir ? segActiveCls : segIdleCls
                        }`}
                      >
                        {dir === 'in' ? 'Cable In (Supply)' : 'Cable Out (Load)'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Cable Type */}
                <label className="block">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Cable Standard Type
                  </span>
                  <select
                    value={selectedCable.cableType}
                    onChange={(e) => {
                      const nextType = e.target.value as FieldCableType;
                      const nextSpec = FIELD_CABLE_SPECS[nextType];
                      onUpdateCable(selectedCable.id, {
                        cableType: nextType,
                        installMethod: nextSpec.defaultInstallMethod,
                        cores:
                          nextType === 'NYA'
                            ? 1
                            : nextType === 'LIYCY'
                            ? 2
                            : selectedCable.cores < 2
                            ? nextSpec.defaultCoresOut
                            : selectedCable.cores,
                      });
                    }}
                    className={`w-full ${inputCls}`}
                  >
                    {FIELD_CABLE_TYPE_LIST.map((t) => (
                      <option key={t} value={t}>
                        {FIELD_CABLE_SPECS[t].label} — {FIELD_CABLE_SPECS[t].shortDesc}
                      </option>
                    ))}
                  </select>
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1 block">
                    {spec.shortDesc} · Gland: {spec.glandTone}
                  </span>
                </label>

                <label className="block">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Cable Tag / Label
                  </span>
                  <input
                    type="text"
                    value={selectedCable.label}
                    onChange={(e) => onUpdateCable(selectedCable.id, { label: e.target.value })}
                    className={`w-full ${inputCls}`}
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase block mb-0.5">
                      Cores
                    </span>
                    <select
                      value={selectedCable.cores}
                      onChange={(e) => {
                        const cores = Number(e.target.value);
                        onUpdateCable(selectedCable.id, {
                          cores,
                          phaseAssignment: cores >= 4 ? '3P' : selectedCable.phaseAssignment === '3P' ? 'L1' : selectedCable.phaseAssignment,
                          glandSize: suggestGlandSize(cores, selectedCable.crossSectionMm2),
                        });
                      }}
                      className={`w-full font-mono-tabular ${inputCls}`}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n} Core{n > 1 ? 's' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase block mb-0.5">
                      Size (mm²)
                    </span>
                    <select
                      value={selectedCable.crossSectionMm2}
                      onChange={(e) => {
                        const mm2 = Number(e.target.value);
                        onUpdateCable(selectedCable.id, {
                          crossSectionMm2: mm2,
                          glandSize: suggestGlandSize(selectedCable.cores, mm2),
                        });
                      }}
                      className={`w-full font-mono-tabular ${inputCls}`}
                    >
                      {[0.75, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120].map((mm) => (
                        <option key={mm} value={mm}>
                          {mm} mm²
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {selectedCable.cores <= 3 && selectedCable.cableType !== 'LIYCY' && (
                  <div>
                    <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                      Phase Assignment
                    </span>
                    <div className={`grid grid-cols-3 gap-1 ${segTrackCls}`}>
                      {(['L1', 'L2', 'L3'] as const).map((ph) => (
                        <button
                          key={ph}
                          type="button"
                          onClick={() => onUpdateCable(selectedCable.id, { phaseAssignment: ph })}
                          className={`py-1 text-xs font-mono-tabular font-medium rounded transition-colors ${
                            (selectedCable.phaseAssignment || 'L1') === ph ? segActiveCls : segIdleCls
                          }`}
                        >
                          {ph}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Enclosure Entry Wall
                  </span>
                  <div className={`grid grid-cols-2 gap-1 ${segTrackCls}`}>
                    {(['top', 'bottom'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => onUpdateCable(selectedCable.id, { entrySide: side })}
                        className={`py-1 text-xs font-medium rounded capitalize transition-colors ${
                          selectedCable.entrySide === side ? segActiveCls : segIdleCls
                        }`}
                      >
                        {side} gland
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase block mb-0.5">
                      Length (m)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={selectedCable.lengthM}
                      onChange={(e) =>
                        onUpdateCable(selectedCable.id, {
                          lengthM: Math.max(1, Number(e.target.value) || 10),
                        })
                      }
                      className={`w-full font-mono-tabular ${inputCls}`}
                    />
                  </label>
                  <label>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase block mb-0.5">
                      Cable Gland
                    </span>
                    <select
                      value={selectedCable.glandSize || 'M25'}
                      onChange={(e) => onUpdateCable(selectedCable.id, { glandSize: e.target.value })}
                      className={`w-full font-mono-tabular ${inputCls}`}
                    >
                      {['M16', 'M20', 'M25', 'M32', 'M40', 'M50', 'M63'].map((g) => (
                        <option key={g} value={g}>
                          PG / {g}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Install Method
                  </span>
                  <select
                    value={selectedCable.installMethod || 'conduit'}
                    onChange={(e) =>
                      onUpdateCable(selectedCable.id, {
                        installMethod: e.target.value as PanelCable['installMethod'],
                      })
                    }
                    className={`w-full ${inputCls}`}
                  >
                    <option value="conduit">Conduit / Pipe</option>
                    <option value="tray">Cable Tray / Ladder</option>
                    <option value="underground">Direct Underground Trench</option>
                    <option value="in_wall">In-Wall Concealed</option>
                    <option value="free_air">Free Air Cleated</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    {isIn ? 'Target Incomer Device' : 'Source Breaker / Device'}
                  </span>
                  <select
                    value={selectedCable.targetEntityId || ''}
                    onChange={(e) =>
                      onUpdateCable(selectedCable.id, {
                        targetEntityId: e.target.value || undefined,
                      })
                    }
                    className={`w-full ${inputCls}`}
                  >
                    <option value="">Auto-detect best device</option>
                    {project.components
                      .filter((c) => c.type !== 'BLANKING_PLATE')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.poles} {c.ratingA > 0 ? `${c.ratingA}A` : c.type})
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase block mb-1">
                    Destination / Origin Note
                  </span>
                  <input
                    type="text"
                    value={selectedCable.destinationNote || ''}
                    onChange={(e) =>
                      onUpdateCable(selectedCable.id, { destinationNote: e.target.value })
                    }
                    placeholder={isIn ? 'e.g. PLN / Trafo MDP' : 'e.g. Pompa / AC / Penerangan'}
                    className={`w-full ${inputCls}`}
                  />
                </label>

                <button
                  type="button"
                  onClick={() => onAutoWireCable(selectedCable.id)}
                  className="w-full py-2 px-3 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/70 dark:border-blue-500/40 dark:text-blue-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Auto-Wire Cable Cores
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteCable(selectedCable.id)}
                  className="w-full py-2 px-3 rounded-md bg-[#FDECEC] hover:bg-[#FADADA] border border-[#F5B7B7] text-rose-700 dark:bg-red-950/60 dark:hover:bg-red-900/70 dark:border-red-500/40 dark:text-red-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete cable
                </button>
              </div>
            </>
          );
        })()}

      {/* ================= PANEL SETTINGS ================= */}
      {!showMultiInspector && !selectedComponent && !selectedWire && !selectedBusbar && !selectedDuct && !selectedRail && !selectedCable && (
        <>
          <div className="px-3.5 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Panel settings
            </span>
            <button
              type="button"
              onClick={onCloseInspector}
              className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white text-xs lg:hidden"
            >
              »
            </button>
          </div>

          <div className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-4">
            {/* ENCLOSURE DIMENSIONS */}
            <div className="space-y-2.5 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase truncate">
                  Enclosure Dimensions
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onOptimizePanelSize && (
                    <button
                      type="button"
                      onClick={onOptimizePanelSize}
                      className="px-1.5 py-0.5 rounded bg-[#EBF1FF] hover:bg-[#DCE7FF] border border-[#C6D5FA] text-indigo-700 dark:bg-[#10203E] dark:hover:bg-[#162C54] dark:border-blue-500/40 dark:text-blue-300 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors"
                      title="Automatically find and relayout into the smallest optimal standard enclosure"
                    >
                      <Sparkles className="w-2.5 h-2.5" />
                      Auto-Fit
                    </button>
                  )}
                  <span className="text-[10.5px] font-mono-tabular text-indigo-600 dark:text-blue-400 font-semibold whitespace-nowrap">
                    {dimsMm.widthMm} × {dimsMm.heightMm} mm
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    WIDTH (MM)
                  </span>
                  <input
                    type="number"
                    min={MIN_PANEL_WIDTH_MM}
                    max={MAX_PANEL_WIDTH_MM}
                    step={20}
                    value={draftWidthMm}
                    onChange={(e) => setDraftWidthMm(e.target.value)}
                    onBlur={() => {
                      const val = Number(draftWidthMm);
                      if (Number.isFinite(val) && val > 0) {
                        commitEnclosureDims(val, dimsMm.heightMm);
                      } else {
                        setDraftWidthMm(String(dimsMm.widthMm));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const val = Number(draftWidthMm);
                        if (Number.isFinite(val) && val > 0) {
                          commitEnclosureDims(val, dimsMm.heightMm);
                        }
                      }
                    }}
                    className={`w-full font-mono-tabular ${inputCls}`}
                  />
                </label>
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    HEIGHT (MM)
                  </span>
                  <input
                    type="number"
                    min={MIN_PANEL_HEIGHT_MM}
                    max={MAX_PANEL_HEIGHT_MM}
                    step={20}
                    value={draftHeightMm}
                    onChange={(e) => setDraftHeightMm(e.target.value)}
                    onBlur={() => {
                      const val = Number(draftHeightMm);
                      if (Number.isFinite(val) && val > 0) {
                        commitEnclosureDims(dimsMm.widthMm, val);
                      } else {
                        setDraftHeightMm(String(dimsMm.heightMm));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const val = Number(draftHeightMm);
                        if (Number.isFinite(val) && val > 0) {
                          commitEnclosureDims(dimsMm.widthMm, val);
                        }
                      }
                    }}
                    className={`w-full font-mono-tabular ${inputCls}`}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-1">
                {[
                  { w: 300, h: 400 },
                  { w: 400, h: 500 },
                  { w: 400, h: 600 },
                  { w: 480, h: 360 },
                  { w: 620, h: 440 },
                  { w: 740, h: 500 },
                  { w: 1000, h: 640 },
                ].map((sz) => {
                  const active = dimsMm.widthMm === sz.w && dimsMm.heightMm === sz.h;
                  return (
                    <button
                      key={`${sz.w}x${sz.h}`}
                      type="button"
                      onClick={() => commitEnclosureDims(sz.w, sz.h)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border transition-colors ${
                        active
                          ? 'bg-[#E6EDFF] border-indigo-400 text-indigo-700 dark:bg-[#1D2D4D] dark:border-blue-500 dark:text-white'
                          : 'bg-white border-[#D4DFED] text-slate-600 hover:text-slate-900 dark:bg-[#151F32] dark:border-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {sz.w}×{sz.h}
                    </button>
                  );
                })}
              </div>
              {hasSmallerOptimal && bestOptimal && (
                <button
                  type="button"
                  onClick={() =>
                    onOptimizePanelSize
                      ? onOptimizePanelSize()
                      : commitEnclosureDims(bestOptimal.metrics.widthMm, bestOptimal.metrics.heightMm)
                  }
                  className="w-full px-2 py-1.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 dark:border-emerald-500/35 dark:text-emerald-300 text-[10.5px] font-medium flex items-center justify-between gap-2 transition-colors"
                  title="Compact panel and auto-relayout components cleanly"
                >
                  <span className="truncate">
                    Optimal fit: {bestOptimal.metrics.widthMm}×{bestOptimal.metrics.heightMm}mm ({bestOptimal.metrics.railsCount}×{bestOptimal.metrics.modulesPerRail}m · {bestOptimal.metrics.railUtilizationPct}%)
                  </span>
                  <span className="font-semibold shrink-0">Apply</span>
                </button>
              )}
              <div className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Reflow opt: {bestOptimal ? `${bestOptimal.metrics.widthMm}×${bestOptimal.metrics.heightMm}mm` : `${minRequiredMm.widthMm}×${minRequiredMm.heightMm}mm`}</span>
                <span>{activeBounds.w}×{activeBounds.h}px</span>
              </div>
            </div>

            {/* NETWORK */}
            <div className="space-y-2.5 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Network
              </div>
              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">PRESET</span>
                <select
                  value={settings.preset}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.includes('3ph')) {
                      onUpdateSettings({ preset: val, phases: 3, voltageV: 400 });
                    } else {
                      onUpdateSettings({ preset: val, phases: 1, voltageV: 230 });
                    }
                  }}
                  className={`col-span-2 ${inputCls}`}
                >
                  <option value="1ph 230V · TN-C-S">1ph 230V · TN-C-S</option>
                  <option value="3ph 400V · TN-C-S">3ph 400V · TN-C-S</option>
                  <option value="3ph 400V · TN-S">3ph 400V · TN-S</option>
                </select>
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">PHASES</span>
                <div className={`col-span-2 grid grid-cols-3 gap-1 ${segTrackCls}`}>
                  {([1, 2, 3] as const).map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          phases: ph,
                          voltageV: ph === 3 ? 400 : 230,
                          preset: `${ph}ph ${ph === 3 ? 400 : 230}V · ${settings.grounding}`,
                        })
                      }
                      className={`py-1 text-xs font-medium rounded transition-colors ${
                        settings.phases === ph ? segActiveCls : segIdleCls
                      }`}
                    >
                      {ph}ph
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">VOLTAGE</span>
                <select
                  value={settings.voltageV}
                  onChange={(e) =>
                    onUpdateSettings({ voltageV: Number(e.target.value) as 230 | 400 })
                  }
                  className={`col-span-2 font-mono-tabular ${inputCls}`}
                >
                  <option value={230}>230 V</option>
                  <option value={400}>400 V</option>
                </select>
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">GROUNDING</span>
                <select
                  value={settings.grounding}
                  onChange={(e) =>
                    onUpdateSettings({
                      grounding: e.target.value as PanelSettings['grounding'],
                    })
                  }
                  className={`col-span-2 ${inputCls}`}
                >
                  <option value="TN-C-S">TN-C-S</option>
                  <option value="TN-S">TN-S</option>
                  <option value="TT">TT</option>
                </select>
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">PEN SECTION</span>
                <div className={`col-span-2 grid grid-cols-2 gap-1 ${segTrackCls}`}>
                  {(['Panel', 'Input'] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onUpdateSettings({ penSection: sec })}
                      className={`py-1 text-xs font-medium rounded transition-colors ${
                        settings.penSection === sec ? segActiveCls : segIdleCls
                      }`}
                    >
                      {sec}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">FREQUENCY</span>
                <select
                  value={settings.frequencyHz}
                  onChange={(e) =>
                    onUpdateSettings({ frequencyHz: Number(e.target.value) as 50 | 60 })
                  }
                  className={`col-span-2 font-mono-tabular ${inputCls}`}
                >
                  <option value={50}>50 Hz</option>
                  <option value={60}>60 Hz</option>
                </select>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                <span className="text-slate-500 dark:text-slate-400">UPH / ULL</span>
                <span className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  230 / {settings.phases === 3 ? 400 : 230} V
                </span>
              </div>
            </div>

            {/* VALIDATION */}
            <div className="space-y-2.5 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Validation
              </div>
              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">REGIME</span>
                <div className={`col-span-2 grid grid-cols-3 gap-1 ${segTrackCls}`}>
                  {(['IEC', 'PUIL', 'PUE'] as const).map((reg) => (
                    <button
                      key={reg}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ regime: reg, regimeConfirmed: true })
                      }
                      className={`py-1 text-xs font-medium rounded transition-colors ${
                        settings.regime === reg ? segActiveCls : segIdleCls
                      }`}
                    >
                      {reg}
                    </button>
                  ))}
                </div>
              </div>
              {!settings.regimeConfirmed && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ regimeConfirmed: true })}
                  className="w-full text-left p-2.5 rounded-md bg-[#EBF1FF] border border-[#C6D5FA] text-slate-700 hover:bg-[#E1EAFE] dark:bg-[#10203E] dark:border-blue-500/40 dark:text-slate-200 dark:hover:bg-[#142950] text-[11.5px] leading-relaxed transition-colors"
                >
                  The validation regime ({settings.regime}) has not been confirmed yet. Tap here to confirm standard compliance rules.
                </button>
              )}
            </div>

            {/* POWER */}
            <div className="space-y-2 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Power
              </div>
              <div className="grid grid-cols-3 items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">P, KW</span>
                <input
                  type="number"
                  step="0.5"
                  min="1"
                  value={settings.maxPowerKw}
                  onChange={(e) =>
                    onUpdateSettings({ maxPowerKw: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className={`col-span-2 font-mono-tabular ${inputCls}`}
                />
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">I, A</span>
                <span className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  ≈ {maxCurrentA}
                </span>
              </div>
            </div>

            {/* ROUTING */}
            <div className="space-y-2 pb-3.5 border-b border-[#DFE7F2] dark:border-slate-800/80">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                  Routing
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-600 dark:text-slate-300">
                  {settings.ambientTempC} °C · ×{settings.groupingFactor}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    AMBIENT °C
                  </span>
                  <input
                    type="number"
                    min="15"
                    max="55"
                    value={settings.ambientTempC}
                    onChange={(e) =>
                      onUpdateSettings({ ambientTempC: Number(e.target.value) || 30 })
                    }
                    className={`w-full font-mono-tabular ${inputCls}`}
                  />
                </label>
                <label>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    GROUP FACTOR
                  </span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.5"
                    max="1"
                    value={settings.groupingFactor}
                    onChange={(e) =>
                      onUpdateSettings({ groupingFactor: Number(e.target.value) || 1 })
                    }
                    className={`w-full font-mono-tabular ${inputCls}`}
                  />
                </label>
              </div>
              <label className="flex items-start gap-2.5 p-2 rounded-md border border-[#D9E3F0] dark:border-slate-800 bg-white/80 dark:bg-[#131C2E]/80 cursor-pointer hover:border-indigo-300 dark:hover:border-blue-500/40 transition-colors">
                <input
                  type="checkbox"
                  checked={settings.routeToNearestDucting !== false}
                  onChange={(e) =>
                    onUpdateSettings({ routeToNearestDucting: e.target.checked })
                  }
                  className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-800 cursor-pointer"
                />
                <span className="min-w-0">
                  <span className="text-[11.5px] font-medium text-slate-800 dark:text-slate-100 block leading-tight">
                    Should be routing to nearest ducting
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 leading-snug">
                    {settings.routeToNearestDucting !== false
                      ? 'Auto-snaps wires through nearest 3.5cm ducting.'
                      : 'Free routing: click & drag wire bends anywhere without snapping to ducting.'}
                  </span>
                </span>
              </label>
            </div>

            {/* FAULT SOURCE */}
            <div className="space-y-2.5">
              <div className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                Fault Source
              </div>
              <select
                value={settings.faultMode}
                onChange={(e) =>
                  onUpdateSettings({
                    faultMode: e.target.value as PanelSettings['faultMode'],
                  })
                }
                className={`w-full ${inputCls}`}
              >
                <option value="PSCC at origin">PSCC at origin</option>
                <option value="Measured Ze">Measured Ze</option>
              </select>

              {settings.faultMode === 'PSCC at origin' ? (
                <div className="grid grid-cols-3 items-center gap-2">
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    IK AT ORIGIN, KA
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={settings.ikOriginKa}
                    onChange={(e) =>
                      onUpdateSettings({ ikOriginKa: Math.max(0.5, Number(e.target.value) || 6) })
                    }
                    className={`col-span-2 font-mono-tabular ${inputCls}`}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-3 items-center gap-2">
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400">ZE, OHM</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    value={settings.zeOhm}
                    onChange={(e) =>
                      onUpdateSettings({ zeOhm: Math.max(0.05, Number(e.target.value) || 0.35) })
                    }
                    className={`col-span-2 font-mono-tabular ${inputCls}`}
                  />
                </div>
              )}

              <div className="p-2.5 rounded-md bg-[#EBF1FF] border border-[#C6D5FA] text-slate-700 dark:bg-[#10203E] dark:border-blue-500/35 dark:text-slate-300 text-[11px] leading-relaxed">
                Refines breaking capacity (Icu) and disconnection loop impedance (Zs) across all branch circuits.
              </div>
            </div>

            {/* FIELD CABLES (IN & OUT) */}
            <div className="space-y-2.5 pt-3.5 border-t border-[#DFE7F2] dark:border-slate-800/80">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                  Field Cables ({project.cables?.length ?? 0})
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onAddCable('in')}
                    className="px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-500/40 dark:text-emerald-300 text-[10px] font-semibold"
                  >
                    + In
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddCable('out')}
                    className="px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 dark:bg-blue-950/60 dark:border-blue-500/40 dark:text-blue-300 text-[10px] font-semibold"
                  >
                    + Out
                  </button>
                </div>
              </div>
              {(project.cables?.length ?? 0) === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  No external NYM / NYFGBY field cables added yet. Drag from Infrastructure or click + In / + Out.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {project.cables!.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onSelectCable(c.id)}
                      className="w-full text-left px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] dark:bg-[#151F32] dark:hover:bg-slate-800 border border-[#D4DFED] dark:border-slate-800 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {c.label} · {c.cableType} {c.cores}×{c.crossSectionMm2}mm²
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {c.entrySide.toUpperCase()} {c.glandSize || ''} · {c.destinationNote || '—'}
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase shrink-0 ${
                          c.direction === 'in'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                            : 'bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300'
                        }`}
                      >
                        {c.direction}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
};
