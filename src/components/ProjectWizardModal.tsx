import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Cpu,
  Layers,
  Minus,
  Plus,
  Search,
  Sparkles,
  Spline,
  X,
} from 'lucide-react';
import { BRAND_META } from '../data/catalog.ts';
import {
  isPanelDoorMounted,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
} from '../engine/antiOverlap.ts';
import {
  computeWizardLimits,
  ENCLOSURE_SIZES,
  generateWizardWithReport,
  type EnclosureSizeOption,
  type WizardConfig,
} from '../engine/projectWizard.ts';
import type { CatalogItem, ComponentCategory, PanelProject } from '../types/panel.ts';
import { ComponentThumbnailSvg } from './DinComponentSvg.tsx';

interface ProjectWizardModalProps {
  open: boolean;
  catalog: CatalogItem[];
  onClose: () => void;
  onCreateProject: (project: PanelProject) => void;
}

const CATEGORY_TABS: Array<{ key: ComponentCategory | 'ALL'; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'PROTECTION', label: 'Protection' },
  { key: 'SWITCHING', label: 'Switching' },
  { key: 'METERING', label: 'Metering' },
  { key: 'POWER_SUPPLY', label: 'PSU' },
  { key: 'AUTOMATION', label: 'PLC & Net' },
  { key: 'INFRASTRUCTURE', label: 'Infra' },
];

