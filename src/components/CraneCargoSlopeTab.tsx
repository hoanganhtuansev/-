import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Upload,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Box,
  Construction,
  Mountain,
  Save,
  Wand2,
  Loader2,
} from 'lucide-react';
import {
  CARGO_PRESETS,
  VEHICLE_PRESETS,
  inferVehicleBodyStyle,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type OutriggerMode,
  type TerrainSlopeConfig,
  type VehicleSpecs,
} from '../types/kiseki';
import {
  checkCargoOnTrailer,
  checkSlopeGroundClearance,
  computeCraneLiftMetrics,
  getOutriggerSpanForMode,
  recommendCraneSetupForCargo,
} from '../core/cranePhysics';
import { useAppStore } from '../store/useAppStore';

interface CraneCargoSlopeTabProps {
  specs: VehicleSpecs;
  onSelectSpecs: (next: VehicleSpecs) => void;
  onSaveToLibrary: (vehicle: VehicleSpecs) => void;
  cargo: CargoPayloadSpec;
  onChangeCargo: (next: CargoPayloadSpec) => void;
  craneLift: CraneLiftConfig;
  onChangeCraneLift: (next: CraneLiftConfig) => void;
  terrainSlope: TerrainSlopeConfig;
  onChangeTerrainSlope: (next: TerrainSlopeConfig) => void;
}

const CompactNumberField: React.FC<{
  label: string;
  value: number;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
  onChange: (val: number) => void;
}> = ({ label, value, unit, step = 100, min, max, onChange }) => (
  <label className="flex flex-col gap-0.5">
    <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400 truncate">
      {label}
    </span>
    <div className="relative flex items-center">
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        className="w-full h-7 pl-2 pr-8 text-right font-mono text-[11px] tabular-nums bg-white dark:bg-[#111113] text-zinc-900 dark:text-zinc-100 border border-[#E4E4E7] dark:border-[#27272A] rounded focus:outline-none focus:border-[#2563EB]"
      />
      <span className="absolute right-2 text-[10px] font-mono text-zinc-400 dark:text-zinc-500 pointer-events-none select-none">
        {unit}
      </span>
    </div>
  </label>
);

