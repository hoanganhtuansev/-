import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sliders, FolderInput, Sparkles, FileOutput, Construction } from 'lucide-react';
import {
  VEHICLE_PRESETS,
  type ChatMessage,
  type Waypoint,
  type WorkspaceSourceMode,
} from './types/kiseki';
import { DEFAULT_DEMO_OBSTACLES, DEFAULT_DEMO_WAYPOINTS } from './utils/demoScene';
import {
  applyTwoPointCalibrationToBgImage,
  applyTwoPointCalibrationToCadDrawing,
  exportKisekiVisualPdf,
  generateKisekiDxf,
  inspectDwgHeader,
  parseDwgBuffer,
  parseDxfText,
  renderPdfPageToDataUrl,
  scaleBgImageAroundCenter,
  scaleBgImageToRealWidthMm,
  vectorizeImageDataUrlToPolylines,
  type CalibrationMeasurement,
} from './core';
import { AppStoreProvider, useAppStore, usePlayback } from './store/useAppStore';
import { TopHeader } from './components/TopHeader';
import { BottomTelemetryHUD } from './components/BottomTelemetryHUD';
import { VehicleSpecsTab, type QuickTurnRequest } from './components/VehicleSpecsTab';
import { VehicleDimPopup, type HighlightDim } from './components/VehicleDimPopup';
import { ImportWorkspaceTab } from './components/ImportWorkspaceTab';
import { AiAssistantTab } from './components/AiAssistantTab';
import { LayersExportTab } from './components/LayersExportTab';
import { KisekiCanvas, type KisekiCanvasHandle } from './components/KisekiCanvas';
import { Kiseki3DView, type Kiseki3DHandle } from './components/Kiseki3DView';
import { GoogleMapsReviewView } from './components/GoogleMapsReviewView';
import { CraneCargoSlopeTab } from './components/CraneCargoSlopeTab';

