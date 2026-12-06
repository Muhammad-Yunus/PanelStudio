import React, { useState } from 'react';
import { ArrowLeft, ClipboardList, Download, FileSpreadsheet, Printer, Tag, Upload, Zap } from 'lucide-react';
import { BRAND_META } from '../data/catalog.ts';
import type { PanelProject, SimulationResult } from '../types/panel.ts';

interface ExportSheetViewProps {
  project: PanelProject;
  simulation: SimulationResult;
  onBack: () => void;
  onImportJson?: () => void;
}

export const ExportSheetView: React.FC<ExportSheetViewProps> = ({
  project,
  simulation,
  onBack,
  onImportJson,
}) => {
  const [pageMode, setPageMode] = useState<'Auto' | 'A4 landscape' | 'A4 portrait'>('Auto');
  const [section, setSection] = useState<'all' | 'bom' | 'labels'>('all');

  const totalModules = project.components.reduce((acc, c) => acc + c.modules, 0);
  const todayStr = new Date().toLocaleDateString('en-US');

  const handleDownloadCsv = () => {
    const header = [
      '#',
      'Type',
      'Brand',
      'Series',
      'SKU',
      'Name',
      'Rating_A',
      'Curve',
      'RCD_mA',
      'Modules',
      'Cable',
      'Zone',
      'Load_kW',
    ];
    const compRows = project.components.map((c, idx) => [
      idx + 1,
      c.type,
      BRAND_META[c.brand].label,
      c.series,
      c.sku,
      `"${c.name.replace(/"/g, '""')}"`,
      c.ratingA || '-',
      c.curve || '-',
      c.rcdSensitivityMa || '-',
      c.modules,
      c.cableCrossSectionMm2 > 0 ? `${c.cableConductors}x${c.cableCrossSectionMm2}mm2 / ${c.cableLengthM}m` : '-',
      c.zone,
      c.loadKw,
    ]);
    const cableRows = (project.cables || []).map((c, idx) => [
      project.components.length + idx + 1,
      c.direction === 'in' ? 'CABLE_IN' : 'CABLE_OUT',
      c.cableType,
      c.glandSize || '-',
      c.entrySide.toUpperCase(),
      `"${c.label.replace(/"/g, '""')}"`,
      '-',
      '-',
      '-',
      0,
      `${c.cores}x${c.crossSectionMm2}mm2 / ${c.lengthM}m`,
      `"${(c.destinationNote || '-').replace(/"/g, '""')}"`,
      0,
    ]);
    const rows = [...compRows, ...cableRows];
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-bom.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.panel.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] text-slate-900 flex flex-col">
      {/* Top Toolbar (Matches Image 5) */}
      <div className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>

          <button
            type="button"
            onClick={() => {
              setSection('all');
              setTimeout(() => window.print(), 50);
            }}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            Print specification
          </button>

          <button
            type="button"
            onClick={() => setSection(section === 'labels' ? 'all' : 'labels')}
            className={`px-3 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 ${
              section === 'labels'
                ? 'border-blue-500 bg-blue-50 text-blue-700'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            DIN Labels
          </button>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Export BOM CSV
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Export JSON
          </button>

          {onImportJson && (
            <button
              type="button"
              onClick={onImportJson}
              className="px-3 py-1.5 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-semibold text-indigo-700 flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-600" />
              Import JSON
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200 text-xs">
            {(['Auto', 'A4 landscape', 'A4 portrait'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPageMode(m)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  pageMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white flex items-center gap-1.5 shadow-xs"
          >
            <Printer className="w-3.5 h-3.5" />
            Print all
          </button>
        </div>
      </div>

      {/* Centered White Technical Sheet */}
      <div className="flex-1 p-4 sm:p-8 overflow-y-auto">
        <div
          className={`print-sheet mx-auto bg-white rounded-xl border border-slate-200 shadow-sm p-6 sm:p-10 ${
            pageMode === 'A4 portrait' ? 'max-w-[820px]' : 'max-w-[1120px]'
          }`}
        >
          {/* Sheet Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 pb-5 border-b-2 border-slate-900">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">Panel Studio</div>
                <div className="text-[11px] text-slate-500">IEC 60364 & PLC CAD</div>
              </div>
            </div>

            <div className="sm:text-center">
              <h1 className="text-xl font-bold text-slate-900">{project.name}</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {section === 'labels' ? 'DIN Rail Circuit Labels' : 'Equipment specification & Bill of Materials'}
              </p>
            </div>

            <div className="flex items-start gap-3 sm:justify-end">
              <div className="text-[11px] text-slate-600 sm:text-right leading-relaxed font-mono-tabular">
                <div>
                  Network: {project.settings.phases}-phase / {project.settings.grounding}
                </div>
                <div>
                  Voltage: {project.settings.voltageV}V / {project.settings.phases === 3 ? 400 : project.settings.voltageV}V
                </div>
                <div>Supply capacity: {project.settings.maxPowerKw} kW</div>
                <div>Date: {todayStr}</div>
              </div>
              {/* Deterministic SVG Technical Stamp */}
              <svg viewBox="0 0 36 36" className="w-12 h-12 shrink-0 border border-slate-300 p-0.5 bg-white">
                <rect x="2" y="2" width="10" height="10" fill="#0F172A" />
                <rect x="4" y="4" width="6" height="6" fill="#FFFFFF" />
                <rect x="5" y="5" width="4" height="4" fill="#0F172A" />
                <rect x="24" y="2" width="10" height="10" fill="#0F172A" />
                <rect x="26" y="4" width="6" height="6" fill="#FFFFFF" />
                <rect x="27" y="5" width="4" height="4" fill="#0F172A" />
                <rect x="2" y="24" width="10" height="10" fill="#0F172A" />
                <rect x="4" y="26" width="6" height="6" fill="#FFFFFF" />
                <rect x="5" y="27" width="4" height="4" fill="#0F172A" />
                <rect x="15" y="5" width="4" height="4" fill="#0F172A" />
                <rect x="15" y="13" width="6" height="6" fill="#0F172A" />
                <rect x="24" y="16" width="8" height="4" fill="#0F172A" />
                <rect x="15" y="24" width="5" height="8" fill="#0F172A" />
                <rect x="24" y="25" width="8" height="7" fill="#0F172A" />
              </svg>
            </div>
          </div>

          {section === 'labels' ? (
            <div className="mt-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                {project.components
                  .filter((c) => c.type !== 'BLANKING_PLATE')
                  .map((c) => (
                    <div
                      key={c.id}
                      className="border border-slate-300 rounded p-2.5 flex flex-col justify-between bg-slate-50"
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-500">
                        <span>{c.type}</span>
                        <span>{c.ratingA > 0 ? `${c.curve || ''}${c.ratingA}A` : c.poles}</span>
                      </div>
                      <div className="text-xs font-bold text-slate-900 mt-1 truncate">{c.name}</div>
                      <div className="text-[10px] text-slate-500 mt-1">
                        {c.zone} · {BRAND_META[c.brand].short}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          ) : (
            <>
              {/* Equipment Specification Table */}
              <div className="mt-6 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-2">#</th>
                      <th className="py-2.5 px-2">Type</th>
                      <th className="py-2.5 px-2">Brand / SKU</th>
                      <th className="py-2.5 px-2">Name</th>
                      <th className="py-2.5 px-2">Rating</th>
                      <th className="py-2.5 px-2">Curve</th>
                      <th className="py-2.5 px-2">RCD</th>
                      <th className="py-2.5 px-2">Modules</th>
                      <th className="py-2.5 px-2">Cable</th>
                      <th className="py-2.5 px-2">Source</th>
                      <th className="py-2.5 px-2 text-right">Load</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {project.components.map((c, idx) => {
                      const parent = project.components.find((p) => p.id === c.sourceId);
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/80">
                          <td className="py-2 px-2 font-mono-tabular text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-2 font-medium text-slate-700">
                            {c.type === 'BLANKING_PLATE' ? '—' : c.type}
                          </td>
                          <td className="py-2 px-2 text-slate-600">
                            <div className="font-medium text-slate-800">{BRAND_META[c.brand].short}</div>
                            <div className="text-[10.5px] font-mono-tabular text-slate-400">{c.sku}</div>
                          </td>
                          <td className="py-2 px-2 font-medium text-slate-900">{c.name}</td>
                          <td className="py-2 px-2 font-mono-tabular font-semibold text-slate-900">
                            {c.ratingA > 0 ? `${c.ratingA}A` : '—'}
                          </td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">{c.curve || '—'}</td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">
                            {c.rcdSensitivityMa ? `${c.rcdSensitivityMa}mA ${c.rcdType || 'A'}` : '—'}
                          </td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">{c.modules}</td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">
                            {c.cableCrossSectionMm2 > 0
                              ? `${c.cableConductors}×${c.cableCrossSectionMm2}mm² / ${c.cableLengthM}m`
                              : '—'}
                          </td>
                          <td className="py-2 px-2 text-slate-500">
                            {parent ? parent.name : c.sourceId === null ? c.sourceRole : '—'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono-tabular text-slate-600">
                            {c.loadKw > 0 ? `${c.loadKw.toFixed(2)} kW` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="py-3 text-right text-[11px] font-mono-tabular text-slate-500 border-t border-slate-200">
                  Total items: {project.components.length} | Total DIN-modules: {totalModules} | Active Load: {simulation.totalLoadKw} kW
                </div>
              </div>

              {/* Field Cables Schedule (Cable In & Cable Out) */}
              {(project.cables?.length ?? 0) > 0 && (
                <div className="mt-6">
                  <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-600" />
                    Field Cables Schedule (Cable In &amp; Cable Out)
                  </h2>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2 px-2">#</th>
                        <th className="py-2 px-2">Label</th>
                        <th className="py-2 px-2">Direction</th>
                        <th className="py-2 px-2">Cable Type</th>
                        <th className="py-2 px-2">Spec</th>
                        <th className="py-2 px-2">Gland &amp; Entry</th>
                        <th className="py-2 px-2">Length</th>
                        <th className="py-2 px-2">Destination / Target</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {project.cables!.map((cable, idx) => {
                        const targetComp = cable.targetEntityId
                          ? project.components.find((c) => c.id === cable.targetEntityId)
                          : undefined;
                        return (
                          <tr key={cable.id} className="hover:bg-slate-50/80">
                            <td className="py-2 px-2 font-mono-tabular text-slate-400">{idx + 1}</td>
                            <td className="py-2 px-2 font-semibold text-slate-900">{cable.label}</td>
                            <td className="py-2 px-2">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  cable.direction === 'in'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-blue-100 text-blue-800'
                                }`}
                              >
                                {cable.direction === 'in' ? 'Cable In' : 'Cable Out'}
                              </span>
                            </td>
                            <td className="py-2 px-2 font-mono-tabular font-medium text-slate-800">
                              {cable.cableType}
                            </td>
                            <td className="py-2 px-2 font-mono-tabular text-slate-700">
                              {cable.cores}×{cable.crossSectionMm2}mm²
                            </td>
                            <td className="py-2 px-2 font-mono-tabular text-slate-600">
                              {cable.glandSize || 'M25'} · {cable.entrySide.toUpperCase()} ({cable.installMethod || 'conduit'})
                            </td>
                            <td className="py-2 px-2 font-mono-tabular text-slate-600">
                              {cable.lengthM} m
                            </td>
                            <td className="py-2 px-2 text-slate-600">
                              {targetComp ? `${targetComp.name} (${cable.destinationNote || ''})` : cable.destinationNote || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 3.5cm Wiring Ducts Schedule */}
              {(project.ducts?.length ?? 0) > 0 && (
                <div className="mt-6">
                  <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-slate-500" />
                    Slotted Wiring Ducts (3.5cm / 35×50mm)
                  </h2>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2 px-2">#</th>
                        <th className="py-2 px-2">Channel</th>
                        <th className="py-2 px-2">Profile</th>
                        <th className="py-2 px-2">Orientation</th>
                        <th className="py-2 px-2">Run Length (px)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {project.ducts!.map((duct, idx) => (
                        <tr key={duct.id}>
                          <td className="py-2 px-2 font-mono-tabular text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-2 font-medium text-slate-800">{duct.label}</td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">{duct.widthMm}mm (3.5cm)</td>
                          <td className="py-2 px-2 capitalize text-slate-600">{duct.orientation}</td>
                          <td className="py-2 px-2 font-mono-tabular text-slate-600">{duct.lengthPx} px</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* PLC I/O Schedule if PLC present */}
              {project.components.some((c) => c.type === 'PLC_CPU') && (
                <div className="mt-8">
                  <h2 className="text-sm font-bold text-slate-900 mb-3">
                    PLC I/O & Automation Signal Schedule
                  </h2>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                        <th className="py-2 px-2">Address</th>
                        <th className="py-2 px-2">Channel Status</th>
                        <th className="py-2 px-2">Continuity</th>
                        <th className="py-2 px-2">Diagnostic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {Object.entries(simulation.plcSignalContinuity).map(([addr, info]) => (
                        <tr key={addr}>
                          <td className="py-2 px-2 font-mono-tabular font-semibold text-slate-900">{addr}</td>
                          <td className="py-2 px-2">{info.connected ? 'Wired' : 'Unwired'}</td>
                          <td className="py-2 px-2">
                            {info.energized ? (
                              <span className="text-emerald-700 font-semibold">24VDC OK</span>
                            ) : (
                              <span className="text-amber-700">Open / Offline</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-slate-500">{info.reason || 'Nominal'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
