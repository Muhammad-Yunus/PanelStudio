import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  ChevronDown,
  Cloud,
  Download,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  Share2,
  Sparkles,
  Sun,
  Undo2,
  Zap,
} from 'lucide-react';
import { AiAgentDrawer } from './components/AiAgentDrawer.tsx';
import { AuthAndCloudModal, type AuthUser, type SimulationRunRow } from './components/AuthAndCloudModal.tsx';
import { ExportSheetView } from './components/ExportSheetView.tsx';
import { LeftSidebar } from './components/LeftSidebar.tsx';
import { PanelCanvas } from './components/PanelCanvas.tsx';
import { ProjectWizardModal } from './components/ProjectWizardModal.tsx';
import { RightInspector } from './components/RightInspector.tsx';
import { COMPONENT_CATALOG } from './data/catalog.ts';
import {
  PRESET_APARTMENT_1PH,
  PRESET_BAS_HIGHSCOPE,
  PRESET_EMPTY_PANEL,
  PRESET_PANEL_UTAMA,
  PRESET_PLC_PICK_PLACE,
} from './data/presets.ts';
import {
  checkPanelBoundaryOverflows,
  clampDuctToBounds,
  computeMinRequiredPanelMm,
  findFreeSlotAcrossRails,
  findNearestFreeSlotOnRail,
  getActivePanelBounds,
  getPanelDimensionsMm,
  isBusbarPositionValid,
  isDuctPositionValid,
  isRailWithinBounds,
  LAYOUT_DUCT_WIDTH_PX,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  MIN_RAIL_STEP_Y,
  resolveAllOverlaps,
  resolveBusbarPosition,
  resolveDuctPosition,
} from './engine/antiOverlap.ts';
import { solvePanelSimulation } from './engine/electricalSolver.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  PanelComponent,
  PanelProject,
  PanelSettings,
  WireConnection,
} from './types/panel.ts';

function cloneProject(p: PanelProject): PanelProject {
  return JSON.parse(JSON.stringify(p)) as PanelProject;
}

function normalizeProjectBounds(p: PanelProject): PanelProject {
  const cloned = cloneProject(p);
  const dims = getPanelDimensionsMm(cloned);
  cloned.settings = {
    ...cloned.settings,
    panelWidthMm: dims.widthMm,
    panelHeightMm: dims.heightMm,
  };
  return cloned;
}