export const CraneCargoSlopeTab: React.FC<CraneCargoSlopeTabProps> = ({
  specs,
  onSelectSpecs,
  onSaveToLibrary,
  cargo,
  onChangeCargo,
  craneLift,
  onChangeCraneLift,
  terrainSlope,
  onChangeTerrainSlope,
}) => {
  const { locale } = useAppStore();
  const isJa = locale === 'ja';

  const [openCargo, setOpenCargo] = useState(true);
  const [openCrane, setOpenCrane] = useState(true);
  const [openSlope, setOpenSlope] = useState(true);

  const [specPrompt, setSpecPrompt] = useState('');
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    mimeType: string;
    base64: string;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiRecommendations, setAiRecommendations] = useState<string[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isCraneVehicle = inferVehicleBodyStyle(specs) === 'crane';

  const cargoFit = useMemo(() => checkCargoOnTrailer(specs, cargo), [specs, cargo]);
  const liftMetrics = useMemo(
    () => computeCraneLiftMetrics(craneLift, cargo, specs),
    [craneLift, cargo, specs]
  );
  const slopeCheck = useMemo(
    () => checkSlopeGroundClearance(specs, terrainSlope),
    [specs, terrainSlope]
  );

  const cranePresets = useMemo(
    () => VEHICLE_PRESETS.filter((v) => v.bodyStyle === 'crane'),
    []
  );

  const handleSelectCranePreset = (preset: VehicleSpecs) => {
    onSelectSpecs({ ...preset });
    const is70t = preset.id.includes('70t') || preset.tractorWheelbase >= 4000;
    const maxSpan = is70t ? 7600 : 6600;
    onChangeCraneLift({
      ...craneLift,
      ratedCapacityTon: is70t ? 70 : 25,
      counterweightTon: is70t ? 13.8 : 4.8,
      outriggerMaxSpanMm: maxSpan,
      outriggerSpanMm: getOutriggerSpanForMode(maxSpan, craneLift.outriggerMode, preset.tractorWidth),
      boomMinLengthM: is70t ? 11.1 : 9.3,
      boomMaxLengthM: is70t ? 44.0 : 30.5,
    });
  };

  const handleAutoRecommend = () => {
    const activeCargo: CargoPayloadSpec = cargo.enabled ? cargo : { ...cargo, enabled: true };
    const rec = recommendCraneSetupForCargo(
      activeCargo,
      craneLift.targetRadiusM,
      craneLift.targetLiftHeightM,
      craneLift,
      specs
    );
    if (!cargo.enabled) {
      onChangeCargo(activeCargo);
    }
    const desiredId = rec.recommendedClassTon >= 50 ? 'preset-crane-70t' : 'preset-crane-25t';
    const match = VEHICLE_PRESETS.find((v) => v.id === desiredId);
    if (match) {
      onSelectSpecs({ ...match });
    }
    const maxSpan = rec.recommendedClassTon >= 100 ? 8000 : rec.recommendedClassTon >= 70 ? 7600 : rec.recommendedClassTon >= 50 ? 7200 : 6600;
    onChangeCraneLift({
      ...craneLift,
      workMode: true,
      attachCargoToHook: true,
      ratedCapacityTon: rec.recommendedClassTon,
      counterweightTon: rec.counterweightTon,
      outriggerMode: rec.outriggerMode,
      outriggerMaxSpanMm: maxSpan,
      outriggerSpanMm: rec.outriggerSpanMm,
      boomLengthM: rec.boomLengthM,
      boomAngleDeg: rec.boomAngleDeg,
      hookDropM: rec.hookDropM,
    });
    setAiMessage(isJa ? rec.reasonJa : rec.reasonVi);
    setAiRecommendations([]);
  };

  const handleSpecFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      setAttachedFile({
        name: file.name,
        mimeType: file.type || 'application/pdf',
        base64,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeCraneSpec = async () => {
    if (!specPrompt.trim() && !attachedFile) {
      setAiError(
        isJa
          ? '仕様書(PDF/画像)を添付するか、機種名・URLを入力してください。'
          : 'Hãy tải lên 仕様書 (PDF/ảnh) hoặc nhập tên dòng cẩu / URL.'
      );
      return;
    }
    setAiLoading(true);
    setAiError(null);
    setAiMessage(null);
    setAiRecommendations([]);

    try {
      const resp = await fetch('/api/ai/analyze-crane', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: specPrompt.trim(),
          fileData: attachedFile
            ? {
                mimeType: attachedFile.mimeType,
                base64: attachedFile.base64,
                fileName: attachedFile.name,
              }
            : undefined,
          cargo,
          targetRadiusM: craneLift.targetRadiusM,
          targetLiftHeightM: craneLift.targetLiftHeightM,
          locale,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }

      let nextCarrierWidth = specs.tractorWidth;
      if (data.specs) {
        const craneName = String(data.specs.name || 'AI Crane');
        nextCarrierWidth = Number(data.specs.tractorWidth) || 2750;
        const nextCrane: VehicleSpecs = {
          id: `custom-crane-${Date.now()}`,
          name: craneName,
          nameVi: craneName,
          vehicleType: 'rigid',
          bodyStyle: 'crane',
          tractorWheelbase: Number(data.specs.tractorWheelbase) || 3800,
          tractorWidth: nextCarrierWidth,
          tractorFrontOverhang: Number(data.specs.tractorFrontOverhang) || 4400,
          tractorRearOverhang: Number(data.specs.tractorRearOverhang) || 3600,
          couplerOffset: 0,
          minTurnRadius: Number(data.specs.minTurnRadius) || 5800,
          trailerLength: 0,
          trailerWidth: 0,
          kingpinToRear: 0,
          trailerFrontOverhang: 0,
          trailerAxleCount: 0,
        };
        onSelectSpecs(nextCrane);
        onSaveToLibrary(nextCrane);
      }

      if (data.craneSetup) {
        const cs = data.craneSetup;
        const mode: OutriggerMode =
          cs.outriggerMode === 'min' || cs.outriggerMode === 'mid' || cs.outriggerMode === 'full'
            ? cs.outriggerMode
            : 'full';
        const maxSpan = Number(cs.outriggerMaxSpanMm) || 7600;
        onChangeCraneLift({
          ...craneLift,
          workMode: true,
          attachCargoToHook: true,
          ratedCapacityTon: Number(cs.ratedCapacityTon) || 70,
          counterweightTon: Number(cs.counterweightTon) || 13.8,
          outriggerMode: mode,
          outriggerMaxSpanMm: maxSpan,
          outriggerSpanMm:
            Number(cs.outriggerSpanMm) || getOutriggerSpanForMode(maxSpan, mode, nextCarrierWidth),
          boomMinLengthM: Number(cs.boomMinLengthM) || 10.5,
          boomMaxLengthM: Number(cs.boomMaxLengthM) || 42.0,
          boomLengthM: Number(cs.boomLengthM) || 16.5,
          boomAngleDeg: Number(cs.boomAngleDeg) || 58,
          hookDropM: Number(cs.hookDropM) || 3.5,
        });
      }

      setAiMessage(String(data.summary || ''));
      if (Array.isArray(data.recommendations)) {
        setAiRecommendations(data.recommendations.map(String));
      }
      setAttachedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'AI error');
    } finally {
      setAiLoading(false);
    }
  };

  const liftStatus: 'ok' | 'caution' | 'overload' = !liftMetrics.isSafe
    ? 'overload'
    : liftMetrics.utilizationPct >= 80
    ? 'caution'
    : 'ok';

  return (
    <div className="space-y-2.5 text-xs">
      {/* SECTION 1: BESS / HEAVY CABINET CARGO CONFIGURATOR */}
      <div className="border border-[#E4E4E7] dark:border-[#27272A] rounded-md overflow-hidden bg-white/60 dark:bg-[#111113]/60">
        <button
          type="button"
          onClick={() => setOpenCargo((v) => !v)}
          className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Box className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isJa ? 'BESS・積載貨物 / 吊荷' : 'Tải trọng BESS / Tủ điện'}</span>
          </span>
          {openCargo ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        {openCargo && (
          <div className="p-2.5 pt-1.5 space-y-2.5 border-t border-[#E4E4E7] dark:border-[#27272A]">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-[11px] text-zinc-700 dark:text-zinc-300">
                {isJa ? 'トレーラー積載・クレーン吊荷を表示' : 'Gắn BESS/Tủ lên rơ-moóc & móc cẩu'}
              </span>
              <input
                type="checkbox"
                checked={cargo.enabled}
                onChange={(e) => onChangeCargo({ ...cargo, enabled: e.target.checked })}
                className="accent-[#2563EB] w-3.5 h-3.5 cursor-pointer"
              />
            </label>

            <div className="grid grid-cols-2 gap-1">
              {CARGO_PRESETS.map((preset) => {
                const active = cargo.enabled && cargo.name === preset.name;
                return (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() =>
                      onChangeCargo({
                        enabled: true,
                        kind: preset.kind,
                        name: preset.name,
                        nameVi: preset.nameVi,
                        lengthMm: preset.lengthMm,
                        widthMm: preset.widthMm,
                        heightMm: preset.heightMm,
                        weightTon: preset.weightTon,
                        offsetFromCenterMm: 0,
                      })
                    }
                    className={`px-2 py-1.5 rounded text-left border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white dark:bg-[#18181B] text-zinc-700 dark:text-zinc-300 border-[#E4E4E7] dark:border-[#27272A] hover:border-[#2563EB]/60'
                    }`}
                  >
                    <div className="text-[10px] font-semibold truncate">
                      {isJa ? preset.name : preset.nameVi}
                    </div>
                    <div
                      className={`text-[9px] font-mono tabular-nums ${
                        active ? 'text-blue-100' : 'text-zinc-400'
                      }`}
                    >
                      {(preset.lengthMm / 1000).toFixed(1)}×{(preset.widthMm / 1000).toFixed(1)}m •{' '}
                      {preset.weightTon}t
                    </div>
                  </button>
                );
              })}
            </div>

            {cargo.enabled && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <CompactNumberField
                    label={isJa ? '長さ L' : 'Dài L'}
                    value={cargo.lengthMm}
                    unit="mm"
                    min={500}
                    max={14000}
                    onChange={(v) => onChangeCargo({ ...cargo, lengthMm: v })}
                  />
                  <CompactNumberField
                    label={isJa ? '幅 W' : 'Rộng W'}
                    value={cargo.widthMm}
                    unit="mm"
                    min={500}
                    max={4500}
                    onChange={(v) => onChangeCargo({ ...cargo, widthMm: v })}
                  />
                  <CompactNumberField
                    label={isJa ? '高さ H' : 'Cao H'}
                    value={cargo.heightMm}
                    unit="mm"
                    min={500}
                    max={4500}
                    onChange={(v) => onChangeCargo({ ...cargo, heightMm: v })}
                  />
                  <CompactNumberField
                    label={isJa ? '質量' : 'Khối lượng'}
                    value={cargo.weightTon}
                    unit="t"
                    step={0.5}
                    min={0.2}
                    max={120}
                    onChange={(v) => onChangeCargo({ ...cargo, weightTon: v })}
                  />
                </div>

                {!isCraneVehicle && (
                  <div
                    className={`p-2 rounded border text-[10px] space-y-1 ${
                      !cargoFit.isOverweightWarning
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <div className="flex items-center justify-between font-medium">
                      <span>
                        {cargoFit.fitsLength && cargoFit.fitsWidth
                          ? isJa
                            ? '積載寸法 OK'
                            : 'Kích thước thùng xe OK'
                          : isJa
                          ? '荷台寸法超過'
                          : 'Vượt kích thước sàn xe'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {cargoFit.axleLoadTon.toFixed(1)} t/{isJa ? '軸' : 'trục'}
                      </span>
                    </div>
                    <div className="text-[9px] opacity-85 font-mono tabular-nums">
                      {isJa ? '有効荷台' : 'Sàn khả dụng'}:{' '}
                      {(cargoFit.availableDeckLenMm / 1000).toFixed(2)}m ×{' '}
                      {(cargoFit.availableDeckWidthMm / 1000).toFixed(2)}m • GVW{' '}
                      {cargoFit.estimatedTotalGvwTon.toFixed(1)}t
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* SECTION 2: MOBILE CRANE OPS + AI SPEC SHEET (仕様書) DESIGNER */}
      <div className="border border-[#E4E4E7] dark:border-[#27272A] rounded-md overflow-hidden bg-white/60 dark:bg-[#111113]/60">
        <button
          type="button"
          onClick={() => setOpenCrane((v) => !v)}
          className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Construction className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isJa ? 'クレーン揚重・AI仕様書' : 'Cẩu thao tác & AI 仕様書'}</span>
          </span>
          {openCrane ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        {openCrane && (
          <div className="p-2.5 pt-1.5 space-y-2.5 border-t border-[#E4E4E7] dark:border-[#27272A]">
            <div className="grid grid-cols-2 gap-1">
              {cranePresets.map((preset) => {
                const active = specs.id === preset.id;
                const shortLabel = preset.id.includes('70t')
                  ? isJa
                    ? '70t ラフター'
                    : 'Cẩu 70t (BESS)'
                  : isJa
                  ? '25t ラフター'
                  : 'Cẩu 25t';
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectCranePreset(preset)}
                    className={`px-2 py-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white dark:bg-[#18181B] text-zinc-700 dark:text-zinc-300 border-[#E4E4E7] dark:border-[#27272A] hover:border-[#2563EB]/60'
                    }`}
                  >
                    {shortLabel}
                  </button>
                );
              })}
            </div>

            {/* Travel Mode vs Outrigger Lifting Mode */}
            <div className="grid grid-cols-2 p-0.5 bg-zinc-200/70 dark:bg-[#18181B] rounded border border-[#E4E4E7] dark:border-[#27272A]">
              <button
                type="button"
                onClick={() => onChangeCraneLift({ ...craneLift, workMode: false })}
                className={`py-1 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  !craneLift.workMode
                    ? 'bg-[#2563EB] text-white'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {isJa ? '搬入・走行' : 'Di chuyển vào/ra'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isCraneVehicle && cranePresets[1]) {
                    handleSelectCranePreset(cranePresets[1]);
                  }
                  onChangeCraneLift({ ...craneLift, workMode: true });
                }}
                className={`py-1 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                  craneLift.workMode
                    ? 'bg-[#2563EB] text-white'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {isJa ? '張出・揚重作業' : 'Ra chân & Cẩu tải'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <CompactNumberField
                label={isJa ? '目標作業半径' : 'Bán kính cẩu'}
                value={craneLift.targetRadiusM}
                unit="m"
                step={0.5}
                min={3}
                max={35}
                onChange={(v) => onChangeCraneLift({ ...craneLift, targetRadiusM: v })}
              />
              <CompactNumberField
                label={isJa ? '目標揚程' : 'Độ cao nâng'}
                value={craneLift.targetLiftHeightM}
                unit="m"
                step={0.5}
                min={1}
                max={32}
                onChange={(v) => onChangeCraneLift({ ...craneLift, targetLiftHeightM: v })}
              />
            </div>

            <button
              type="button"
              onClick={handleAutoRecommend}
              className="w-full h-7 inline-flex items-center justify-center gap-1.5 rounded bg-[#2563EB] hover:bg-blue-700 text-white text-[11px] font-medium transition-colors cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>
                {isJa ? '吊荷から最適クレーン自動提案' : 'Tự động đề xuất chân, cần & góc'}
              </span>
            </button>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-zinc-500 dark:text-zinc-400">
                <span>{isJa ? 'アウトリガー張出幅' : 'Độ mở chân chống'}</span>
                <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                  {(craneLift.outriggerSpanMm / 1000).toFixed(2)} m
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'min', label: isJa ? '最小' : 'Hẹp' },
                    { id: 'mid', label: isJa ? '中間' : 'Trung' },
                    { id: 'full', label: isJa ? '最大' : 'Toàn phần' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      onChangeCraneLift({
                        ...craneLift,
                        workMode: true,
                        outriggerMode: m.id,
                        outriggerSpanMm: getOutriggerSpanForMode(
                          craneLift.outriggerMaxSpanMm,
                          m.id,
                          specs.tractorWidth
                        ),
                      })
                    }
                    className={`py-1 rounded text-[10px] font-medium border cursor-pointer ${
                      craneLift.outriggerMode === m.id
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white dark:bg-[#18181B] text-zinc-600 dark:text-zinc-300 border-[#E4E4E7] dark:border-[#27272A]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-0.5">
              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px]">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {isJa ? 'ブーム長さ' : 'Chiều dài cần (Boom)'}
                  </span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {craneLift.boomLengthM.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={craneLift.boomMinLengthM}
                  max={craneLift.boomMaxLengthM}
                  step={0.5}
                  value={craneLift.boomLengthM}
                  onChange={(e) =>
                    onChangeCraneLift({
                      ...craneLift,
                      workMode: true,
                      boomLengthM: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2563EB] h-1.5 cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px]">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {isJa ? 'ブーム起伏角' : 'Góc nâng cần'}
                  </span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {craneLift.boomAngleDeg.toFixed(0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={18}
                  max={80}
                  step={1}
                  value={craneLift.boomAngleDeg}
                  onChange={(e) =>
                    onChangeCraneLift({
                      ...craneLift,
                      workMode: true,
                      boomAngleDeg: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2563EB] h-1.5 cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px]">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {isJa ? '旋回角度 (Slew)' : 'Góc xoay toa cẩu'}
                  </span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {craneLift.slewAngleDeg >= 0 ? '+' : ''}
                    {craneLift.slewAngleDeg.toFixed(0)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={craneLift.slewAngleDeg}
                  onChange={(e) =>
                    onChangeCraneLift({
                      ...craneLift,
                      workMode: true,
                      slewAngleDeg: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2563EB] h-1.5 cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[10px]">
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {isJa ? 'フック巻下げ長' : 'Chiều dài cáp móc'}
                  </span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {craneLift.hookDropM.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={1.2}
                  max={14}
                  step={0.2}
                  value={craneLift.hookDropM}
                  onChange={(e) =>
                    onChangeCraneLift({
                      ...craneLift,
                      workMode: true,
                      hookDropM: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2563EB] h-1.5 cursor-pointer"
                />
              </label>
            </div>

            {/* Live Engineering Load Chart & Ground Bearing Telemetry */}
            <div
              className={`p-2 rounded border space-y-1.5 ${
                liftStatus === 'overload'
                  ? 'bg-red-500/10 border-red-500/40'
                  : liftStatus === 'caution'
                  ? 'bg-amber-500/10 border-amber-500/40'
                  : 'bg-zinc-100/80 dark:bg-[#18181B] border-[#E4E4E7] dark:border-[#27272A]'
              }`}
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold inline-flex items-center gap-1 text-zinc-800 dark:text-zinc-100">
                  {liftStatus === 'overload' ? (
                    <AlertTriangle className="w-3 h-3 text-red-500" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                  )}
                  <span>
                    {liftStatus === 'overload'
                      ? isJa
                        ? '定格超過 (危険)'
                        : 'Quá tải (Nguy hiểm)'
                      : liftStatus === 'caution'
                      ? isJa
                        ? '負荷注意 (>80%)'
                        : 'Tải cao (>80%)'
                      : isJa
                      ? '揚重負荷 OK'
                      : 'Tải trọng cẩu an toàn'}
                  </span>
                </span>
                <span className="font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {liftMetrics.utilizationPct}%
                </span>
              </div>

              <div className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    liftStatus === 'overload'
                      ? 'bg-red-500'
                      : liftStatus === 'caution'
                      ? 'bg-amber-500'
                      : 'bg-[#2563EB]'
                  }`}
                  style={{ width: `${Math.min(100, liftMetrics.utilizationPct)}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                <div>
                  {isJa ? '作業半径' : 'Bán kính'}: {liftMetrics.workingRadiusM.toFixed(1)}m
                </div>
                <div>
                  {isJa ? '先端高' : 'Đỉnh cần'}: {liftMetrics.boomTipHeightM.toFixed(1)}m
                </div>
                <div>
                  {isJa ? '総吊荷' : 'Tổng tải'}: {liftMetrics.totalSuspendedTon.toFixed(1)}t
                </div>
                <div>
                  {isJa ? '定格' : 'Định mức'}: {liftMetrics.ratedLoadTon.toFixed(1)}t
                </div>
                <div className="col-span-2 text-[9px] text-zinc-500 dark:text-zinc-400">
                  {isJa ? '接地圧' : 'Áp lực đất'}: {liftMetrics.groundPressureKpa} kN/m² •{' '}
                  {liftMetrics.requiredSteelPlateMm}
                </div>
              </div>
            </div>

            {/* AI Crane Spec Sheet (仕様書) Analyzer & Save to Library */}
            <div className="pt-1.5 border-t border-[#E4E4E7] dark:border-[#27272A] space-y-1.5">
              <div className="text-[10px] font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#2563EB]" />
                <span>{isJa ? 'AIクレーン仕様書解析 & 保存' : 'AI phân tích 仕様書 & Lưu mẫu'}</span>
              </div>
              <textarea
                rows={2}
                value={specPrompt}
                onChange={(e) => setSpecPrompt(e.target.value)}
                placeholder={
                  isJa
                    ? '例: タダノ GR-700N 仕様書URL または型式・諸元を入力...'
                    : 'VD: Tadano GR-700N, Kato SR-500L, dán URL hoặc thông số...'
                }
                className="w-full p-1.5 text-[11px] bg-white dark:bg-[#111113] text-zinc-900 dark:text-zinc-100 border border-[#E4E4E7] dark:border-[#27272A] rounded resize-none focus:outline-none focus:border-[#2563EB]"
              />
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={handleSpecFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 h-7 px-2 inline-flex items-center justify-center gap-1 rounded border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#18181B] hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[10px] text-zinc-700 dark:text-zinc-300 cursor-pointer truncate"
                >
                  <Upload className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {attachedFile ? attachedFile.name : isJa ? '仕様書 PDF/画像' : 'Tải 仕様書'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleAnalyzeCraneSpec}
                  className="h-7 px-2.5 inline-flex items-center gap-1 rounded bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-[10px] font-medium cursor-pointer shrink-0"
                >
                  {aiLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  <span>{isJa ? '解析・保存' : 'AI Thiết kế'}</span>
                </button>
              </div>

              {aiError && (
                <div className="p-1.5 rounded bg-red-500/10 border border-red-500/30 text-[10px] text-red-600 dark:text-red-400">
                  {aiError}
                </div>
              )}
              {aiMessage && (
                <div className="p-2 rounded bg-[#2563EB]/10 border border-[#2563EB]/30 text-[10px] text-zinc-800 dark:text-zinc-200 space-y-1">
                  <div className="font-medium leading-snug">{aiMessage}</div>
                  {aiRecommendations.length > 0 && (
                    <ul className="list-disc pl-3.5 space-y-0.5 text-[9.5px] text-zinc-600 dark:text-zinc-300">
                      {aiRecommendations.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 3: TERRAIN SLOPE / INCLINED SITE DESIGNER */}
      <div className="border border-[#E4E4E7] dark:border-[#27272A] rounded-md overflow-hidden bg-white/60 dark:bg-[#111113]/60">
        <button
          type="button"
          onClick={() => setOpenSlope((v) => !v)}
          className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Mountain className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isJa ? '勾配・傾斜設計 (3Dスロープ)' : 'Địa hình nghiêng / Độ dốc'}</span>
          </span>
          {openSlope ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        {openSlope && (
          <div className="p-2.5 pt-1.5 space-y-2 border-t border-[#E4E4E7] dark:border-[#27272A]">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-[11px] text-zinc-700 dark:text-zinc-300">
                {isJa ? '傾斜地形・スロープを有効化' : 'Bật mặt bằng nghiêng / dốc'}
              </span>
              <input
                type="checkbox"
                checked={terrainSlope.enabled}
                onChange={(e) =>
                  onChangeTerrainSlope({ ...terrainSlope, enabled: e.target.checked })
                }
                className="accent-[#2563EB] w-3.5 h-3.5 cursor-pointer"
              />
            </label>

            {terrainSlope.enabled && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <CompactNumberField
                    label={isJa ? '縦断勾配' : 'Độ dốc dọc'}
                    value={terrainSlope.gradePercent}
                    unit="%"
                    step={0.5}
                    min={-15}
                    max={15}
                    onChange={(v) => onChangeTerrainSlope({ ...terrainSlope, gradePercent: v })}
                  />
                  <CompactNumberField
                    label={isJa ? '横断勾配' : 'Dốc ngang'}
                    value={terrainSlope.crossSlopePercent}
                    unit="%"
                    step={0.5}
                    min={-8}
                    max={8}
                    onChange={(v) =>
                      onChangeTerrainSlope({ ...terrainSlope, crossSlopePercent: v })
                    }
                  />
                  <CompactNumberField
                    label={isJa ? '上り方向角' : 'Hướng dốc'}
                    value={terrainSlope.directionDeg}
                    unit="°"
                    step={15}
                    min={0}
                    max={360}
                    onChange={(v) => onChangeTerrainSlope({ ...terrainSlope, directionDeg: v })}
                  />
                  <CompactNumberField
                    label={isJa ? 'スロープ長' : 'Chiều dài dốc'}
                    value={Math.round(terrainSlope.rampLengthMm / 1000)}
                    unit="m"
                    step={2}
                    min={0}
                    max={80}
                    onChange={(v) =>
                      onChangeTerrainSlope({ ...terrainSlope, rampLengthMm: v * 1000 })
                    }
                  />
                </div>

                <label className="block space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {isJa ? 'スロープ開始位置' : 'Vị trí bắt đầu dốc'}
                    </span>
                    <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                      {(terrainSlope.rampStartMm / 1000).toFixed(0)} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-25}
                    max={25}
                    step={1}
                    value={Math.round(terrainSlope.rampStartMm / 1000)}
                    onChange={(e) =>
                      onChangeTerrainSlope({
                        ...terrainSlope,
                        rampStartMm: Number(e.target.value) * 1000,
                      })
                    }
                    className="w-full accent-[#2563EB] h-1.5 cursor-pointer"
                  />
                </label>

                <div
                  className={`p-2 rounded border text-[10px] space-y-0.5 ${
                    !slopeCheck.isSafe
                      ? 'bg-red-500/10 border-red-500/40 text-red-700 dark:text-red-300'
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {slopeCheck.isSafe
                        ? isJa
                          ? 'スロープ通過クリアランス OK'
                          : 'Khoảng sáng gầm qua dốc OK'
                        : isJa
                        ? '腹擦り・接地危険!'
                        : 'Cảnh báo cạ gầm / cản!'}
                    </span>
                    <span className="font-mono tabular-nums">{slopeCheck.bellyClearanceMm} mm</span>
                  </div>
                  {(slopeCheck.warningJa || slopeCheck.warningVi) && (
                    <div className="text-[9.5px] leading-snug">
                      {isJa ? slopeCheck.warningJa : slopeCheck.warningVi}
                    </div>
                  )}
                  <div className="text-[9px] font-mono tabular-nums opacity-85">
                    {isJa ? '勾配角' : 'Góc dốc'}: {slopeCheck.gradeDeg}° •{' '}
                    {isJa ? '前/後余裕' : 'Mũi/Đuôi'}: {slopeCheck.frontClearanceMm}/
                    {slopeCheck.rearClearanceMm}mm
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
