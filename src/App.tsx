import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Upload,
  Zap,
} from 'lucide-react';
import { AiAgentDrawer } from './components/AiAgentDrawer.tsx';
import { AuthAndCloudModal, type AuthUser, type SimulationRunRow } from './components/AuthAndCloudModal.tsx';
import { ExportSheetView } from './components/ExportSheetView.tsx';
import { LeftSidebar } from './components/LeftSidebar.tsx';
import { PanelCanvas } from './components/PanelCanvas.tsx';
import { ProjectWizardModal } from './components/ProjectWizardModal.tsx';
import { RightInspector } from './components/RightInspector.tsx';
import { connectWireRespectingBranchLimit, getBusbarKindSpec } from './engine/smartWiring.ts';
import { COMPONENT_CATALOG } from './data/catalog.ts';
import {
  PRESET_APARTMENT_1PH,
  PRESET_BAS_HIGHSCOPE,
  PRESET_EMPTY_PANEL,
  PRESET_PANEL_UTAMA,
  PRESET_PLC_PICK_PLACE,
} from './data/presets.ts';
import {
  applySelectionGroupMove,
  checkPanelBoundaryOverflows,
  clampDoorMountedPosition,
  clampDuctToBounds,
  computeMinRequiredPanelMm,
  DOOR_PILOT_SIZE_PX,
  findFreeSlotAcrossRails,
  findNearestFreeSlotOnRail,
  findOptimalNewBusbarPlacement,
  findOptimalNewDuctPlacement,
  findOptimalNewRailPlacement,
  getActivePanelBounds,
  getCatalogItemHeightPx,
  getComponentHeightPx,
  getDoorPanelDefaultPosition,
  getPanelDimensionsMm,
  getRailHeightForComponents,
  getRailWidthLimits,
  isBusbarPositionValid,
  isDuctPositionValid,
  isPanelDoorMounted,
  isRailPositionValid,
  isRailWithinBounds,
  LAYOUT_DEVICE_HEIGHT,
  LAYOUT_DUCT_WIDTH_PX,
  LAYOUT_RAIL_LEFT_X,
  MAX_PANEL_HEIGHT_MM,
  MAX_PANEL_WIDTH_MM,
  MIN_PANEL_HEIGHT_MM,
  MIN_PANEL_WIDTH_MM,
  resolveAllOverlaps,
  resolveBusbarPosition,
  resolveDuctPosition,
  resolveDuctResize,
  resolveRailPosition,
  snapDuctToPerpendicularJunctions,
  type CanvasSelection,
  type SelectionDragSnapshot,
} from './engine/antiOverlap.ts';
import { findOptimalPanelDimensions, tryRelayoutToTargetSize } from './engine/autoRelayout.ts';
import { solvePanelSimulation } from './engine/electricalSolver.ts';
import {
  autoWireCableToPanel,
  buildDefaultCable,
  clampCablePosition,
} from './engine/cables.ts';
import { autoFixPanel, autoRoutePanel } from './engine/panelAutoFix.ts';
import type {
  BusbarBlock,
  CableDuct,
  CatalogItem,
  DinRail,
  FieldCableDirection,
  PanelCable,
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
  cloned.combBusbars = [];
  cloned.settings = {
    ...PRESET_EMPTY_PANEL.settings,
    ...cloned.settings,
    panelWidthMm: dims.widthMm,
    panelHeightMm: dims.heightMm,
    routeToNearestDucting: cloned.settings?.routeToNearestDucting ?? true,
  };
  return cloned;
}

function parseImportedPanelJson(rawText: string): PanelProject {
  const parsed: unknown = JSON.parse(rawText);
  const candidate =
    parsed &&
    typeof parsed === 'object' &&
    'project' in parsed &&
    (parsed as { project?: unknown }).project &&
    typeof (parsed as { project?: unknown }).project === 'object'
      ? (parsed as { project: Record<string, unknown> }).project
      : (parsed as Record<string, unknown>);

  if (
    !candidate ||
    typeof candidate !== 'object' ||
    typeof candidate.name !== 'string' ||
    !candidate.settings ||
    typeof candidate.settings !== 'object' ||
    !Array.isArray(candidate.rails) ||
    !Array.isArray(candidate.components) ||
    !Array.isArray(candidate.wires)
  ) {
    throw new Error('File JSON bukan format .panel.json yang valid.');
  }

  const normalizedInput: PanelProject = {
    id: typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id : `imp-${Date.now()}`,
    name: candidate.name.trim() || 'Imported Panel',
    description: typeof candidate.description === 'string' ? candidate.description : '',
    settings: {
      ...PRESET_EMPTY_PANEL.settings,
      ...(candidate.settings as Partial<PanelSettings>),
    },
    rails: candidate.rails as PanelProject['rails'],
    ducts: Array.isArray(candidate.ducts) ? (candidate.ducts as PanelProject['ducts']) : [],
    components: candidate.components as PanelProject['components'],
    busbars: Array.isArray(candidate.busbars) ? (candidate.busbars as PanelProject['busbars']) : [],
    combBusbars: [],
    wires: candidate.wires as PanelProject['wires'],
    cables: Array.isArray(candidate.cables) ? (candidate.cables as PanelProject['cables']) : [],
    plcProgram: Array.isArray(candidate.plcProgram)
      ? (candidate.plcProgram as PanelProject['plcProgram'])
      : [],
  };

  return normalizeProjectBounds(normalizedInput);
}

