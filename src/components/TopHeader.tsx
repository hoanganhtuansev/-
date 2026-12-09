import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  ChevronDown,
  FilePlus2,
  FileCode2,
  FileText,
  Download,
  FolderOpen,
  Save,
  Trash2,
  RotateCcw,
  Layers,
  Box,
  Columns2,
  Globe,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useAppStore, usePlayback } from '../store/useAppStore';
import type { ViewMode } from '../types/kiseki';

const HeaderPlayButton: React.FC = () => {
  const { t } = useAppStore();
  const { isPlaying, togglePlay } = usePlayback();
  return (
    <button
      type="button"
      onClick={togglePlay}
      className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
    >
      {isPlaying ? (
        <>
          <Pause className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t.header.pauseSimulation}</span>
        </>
      ) : (
        <>
          <Play className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t.header.runSimulation}</span>
        </>
      )}
    </button>
  );
};

interface TopHeaderProps {
  onCreateBlankCanvas: () => void;
  onTriggerImportCad: () => void;
  onTriggerImportPdfImage: () => void;
  onExportDxf: () => void;
  onExportPdf: () => void;
  onResetSample: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = React.memo(({
  onCreateBlankCanvas,
  onTriggerImportCad,
  onTriggerImportPdfImage,
  onExportDxf,
  onExportPdf,
  onResetSample,
}) => {
  const {
    theme,
    toggleTheme,
    locale,
    setLocale,
    t,
    inspectorCollapsed,
    toggleInspectorCollapsed,
    viewMode,
    setViewMode,
    waypoints,
    clearRoute,
    exportProjectJsonFile,
    importProjectJsonFile,
  } = useAppStore();

  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!fileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fileMenuOpen]);

  const viewModes: Array<{ id: ViewMode; label: string; icon: React.ReactNode }> = [
    { id: '2d', label: t.header.view2d, icon: <Layers className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: '3d', label: t.header.view3d, icon: <Box className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'split', label: t.header.viewSplit, icon: <Columns2 className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'gmap', label: t.header.viewMaps, icon: <Globe className="w-3.5 h-3.5" aria-hidden="true" /> },
  ];

  const runMenuAction = (fn: () => void) => {
    setFileMenuOpen(false);
    fn();
  };

  return (
    <header className="h-11 shrink-0 bg-[#F4F5F7] dark:bg-[#18181B] border-b border-[#E4E4E7] dark:border-[#27272A] px-3 flex items-center justify-between gap-4 z-30 select-none">
      {/* Hidden Project JSON loader */}
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label={t.header.loadProject}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void importProjectJsonFile(f).catch((err) => {
              console.error('Failed to load project JSON:', err);
            });
          }
          e.target.value = '';
        }}
      />

      {/* Left Zone: Inspector Collapse + Brand Wordmark + File Dropdown */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleInspectorCollapsed}
          title={inspectorCollapsed ? t.header.expandInspector : t.header.collapseInspector}
          aria-label={inspectorCollapsed ? t.header.expandInspector : t.header.collapseInspector}
          className="w-7 h-7 inline-flex items-center justify-center rounded text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          {inspectorCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <span className="text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0 pr-1">
          {t.brand}
        </span>

        <div className="h-4 w-px bg-zinc-300 dark:bg-zinc-700" aria-hidden="true" />

        {/* File Dropdown Menu */}
        <div ref={menuRef} className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={fileMenuOpen}
            onClick={() => setFileMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              fileMenuOpen
                ? 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/80 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <span>{t.header.fileMenu}</span>
            <ChevronDown className="w-3 h-3 opacity-70" aria-hidden="true" />
          </button>

          {fileMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-56 rounded-md bg-white dark:bg-[#1F1F23] border border-[#E4E4E7] dark:border-[#2E2E33] shadow-lg py-1 text-xs text-zinc-800 dark:text-zinc-200 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onCreateBlankCanvas)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.newBlank}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onResetSample)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <RotateCcw className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.resetSample}</span>
              </button>

              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onTriggerImportCad)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <FileCode2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.importCad}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onTriggerImportPdfImage)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <FileText className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.importPdfImage}</span>
              </button>

              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onExportDxf)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <Download className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.exportDxf}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onExportPdf)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <FileText className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.exportPdf}</span>
              </button>

              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(exportProjectJsonFile)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <Save className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.saveProject}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => jsonInputRef.current?.click())}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer text-left"
              >
                <FolderOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t.header.loadProject}</span>
              </button>

              <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />

              <button
                type="button"
                role="menuitem"
                disabled={waypoints.length === 0}
                onClick={() => runMenuAction(clearRoute)}
                className="w-full px-3 py-1.5 flex items-center gap-2.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer text-left"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>{t.header.clearRoute}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center Zone: Viewport Mode Segmented Control */}
      <div
        role="group"
        aria-label="Viewport Mode"
        className="inline-flex items-center p-0.5 rounded-md bg-zinc-200/75 dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A] shrink-0"
      >
        {viewModes.map((m) => {
          const active = viewMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setViewMode(m.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>

      {/* Right Zone: Theme Toggle + JP|VI Language Toggle + Primary Simulation CTA */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? t.header.toggleLight : t.header.toggleDark}
          aria-label={theme === 'dark' ? t.header.toggleLight : t.header.toggleDark}
          className="w-7 h-7 inline-flex items-center justify-center rounded border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#1F1F23] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Moon className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

        <div
          role="group"
          aria-label="Language"
          className="inline-flex items-center p-0.5 rounded border border-[#E4E4E7] dark:border-[#27272A] bg-zinc-200/75 dark:bg-[#111113] text-[11px] font-semibold"
        >
          <button
            type="button"
            onClick={() => setLocale('ja')}
            className={`px-2 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
              locale === 'ja'
                ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            JP
          </button>
          <button
            type="button"
            onClick={() => setLocale('vi')}
            className={`px-2 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
              locale === 'vi'
                ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            VI
          </button>
        </div>

        <HeaderPlayButton />
      </div>
    </header>
  );
});
