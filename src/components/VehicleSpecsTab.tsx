import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  CornerUpRight,
  FileText,
  FolderHeart,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  VEHICLE_PRESETS,
  inferVehicleBodyStyle,
  type VehicleBodyStyle,
  type VehicleSpecs,
  type VehicleType,
} from '../types/kiseki';
import { createNewCustomVehicle, isCustomVehicleId } from '../utils/vehicleLibrary';
import type { HighlightDim } from './VehicleDimPopup';

export interface QuickTurnRequest {
  direction: 'right' | 'left';
  angleDeg: number;
  reverse: boolean;
}

interface VehicleSpecsTabProps {
  specs: VehicleSpecs;
  onChangeSpecs: (next: VehicleSpecs) => void;
  onGenerateQuickTurn?: (req: QuickTurnRequest) => void;
  customVehicles?: VehicleSpecs[];
  onSaveCustomVehicle?: (vehicle: VehicleSpecs) => VehicleSpecs;
  onDeleteCustomVehicle?: (id: string) => void;
  onActiveDimChange?: (dim: HighlightDim) => void;
}

interface DimensionFieldProps {
  id: string;
  labelJp: string;
  labelVi: string;
  dimKey: HighlightDim;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  highlighted: boolean;
  onHover: (dim: HighlightDim) => void;
  onFocusDim: (dim: HighlightDim) => void;
  onChange: (val: number) => void;
}

const DimensionField: React.FC<DimensionFieldProps> = ({
  id,
  labelJp,
  labelVi,
  dimKey,
  value,
  min = 0,
  max = 35000,
  step = 50,
  unit = 'mm',
  highlighted,
  onHover,
  onFocusDim,
  onChange,
}) => {
  return (
    <div
      onMouseEnter={() => onHover(dimKey)}
      onMouseLeave={() => onHover(null)}
      className={`flex items-center justify-between gap-1.5 py-1.5 px-1.5 -mx-1.5 rounded border-b border-zinc-100 dark:border-[#27272A] last:border-b-0 transition-colors ${
        highlighted ? 'bg-[#2563EB]/10 dark:bg-[#2563EB]/15' : ''
      }`}
    >
      <label htmlFor={id} className="text-xs leading-tight text-zinc-700 dark:text-zinc-300 flex-1 min-w-0">
        <span className={`font-medium block truncate ${highlighted ? 'text-[#2563EB] dark:text-blue-400' : 'text-zinc-900 dark:text-zinc-100'}`}>
          {labelJp}
        </span>
        <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block truncate">{labelVi}</span>
      </label>
      <div className="flex items-center gap-1 shrink-0">
        <input
          id={id}
          type="number"
          value={Number.isFinite(value) ? value : 0}
          min={min}
          max={max}
          step={step}
          onFocus={() => onFocusDim(dimKey)}
          onBlur={() => onFocusDim(null)}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (!Number.isNaN(parsed)) {
              onChange(parsed);
            }
          }}
          className={`w-20 px-2 py-1 text-right text-xs font-mono tabular-nums border rounded text-zinc-900 dark:text-zinc-100 focus:outline-none ${
            highlighted
              ? 'bg-white dark:bg-[#111113] border-[#2563EB] ring-1 ring-[#2563EB]/30'
              : 'bg-zinc-50 dark:bg-[#111113] border-zinc-200 dark:border-[#2E2E33] focus:bg-white dark:focus:bg-[#111113] focus:border-[#2563EB]'
          }`}
        />
        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 w-5 text-right">{unit}</span>
      </div>
    </div>
  );
};

