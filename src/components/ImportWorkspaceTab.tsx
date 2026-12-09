import React, { useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Ruler,
  Trash2,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Map as MapIcon,
  ChevronLeft,
  ChevronRight,
  BrickWall,
  Building2,
  Trees,
  CircleDot,
  AlertTriangle,
  Crosshair,
  X,
  PenTool,
  Spline,
  RotateCw,
} from 'lucide-react';
import type {
  BackgroundImageState,
  CadDrawingState,
  ObstacleCollision,
  SiteObstacle,
  WorkspaceSourceMode,
} from '../types/kiseki';
import type { ToolMode } from './KisekiCanvas';

interface ImportWorkspaceTabProps {
  workspaceSource: WorkspaceSourceMode;
  onSelectWorkspaceSource: (mode: WorkspaceSourceMode) => void;
  onCreateBlankCanvas: () => void;
  bgImage: BackgroundImageState | null;
  onUploadBgFile: (file: File, expectedMode: 'pdf' | 'image') => void;
  onChangePdfPage: (pageNumber: number) => void;
  onUpdateBgOpacity: (opacity: number) => void;
  onUpdateBgScale: (mmPerPixel: number) => void;
  onUpdateBgRealWidthM: (widthM: number) => void;
  onUpdateBgRotationDeg: (deg: number) => void;
  onRemoveBgImage: () => void;
  cadDrawing: CadDrawingState | null;
  cadUnitOverride: 'auto' | 'mm' | 'cm' | 'm';
  onChangeCadUnitOverride: (unit: 'auto' | 'mm' | 'cm' | 'm') => void;
  onImportCadFile: (file: File) => void;
  onUpdateCadScaleMultiplier: (scaleMultiplier: number) => void;
  onUpdateCadRotationDeg: (deg: number) => void;
  onCenterCad: () => void;
  onRemoveCad: () => void;
  dwgNotice: string | null;
  onDismissDwgNotice: () => void;
  isCadLoading?: boolean;
  obstacles: SiteObstacle[];
  onChangeObstacles: (next: SiteObstacle[]) => void;
  selectedObstacleId: string | null;
  onSelectObstacleId: (id: string | null) => void;
  collisions: ObstacleCollision[];
  toolMode: ToolMode;
  onSelectToolMode: (mode: ToolMode) => void;
  isCalibrating: boolean;
  onStartCalibration: () => void;
  onCancelCalibration: () => void;
  isRotatingAlign?: boolean;
  onStartRotateAlign?: () => void;
  onResetSampleReference: () => void;
}

