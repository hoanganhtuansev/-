import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_CARGO_SPEC,
  DEFAULT_CRANE_LIFT_CONFIG,
  DEFAULT_TERRAIN_SLOPE,
  VEHICLE_PRESETS,
  type BackgroundImageState,
  type CadDrawingState,
  type CameraPreset3D,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type LayerVisibility,
  type ObstacleCollision,
  type SimulationResult,
  type SiteObstacle,
  type TerrainSlopeConfig,
  type VehicleSpecs,
  type ViewMode,
  type Waypoint,
  type WorkspaceSourceMode,
} from '../types/kiseki';
import {
  DEFAULT_GEO_ORIGIN,
  detectObstacleCollisions,
  parseProjectJson,
  serializeProjectJson,
  simulateSweptPath,
  type GeoSiteOrigin,
} from '../core';
import { DEFAULT_DEMO_OBSTACLES, DEFAULT_DEMO_WAYPOINTS } from '../utils/demoScene';
import {
  commitHistory,
  commitPreDragSnapshot,
  createHistoryState,
  redoHistory,
  replacePresentWithoutHistory,
  undoHistory,
  type HistoryState,
} from '../utils/history';
import {
  createCustomVehicleId,
  deleteCustomVehicle,
  isCustomVehicleId,
  loadCustomVehicles,
  upsertCustomVehicle,
} from '../utils/vehicleLibrary';
import { getDictionary, type Dictionary, type Locale } from '../locales';
import type { ToolMode } from '../components/KisekiCanvas';

export type ThemeMode = 'dark' | 'light';
export type InspectorTab = 'specs' | 'crane' | 'import' | 'ai' | 'export';

export interface WorkspaceSnapshot {
  waypoints: Waypoint[];
  obstacles: SiteObstacle[];
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
}

const THEME_STORAGE_KEY = 'kiseki-theme';
const LOCALE_STORAGE_KEY = 'kiseki-locale';

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage access errors
  }
  return 'dark';
}

function readInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'ja' || saved === 'vi') return saved;
  } catch {
    // ignore storage access errors
  }
  return 'vi';
}

interface AppStoreValue {
  // Appearance & i18n
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: Dictionary;

  // Workspace chrome
  inspectorCollapsed: boolean;
  setInspectorCollapsed: (collapsed: boolean) => void;
  toggleInspectorCollapsed: () => void;
  activeTab: InspectorTab;
  setActiveTab: (tab: InspectorTab) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  toolMode: ToolMode;
  setToolMode: (mode: ToolMode) => void;
  cameraPreset: CameraPreset3D;
  setCameraPreset: (preset: CameraPreset3D) => void;

  // Project metadata & sources
  projectTitle: string;
  setProjectTitle: (title: string) => void;
  workspaceSource: WorkspaceSourceMode;
  setWorkspaceSource: (mode: WorkspaceSourceMode) => void;
  geoOrigin: GeoSiteOrigin;
  setGeoOrigin: (origin: GeoSiteOrigin) => void;
  layers: LayerVisibility;
  setLayers: React.Dispatch<React.SetStateAction<LayerVisibility>>;

  // Vehicle specs, library, BESS Cargo, Crane Ops & Terrain Slope
  specs: VehicleSpecs;
  setSpecs: React.Dispatch<React.SetStateAction<VehicleSpecs>>;
  customVehicles: VehicleSpecs[];
  saveCustomVehicle: (vehicle: VehicleSpecs) => VehicleSpecs;
  deleteCustomVehicleById: (id: string) => void;
  cargo: CargoPayloadSpec;
  setCargo: React.Dispatch<React.SetStateAction<CargoPayloadSpec>>;
  craneLift: CraneLiftConfig;
  setCraneLift: React.Dispatch<React.SetStateAction<CraneLiftConfig>>;
  terrainSlope: TerrainSlopeConfig;
  setTerrainSlope: React.Dispatch<React.SetStateAction<TerrainSlopeConfig>>;

  // Undo/Redo Workspace Snapshot
  waypoints: Waypoint[];
  obstacles: SiteObstacle[];
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  beginDragHistory: () => void;
  endDragHistory: () => void;
  updateSnapshot: (
    updater: (prev: WorkspaceSnapshot) => WorkspaceSnapshot,
    recordHistory?: boolean
  ) => void;
  setWaypoints: (next: Waypoint[], recordHistory?: boolean) => void;
  setObstacles: (next: SiteObstacle[], recordHistory?: boolean) => void;
  clearRoute: () => void;

