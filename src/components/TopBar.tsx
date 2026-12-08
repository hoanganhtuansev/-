import React from 'react';
import {
  Play,
  Pause,
  FilePlus2,
  Download,
  FileText,
  Layers,
  Box,
  Columns2,
} from 'lucide-react';
import type { ViewMode } from '../types/kiseki';

interface TopBarProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  onCreateBlankCanvas: () => void;
  onExportPdf: () => void;
  onExportDxf: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  isPlaying,
  onTogglePlay,
  onCreateBlankCanvas,
  onExportPdf,
  onExportDxf,
  viewMode,
  onChangeViewMode,
}) => {
  return (
    <header className="h-13 shrink-0 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 z-20">
      {/* Zone 1: Single-line brand wordmark */}
      <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          AI Kiseki-zu Pro
        </span>
      </div>

      {/* Zone 2: View Mode Switcher + Blank New & Export Actions */}
      <div className="flex items-center gap-4 min-w-0">
        <div
          role="group"
          aria-label="Chế độ hiển thị 2D và 3D"
          className="inline-flex items-center bg-slate-100 border border-slate-200 rounded-md p-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeViewMode('2d')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === '2d'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>2D CAD</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('3d')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === '3d'
                ? 'bg-white text-sky-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Box className="w-3.5 h-3.5" aria-hidden="true" />
            <span>3D Thực tế</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('split')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              viewMode === 'split'
                ? 'bg-white text-sky-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>2D + 3D</span>
          </button>
        </div>

        <nav
          aria-label="Workspace Actions"
          className="hidden md:flex items-center gap-5 text-xs font-medium text-slate-600"
        >
          <button
            type="button"
            onClick={onCreateBlankCanvas}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
            <span>新規白紙 / Bản vẽ trắng</span>
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>PDF出力 / Xuất PDF</span>
          </button>
          <button
            type="button"
            onClick={onExportDxf}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>DXF出力 / Xuất DXF</span>
          </button>
        </nav>
      </div>

      {/* Zone 3: Single primary action button */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
        >
          {isPlaying ? (
            <>
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              <span>一時停止 / Tạm dừng</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Chạy thử / 再生</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
