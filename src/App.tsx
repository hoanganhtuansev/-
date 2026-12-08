import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sliders, FolderInput, Sparkles, FileOutput } from 'lucide-react';
import {
  VEHICLE_PRESETS,
  type BackgroundImageState,
  type CadDrawingState,
  type CameraPreset3D,
  type ChatMessage,
  type LayerVisibility,
  type SiteObstacle,
  type VehicleSpecs,
  type ViewMode,
  type Waypoint,
  type WorkspaceSourceMode,
} from './types/kiseki';
import { DEFAULT_DEMO_OBSTACLES, DEFAULT_DEMO_WAYPOINTS } from './utils/demoScene';
import { detectObstacleCollisions, simulateSweptPath } from './utils/kinematics';
import { generateKisekiDxf } from './utils/dxfExport';
import { exportKisekiVisualPdf } from './utils/pdfExport';
import { renderPdfPageToDataUrl } from './utils/pdfImport';
import { inspectDwgHeader, parseDxfText } from './utils/cadImport';
import {
  applyTwoPointCalibrationToBgImage,
  applyTwoPointCalibrationToCadDrawing,
  type CalibrationMeasurement,
} from './utils/calibration';
import { TopBar } from './components/TopBar';
import { VehicleSpecsTab } from './components/VehicleSpecsTab';
import { ImportWorkspaceTab } from './components/ImportWorkspaceTab';
import { AiAssistantTab } from './components/AiAssistantTab';
import { LayersExportTab } from './components/LayersExportTab';
import { KisekiCanvas, type KisekiCanvasHandle, type ToolMode } from './components/KisekiCanvas';
import { Kiseki3DView, type Kiseki3DHandle } from './components/Kiseki3DView';
import { PlaybackHud } from './components/PlaybackHud';