export const ProjectWizardModal: React.FC<ProjectWizardModalProps> = ({
  open,
  catalog,
  onClose,
  onCreateProject,
}) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [projectName, setProjectName] = useState('Panel Vertikal 30×40cm Baru');
  const [enclosureId, setEnclosureId] = useState<EnclosureSizeOption['id']>('vertical-std');
  const [panelWidthMm, setPanelWidthMm] = useState(300);
  const [panelHeightMm, setPanelHeightMm] = useState(400);
  const [modulesPerRail, setModulesPerRail] = useState(8);
  const [railCount, setRailCount] = useState(2);
  const [phases, setPhases] = useState<1 | 3>(1);
  const [grounding, setGrounding] = useState<'TN-C-S' | 'TN-S' | 'TT'>('TN-C-S');
  const [maxPowerKw, setMaxPowerKw] = useState(10);
  const [autoDucting, setAutoDucting] = useState(true);
  const [autoWiring, setAutoWiring] = useState(true);

  const [qtyMap, setQtyMap] = useState<Record<string, number>>({
    'cat-rcd-schneider': 1,
    'cat-mcb-schneider': 6,
  });
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<ComponentCategory | 'ALL'>('ALL');

  const selectableCatalog = useMemo(
    () => catalog.filter((item) => item.type !== 'WIRING_DUCT'),
    [catalog]
  );

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return selectableCatalog.filter((item) => {
      if (catFilter !== 'ALL' && item.category !== catFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.series.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q)
      );
    });
  }, [selectableCatalog, search, catFilter]);

  const enclosureLimits = useMemo(
    () => computeWizardLimits(panelWidthMm, panelHeightMm, phases),
    [panelWidthMm, panelHeightMm, phases]
  );

  const wizardConfig: WizardConfig = useMemo(
    () => ({
      projectName,
      enclosureId,
      panelWidthMm,
      panelHeightMm,
      modulesPerRail,
      railCount,
      phases,
      grounding,
      maxPowerKw,
      autoDucting,
      autoWiring,
      items: Object.entries(qtyMap)
        .filter(([catalogId, qty]) => {
          if (qty <= 0) return false;
          const cat = catalog.find((c) => c.id === catalogId);
          if (phases === 1 && cat?.requiresThreePhase) return false;
          return true;
        })
        .map(([catalogId, qty]) => ({ catalogId, qty })),
    }),
    [
      projectName,
      enclosureId,
      panelWidthMm,
      panelHeightMm,
      modulesPerRail,
      railCount,
      phases,
      grounding,
      maxPowerKw,
      autoDucting,
      autoWiring,
      qtyMap,
      catalog,
    ]
  );

  const previewReport = useMemo(
    () => generateWizardWithReport(wizardConfig, catalog),
    [wizardConfig, catalog]
  );
  const previewProject = previewReport.project;

  if (!open) return null;

  const totalSelectedCount = Object.values(qtyMap).reduce((a, b) => a + b, 0);
  const totalUsedModules = previewProject.components
    .filter((c) => !isPanelDoorMounted(c))
    .reduce((a, c) => a + c.modules, 0);
  const previewCables = previewProject.cables || [];
  const topGlandCables = previewCables.filter((c) => c.entrySide === 'top');
  const bottomGlandCables = previewCables.filter((c) => c.entrySide === 'bottom');
  const effectiveRailCount = Math.min(railCount, enclosureLimits.maxRails);
  const effectiveModsPerRail = Math.min(modulesPerRail, enclosureLimits.maxModulesPerRail);
  const requestedCapacity = effectiveRailCount * effectiveModsPerRail;
  const dimsOverflow =
    railCount > enclosureLimits.maxRails ||
    modulesPerRail > enclosureLimits.maxModulesPerRail ||
    previewReport.overflowedItemsCount > 0 ||
    previewReport.verticalOverflow;

  const setItemQty = (catalogId: string, nextQty: number) => {
    const clean = Math.max(0, Math.min(48, Math.floor(nextQty) || 0));
    setQtyMap((prev) => {
      const next = { ...prev };
      if (clean === 0) delete next[catalogId];
      else next[catalogId] = clean;
      return next;
    });
  };

  const applyBundle = (bundle: 'mcb12' | 'plc' | 'clear') => {
    if (bundle === 'clear') {
      setQtyMap({});
      return;
    }
    if (bundle === 'mcb12') {
      setProjectName('Panel MCB 1P × 12');
      setEnclosureId('standard-16');
      setPanelWidthMm(560);
      setPanelHeightMm(400);
      setModulesPerRail(16);
      setRailCount(2);
      setQtyMap({
        'cat-rcd-schneider': 1,
        'cat-meter-iem2050': 1,
        'cat-mcb-schneider': 12,
      });
      return;
    }
    setProjectName('Panel Mitsubishi FX5U & MOXA');
    setEnclosureId('standard-16');
    setPanelWidthMm(560);
    setPanelHeightMm(400);
    setModulesPerRail(16);
    setRailCount(2);
    setQtyMap({
      'cat-mcb-schneider': 3,
      'cat-rcd-schneider': 1,
      'cat-meter-iem2050': 1,
      'cat-contactor-chint-nch8': 1,
      'cat-psu-meanwell-ndr240': 1,
      'cat-estop-station': 1,
      'cat-plc-mitsubishi-fx5u-32mr': 1,
      'cat-moxa-mb3170': 1,
      'cat-moxa-eds305': 1,
      'cat-terminal-block-io': 1,
      'cat-relay-interface': 1,
      'cat-cable-in': 1,
      'cat-cable-out': 2,
    });
  };

  const handleSelectEnclosure = (opt: EnclosureSizeOption) => {
    setEnclosureId(opt.id);
    setPanelWidthMm(opt.widthMm);
    setPanelHeightMm(opt.heightMm);
    setModulesPerRail(opt.modulesPerRail);
    setRailCount(opt.recommendedRails);
  };

  const handleAutoFitEnclosure = () => {
    const targetW = Math.max(panelWidthMm, previewReport.requiredWidthMm);
    const targetH = Math.max(panelHeightMm, previewReport.requiredHeightMm);
    setPanelWidthMm(targetW);
    setPanelHeightMm(targetH);
    const nextLimits = computeWizardLimits(targetW, targetH, phases);
    setRailCount((r) =>
      Math.min(nextLimits.maxRails, Math.max(r, Math.ceil(totalUsedModules / Math.max(1, modulesPerRail))))
    );
  };

  const handleConfirm = () => {
    if (dimsOverflow) return;
    onCreateProject(previewProject);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[90vh] bg-[#F7FAFE] dark:bg-[#0F1623] border border-[#D4DFED] dark:border-slate-700/80 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-white dark:bg-[#131C2E] border-b border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-indigo-500/10 dark:bg-blue-500/20 border border-indigo-300/60 dark:border-blue-500/40 flex items-center justify-center text-indigo-600 dark:text-blue-400">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Project Creation Wizard
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Configure enclosure size, DIN rails, component quantities, 3.5cm ducting & auto-wiring
              </p>
            </div>
          </div>

          {/* Step Tabs */}
          <div className="hidden sm:flex items-center gap-1.5 bg-[#EDF2FA] dark:bg-[#0B1120] p-1 rounded-lg border border-[#D6E0EE] dark:border-slate-800">
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                step === 1
                  ? 'bg-white text-indigo-700 shadow-2xs dark:bg-[#1E2B45] dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              1. Panel & DIN Rails
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                step === 2
                  ? 'bg-white text-indigo-700 shadow-2xs dark:bg-[#1E2B45] dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              2. Components ({totalSelectedCount}) & Auto-Wire
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-[#EDF2FA] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto dark-scroll">
          {step === 1 ? (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left 7 cols: Enclosure Size & DIN Rail Config */}
              <div className="lg:col-span-7 space-y-5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    Project Name
                  </label>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g. Main Distribution & PLC Panel"
                    className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 dark:focus:border-blue-500 rounded-lg px-3 py-2 text-sm text-slate-800 dark:text-slate-100 outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Enclosure / Panel Size
                    </span>
                    <span className="text-[11px] font-mono-tabular text-indigo-600 dark:text-blue-400 font-semibold">
                      {modulesPerRail} modules / rail
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {ENCLOSURE_SIZES.map((opt) => {
                      const active = enclosureId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectEnclosure(opt)}
                          className={`text-left p-3 rounded-lg border transition-all ${
                            active
                              ? 'bg-[#EBF0FF] border-indigo-400 ring-1 ring-indigo-300 dark:bg-[#172542] dark:border-blue-500 dark:ring-blue-500/40'
                              : 'bg-white border-[#D4DFED] hover:border-indigo-300 dark:bg-[#141D30] dark:border-slate-800 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                              {opt.label}
                            </span>
                            <span className="text-[10.5px] font-mono-tabular px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {opt.dimensionsMm}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            {opt.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white dark:bg-[#141D30] p-4 rounded-lg border border-[#D4DFED] dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Defined Panel Dimensions (mm)
                    </span>
                    <span className="text-[11px] font-mono-tabular text-indigo-600 dark:text-blue-400 font-semibold">
                      Max {enclosureLimits.maxRails}R × {enclosureLimits.maxModulesPerRail}m
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block mb-1">
                        WIDTH (MM)
                      </span>
                      <input
                        type="number"
                        min={MIN_PANEL_WIDTH_MM}
                        max={MAX_PANEL_WIDTH_MM}
                        step={10}
                        value={panelWidthMm}
                        onChange={(e) => {
                          const w = Math.max(MIN_PANEL_WIDTH_MM, Math.min(MAX_PANEL_WIDTH_MM, Number(e.target.value) || 480));
                          setPanelWidthMm(w);
                          const lim = computeWizardLimits(w, panelHeightMm, phases);
                          setModulesPerRail((m) => Math.min(m, lim.maxModulesPerRail));
                        }}
                        className="w-full font-mono-tabular bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none"
                      />
                    </label>
                    <label>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block mb-1">
                        HEIGHT (MM)
                      </span>
                      <input
                        type="number"
                        min={MIN_PANEL_HEIGHT_MM}
                        max={MAX_PANEL_HEIGHT_MM}
                        step={10}
                        value={panelHeightMm}
                        onChange={(e) => {
                          const h = Math.max(MIN_PANEL_HEIGHT_MM, Math.min(MAX_PANEL_HEIGHT_MM, Number(e.target.value) || 360));
                          setPanelHeightMm(h);
                          const lim = computeWizardLimits(panelWidthMm, h, phases);
                          setRailCount((r) => Math.min(r, lim.maxRails));
                        }}
                        className="w-full font-mono-tabular bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none"
                      />
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white dark:bg-[#141D30] p-4 rounded-lg border border-[#D4DFED] dark:border-slate-800">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                      Number of DIN Rails
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setRailCount((r) => Math.max(1, r - 1))}
                        className="w-8 h-8 rounded-md bg-[#EDF2FA] hover:bg-[#DFE7F5] dark:bg-slate-800 dark:hover:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-10 text-center font-mono-tabular text-base font-bold text-slate-800 dark:text-slate-100">
                        {railCount}
                      </span>
                      <button
                        type="button"
                        disabled={railCount >= enclosureLimits.maxRails}
                        onClick={() => setRailCount((r) => Math.min(enclosureLimits.maxRails, r + 1))}
                        className="w-8 h-8 rounded-md bg-[#EDF2FA] hover:bg-[#DFE7F5] dark:bg-slate-800 dark:hover:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <div className="flex items-center gap-1 ml-auto">
                        {[1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            disabled={n > enclosureLimits.maxRails}
                            onClick={() => setRailCount(n)}
                            className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-semibold disabled:opacity-35 ${
                              railCount === n
                                ? 'bg-indigo-500 text-white dark:bg-blue-600'
                                : 'bg-[#EDF2FA] text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {n}R
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                      Modules per Rail (Max {enclosureLimits.maxModulesPerRail}m)
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={8}
                        max={enclosureLimits.maxModulesPerRail}
                        step={1}
                        value={Math.min(modulesPerRail, enclosureLimits.maxModulesPerRail)}
                        onChange={(e) => setModulesPerRail(Number(e.target.value))}
                        className="flex-1 accent-indigo-500"
                      />
                      <span className="font-mono-tabular text-sm font-bold text-slate-800 dark:text-slate-100 w-12 text-right">
                        {Math.min(modulesPerRail, enclosureLimits.maxModulesPerRail)} m
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right 5 cols: Electrical Params & Automation Options */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-white dark:bg-[#141D30] p-4 rounded-lg border border-[#D4DFED] dark:border-slate-800 space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Electrical Supply Settings
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block mb-1">
                        PHASES
                      </span>
                      <div className="grid grid-cols-2 gap-1 bg-[#EDF2FA] dark:bg-[#0B1120] p-0.5 rounded-md border border-[#D4DFED] dark:border-slate-800">
                        {([1, 3] as const).map((ph) => (
                          <button
                            key={ph}
                            type="button"
                            onClick={() => setPhases(ph)}
                            className={`py-1 text-xs font-semibold rounded ${
                              phases === ph
                                ? 'bg-white text-indigo-700 shadow-2xs dark:bg-[#213152] dark:text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            {ph}ph ({ph === 3 ? '400V' : '230V'})
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block mb-1">
                        GROUNDING
                      </span>
                      <select
                        value={grounding}
                        onChange={(e) => setGrounding(e.target.value as 'TN-C-S' | 'TN-S' | 'TT')}
                        className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none"
                      >
                        <option value="TN-C-S">TN-C-S</option>
                        <option value="TN-S">TN-S</option>
                        <option value="TT">TT</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-slate-500 dark:text-slate-400 block mb-1">
                      SUPPLY CAPACITY (kW)
                    </span>
                    <input
                      type="number"
                      min={1}
                      step={0.5}
                      value={maxPowerKw}
                      onChange={(e) => setMaxPowerKw(Math.max(1, Number(e.target.value) || 10))}
                      className="w-full font-mono-tabular bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none"
                    />
                  </div>
                </div>

                {/* Automation Toggles */}
                <div className="bg-white dark:bg-[#141D30] p-4 rounded-lg border border-[#D4DFED] dark:border-slate-800 space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Automation Engine
                  </div>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoDucting}
                      onChange={(e) => setAutoDucting(e.target.checked)}
                      className="mt-0.5 rounded accent-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Auto Ducting 3.5cm Slotted Channels
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Generates top, inter-rail, bottom horizontal & left/right vertical 3.5cm PVC ducts.
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoWiring}
                      onChange={(e) => setAutoWiring(e.target.checked)}
                      className="mt-0.5 rounded accent-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Auto Wiring &amp; Busbar Branching
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Automatically builds L1/L2/L3/N/PE/+24V/0V &amp; PLC signal wires via busbars inside 3.5cm ducts.
                      </div>
                    </div>
                  </label>

                  <div className="pt-2 border-t border-[#E6EDF7] dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Total Panel Capacity</span>
                    <span className="font-mono-tabular font-bold text-indigo-700 dark:text-blue-400">
                      {railCount} × {modulesPerRail} = {requestedCapacity} DIN Modules
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 h-full">
              {/* Left 7 cols: Component Catalog + Qty Steppers */}
              <div className="lg:col-span-7 flex flex-col space-y-3 min-h-[380px]">
                {/* Quick Bundles */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
                    Quick Fill:
                  </span>
                  <button
                    type="button"
                    onClick={() => applyBundle('mcb12')}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#E8EEFF] text-indigo-700 border border-[#C6D5FA] hover:bg-[#DCE6FF] dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500/40"
                  >
                    MCB 1P × 12 + RCD
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBundle('plc')}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#E6F6EC] text-emerald-800 border border-[#B8E6CB] hover:bg-[#D5EFE0] dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500/40"
                  >
                    PLC FX5U + MOXA + MEANWELL
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBundle('clear')}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white text-slate-600 border border-[#D4DFED] hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 ml-auto"
                  >
                    Clear All
                  </button>
                </div>

                {/* Search + Categories */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search MCB 1P, FX5U, MEANWELL, MOXA, CHINT..."
                      className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-700 rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-400"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {CATEGORY_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setCatFilter(tab.key)}
                      className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                        catFilter === tab.key
                          ? 'bg-indigo-500 text-white dark:bg-blue-600'
                          : 'bg-white border border-[#D4DFED] text-slate-600 hover:bg-[#EDF2FA] dark:bg-[#141D30] dark:border-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Component List with Qty Steppers */}
                <div className="flex-1 max-h-[370px] overflow-y-auto dark-scroll bg-white dark:bg-[#131C2E] border border-[#D4DFED] dark:border-slate-800 rounded-lg divide-y divide-[#EEF2F7] dark:divide-slate-800/80">
                  {filteredCatalog.map((item) => {
                    const qty = qtyMap[item.id] || 0;
                    const disabled = Boolean(item.requiresThreePhase && phases === 1);
                    return (
                      <div
                        key={item.id}
                        className={`px-3 py-2 flex items-center gap-2.5 transition-colors ${
                          qty > 0
                            ? 'bg-[#F3F6FF] dark:bg-[#18243E]/70'
                            : 'hover:bg-[#F8FAFD] dark:hover:bg-[#162033]'
                        } ${disabled ? 'opacity-40' : ''}`}
                      >
                        <ComponentThumbnailSvg item={item} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.name}
                            </span>
                            <span
                              className={`text-[10px] font-mono-tabular px-1.5 py-0.2 rounded shrink-0 ${
                                item.type === 'CABLE_IN' || item.type === 'CABLE_OUT'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : item.defaultMountType === 'panel_door'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {item.type === 'CABLE_IN'
                                ? 'Bottom Gland'
                                : item.type === 'CABLE_OUT'
                                ? 'Top/Bot Gland'
                                : item.defaultMountType === 'panel_door'
                                ? 'Door Ø22'
                                : `${item.defaultModules}m`}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                            {BRAND_META[item.brand].short} · {item.sku} · {item.shortDesc}
                          </div>
                        </div>

                        {!disabled && item.type === 'MCB' && qty === 0 && (
                          <button
                            type="button"
                            onClick={() => setItemQty(item.id, 12)}
                            className="px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-semibold bg-[#E8EEFF] text-indigo-700 hover:bg-[#DCE6FF] dark:bg-blue-950/60 dark:text-blue-300 shrink-0"
                            title="Add 12 units"
                          >
                            ×12
                          </button>
                        )}

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={disabled || qty === 0}
                            onClick={() => setItemQty(item.id, qty - 1)}
                            className="w-6 h-6 rounded border border-[#D4DFED] dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-35"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={48}
                            disabled={disabled}
                            value={qty}
                            onChange={(e) => setItemQty(item.id, Number(e.target.value))}
                            className="w-10 text-center font-mono-tabular text-xs font-semibold bg-white dark:bg-[#0F1623] border border-[#D4DFED] dark:border-slate-700 rounded py-0.5 text-slate-800 dark:text-slate-100 outline-none"
                          />
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => setItemQty(item.id, qty + 1)}
                            className="w-6 h-6 rounded border border-[#D4DFED] dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-35"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right 5 cols: Live Auto-Placement & Auto-Wiring Preview */}
              <div className="lg:col-span-5 flex flex-col space-y-3">
                <div className="bg-white dark:bg-[#131C2E] border border-[#D4DFED] dark:border-slate-800 rounded-lg p-3.5 space-y-3 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-indigo-500" />
                      Auto-Placement Preview
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      {totalUsedModules} / {requestedCapacity} mod
                    </span>
                  </div>

                  {/* Capacity Bar */}
                  <div className="h-2 bg-[#EAEFF7] dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        dimsOverflow
                          ? 'bg-rose-500'
                          : 'bg-indigo-500 dark:bg-blue-500'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.round((totalUsedModules / Math.max(1, requestedCapacity)) * 100))}%`,
                      }}
                    />
                  </div>

                  {dimsOverflow && (
                    <div className="p-2.5 rounded-md bg-[#FDECEC] border border-[#F5B7B7] dark:bg-red-950/60 dark:border-red-500/40 flex items-center justify-between gap-2 text-[11px] text-rose-800 dark:text-red-200">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {previewReport.overflowReason ||
                            (previewReport.overflowedItemsCount > 0
                              ? `${previewReport.overflowedItemsCount} component(s) exceed active panel (${panelWidthMm}×${panelHeightMm}mm).`
                              : `Rail configuration exceeds active panel (${panelWidthMm}×${panelHeightMm}mm).`)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={handleAutoFitEnclosure}
                        className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0"
                      >
                        Enlarge ({previewReport.requiredWidthMm}×{previewReport.requiredHeightMm}mm)
                      </button>
                    </div>
                  )}

                  {/* Per-Rail Visual Schematic Preview + Enclosure Glands */}
                  <div className="space-y-2.5 max-h-[260px] overflow-y-auto dark-scroll pr-1">
                    {topGlandCables.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            Top Enclosure Glands (Field Cables)
                          </span>
                          <span className="font-mono-tabular text-slate-400">
                            {topGlandCables.length} cable{topGlandCables.length > 1 ? 's' : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1 p-1.5 rounded bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/40">
                          {topGlandCables.map((cbl) => (
                            <span
                              key={cbl.id}
                              title={`${cbl.label} (${cbl.cableType} ${cbl.cores}×${cbl.crossSectionMm2}mm²)`}
                              className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tabular font-semibold bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200"
                            >
                              ↑ {cbl.label} · {cbl.phaseAssignment || 'L1'}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {previewProject.rails.map((rail) => {
                      const railComps = previewProject.components.filter(
                        (c) => !isPanelDoorMounted(c) && c.railId === rail.id
                      );
                      const used = railComps.reduce((a, c) => a + c.modules, 0);
                      return (
                        <div key={rail.id} className="space-y-1">
                          <div className="flex items-center justify-between text-[10.5px]">
                            <span className="font-semibold text-slate-600 dark:text-slate-300 truncate">
                              {rail.name}
                            </span>
                            <span className="font-mono-tabular text-slate-400">
                              {used}/{rail.modulesCapacity}m
                            </span>
                          </div>
                          <div className="relative h-8 bg-[#E9EEF6] dark:bg-[#0B1120] border border-[#CFD8E6] dark:border-slate-800 rounded flex items-center px-1 gap-0.5 overflow-hidden">
                            {railComps.length === 0 ? (
                              <span className="text-[10px] text-slate-400 mx-auto">Empty DIN rail</span>
                            ) : (
                              railComps.map((c) => {
                                const widthPct = (c.modules / rail.modulesCapacity) * 100;
                                const isPlc = c.type === 'PLC_CPU' || c.type === 'MODBUS_GATEWAY' || c.type === 'ETH_SWITCH';
                                const isPsu = c.type === 'DC_PSU';
                                return (
                                  <div
                                    key={c.id}
                                    title={`${c.name} (${c.modules}m)`}
                                    style={{ width: `${Math.max(4, widthPct)}%` }}
                                    className={`h-6 rounded-[3px] border text-[9px] font-mono-tabular font-semibold flex items-center justify-center truncate px-0.5 ${
                                      isPlc
                                        ? 'bg-[#E5ECFF] border-indigo-300 text-indigo-800 dark:bg-blue-950 dark:border-blue-500/50 dark:text-blue-200'
                                        : isPsu
                                        ? 'bg-[#E6F6EC] border-emerald-300 text-emerald-800 dark:bg-emerald-950 dark:border-emerald-500/50 dark:text-emerald-200'
                                        : 'bg-white border-slate-300 text-slate-700 dark:bg-slate-800 dark:border-slate-600 dark:text-slate-200'
                                    }`}
                                  >
                                    {c.type === 'MCB' ? `${c.ratingA}A` : c.type.slice(0, 4)}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {bottomGlandCables.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-semibold text-sky-700 dark:text-sky-300">
                            Bottom Enclosure Glands (Supply / Field)
                          </span>
                          <span className="font-mono-tabular text-slate-400">
                            {bottomGlandCables.length} cable{bottomGlandCables.length > 1 ? 's' : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1 p-1.5 rounded bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/40">
                          {bottomGlandCables.map((cbl) => (
                            <span
                              key={cbl.id}
                              title={`${cbl.label} (${cbl.cableType} ${cbl.cores}×${cbl.crossSectionMm2}mm²)`}
                              className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-tabular font-semibold bg-white dark:bg-slate-800 border border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200"
                            >
                              ↓ {cbl.label} · {cbl.cableType}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Generated Summary Chips */}
                  <div className="pt-2.5 border-t border-[#E6EDF7] dark:border-slate-800 grid grid-cols-4 gap-1.5 text-center">
                    <div className="p-2 rounded bg-[#F3F6FB] dark:bg-[#0B1120]">
                      <div className="text-sm font-bold font-mono-tabular text-slate-800 dark:text-slate-100">
                        {previewProject.components.length}
                      </div>
                      <div className="text-[10px] text-slate-500">DIN / Door</div>
                    </div>
                    <div className="p-2 rounded bg-[#F3F6FB] dark:bg-[#0B1120]">
                      <div className="text-sm font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                        {previewCables.length}
                      </div>
                      <div className="text-[10px] text-slate-500">Gland Cables</div>
                    </div>
                    <div className="p-2 rounded bg-[#F3F6FB] dark:bg-[#0B1120]">
                      <div className="text-sm font-bold font-mono-tabular text-indigo-700 dark:text-blue-400 flex items-center justify-center gap-1">
                        <Spline className="w-3 h-3" />
                        {previewProject.wires.length}
                      </div>
                      <div className="text-[10px] text-slate-500">Auto Wires</div>
                    </div>
                    <div className="p-2 rounded bg-[#F3F6FB] dark:bg-[#0B1120]">
                      <div className="text-sm font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400 flex items-center justify-center gap-1">
                        <Cpu className="w-3 h-3" />
                        {previewProject.ducts?.length || 0}
                      </div>
                      <div className="text-[10px] text-slate-500">3.5cm Ducts</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white dark:bg-[#131C2E] border-t border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => (step === 2 ? setStep(1) : onClose())}
            className="px-3.5 py-1.5 rounded-md border border-[#D4DFED] dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            {step === 2 ? '← Back to Enclosure' : 'Cancel'}
          </button>

          <div className="flex items-center gap-2">
            {step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-1.5 rounded-md bg-indigo-500 hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 shadow-xs"
              >
                Next: Choose Components ({totalSelectedCount})
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={dimsOverflow}
                onClick={handleConfirm}
                className="px-4 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-white flex items-center gap-1.5 shadow-xs"
              >
                <Check className="w-3.5 h-3.5" />
                Generate Panel ({previewProject.components.length} Devices
                {previewCables.length > 0 ? ` · ${previewCables.length} Cables` : ''} · {panelWidthMm}×
                {panelHeightMm}mm)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