/** Realistic industrial SVG vehicle side-profile illustrations */
export const VehicleSilhouetteSvg: React.FC<{
  style: VehicleBodyStyle;
  compact?: boolean;
  active?: boolean;
  isLargeCargo?: boolean;
}> = ({ style, compact = false, active = false, isLargeCargo = false }) => {
  const cls = compact ? 'w-14 h-7 shrink-0' : 'w-full h-10 mb-1.5';
  const cabMain = active ? '#0284c7' : '#334155';
  const cabLight = active ? '#38bdf8' : '#64748b';
  const glass = '#bae6fd';
  const tire = '#0f172a';
  const rim = '#cbd5e1';

  if (style === 'crane') {
    return (
      <svg viewBox="0 0 112 42" className={cls} aria-hidden="true">
        <line x1="3" y1="38" x2="109" y2="38" stroke="#cbd5e1" strokeWidth="1" />
        {/* Telescopic Boom extending forward (left) with hydraulic ram */}
        <polygon points="8,13 84,7 86,15 10,18" fill="#eab308" stroke="#854d0e" strokeWidth="1.2" />
        <line x1="26" y1="12" x2="27" y2="16.5" stroke="#854d0e" strokeWidth="0.9" />
        <line x1="48" y1="10" x2="49.5" y2="15.8" stroke="#854d0e" strokeWidth="0.9" />
        {/* Hook block & cable at front boom tip */}
        <line x1="11" y1="17" x2="11" y2="25" stroke="#334155" strokeWidth="1" />
        <rect x="8.5" y="24" width="5" height="5" rx="1" fill="#facc15" stroke="#1e293b" strokeWidth="0.9" />
        {/* Hydraulic lift cylinder */}
        <line x1="42" y1="16" x2="55" y2="25" stroke="#94a3b8" strokeWidth="2.2" />
        {/* Upper rotating cab & counterweight */}
        <path d="M52,15 L72,15 L72,27 L48,27 L48,19 Z" fill="#facc15" stroke="#854d0e" strokeWidth="1.2" />
        <polygon points="50,19 56,16.5 60,16.5 60,23 50,23" fill={glass} stroke="#0369a1" strokeWidth="0.8" />
        {/* Counterweight */}
        <rect x="72" y="16" width="26" height="11" rx="1.5" fill="#334155" stroke="#0f172a" strokeWidth="1.1" />
        <rect x="92" y="18" width="5" height="7" fill="#f59e0b" />
        {/* Carrier chassis + outrigger boxes */}
        <rect x="28" y="27" width="68" height="6" rx="1" fill="#1e293b" />
        <rect x="26" y="28" width="6" height="6" fill="#f59e0b" stroke="#0f172a" strokeWidth="0.8" />
        <rect x="92" y="28" width="6" height="6" fill="#f59e0b" stroke="#0f172a" strokeWidth="0.8" />
        {/* Large rough-terrain crane wheels */}
        {[42, 78].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="33" r="5.3" fill={tire} />
            <circle cx={cx} cy="33" r="2.4" fill="#eab308" />
            <circle cx={cx} cy="33" r="1" fill="#1e293b" />
          </g>
        ))}
      </svg>
    );
  }

  if (style === 'lowbed') {
    return (
      <svg viewBox="0 0 112 42" className={cls} aria-hidden="true">
        <line x1="3" y1="38" x2="109" y2="38" stroke="#cbd5e1" strokeWidth="1" />
        {/* Heavy Tractor Cab */}
        <path d="M9,15 L23,15 L23,31 L6,31 L6,21 Z" fill={cabMain} stroke="#0f172a" strokeWidth="1" />
        <polygon points="8,21 11,16.5 16,16.5 16,22.5 8,22.5" fill={glass} />
        <rect x="23" y="27" width="13" height="4" fill="#1e293b" />
        {/* Gooseneck + Lowbed Heavy Deck */}
        <path
          d="M25,21 L39,21 L44,28 L104,28 L104,32 L42,32 L37,25 L25,25 Z"
          fill="#dc2626"
          stroke="#7f1d1d"
          strokeWidth="1"
        />
        {/* Deck timber strips */}
        <line x1="45" y1="29.5" x2="101" y2="29.5" stroke="#fecaca" strokeWidth="1" strokeDasharray="4 2" />
        {/* Tractor wheels */}
        {[14, 30].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="33.5" r="4" fill={tire} />
            <circle cx={cx} cy="33.5" r="1.7" fill={rim} />
          </g>
        ))}
        {/* 4 Lowbed Rear Axles (16-wheel) */}
        {[75, 83, 91, 99].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="34.2" r="3.4" fill={tire} />
            <circle cx={cx} cy="34.2" r="1.4" fill={rim} />
          </g>
        ))}
      </svg>
    );
  }

  if (style === 'container') {
    return (
      <svg viewBox="0 0 112 42" className={cls} aria-hidden="true">
        <line x1="3" y1="38" x2="109" y2="38" stroke="#cbd5e1" strokeWidth="1" />
        {/* Tractor Cab + Fairing */}
        <path d="M10,14 L25,14 L25,31 L7,31 L7,21 Z" fill={cabMain} stroke="#0f172a" strokeWidth="1" />
        <polygon points="12,14 25,10 25,14" fill={cabLight} />
        <polygon points="9,21 12,16 17,16 17,22 9,22" fill={glass} />
        <rect x="25" y="27" width="14" height="4" fill="#1e293b" />
        {/* Corrugated Shipping Container */}
        <rect x="30" y="9" width="74" height="19" rx="1.2" fill="#f1f5f9" stroke="#334155" strokeWidth="1.1" />
        <rect x="30" y="18" width="74" height="2.8" fill="#0284c7" />
        {[40, 50, 60, 70, 80, 90].map((x) => (
          <line key={x} x1={x} y1="10" x2={x} y2="27" stroke="#cbd5e1" strokeWidth="0.7" />
        ))}
        <rect x="30" y="28" width="74" height="3" fill="#334155" />
        {/* Wheels */}
        {[16, 33, 84, 94].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="33.5" r="4" fill={tire} />
            <circle cx={cx} cy="33.5" r="1.7" fill={rim} />
          </g>
        ))}
      </svg>
    );
  }

  // Standard 4t / 10t Cargo Truck
  return (
    <svg viewBox="0 0 112 42" className={cls} aria-hidden="true">
      <line x1="3" y1="38" x2="109" y2="38" stroke="#cbd5e1" strokeWidth="1" />
      {/* Cab */}
      <path
        d={isLargeCargo ? 'M10,14 L25,14 L25,31 L7,31 L7,21 Z' : 'M15,16 L29,16 L29,31 L12,31 L12,22 Z'}
        fill={cabMain}
        stroke="#0f172a"
        strokeWidth="1"
      />
      <polygon
        points={isLargeCargo ? '9,21 12,16 17,16 17,22 9,22' : '14,22 17,18 22,18 22,23 14,23'}
        fill={glass}
      />
      {/* Wing / Box Cargo Bed */}
      <rect
        x={isLargeCargo ? 27 : 31}
        y={isLargeCargo ? 8 : 11}
        width={isLargeCargo ? 76 : 64}
        height={isLargeCargo ? 21 : 18}
        rx="1.5"
        fill="#f8fafc"
        stroke="#334155"
        strokeWidth="1.1"
      />
      <line
        x1={isLargeCargo ? 27 : 31}
        y1="23"
        x2={isLargeCargo ? 103 : 95}
        y2="23"
        stroke="#94a3b8"
        strokeWidth="0.9"
      />
      <rect x={isLargeCargo ? 25 : 29} y="29" width={isLargeCargo ? 78 : 66} height="2.8" fill="#1e293b" />
      {/* Wheels */}
      {(isLargeCargo ? [17, 74, 86] : [21, 76]).map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="33.5" r="4" fill={tire} />
          <circle cx={cx} cy="33.5" r="1.7" fill={rim} />
        </g>
      ))}
    </svg>
  );
};