const EMPTY_CANVAS_SELECTION: CanvasSelection = {
  components: [],
  rails: [],
  ducts: [],
  busbars: [],
};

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
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Views & Modes
  const [workspaceView, setWorkspaceView] = useState<'panel' | 'export'>('panel');
  const [activeTool, setActiveTool] = useState<'select' | 'pan' | 'wire'>('select');
  const [pendingPlaceItem, setPendingPlaceItem] = useState<CatalogItem | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [selectedBusbarId, setSelectedBusbarId] = useState<string | null>(null);
  const [selectedDuctId, setSelectedDuctId] = useState<string | null>(null);
  const [selectedRailId, setSelectedRailId] = useState<string | null>(null);
  const [selectedCableId, setSelectedCableId] = useState<string | null>(null);
  const [multiSelection, setMultiSelection] = useState<CanvasSelection>(EMPTY_CANVAS_SELECTION);
  const [showIkOverlay, setShowIkOverlay] = useState(false);
  const [showCoOverlay, setShowCoOverlay] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [aiAgentOpen, setAiAgentOpen] = useState(false);
  const [chatWorkspaceNonce, setChatWorkspaceNonce] = useState(0);

  // Responsive Sidebars
  const [libraryOpen, setLibraryOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true
  );
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true
  );

  // Backend, Auth (Bearer token held strictly in memory) & Cloud State
  const [dbConnected, setDbConnected] = useState(false);
  const [dbDialect, setDbDialect] = useState<'postgresql' | 'sqlite' | undefined>(undefined);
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
  const [autoActionNotice, setAutoActionNotice] = useState<string | null>(null);

  const notifyBoundaryBlock = useCallback((msg: string) => {
    setBoundaryWarning(msg);
    setTimeout(() => {
      setBoundaryWarning((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const notifyAutoAction = useCallback((msg: string) => {
    setAutoActionNotice(msg);
    setCloudSyncBanner(msg);
    setTimeout(() => {
      setAutoActionNotice((cur) => (cur === msg ? null : cur));
    }, 5000);
  }, []);

  // Real-time Electrical & Signal Solver
  const simulation = useMemo(() => solvePanelSimulation(project), [project]);

  // Fetch health, catalog, and optional shared project on mount
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        setDbConnected(Boolean(d.dbConnected));
        setDbDialect(d.dbDialect === 'sqlite' || d.dbDialect === 'postgresql' ? d.dbDialect : undefined);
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
            setChatWorkspaceNonce((n) => n + 1);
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

  const handleUndoSteps = useCallback(
    (steps = 1): boolean => {
      if (historyPast.length === 0 || steps <= 0) return false;
      const count = Math.min(steps, historyPast.length);
      const targetProject = historyPast[historyPast.length - count];
      const undoneSlices = historyPast
        .slice(historyPast.length - count + 1)
        .map((p) => cloneProject(p))
        .reverse();
      setHistoryPast((past) => past.slice(0, Math.max(0, past.length - count)));
      setHistoryFuture((future) => [cloneProject(project), ...undoneSlices, ...future].slice(0, 30));
      setProject(cloneProject(targetProject));
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedBusbarId(null);
      setSelectedDuctId(null);
      setSelectedRailId(null);
      setSelectedCableId(null);
      setMultiSelection(EMPTY_CANVAS_SELECTION);
      setCloudSyncBanner(`Reverted ${count} change${count > 1 ? 's' : ''}`);
      setTimeout(() => setCloudSyncBanner(null), 3500);
      return true;
    },
    [historyPast, project]
  );

  const handleUndo = useCallback(() => {
    handleUndoSteps(1);
  }, [handleUndoSteps]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryFuture((future) => future.slice(1));
    setHistoryPast((past) => [...past.slice(-29), cloneProject(project)]);
    setProject(cloneProject(next));
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setSelectedDuctId(null);
    setSelectedRailId(null);
    setSelectedCableId(null);
    setMultiSelection(EMPTY_CANVAS_SELECTION);
  }, [historyFuture, project]);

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

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (wizardOpen || modalState.open) return;
        e.preventDefault();
        setSelectedComponentId(null);
        setSelectedWireId(null);
        setSelectedBusbarId(null);
        setSelectedDuctId(null);
        setSelectedRailId(null);
        setSelectedCableId(null);
        setPendingPlaceItem(null);
        setActiveTool('select');
        setMultiSelection({
          components: project.components.map((c) => c.id),
          rails: project.rails.map((r) => r.id),
          ducts: (project.ducts || []).map((d) => d.id),
          busbars: project.busbars.map((b) => b.id),
        });
        setInspectorOpen(true);
        return;
      }

      if (e.key === 'Escape') {
        setSelectedComponentId(null);
        setSelectedWireId(null);
        setSelectedBusbarId(null);
        setSelectedDuctId(null);
        setSelectedRailId(null);
        setSelectedCableId(null);
        setMultiSelection(EMPTY_CANVAS_SELECTION);
        setPendingPlaceItem(null);
        setActiveTool('select');
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const multiCount =
          multiSelection.components.length +
          multiSelection.rails.length +
          multiSelection.ducts.length +
          multiSelection.busbars.length;
        if (multiCount > 1) {
          const delCompSet = new Set(multiSelection.components);
          const delDuctSet = new Set(multiSelection.ducts);
          const delBusSet = new Set(multiSelection.busbars);
          const delRailSet = new Set(multiSelection.rails);
          commitProjectChange((prev) => {
            const remainingComps = prev.components.filter((c) => !delCompSet.has(c.id));
            const remainingRails = prev.rails.filter(
              (r, idx) =>
                !delRailSet.has(r.id) ||
                remainingComps.some((c) => c.railId === r.id) ||
                (idx === 0 && prev.rails.every((allR) => delRailSet.has(allR.id)))
            );
            const removedIds = new Set([...delCompSet, ...delBusSet]);
            return {
              ...prev,
              rails: remainingRails,
              components: remainingComps,
              ducts: (prev.ducts || []).filter((d) => !delDuctSet.has(d.id)),
              busbars: prev.busbars.filter((b) => !delBusSet.has(b.id)),
              combBusbars: [],
              wires: prev.wires.filter(
                (w) => !removedIds.has(w.fromId) && !removedIds.has(w.toId)
              ),
            };
          });
          setMultiSelection(EMPTY_CANVAS_SELECTION);
          return;
        }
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
        } else if (selectedRailId) {
          if (project.rails.length <= 1) {
            notifyBoundaryBlock('Blocked: Panel must keep at least one DIN rail.');
          } else if (project.components.some((c) => c.railId === selectedRailId)) {
            notifyBoundaryBlock('Blocked: Move or delete mounted components before deleting this DIN rail.');
          } else {
            commitProjectChange((prev) => ({
              ...prev,
              rails: prev.rails.filter((r) => r.id !== selectedRailId),
              combBusbars: [],
            }));
            setSelectedRailId(null);
          }
        } else if (selectedCableId) {
          commitProjectChange((prev) => ({
            ...prev,
            cables: (prev.cables || []).filter((c) => c.id !== selectedCableId),
            wires: prev.wires.filter(
              (w) => w.fromId !== selectedCableId && w.toId !== selectedCableId
            ),
          }));
          setSelectedCableId(null);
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
    selectedRailId,
    selectedCableId,
    multiSelection,
    wizardOpen,
    modalState.open,
    project.rails,
    project.components,
    project.ducts,
    project.busbars,
    commitProjectChange,
    notifyBoundaryBlock,
  ]);

  // Cloud / Database helpers (PostgreSQL or local SQLite)
  const dbEngineLabel = dbDialect === 'sqlite' ? 'SQLite' : 'PostgreSQL';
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
    setCloudSyncBanner(`Connected to ${dbEngineLabel}`);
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
      setCloudSyncBanner(`Saved to ${dbEngineLabel}`);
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
      setChatWorkspaceNonce((n) => n + 1);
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
      const placement = findOptimalNewDuctPlacement(project, {
        preferredOrientation: isVertical ? 'vertical' : 'horizontal',
        preferredPt: pt,
        allowOrientationFallback: false,
      });
      if (!placement) {
        notifyBoundaryBlock(
          `Blocked: No free non-overlapping room (≥ 42mm) for a ${isVertical ? 'vertical' : 'horizontal'} 3.5cm duct inside ${bounds.widthMm}×${bounds.heightMm}mm panel.`
        );
        setPendingPlaceItem(null);
        return;
      }
      const finalDuct: CableDuct = {
        id: `duct-${Date.now()}`,
        label: placement.orientation === 'vertical' ? 'Vertical Riser' : 'Horizontal Trunking',
        orientation: placement.orientation,
        x: placement.x,
        y: placement.y,
        lengthPx: placement.lengthPx,
        widthMm: 35,
      };
      commitProjectChange((prev) => ({
        ...prev,
        ducts: [...(prev.ducts || []), finalDuct],
      }));
      setPendingPlaceItem(null);
      setSelectedDuctId(finalDuct.id);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedBusbarId(null);
      setSelectedRailId(null);
      setSelectedCableId(null);
      setInspectorOpen(true);
      return;
    }

    if (item.type === 'CABLE_IN' || item.type === 'CABLE_OUT') {
      const direction: FieldCableDirection = item.type === 'CABLE_IN' ? 'in' : 'out';
      const bounds = getActivePanelBounds(project);
      const entrySide =
        pt && pt.y > bounds.y + bounds.h / 2
          ? 'bottom'
          : pt && pt.y <= bounds.y + bounds.h / 2
          ? 'top'
          : undefined;
      const hasThreePhasePanel =
        project.settings.phases === 3 ||
        project.components.some((c) => c.poles === '3P' || c.poles === '4P');
      const cableType = item.id.includes('nyfgby')
        ? 'NYFGBY'
        : direction === 'in' && hasThreePhasePanel
        ? 'NYFGBY'
        : undefined;
      const newCable = buildDefaultCable(project, {
        direction,
        cableType,
        entrySide,
        desiredX: pt?.x,
      });
      commitProjectChange((prev) => {
        const placedCable: PanelCable = { ...newCable };
        const draft: PanelProject = {
          ...prev,
          components: prev.components.map((c) => ({ ...c })),
          busbars: prev.busbars.map((b) => ({ ...b })),
          wires: prev.wires.map((w) => ({ ...w })),
          cables: [...(prev.cables || []), placedCable],
        };
        if (draft.components.length > 0) {
          autoWireCableToPanel(draft, placedCable);
        }
        return draft;
      });
      setPendingPlaceItem(null);
      setSelectedCableId(newCable.id);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedBusbarId(null);
      setSelectedDuctId(null);
      setSelectedRailId(null);
      setMultiSelection(EMPTY_CANVAS_SELECTION);
      setInspectorOpen(true);
      return;
    }

    if (item.type === 'BUSBAR') {
      const bounds = getActivePanelBounds(project);
      const spec = getBusbarKindSpec('N');
      const defaultTerminals = 6;
      let chosen: {
        orientation: 'vertical' | 'horizontal';
        x: number;
        y: number;
        terminalsCount: number;
      } | null = null;

      if (pt) {
        for (const tryOri of ['vertical', 'horizontal'] as const) {
          const probe: Pick<BusbarBlock, 'kind' | 'orientation' | 'x' | 'y' | 'terminalsCount'> = {
            kind: spec.kind,
            orientation: tryOri,
            x: Math.round(pt.x),
            y: Math.round(pt.y),
            terminalsCount: defaultTerminals,
          };
          if (isBusbarPositionValid(project, probe)) {
            chosen = {
              orientation: tryOri,
              x: probe.x,
              y: probe.y,
              terminalsCount: defaultTerminals,
            };
            break;
          }
          const nudged = resolveBusbarPosition(project, probe);
          if (
            Math.hypot(nudged.x - pt.x, nudged.y - pt.y) <= 84 &&
            isBusbarPositionValid(project, { ...probe, x: nudged.x, y: nudged.y })
          ) {
            chosen = {
              orientation: tryOri,
              x: nudged.x,
              y: nudged.y,
              terminalsCount: defaultTerminals,
            };
            break;
          }
        }
      }

      if (!chosen) {
        chosen = findOptimalNewBusbarPlacement(project, spec.kind, defaultTerminals);
      }

      if (!chosen) {
        notifyBoundaryBlock(
          `Blocked: Distribution busbar cannot fit inside ${bounds.widthMm}×${bounds.heightMm}mm enclosure without overlapping or overflowing.`
        );
        setPendingPlaceItem(null);
        return;
      }

      const finalBus: BusbarBlock = {
        id: `bus-${Date.now()}`,
        kind: spec.kind,
        label: spec.label,
        x: chosen.x,
        y: chosen.y,
        terminalsCount: chosen.terminalsCount,
        color: spec.color,
        orientation: chosen.orientation,
      };
      commitProjectChange((prev) => ({
        ...prev,
        busbars: [...prev.busbars, finalBus],
      }));
      setPendingPlaceItem(null);
      setSelectedBusbarId(finalBus.id);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedDuctId(null);
      setSelectedRailId(null);
      setSelectedCableId(null);
      setMultiSelection(EMPTY_CANVAS_SELECTION);
      setInspectorOpen(true);
      return;
    }

    const upgradeToThreePhase =
      (item.defaultPoles === '3P' || item.defaultPoles === '4P') && project.settings.phases !== 3;
    const effectiveSettings = upgradeToThreePhase
      ? {
          ...project.settings,
          phases: 3 as const,
          voltageV: 400 as const,
          preset: `3ph 400V · ${project.settings.grounding}`,
        }
      : project.settings;

    const bounds = getActivePanelBounds(project);
    const compId = `cmp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    if (item.defaultMountType === 'panel_door') {
      const existingDoors = project.components.filter((c) => isPanelDoorMounted(c));
      const doorPos = pt
        ? clampDoorMountedPosition(
            pt.x - DOOR_PILOT_SIZE_PX / 2,
            pt.y - DOOR_PILOT_SIZE_PX / 2,
            bounds
          )
        : getDoorPanelDefaultPosition(bounds, existingDoors.length);
      const mountX = doorPos.x;
      const mountY = doorPos.y;
      const doorComp: PanelComponent = {
        id: compId,
        catalogId: item.id,
        type: item.type,
        brand: item.brand,
        series: item.series,
        sku: item.sku,
        railId: project.rails[0]?.id || 'rail-1',
        positionMod: 0,
        mountType: 'panel_door',
        mountX,
        mountY,
        modules: item.defaultModules,
        heightPx: item.defaultHeightPx ?? DOOR_PILOT_SIZE_PX,
        poles: item.defaultPoles,
        name: item.name,
        ratingA: item.defaultRatingA,
        curve: item.defaultCurve,
        breakingCapacityKa: item.defaultBreakingKa,
        zone: 'Panel Door',
        supplyDirection: 'top',
        sourceId: project.components[0]?.id ?? null,
        sourceRole: 'Grid',
        loadKw: item.defaultLoadKw,
        cableCrossSectionMm2: item.defaultCableMm2,
        cableConductors: item.defaultCableConductors,
        cableLengthM: 1.2,
        cableInstallMethod: 'free_air',
        criticalCircuit: false,
        isOn: true,
        tripped: false,
        indicatorColor: 'green',
      };
      commitProjectChange((prev) => ({
        ...prev,
        settings: effectiveSettings,
        components: [...prev.components, doorComp],
      }));
      setPendingPlaceItem(null);
      setSelectedComponentId(compId);
      setSelectedDuctId(null);
      setSelectedRailId(null);
      setSelectedCableId(null);
      setInspectorOpen(true);
      return;
    }

    const newCompBase: PanelComponent = {
      id: compId,
      catalogId: item.id,
      type: item.type,
      brand: item.brand,
      series: item.series,
      sku: item.sku,
      railId,
      positionMod: posMod,
      mountType: item.defaultMountType || 'din_rail',
      modules: item.defaultModules,
      heightPx: item.defaultHeightPx,
      poles: item.defaultPoles,
      name: item.name,
      ratingA: item.defaultRatingA,
      curve: item.defaultCurve,
      breakingCapacityKa: item.defaultBreakingKa,
      rcdSensitivityMa: item.defaultRcdMa,
      rcdType: item.defaultRcdMa ? 'A' : undefined,
      zone:
        item.type === 'TERMINAL_BLOCK'
          ? 'Field Terminations'
          : item.category === 'AUTOMATION'
          ? 'PLC Control'
          : 'Living Room',
      supplyDirection:
        item.type === 'DC_PSU' ||
        ((item.defaultPoles === '3P' || item.defaultPoles === '4P') &&
          (item.defaultRatingA >= 100 ||
            item.id === 'cat-mcb-schneider-nsx250n' ||
            item.series?.includes('NSX')))
          ? 'bottom'
          : 'top',
      sourceId: project.components[0]?.id ?? null,
      sourceRole: item.category === 'AUTOMATION' ? '24V_PSU' : 'Grid',
      loadKw: item.defaultLoadKw,
      cableCrossSectionMm2: item.defaultCableMm2,
      cableConductors: item.defaultCableConductors,
      cableLengthM: 10,
      cableInstallMethod: item.defaultCableMm2 >= 35 ? 'tray' : 'in_wall',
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
          : item.type === 'TERMINAL_BLOCK'
          ? 'X1'
          : undefined,
    };

    const itemHeight = getCatalogItemHeightPx(item);
    const slot = findFreeSlotAcrossRails(
      project,
      railId,
      item.defaultModules,
      posMod,
      undefined,
      itemHeight
    );
    if (!slot) {
      // If a tall device (e.g. NSX250N MCCB) has horizontal room on a rail but needs vertical clearance,
      // automatically shift rails and ducts within the current enclosure bounds to make it fit cleanly.
      let autoFitted: PanelProject | null = null;
      if (itemHeight > LAYOUT_DEVICE_HEIGHT) {
        const horzSlot = findFreeSlotAcrossRails(
          { ...project, ducts: [] },
          railId,
          item.defaultModules,
          posMod,
          undefined,
          LAYOUT_DEVICE_HEIGHT
        );
        if (horzSlot) {
          const preRelayout: PanelProject = {
            ...project,
            components: [
              ...project.components,
              { ...newCompBase, railId: horzSlot.railId, positionMod: horzSlot.posMod },
            ],
          };
          const relaid = tryRelayoutToTargetSize(
            preRelayout,
            bounds.widthMm,
            bounds.heightMm,
            {
              groupSimilar: false,
              adaptiveBusbarSize: false,
              requestedRailCount: project.rails.length,
            }
          );
          if (relaid.fits) {
            autoFitted = relaid.project;
          }
        }
      }

      if (autoFitted) {
        commitProjectChange(() => ({ ...autoFitted!, settings: effectiveSettings }));
      } else {
        // Check if an expansion DIN rail fits strictly inside active enclosure bounds
        const lastRail = project.rails[project.rails.length - 1];
        const lastRailH = lastRail
          ? getRailHeightForComponents(lastRail.id, project.components)
          : LAYOUT_DEVICE_HEIGHT;
        const newRailY = (lastRail?.y ?? 186) + lastRailH / 2 + itemHeight / 2 + 54;
        const newRail = {
          id: `rail-${Date.now()}`,
          name: `Rail ${project.rails.length + 1} — Expansion`,
          modulesCapacity: lastRail?.modulesCapacity ?? 16,
          y: newRailY,
          x: lastRail?.x,
        };
        const candidate: PanelProject = {
          ...project,
          settings: effectiveSettings,
          rails: [...project.rails, newRail],
          busbars: project.busbars.map((b) =>
            b.y >= newRailY - 120 ? { ...b, y: b.y + Math.round(lastRailH / 2 + itemHeight / 2 + 54) } : b
          ),
          components: [...project.components, { ...newCompBase, railId: newRail.id, positionMod: 0 }],
        };
        if (
          !isRailWithinBounds(newRail, bounds, candidate.components) ||
          checkPanelBoundaryOverflows(candidate).length > 0
        ) {
          notifyBoundaryBlock(
            `Blocked: "${item.name}" (${item.defaultModules}m) would overflow active panel area (${bounds.widthMm}×${bounds.heightMm}mm). Enlarge panel width/height in Panel settings.`
          );
          setPendingPlaceItem(null);
          return;
        }
        commitProjectChange(() => candidate);
      }
    } else {
      const candidate: PanelProject = {
        ...project,
        settings: effectiveSettings,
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
    setSelectedRailId(null);
    setSelectedCableId(null);
    setInspectorOpen(true);
  };

  const handleMoveComponent = (
    id: string,
    railId: string,
    posMod: number,
    doorPos?: { mountX: number; mountY: number }
  ) => {
    setProject((prev) => {
      const target = prev.components.find((c) => c.id === id);
      if (!target) return prev;
      if (doorPos || isPanelDoorMounted(target)) {
        if (!doorPos) return prev;
        const bounds = getActivePanelBounds(prev);
        const clamped = clampDoorMountedPosition(doorPos.mountX, doorPos.mountY, bounds);
        if (clamped.x === target.mountX && clamped.y === target.mountY) return prev;
        return {
          ...prev,
          components: prev.components.map((c) =>
            c.id === id
              ? { ...c, mountType: 'panel_door' as const, mountX: clamped.x, mountY: clamped.y }
              : c
          ),
        };
      }
      const freeSlot = findNearestFreeSlotOnRail(
        prev,
        railId,
        target.modules,
        posMod,
        id,
        getComponentHeightPx(target)
      );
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
      const snapped = snapDuctToPerpendicularJunctions(
        prev,
        { ...target, x, y },
        'move',
        id
      );
      const resolved = resolveDuctPosition(
        prev,
        { ...target, x: snapped.x, y: snapped.y },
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

  const handleResizeDuct = (
    id: string,
    x: number,
    y: number,
    lengthPx: number,
    edge: 'start' | 'end'
  ) => {
    setProject((prev) => {
      const target = (prev.ducts || []).find((d) => d.id === id);
      if (!target) return prev;
      const resolved = resolveDuctResize(
        prev,
        target,
        { ...target, x, y, lengthPx },
        edge,
        id
      );
      if (
        resolved.x === target.x &&
        resolved.y === target.y &&
        resolved.lengthPx === target.lengthPx
      ) {
        return prev;
      }
      if (
        !isDuctPositionValid(
          prev,
          { ...target, x: resolved.x, y: resolved.y, lengthPx: resolved.lengthPx },
          id
        )
      ) {
        return prev;
      }
      return {
        ...prev,
        ducts: (prev.ducts || []).map((d) =>
          d.id === id
            ? { ...d, x: resolved.x, y: resolved.y, lengthPx: resolved.lengthPx }
            : d
        ),
      };
    });
  };

  const handleMoveRail = (id: string, x: number, y: number) => {
    setProject((prev) => {
      const target = prev.rails.find((r) => r.id === id);
      if (!target) return prev;
      const curX = target.x ?? LAYOUT_RAIL_LEFT_X;
      const resolved = resolveRailPosition(
        prev,
        { ...target, x, y },
        id,
        { x: curX, y: target.y }
      );
      if (resolved.x === curX && resolved.y === target.y) return prev;
      if (!isRailPositionValid(prev, { ...target, x: resolved.x, y: resolved.y }, id)) {
        return prev;
      }
      return {
        ...prev,
        rails: prev.rails.map((r) =>
          r.id === id ? { ...r, x: resolved.x, y: resolved.y } : r
        ),
      };
    });
  };

  const handleResizeRail = (id: string, modulesCapacity: number) => {
    setProject((prev) => {
      const target = prev.rails.find((r) => r.id === id);
      if (!target) return prev;
      const limits = getRailWidthLimits(prev, target);
      const clamped = Math.max(
        limits.minModules,
        Math.min(limits.maxModules, Math.round(modulesCapacity))
      );
      if (clamped === target.modulesCapacity) return prev;
      if (!isRailPositionValid(prev, { ...target, modulesCapacity: clamped }, id)) {
        return prev;
      }
      return {
        ...prev,
        rails: prev.rails.map((r) =>
          r.id === id ? { ...r, modulesCapacity: clamped } : r
        ),
        combBusbars: [],
      };
    });
  };

  const handleUpdateRail = (id: string, patch: Partial<DinRail>) => {
    const target = project.rails.find((r) => r.id === id);
    if (!target) return;

    if (
      patch.x === undefined &&
      patch.y === undefined &&
      patch.modulesCapacity === undefined
    ) {
      commitProjectChange((prev) => ({
        ...prev,
        rails: prev.rails.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      }));
      return;
    }

    const bounds = getActivePanelBounds(project);
    let nextModules = target.modulesCapacity;
    if (patch.modulesCapacity !== undefined) {
      const limits = getRailWidthLimits(project, target);
      const requested = Math.round(patch.modulesCapacity);
      nextModules = Math.max(limits.minModules, Math.min(limits.maxModules, requested));
      if (requested < limits.minModules) {
        notifyBoundaryBlock(
          `Blocked: DIN rail must stay at least ${limits.minModules} modules wide to fit mounted components.`
        );
      } else if (requested > limits.maxModules) {
        notifyBoundaryBlock(
          `Blocked: DIN rail width cannot exceed ${limits.maxModules} modules inside ${bounds.widthMm}×${bounds.heightMm}mm or without overlapping ducts/busbars.`
        );
      }
    }

    const curX = target.x ?? LAYOUT_RAIL_LEFT_X;
    const nextCandidate: DinRail = {
      ...target,
      ...patch,
      modulesCapacity: nextModules,
      x: patch.x ?? curX,
      y: patch.y ?? target.y,
    };

    let finalX = nextCandidate.x ?? curX;
    let finalY = nextCandidate.y;

    if (patch.x !== undefined || patch.y !== undefined) {
      const resolved = resolveRailPosition(project, nextCandidate, id, {
        x: curX,
        y: target.y,
      });
      finalX = resolved.x;
      finalY = resolved.y;
    }

    const finalRail: DinRail = {
      ...nextCandidate,
      x: finalX,
      y: finalY,
    };

    if (!isRailPositionValid(project, finalRail, id)) {
      notifyBoundaryBlock(
        `Blocked: DIN rail position/width conflicts with other rails, ducts, busbars, or active panel bounds (${bounds.widthMm}×${bounds.heightMm}mm).`
      );
      return;
    }

    commitProjectChange((prev) => ({
      ...prev,
      rails: prev.rails.map((r) => (r.id === id ? finalRail : r)),
      combBusbars: [],
    }));
  };

  const handleDeleteRail = (id: string) => {
    if (project.rails.length <= 1) {
      notifyBoundaryBlock('Blocked: Panel must keep at least one DIN rail.');
      return;
    }
    const mounted = project.components.filter((c) => c.railId === id);
    if (mounted.length > 0) {
      notifyBoundaryBlock(
        `Blocked: Move or delete the ${mounted.length} mounted component(s) before deleting this DIN rail.`
      );
      return;
    }
    commitProjectChange((prev) => ({
      ...prev,
      rails: prev.rails.filter((r) => r.id !== id),
      combBusbars: [],
    }));
    setSelectedRailId(null);
  };

  const handleAddRail = () => {
    const bounds = getActivePanelBounds(project);
    const placement = findOptimalNewRailPlacement(project);
    const idx = project.rails.length + 1;

    if (!placement) {
      notifyBoundaryBlock(
        `Blocked: No free non-overlapping space (≥ 2 modules) left for Rail ${idx} inside ${bounds.widthMm}×${bounds.heightMm}mm. Rearrange/shorten existing rails or increase panel dimensions.`
      );
      return;
    }

    const newRail: DinRail = {
      id: `rail-${Date.now()}`,
      name: `Rail ${idx} — Expansion circuits`,
      modulesCapacity: placement.modulesCapacity,
      x: placement.x,
      y: placement.y,
    };

    const candidate: PanelProject = {
      ...project,
      rails: [...project.rails, newRail],
    };

    if (checkPanelBoundaryOverflows(candidate).length > 0) {
      notifyBoundaryBlock(
        `Blocked: Adding Rail ${idx} overflows active panel (${bounds.widthMm}×${bounds.heightMm}mm).`
      );
      return;
    }

    commitProjectChange(() => candidate);
    setSelectedRailId(newRail.id);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setSelectedDuctId(null);
    setInspectorOpen(true);
  };

  const handleUpdateBusbar = (id: string, patch: Partial<BusbarBlock>) => {
    const bounds = getActivePanelBounds(project);
    const target = project.busbars.find((b) => b.id === id);
    if (!target) return;

    const nextCandidate: BusbarBlock = { ...target, ...patch };
    if (isBusbarPositionValid(project, nextCandidate, id)) {
      commitProjectChange((prev) => ({
        ...prev,
        busbars: prev.busbars.map((b) => (b.id === id ? nextCandidate : b)),
      }));
      return;
    }

    if (patch.orientation === 'vertical') {
      const optimal = findOptimalNewBusbarPlacement(
        project,
        nextCandidate.kind,
        nextCandidate.terminalsCount,
        id
      );
      if (optimal && optimal.orientation === 'vertical') {
        commitProjectChange((prev) => ({
          ...prev,
          busbars: prev.busbars.map((b) =>
            b.id === id
              ? {
                  ...nextCandidate,
                  orientation: 'vertical',
                  x: optimal.x,
                  y: optimal.y,
                  terminalsCount: optimal.terminalsCount,
                }
              : b
          ),
        }));
        return;
      }
    }

    const resolved = resolveBusbarPosition(project, nextCandidate, id);
    const resolvedBus = { ...nextCandidate, x: resolved.x, y: resolved.y };
    if (!isBusbarPositionValid(project, resolvedBus, id)) {
      notifyBoundaryBlock(
        `Blocked: "${target.label}" busbar update cannot fit without overlapping or overflowing ${bounds.widthMm}×${bounds.heightMm}mm.`
      );
      return;
    }
    commitProjectChange((prev) => ({
      ...prev,
      busbars: prev.busbars.map((b) => (b.id === id ? resolvedBus : b)),
    }));
  };

  const handleMoveSelectionGroup = (
    selection: CanvasSelection,
    snapshot: SelectionDragSnapshot,
    dxPx: number,
    dyPx: number
  ) => {
    setProject((prev) => applySelectionGroupMove(prev, selection, snapshot, dxPx, dyPx));
  };

  const handleAddCable = (direction: FieldCableDirection) => {
    const newCable = buildDefaultCable(project, { direction });
    commitProjectChange((prev) => {
      const placedCable: PanelCable = { ...newCable };
      const draft: PanelProject = {
        ...prev,
        components: prev.components.map((c) => ({ ...c })),
        busbars: prev.busbars.map((b) => ({ ...b })),
        wires: prev.wires.map((w) => ({ ...w })),
        cables: [...(prev.cables || []), placedCable],
      };
      if (draft.components.length > 0) {
        autoWireCableToPanel(draft, placedCable);
      }
      return draft;
    });
    setSelectedCableId(newCable.id);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setSelectedDuctId(null);
    setSelectedRailId(null);
    setMultiSelection(EMPTY_CANVAS_SELECTION);
    setInspectorOpen(true);
  };

  const handleMoveCable = (id: string, x: number, entrySide?: 'top' | 'bottom') => {
    setProject((prev) => {
      const target = (prev.cables || []).find((c) => c.id === id);
      if (!target) return prev;
      const clampedX = clampCablePosition(prev, x);
      const nextSide = entrySide ?? target.entrySide;
      if (clampedX === target.x && nextSide === target.entrySide) return prev;
      return {
        ...prev,
        cables: (prev.cables || []).map((c) =>
          c.id === id ? { ...c, x: clampedX, entrySide: nextSide } : c
        ),
      };
    });
  };

  const handleUpdateCable = (id: string, patch: Partial<PanelCable>) => {
    commitProjectChange((prev) => ({
      ...prev,
      cables: (prev.cables || []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const handleDeleteCable = (id: string) => {
    commitProjectChange((prev) => ({
      ...prev,
      cables: (prev.cables || []).filter((c) => c.id !== id),
      wires: prev.wires.filter((w) => w.fromId !== id && w.toId !== id),
    }));
    setSelectedCableId((cur) => (cur === id ? null : cur));
  };

  const handleAutoWireCable = (id: string) => {
    commitProjectChange((prev) => {
      const cable = (prev.cables || []).find((c) => c.id === id);
      if (!cable) return prev;
      const draft: PanelProject = {
        ...prev,
        busbars: prev.busbars.map((b) => ({ ...b })),
        wires: prev.wires.filter((w) => w.fromId !== id && w.toId !== id),
        cables: (prev.cables || []).map((c) => ({ ...c })),
      };
      const clonedCable = draft.cables!.find((c) => c.id === id)!;
      autoWireCableToPanel(draft, clonedCable);
      return draft;
    });
  };

  const handleAutoRoute = () => {
    let summaryMsg = '';
    commitProjectChange((prev) => {
      const outcome = autoRoutePanel(prev);
      summaryMsg = outcome.summary;
      return outcome.project;
    });
    if (summaryMsg) notifyAutoAction(summaryMsg);
  };

  const handleAutoFix = (issueId?: string) => {
    let summaryMsg = '';
    commitProjectChange((prev) => {
      const outcome = autoFixPanel(prev, undefined, issueId ? { issueId } : undefined);
      summaryMsg = outcome.summary;
      return outcome.project;
    });
    if (summaryMsg) notifyAutoAction(summaryMsg);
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

  const selectedRail = useMemo(
    () => project.rails.find((r) => r.id === selectedRailId) || null,
    [project.rails, selectedRailId]
  );

  const selectedCable = useMemo(
    () => (project.cables || []).find((c) => c.id === selectedCableId) || null,
    [project.cables, selectedCableId]
  );

  const loadTemplate = (tpl: PanelProject) => {
    setProject(normalizeProjectBounds(tpl));
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedComponentId(null);
    setSelectedWireId(null);
    setSelectedBusbarId(null);
    setSelectedDuctId(null);
    setSelectedRailId(null);
    setSelectedCableId(null);
    setMultiSelection(EMPTY_CANVAS_SELECTION);
    setProjectMenuOpen(false);
    setChatWorkspaceNonce((n) => n + 1);
  };

  const triggerImportJsonPicker = useCallback(() => {
    setProjectMenuOpen(false);
    importInputRef.current?.click();
  }, []);

  const handleImportJsonFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedPanelJson(text);
      commitProjectChange(() => imported);
      setSelectedComponentId(null);
      setSelectedWireId(null);
      setSelectedBusbarId(null);
      setSelectedDuctId(null);
      setSelectedRailId(null);
      setSelectedCableId(null);
      setMultiSelection(EMPTY_CANVAS_SELECTION);
      setWorkspaceView('panel');
      setChatWorkspaceNonce((n) => n + 1);
      notifyAutoAction(
        `Imported "${imported.name}" (${imported.components.length} component${imported.components.length === 1 ? '' : 's'}, ${imported.wires.length} wire${imported.wires.length === 1 ? '' : 's'})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file JSON.';
      notifyBoundaryBlock(`Import gagal: ${msg}`);
    }
  };

  return (
    <>
      <input
        ref={importInputRef}
        type="file"
        accept=".json,.panel.json,application/json"
        onChange={handleImportJsonFileChange}
        className="hidden"
      />
      {workspaceView === 'export' ? (
        <ExportSheetView
          project={project}
          simulation={simulation}
          onBack={() => setWorkspaceView('panel')}
          onImportJson={triggerImportJsonPicker}
        />
      ) : (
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
                <div className="px-2 pb-1.5 mb-1 border-b border-[#E2E9F3] dark:border-slate-800 space-y-1">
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
                  <button
                    type="button"
                    onClick={triggerImportJsonPicker}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md bg-white hover:bg-[#F0F5FC] border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:hover:bg-[#1A253D] dark:border-slate-700/80 dark:text-slate-200 text-xs transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0 text-indigo-500 dark:text-blue-400" />
                    <div className="text-left">
                      <div className="font-semibold">Import Panel (.panel.json)...</div>
                      <div className="text-[10px] opacity-75">
                        Load exported JSON panel design into workspace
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
                      {dbEngineLabel} Saved Panels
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
              ? `${dbEngineLabel} ready`
              : dbDialect === 'sqlite'
              ? 'Local SQLite · workspace'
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
            onClick={triggerImportJsonPicker}
            className="hidden sm:flex px-2.5 py-1.5 rounded-md bg-white hover:bg-[#EDF2FA] border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:hover:bg-slate-800 dark:border-slate-800 dark:text-slate-200 text-xs font-medium items-center gap-1.5 whitespace-nowrap"
            title="Import design panel dari file .panel.json"
          >
            <Upload className="w-3.5 h-3.5 text-slate-400" />
            <span className="hidden md:inline">Import</span>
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
        {autoActionNotice && !boundaryWarning && (
          <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-md bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/95 dark:border-emerald-500/50 dark:text-emerald-200 text-xs font-medium shadow-lg flex items-center gap-2 max-w-[90vw]">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <span className="truncate">{autoActionNotice}</span>
            <button
              type="button"
              onClick={() => setAutoActionNotice(null)}
              className="ml-1 text-emerald-600 hover:text-emerald-900 dark:hover:text-white font-bold"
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
          selectedRailId={selectedRailId}
          selectedCableId={selectedCableId}
          multiSelection={multiSelection}
          showIkOverlay={showIkOverlay}
          showCoOverlay={showCoOverlay}
          diagnosticsOpen={diagnosticsOpen}
          onToggleDiagnostics={() => setDiagnosticsOpen((v) => !v)}
          onAutoRoute={handleAutoRoute}
          onAutoFix={handleAutoFix}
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
          onSelectRail={(id) => {
            setSelectedRailId(id);
            if (id) setInspectorOpen(true);
          }}
          onSelectCable={(id) => {
            setSelectedCableId(id);
            if (id) setInspectorOpen(true);
          }}
          onSetMultiSelection={(nextSel) => {
            setMultiSelection(nextSel);
          }}
          onMoveSelectionGroup={handleMoveSelectionGroup}
          onPlaceCatalogItem={handlePlaceCatalogItem}
          onMoveComponent={handleMoveComponent}
          onMoveBusbar={handleMoveBusbar}
          onMoveDuct={handleMoveDuct}
          onResizeDuct={handleResizeDuct}
          onMoveRail={handleMoveRail}
          onResizeRail={handleResizeRail}
          onMoveCable={handleMoveCable}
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
            let feedbackNote: string | null = null;
            commitProjectChange((prev) => {
              const draft: PanelProject = {
                ...prev,
                busbars: prev.busbars.map((b) => ({ ...b })),
                wires: prev.wires.map((w) => ({ ...w })),
              };
              const outcome = connectWireRespectingBranchLimit(draft, wireData, { idPrefix: 'w' });
              if (outcome.note) feedbackNote = outcome.note;
              return draft;
            });
            if (feedbackNote) {
              setCloudSyncBanner(feedbackNote);
              setTimeout(() => setCloudSyncBanner(null), 4000);
            }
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
          selectedRail={selectedRail}
          selectedCable={selectedCable}
          selectedCableState={
            selectedCable ? simulation.cableStates?.[selectedCable.id] || null : null
          }
          multiSelection={multiSelection}
          inspectorOpen={inspectorOpen}
          onCloseInspector={() => setInspectorOpen(false)}
          onDeselect={() => {
            setSelectedComponentId(null);
            setSelectedWireId(null);
            setSelectedBusbarId(null);
            setSelectedDuctId(null);
            setSelectedRailId(null);
            setSelectedCableId(null);
            setMultiSelection(EMPTY_CANVAS_SELECTION);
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
                const relayout = tryRelayoutToTargetSize(project, nextWidthMm, nextHeightMm, {
                  groupSimilar: true,
                  adaptiveBusbarSize: true,
                });
                if (relayout.fits) {
                  const merged: PanelProject = {
                    ...relayout.project,
                    settings: {
                      ...relayout.project.settings,
                      ...patch,
                      panelWidthMm: relayout.metrics.widthMm,
                      panelHeightMm: relayout.metrics.heightMm,
                    },
                  };
                  commitProjectChange(() => merged);
                  setCloudSyncBanner(
                    `Resized to ${relayout.metrics.widthMm}×${relayout.metrics.heightMm}mm · auto-relayouted across ${relayout.metrics.railsCount} rail(s) × ${relayout.metrics.modulesPerRail}m (${relayout.metrics.railUtilizationPct}% fill)`
                  );
                  setTimeout(() => setCloudSyncBanner(null), 3500);
                  return;
                }
                const opt = findOptimalPanelDimensions(project, { preferVertical: true });
                const suggested = opt.best
                  ? ` Smallest fitting size: ${opt.best.metrics.widthMm}×${opt.best.metrics.heightMm}mm.`
                  : ` Min required without reflow: ${minReq.widthMm}×${minReq.heightMm}mm.`;
                notifyBoundaryBlock(
                  `Blocked: Cannot fit components into ${nextWidthMm}×${nextHeightMm}mm (${relayout.reason || 'enclosure too small'}).${suggested}`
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
          onOptimizePanelSize={() => {
            const opt = findOptimalPanelDimensions(project, { preferVertical: true });
            if (!opt.best || !opt.best.fits) {
              notifyBoundaryBlock('Could not find a fitting standard enclosure size for current components.');
              return;
            }
            commitProjectChange(() => opt.best!.project);
            setCloudSyncBanner(
              `Optimized enclosure to ${opt.best.metrics.widthMm}×${opt.best.metrics.heightMm}mm (${opt.best.metrics.railsCount}×${opt.best.metrics.modulesPerRail}m · ${opt.best.metrics.railUtilizationPct}% fill)`
            );
            setTimeout(() => setCloudSyncBanner(null), 3500);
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
          onUpdateBusbar={handleUpdateBusbar}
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
              if (patch.orientation && patch.orientation !== rawTarget.orientation) {
                const adaptive = findOptimalNewDuctPlacement(project, {
                  preferredOrientation: patch.orientation,
                  preferredPt: { x: rawTarget.x, y: rawTarget.y },
                  excludeDuctId: id,
                  allowOrientationFallback: false,
                });
                if (!adaptive) {
                  notifyBoundaryBlock(
                    `Blocked: No free non-overlapping room for a ${patch.orientation} 3.5cm duct inside ${bounds.widthMm}×${bounds.heightMm}mm.`
                  );
                  return;
                }
                commitProjectChange((prev) => ({
                  ...prev,
                  ducts: (prev.ducts || []).map((d) =>
                    d.id === id
                      ? {
                          ...d,
                          ...patch,
                          orientation: adaptive.orientation,
                          x: adaptive.x,
                          y: adaptive.y,
                          lengthPx: adaptive.lengthPx,
                        }
                      : d
                  ),
                }));
                return;
              }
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
          onUpdateRail={handleUpdateRail}
          onDeleteRail={handleDeleteRail}
          onAddCable={handleAddCable}
          onSelectCable={(id) => {
            setSelectedCableId(id);
            if (id) {
              setSelectedComponentId(null);
              setSelectedWireId(null);
              setSelectedBusbarId(null);
              setSelectedDuctId(null);
              setSelectedRailId(null);
              setInspectorOpen(true);
            }
          }}
          onUpdateCable={handleUpdateCable}
          onDeleteCable={handleDeleteCable}
          onAutoWireCable={handleAutoWireCable}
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
          Ctrl+A — select all · Ctrl+Z/Y — undo/redo · Space/Drag — pan · Wheel — zoom · Del — delete
        </div>
      </footer>

      {/* ================= AUTH, CLOUD & SHARE MODAL ================= */}
      <AuthAndCloudModal
        open={modalState.open}
        mode={modalState.mode}
        dbConnected={dbConnected}
        dbDialect={dbDialect}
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
          setSelectedRailId(null);
          setSelectedCableId(null);
          setMultiSelection(EMPTY_CANVAS_SELECTION);
          setPendingPlaceItem(null);
          setWizardOpen(false);
          setChatWorkspaceNonce((n) => n + 1);
          setCloudSyncBanner(
            `Panel "${newProj.name}" created · ${newProj.components.length} components · ${newProj.wires.length} auto-wires`
          );
          setTimeout(() => setCloudSyncBanner(null), 3500);
        }}
      />

      {/* ================= AI PANEL AGENT DRAWER ================= */}
      <AiAgentDrawer
        open={aiAgentOpen}
        projectSessionKey={`ws-${chatWorkspaceNonce}`}
        aiConfigured={aiConfigured}
        aiModel={aiModel}
        currentProject={project}
        canUndo={historyPast.length > 0}
        undoCount={historyPast.length}
        onUndo={handleUndo}
        onUndoSteps={handleUndoSteps}
        onClose={() => setAiAgentOpen(false)}
        onApplyProject={(nextProj, summaryBanner) => {
          commitProjectChange(() => nextProj);
          setSelectedComponentId(null);
          setSelectedWireId(null);
          setSelectedBusbarId(null);
          setSelectedDuctId(null);
          setSelectedRailId(null);
          setSelectedCableId(null);
          setMultiSelection(EMPTY_CANVAS_SELECTION);
          setCloudSyncBanner(summaryBanner);
          setTimeout(() => setCloudSyncBanner(null), 4000);
        }}
      />
        </div>
      )}
    </>
  );
}
