import React from 'react';
import { VEHICLE_PRESETS, type VehicleSpecs, type VehicleType } from '../types/kiseki';

interface VehicleSpecsTabProps {
  specs: VehicleSpecs;
  onChangeSpecs: (next: VehicleSpecs) => void;
}

interface DimensionFieldProps {
  id: string;
  labelJp: string;
  labelVi: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
}

const DimensionField: React.FC<DimensionFieldProps> = ({
  id,
  labelJp,
  labelVi,
  value,
  min = 0,
  max = 35000,
  step = 50,
  unit = 'mm',
  onChange,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-b-0">
      <label htmlFor={id} className="text-xs leading-tight text-slate-700 flex-1 min-w-0">
        <span className="font-medium text-slate-900 block truncate">{labelJp}</span>
        <span className="text-[11px] text-slate-500 block truncate">{labelVi}</span>
      </label>
      <div className="flex items-center gap-1.5 shrink-0">
        <input
          id={id}
          type="number"
          value={Number.isFinite(value) ? value : 0}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (!Number.isNaN(parsed)) {
              onChange(parsed);
            }
          }}
          className="w-24 px-2 py-1 text-right text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900 focus:outline-none focus:border-sky-600 focus:bg-white"
        />
        <span className="text-[11px] font-mono text-slate-400 w-6">{unit}</span>
      </div>
    </div>
  );
};