export default function App() {
  const [activeTab, setActiveTab] = useState<'specs' | 'import' | 'ai' | 'export'>('specs');
  const [workspaceSource, setWorkspaceSource] = useState<WorkspaceSourceMode>('sample');
  const [projectTitle, setProjectTitle] = useState<string>(
    '車両軌跡図 / BẢN VẼ PHÂN TÍCH QUỸ ĐẠO XE'
  );
  const [viewMode, setViewMode] = useState<ViewMode>('2d');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset3D>('orbit');
  const [specs, setSpecs] = useState<VehicleSpecs>({ ...VEHICLE_PRESETS[2] }); // Default: 20ft semi-trailer
  const [waypoints, setWaypoints] = useState<Waypoint[]>(DEFAULT_DEMO_WAYPOINTS);
  const [obstacles, setObstacles] = useState<SiteObstacle[]>(DEFAULT_DEMO_OBSTACLES);
  const [selectedObstacleId, setSelectedObstacleId] = useState<string | null>(null);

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

  const [bgImage, setBgImage] = useState<BackgroundImageState | null>(null);
  const [cadDrawing, setCadDrawing] = useState<CadDrawingState | null>(null);
  const [cadUnitOverride, setCadUnitOverride] = useState<'auto' | 'mm' | 'cm' | 'm'>('auto');
  const [dwgNotice, setDwgNotice] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentFrameIndex, setCurrentFrameIndex] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: 'Xin chào! Tải lên ảnh/PDF thông số xe (仕様書 / 車検証) hoặc nhập kích thước (vd: "Rơ-moóc dài 16090mm, rộng 2990mm, 4 trục sau"), tôi sẽ tự động trích xuất và cập nhật quỹ đạo.\n仕様書・車検証をアップロードするか寸法を入力すると、自動で車両諸元へ反映します。',
      timestamp: '00:00',
    },
  ]);

  const canvasRef = useRef<KisekiCanvasHandle>(null);
  const view3dRef = useRef<Kiseki3DHandle>(null);
  const pdfFileRef = useRef<File | null>(null);
  const cadRawRef = useRef<{ text: string; fileName: string } | null>(null);

  // Recompute swept path kinematics whenever specs or waypoints change
  const simulation = useMemo(() => {
    return simulateSweptPath(waypoints, specs);
  }, [waypoints, specs]);

  // Recompute swept path vs site obstacle collisions
  const collisions = useMemo(() => {
    return detectObstacleCollisions(simulation.frames, obstacles);
  }, [simulation.frames, obstacles]);

  // Clamp frame index if simulation length shrinks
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

  const handleTogglePlay = useCallback(() => {
    if (simulation.frames.length <= 1) return;
    if (!isPlaying && currentFrameIndex >= simulation.frames.length - 1) {
      setCurrentFrameIndex(0);
    }
    setIsPlaying((p) => !p);
  }, [isPlaying, currentFrameIndex, simulation.frames.length]);

  const handleCreateBlankCanvas = useCallback(() => {
    setIsPlaying(false);
    setWorkspaceSource('blank');
    setBgImage(null);
    setCadDrawing(null);
    setDwgNotice(null);
    pdfFileRef.current = null;
    cadRawRef.current = null;
    setObstacles([]);
    setWaypoints([]);
    setSelectedObstacleId(null);
    setLayers((prev) => ({
      ...prev,
      demoSitePlan: false,
      obstacles: true,
      cadOverlay: true,
    }));
    setCurrentFrameIndex(0);
    setToolMode('draw');
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, []);

  const handleResetSampleReference = useCallback(() => {
    setIsPlaying(false);
    setWorkspaceSource('sample');
    setSpecs({ ...VEHICLE_PRESETS[2] });
    setWaypoints(DEFAULT_DEMO_WAYPOINTS);
    setObstacles(DEFAULT_DEMO_OBSTACLES);
    setSelectedObstacleId(null);
    setBgImage(null);
    setCadDrawing(null);
    setDwgNotice(null);
    pdfFileRef.current = null;
    cadRawRef.current = null;
    setLayers((prev) => ({
      ...prev,
      demoSitePlan: true,
      obstacles: true,
      cadOverlay: true,
    }));
    setCurrentFrameIndex(0);
    setToolMode('select');
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, []);

  const handleSelectWorkspaceSource = useCallback((mode: WorkspaceSourceMode) => {
    setIsPlaying(false);
    setWorkspaceSource(mode);
    if (mode === 'sample') {
      setLayers((prev) => ({ ...prev, demoSitePlan: true }));
    } else if (mode === 'pdf' || mode === 'image' || mode === 'cad') {
      setLayers((prev) => ({ ...prev, demoSitePlan: false }));
    }
  }, []);

  const handleExportDxf = useCallback(() => {
    const dxfContent = generateKisekiDxf(
      simulation,
      layers.demoSitePlan,
      obstacles,
      layers.cadOverlay ? cadDrawing : null
    );
    const blob = new Blob([dxfContent], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kiseki-zu-${Date.now()}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  }, [simulation, layers.demoSitePlan, layers.cadOverlay, obstacles, cadDrawing]);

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
          const defaultMmPerPx = Math.max(5, Math.round(42000 / Math.max(400, rendered.width)));
          setWorkspaceSource('pdf');
          setLayers((prev) => ({ ...prev, demoSitePlan: false }));
          setBgImage({
            dataUrl: rendered.dataUrl,
            fileName: file.name,
            naturalWidth: rendered.width,
            naturalHeight: rendered.height,
            mmPerPixel: defaultMmPerPx,
            offsetX: -14000,
            offsetY: -10000,
            rotationRad: 0,
            opacity: 0.85,
            pageNumber: rendered.pageNumber,
            totalPages: rendered.totalPages,
          });
          setTimeout(() => canvasRef.current?.fitToView(), 60);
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
          const defaultMmPerPx = Math.max(5, Math.round(40000 / Math.max(400, img.naturalWidth)));
          setWorkspaceSource(expectedMode);
          setLayers((prev) => ({ ...prev, demoSitePlan: false }));
          setBgImage({
            dataUrl,
            fileName: file.name,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            mmPerPixel: defaultMmPerPx,
            offsetX: -14000,
            offsetY: -10000,
            rotationRad: 0,
            opacity: 0.8,
          });
          setTimeout(() => canvasRef.current?.fitToView(), 60);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    },
    []
  );

  const handleChangePdfPage = useCallback(async (pageNumber: number) => {
    const file = pdfFileRef.current;
    if (!file) return;
    try {
      const rendered = await renderPdfPageToDataUrl(file, pageNumber, 2.5);
      setBgImage((prev) =>
        prev
          ? {
              ...prev,
              dataUrl: rendered.dataUrl,
              naturalWidth: rendered.width,
              naturalHeight: rendered.height,
              pageNumber: rendered.pageNumber,
              totalPages: rendered.totalPages,
            }
          : null
      );
    } catch (err) {
      console.error('PDF page change failed:', err);
    }
  }, []);

  const handleImportCadFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const buffer = await file.arrayBuffer();
      const dwgCheck = inspectDwgHeader(buffer);

      setWorkspaceSource('cad');
      setLayers((prev) => ({ ...prev, demoSitePlan: false }));

      if (lower.endsWith('.dwg') || dwgCheck.isDwg) {
        setDwgNotice(
          `File "${file.name}" là định dạng nhị phân độc quyền ${dwgCheck.label}. Trình duyệt đọc trực tiếp được bản vẽ vector .DXF (AutoCAD ASCII) hoặc .PDF. Vui lòng dùng AutoCAD / ODA Converter chọn "Save As -> AutoCAD DXF (*.dxf)" rồi nhập lại để chỉnh sửa trực tiếp từng nét CAD.`
        );
        return;
      }

      setDwgNotice(null);
      const text = new TextDecoder('utf-8').decode(buffer);
      cadRawRef.current = { text, fileName: file.name };
      const parsed = parseDxfText(text, file.name, cadUnitOverride);
      setCadDrawing({ ...parsed, rotationRad: 0 });
      setLayers((prev) => ({ ...prev, cadOverlay: true, demoSitePlan: false }));
      setTimeout(() => canvasRef.current?.fitToView(), 60);
    },
    [cadUnitOverride]
  );

  const handleChangeCadUnitOverride = useCallback(
    (unit: 'auto' | 'mm' | 'cm' | 'm') => {
      setCadUnitOverride(unit);
      if (cadRawRef.current) {
        const parsed = parseDxfText(cadRawRef.current.text, cadRawRef.current.fileName, unit);
        setCadDrawing((prev) => ({
          ...parsed,
          rotationRad: prev?.rotationRad ?? 0,
        }));
        setTimeout(() => canvasRef.current?.fitToView(), 60);
      }
    },
    []
  );

  const handleCenterCad = useCallback(() => {
    setCadDrawing((prev) => {
      if (!prev) return null;
      const cx = (prev.bounds.minX + prev.bounds.maxX) / 2;
      const cy = (prev.bounds.minY + prev.bounds.maxY) / 2;
      return {
        ...prev,
        offsetX: 6000 - cx * prev.scaleMultiplier,
        offsetY: 5000 - cy * prev.scaleMultiplier,
      };
    });
    setTimeout(() => canvasRef.current?.fitToView(), 50);
  }, []);

  const handleApplyTwoPointCalibration = useCallback(
    (measurement: CalibrationMeasurement) => {
      if (workspaceSource === 'cad' && cadDrawing) {
        setCadDrawing((prev) =>
          prev ? applyTwoPointCalibrationToCadDrawing(prev, measurement) : null
        );
      } else if (bgImage) {
        setBgImage((prev) =>
          prev ? applyTwoPointCalibrationToBgImage(prev, measurement) : null
        );
      } else if (cadDrawing) {
        setCadDrawing((prev) =>
          prev ? applyTwoPointCalibrationToCadDrawing(prev, measurement) : null
        );
      }
      setTimeout(() => canvasRef.current?.fitToView(), 50);
    },
    [workspaceSource, bgImage, cadDrawing]
  );

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 text-slate-900"
      data-state={isPlaying ? 'playing' : 'idle'}
      data-workspace-source={workspaceSource}
    >
      <TopBar
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onCreateBlankCanvas={handleCreateBlankCanvas}
        onExportPdf={handleExportPdf}
        onExportDxf={handleExportDxf}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
      />

      <main className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Sidebar (380px on desktop) */}
        <aside className="w-full lg:w-[380px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0 max-h-[42vh] lg:max-h-none">
          {/* 4-Tab Switcher separating Vehicle Specs, Drawing Import, AI, and Export/Layers */}
          <div
            role="tablist"
            aria-label="Bảng điều khiển kỹ thuật"
            className="grid grid-cols-4 border-b border-slate-200 bg-slate-50/60 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'specs'}
              onClick={() => setActiveTab('specs')}
              className={`flex flex-col items-center justify-center py-2 px-1 text-[11px] font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'specs'
                  ? 'border-sky-600 bg-white text-sky-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-full">車両諸元</span>
              <span className="text-[10px] text-slate-500 truncate max-w-full">Thông số xe</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'import'}
              onClick={() => setActiveTab('import')}
              className={`flex flex-col items-center justify-center py-2 px-1 text-[11px] font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'import'
                  ? 'border-sky-600 bg-white text-sky-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderInput className="w-3.5 h-3.5 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-full">図面読込</span>
              <span className="text-[10px] text-slate-500 truncate max-w-full">Nhập bản vẽ</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ai'}
              onClick={() => setActiveTab('ai')}
              className={`flex flex-col items-center justify-center py-2 px-1 text-[11px] font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'ai'
                  ? 'border-sky-600 bg-white text-sky-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-full">AI解析</span>
              <span className="text-[10px] text-slate-500 truncate max-w-full">AI Đọc xe</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'export'}
              onClick={() => setActiveTab('export')}
              className={`flex flex-col items-center justify-center py-2 px-1 text-[11px] font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'export'
                  ? 'border-sky-600 bg-white text-sky-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileOutput className="w-3.5 h-3.5 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-full">図面出力</span>
              <span className="text-[10px] text-slate-500 truncate max-w-full">Xuất bản vẽ</span>
            </button>
          </div>

          {/* Tab Panel Content */}
          <div className="flex-1 overflow-y-auto min-h-0">
            {activeTab === 'specs' && (
              <VehicleSpecsTab specs={specs} onChangeSpecs={setSpecs} />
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
                  setBgImage((prev) => (prev ? { ...prev, opacity } : null))
                }
                onUpdateBgScale={(mmPerPixel) =>
                  setBgImage((prev) => (prev ? { ...prev, mmPerPixel } : null))
                }
                onUpdateBgRotationDeg={(deg) =>
                  setBgImage((prev) =>
                    prev ? { ...prev, rotationRad: (deg * Math.PI) / 180 } : null
                  )
                }
                onRemoveBgImage={() => {
                  pdfFileRef.current = null;
                  setBgImage(null);
                }}
                cadDrawing={cadDrawing}
                cadUnitOverride={cadUnitOverride}
                onChangeCadUnitOverride={handleChangeCadUnitOverride}
                onImportCadFile={handleImportCadFile}
                onUpdateCadScaleMultiplier={(scaleMultiplier) =>
                  setCadDrawing((prev) => (prev ? { ...prev, scaleMultiplier } : null))
                }
                onUpdateCadRotationDeg={(deg) =>
                  setCadDrawing((prev) =>
                    prev ? { ...prev, rotationRad: (deg * Math.PI) / 180 } : null
                  )
                }
                onCenterCad={handleCenterCad}
                onRemoveCad={() => {
                  cadRawRef.current = null;
                  setCadDrawing(null);
                }}
                dwgNotice={dwgNotice}
                onDismissDwgNotice={() => setDwgNotice(null)}
                obstacles={obstacles}
                onChangeObstacles={setObstacles}
                selectedObstacleId={selectedObstacleId}
                onSelectObstacleId={setSelectedObstacleId}
                collisions={collisions}
                toolMode={toolMode}
                onSelectToolMode={(m) => {
                  setToolMode(m);
                  if (viewMode === '3d') setViewMode('split');
                }}
                isCalibrating={toolMode === 'calibrate'}
                onStartCalibration={() => {
                  setToolMode('calibrate');
                  if (viewMode === '3d') setViewMode('2d');
                }}
                onCancelCalibration={() => setToolMode('select')}
                onResetSampleReference={handleResetSampleReference}
              />
            )}

            {activeTab === 'ai' && (
              <AiAssistantTab
                specs={specs}
                messages={chatMessages}
                onAddMessage={(msg) => setChatMessages((prev) => [...prev, msg])}
                onApplySpecs={(next) => {
                  setSpecs(next);
                }}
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
                  if (viewMode === '3d') view3dRef.current?.exportPng();
                  else canvasRef.current?.exportPng();
                }}
                onExport3dPng={() => view3dRef.current?.exportPng()}
                onExportDxf={handleExportDxf}
              />
            )}
          </div>
        </aside>

        {/* Right Interactive 2D / 3D / Split Workspace */}
        <section className="flex-1 flex flex-col min-w-0 min-h-0">
          <div
            className={`flex-1 min-h-0 min-w-0 ${
              viewMode === 'split'
                ? 'grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200'
                : 'flex'
            }`}
          >
            {(viewMode === '2d' || viewMode === 'split') && (
              <KisekiCanvas
                ref={canvasRef}
                specs={specs}
                waypoints={waypoints}
                onChangeWaypoints={setWaypoints}
                simulation={simulation}
                layers={layers}
                bgImage={bgImage}
                cadDrawing={cadDrawing}
                obstacles={obstacles}
                onChangeObstacles={setObstacles}
                selectedObstacleId={selectedObstacleId}
                onSelectObstacleId={setSelectedObstacleId}
                collisions={collisions}
                onApplyTwoPointCalibration={handleApplyTwoPointCalibration}
                toolMode={toolMode}
                onChangeToolMode={setToolMode}
                isPlaying={isPlaying}
                onTogglePlay={handleTogglePlay}
                currentFrameIndex={currentFrameIndex}
                onChangeFrameIndex={(idx) => {
                  setIsPlaying(false);
                  setCurrentFrameIndex(idx);
                }}
                playbackSpeed={playbackSpeed}
                onChangePlaybackSpeed={setPlaybackSpeed}
                hideBottomHud={true}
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
              />
            )}
          </div>

          {/* Unified Synchronized 2D + 3D Bottom Playback & Telemetry HUD */}
          <PlaybackHud
            specs={specs}
            simulation={simulation}
            collisions={collisions}
            isPlaying={isPlaying}
            onTogglePlay={handleTogglePlay}
            currentFrameIndex={currentFrameIndex}
            onChangeFrameIndex={(idx) => {
              setIsPlaying(false);
              setCurrentFrameIndex(idx);
            }}
            playbackSpeed={playbackSpeed}
            onChangePlaybackSpeed={setPlaybackSpeed}
          />
        </section>
      </main>
    </div>
  );
}