function computeTotalLengthMm(v: VehicleSpecs): number {
  const isSemi = v.vehicleType === 'tractor-trailer';
  const L1 = Math.max(1200, v.tractorWheelbase);
  const FOH1 = Math.max(300, v.tractorFrontOverhang);
  const ROH1 = Math.max(300, v.tractorRearOverhang);
  if (!isSemi) return FOH1 + L1 + ROH1;
  const dc = v.couplerOffset;
  const L2 = Math.max(2500, v.trailerLength);
  const Lt = Math.max(1500, v.kingpinToRear);
  const FOH2 = Math.max(0, v.trailerFrontOverhang);
  const ROH2 = Math.max(200, L2 - FOH2 - Lt);
  return Math.max(FOH1 + L1 + ROH1, FOH1 + L1 - dc + Lt + ROH2);
}

export const VehicleSpecsTab: React.FC<VehicleSpecsTabProps> = ({
  specs,
  onChangeSpecs,
  onGenerateQuickTurn,
  customVehicles = [],
  onSaveCustomVehicle,
  onDeleteCustomVehicle,
  onActiveDimChange,
}) => {
  const [hoveredDim, setHoveredDim] = useState<HighlightDim>(null);
  const [focusedDim, setFocusedDim] = useState<HighlightDim>(null);
  const highlightDim = focusedDim ?? hoveredDim;

  // Progressive disclosure for "+ Tạo xe mới"
  const [creatorOpen, setCreatorOpen] = useState<boolean>(false);
  const [creatorMode, setCreatorMode] = useState<'none' | 'ai' | 'manual'>('none');

  // Inline AI Creator state (Datasheet file OR URL link OR text)
  const [aiUrl, setAiUrl] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiFile, setAiFile] = useState<{ fileName: string; mimeType: string; base64: string } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiFileRef = useRef<HTMLInputElement>(null);

  // Library editing / quick-turn accordions
  const [editingActiveMeta, setEditingActiveMeta] = useState<boolean>(false);
  const [quickTurnOpen, setQuickTurnOpen] = useState<boolean>(false);
  const [presetsOpen, setPresetsOpen] = useState<boolean>(customVehicles.length === 0);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Quick Turn state
  const [turnDir, setTurnDir] = useState<'right' | 'left'>('right');
  const [turnAngle, setTurnAngle] = useState<number>(90);
  const [turnReverse, setTurnReverse] = useState<boolean>(false);

  const isExistingSaved = customVehicles.some((v) => v.id === specs.id);
  const currentStyle = inferVehicleBodyStyle(specs);
  const totalLengthMm = computeTotalLengthMm(specs);

  const handleHoverDim = (dim: HighlightDim) => {
    setHoveredDim(dim);
    onActiveDimChange?.(focusedDim ?? dim);
  };

  const handleFocusDim = (dim: HighlightDim) => {
    setFocusedDim(dim);
    onActiveDimChange?.(dim ?? hoveredDim);
  };

  const flashNotice = (msg: string) => {
    setSaveNotice(msg);
    window.setTimeout(() => {
      setSaveNotice((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const handleSaveCurrent = (asNewCopy = false) => {
    if (!onSaveCustomVehicle) return;
    const payload: VehicleSpecs = asNewCopy
      ? {
          ...specs,
          id: `copy-${Date.now()}`,
          name: specs.name.includes('(コピー)') ? specs.name : `${specs.name} (コピー)`,
          nameVi: specs.nameVi.includes('(Bản sao)') ? specs.nameVi : `${specs.nameVi} (Bản sao)`,
        }
      : specs;
    const saved = onSaveCustomVehicle(payload);
    onChangeSpecs(saved);
    setEditingActiveMeta(false);
    setCreatorOpen(false);
    setCreatorMode('none');
    flashNotice(
      isExistingSaved && !asNewCopy
        ? 'Đã cập nhật thông số xe trong thư viện!'
        : 'Đã lưu xe mới vào thư viện!'
    );
  };

  const handlePickManualTemplate = (preset: VehicleSpecs) => {
    const draft = createNewCustomVehicle(preset);
    onChangeSpecs(draft);
    setEditingActiveMeta(true);
    flashNotice(`Đã khởi tạo mẫu "${preset.nameVi}" — chỉnh thông số bên dưới rồi bấm Lưu.`);
  };

  const handleAiFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validTypes = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (!validTypes.includes(file.type)) {
      setAiError('Chỉ hỗ trợ file ảnh PNG, JPG, WebP hoặc PDF (仕様書).');
      return;
    }
    setAiError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setAiFile({ fileName: file.name, mimeType: file.type, base64 });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAiGenerateVehicle = async () => {
    if (!aiUrl.trim() && !aiPrompt.trim() && !aiFile) {
      setAiError('Vui lòng tải datasheet (PDF/Ảnh), dán link URL hoặc nhập tên/kích thước xe.');
      return;
    }
    setAiError(null);
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/extract-specs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: aiPrompt.trim(),
          url: aiUrl.trim() || undefined,
          fileData: aiFile
            ? {
                mimeType: aiFile.mimeType,
                base64: aiFile.base64,
                fileName: aiFile.fileName,
              }
            : undefined,
          currentSpecs: specs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (!data.specs) {
        throw new Error('AI không trích xuất được thông số kích thước từ dữ liệu đầu vào.');
      }
      const ex = data.specs;
      const validStyles: VehicleBodyStyle[] = ['cargo', 'container', 'lowbed', 'crane'];
      const parsedStyle = validStyles.includes(ex.bodyStyle) ? (ex.bodyStyle as VehicleBodyStyle) : undefined;
      const built: VehicleSpecs = {
        id: `ai-${Date.now()}`,
        name: String(ex.name || 'AI 車両'),
        nameVi: String(ex.name || 'Xe tạo bằng AI'),
        vehicleType: ex.vehicleType === 'rigid' ? 'rigid' : 'tractor-trailer',
        bodyStyle: parsedStyle,
        tractorWheelbase: Number(ex.tractorWheelbase) || 3800,
        tractorWidth: Number(ex.tractorWidth) || 2490,
        tractorFrontOverhang: Number(ex.tractorFrontOverhang) || 1400,
        tractorRearOverhang: Number(ex.tractorRearOverhang) || 900,
        couplerOffset: Number(ex.couplerOffset) || 0,
        minTurnRadius: Number(ex.minTurnRadius) || 6500,
        trailerLength: Number(ex.trailerLength) || 0,
        trailerWidth: Number(ex.trailerWidth) || 0,
        kingpinToRear: Number(ex.kingpinToRear) || 0,
        trailerFrontOverhang: Number(ex.trailerFrontOverhang) || 0,
        trailerAxleCount: Number(ex.trailerAxleCount) || 0,
      };
      if (onSaveCustomVehicle) {
        const saved = onSaveCustomVehicle(built);
        onChangeSpecs(saved);
      } else {
        onChangeSpecs(built);
      }
      setAiUrl('');
      setAiPrompt('');
      setAiFile(null);
      setCreatorOpen(false);
      setCreatorMode('none');
      flashNotice(`AI đã tạo & lưu "${built.nameVi}" vào thư viện!`);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'Lỗi khi gọi AI phân tích thông số.');
    } finally {
      setAiLoading(false);
    }
  };

  const updateField = <K extends keyof VehicleSpecs>(key: K, val: VehicleSpecs[K]) => {
    onChangeSpecs({
      ...specs,
      [key]: val,
    });
  };

  const handleVehicleTypeChange = (nextType: VehicleType) => {
    if (nextType === 'tractor-trailer' && specs.trailerLength === 0) {
      onChangeSpecs({
        ...specs,
        vehicleType: nextType,
        bodyStyle: 'container',
        couplerOffset: specs.couplerOffset || 450,
        trailerLength: 9200,
        trailerWidth: 2490,
        kingpinToRear: 6700,
        trailerFrontOverhang: 1200,
        trailerAxleCount: 2,
      });
    } else if (nextType === 'rigid') {
      onChangeSpecs({
        ...specs,
        vehicleType: nextType,
        bodyStyle: currentStyle === 'crane' ? 'crane' : 'cargo',
      });
    } else {
      onChangeSpecs({
        ...specs,
        vehicleType: nextType,
      });
    }
  };

  const handleBodyStyleChange = (nextStyle: VehicleBodyStyle) => {
    if (nextStyle === 'crane') {
      onChangeSpecs({
        ...specs,
        vehicleType: 'rigid',
        bodyStyle: 'crane',
        tractorFrontOverhang: Math.max(specs.tractorFrontOverhang, 3800),
      });
    } else if (nextStyle === 'cargo') {
      onChangeSpecs({ ...specs, vehicleType: 'rigid', bodyStyle: 'cargo' });
    } else if (nextStyle === 'lowbed') {
      onChangeSpecs({
        ...specs,
        vehicleType: 'tractor-trailer',
        bodyStyle: 'lowbed',
        trailerLength: specs.trailerLength || 13800,
        trailerWidth: specs.trailerWidth || 2990,
        kingpinToRear: specs.kingpinToRear || 10200,
        trailerFrontOverhang: specs.trailerFrontOverhang || 1550,
        trailerAxleCount: Math.max(3, specs.trailerAxleCount || 4),
      });
    } else {
      onChangeSpecs({
        ...specs,
        vehicleType: 'tractor-trailer',
        bodyStyle: 'container',
        trailerLength: specs.trailerLength || 9200,
        trailerWidth: specs.trailerWidth || 2490,
        kingpinToRear: specs.kingpinToRear || 6700,
        trailerFrontOverhang: specs.trailerFrontOverhang || 1200,
        trailerAxleCount: specs.trailerAxleCount || 2,
      });
    }
  };

  return (
    <div className="p-3.5 space-y-3.5">
      {/* =====================================================================
          REGION 1 (TOP): DANH SÁCH THƯ VIỆN XE ĐÃ TẠO
         ===================================================================== */}
      <section
        aria-labelledby="library-heading"
        className="border border-zinc-200 dark:border-[#27272A] rounded-lg bg-white dark:bg-[#1F1F23] overflow-hidden"
      >
        <div className="px-3 py-2 bg-zinc-50 dark:bg-[#18181B] border-b border-zinc-200 dark:border-[#27272A] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderHeart className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
            <h2 id="library-heading" className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              車両ライブラリ / Thư viện xe ({customVehicles.length})
            </h2>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#2563EB] dark:text-blue-400 font-semibold shrink-0">
            {(totalLengthMm / 1000).toFixed(2)}m
          </span>
        </div>

        {/* User's Saved Custom Vehicles */}
        <div className="p-2 space-y-1.5">
          {customVehicles.length > 0 ? (
            <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
              {customVehicles.map((v) => {
                const active = specs.id === v.id;
                const vStyle = inferVehicleBodyStyle(v);
                const vTotalMm = computeTotalLengthMm(v);
                const vWidthMm =
                  v.vehicleType === 'tractor-trailer'
                    ? Math.max(v.tractorWidth, v.trailerWidth || v.tractorWidth)
                    : v.tractorWidth;
                return (
                  <div
                    key={v.id}
                    className={`flex items-center gap-2 p-1.5 rounded-md border text-xs transition-colors ${
                      active
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-zinc-900 dark:text-zinc-100'
                        : 'border-zinc-200 dark:border-[#2E2E33] bg-white dark:bg-[#18181B] text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onChangeSpecs({ ...v })}
                      className="flex-1 flex items-center gap-2 text-left min-w-0 cursor-pointer"
                    >
                      <VehicleSilhouetteSvg
                        style={vStyle}
                        compact
                        active={active}
                        isLargeCargo={v.tractorWheelbase >= 5000}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[11px] text-zinc-900 dark:text-zinc-100 truncate">
                          {v.nameVi || v.name}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                          L{(vTotalMm / 1000).toFixed(1)}m × W{(vWidthMm / 1000).toFixed(2)}m • R
                          {v.minTurnRadius}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="Chỉnh sửa xe / 編集"
                        aria-label={`Chỉnh sửa ${v.nameVi || v.name}`}
                        onClick={() => {
                          onChangeSpecs({ ...v });
                          setEditingActiveMeta(true);
                        }}
                        className="p-1 text-zinc-500 dark:text-zinc-400 hover:text-[#2563EB] hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                      </button>
                      {onDeleteCustomVehicle && (
                        <button
                          type="button"
                          title="Xóa khỏi thư viện / 削除"
                          aria-label={`Xóa ${v.nameVi || v.name}`}
                          onClick={() => {
                            onDeleteCustomVehicle(v.id);
                            if (specs.id === v.id) {
                              onChangeSpecs({ ...VEHICLE_PRESETS[2] });
                            }
                          }}
                          className="p-1 text-zinc-400 hover:text-red-500 hover:bg-red-500/10 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-2 px-2 text-center text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
              Chưa có xe riêng nào được lưu. Ấn <strong className="text-zinc-700 dark:text-zinc-200">+ Tạo xe mới</strong> bên dưới để tạo bằng AI hoặc thủ công.
            </div>
          )}

          {/* Collapsible Standard Built-in Fleet Presets */}
          <div className="pt-1 border-t border-zinc-100 dark:border-[#27272A]">
            <button
              type="button"
              onClick={() => setPresetsOpen((o) => !o)}
              className="w-full flex items-center justify-between py-1 px-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              <span>Xe mẫu tiêu chuẩn / 標準車種 ({VEHICLE_PRESETS.length})</span>
              {presetsOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
              )}
            </button>
            {presetsOpen && (
              <div className="mt-1 space-y-1">
                {VEHICLE_PRESETS.map((preset) => {
                  const active = specs.id === preset.id;
                  const pStyle = inferVehicleBodyStyle(preset);
                  const pLen = computeTotalLengthMm(preset);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        onChangeSpecs({ ...preset });
                        setEditingActiveMeta(false);
                      }}
                      className={`w-full flex items-center gap-2 p-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#2563EB] bg-[#2563EB]/10 text-zinc-900 dark:text-zinc-100'
                          : 'border-zinc-200/80 dark:border-[#2E2E33] bg-white dark:bg-[#18181B] text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                      }`}
                    >
                      <VehicleSilhouetteSvg
                        style={pStyle}
                        compact
                        active={active}
                        isLargeCargo={preset.id === 'preset-10t'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {preset.nameVi}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                          {preset.name} • L{(pLen / 1000).toFixed(1)}m
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          REGION 2: TẠO XE MỚI (PROGRESSIVE DISCLOSURE -> AI HOẶC THỦ CÔNG)
         ===================================================================== */}
      <section aria-label="Tạo xe mới" className="space-y-2">
        <button
          type="button"
          onClick={() => {
            setCreatorOpen((prev) => {
              const next = !prev;
              if (!next) setCreatorMode('none');
              return next;
            });
          }}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
            creatorOpen
              ? 'bg-zinc-900 dark:bg-zinc-800 text-white border-zinc-800 dark:border-zinc-700'
              : 'bg-white dark:bg-[#1F1F23] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-[#2E2E33]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            <span>Tạo xe mới / 新規車両作成</span>
          </span>
          {creatorOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>

        {creatorOpen && (
          <div className="border border-zinc-200 dark:border-[#27272A] rounded-lg bg-zinc-50 dark:bg-[#1F1F23] p-2.5 space-y-2.5">
            {/* Step 1: Choose AI vs Manual */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCreatorMode('ai')}
                className={`p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                  creatorMode === 'ai'
                    ? 'border-sky-600 bg-white ring-1 ring-sky-200 text-slate-900'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-xs text-sky-700">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Tạo bằng AI</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                  Nhập datasheet (仕様書) hoặc dán link URL
                </div>
              </button>

              <button
                type="button"
                onClick={() => setCreatorMode('manual')}
                className={`p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                  creatorMode === 'manual'
                    ? 'border-sky-600 bg-white ring-1 ring-sky-200 text-slate-900'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-xs text-slate-900">
                  <Wrench className="w-3.5 h-3.5 shrink-0 text-slate-700" aria-hidden="true" />
                  <span>Tạo thủ công</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                  Chọn loại xe (tải, đầu kéo, クレーン...)
                </div>
              </button>
            </div>

            {/* Option A: AI Creator (Datasheet PDF/Image + URL Link + Prompt) */}
            {creatorMode === 'ai' && (
              <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
                <input
                  ref={aiFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={handleAiFilePick}
                  className="hidden"
                  aria-label="Tải lên datasheet thông số xe"
                />
                <button
                  type="button"
                  onClick={() => aiFileRef.current?.click()}
                  className="w-full py-2 px-2.5 border border-dashed border-slate-300 hover:border-sky-600 rounded bg-slate-50 hover:bg-sky-50/40 flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-700 hover:text-sky-700 transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Tải datasheet PDF / Ảnh (仕様書・車検証)</span>
                </button>

                {aiFile && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 bg-sky-50 border border-sky-200 rounded text-[11px]">
                    <span className="inline-flex items-center gap-1.5 truncate text-slate-800 font-medium">
                      <FileText className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                      <span className="truncate">{aiFile.fileName}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setAiFile(null)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Bỏ tệp"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="relative">
                  <Link2
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="url"
                    value={aiUrl}
                    onChange={(e) => setAiUrl(e.target.value)}
                    placeholder="Dán link thông số xe (https://...)"
                    aria-label="Link thông số xe"
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 focus:bg-white border border-slate-200 focus:border-sky-600 rounded text-slate-900 focus:outline-none"
                  />
                </div>

                <textarea
                  rows={2}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Hoặc mô tả nhanh (vd: Xe cẩu Tadano GR-250N 25 tấn, dài 11.15m, R_min 5.3m)..."
                  aria-label="Mô tả thông số xe cho AI"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 focus:bg-white border border-slate-200 focus:border-sky-600 rounded text-slate-900 focus:outline-none resize-none"
                />

                {aiError && (
                  <div className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{aiError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleAiGenerateVehicle}
                  className="w-full py-2 px-3 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white text-xs font-semibold rounded inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {aiLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>AI đang đọc thông số...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>AI tự động tạo & lưu vào thư viện</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Option B: Manual Vehicle Class Cards (incl. Crane クレーン) */}
            {creatorMode === 'manual' && (
              <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
                <div className="text-[11px] font-semibold text-slate-800">
                  Chọn loại xe cơ sở / 車種タイプを選択:
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {VEHICLE_PRESETS.map((preset) => {
                    const pStyle = inferVehicleBodyStyle(preset);
                    const isCrane = pStyle === 'crane';
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handlePickManualTemplate(preset)}
                        className={`text-left p-2 rounded-md border transition-colors cursor-pointer ${
                          isCrane
                            ? 'col-span-2 border-amber-300 bg-amber-50/50 hover:bg-amber-50 hover:border-amber-400'
                            : 'border-slate-200 bg-white hover:border-sky-400 hover:bg-sky-50/40'
                        }`}
                      >
                        <VehicleSilhouetteSvg
                          style={pStyle}
                          isLargeCargo={preset.id === 'preset-10t'}
                          active={isCrane}
                        />
                        <div className="font-semibold text-[11px] text-slate-900 truncate">
                          {preset.nameVi}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{preset.name}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {saveNotice && (
        <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-medium text-emerald-800">
          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{saveNotice}</span>
        </div>
      )}

      {/* =====================================================================
          REGION 3: ACTIVE VEHICLE SPECS & SAVE BAR
         ===================================================================== */}
      <section className="border border-zinc-200 dark:border-[#27272A] rounded-lg bg-white dark:bg-[#1F1F23] p-3 space-y-3">
        {/* Active Vehicle Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-100 dark:border-[#27272A]">
          <div className="flex items-center gap-2 min-w-0">
            <VehicleSilhouetteSvg
              style={currentStyle}
              compact
              active
              isLargeCargo={specs.tractorWheelbase >= 5000}
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                {specs.nameVi || specs.name}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                R_min {specs.minTurnRadius.toLocaleString()}mm • {(totalLengthMm / 1000).toFixed(2)}m
              </div>
            </div>
          </div>
          {onSaveCustomVehicle && (
            <button
              type="button"
              onClick={() => {
                if (!editingActiveMeta && !isCustomVehicleId(specs.id)) {
                  setEditingActiveMeta(true);
                } else {
                  handleSaveCurrent(false);
                }
              }}
              className="inline-flex items-center gap-1 px-2 py-1 border border-zinc-200 dark:border-[#3F3F46] bg-zinc-50 dark:bg-[#18181B] hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-[11px] font-semibold rounded transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              {isExistingSaved ? <Save className="w-3 h-3" /> : <BookmarkPlus className="w-3 h-3" />}
              <span>{isExistingSaved ? 'Lưu sửa' : 'Lưu xe'}</span>
            </button>
          )}
        </div>

        {/* Editable Name & Style (visible when creating/editing custom vehicle) */}
        {(editingActiveMeta || isCustomVehicleId(specs.id)) && (
          <div className="space-y-2 pb-2 border-b border-zinc-100 dark:border-[#27272A]">
            <div>
              <label htmlFor="custom-vehicle-name" className="text-[10px] font-medium text-zinc-600 dark:text-zinc-400 block mb-1">
                Tên xe trong thư viện / 車両名
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="custom-vehicle-name"
                  type="text"
                  value={specs.nameVi}
                  onChange={(e) => {
                    const val = e.target.value;
                    onChangeSpecs({ ...specs, nameVi: val, name: val });
                  }}
                  placeholder="Vd: Xe cẩu 25t Tadano công trường A..."
                  className="flex-1 px-2 py-1 text-xs bg-zinc-50 dark:bg-[#111113] focus:bg-white dark:focus:bg-[#111113] border border-zinc-300 dark:border-[#3F3F46] rounded text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#2563EB]"
                />
                {isExistingSaved && onSaveCustomVehicle && (
                  <button
                    type="button"
                    onClick={() => handleSaveCurrent(true)}
                    title="Lưu thành bản sao mới"
                    className="px-2 py-1 bg-white dark:bg-[#18181B] hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-300 dark:border-[#3F3F46] text-zinc-700 dark:text-zinc-300 text-[11px] font-medium rounded cursor-pointer shrink-0"
                  >
                    + Bản sao
                  </button>
                )}
              </div>
            </div>

            {/* Body Appearance Class */}
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'cargo', label: 'Xe tải' },
                  { id: 'container', label: 'Đầu kéo' },
                  { id: 'lowbed', label: 'Sàn thấp' },
                  { id: 'crane', label: 'クレーン' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleBodyStyleChange(item.id)}
                  className={`py-1 px-1 text-[10px] font-medium rounded border transition-colors cursor-pointer truncate ${
                    currentStyle === item.id
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-zinc-50 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-[#2E2E33] hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Compact Structure Type Toggle */}
        <div className="grid grid-cols-2 gap-1 p-0.5 bg-zinc-100 dark:bg-[#111113] border border-zinc-200 dark:border-[#27272A] rounded-md">
          <button
            type="button"
            onClick={() => handleVehicleTypeChange('rigid')}
            className={`py-1 px-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer truncate ${
              specs.vehicleType === 'rigid'
                ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            単車 / Xe liền
          </button>
          <button
            type="button"
            onClick={() => handleVehicleTypeChange('tractor-trailer')}
            className={`py-1 px-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer truncate ${
              specs.vehicleType === 'tractor-trailer'
                ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-2xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            トレーラー / Đầu kéo
          </button>
        </div>

        {/* Tractor / Rigid / Crane Dimensions */}
        <div>
          <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-zinc-100 dark:border-[#27272A]">
            <h3 className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 truncate">
              {currentStyle === 'crane'
                ? 'クレーン諸元 / Thông số Xe cẩu'
                : specs.vehicleType === 'rigid'
                ? '車両諸元 (単車) / Xe tải'
                : 'トラクタ諸元 / Đầu kéo'}
            </h3>
            <span className="text-[10px] text-[#2563EB] dark:text-blue-400 font-medium shrink-0">
              Hover xem hình
            </span>
          </div>
          <DimensionField
            id="spec-l1"
            labelJp="ホイールベース (L1)"
            labelVi="Chiều dài cơ sở"
            dimKey="L1"
            highlighted={highlightDim === 'L1'}
            onHover={handleHoverDim}
            onFocusDim={handleFocusDim}
            value={specs.tractorWheelbase}
            min={1500}
            max={12000}
            onChange={(v) => updateField('tractorWheelbase', v)}
          />
          <DimensionField
            id="spec-w1"
            labelJp="全幅 (W1)"
            labelVi={currentStyle === 'crane' ? 'Chiều rộng xe cẩu' : 'Chiều rộng đầu kéo'}
            dimKey="W1"
            highlighted={highlightDim === 'W1'}
            onHover={handleHoverDim}
            onFocusDim={handleFocusDim}
            value={specs.tractorWidth}
            min={1500}
            max={4500}
            onChange={(v) => updateField('tractorWidth', v)}
          />
          <DimensionField
            id="spec-foh1"
            labelJp={currentStyle === 'crane' ? 'フロント・ブーム張出' : 'フロントオーバーハング'}
            labelVi={currentStyle === 'crane' ? 'Nhô đầu + mũi cần cẩu (FOH1)' : 'Phần nhô đầu (FOH1)'}
            dimKey="FOH1"
            highlighted={highlightDim === 'FOH1'}
            onHover={handleHoverDim}
            onFocusDim={handleFocusDim}
            value={specs.tractorFrontOverhang}
            min={300}
            max={7500}
            onChange={(v) => updateField('tractorFrontOverhang', v)}
          />
          <DimensionField
            id="spec-roh1"
            labelJp={currentStyle === 'crane' ? 'リア・カウンタウェイト' : 'リアオーバーハング'}
            labelVi={currentStyle === 'crane' ? 'Nhô đuôi + đối trọng (ROH1)' : 'Phần nhô đuôi (ROH1)'}
            dimKey="ROH1"
            highlighted={highlightDim === 'ROH1'}
            onHover={handleHoverDim}
            onFocusDim={handleFocusDim}
            value={specs.tractorRearOverhang}
            min={300}
            max={6000}
            onChange={(v) => updateField('tractorRearOverhang', v)}
          />
          {specs.vehicleType === 'tractor-trailer' && (
            <DimensionField
              id="spec-coupler"
              labelJp="カプラオフセット"
              labelVi="Độ lệch mâm kéo (Kingpin)"
              dimKey="dc"
              highlighted={highlightDim === 'dc'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.couplerOffset}
              min={-1500}
              max={2000}
              onChange={(v) => updateField('couplerOffset', v)}
            />
          )}
          <DimensionField
            id="spec-rmin"
            labelJp="最小回転半径 (R_min)"
            labelVi="Bán kính quay tối thiểu"
            dimKey="Rmin"
            highlighted={highlightDim === 'Rmin'}
            onHover={handleHoverDim}
            onFocusDim={handleFocusDim}
            value={specs.minTurnRadius}
            min={3000}
            max={18000}
            onChange={(v) => updateField('minTurnRadius', v)}
          />
        </div>

        {/* Trailer Specs */}
        {specs.vehicleType === 'tractor-trailer' && (
          <div className="pt-1 border-t border-zinc-100 dark:border-[#27272A]">
            <h3 className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 pb-1 mb-1 border-b border-zinc-100 dark:border-[#27272A]">
              トレーラー諸元 / Rơ-moóc (Trailer)
            </h3>
            <DimensionField
              id="spec-l2"
              labelJp="トレーラー全長 (L2)"
              labelVi="Chiều dài tổng rơ-moóc"
              dimKey="L2"
              highlighted={highlightDim === 'L2'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.trailerLength}
              min={3000}
              max={28000}
              onChange={(v) => updateField('trailerLength', v)}
            />
            <DimensionField
              id="spec-w2"
              labelJp="トレーラー全幅 (W2)"
              labelVi="Chiều rộng rơ-moóc"
              dimKey="W2"
              highlighted={highlightDim === 'W2'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.trailerWidth}
              min={1500}
              max={5000}
              onChange={(v) => updateField('trailerWidth', v)}
            />
            <DimensionField
              id="spec-kingpin-rear"
              labelJp="キングピン〜後軸中心"
              labelVi="Khoảng cách Kingpin - tâm trục sau"
              dimKey="Lt"
              highlighted={highlightDim === 'Lt'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.kingpinToRear}
              min={2000}
              max={22000}
              onChange={(v) => updateField('kingpinToRear', v)}
            />
            <DimensionField
              id="spec-foh2"
              labelJp="前部オーバーハング"
              labelVi="Phần nhô trước Kingpin (Cổ ngỗng)"
              dimKey="FOH2"
              highlighted={highlightDim === 'FOH2'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.trailerFrontOverhang}
              min={0}
              max={5000}
              onChange={(v) => updateField('trailerFrontOverhang', v)}
            />
            <DimensionField
              id="spec-axles"
              labelJp="後軸数"
              labelVi="Số trục sau rơ-moóc"
              dimKey="axles"
              highlighted={highlightDim === 'axles'}
              onHover={handleHoverDim}
              onFocusDim={handleFocusDim}
              value={specs.trailerAxleCount}
              min={1}
              max={6}
              step={1}
              unit="軸"
              onChange={(v) => updateField('trailerAxleCount', Math.max(1, Math.min(6, Math.round(v))))}
            />
          </div>
        )}
      </section>

      {/* Collapsible Quick JASO / APS-JK Single-Turn Generator */}
      {onGenerateQuickTurn && (
        <section className="border border-zinc-200 dark:border-[#27272A] rounded-lg bg-white dark:bg-[#1F1F23] overflow-hidden">
          <button
            type="button"
            onClick={() => setQuickTurnOpen((o) => !o)}
            className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#18181B] hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between text-xs font-semibold text-zinc-800 dark:text-zinc-200 cursor-pointer"
          >
            <span className="truncate">旋回作図 / Quỹ đạo chuẩn (APS-JK)</span>
            {quickTurnOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            )}
          </button>
          {quickTurnOpen && (
            <div className="p-2.5 space-y-2 border-t border-slate-200">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTurnDir('right')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded border cursor-pointer ${
                    turnDir === 'right'
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <CornerUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>右旋回 / Rẽ phải</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTurnDir('left')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded border cursor-pointer ${
                    turnDir === 'left'
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <CornerUpLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>左旋回 / Rẽ trái</span>
                </button>
              </div>
              <div className="flex items-center gap-1">
                {[30, 60, 90, 120].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => setTurnAngle(deg)}
                    className={`flex-1 py-1 text-xs font-mono font-semibold rounded border cursor-pointer ${
                      turnAngle === deg
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex p-0.5 bg-slate-100 border border-slate-200 rounded">
                  <button
                    type="button"
                    onClick={() => setTurnReverse(false)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      !turnReverse ? 'bg-emerald-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    前進
                  </button>
                  <button
                    type="button"
                    onClick={() => setTurnReverse(true)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      turnReverse ? 'bg-orange-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    後退
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onGenerateQuickTurn({
                      direction: turnDir,
                      angleDeg: turnAngle,
                      reverse: turnReverse,
                    })
                  }
                  className="flex-1 py-1.5 px-2.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded transition-colors cursor-pointer"
                >
                  軌跡図作図 / Tạo quỹ đạo
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