export const VehicleSpecsTab: React.FC<VehicleSpecsTabProps> = ({ specs, onChangeSpecs }) => {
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
        couplerOffset: specs.couplerOffset || 450,
        trailerLength: 9200,
        trailerWidth: 2490,
        kingpinToRear: 6700,
        trailerFrontOverhang: 1200,
        trailerAxleCount: 2,
      });
    } else {
      onChangeSpecs({
        ...specs,
        vehicleType: nextType,
      });
    }
  };

  const totalLengthMm =
    specs.vehicleType === 'rigid'
      ? specs.tractorFrontOverhang + specs.tractorWheelbase + specs.tractorRearOverhang
      : specs.tractorFrontOverhang +
        specs.tractorWheelbase +
        specs.couplerOffset -
        specs.trailerFrontOverhang +
        specs.trailerLength;

  return (
    <div className="p-4 space-y-5">
      {/* Preset Selector */}
      <section aria-labelledby="preset-heading">
        <div className="flex items-baseline justify-between mb-2">
          <h2 id="preset-heading" className="text-xs font-semibold text-slate-900">
            車種プリセット / Mẫu xe tiêu chuẩn
          </h2>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            全長 ~{(totalLengthMm / 1000).toFixed(2)}m
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {VEHICLE_PRESETS.map((preset) => {
            const active = specs.id === preset.id;
            const shortJp =
              preset.id === 'preset-4t'
                ? '4tトラック (標準)'
                : preset.id === 'preset-10t'
                ? '10tトラック (大型)'
                : preset.id === 'preset-20ft'
                ? '20ftトレーラー (2軸)'
                : '35t低床16輪 (4軸)';
            const shortVi =
              preset.id === 'preset-4t'
                ? 'Xe tải 4 tấn'
                : preset.id === 'preset-10t'
                ? 'Xe tải 10 tấn'
                : preset.id === 'preset-20ft'
                ? 'Đầu kéo 20ft'
                : 'Sàn thấp 35 tấn';
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeSpecs({ ...preset })}
                className={`text-left p-2 rounded border text-xs transition-colors cursor-pointer ${
                  active
                    ? 'border-sky-600 bg-sky-50/70 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="font-semibold truncate">{shortJp}</div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">{shortVi}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Schematic Diagram SVG */}
      <section className="border border-slate-200 rounded bg-slate-50 p-2.5">
        <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
          <span>車両寸法模式図 / Sơ đồ kích thước</span>
          <span className="font-mono tabular-nums text-slate-700">
            R_min: {specs.minTurnRadius.toLocaleString()} mm
          </span>
        </div>
        <svg viewBox="0 0 320 74" className="w-full h-16" aria-hidden="true">
          {/* Centerline */}
          <line x1="8" y1="36" x2="312" y2="36" stroke="#cbd5e1" strokeDasharray="4 3" strokeWidth="1" />
          {/* Tractor body */}
          <rect
            x="22"
            y="18"
            width={specs.vehicleType === 'tractor-trailer' ? 88 : 220}
            height="36"
            rx="3"
            fill="#e0f2fe"
            stroke="#0284c7"
            strokeWidth="1.5"
          />
          {/* Cab windshield */}
          <rect x="28" y="21" width="12" height="30" rx="1.5" fill="#bae6fd" stroke="#0284c7" strokeWidth="1" />
          {/* Tractor wheels */}
          <rect x="40" y="14" width="14" height="4" fill="#1e293b" rx="1" />
          <rect x="40" y="54" width="14" height="4" fill="#1e293b" rx="1" />
          <rect
            x={specs.vehicleType === 'tractor-trailer' ? 84 : 185}
            y="14"
            width="16"
            height="4"
            fill="#1e293b"
            rx="1"
          />
          <rect
            x={specs.vehicleType === 'tractor-trailer' ? 84 : 185}
            y="54"
            width="16"
            height="4"
            fill="#1e293b"
            rx="1"
          />

          {specs.vehicleType === 'tractor-trailer' && (
            <>
              {/* Trailer body */}
              <rect
                x="78"
                y="15"
                width="216"
                height="42"
                rx="2"
                fill="#fee2e2"
                fillOpacity="0.45"
                stroke="#dc2626"
                strokeWidth="1.5"
              />
              {/* Kingpin */}
              <circle cx="96" cy="36" r="3.5" fill="#dc2626" />
              {/* Trailer rear axles */}
              <rect x="238" y="11" width="14" height="4" fill="#1e293b" rx="1" />
              <rect x="238" y="57" width="14" height="4" fill="#1e293b" rx="1" />
              <rect x="256" y="11" width="14" height="4" fill="#1e293b" rx="1" />
              <rect x="256" y="57" width="14" height="4" fill="#1e293b" rx="1" />
              {/* Dimension labels */}
              <text x="58" y="70" fontSize="9" fill="#0369a1" fontFamily="JetBrains Mono, monospace">
                L1:{specs.tractorWheelbase}
              </text>
              <text x="165" y="70" fontSize="9" fill="#b91c1c" fontFamily="JetBrains Mono, monospace">
                L2:{specs.trailerLength}
              </text>
            </>
          )}
          {specs.vehicleType === 'rigid' && (
            <text x="105" y="70" fontSize="9" fill="#0369a1" fontFamily="JetBrains Mono, monospace">
              L1:{specs.tractorWheelbase} / W:{specs.tractorWidth}
            </text>
          )}
        </svg>
      </section>

      {/* Vehicle Structure Type Toggle */}
      <section>
        <div className="text-xs font-semibold text-slate-900 mb-1.5">
          車両タイプ / Loại kết cấu xe
        </div>
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => handleVehicleTypeChange('rigid')}
            className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              specs.vehicleType === 'rigid'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            単車 / Xe tải liền
          </button>
          <button
            type="button"
            onClick={() => handleVehicleTypeChange('tractor-trailer')}
            className={`py-1.5 px-2 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              specs.vehicleType === 'tractor-trailer'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            トレーラー / Đầu kéo
          </button>
        </div>
      </section>

      {/* Tractor / Rigid Truck Specs */}
      <section>
        <h3 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200 mb-1">
          {specs.vehicleType === 'rigid'
            ? '車両諸元 (単車) / Thông số xe tải'
            : 'トラクタ諸元 / Thông số đầu kéo (Tractor)'}
        </h3>
        <div>
          <DimensionField
            id="spec-l1"
            labelJp="ホイールベース (L1)"
            labelVi="Chiều dài cơ sở"
            value={specs.tractorWheelbase}
            min={1500}
            max={12000}
            onChange={(v) => updateField('tractorWheelbase', v)}
          />
          <DimensionField
            id="spec-w1"
            labelJp="全幅 (W1)"
            labelVi="Chiều rộng đầu kéo"
            value={specs.tractorWidth}
            min={1500}
            max={4500}
            onChange={(v) => updateField('tractorWidth', v)}
          />
          <DimensionField
            id="spec-foh1"
            labelJp="フロントオーバーハング"
            labelVi="Phần nhô đầu (FOH1)"
            value={specs.tractorFrontOverhang}
            min={300}
            max={4000}
            onChange={(v) => updateField('tractorFrontOverhang', v)}
          />
          <DimensionField
            id="spec-roh1"
            labelJp="リアオーバーハング"
            labelVi="Phần nhô đuôi (ROH1)"
            value={specs.tractorRearOverhang}
            min={300}
            max={5000}
            onChange={(v) => updateField('tractorRearOverhang', v)}
          />
          {specs.vehicleType === 'tractor-trailer' && (
            <DimensionField
              id="spec-coupler"
              labelJp="カプラオフセット"
              labelVi="Độ lệch mâm kéo (Fifth wheel)"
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
            value={specs.minTurnRadius}
            min={3000}
            max={18000}
            onChange={(v) => updateField('minTurnRadius', v)}
          />
        </div>
      </section>

      {/* Trailer Specs */}
      {specs.vehicleType === 'tractor-trailer' && (
        <section>
          <h3 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200 mb-1">
            トレーラー諸元 / Thông số Rơ-moóc (Trailer)
          </h3>
          <div>
            <DimensionField
              id="spec-l2"
              labelJp="トレーラー全長 (L2)"
              labelVi="Chiều dài tổng rơ-moóc"
              value={specs.trailerLength}
              min={3000}
              max={28000}
              onChange={(v) => updateField('trailerLength', v)}
            />
            <DimensionField
              id="spec-w2"
              labelJp="トレーラー全幅 (W2)"
              labelVi="Chiều rộng rơ-moóc"
              value={specs.trailerWidth}
              min={1500}
              max={5000}
              onChange={(v) => updateField('trailerWidth', v)}
            />
            <DimensionField
              id="spec-kingpin-rear"
              labelJp="キングピン〜後軸中心"
              labelVi="Khoảng cách Kingpin - tâm trục sau"
              value={specs.kingpinToRear}
              min={2000}
              max={22000}
              onChange={(v) => updateField('kingpinToRear', v)}
            />
            <DimensionField
              id="spec-foh2"
              labelJp="前部オーバーハング"
              labelVi="Phần nhô trước Kingpin (Cổ ngỗng)"
              value={specs.trailerFrontOverhang}
              min={0}
              max={5000}
              onChange={(v) => updateField('trailerFrontOverhang', v)}
            />
            <DimensionField
              id="spec-axles"
              labelJp="後軸数"
              labelVi="Số trục sau rơ-moóc"
              value={specs.trailerAxleCount}
              min={1}
              max={6}
              step={1}
              unit="軸"
              onChange={(v) => updateField('trailerAxleCount', Math.max(1, Math.min(6, Math.round(v))))}
            />
          </div>
        </section>
      )}
    </div>
  );
};