function AppShell() {
  const {
    t,
    locale,
    inspectorCollapsed,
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
    cargo,
    setCargo,
    craneLift,
    setCraneLift,
    terrainSlope,
    setTerrainSlope,
  } = useAppStore();

  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [activeSpecDim, setActiveSpecDim] = useState<HighlightDim>(null);
  const [selectedObstacleId, setSelectedObstacleId] = useState<string | null>(null);
  const [cadUnitOverride, setCadUnitOverride] = useState<'auto' | 'mm' | 'cm' | 'm'>('auto');
  const [dwgNotice, setDwgNotice] = useState<string | null>(null);
  const [isCadLoading, setIsCadLoading] = useState(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text:
        locale === 'ja'
          ? '車両諸元表や車検証（画像・PDF）をアップロードするか、車両寸法を入力してください。自動的に諸元へ反映します。'
          : 'Tải lên ảnh/PDF thông số xe hoặc nhập kích thước (vd: "Rơ-moóc dài 16090mm, rộng 2990mm, 4 trục sau"), AI sẽ tự động trích xuất và cập nhật quỹ đạo.',
      timestamp: '00:00',
    },
  ]);

  const canvasRef = useRef<KisekiCanvasHandle>(null);
  const view3dRef = useRef<Kiseki3DHandle>(null);
  const headerCadInputRef = useRef<HTMLInputElement>(null);
  const headerPdfInputRef = useRef<HTMLInputElement>(null);
  const pdfFileRef = useRef<File | null>(null);
  const cadRawRef = useRef<
    | { kind: 'dxf'; text: string; fileName: string }
    | { kind: 'dwg'; buffer: ArrayBuffer; fileName: string }
    | null
  >(null);

  // Listen for Google Maps Platform Demo Key quota exhaustion events
  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const handleCreateBlankCanvas = useCallback(() => {
    setIsPlaying(false);
    setWorkspaceSource('blank');
    setDwgNotice(null);
    pdfFileRef.current = null;
    cadRawRef.current = null;
    setSelectedObstacleId(null);
    updateSnapshot(() => ({
      waypoints: [],
      obstacles: [],
      bgImage: null,
      cadDrawing: null,
    }));
    setLayers((prev) => ({
      ...prev,
      demoSitePlan: false,
      obstacles: true,
      cadOverlay: true,
    }));
    setCurrentFrameIndex(0);
    setToolMode('draw');
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, [setIsPlaying, setWorkspaceSource, updateSnapshot, setLayers, setCurrentFrameIndex, setToolMode]);

  const handleResetSampleReference = useCallback(() => {
    setIsPlaying(false);
    setWorkspaceSource('sample');
    setSpecs({ ...VEHICLE_PRESETS[2] });
    setSelectedObstacleId(null);
    setDwgNotice(null);
    pdfFileRef.current = null;
    cadRawRef.current = null;
    updateSnapshot(() => ({
      waypoints: DEFAULT_DEMO_WAYPOINTS,
      obstacles: DEFAULT_DEMO_OBSTACLES,
      bgImage: null,
      cadDrawing: null,
    }));
    setLayers((prev) => ({
      ...prev,
      demoSitePlan: true,
      obstacles: true,
      cadOverlay: true,
    }));
    setCurrentFrameIndex(0);
    setToolMode('select');
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, [setIsPlaying, setWorkspaceSource, setSpecs, updateSnapshot, setLayers, setCurrentFrameIndex, setToolMode]);

  const handleSelectWorkspaceSource = useCallback(
    (mode: WorkspaceSourceMode) => {
      setIsPlaying(false);
      setWorkspaceSource(mode);
      if (mode === 'sample') {
        setLayers((prev) => ({ ...prev, demoSitePlan: true }));
      } else if (mode === 'pdf' || mode === 'image' || mode === 'cad') {
        setLayers((prev) => ({ ...prev, demoSitePlan: false }));
      }
    },
    [setIsPlaying, setWorkspaceSource, setLayers]
  );

  const handleGenerateQuickTurn = useCallback(
    (req: QuickTurnRequest) => {
      setIsPlaying(false);
      const isSemi = specs.vehicleType === 'tractor-trailer';
      const baseR = Math.max(
        specs.minTurnRadius * (req.reverse ? 1.35 : 1.08),
        req.reverse ? 8800 : 6800
      );
      const rad = (req.angleDeg * Math.PI) / 180;
      const dirSign = req.direction === 'right' ? 1 : -1;
      const leadIn = isSemi ? 11000 : 8500;
      const leadOut = isSemi ? 13000 : 9500;

      const generated: Waypoint[] = [];
      if (!req.reverse) {
        generated.push({ id: `qt-1`, x: 0, y: leadIn, reverse: false });
        generated.push({ id: `qt-2`, x: 0, y: 0, reverse: false });
        const cx = dirSign * baseR;
        const startTheta = dirSign > 0 ? Math.PI : 0;
        const arcSteps = Math.max(3, Math.round(req.angleDeg / 22));
        for (let i = 1; i <= arcSteps; i++) {
          const frac = (i / arcSteps) * rad;
          const theta = startTheta + dirSign * frac;
          generated.push({
            id: `qt-arc-${i}`,
            x: Math.round(cx + baseR * Math.cos(theta)),
            y: Math.round(baseR * Math.sin(theta)),
            reverse: false,
          });
        }
        const exitAngle = -Math.PI / 2 + dirSign * rad;
        const lastArc = generated[generated.length - 1];
        generated.push({
          id: `qt-end`,
          x: Math.round(lastArc.x + Math.cos(exitAngle) * leadOut),
          y: Math.round(lastArc.y + Math.sin(exitAngle) * leadOut),
          reverse: false,
        });
      } else {
        generated.push({ id: `qt-r1`, x: 0, y: 0, reverse: false });
        generated.push({ id: `qt-r2`, x: 7500, y: 0, reverse: false });
        const revCx = 7500;
        const revCy = dirSign * baseR;
        const revStartTheta = dirSign > 0 ? -Math.PI / 2 : Math.PI / 2;
        const arcSteps = Math.max(3, Math.round(req.angleDeg / 25));
        for (let i = 1; i <= arcSteps; i++) {
          const frac = (i / arcSteps) * rad;
          const theta = revStartTheta - dirSign * frac;
          generated.push({
            id: `qt-rarc-${i}`,
            x: Math.round(revCx + baseR * Math.cos(theta)),
            y: Math.round(revCy + baseR * Math.sin(theta)),
            reverse: true,
          });
        }
        const revExitHeading = Math.PI - dirSign * rad;
        const lastRev = generated[generated.length - 1];
        generated.push({
          id: `qt-rend`,
          x: Math.round(lastRev.x + Math.cos(revExitHeading) * leadOut),
          y: Math.round(lastRev.y + Math.sin(revExitHeading) * leadOut),
          reverse: true,
        });
      }

      if (workspaceSource === 'sample') {
        setWorkspaceSource('blank');
        setLayers((prev) => ({ ...prev, demoSitePlan: false, ghostFrames: true }));
        updateSnapshot((prev) => ({ ...prev, waypoints: generated, obstacles: [] }));
      } else {
        setLayers((prev) => ({ ...prev, ghostFrames: true }));
        updateSnapshot((prev) => ({ ...prev, waypoints: generated }));
      }
      setCurrentFrameIndex(0);
      setToolMode('select');
      setTimeout(() => canvasRef.current?.fitToView(), 60);
    },
    [
      specs,
      workspaceSource,
      setIsPlaying,
      setWorkspaceSource,
      setLayers,
      updateSnapshot,
      setCurrentFrameIndex,
      setToolMode,
    ]
  );

  const handleExportDxf = useCallback(async () => {
    let rasterContours: Array<{ points: Array<{ x: number; y: number }>; closed: boolean }> | undefined;
    if (bgImage && (!bgImage.vectorPolylines || bgImage.vectorPolylines.length === 0)) {
      try {
        rasterContours = await vectorizeImageDataUrlToPolylines(
          bgImage.dataUrl,
          bgImage.naturalWidth,
          bgImage.naturalHeight
        );
      } catch (err) {
        console.warn('Raster contour trace skipped:', err);
      }
    }

    const dxfContent = generateKisekiDxf(
      simulation,
      layers.demoSitePlan,
      layers.obstacles ? obstacles : [],
      layers.cadOverlay ? cadDrawing : null,
      {
        specs,
        layers,
        bgImage,
        rasterContours,
        projectTitle,
      }
    );
    const blob = new Blob([dxfContent], { type: 'application/dxf;charset=ascii' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kiseki-zu-${Date.now()}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  }, [simulation, layers, obstacles, cadDrawing, bgImage, specs, projectTitle]);

  const handleExportPdf = useCallback(() => {
    void exportKisekiVisualPdf({
      projectTitle,
      specs,
      simulation,
      layers,
      bgImage,
      cadDrawing,
      obstacles,
      collisions,
    });
  }, [projectTitle, specs, simulation, layers, bgImage, cadDrawing, obstacles, collisions]);

  const handleUploadBgFile = useCallback(
    async (file: File, expectedMode: 'pdf' | 'image') => {
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      if (isPdf) {
        try {
          pdfFileRef.current = file;
          const rendered = await renderPdfPageToDataUrl(file, 1, 2.5);
          const defaultMmPerPx = 42000 / Math.max(100, rendered.width);
          const initW = rendered.width * defaultMmPerPx;
          const initH = rendered.height * defaultMmPerPx;
          setWorkspaceSource('pdf');
          setLayers((prev) => ({ ...prev, demoSitePlan: false }));
          updateSnapshot((prev) => ({
            ...prev,
            bgImage: {
              dataUrl: rendered.dataUrl,
              fileName: file.name,
              naturalWidth: rendered.width,
              naturalHeight: rendered.height,
              mmPerPixel: defaultMmPerPx,
              offsetX: -initW / 2,
              offsetY: -initH / 2,
              rotationRad: 0,
              opacity: 0.85,
              pageNumber: rendered.pageNumber,
              totalPages: rendered.totalPages,
              vectorPolylines: rendered.vectorPolylines,
            },
          }));
          if (viewMode === 'gmap' || viewMode === '3d') setViewMode('split');
          setTimeout(() => canvasRef.current?.fitToView(), 80);
        } catch (err) {
          console.error('PDF render failed:', err);
        }
        return;
      }

      pdfFileRef.current = null;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        const img = new Image();
        img.onload = () => {
          const natW = img.naturalWidth || img.width || 1000;
          const natH = img.naturalHeight || img.height || 800;
          const defaultMmPerPx = 40000 / Math.max(100, natW);
          const initW = natW * defaultMmPerPx;
          const initH = natH * defaultMmPerPx;
          setWorkspaceSource(expectedMode);
          setLayers((prev) => ({ ...prev, demoSitePlan: false }));
          updateSnapshot((prev) => ({
            ...prev,
            bgImage: {
              dataUrl,
              fileName: file.name,
              naturalWidth: natW,
              naturalHeight: natH,
              mmPerPixel: defaultMmPerPx,
              offsetX: -initW / 2,
              offsetY: -initH / 2,
              rotationRad: 0,
              opacity: 0.8,
            },
          }));
          if (viewMode === 'gmap' || viewMode === '3d') setViewMode('split');
          setTimeout(() => canvasRef.current?.fitToView(), 80);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    },
    [setWorkspaceSource, setLayers, updateSnapshot, viewMode, setViewMode]
  );

  const handleChangePdfPage = useCallback(
    async (pageNumber: number) => {
      const file = pdfFileRef.current;
      if (!file) return;
      try {
        const rendered = await renderPdfPageToDataUrl(file, pageNumber, 2.5);
        updateSnapshot((prev) => ({
          ...prev,
          bgImage: prev.bgImage
            ? {
                ...prev.bgImage,
                dataUrl: rendered.dataUrl,
                naturalWidth: rendered.width,
                naturalHeight: rendered.height,
                pageNumber: rendered.pageNumber,
                totalPages: rendered.totalPages,
                vectorPolylines: rendered.vectorPolylines,
              }
            : null,
        }));
      } catch (err) {
        console.error('PDF page change failed:', err);
      }
    },
    [updateSnapshot]
  );

  const handleImportCadFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const buffer = await file.arrayBuffer();
      const dwgCheck = inspectDwgHeader(buffer);

      setWorkspaceSource('cad');
      setLayers((prev) => ({ ...prev, demoSitePlan: false }));

      if (lower.endsWith('.dwg') || dwgCheck.isDwg) {
        setDwgNotice(null);
        setIsCadLoading(true);
        try {
          cadRawRef.current = { kind: 'dwg', buffer, fileName: file.name };
          const parsed = await parseDwgBuffer(buffer, file.name, cadUnitOverride);
          if (parsed.entities.length === 0) {
            setDwgNotice(
              `File "${file.name}" (${dwgCheck.label}) contains no Model Space entities. Try exporting to DXF.`
            );
          }
          updateSnapshot((prev) => ({
            ...prev,
            cadDrawing: { ...parsed, rotationRad: 0 },
          }));
          setLayers((prev) => ({ ...prev, cadOverlay: true, demoSitePlan: false }));
          if (viewMode === 'gmap' || viewMode === '3d') setViewMode('split');
          setTimeout(() => canvasRef.current?.fitToView(), 60);
        } catch (err) {
          console.error('DWG parse failed:', err);
          const msg = err instanceof Error ? err.message : 'Unknown error';
          setDwgNotice(`Failed to decode "${file.name}" (${dwgCheck.label}): ${msg}`);
        } finally {
          setIsCadLoading(false);
        }
        return;
      }

      setDwgNotice(null);
      const text = new TextDecoder('utf-8').decode(buffer);
      cadRawRef.current = { kind: 'dxf', text, fileName: file.name };
      const parsed = parseDxfText(text, file.name, cadUnitOverride);
      updateSnapshot((prev) => ({
        ...prev,
        cadDrawing: { ...parsed, rotationRad: 0 },
      }));
      setLayers((prev) => ({ ...prev, cadOverlay: true, demoSitePlan: false }));
      if (viewMode === 'gmap' || viewMode === '3d') setViewMode('split');
      setTimeout(() => canvasRef.current?.fitToView(), 60);
    },
    [cadUnitOverride, setWorkspaceSource, setLayers, updateSnapshot, viewMode, setViewMode]
  );

  const handleChangeCadUnitOverride = useCallback(
    async (unit: 'auto' | 'mm' | 'cm' | 'm') => {
      setCadUnitOverride(unit);
      const raw = cadRawRef.current;
      if (!raw) return;
      try {
        setIsCadLoading(raw.kind === 'dwg');
        const parsed =
          raw.kind === 'dxf'
            ? parseDxfText(raw.text, raw.fileName, unit)
            : await parseDwgBuffer(raw.buffer, raw.fileName, unit);
        updateSnapshot((prev) => ({
          ...prev,
          cadDrawing: {
            ...parsed,
            rotationRad: prev.cadDrawing?.rotationRad ?? 0,
          },
        }));
        setTimeout(() => canvasRef.current?.fitToView(), 60);
      } catch (err) {
        console.error('CAD unit re-parse failed:', err);
      } finally {
        setIsCadLoading(false);
      }
    },
    [updateSnapshot]
  );

  const handleCenterCad = useCallback(() => {
    updateSnapshot((prev) => {
      if (!prev.cadDrawing) return prev;
      const cx = (prev.cadDrawing.bounds.minX + prev.cadDrawing.bounds.maxX) / 2;
      const cy = (prev.cadDrawing.bounds.minY + prev.cadDrawing.bounds.maxY) / 2;
      return {
        ...prev,
        cadDrawing: {
          ...prev.cadDrawing,
          offsetX: 6000 - cx * prev.cadDrawing.scaleMultiplier,
          offsetY: 5000 - cy * prev.cadDrawing.scaleMultiplier,
        },
      };
    });
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, [updateSnapshot]);

  const handleApplyTwoPointCalibration = useCallback(
    (measurement: CalibrationMeasurement) => {
      updateSnapshot((prev) => {
        if (workspaceSource === 'cad' && prev.cadDrawing) {
          return {
            ...prev,
            cadDrawing: applyTwoPointCalibrationToCadDrawing(prev.cadDrawing, measurement),
          };
        }
        if (prev.bgImage) {
          return {
            ...prev,
            bgImage: applyTwoPointCalibrationToBgImage(prev.bgImage, measurement),
          };
        }
        if (prev.cadDrawing) {
          return {
            ...prev,
            cadDrawing: applyTwoPointCalibrationToCadDrawing(prev.cadDrawing, measurement),
          };
        }
        return prev;
      });
    },
    [workspaceSource, updateSnapshot]
  );

  const handleRotateActiveDrawingDeg = useCallback(
    (deg: number, mode: 'delta' | 'absolute' = 'delta') => {
      updateSnapshot((prev) => {
        if (workspaceSource === 'cad' && prev.cadDrawing) {
          const curRad = prev.cadDrawing.rotationRad ?? 0;
          const nextRad = mode === 'delta' ? curRad + (deg * Math.PI) / 180 : (deg * Math.PI) / 180;
          return {
            ...prev,
            cadDrawing: { ...prev.cadDrawing, rotationRad: nextRad },
          };
        }
        if (prev.bgImage) {
          const curRad = prev.bgImage.rotationRad ?? 0;
          const nextRad = mode === 'delta' ? curRad + (deg * Math.PI) / 180 : (deg * Math.PI) / 180;
          return {
            ...prev,
            bgImage: { ...prev.bgImage, rotationRad: nextRad },
          };
        }
        if (prev.cadDrawing) {
          const curRad = prev.cadDrawing.rotationRad ?? 0;
          const nextRad = mode === 'delta' ? curRad + (deg * Math.PI) / 180 : (deg * Math.PI) / 180;
          return {
            ...prev,
            cadDrawing: { ...prev.cadDrawing, rotationRad: nextRad },
          };
        }
        return prev;
      });
    },
    [workspaceSource, updateSnapshot]
  );

  const activeDrawingAngleDeg = useMemo(() => {
    if (workspaceSource === 'cad' && cadDrawing) {
      return ((cadDrawing.rotationRad ?? 0) * 180) / Math.PI;
    }
    if (bgImage) {
      return ((bgImage.rotationRad ?? 0) * 180) / Math.PI;
    }
    if (cadDrawing) {
      return ((cadDrawing.rotationRad ?? 0) * 180) / Math.PI;
    }
    return 0;
  }, [workspaceSource, bgImage, cadDrawing]);

  const hasScalableDrawing = Boolean(bgImage || cadDrawing);

  const inspectorTabs = [
    { id: 'specs' as const, label: t.tabs.vehicles, icon: Sliders },
    { id: 'crane' as const, label: t.tabs.crane, icon: Construction },
    { id: 'import' as const, label: t.tabs.import, icon: FolderInput },
    { id: 'ai' as const, label: t.tabs.ai, icon: Sparkles },
    { id: 'export' as const, label: t.tabs.export, icon: FileOutput },
  ];

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-[#111113] text-zinc-900 dark:text-zinc-100"
      data-workspace-source={workspaceSource}
    >
      {/* Hidden File Inputs for TopHeader File Menu */}
      <input
        ref={headerCadInputRef}
        type="file"
        accept=".dxf,.dwg"
        className="hidden"
        aria-label={t.header.importCad}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportCadFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={headerPdfInputRef}
        type="file"
        accept=".pdf,application/pdf,image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        aria-label={t.header.importPdfImage}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
            void handleUploadBgFile(f, isPdf ? 'pdf' : 'image');
          }
          e.target.value = '';
        }}
      />

      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Slim 44px Single-Row Commercial CAD Top Header */}
      <TopHeader
        onCreateBlankCanvas={handleCreateBlankCanvas}
        onTriggerImportCad={() => headerCadInputRef.current?.click()}
        onTriggerImportPdfImage={() => headerPdfInputRef.current?.click()}
        onExportDxf={() => void handleExportDxf()}
        onExportPdf={handleExportPdf}
        onResetSample={handleResetSampleReference}
      />

      <main className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Collapsible Left Inspector Shell (280px desktop width) */}
        {!inspectorCollapsed && (
          <aside className="w-full lg:w-[280px] shrink-0 bg-[#F4F5F7] dark:bg-[#18181B] border-b lg:border-b-0 lg:border-r border-[#E4E4E7] dark:border-[#27272A] flex flex-col min-h-0 max-h-[42vh] lg:max-h-none">
            {/* Single-Language Segmented Inspector Tabs */}
            <div className="p-2 border-b border-[#E4E4E7] dark:border-[#27272A] shrink-0">
              <div
                role="tablist"
                aria-label="Inspector Tabs"
                className="grid grid-cols-5 gap-0.5 p-0.5 rounded-md bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A]"
              >
                {inspectorTabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap truncate ${
                        active
                          ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto min-h-0 bg-[#F4F5F7] dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100">
              {activeTab === 'specs' && (
                <VehicleSpecsTab
                  specs={specs}
                  onChangeSpecs={setSpecs}
                  onGenerateQuickTurn={handleGenerateQuickTurn}
                  customVehicles={customVehicles}
                  onSaveCustomVehicle={saveCustomVehicle}
                  onDeleteCustomVehicle={deleteCustomVehicleById}
                  onActiveDimChange={setActiveSpecDim}
                />
              )}

              {activeTab === 'crane' && (
                <div className="p-2.5">
                  <CraneCargoSlopeTab
                    specs={specs}
                    onSelectSpecs={setSpecs}
                    onSaveToLibrary={saveCustomVehicle}
                    cargo={cargo}
                    onChangeCargo={setCargo}
                    craneLift={craneLift}
                    onChangeCraneLift={setCraneLift}
                    terrainSlope={terrainSlope}
                    onChangeTerrainSlope={setTerrainSlope}
                  />
                </div>
              )}

              {activeTab === 'import' && (
                <ImportWorkspaceTab
                  workspaceSource={workspaceSource}
                  onSelectWorkspaceSource={handleSelectWorkspaceSource}
                  onCreateBlankCanvas={handleCreateBlankCanvas}
                  bgImage={bgImage}
                  onUploadBgFile={handleUploadBgFile}
                  onChangePdfPage={handleChangePdfPage}
                  onUpdateBgOpacity={(opacity) =>
                    updateSnapshot(
                      (prev) => ({
                        ...prev,
                        bgImage: prev.bgImage ? { ...prev.bgImage, opacity } : null,
                      }),
                      false
                    )
                  }
                  onUpdateBgScale={(mmPerPixel) =>
                    updateSnapshot((prev) => ({
                      ...prev,
                      bgImage: prev.bgImage
                        ? scaleBgImageAroundCenter(prev.bgImage, mmPerPixel)
                        : null,
                    }))
                  }
                  onUpdateBgRealWidthM={(widthM) =>
                    updateSnapshot((prev) => ({
                      ...prev,
                      bgImage: prev.bgImage
                        ? scaleBgImageToRealWidthMm(prev.bgImage, widthM * 1000)
                        : null,
                    }))
                  }
                  onUpdateBgRotationDeg={(deg) =>
                    updateSnapshot((prev) => ({
                      ...prev,
                      bgImage: prev.bgImage
                        ? { ...prev.bgImage, rotationRad: (deg * Math.PI) / 180 }
                        : null,
                    }))
                  }
                  onRemoveBgImage={() => {
                    pdfFileRef.current = null;
                    updateSnapshot((prev) => ({ ...prev, bgImage: null }));
                  }}
                  cadDrawing={cadDrawing}
                  cadUnitOverride={cadUnitOverride}
                  onChangeCadUnitOverride={handleChangeCadUnitOverride}
                  onImportCadFile={handleImportCadFile}
                  onUpdateCadScaleMultiplier={(scaleMultiplier) =>
                    updateSnapshot((prev) => ({
                      ...prev,
                      cadDrawing: prev.cadDrawing
                        ? { ...prev.cadDrawing, scaleMultiplier }
                        : null,
                    }))
                  }
                  onUpdateCadRotationDeg={(deg) =>
                    updateSnapshot((prev) => ({
                      ...prev,
                      cadDrawing: prev.cadDrawing
                        ? { ...prev.cadDrawing, rotationRad: (deg * Math.PI) / 180 }
                        : null,
                    }))
                  }
                  onCenterCad={handleCenterCad}
                  onRemoveCad={() => {
                    cadRawRef.current = null;
                    updateSnapshot((prev) => ({ ...prev, cadDrawing: null }));
                  }}
                  dwgNotice={dwgNotice}
                  onDismissDwgNotice={() => setDwgNotice(null)}
                  isCadLoading={isCadLoading}
                  obstacles={obstacles}
                  onChangeObstacles={setObstacles}
                  selectedObstacleId={selectedObstacleId}
                  onSelectObstacleId={setSelectedObstacleId}
                  collisions={collisions}
                  toolMode={toolMode}
                  onSelectToolMode={(m) => {
                    setToolMode(m);
                    if (viewMode === '3d' || viewMode === 'gmap') setViewMode('split');
                  }}
                  isCalibrating={toolMode === 'calibrate'}
                  onStartCalibration={() => {
                    setToolMode('calibrate');
                    if (viewMode === '3d' || viewMode === 'gmap') setViewMode('2d');
                  }}
                  onCancelCalibration={() => setToolMode('select')}
                  isRotatingAlign={toolMode === 'rotate_align'}
                  onStartRotateAlign={() => {
                    setToolMode('rotate_align');
                    if (viewMode === '3d' || viewMode === 'gmap') setViewMode('2d');
                  }}
                  onResetSampleReference={handleResetSampleReference}
                />
              )}

              {activeTab === 'ai' && (
                <AiAssistantTab
                  specs={specs}
                  messages={chatMessages}
                  onAddMessage={(msg) => setChatMessages((prev) => [...prev, msg])}
                  onApplySpecs={(next) => setSpecs(next)}
                  onSaveToLibrary={saveCustomVehicle}
                />
              )}

              {activeTab === 'export' && (
                <LayersExportTab
                  layers={layers}
                  onChangeLayers={setLayers}
                  projectTitle={projectTitle}
                  onChangeProjectTitle={setProjectTitle}
                  viewMode={viewMode}
                  onExportPdf={handleExportPdf}
                  onExportPng={() => {
                    if (viewMode === 'gmap') return;
                    if (viewMode === '3d') view3dRef.current?.exportPng();
                    else canvasRef.current?.exportPng();
                  }}
                  onExport3dPng={() => view3dRef.current?.exportPng()}
                  onExportDxf={() => void handleExportDxf()}
                />
              )}
            </div>
          </aside>
        )}

        {/* Right Interactive Canvas / 3D / Split / Google Maps Workspace */}
        <section className="relative flex-1 flex flex-col min-w-0 min-h-0">
          <VehicleDimPopup
            specs={specs}
            activeDim={activeTab === 'specs' ? activeSpecDim : null}
          />
          <ActiveViewports
            canvasRef={canvasRef}
            view3dRef={view3dRef}
            selectedObstacleId={selectedObstacleId}
            onSelectObstacleId={setSelectedObstacleId}
            onApplyTwoPointCalibration={handleApplyTwoPointCalibration}
            onRotateActiveDrawingDeg={handleRotateActiveDrawingDeg}
            activeDrawingAngleDeg={activeDrawingAngleDeg}
            hasScalableDrawing={hasScalableDrawing}
          />

          {/* Sleek Redesigned Bottom Playback & Telemetry HUD */}
          <BottomTelemetryHUD />
        </section>
      </main>
    </div>
  );
}

interface ActiveViewportsProps {
  canvasRef: React.RefObject<KisekiCanvasHandle | null>;
  view3dRef: React.RefObject<Kiseki3DHandle | null>;
  selectedObstacleId: string | null;
  onSelectObstacleId: (id: string | null) => void;
  onApplyTwoPointCalibration: (measurement: CalibrationMeasurement) => void;
  onRotateActiveDrawingDeg: (deg: number, mode?: 'delta' | 'absolute') => void;
  activeDrawingAngleDeg: number;
  hasScalableDrawing: boolean;
}

function ActiveViewports({
  canvasRef,
  view3dRef,
  selectedObstacleId,
  onSelectObstacleId,
  onApplyTwoPointCalibration,
  onRotateActiveDrawingDeg,
  activeDrawingAngleDeg,
  hasScalableDrawing,
}: ActiveViewportsProps) {
  const {
    viewMode,
    specs,
    waypoints,
    setWaypoints,
    clearRoute,
    simulation,
    layers,
    bgImage,
    cadDrawing,
    obstacles,
    setObstacles,
    collisions,
    canUndo,
    canRedo,
    undo,
    redo,
    beginDragHistory,
    endDragHistory,
    toolMode,
    setToolMode,
    cameraPreset,
    setCameraPreset,
    geoOrigin,
    setGeoOrigin,
    cargo,
    craneLift,
    terrainSlope,
  } = useAppStore();
  const { isPlaying, currentFrameIndex } = usePlayback();

  return (
    <div
      data-state={isPlaying ? 'playing' : 'idle'}
      className={`flex-1 min-h-0 min-w-0 ${
        viewMode === 'split'
          ? 'grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E4E4E7] dark:divide-[#27272A]'
          : 'flex'
      }`}
    >
      {(viewMode === '2d' || viewMode === 'split') && (
        <KisekiCanvas
          ref={canvasRef}
          specs={specs}
          waypoints={waypoints}
          onChangeWaypoints={setWaypoints}
          onClearRoute={clearRoute}
          simulation={simulation}
          layers={layers}
          bgImage={bgImage}
          cadDrawing={cadDrawing}
          obstacles={obstacles}
          onChangeObstacles={setObstacles}
          selectedObstacleId={selectedObstacleId}
          onSelectObstacleId={onSelectObstacleId}
          collisions={collisions}
          onApplyTwoPointCalibration={onApplyTwoPointCalibration}
          onRotateActiveDrawingDeg={onRotateActiveDrawingDeg}
          activeDrawingAngleDeg={activeDrawingAngleDeg}
          hasScalableDrawing={hasScalableDrawing}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onBeginDragHistory={beginDragHistory}
          onEndDragHistory={endDragHistory}
          toolMode={toolMode}
          onChangeToolMode={setToolMode}
          currentFrameIndex={currentFrameIndex}
          cargo={cargo}
          craneLift={craneLift}
          terrainSlope={terrainSlope}
        />
      )}

      {(viewMode === '3d' || viewMode === 'split') && (
        <Kiseki3DView
          ref={view3dRef}
          specs={specs}
          simulation={simulation}
          currentFrameIndex={currentFrameIndex}
          layers={layers}
          bgImage={bgImage}
          cadDrawing={cadDrawing}
          obstacles={obstacles}
          collisions={collisions}
          cameraPreset={cameraPreset}
          onChangeCameraPreset={setCameraPreset}
          cargo={cargo}
          craneLift={craneLift}
          terrainSlope={terrainSlope}
        />
      )}

      {viewMode === 'gmap' && (
        <GoogleMapsReviewView
          specs={specs}
          waypoints={waypoints}
          onChangeWaypoints={setWaypoints}
          onClearRoute={clearRoute}
          simulation={simulation}
          currentFrameIndex={currentFrameIndex}
          layers={layers}
          geoOrigin={geoOrigin}
          onChangeGeoOrigin={setGeoOrigin}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          isPlaying={isPlaying}
          cargo={cargo}
          craneLift={craneLift}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppStoreProvider>
      <AppShell />
    </AppStoreProvider>
  );
}