export const ImportWorkspaceTab: React.FC<ImportWorkspaceTabProps> = ({
  workspaceSource,
  onSelectWorkspaceSource,
  onCreateBlankCanvas,
  bgImage,
  onUploadBgFile,
  onChangePdfPage,
  onUpdateBgOpacity,
  onUpdateBgScale,
  onUpdateBgRealWidthM,
  onUpdateBgRotationDeg,
  onRemoveBgImage,
  cadDrawing,
  cadUnitOverride,
  onChangeCadUnitOverride,
  onImportCadFile,
  onUpdateCadScaleMultiplier,
  onUpdateCadRotationDeg,
  onCenterCad,
  onRemoveCad,
  dwgNotice,
  onDismissDwgNotice,
  isCadLoading = false,
  obstacles,
  onChangeObstacles,
  selectedObstacleId,
  onSelectObstacleId,
  collisions,
  toolMode,
  onSelectToolMode,
  isCalibrating,
  onStartCalibration,
  onCancelCalibration,
  isRotatingAlign = false,
  onStartRotateAlign,
  onResetSampleReference,
}) => {
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cadInputRef = useRef<HTMLInputElement>(null);

  const collidedIds = new Set(collisions.map((c) => c.obstacleId));

  const sourceModes: Array<{
    id: WorkspaceSourceMode;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'blank', label: 'Bản vẽ trắng', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
    { id: 'pdf', label: 'File PDF', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'image', label: 'Ảnh / Drone', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'cad', label: 'CAD (DXF / DWG)', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { id: 'sample', label: 'Mẫu tham khảo', icon: <MapIcon className="w-3.5 h-3.5" /> },
  ];

  const updateObstacleField = (id: string, patch: Partial<SiteObstacle>) => {
    onChangeObstacles(obstacles.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  };

  return (
    <div className="p-4 space-y-5">
      {/* Hidden File Inputs separated per source mode */}
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        aria-label="Nhập file bản vẽ PDF"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadBgFile(f, 'pdf');
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        aria-label="Nhập ảnh chụp Drone hoặc mặt bằng"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadBgFile(f, 'image');
          e.target.value = '';
        }}
      />
      <input
        ref={cadInputRef}
        type="file"
        accept=".dxf,.dwg"
        className="hidden"
        aria-label="Nhập file bản vẽ CAD DXF hoặc DWG"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportCadFile(f);
          e.target.value = '';
        }}
      />

      {/* 1. Workspace Source Selector */}
      <section className="space-y-3">
        <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
          <h2 className="text-xs font-semibold text-slate-900">
            図面モード選択 / Chế độ nền bản vẽ
          </h2>
          <button
            type="button"
            onClick={onCreateBlankCanvas}
            className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
          >
            + Bản vẽ trắng mới
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {sourceModes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                if (m.id === 'blank') {
                  onCreateBlankCanvas();
                } else {
                  onSelectWorkspaceSource(m.id);
                }
              }}
              className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded border transition-colors cursor-pointer ${
                workspaceSource === m.id
                  ? 'border-sky-600 bg-sky-50 text-sky-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              } ${m.id === 'sample' ? 'col-span-2 justify-center text-slate-600' : ''}`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        {/* Mode: Blank */}
        {workspaceSource === 'blank' && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2.5 text-xs">
            <p className="text-slate-700 leading-relaxed">
              Đang ở chế độ <strong>Bản vẽ trắng hoàn toàn</strong> (không có nền hay chướng ngại vật mẫu). Hãy chọn công cụ bên dưới để bắt đầu vẽ lộ trình mới:
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onSelectToolMode('draw')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                  toolMode === 'draw'
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>Vẽ từng điểm</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectToolMode('freehand')}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer ${
                  toolMode === 'freehand'
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Spline className="w-3.5 h-3.5" />
                <span>Vẽ tự do</span>
              </button>
            </div>
          </div>
        )}

        {/* Mode: PDF */}
        {workspaceSource === 'pdf' && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2.5 text-xs">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => pdfInputRef.current?.click()}
                className="flex items-center justify-center gap-1 px-2 py-2 font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 rounded cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>Tải PDF</span>
              </button>
              <button
                type="button"
                disabled={!bgImage}
                onClick={isCalibrating ? onCancelCalibration : onStartCalibration}
                className={`flex items-center justify-center gap-1 px-2 py-2 font-medium border rounded cursor-pointer disabled:opacity-40 ${
                  isCalibrating
                    ? 'border-amber-600 bg-amber-50 text-amber-800'
                    : 'border-sky-600 bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                <Ruler className="w-3.5 h-3.5 shrink-0" />
                <span>{isCalibrating ? 'Hủy đo' : 'Scale 2 điểm'}</span>
              </button>
              <button
                type="button"
                disabled={!bgImage}
                onClick={isRotatingAlign ? onCancelCalibration : onStartRotateAlign}
                className={`flex items-center justify-center gap-1 px-2 py-2 font-medium border rounded cursor-pointer disabled:opacity-40 ${
                  isRotatingAlign
                    ? 'border-violet-600 bg-violet-50 text-violet-900'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                <RotateCw className="w-3.5 h-3.5 shrink-0 text-violet-600" />
                <span>Chỉnh góc</span>
              </button>
            </div>

            {bgImage ? (
              <div className="space-y-2 pt-1 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">{bgImage.fileName}</span>
                  <button
                    type="button"
                    onClick={onRemoveBgImage}
                    className="text-red-600 hover:text-red-700 inline-flex items-center gap-1 text-[11px] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                </div>

                {bgImage.totalPages && bgImage.totalPages > 1 && bgImage.pageNumber && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600">Trang PDF:</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={bgImage.pageNumber <= 1}
                        onClick={() => onChangePdfPage(bgImage.pageNumber! - 1)}
                        aria-label="Trang PDF trước"
                        className="p-1 border border-slate-200 rounded bg-white disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-[11px] tabular-nums">
                        {bgImage.pageNumber} / {bgImage.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={bgImage.pageNumber >= bgImage.totalPages}
                        onClick={() => onChangePdfPage(bgImage.pageNumber! + 1)}
                        aria-label="Trang PDF sau"
                        className="p-1 border border-slate-200 rounded bg-white disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-mono tabular-nums text-slate-700 flex items-center justify-between gap-2">
                  <span>
                    Khổ thực: {((bgImage.naturalWidth * bgImage.mmPerPixel) / 1000).toFixed(2)}m ×{' '}
                    {((bgImage.naturalHeight * bgImage.mmPerPixel) / 1000).toFixed(2)}m
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {bgImage.naturalWidth}×{bgImage.naturalHeight}px
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Chiều rộng (m)</span>
                    <input
                      type="number"
                      step="any"
                      min="0.5"
                      value={Number(((bgImage.naturalWidth * bgImage.mmPerPixel) / 1000).toFixed(2))}
                      onChange={(e) => {
                        const m = Number(e.target.value);
                        if (Number.isFinite(m) && m > 0.1) onUpdateBgRealWidthM(m);
                      }}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Tỷ lệ (mm/px)</span>
                    <input
                      type="number"
                      step="any"
                      min="0.05"
                      value={Number(bgImage.mmPerPixel.toFixed(3))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) onUpdateBgScale(v);
                      }}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Góc xoay (°)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={Number((((bgImage.rotationRad ?? 0) * 180) / Math.PI).toFixed(1))}
                      onChange={(e) => onUpdateBgRotationDeg(Number(e.target.value) || 0)}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Độ mờ nền</span>
                    <span className="font-mono tabular-nums">{Math.round(bgImage.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={bgImage.opacity}
                    onChange={(e) => onUpdateBgOpacity(Number(e.target.value))}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Tải bản vẽ PDF, sau đó nhấn "Scale 2 điểm" chọn 2 điểm và nhập khoảng cách để scale tự động (giữ nguyên góc mặc định khi import). Dùng "Chỉnh góc" riêng khi cần xoay.
              </p>
            )}
          </div>
        )}

        {/* Mode: Image / Drone */}
        {workspaceSource === 'image' && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2.5 text-xs">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="flex items-center justify-center gap-1 px-2 py-2 font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 rounded cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>Tải ảnh</span>
              </button>
              <button
                type="button"
                disabled={!bgImage}
                onClick={isCalibrating ? onCancelCalibration : onStartCalibration}
                className={`flex items-center justify-center gap-1 px-2 py-2 font-medium border rounded cursor-pointer disabled:opacity-40 ${
                  isCalibrating
                    ? 'border-amber-600 bg-amber-50 text-amber-800'
                    : 'border-sky-600 bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                <Ruler className="w-3.5 h-3.5 shrink-0" />
                <span>{isCalibrating ? 'Hủy đo' : 'Scale 2 điểm'}</span>
              </button>
              <button
                type="button"
                disabled={!bgImage}
                onClick={isRotatingAlign ? onCancelCalibration : onStartRotateAlign}
                className={`flex items-center justify-center gap-1 px-2 py-2 font-medium border rounded cursor-pointer disabled:opacity-40 ${
                  isRotatingAlign
                    ? 'border-violet-600 bg-violet-50 text-violet-900'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                <RotateCw className="w-3.5 h-3.5 shrink-0 text-violet-600" />
                <span>Chỉnh góc</span>
              </button>
            </div>

            {bgImage ? (
              <div className="space-y-2 pt-1 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">{bgImage.fileName}</span>
                  <button
                    type="button"
                    onClick={onRemoveBgImage}
                    className="text-red-600 hover:text-red-700 inline-flex items-center gap-1 text-[11px] cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa</span>
                  </button>
                </div>

                <div className="px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-mono tabular-nums text-slate-700 flex items-center justify-between gap-2">
                  <span>
                    Khổ thực: {((bgImage.naturalWidth * bgImage.mmPerPixel) / 1000).toFixed(2)}m ×{' '}
                    {((bgImage.naturalHeight * bgImage.mmPerPixel) / 1000).toFixed(2)}m
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {bgImage.naturalWidth}×{bgImage.naturalHeight}px
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Chiều rộng (m)</span>
                    <input
                      type="number"
                      step="any"
                      min="0.5"
                      value={Number(((bgImage.naturalWidth * bgImage.mmPerPixel) / 1000).toFixed(2))}
                      onChange={(e) => {
                        const m = Number(e.target.value);
                        if (Number.isFinite(m) && m > 0.1) onUpdateBgRealWidthM(m);
                      }}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Tỷ lệ (mm/px)</span>
                    <input
                      type="number"
                      step="any"
                      min="0.05"
                      value={Number(bgImage.mmPerPixel.toFixed(3))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) onUpdateBgScale(v);
                      }}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-600 block">Góc xoay (°)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={Number((((bgImage.rotationRad ?? 0) * 180) / Math.PI).toFixed(1))}
                      onChange={(e) => onUpdateBgRotationDeg(Number(e.target.value) || 0)}
                      className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Độ mờ ảnh</span>
                    <span className="font-mono tabular-nums">{Math.round(bgImage.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={bgImage.opacity}
                    onChange={(e) => onUpdateBgOpacity(Number(e.target.value))}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Chọn ảnh chụp Flycam / Drone (PNG, JPG). Nhấn "Scale 2 điểm" chọn 2 điểm và nhập khoảng cách thực tế để chuẩn hóa tỷ lệ. Nút "Chỉnh góc" dùng riêng nếu cần xoay ảnh.
              </p>
            )}
          </div>
        )}

        {/* Mode: CAD (DXF/DWG) */}
        {workspaceSource === 'cad' && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => cadInputRef.current?.click()}
                className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 rounded cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-sky-600" />
                <span>Nhập DXF / DWG</span>
              </button>
              <select
                aria-label="Đơn vị bản vẽ CAD"
                value={cadUnitOverride}
                onChange={(e) =>
                  onChangeCadUnitOverride(e.target.value as 'auto' | 'mm' | 'cm' | 'm')
                }
                className="px-2 py-2 text-xs font-mono border border-slate-200 rounded bg-white text-slate-700 cursor-pointer"
              >
                <option value="auto">Auto</option>
                <option value="mm">mm</option>
                <option value="cm">cm</option>
                <option value="m">m</option>
              </select>
            </div>

            {isCadLoading && (
              <div className="p-2 bg-sky-50 border border-sky-200 rounded text-[11px] text-sky-900 flex items-center gap-2">
                <span className="inline-block w-3 h-3 border-2 border-sky-600 border-t-transparent rounded-full animate-spin shrink-0" />
                <span>Đang giải mã bản vẽ CAD (DWG / DXF)...</span>
              </div>
            )}

            {dwgNotice && (
              <div className="p-2 bg-amber-50 border border-amber-300 rounded text-[11px] text-amber-900 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Thông báo đọc file DWG / CAD
                  </span>
                  <button
                    type="button"
                    onClick={onDismissDwgNotice}
                    aria-label="Đóng thông báo DWG"
                    className="text-amber-700 hover:text-amber-950 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="leading-relaxed">{dwgNotice}</p>
              </div>
            )}

            {cadDrawing ? (
              <div className="space-y-2 pt-1 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">{cadDrawing.fileName}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {cadDrawing.entities.length} nét ({cadDrawing.unitLabel})
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-600 block">Hệ số tỷ lệ (×)</span>
                    <input
                      type="number"
                      step="0.05"
                      min="0.001"
                      value={Number(cadDrawing.scaleMultiplier.toFixed(4))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (v > 0) onUpdateCadScaleMultiplier(v);
                      }}
                      className="w-full px-2 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] text-slate-600 block">Góc xoay (°)</span>
                    <input
                      type="number"
                      step="0.5"
                      value={Number((((cadDrawing.rotationRad ?? 0) * 180) / Math.PI).toFixed(1))}
                      onChange={(e) => onUpdateCadRotationDeg(Number(e.target.value) || 0)}
                      className="w-full px-2 py-1 text-right font-mono tabular-nums text-xs border border-slate-200 rounded bg-white"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={isCalibrating ? onCancelCalibration : onStartCalibration}
                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium border rounded cursor-pointer ${
                      isCalibrating
                        ? 'border-amber-600 bg-amber-50 text-amber-800'
                        : 'border-sky-600 bg-sky-600 text-white hover:bg-sky-700'
                    }`}
                  >
                    <Ruler className="w-3 h-3" />
                    <span>{isCalibrating ? 'Hủy đo' : 'Scale 2 điểm'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={isRotatingAlign ? onCancelCalibration : onStartRotateAlign}
                    className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium border rounded cursor-pointer ${
                      isRotatingAlign
                        ? 'border-violet-600 bg-violet-50 text-violet-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <RotateCw className="w-3 h-3 text-violet-600" />
                    <span>Chỉnh góc</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCenterCad}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>Giữa</span>
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveCad}
                    aria-label="Gỡ file CAD"
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-red-600 hover:bg-red-50 border border-red-200 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Nhập trực tiếp bản vẽ vector .DWG (kể cả AutoCAD 2018+ AC1032) hoặc .DXF để vẽ đường đi trên nền CAD. Chọn "Scale 2 điểm" để hiệu chỉnh tỷ lệ hoặc dùng "Chỉnh góc" riêng khi cần xoay.
              </p>
            )}
          </div>
        )}

        {/* Mode: Sample Reference */}
        {workspaceSource === 'sample' && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2 text-xs">
            <p className="text-slate-600 leading-relaxed">
              Đây là bản vẽ <strong>Ngã tư mẫu 9m×9m (サンプル図面)</strong> chỉ mang tính chất tham khảo. Bạn có thể chuyển sang bản vẽ trắng hoặc nhập PDF / DXF / Ảnh riêng bất kỳ lúc nào.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onResetSampleReference}
                className="flex-1 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded font-medium text-slate-800 cursor-pointer"
              >
                Đặt lại lộ trình mẫu
              </button>
              <button
                type="button"
                onClick={onCreateBlankCanvas}
                className="flex-1 px-2.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded font-medium cursor-pointer"
              >
                Tạo bản vẽ trắng
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Site Obstacles & Surroundings (Freehand / Drag-to-Size / Numeric Edit) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
          <h2 className="text-xs font-semibold text-slate-900">
            障害物・周辺環境 / Tường, Vật cản & Cây ({obstacles.length})
          </h2>
          {collidedIds.size > 0 && (
            <span className="text-[11px] font-semibold text-red-600">
              Va chạm: {collidedIds.size}
            </span>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={() => onSelectToolMode('wall')}
            className={`flex flex-col items-center py-1.5 px-1 rounded border text-[11px] font-medium cursor-pointer ${
              toolMode === 'wall'
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <BrickWall className="w-3.5 h-3.5 mb-0.5" />
            <span>Tường</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectToolMode('building')}
            className={`flex flex-col items-center py-1.5 px-1 rounded border text-[11px] font-medium cursor-pointer ${
              toolMode === 'building'
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 mb-0.5" />
            <span>Vật cản</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectToolMode('tree')}
            className={`flex flex-col items-center py-1.5 px-1 rounded border text-[11px] font-medium cursor-pointer ${
              toolMode === 'tree'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Trees className="w-3.5 h-3.5 mb-0.5" />
            <span>Cây</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectToolMode('pole')}
            className={`flex flex-col items-center py-1.5 px-1 rounded border text-[11px] font-medium cursor-pointer ${
              toolMode === 'pole'
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5 mb-0.5" />
            <span>Cột</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-500">
          Kéo chuột trên bản vẽ để vẽ & định kích thước tự do, hoặc chọn vật cản để kéo thả chỉnh rộng/cao trực tiếp.
        </p>

        {obstacles.length > 0 && (
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {obstacles.map((obs) => {
              const isHit = collidedIds.has(obs.id);
              const isSel = obs.id === selectedObstacleId;
              return (
                <div
                  key={obs.id}
                  onClick={() => onSelectObstacleId(obs.id)}
                  className={`p-2 rounded border text-xs space-y-1.5 cursor-pointer transition-colors ${
                    isHit
                      ? 'bg-red-50 border-red-300 text-red-900'
                      : isSel
                      ? 'bg-sky-50/70 border-sky-400 text-slate-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold">
                      {obs.label}
                      {isHit ? ' (Va chạm)' : ''}
                    </span>
                    <button
                      type="button"
                      aria-label={`Xóa ${obs.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeObstacles(obstacles.filter((item) => item.id !== obs.id));
                        if (selectedObstacleId === obs.id) onSelectObstacleId(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Direct Numeric Inputs for Height, Width/Depth/Thickness/Diameter */}
                  <div className="grid grid-cols-3 gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500 block">Cao (m)</span>
                      <input
                        type="number"
                        step="0.2"
                        min="0.3"
                        max="40"
                        value={Number((obs.heightMm / 1000).toFixed(1))}
                        onChange={(e) => {
                          const m = Number(e.target.value);
                          if (m > 0) updateObstacleField(obs.id, { heightMm: Math.round(m * 1000) });
                        }}
                        className="w-full px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] border border-slate-200 rounded bg-white"
                      />
                    </label>

                    {obs.kind === 'building' && (
                      <>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500 block">Rộng (m)</span>
                          <input
                            type="number"
                            step="0.2"
                            min="0.5"
                            value={Number(((obs.widthMm ?? 3000) / 1000).toFixed(1))}
                            onChange={(e) => {
                              const m = Number(e.target.value);
                              if (m > 0) updateObstacleField(obs.id, { widthMm: Math.round(m * 1000) });
                            }}
                            className="w-full px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] border border-slate-200 rounded bg-white"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-500 block">Dài (m)</span>
                          <input
                            type="number"
                            step="0.2"
                            min="0.5"
                            value={Number(((obs.depthMm ?? 2500) / 1000).toFixed(1))}
                            onChange={(e) => {
                              const m = Number(e.target.value);
                              if (m > 0) updateObstacleField(obs.id, { depthMm: Math.round(m * 1000) });
                            }}
                            className="w-full px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] border border-slate-200 rounded bg-white"
                          />
                        </label>
                      </>
                    )}

                    {obs.kind === 'wall' && (
                      <label className="space-y-0.5 col-span-2">
                        <span className="text-[10px] text-slate-500 block">Độ dày tường (mm)</span>
                        <input
                          type="number"
                          step="50"
                          min="80"
                          max="2000"
                          value={obs.thicknessMm ?? 280}
                          onChange={(e) => {
                            const mm = Number(e.target.value);
                            if (mm >= 50) updateObstacleField(obs.id, { thicknessMm: Math.round(mm) });
                          }}
                          className="w-full px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] border border-slate-200 rounded bg-white"
                        />
                      </label>
                    )}

                    {(obs.kind === 'tree' || obs.kind === 'pole') && (
                      <label className="space-y-0.5 col-span-2">
                        <span className="text-[10px] text-slate-500 block">
                          Độ to / Đường kính (m)
                        </span>
                        <input
                          type="number"
                          step="0.2"
                          min="0.2"
                          max="20"
                          value={Number((((obs.radiusMm ?? 1000) * 2) / 1000).toFixed(2))}
                          onChange={(e) => {
                            const diamM = Number(e.target.value);
                            if (diamM > 0) {
                              updateObstacleField(obs.id, {
                                radiusMm: Math.round((diamM * 1000) / 2),
                              });
                            }
                          }}
                          className="w-full px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] border border-slate-200 rounded bg-white"
                        />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