  // Simulation & stable playback commands (high-frequency playback state lives in PlaybackContext)
  simulation: SimulationResult;
  collisions: ObstacleCollision[];
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentFrameIndex: React.Dispatch<React.SetStateAction<number>>;
  stopPlayback: () => void;
  resetPlayback: () => void;

  // Project JSON persistence
  exportProjectJsonFile: () => void;
  importProjectJsonFile: (file: File) => Promise<void>;
}

export interface PlaybackStoreValue {
  isPlaying: boolean;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  togglePlay: () => void;
  currentFrameIndex: number;
  setCurrentFrameIndex: React.Dispatch<React.SetStateAction<number>>;
  playbackSpeed: number;
  setPlaybackSpeed: React.Dispatch<React.SetStateAction<number>>;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);
const PlaybackContext = createContext<PlaybackStoreValue | null>(null);

export const AppStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<InspectorTab>('specs');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset3D>('orbit');

  const [projectTitle, setProjectTitle] = useState<string>('Kiseki-zu Swept Path Analysis');
  const [workspaceSource, setWorkspaceSource] = useState<WorkspaceSourceMode>('sample');
  const [geoOrigin, setGeoOrigin] = useState<GeoSiteOrigin>(DEFAULT_GEO_ORIGIN);
  const [specs, setSpecs] = useState<VehicleSpecs>({ ...VEHICLE_PRESETS[2] });
  const [customVehicles, setCustomVehicles] = useState<VehicleSpecs[]>(() => loadCustomVehicles());
  const [cargo, setCargo] = useState<CargoPayloadSpec>({ ...DEFAULT_CARGO_SPEC });
  const [craneLift, setCraneLift] = useState<CraneLiftConfig>({ ...DEFAULT_CRANE_LIFT_CONFIG });
  const [terrainSlope, setTerrainSlope] = useState<TerrainSlopeConfig>({ ...DEFAULT_TERRAIN_SLOPE });

  const [layers, setLayers] = useState<LayerVisibility>({
    sweptArea: true,
    outerBody: true,
    tireTracks: true,
    gooseneckSwing: true,
    ghostFrames: true,
    waypoints: true,
    demoSitePlan: true,
    obstacles: true,
    cadOverlay: true,
    grid: true,
  });

  const [history, setHistory] = useState<HistoryState<WorkspaceSnapshot>>(() =>
    createHistoryState<WorkspaceSnapshot>({
      waypoints: DEFAULT_DEMO_WAYPOINTS,
      obstacles: DEFAULT_DEMO_OBSTACLES,
      bgImage: null,
      cadDrawing: null,
    })
  );
  const preDragSnapshotRef = useRef<WorkspaceSnapshot | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentFrameIndex, setCurrentFrameIndex] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  const t = useMemo(() => getDictionary(locale), [locale]);

  // Sync theme to <html class="dark"> + localStorage
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  // Sync locale to <html lang="..."> + localStorage
  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore storage errors
    }
  }, [locale]);

  const setTheme = useCallback((next: ThemeMode) => setThemeState(next), []);
  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);
  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
  const toggleInspectorCollapsed = useCallback(() => {
    setInspectorCollapsed((prev) => !prev);
  }, []);

  const { waypoints, obstacles, bgImage, cadDrawing } = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const undo = useCallback(() => {
    setIsPlaying(false);
    setHistory((h) => undoHistory(h));
  }, []);

  const redo = useCallback(() => {
    setIsPlaying(false);
    setHistory((h) => redoHistory(h));
  }, []);

  const beginDragHistory = useCallback(() => {
    setHistory((h) => {
      preDragSnapshotRef.current = h.present;
      return h;
    });
  }, []);

  const endDragHistory = useCallback(() => {
    const pre = preDragSnapshotRef.current;
    preDragSnapshotRef.current = null;
    if (pre) {
      setHistory((h) => commitPreDragSnapshot(h, pre));
    }
  }, []);

  const updateSnapshot = useCallback(
    (updater: (prev: WorkspaceSnapshot) => WorkspaceSnapshot, recordHistory = true) => {
      setHistory((h) => {
        const next = updater(h.present);
        return recordHistory
          ? commitHistory(h, next)
          : replacePresentWithoutHistory(h, next);
      });
    },
    []
  );

  const setWaypoints = useCallback(
    (next: Waypoint[], recordHistory = true) => {
      updateSnapshot((prev) => ({ ...prev, waypoints: next }), recordHistory);
    },
    [updateSnapshot]
  );

  const setObstacles = useCallback(
    (next: SiteObstacle[], recordHistory = true) => {
      updateSnapshot((prev) => ({ ...prev, obstacles: next }), recordHistory);
    },
    [updateSnapshot]
  );

  const clearRoute = useCallback(() => {
    setIsPlaying(false);
    setCurrentFrameIndex(0);
    updateSnapshot((prev) => ({ ...prev, waypoints: [] }));
  }, [updateSnapshot]);

  const saveCustomVehicle = useCallback((vehicle: VehicleSpecs): VehicleSpecs => {
    const cleanName = vehicle.name.trim() || vehicle.nameVi.trim() || 'Custom Vehicle';
    const cleanNameVi = vehicle.nameVi.trim() || cleanName;
    const targetId = isCustomVehicleId(vehicle.id) ? vehicle.id : createCustomVehicleId();
    const savedVehicle: VehicleSpecs = {
      ...vehicle,
      id: targetId,
      name: cleanName,
      nameVi: cleanNameVi,
    };
    setCustomVehicles((prev) => upsertCustomVehicle(prev, savedVehicle).list);
    return savedVehicle;
  }, []);

  const deleteCustomVehicleById = useCallback((id: string) => {
    setCustomVehicles((prev) => deleteCustomVehicle(prev, id));
  }, []);

  // Recompute kinematics & collisions reactively
  const simulation = useMemo(() => simulateSweptPath(waypoints, specs), [waypoints, specs]);
  const collisions = useMemo(
    () => detectObstacleCollisions(simulation.frames, obstacles),
    [simulation.frames, obstacles]
  );

  // Clamp frame index if simulation shortens
  useEffect(() => {
    if (simulation.frames.length > 0 && currentFrameIndex >= simulation.frames.length) {
      setCurrentFrameIndex(simulation.frames.length - 1);
    }
  }, [simulation.frames.length, currentFrameIndex]);

  // Playback animation loop
  useEffect(() => {
    if (!isPlaying || simulation.frames.length <= 1) return;
    let lastTime = performance.now();
    let acc = 0;
    let rafId = 0;

    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      acc += dt * playbackSpeed;
      const stepMs = 24;
      if (acc >= stepMs) {
        const advance = Math.floor(acc / stepMs);
        acc -= advance * stepMs;
        setCurrentFrameIndex((prev) => {
          const next = prev + advance;
          if (next >= simulation.frames.length - 1) {
            setIsPlaying(false);
            return simulation.frames.length - 1;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSpeed, simulation.frames.length]);

  const currentFrameRef = useRef(currentFrameIndex);
  currentFrameRef.current = currentFrameIndex;

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const resetPlayback = useCallback(() => {
    setIsPlaying(false);
    setCurrentFrameIndex(0);
  }, []);

  const togglePlay = useCallback(() => {
    if (simulation.frames.length <= 1) return;
    setIsPlaying((prev) => {
      if (!prev && currentFrameRef.current >= simulation.frames.length - 1) {
        setCurrentFrameIndex(0);
      }
      return !prev;
    });
  }, [simulation.frames.length]);

  // Global keyboard shortcuts: Undo/Redo + single-key CAD tools (V, H, P, F, A, C, B, T, O, M, R, Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (isMod) {
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (key === 'y') {
          e.preventDefault();
          redo();
        }
        return;
      }

      if (e.altKey) return;

      switch (key) {
        case 'v':
          setToolMode('select');
          break;
        case 'h':
          setToolMode('pan');
          break;
        case 'p':
          setToolMode('draw');
          break;
        case 'f':
          setToolMode('freehand');
          break;
        case 'a':
          setToolMode('ai_route');
          break;
        case 'c':
          setToolMode('wall');
          break;
        case 'b':
          setToolMode('building');
          break;
        case 't':
          setToolMode('tree');
          break;
        case 'o':
          setToolMode('pole');
          break;
        case 'm':
          setToolMode('calibrate');
          break;
        case 'r':
          setToolMode('rotate_align');
          break;
        case '[':
          setInspectorCollapsed((prev) => !prev);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  // Save / Load Project JSON
  const exportProjectJsonFile = useCallback(() => {
    const json = serializeProjectJson({
      projectTitle,
      specs,
      waypoints,
      obstacles,
      layers,
      geoOrigin,
      cargo,
      craneLift,
      terrainSlope,
    });
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kiseki-project-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [projectTitle, specs, waypoints, obstacles, layers, geoOrigin, cargo, craneLift, terrainSlope]);

  const importProjectJsonFile = useCallback(
    async (file: File) => {
      const text = await file.text();
      const loaded = parseProjectJson(text);
      setIsPlaying(false);
      setCurrentFrameIndex(0);
      setProjectTitle(loaded.projectTitle);
      setSpecs(loaded.specs);
      setLayers(loaded.layers);
      if (loaded.geoOrigin) setGeoOrigin(loaded.geoOrigin);
      if (loaded.cargo) setCargo(loaded.cargo);
      if (loaded.craneLift) setCraneLift(loaded.craneLift);
      if (loaded.terrainSlope) setTerrainSlope(loaded.terrainSlope);
      updateSnapshot((prev) => ({
        ...prev,
        waypoints: loaded.waypoints,
        obstacles: loaded.obstacles,
      }));
    },
    [updateSnapshot]
  );

  const value = useMemo<AppStoreValue>(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      locale,
      setLocale,
      t,
      inspectorCollapsed,
      setInspectorCollapsed,
      toggleInspectorCollapsed,
      activeTab,
      setActiveTab,
      viewMode,
      setViewMode,
      toolMode,
      setToolMode,
      cameraPreset,
      setCameraPreset,
      projectTitle,
      setProjectTitle,
      workspaceSource,
      setWorkspaceSource,
      geoOrigin,
      setGeoOrigin,
      layers,
      setLayers,
      specs,
      setSpecs,
      customVehicles,
      saveCustomVehicle,
      deleteCustomVehicleById,
      cargo,
      setCargo,
      craneLift,
      setCraneLift,
      terrainSlope,
      setTerrainSlope,
      waypoints,
      obstacles,
      bgImage,
      cadDrawing,
      canUndo,
      canRedo,
      undo,
      redo,
      beginDragHistory,
      endDragHistory,
      updateSnapshot,
      setWaypoints,
      setObstacles,
      clearRoute,
      simulation,
      collisions,
      setIsPlaying,
      setCurrentFrameIndex,
      stopPlayback,
      resetPlayback,
      exportProjectJsonFile,
      importProjectJsonFile,
    }),
    [
      theme,
      setTheme,
      toggleTheme,
      locale,
      setLocale,
      t,
      inspectorCollapsed,
      toggleInspectorCollapsed,
      activeTab,
      viewMode,
      toolMode,
      cameraPreset,
      projectTitle,
      workspaceSource,
      geoOrigin,
      layers,
      specs,
      customVehicles,
      saveCustomVehicle,
      deleteCustomVehicleById,
      cargo,
      craneLift,
      terrainSlope,
      waypoints,
      obstacles,
      bgImage,
      cadDrawing,
      canUndo,
      canRedo,
      undo,
      redo,
      beginDragHistory,
      endDragHistory,
      updateSnapshot,
      setWaypoints,
      setObstacles,
      clearRoute,
      simulation,
      collisions,
      stopPlayback,
      resetPlayback,
      exportProjectJsonFile,
      importProjectJsonFile,
    ]
  );

  const playbackValue = useMemo<PlaybackStoreValue>(
    () => ({
      isPlaying,
      setIsPlaying,
      togglePlay,
      currentFrameIndex,
      setCurrentFrameIndex,
      playbackSpeed,
      setPlaybackSpeed,
    }),
    [isPlaying, togglePlay, currentFrameIndex, playbackSpeed]
  );

  return (
    <AppStoreContext.Provider value={value}>
      <PlaybackContext.Provider value={playbackValue}>{children}</PlaybackContext.Provider>
    </AppStoreContext.Provider>
  );
};

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) {
    throw new Error('useAppStore must be used inside <AppStoreProvider>.');
  }
  return ctx;
}

export function usePlayback(): PlaybackStoreValue {
  const ctx = useContext(PlaybackContext);
  if (!ctx) {
    throw new Error('usePlayback must be used inside <AppStoreProvider>.');
  }
  return ctx;
}