export default function App() {
  // Default Light Theme (soft pastel) with Dark Theme toggle
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Primary Workspace State (Blank 2-rail starter panel)
  const [project, setProject] = useState<PanelProject>(() => cloneProject(PRESET_EMPTY_PANEL));
  const [historyPast, setHistoryPast] = useState<PanelProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<PanelProject[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>(COMPONENT_CATALOG);

  // Views & Modes
  const [workspaceView, setWorkspaceView] = useState<'panel' | 'export'>('panel');
  const [activeTool, setActiveTool] = useState<'select' | 'pan' | 'wire'>('select');
  const [pendingPlaceItem, setPendingPlaceItem] = useState<CatalogItem | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [selectedBusbarId, setSelectedBusbarId] = useState<string | null>(null);
  const [selectedDuctId, setSelectedDuctId] = useState<string | null>(null);
  const [showIkOverlay, setShowIkOverlay] = useState(false);
  const [showCoOverlay, setShowCoOverlay] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [aiAgentOpen, setAiAgentOpen] = useState(false);

  // Responsive Sidebars
  const [libraryOpen, setLibraryOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true
  );
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true
  );

  // Backend, Auth (Bearer token held strictly in memory) & Cloud State
  const [dbConnected, setDbConnected] = useState(false);
  const [dbError, setDbError] = useState<string | undefined>(undefined);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiModel, setAiModel] = useState<string | undefined>(undefined);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [cloudProjects, setCloudProjects] = useState<PanelProject[]>([]);
  const [validationRuns, setValidationRuns] = useState<SimulationRunRow[]>([]);
  const [modalState, setModalState] = useState<{ open: boolean; mode: 'auth' | 'cloud' | 'share' }>({
    open: false,
    mode: 'auth',
  });
  const [cloudSyncBanner, setCloudSyncBanner] = useState<string | null>(null);
  const [boundaryWarning, setBoundaryWarning] = useState<string | null>(null);

  const notifyBoundaryBlock = useCallback((msg: string) => {
    setBoundaryWarning(msg);
    setTimeout(() => {
      setBoundaryWarning((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  // Real-time Electrical & Signal Solver
  const simulation = useMemo(() => solvePanelSimulation(project), [project]);

  // Fetch health, catalog, and optional shared project on mount
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        setDbConnected(Boolean(d.dbConnected));
        setDbError(d.dbError);
        setAiConfigured(Boolean(d.aiConfigured));
        setAiModel(d.aiModel);
      })
      .catch(() => {
        setDbConnected(false);
      });

    fetch('/api/catalog')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.items) && d.items.length > 0) {
          setCatalog(d.items as CatalogItem[]);
        }
      })
      .catch(() => {
        // Fallback to local catalog module
      });

    const params = new URLSearchParams(window.location.search);
    const shareSlug = params.get('share');
    if (shareSlug) {
      fetch(`/api/share/${encodeURIComponent(shareSlug)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.project) {
            setProject(normalizeProjectBounds(d.project as PanelProject));
            setCloudSyncBanner('Viewing shared panel');
          }
        })
        .catch(() => {});
    }
  }, []);

  const commitProjectChange = useCallback(
    (updater: (prev: PanelProject) => PanelProject) => {
      setProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setHistoryPast((past) => [...past.slice(-29), cloneProject(prev)]);
        setHistoryFuture([]);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setHistoryFuture((future) => [cloneProject(project), ...future]);
      setProject(previous);
      return past.slice(0, -1);
    });
  }, [project]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setHistoryPast((past) => [...past, cloneProject(project)]);
      setProject(next);
      return future.slice(1);
    });
  }, [project]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (isInput) return;

      if (e.key === 'Escape') {
        setSelectedComponentId(null);
        setSelectedWireId(null);
        setSelectedBusbarId(null);
        setSelectedDuctId(null);
        setPendingPlaceItem(null);
        setActiveTool('select');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedComponentId) {
          commitProjectChange((prev) => ({
            ...prev,
            components: prev.components.filter((c) => c.id !== selectedComponentId),
            wires: prev.wires.filter(
              (w) => w.fromId !== selectedComponentId && w.toId !== selectedComponentId
            ),
          }));
          setSelectedComponentId(null);
        } else if (selectedWireId) {
          commitProjectChange((prev) => ({
            ...prev,
            wires: prev.wires.filter((w) => w.id !== selectedWireId),
          }));
          setSelectedWireId(null);
        } else if (selectedBusbarId) {
          commitProjectChange((prev) => ({
            ...prev,
            busbars: prev.busbars.filter((b) => b.id !== selectedBusbarId),
            wires: prev.wires.filter(
              (w) => w.fromId !== selectedBusbarId && w.toId !== selectedBusbarId
            ),
          }));
          setSelectedBusbarId(null);
        } else if (selectedDuctId) {
          commitProjectChange((prev) => ({
            ...prev,
            ducts: (prev.ducts || []).filter((d) => d.id !== selectedDuctId),
          }));
          setSelectedDuctId(null);
        }
      } else if (e.altKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        setActiveTool((t) => (t === 'wire' ? 'select' : 'wire'));
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'h') {
        setActiveTool('pan');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    selectedComponentId,
    selectedWireId,
    selectedBusbarId,
    selectedDuctId,
    commitProjectChange,
  ]);

  // Cloud / PostgreSQL helpers
  const fetchCloudProjects = useCallback(async (token: string) => {
    const res = await fetch('/api/projects', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setCloudProjects(data.projects || []);
    }
  }, []);

  const fetchValidationRuns = useCallback(async (token: string, projectId: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) return;
    const res = await fetch(`/api/projects/${projectId}/runs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setValidationRuns(data.runs || []);
    }
  }, []);

  const handleAuthSuccess = async (token: string, loggedUser: AuthUser) => {
    setAuthToken(token);
    setUser(loggedUser);
    await fetchCloudProjects(token);
    setCloudSyncBanner('Connected to PostgreSQL');
    setTimeout(() => setCloudSyncBanner(null), 3000);
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    setAuthToken(null);
    setUser(null);
    setCloudProjects([]);
    setValidationRuns([]);
  };

  const handleSaveProjectToCloud = async () => {
    if (!authToken) return;
    const isUuid = /^[0-9a-f-]{36}$/i.test(project.id);
    const url = isUuid ? `/api/projects/${project.id}` : '/api/projects';
    const method = isUuid ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(project),
    });
    if (res.ok) {
      const data = await res.json();
      setProject(data.project);
      await fetchCloudProjects(authToken);
      setCloudSyncBanner('Saved to PostgreSQL');
      setTimeout(() => setCloudSyncBanner(null), 2500);
    }
  };

  const handleCreateNewCloudProject = async () => {
    if (!authToken) return;
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ ...project, name: `${project.name} (Copy)` }),
    });
    if (res.ok) {
      const data = await res.json();
      setProject(data.project);
      await fetchCloudProjects(authToken);
    }
  };

  const handleDeleteCloudProject = async (id: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/projects/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      await fetchCloudProjects(authToken);
    }
  };

  const handleRunServerValidation = async () => {
    if (!authToken) return;
    let targetId = project.id;
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) {
      const saveRes = await fetch('/api/projects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(project),
      });
      if (!saveRes.ok) return;
      const saved = await saveRes.json();
      setProject(saved.project);
      targetId = saved.project.id;
      await fetchCloudProjects(authToken);
    } else {
      await handleSaveProjectToCloud();
    }

    const res = await fetch(`/api/projects/${targetId}/validate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      await fetchValidationRuns(authToken, targetId);
      setCloudSyncBanner('Validation audit recorded');
      setTimeout(() => setCloudSyncBanner(null), 2500);
    }
  };

  const handleTogglePublicShare = async (isPublic: boolean) => {
    if (!authToken) return;
    const updated = { ...project, isPublic };
    setProject(updated);
    const isUuid = /^[0-9a-f-]{36}$/i.test(updated.id);
    const res = await fetch(isUuid ? `/api/projects/${updated.id}` : '/api/projects', {
      method: isUuid ? 'PUT' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(updated),
    });
    if (res.ok) {
      const data = await res.json();
      setProject(data.project);
      await fetchCloudProjects(authToken);
    }
  };

  // Component & Rail Operations (with Anti-Overlap & Strict Active Enclosure Bounds)
  const handlePlaceCatalogItem = (
    item: CatalogItem,
    railId: string,
    posMod: number,
    pt?: { x: number; y: number }
  ) => {
    if (item.type === 'WIRING_DUCT') {
      const bounds = getActivePanelBounds(project);
      const isVertical = item.id.includes('-v') || item.name.toLowerCase().includes('vertical');
      const rawDuct: CableDuct = clampDuctToBounds(
        {
          id: `duct-${Date.now()}`,
          label: isVertical ? 'Vertical Riser' : 'Horizontal Trunking',
          orientation: isVertical ? 'vertical' : 'horizontal',
          x: pt ? Math.round(pt.x) : bounds.x + 4,
          y: pt ? Math.round(pt.y) : bounds.y + 120,
          lengthPx: isVertical ? Math.min(420, bounds.h - 8) : Math.min(720, bounds.w - 8),
          widthMm: 35,
        },
        bounds
      );
      const resolved = resolveDuctPosition(project, rawDuct);
      const finalDuct = { ...rawDuct, x: resolved.x, y: resolved.y };
      if (!isDuctPositionValid(project, finalDuct)) {
        notifyBoundaryBlock(
          `Blocked: 3.5cm duct cannot fit without overlapping or overflowing active panel (${bounds.widthMm}×${bounds.heightMm}mm).`
        );
        setPendingPlaceItem(null);
        return;
      }
      commitProjectChange((prev) => ({
        ...prev,
        ducts: [...(prev.ducts || []), finalDuct],
      }));
      setPendingPlaceItem(null);
      setSelectedDuctId(finalDuct.id);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedBusbarId(null);
      setInspectorOpen(true);
      return;
    }

    const bounds = getActivePanelBounds(project);
    const compId = `cmp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newCompBase: PanelComponent = {
      id: compId,
      catalogId: item.id,
      type: item.type,
      brand: item.brand,
      series: item.series,
      sku: item.sku,
      railId,
      positionMod: posMod,
      modules: item.defaultModules,
      poles: item.defaultPoles,
      name: item.name,
      ratingA: item.defaultRatingA,
      curve: item.defaultCurve,
      breakingCapacityKa: item.defaultBreakingKa,
      rcdSensitivityMa: item.defaultRcdMa,
      rcdType: item.defaultRcdMa ? 'A' : undefined,
      zone: item.category === 'AUTOMATION' ? 'PLC Control' : 'Living Room',
      supplyDirection: 'top',
      sourceId: project.components[0]?.id ?? null,
      sourceRole: item.category === 'AUTOMATION' ? '24V_PSU' : 'Grid',
      loadKw: item.defaultLoadKw,
      cableCrossSectionMm2: item.defaultCableMm2,
      cableConductors: item.defaultCableConductors,
      cableLengthM: 10,
      cableInstallMethod: 'in_wall',
      criticalCircuit: false,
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
          : item.type === 'SOLENOID_VALVE'
          ? 'Y0/Y1'
          : item.type === 'VACUUM_GRIPPER'
          ? 'Y2'
          : item.type === 'PROXIMITY_SENSOR'
          ? 'X0'
          : undefined,
    };

    const slot = findFreeSlotAcrossRails(project, railId, item.defaultModules, posMod);
    if (!slot) {
      // Check if an expansion DIN rail fits strictly inside active enclosure bounds
      const lastRail = project.rails[project.rails.length - 1];
      const newRailY = (lastRail?.y ?? 186) + 270;
      const newRail = {
        id: `rail-${Date.now()}`,
        name: `Rail ${project.rails.length + 1} — Expansion`,
        modulesCapacity: lastRail?.modulesCapacity ?? 16,
        y: newRailY,
        x: lastRail?.x,
      };
      const candidate: PanelProject = {
        ...project,
        rails: [...project.rails, newRail],
        busbars: project.busbars.map((b) =>
          b.y >= newRailY - 120 ? { ...b, y: b.y + 270 } : b
        ),
        components: [...project.components, { ...newCompBase, railId: newRail.id, positionMod: 0 }],
      };
      if (!isRailWithinBounds(newRail, bounds) || checkPanelBoundaryOverflows(candidate).length > 0) {
        notifyBoundaryBlock(
          `Blocked: "${item.name}" (${item.defaultModules}m) would overflow active panel area (${bounds.widthMm}×${bounds.heightMm}mm). Enlarge panel width/height in Panel settings.`
        );
        setPendingPlaceItem(null);
        return;
      }
      commitProjectChange(() => candidate);
    } else {
      const candidate: PanelProject = {
        ...project,
        components: [
          ...project.components,
          { ...newCompBase, railId: slot.railId, positionMod: slot.posMod },
        ],
      };
      if (checkPanelBoundaryOverflows(candidate).length > 0) {
        notifyBoundaryBlock(
          `Blocked: "${item.name}" overflows active panel area (${bounds.widthMm}×${bounds.heightMm}mm).`
        );
        setPendingPlaceItem(null);
        return;
      }
      commitProjectChange(() => candidate);
    }

    setPendingPlaceItem(null);
    setSelectedComponentId(compId);
    setSelectedDuctId(null);
    setInspectorOpen(true);
  };

  const handleMoveComponent = (id: string, railId: string, posMod: number) => {
    setProject((prev) => {
      const target = prev.components.find((c) => c.id === id);
      if (!target) return prev;
      const freeSlot = findNearestFreeSlotOnRail(prev, railId, target.modules, posMod, id);
      if (freeSlot === null) return prev;
      if (freeSlot === target.positionMod && railId === target.railId) return prev;
      return {
        ...prev,
        components: prev.components.map((c) =>
          c.id === id ? { ...c, railId, positionMod: freeSlot } : c
        ),
      };
    });
  };

  const handleMoveBusbar = (id: string, x: number, y: number) => {
    setProject((prev) => {
      const target = prev.busbars.find((b) => b.id === id);
      if (!target) return prev;
      const resolved = resolveBusbarPosition(
        prev,
        { ...target, x, y },
        id,
        { x: target.x, y: target.y }
      );
      if (resolved.x === target.x && resolved.y === target.y) return prev;
      if (!isBusbarPositionValid(prev, { ...target, x: resolved.x, y: resolved.y }, id)) {
        return prev;
      }
      return {
        ...prev,
        busbars: prev.busbars.map((b) =>
          b.id === id ? { ...b, x: resolved.x, y: resolved.y } : b
        ),
      };
    });
  };

  const handleMoveDuct = (id: string, x: number, y: number) => {
    setProject((prev) => {
      const target = (prev.ducts || []).find((d) => d.id === id);
      if (!target) return prev;
      const resolved = resolveDuctPosition(
        prev,
        { ...target, x, y },
        id,
        { x: target.x, y: target.y }
      );
      if (resolved.x === target.x && resolved.y === target.y) return prev;
      if (!isDuctPositionValid(prev, { ...target, x: resolved.x, y: resolved.y }, id)) {
        return prev;
      }
      return {
        ...prev,
        ducts: (prev.ducts || []).map((d) =>
          d.id === id ? { ...d, x: resolved.x, y: resolved.y } : d
        ),
      };
    });
  };

  const handleAddDuct = () => {
    const bounds = getActivePanelBounds(project);
    const newId = `duct-${Date.now()}`;
    const lastRailY = project.rails[project.rails.length - 1]?.y ?? 456;
    const rawDuct: CableDuct = clampDuctToBounds(
      {
        id: newId,
        label: `Trunking ${(project.ducts?.length || 0) + 1}`,
        orientation: 'horizontal',
        x: bounds.x + 4,
        y: Math.min(bounds.bottom - LAYOUT_DUCT_WIDTH_PX - 4, lastRailY + 100),
        lengthPx: Math.min(864, Math.max(160, bounds.w - 8)),
        widthMm: 35,
      },
      bounds
    );
    const resolved = resolveDuctPosition(project, rawDuct);
    const finalDuct = { ...rawDuct, x: resolved.x, y: resolved.y };
    if (!isDuctPositionValid(project, finalDuct)) {
      notifyBoundaryBlock(
        `Blocked: No free non-overlapping room for another 3.5cm duct inside ${bounds.widthMm}×${bounds.heightMm}mm panel.`
      );
      return;
    }
    commitProjectChange((prev) => ({
      ...prev,
      ducts: [...(prev.ducts || []), finalDuct],
    }));
    setSelectedDuctId(newId);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setInspectorOpen(true);
  };

  const handleAddRail = () => {
    const bounds = getActivePanelBounds(project);
    const lastRail = project.rails[project.rails.length - 1];
    const lastY = lastRail?.y ?? 186;
    const newRailY = lastY + Math.max(270, MIN_RAIL_STEP_Y);
    const idx = project.rails.length + 1;
    const newRail = {
      id: `rail-${Date.now()}`,
      name: `Rail ${idx} — Expansion circuits`,
      modulesCapacity: lastRail?.modulesCapacity ?? 16,
      y: newRailY,
      x: lastRail?.x,
    };

    if (!isRailWithinBounds(newRail, bounds)) {
      notifyBoundaryBlock(
        `Blocked: Adding Rail ${idx} overflows active panel height (${bounds.widthMm}×${bounds.heightMm}mm). Increase Height (mm) in Panel settings first.`
      );
      return;
    }

    const nextBusbars = project.busbars.map((b) =>
      b.y >= newRailY - 120 ? { ...b, y: b.y + 270 } : b
    );
    const nextDucts = (project.ducts || []).map((d) => {
      if (d.orientation === 'horizontal' && d.y + LAYOUT_DUCT_WIDTH_PX > newRailY - 84 && d.y < newRailY + 84) {
        return { ...d, y: newRailY + 100 };
      }
      return d;
    });

    const candidate: PanelProject = {
      ...project,
      ducts: nextDucts,
      busbars: nextBusbars,
      rails: [...project.rails, newRail],
    };

    if (checkPanelBoundaryOverflows(candidate).length > 0) {
      notifyBoundaryBlock(
        `Blocked: Adding Rail ${idx} pushes bottom ducts/busbars outside active panel (${bounds.widthMm}×${bounds.heightMm}mm). Increase Height (mm) first.`
      );
      return;
    }

    commitProjectChange(() => resolveAllOverlaps(candidate));
  };

  const handleAddCombBusbar = () => {
    const targetRail = project.rails[0];
    if (!targetRail) return;
    commitProjectChange((prev) => ({
      ...prev,
      combBusbars: [
        ...prev.combBusbars,
        {
          id: `comb-${Date.now()}`,
          railId: targetRail.id,
          side: 'top',
          startMod: 0,
          endMod: Math.min(3.5, Math.max(0.5, targetRail.modulesCapacity - 0.5)),
          poles: '1P',
          ratingA: 63,
          brand: 'schneider',
          partNumber: 'A9XPH112',
          conductor: 'L1',
        },
      ],
    }));
  };

  const handleAddBusbar = (kind: BusbarBlock['kind']) => {
    const bounds = getActivePanelBounds(project);
    const labelMap: Record<BusbarBlock['kind'], string> = {
      N: 'N',
      PE: 'PE',
      L: 'L',
      DC24_PLUS: '+24V',
      DC24_MINUS: '0V',
    };
    const colorMap: Record<BusbarBlock['kind'], BusbarBlock['color']> = {
      N: 'blue',
      PE: 'green',
      L: 'amber',
      DC24_PLUS: 'red',
      DC24_MINUS: 'slate',
    };
    const lastRailY = project.rails[project.rails.length - 1]?.y ?? 456;
    const draft: BusbarBlock = {
      id: `bus-${Date.now()}`,
      kind,
      label: labelMap[kind],
      x: Math.min(bounds.right - 160, kind === 'PE' ? 650 : 120),
      y: Math.min(bounds.bottom - 52, lastRailY + 170),
      terminalsCount: kind === 'PE' ? 8 : 6,
      color: colorMap[kind],
      orientation: 'horizontal',
    };
    const resolved = resolveBusbarPosition(project, draft);
    const finalBus = { ...draft, x: resolved.x, y: resolved.y };
    if (!isBusbarPositionValid(project, finalBus)) {
      notifyBoundaryBlock(
        `Blocked: Busbar "${labelMap[kind]}" cannot fit inside ${bounds.widthMm}×${bounds.heightMm}mm enclosure without overlapping or overflowing.`
      );
      return;
    }
    commitProjectChange((prev) => ({
      ...prev,
      busbars: [...prev.busbars, finalBus],
    }));
  };

  const selectedComponent = useMemo(
    () => project.components.find((c) => c.id === selectedComponentId) || null,
    [project.components, selectedComponentId]
  );

  const selectedWire = useMemo(
    () => project.wires.find((w) => w.id === selectedWireId) || null,
    [project.wires, selectedWireId]
  );

  const selectedBusbar = useMemo(
    () => project.busbars.find((b) => b.id === selectedBusbarId) || null,
    [project.busbars, selectedBusbarId]
  );

  const selectedDuct = useMemo(
    () => (project.ducts || []).find((d) => d.id === selectedDuctId) || null,
    [project.ducts, selectedDuctId]
  );

  const loadTemplate = (tpl: PanelProject) => {
    setProject(normalizeProjectBounds(tpl));
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setSelectedDuctId(null);
    setProjectMenuOpen(false);
  };

  if (workspaceView === 'export') {
    return (
      <ExportSheetView
        project={project}
        simulation={simulation}
        onBack={() => setWorkspaceView('panel')}
      />
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#EEF3F9] text-slate-800 dark:bg-[#0B1120] dark:text-slate-100 overflow-hidden transition-colors">
      {/* ================= TOP HEADER BAR ================= */}
      <header className="h-12 px-3 bg-[#F6F9FD] dark:bg-[#0D1321] border-b border-[#D6E0EE] dark:border-slate-800/90 flex items-center justify-between gap-3 shrink-0 z-40 transition-colors">
        {/* Left Zone */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setLibraryOpen((v) => !v)}
            className="p-1.5 rounded text-slate-500 hover:text-slate-800 hover:bg-[#E7EEF8] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800/70 lg:hidden"
            title="Toggle component library"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Project Dropdown Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-800 dark:bg-[#141D30] dark:hover:bg-[#1B263E] dark:border-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <span className="w-4 h-4 rounded bg-indigo-500 dark:bg-blue-600 flex items-center justify-center shrink-0">
                <Zap className="w-2.5 h-2.5 text-white" />
              </span>
              <span className="truncate max-w-[160px] sm:max-w-[220px]">{project.name}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {projectMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-72 bg-white dark:bg-[#0F1623] border border-[#D4DFED] dark:border-slate-700 rounded-md shadow-xl py-1.5 z-50">
                <div className="px-2 pb-1.5 mb-1 border-b border-[#E2E9F3] dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      setWizardOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-950 dark:border-indigo-700/60 dark:text-indigo-200 text-xs transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <div className="text-left">
                      <div className="font-semibold">New Panel Wizard...</div>
                      <div className="text-[10px] opacity-80">
                        Panel size · Auto DIN rail · Qty &amp; Auto-wire
                      </div>
                    </div>
                  </button>
                </div>

                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Panel Studio Templates
                </div>
                <button
                  type="button"
                  onClick={() => loadTemplate(PRESET_BAS_HIGHSCOPE)}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Advance BAS Panel
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    34× Meter 1P + 13× Contactor + FX5U + MOXA
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => loadTemplate(PRESET_PANEL_UTAMA)}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Simple BAS Panel
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Vertical Busbar + Meter 1P/3P + Contactor + FX5U
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => loadTemplate(PRESET_APARTMENT_1PH)}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Apartment, 1-phase
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    230V TN-C-S residential panel
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => loadTemplate(PRESET_PLC_PICK_PLACE)}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Industrial PLC Control Panel
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Mitsubishi MELSEC FX5U + 24VDC PSU + Festo/Omron
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => loadTemplate(PRESET_EMPTY_PANEL)}
                  className="w-full text-left px-3 py-2 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    New Blank Panel
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Empty 2-rail DIN enclosure
                  </div>
                </button>

                {cloudProjects.length > 0 && (
                  <>
                    <div className="my-1 border-t border-[#E2E9F3] dark:border-slate-800" />
                    <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      PostgreSQL Saved Panels
                    </div>
                    {cloudProjects.map((cp) => (
                      <button
                        key={cp.id}
                        type="button"
                        onClick={() => {
                          loadTemplate(cp);
                          if (authToken) fetchValidationRuns(authToken, cp.id);
                        }}
                        className="w-full text-left px-3 py-1.5 hover:bg-[#F0F5FC] dark:hover:bg-[#172135] text-xs text-slate-700 dark:text-slate-200 truncate"
                      >
                        {cp.name}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 dark:border-indigo-800/80 dark:text-indigo-200 text-xs font-semibold whitespace-nowrap transition-colors"
            title="Create new panel with auto placement & auto wiring"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>New Panel</span>
          </button>

          <span className="hidden md:inline-block text-[11px] text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded bg-[#EDF2FA] dark:bg-[#131B2D] border border-[#D8E2F0] dark:border-slate-800/80 whitespace-nowrap">
            {cloudSyncBanner
              ? cloudSyncBanner
              : user
              ? 'PostgreSQL ready'
              : 'Demo · local workspace'}
          </span>

          {/* Undo / Redo */}
          <div className="hidden sm:flex items-center gap-0.5 ml-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              className="p-1.5 rounded text-slate-500 hover:text-slate-800 disabled:opacity-30 hover:bg-[#E7EEF8] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800/60"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              className="p-1.5 rounded text-slate-500 hover:text-slate-800 disabled:opacity-30 hover:bg-[#E7EEF8] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800/60"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Ik & Co engineering overlay toggles */}
          <div className="hidden sm:flex items-center gap-1 ml-1">
            <button
              type="button"
              onClick={() => setShowIkOverlay((v) => !v)}
              className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-semibold border transition-colors ${
                showIkOverlay
                  ? 'bg-[#E5ECFF] border-indigo-400 text-indigo-700 dark:bg-blue-950/70 dark:border-blue-500 dark:text-blue-300'
                  : 'bg-white border-[#D4DFED] text-slate-500 hover:text-slate-800 dark:bg-[#141D30] dark:border-slate-800 dark:text-slate-400 dark:hover:text-white'
              }`}
              title="Toggle Short-Circuit Ik & Loop Impedance Zs overlay"
            >
              Iₖ
            </button>
            <button
              type="button"
              onClick={() => setShowCoOverlay((v) => !v)}
              className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-semibold border transition-colors ${
                showCoOverlay
                  ? 'bg-[#E5F6EC] border-emerald-400 text-emerald-700 dark:bg-emerald-950/70 dark:border-emerald-500 dark:text-emerald-300'
                  : 'bg-white border-[#D4DFED] text-slate-500 hover:text-slate-800 dark:bg-[#141D30] dark:border-slate-800 dark:text-slate-400 dark:hover:text-white'
              }`}
              title="Highlight Upstream/Downstream Selectivity Hierarchy"
            >
              Co
            </button>
          </div>
        </div>

        {/* Right Zone */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Total Power & Soft Pastel Utilization Readout */}
          <div className="hidden md:flex items-center gap-2.5 px-2.5 py-1 rounded-md bg-white dark:bg-[#121A2B] border border-[#D4DFED] dark:border-slate-800/80 text-xs font-mono-tabular">
            <span className="text-slate-700 dark:text-slate-300">Σ {simulation.totalLoadKw} kW</span>
            <span
              className={`px-2 py-0.5 rounded font-semibold ${
                simulation.panelUtilizationPct > 85
                  ? 'bg-[#FDECEC] text-rose-700 border border-[#F5B7B7] dark:bg-red-950/80 dark:text-red-300 dark:border-red-500/40'
                  : simulation.panelUtilizationPct > 65
                  ? 'bg-[#FEF5E2] text-amber-800 border border-[#F3D79B] dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-500/40'
                  : 'bg-[#E6F6EC] text-emerald-800 border border-[#B8E6CB] dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-500/40'
              }`}
            >
              {simulation.panelUtilizationPct}%
            </span>
          </div>

          {/* AI Panel Agent Toggle */}
          <button
            type="button"
            onClick={() => setAiAgentOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-md border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              aiAgentOpen
                ? 'bg-indigo-500 text-white border-indigo-500 dark:bg-blue-600 dark:border-blue-500'
                : 'bg-[#EEF2FF] hover:bg-[#E0E7FF] border-indigo-200 text-indigo-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/70 dark:border-blue-800 dark:text-blue-200'
            }`}
            title="AI Panel Engineering Assistant"
          >
            <Bot className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">AI Agent</span>
          </button>

          {/* Light / Dark Theme Toggle */}
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className="px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            title={theme === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
          >
            {theme === 'light' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-500" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </button>

          {/* Primary Account / Cloud Button */}
          <button
            type="button"
            onClick={() => setModalState({ open: true, mode: user ? 'cloud' : 'auth' })}
            className="px-3 py-1.5 rounded-md bg-indigo-500 hover:bg-indigo-600 dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {user ? (
              <>
                <Cloud className="w-3.5 h-3.5" />
                <span className="max-w-[110px] truncate">{user.fullName}</span>
              </>
            ) : (
              <span>Create account</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setModalState({ open: true, mode: 'share' })}
            className="hidden sm:flex px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-200 text-xs font-medium items-center gap-1.5 whitespace-nowrap"
          >
            <Share2 className="w-3.5 h-3.5 text-slate-400" />
            Share
          </button>

          <button
            type="button"
            onClick={() => setWorkspaceView('export')}
            className="px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-slate-400" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            className="p-1.5 rounded text-slate-500 hover:text-slate-800 hover:bg-[#E7EEF8] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800/70 lg:hidden"
            title="Toggle inspector"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ================= MAIN WORKSPACE ================= */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {boundaryWarning && (
          <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-md bg-rose-50 border border-rose-300 text-rose-800 dark:bg-red-950/95 dark:border-red-500/60 dark:text-red-200 text-xs font-medium shadow-lg flex items-center gap-2 max-w-[90vw]">
            <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
            <span>{boundaryWarning}</span>
            <button
              type="button"
              onClick={() => setBoundaryWarning(null)}
              className="ml-1 text-rose-500 hover:text-rose-800 dark:hover:text-white font-bold"
            >
              ×
            </button>
          </div>
        )}
        <LeftSidebar
          catalog={catalog}
          phases={project.settings.phases}
          activeTool={activeTool}
          pendingPlaceItem={pendingPlaceItem}
          libraryOpen={libraryOpen}
          onCloseLibrary={() => setLibraryOpen(false)}
          onSelectTool={(t) => setActiveTool(t)}
          onAddRail={handleAddRail}
          onAddCombBusbar={handleAddCombBusbar}
          onAddBusbar={handleAddBusbar}
          onAddDuct={handleAddDuct}
          onPickCatalogItem={(item) => {
            setPendingPlaceItem(item);
          }}
        />

        <PanelCanvas
          project={project}
          simulation={simulation}
          activeTool={activeTool}
          pendingPlaceCatalogItem={pendingPlaceItem}
          selectedComponentId={selectedComponentId}
          selectedWireId={selectedWireId}
          selectedBusbarId={selectedBusbarId}
          selectedDuctId={selectedDuctId}
          showIkOverlay={showIkOverlay}
          showCoOverlay={showCoOverlay}
          diagnosticsOpen={diagnosticsOpen}
          onToggleDiagnostics={() => setDiagnosticsOpen((v) => !v)}
          onSelectComponent={(id) => {
            setSelectedComponentId(id);
            if (id) setInspectorOpen(true);
          }}
          onSelectWire={(id) => {
            setSelectedWireId(id);
            if (id) setInspectorOpen(true);
          }}
          onSelectBusbar={(id) => {
            setSelectedBusbarId(id);
            if (id) setInspectorOpen(true);
          }}
          onSelectDuct={(id) => {
            setSelectedDuctId(id);
            if (id) setInspectorOpen(true);
          }}
          onPlaceCatalogItem={handlePlaceCatalogItem}
          onMoveComponent={handleMoveComponent}
          onMoveBusbar={handleMoveBusbar}
          onMoveDuct={handleMoveDuct}
          onToggleBreaker={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              components: prev.components.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      isOn: c.tripped ? true : !c.isOn,
                      tripped: false,
                      tripReason: undefined,
                    }
                  : c
              ),
            }));
          }}
          onTestRcd={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              components: prev.components.map((c) =>
                c.id === id
                  ? {
                      ...c,
                      isOn: false,
                      tripped: true,
                      tripReason: 'Test button (T) pressed',
                    }
                  : c
              ),
            }));
          }}
          onCreateWire={(wireData: Omit<WireConnection, 'id'>) => {
            commitProjectChange((prev) => ({
              ...prev,
              wires: [...prev.wires, { ...wireData, id: `w-${Date.now()}` }],
            }));
          }}
          onDeleteWire={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              wires: prev.wires.filter((w) => w.id !== id),
            }));
            setSelectedWireId(null);
          }}
        />

        <RightInspector
          project={project}
          selectedComponent={selectedComponent}
          selectedComponentState={
            selectedComponent ? simulation.componentStates[selectedComponent.id] || null : null
          }
          selectedWire={selectedWire}
          selectedBusbar={selectedBusbar}
          selectedDuct={selectedDuct}
          inspectorOpen={inspectorOpen}
          onCloseInspector={() => setInspectorOpen(false)}
          onDeselect={() => {
            setSelectedComponentId(null);
            setSelectedWireId(null);
            setSelectedBusbarId(null);
            setSelectedDuctId(null);
          }}
          onUpdateSettings={(patch: Partial<PanelSettings>) => {
            if (patch.panelWidthMm !== undefined || patch.panelHeightMm !== undefined) {
              const curDims = getPanelDimensionsMm(project);
              const nextWidthMm = Math.max(
                MIN_PANEL_WIDTH_MM,
                Math.min(MAX_PANEL_WIDTH_MM, Math.round(patch.panelWidthMm ?? curDims.widthMm))
              );
              const nextHeightMm = Math.max(
                MIN_PANEL_HEIGHT_MM,
                Math.min(MAX_PANEL_HEIGHT_MM, Math.round(patch.panelHeightMm ?? curDims.heightMm))
              );
              const candidate: PanelProject = {
                ...project,
                settings: {
                  ...project.settings,
                  ...patch,
                  panelWidthMm: nextWidthMm,
                  panelHeightMm: nextHeightMm,
                },
              };
              const minReq = computeMinRequiredPanelMm(project);
              if (checkPanelBoundaryOverflows(candidate).length > 0) {
                notifyBoundaryBlock(
                  `Blocked: Cannot shrink enclosure below ${minReq.widthMm}×${minReq.heightMm}mm while rails, components, ducts, or busbars occupy that area.`
                );
                return;
              }
              commitProjectChange(() => candidate);
              return;
            }
            commitProjectChange((prev) => ({
              ...prev,
              settings: { ...prev.settings, ...patch },
            }));
          }}
          onUpdateComponent={(id, patch) => {
            if (
              patch.modules !== undefined ||
              patch.positionMod !== undefined ||
              patch.railId !== undefined
            ) {
              const updated: PanelProject = {
                ...project,
                components: project.components.map((c) => (c.id === id ? { ...c, ...patch } : c)),
              };
              const resolved = resolveAllOverlaps(updated);
              if (
                resolved.components.length !== project.components.length ||
                checkPanelBoundaryOverflows(resolved).length > 0
              ) {
                const dims = getPanelDimensionsMm(project);
                notifyBoundaryBlock(
                  `Blocked: Component resize/move would overflow active panel (${dims.widthMm}×${dims.heightMm}mm).`
                );
                return;
              }
              commitProjectChange(() => resolved);
              return;
            }
            commitProjectChange((prev) => ({
              ...prev,
              components: prev.components.map((c) => (c.id === id ? { ...c, ...patch } : c)),
            }));
          }}
          onDeleteComponent={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              components: prev.components.filter((c) => c.id !== id),
              wires: prev.wires.filter((w) => w.fromId !== id && w.toId !== id),
            }));
            setSelectedComponentId(null);
          }}
          onUpdateWire={(id, patch) => {
            commitProjectChange((prev) => ({
              ...prev,
              wires: prev.wires.map((w) => (w.id === id ? { ...w, ...patch } : w)),
            }));
          }}
          onDeleteWire={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              wires: prev.wires.filter((w) => w.id !== id),
            }));
            setSelectedWireId(null);
          }}
          onDeleteBusbar={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              busbars: prev.busbars.filter((b) => b.id !== id),
              wires: prev.wires.filter((w) => w.fromId !== id && w.toId !== id),
            }));
            setSelectedBusbarId(null);
          }}
          onUpdateDuct={(id, patch) => {
            if (
              patch.orientation !== undefined ||
              patch.lengthPx !== undefined ||
              patch.x !== undefined ||
              patch.y !== undefined
            ) {
              const bounds = getActivePanelBounds(project);
              const rawTarget = (project.ducts || []).find((d) => d.id === id);
              if (!rawTarget) return;
              const updatedTarget = clampDuctToBounds({ ...rawTarget, ...patch }, bounds);
              const candidate: PanelProject = {
                ...project,
                ducts: (project.ducts || []).map((d) => (d.id === id ? updatedTarget : d)),
              };
              const resolved = resolveAllOverlaps(candidate);
              if (checkPanelBoundaryOverflows(resolved).length > 0) {
                notifyBoundaryBlock(
                  `Blocked: Duct change overflows active panel (${bounds.widthMm}×${bounds.heightMm}mm).`
                );
                return;
              }
              commitProjectChange(() => resolved);
              return;
            }
            commitProjectChange((prev) => ({
              ...prev,
              ducts: (prev.ducts || []).map((d) => (d.id === id ? { ...d, ...patch } : d)),
            }));
          }}
          onDeleteDuct={(id) => {
            commitProjectChange((prev) => ({
              ...prev,
              ducts: (prev.ducts || []).filter((d) => d.id !== id),
            }));
            setSelectedDuctId(null);
          }}
        />
      </div>

      {/* ================= BOTTOM STATUS BAR ================= */}
      <footer className="h-7 px-3 bg-[#F3F6FC] dark:bg-[#0B1120] border-t border-[#D6E0EE] dark:border-slate-800/90 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0 transition-colors">
        <div className="flex items-center gap-4 overflow-x-auto whitespace-nowrap font-mono-tabular">
          {project.rails.map((rail) => {
            const used = project.components
              .filter((c) => c.railId === rail.id)
              .reduce((acc, c) => acc + c.modules, 0);
            return (
              <span key={rail.id}>
                {rail.name}: {used}/{rail.modulesCapacity}
              </span>
            );
          })}
        </div>
        <div className="hidden lg:block text-slate-400 dark:text-slate-500 whitespace-nowrap">
          Ctrl+Z/Y — undo/redo · Del — delete · Esc — deselect · Alt+W — wiring mode · Panel Studio
        </div>
      </footer>

      {/* ================= AUTH, CLOUD & SHARE MODAL ================= */}
      <AuthAndCloudModal
        open={modalState.open}
        mode={modalState.mode}
        dbConnected={dbConnected}
        dbError={dbError}
        user={user}
        cloudProjects={cloudProjects}
        currentProject={project}
        validationRuns={validationRuns}
        onClose={() => setModalState((s) => ({ ...s, open: false }))}
        onAuthSuccess={handleAuthSuccess}
        onLogout={handleLogout}
        onSaveProjectToCloud={handleSaveProjectToCloud}
        onCreateNewCloudProject={handleCreateNewCloudProject}
        onLoadCloudProject={(proj) => {
          loadTemplate(proj);
          if (authToken) fetchValidationRuns(authToken, proj.id);
          setModalState((s) => ({ ...s, open: false }));
        }}
        onDeleteCloudProject={handleDeleteCloudProject}
        onRunServerValidation={handleRunServerValidation}
        onTogglePublicShare={handleTogglePublicShare}
      />

      {/* ================= PROJECT CREATION WIZARD MODAL ================= */}
      <ProjectWizardModal
        open={wizardOpen}
        catalog={catalog}
        onClose={() => setWizardOpen(false)}
        onCreateProject={(newProj) => {
          commitProjectChange(() => newProj);
          setSelectedComponentId(null);
          setSelectedWireId(null);
          setSelectedBusbarId(null);
          setSelectedDuctId(null);
          setPendingPlaceItem(null);
          setWizardOpen(false);
          setCloudSyncBanner(
            `Panel "${newProj.name}" created · ${newProj.components.length} components · ${newProj.wires.length} auto-wires`
          );
          setTimeout(() => setCloudSyncBanner(null), 3500);
        }}
      />

      {/* ================= AI PANEL AGENT DRAWER ================= */}
      <AiAgentDrawer
        open={aiAgentOpen}
        aiConfigured={aiConfigured}
        aiModel={aiModel}
        currentProject={project}
        canUndo={historyPast.length > 0}
        onUndo={handleUndo}
        onClose={() => setAiAgentOpen(false)}
        onApplyProject={(nextProj, summaryBanner) => {
          commitProjectChange(() => nextProj);
          setSelectedComponentId(null);
          setSelectedWireId(null);
          setSelectedBusbarId(null);
          setSelectedDuctId(null);
          setCloudSyncBanner(summaryBanner);
          setTimeout(() => setCloudSyncBanner(null), 4000);
        }}
      />
    </div>
  );
}
