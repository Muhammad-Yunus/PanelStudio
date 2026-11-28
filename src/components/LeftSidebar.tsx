import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Hand,
  Layers,
  MousePointer2,
  PanelLeftClose,
  PlusSquare,
  Search,
  Spline,
  Zap,
} from 'lucide-react';
import { BRAND_META } from '../data/catalog.ts';
import type { BrandId, BusbarBlock, CatalogItem, ComponentCategory } from '../types/panel.ts';
import { ComponentThumbnailSvg } from './DinComponentSvg.tsx';

interface LeftSidebarProps {
  catalog: CatalogItem[];
  phases: 1 | 2 | 3;
  activeTool: 'select' | 'pan' | 'wire';
  pendingPlaceItem: CatalogItem | null;
  libraryOpen: boolean;
  onCloseLibrary: () => void;
  onSelectTool: (tool: 'select' | 'pan' | 'wire') => void;
  onAddRail: () => void;
  onAddCombBusbar: () => void;
  onAddBusbar: (kind: BusbarBlock['kind']) => void;
  onAddDuct: () => void;
  onPickCatalogItem: (item: CatalogItem | null) => void;
}

const CATEGORY_CONFIG: Array<{
  key: ComponentCategory;
  label: string;
  colorClass: string;
}> = [
  { key: 'PROTECTION', label: 'PROTECTION', colorClass: 'bg-indigo-400 dark:bg-blue-500' },
  { key: 'SWITCHING', label: 'SWITCHING', colorClass: 'bg-amber-400 dark:bg-amber-500' },
  { key: 'MONITORING', label: 'MONITORING', colorClass: 'bg-purple-400 dark:bg-violet-500' },
  { key: 'METERING', label: 'METERING', colorClass: 'bg-emerald-400 dark:bg-emerald-500' },
  { key: 'POWER_SUPPLY', label: 'POWER SUPPLY', colorClass: 'bg-rose-400 dark:bg-red-500' },
  { key: 'AUTOMATION', label: 'PLC & AUTOMATION', colorClass: 'bg-sky-400 dark:bg-cyan-500' },
  { key: 'INFRASTRUCTURE', label: 'INFRASTRUCTURE', colorClass: 'bg-slate-400 dark:bg-slate-500' },
];

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  catalog,
  phases,
  activeTool,
  pendingPlaceItem,
  libraryOpen,
  onCloseLibrary,
  onSelectTool,
  onAddRail,
  onAddCombBusbar,
  onAddBusbar,
  onAddDuct,
  onPickCatalogItem,
}) => {
  const [search, setSearch] = useState('');
  const [brandFilter, setBrandFilter] = useState<BrandId | 'all'>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (brandFilter !== 'all' && item.brand !== brandFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.series.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q)
      );
    });
  }, [catalog, search, brandFilter]);

  const toolButtons = [
    {
      id: 'panel-view',
      label: 'Panel Layout',
      shortcut: '1',
      active: activeTool === 'select',
      icon: Layers,
      onClick: () => onSelectTool('select'),
    },
    {
      id: 'select',
      label: 'Select / Place / Move',
      shortcut: 'V',
      active: activeTool === 'select',
      icon: MousePointer2,
      onClick: () => onSelectTool('select'),
    },
    {
      id: 'pan',
      label: 'Pan Canvas',
      shortcut: 'H',
      active: activeTool === 'pan',
      icon: Hand,
      onClick: () => onSelectTool('pan'),
    },
    {
      id: 'wire',
      label: 'Wiring Mode',
      shortcut: 'W',
      active: activeTool === 'wire',
      icon: Spline,
      onClick: () => onSelectTool('wire'),
    },
    {
      id: 'add-rail',
      label: 'Add DIN Rail',
      shortcut: 'L',
      active: false,
      icon: PlusSquare,
      onClick: onAddRail,
    },
    {
      id: 'add-comb',
      label: 'Add Comb Busbar',
      shortcut: 'C',
      active: false,
      icon: Zap,
      onClick: onAddCombBusbar,
    },
  ];

  return (
    <div className="flex h-full shrink-0 z-30">
      {/* Far-Left Vertical Tool Rail */}
      <div className="w-11 bg-[#EEF3FA] dark:bg-[#0B1120] border-r border-[#D6E0EE] dark:border-slate-800/90 flex flex-col items-center py-2.5 gap-2 shrink-0 transition-colors">
        {toolButtons.map((btn) => {
          const Icon = btn.icon;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={btn.onClick}
              title={`${btn.label} (${btn.shortcut})`}
              className={`relative w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
                btn.active
                  ? 'bg-[#E2EAFF] text-indigo-700 border border-indigo-300 dark:bg-[#172554] dark:text-blue-400 dark:border-blue-500/70'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-[#E4ECF7] dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/70 border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="absolute bottom-0.5 right-0.5 text-[7.5px] font-mono-tabular text-slate-400 dark:text-slate-500 leading-none">
                {btn.shortcut}
              </span>
            </button>
          );
        })}
      </div>

      {/* Component Library Sidebar */}
      {libraryOpen && (
        <aside className="w-[264px] bg-[#F7FAFE] dark:bg-[#0F1623] border-r border-[#D6E0EE] dark:border-slate-800/90 flex flex-col h-full shrink-0 transition-colors">
          {/* Header */}
          <div className="px-3 py-2.5 border-b border-[#DFE7F2] dark:border-slate-800/80 flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-600 dark:text-slate-300 uppercase">
              Components
            </span>
            <button
              type="button"
              onClick={onCloseLibrary}
              className="p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded hover:bg-[#E7EEF8] dark:hover:bg-slate-800/60 lg:hidden"
              title="Close library"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search & Brand Filter */}
          <div className="p-2.5 space-y-2 border-b border-[#DFE7F2] dark:border-slate-800/70">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search FX5U, MOXA, MEANWELL..."
                className="w-full bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 focus:border-indigo-400 dark:focus:border-blue-500 rounded-md pl-8 pr-7 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
              />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500 border border-[#D4DFED] dark:border-slate-700 rounded px-1">
                /
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                Brand
              </span>
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value as BrandId | 'all')}
                className="bg-white dark:bg-[#151F32] border border-[#D4DFED] dark:border-slate-800 rounded-md px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-400 dark:focus:border-blue-500"
              >
                <option value="all">All Brands ({Object.keys(BRAND_META).length})</option>
                {(Object.keys(BRAND_META) as BrandId[]).map((b) => (
                  <option key={b} value={b}>
                    {BRAND_META[b].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Soft Pastel Busbar & 3.5cm Duct Buttons */}
            <div className="flex items-center gap-1 pt-0.5 flex-wrap">
              <span className="text-[10px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase mr-auto">
                Bars & Duct
              </span>
              <button
                type="button"
                onClick={() => onAddBusbar('N')}
                className="px-1.5 py-1 rounded text-[10.5px] font-semibold bg-[#E6F0FF] text-[#2B59C3] border border-[#BDD6FF] hover:bg-[#D7E7FF] dark:bg-[#132544] dark:text-blue-400 dark:border-blue-500/40 dark:hover:bg-blue-900/40 transition-colors"
              >
                + N
              </button>
              <button
                type="button"
                onClick={() => onAddBusbar('PE')}
                className="px-1.5 py-1 rounded text-[10.5px] font-semibold bg-[#E6F6EC] text-[#1F7A4C] border border-[#B8E6CB] hover:bg-[#D5EFE0] dark:bg-[#0F291E] dark:text-emerald-400 dark:border-emerald-500/40 dark:hover:bg-emerald-900/40 transition-colors"
              >
                + PE
              </button>
              <button
                type="button"
                onClick={() => onAddBusbar('DC24_PLUS')}
                className="px-1.5 py-1 rounded text-[10.5px] font-semibold bg-[#FFEBEB] text-[#C24141] border border-[#FCC5C5] hover:bg-[#FADCDC] dark:bg-[#2E1318] dark:text-red-400 dark:border-red-500/40 dark:hover:bg-red-900/40 transition-colors"
              >
                +24V
              </button>
              <button
                type="button"
                onClick={onAddDuct}
                title="Add 3.5cm slotted wiring duct"
                className="px-1.5 py-1 rounded text-[10.5px] font-semibold bg-[#ECEFF5] text-slate-700 border border-[#CBD5E1] hover:bg-[#E2E8F0] dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700 transition-colors"
              >
                + 3.5cm
              </button>
            </div>
          </div>

          {/* Categorized Device List */}
          <div className="flex-1 overflow-y-auto dark-scroll px-2 py-2 space-y-2.5">
            {CATEGORY_CONFIG.map((cat) => {
              const items = filteredCatalog.filter((i) => i.category === cat.key);
              if (items.length === 0) return null;
              const isCollapsed = collapsed[cat.key];

              return (
                <div key={cat.key}>
                  <button
                    type="button"
                    onClick={() => setCollapsed((prev) => ({ ...prev, [cat.key]: !prev[cat.key] }))}
                    className="w-full flex items-center justify-between px-1.5 py-1 text-[10.5px] font-semibold tracking-wider text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                      <span className={`w-2 h-2 rounded-[2px] ${cat.colorClass}`} />
                      {cat.label}
                    </span>
                    <span className="font-mono-tabular text-slate-400 dark:text-slate-500">
                      {items.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="mt-1 space-y-0.5">
                      {items.map((item) => {
                        const disabled = Boolean(item.requiresThreePhase && phases === 1);
                        const isPending = pendingPlaceItem?.id === item.id;
                        return (
                          <div
                            key={item.id}
                            draggable={!disabled}
                            onDragStart={(e) => {
                              if (disabled) return;
                              e.dataTransfer.setData(
                                'application/panel-catalog-id',
                                JSON.stringify(item)
                              );
                            }}
                            onClick={() => {
                              if (disabled) return;
                              onPickCatalogItem(isPending ? null : item);
                            }}
                            className={`flex items-center gap-2.5 px-2 py-1.5 rounded-md transition-colors ${
                              disabled
                                ? 'opacity-40 cursor-not-allowed'
                                : isPending
                                ? 'bg-[#E5ECFF] border border-indigo-400 dark:bg-blue-950/70 dark:border-blue-500/70 cursor-pointer'
                                : 'hover:bg-[#EBF1FA] dark:hover:bg-[#172135] border border-transparent cursor-pointer'
                            }`}
                          >
                            <ComponentThumbnailSvg item={item} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {item.name}
                                </span>
                                <span className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400 shrink-0">
                                  {item.specsSummary}
                                </span>
                              </div>
                              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                                {disabled
                                  ? 'Not available for single-phase'
                                  : `${BRAND_META[item.brand].short} · ${item.shortDesc}`}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom placement hint */}
          <div className="px-3 py-2 border-t border-[#DFE7F2] dark:border-slate-800/80 text-[10.5px] text-slate-500 dark:text-slate-400 bg-[#EFF4FB] dark:bg-[#0C121E]">
            Drag onto a rail, or click — then pick a place
          </div>
        </aside>
      )}
    </div>
  );
};
