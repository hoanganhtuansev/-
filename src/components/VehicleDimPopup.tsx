import React from 'react';
import type { VehicleSpecs } from '../types/kiseki';

export type HighlightDim =
  | null
  | 'L1'
  | 'W1'
  | 'FOH1'
  | 'ROH1'
  | 'dc'
  | 'Rmin'
  | 'L2'
  | 'W2'
  | 'Lt'
  | 'FOH2'
  | 'axles';

interface DimMeta {
  code: string;
  labelJp: string;
  labelVi: string;
  hintVi: string;
  getValue: (specs: VehicleSpecs) => string;
}

const DIM_META: Record<Exclude<HighlightDim, null>, DimMeta> = {
  L1: {
    code: 'L1',
    labelJp: 'ホイールベース (軸距)',
    labelVi: 'Chiều dài cơ sở đầu kéo (Tâm trục trước → trục sau)',
    hintVi: 'Ảnh hưởng trực tiếp đến góc đánh lái tối đa và độ rộng đường vòng cua của đầu kéo.',
    getValue: (s) => `${s.tractorWheelbase.toLocaleString()} mm`,
  },
  W1: {
    code: 'W1',
    labelJp: 'トラクタ全幅',
    labelVi: 'Chiều rộng tổng thể đầu kéo / thân xe',
    hintVi: 'Xác định bề rộng dải quét thân xe đầu kéo khi đi thẳng và vào cua.',
    getValue: (s) => `${s.tractorWidth.toLocaleString()} mm`,
  },
  FOH1: {
    code: 'FOH1',
    labelJp: 'フロントオーバーハング',
    labelVi: 'Phần nhô đầu xe (Cản trước → tâm trục trước)',
    hintVi: 'Quyết định biên độ văng góc ngoài phía trước (外輪差・前部張出し) khi đánh lái gắt.',
    getValue: (s) => `${s.tractorFrontOverhang.toLocaleString()} mm`,
  },
  ROH1: {
    code: 'ROH1',
    labelJp: 'リアオーバーハング',
    labelVi: 'Phần nhô đuôi xe (Tâm trục sau → cản sau)',
    hintVi: 'Với xe tải liền (単車), phần này càng dài thì đuôi xe văng ngang (テールスイング) càng lớn.',
    getValue: (s) => `${s.tractorRearOverhang.toLocaleString()} mm`,
  },
  dc: {
    code: 'dc',
    labelJp: 'カプラオフセット',
    labelVi: 'Độ lệch mâm kéo Kingpin (Trước tâm trục sau đầu kéo)',
    hintVi: 'Giá trị dương nghĩa là chốt Kingpin nằm phía trước trục sau đầu kéo (giúp phân bổ tải trọng).',
    getValue: (s) => `${s.couplerOffset.toLocaleString()} mm`,
  },
  Rmin: {
    code: 'Rmin',
    labelJp: '最小回転半径 (最外輪)',
    labelVi: 'Bán kính quay vòng tối thiểu (tính theo bánh trước ngoài)',
    hintVi: 'Giới hạn đánh lái vật lý trong 仕様書. Nếu quỹ đạo gắt hơn R_min, hệ thống sẽ cảnh báo đỏ.',
    getValue: (s) => `${s.minTurnRadius.toLocaleString()} mm`,
  },
  L2: {
    code: 'L2',
    labelJp: 'トレーラー全長',
    labelVi: 'Chiều dài tổng thể sơ-mi rơ-moóc (Từ đầu đến đuôi sàn)',
    hintVi: 'Tự động tính phần nhô đuôi rơ-moóc: ROH2 = L2 − FOH2 − Lt.',
    getValue: (s) => `${s.trailerLength.toLocaleString()} mm`,
  },
  W2: {
    code: 'W2',
    labelJp: 'トレーラー全幅',
    labelVi: 'Chiều rộng tổng thể rơ-moóc (bao gồm sàn hoặc hàng hóa)',
    hintVi: 'Quyết định bề rộng chiếm dụng đường (所要占有幅) khi lùi qua cổng hẹp.',
    getValue: (s) => `${s.trailerWidth.toLocaleString()} mm`,
  },
  Lt: {
    code: 'Lt',
    labelJp: 'キングピン〜後軸中心距離',
    labelVi: 'Khoảng cách chốt Kingpin đến tâm cụm trục sau rơ-moóc',
    hintVi: 'Thông số quan trọng nhất: Lt càng lớn thì bánh sau cắt góc vào trong (内輪差) càng mạnh.',
    getValue: (s) => `${s.kingpinToRear.toLocaleString()} mm`,
  },
  FOH2: {
    code: 'FOH2',
    labelJp: 'トレーラー前部オーバーハング',
    labelVi: 'Phần nhô cổ ngỗng phía trước chốt Kingpin',
    hintVi: 'Quyết định vùng quét cổ ngỗng (đường nét đứt màu vàng cam) khi bẻ góc gập lớn.',
    getValue: (s) => `${s.trailerFrontOverhang.toLocaleString()} mm`,
  },
  axles: {
    code: '軸数',
    labelJp: 'トレーラー後軸数',
    labelVi: 'Số lượng trục bánh sau của rơ-moóc',
    hintVi: 'Hiển thị trực quan cụm bánh xe trên cả bản vẽ 2D và mô hình 3D (vd: 4 trục = 16 bánh).',
    getValue: (s) => `${s.trailerAxleCount} 軸 (${s.trailerAxleCount} trục)`,
  },
};

interface VehicleDimPopupProps {
  specs: VehicleSpecs;
  activeDim: HighlightDim;
}

export const VehicleDimPopup: React.FC<VehicleDimPopupProps> = ({ specs, activeDim }) => {
  if (!activeDim) return null;

  const meta = DIM_META[activeDim];
  const isSemi = specs.vehicleType === 'tractor-trailer';
  const isCrane =
    specs.bodyStyle === 'crane' ||
    `${specs.id} ${specs.name} ${specs.nameVi}`.toLowerCase().includes('crane') ||
    `${specs.name} ${specs.nameVi}`.includes('クレーン') ||
    `${specs.nameVi}`.toLowerCase().includes('cẩu');

  const L1 = Math.max(1200, specs.tractorWheelbase);
  const FOH1 = Math.max(300, specs.tractorFrontOverhang);
  const ROH1 = Math.max(300, specs.tractorRearOverhang);
  const W1 = Math.max(1400, specs.tractorWidth);
  const dc = isSemi ? specs.couplerOffset : 0;
  const L2 = isSemi ? Math.max(2500, specs.trailerLength) : 0;
  const W2 = isSemi ? Math.max(1400, specs.trailerWidth || W1) : W1;
  const Lt = isSemi ? Math.max(1500, specs.kingpinToRear) : 0;
  const FOH2 = isSemi ? Math.max(0, specs.trailerFrontOverhang) : 0;
  const ROH2 = isSemi ? Math.max(200, L2 - FOH2 - Lt) : 0;

  const totalLengthMm = isSemi
    ? Math.max(FOH1 + L1 + ROH1, FOH1 + L1 - dc + Lt + ROH2)
    : FOH1 + L1 + ROH1;

  // Large high-clarity SVG coordinate mapping (440 x 216)
  const svgW = 440;
  const padX = 28;
  const availW = svgW - padX * 2;
  const scaleX = availW / Math.max(6000, totalLengthMm);
  const sx = (mm: number) => padX + mm * scaleX;

  const frontAxleMm = FOH1;
  const rearAxleMm = FOH1 + L1;
  const tractorEndMm = FOH1 + L1 + ROH1;
  const kingpinMm = rearAxleMm - dc;
  const trailerFrontMm = kingpinMm - FOH2;
  const trailerRearAxleMm = kingpinMm + Lt;
  const trailerEndMm = trailerRearAxleMm + ROH2;

  const isHit = (k: HighlightDim) => activeDim === k;
  const col = (k: HighlightDim, fallback = '#64748b') => (isHit(k) ? '#ea580c' : fallback);
  const sw = (k: HighlightDim) => (isHit(k) ? 2.4 : 1);

  const planCenterY = 160;
  const planScaleY = Math.min(scaleX * 1.5, 42 / Math.max(W1, W2, 2200));
  const halfW1Px = (W1 / 2) * planScaleY;
  const halfW2Px = (W2 / 2) * planScaleY;

  const axleCount = isSemi ? Math.max(1, Math.min(6, specs.trailerAxleCount || 2)) : 0;
  const axlePositionsMm: number[] = [];
  for (let a = 0; a < axleCount; a++) {
    axlePositionsMm.push(trailerRearAxleMm + (a - (axleCount - 1) / 2) * 1250);
  }

  // Helper to draw crisp CAD dimension line with end ticks
  const renderDimSpan = (
    x1: number,
    x2: number,
    y: number,
    extFromY: number,
    label: string,
    key: HighlightDim,
    labelAbove = false
  ) => {
    const active = isHit(key);
    const stroke = active ? '#ea580c' : '#94a3b8';
    const textColor = active ? '#c2410c' : '#64748b';
    const mid = (x1 + x2) / 2;
    return (
      <g opacity={active ? 1 : 0.55}>
        <line x1={x1} y1={extFromY} x2={x1} y2={y + (y > extFromY ? 4 : -4)} stroke={stroke} strokeWidth={active ? 1.2 : 0.8} strokeDasharray={active ? undefined : '2 2'} />
        <line x1={x2} y1={extFromY} x2={x2} y2={y + (y > extFromY ? 4 : -4)} stroke={stroke} strokeWidth={active ? 1.2 : 0.8} strokeDasharray={active ? undefined : '2 2'} />
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={stroke} strokeWidth={active ? 2.2 : 1} />
        <circle cx={x1} cy={y} r={active ? 2.6 : 1.5} fill={stroke} />
        <circle cx={x2} cy={y} r={active ? 2.6 : 1.5} fill={stroke} />
        {active && (
          <rect
            x={mid - Math.max(24, label.length * 3.5 + 8)}
            y={labelAbove ? y - 15 : y + 3}
            width={Math.max(48, label.length * 7 + 16)}
            height={14}
            rx={3}
            fill="#fff7ed"
            stroke="#fb923c"
            strokeWidth={0.9}
          />
        )}
        <text
          x={mid}
          y={labelAbove ? y - 5 : y + 13}
          textAnchor="middle"
          fontSize={active ? '9.5' : '8'}
          fontWeight={active ? '700' : '500'}
          fill={textColor}
          fontFamily="JetBrains Mono, monospace"
        >
          {label}
        </text>
      </g>
    );
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute top-14 left-3 z-30 w-[448px] max-w-[calc(100%-24px)] bg-white/97 backdrop-blur-xs border border-orange-300 rounded-lg shadow-xl overflow-hidden"
    >
      {/* Popup Header */}
      <div className="px-3.5 py-2.5 bg-gradient-to-r from-orange-50 to-amber-50/60 border-b border-orange-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-orange-600 text-white rounded">
              {meta.code}
            </span>
            <span className="text-xs font-bold text-slate-900 truncate">{meta.labelJp}</span>
          </div>
          <div className="text-[11px] text-slate-600 truncate mt-0.5">{meta.labelVi}</div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-sm font-mono font-bold tabular-nums text-orange-700">
            {meta.getValue(specs)}
          </div>
          <div className="text-[10px] font-mono text-slate-500">
            全長 {(totalLengthMm / 1000).toFixed(2)}m
          </div>
        </div>
      </div>

      {/* Large Proportional CAD Blueprint */}
      <div className="p-2.5 bg-white">
        <svg viewBox="0 0 440 218" className="w-full h-auto block select-none">
          <rect x="0" y="0" width="440" height="218" fill="#f8fafc" rx="4" />
          <line x1="8" y1="112" x2="432" y2="112" stroke="#e2e8f0" strokeDasharray="4 4" strokeWidth="1" />

          <text x="10" y="14" fontSize="9" fontWeight="600" fill="#64748b" fontFamily="sans-serif">
            側面図 / Hình chiếu cạnh
          </text>
          <text x="10" y="126" fontSize="9" fontWeight="600" fill="#64748b" fontFamily="sans-serif">
            平面図 / Hình chiếu bằng
          </text>

          {/* === SIDE VIEW === */}
          <line x1="12" y1="80" x2="428" y2="80" stroke="#94a3b8" strokeWidth="1.2" />

          {isCrane ? (
            <>
              {/* Crane Carrier Frame */}
              <rect
                x={sx(Math.max(0, frontAxleMm - 1150))}
                y="62"
                width={Math.max(40, sx(tractorEndMm - 200) - sx(Math.max(0, frontAxleMm - 1150)))}
                height="11"
                rx="1.5"
                fill="#334155"
                stroke="#0f172a"
                strokeWidth="1.2"
              />
              {/* Rotating Crane Cab & Counterweight */}
              <rect
                x={sx(frontAxleMm + L1 * 0.12)}
                y="40"
                width={Math.max(24, sx(rearAxleMm + ROH1 * 0.25) - sx(frontAxleMm + L1 * 0.12))}
                height="22"
                rx="2"
                fill="#fef08a"
                stroke="#a16207"
                strokeWidth="1.4"
              />
              <rect
                x={sx(rearAxleMm + ROH1 * 0.22)}
                y="44"
                width={Math.max(18, sx(tractorEndMm) - sx(rearAxleMm + ROH1 * 0.22))}
                height="18"
                rx="1.5"
                fill={isHit('ROH1') ? '#fed7aa' : '#cbd5e1'}
                stroke={isHit('ROH1') ? '#ea580c' : '#334155'}
                strokeWidth="1.4"
              />
              {/* Telescopic Crane Boom overhanging forward to sx(0) */}
              <polygon
                points={`${sx(0)},34 ${sx(rearAxleMm + ROH1 * 0.55)},26 ${sx(rearAxleMm + ROH1 * 0.55)},38 ${sx(0)},43`}
                fill={isHit('FOH1') ? '#fdba74' : '#facc15'}
                stroke={isHit('FOH1') ? '#ea580c' : '#854d0e'}
                strokeWidth={isHit('FOH1') ? 2 : 1.4}
              />
              {/* Hook block */}
              <line x1={sx(0) + 6} y1="42" x2={sx(0) + 6} y2="57" stroke="#334155" strokeWidth="1.2" />
              <rect x={sx(0) + 2} y="56" width="8" height="8" rx="1" fill="#facc15" stroke="#0f172a" strokeWidth="1" />
            </>
          ) : (
            <>
              {/* Tractor cab & chassis */}
              <rect
                x={sx(0)}
                y="40"
                width={Math.max(22, sx(Math.min(FOH1 + 1450, FOH1 + L1 * 0.56)) - sx(0))}
                height="34"
                rx="2.5"
                fill="#dbeafe"
                stroke="#0284c7"
                strokeWidth="1.4"
              />
              <rect
                x={sx(0)}
                y={isSemi ? 64 : 33}
                width={Math.max(30, sx(tractorEndMm) - sx(0))}
                height={isSemi ? 10 : 41}
                rx="2"
                fill={isSemi ? '#bae6fd' : '#e0f2fe'}
                fillOpacity={isSemi ? 0.92 : 0.65}
                stroke="#0284c7"
                strokeWidth="1.4"
              />
            </>
          )}

          {/* Semi-trailer body */}
          {isSemi && (
            <>
              <rect
                x={sx(trailerFrontMm)}
                y="30"
                width={Math.max(36, sx(trailerEndMm) - sx(trailerFrontMm))}
                height="34"
                rx="2"
                fill={isHit('L2') || isHit('FOH2') ? '#ffedd5' : '#fee2e2'}
                fillOpacity="0.72"
                stroke={isHit('L2') || isHit('FOH2') ? '#ea580c' : '#dc2626'}
                strokeWidth={isHit('L2') || isHit('FOH2') ? 2.2 : 1.4}
              />
              {/* Highlighted Gooseneck Front Overhang FOH2 band */}
              {isHit('FOH2') && FOH2 > 0 && (
                <rect
                  x={sx(trailerFrontMm)}
                  y="30"
                  width={Math.max(4, sx(kingpinMm) - sx(trailerFrontMm))}
                  height="34"
                  fill="#fb923c"
                  fillOpacity="0.32"
                  stroke="#ea580c"
                  strokeWidth="1.6"
                />
              )}
              {/* Kingpin */}
              <line
                x1={sx(kingpinMm)}
                y1="56"
                x2={sx(kingpinMm)}
                y2="75"
                stroke={col('dc', '#dc2626')}
                strokeWidth={sw('dc') + 1}
              />
              <circle cx={sx(kingpinMm)} cy="64" r={isHit('dc') ? 4.5 : 3.2} fill={col('dc', '#dc2626')} />
            </>
          )}

          {/* Wheels */}
          <circle cx={sx(frontAxleMm)} cy="74" r={isCrane ? 7 : 6} fill="#1e293b" stroke="#ffffff" strokeWidth="1.2" />
          <circle cx={sx(rearAxleMm)} cy="74" r={isCrane ? 7 : 6} fill="#1e293b" stroke="#ffffff" strokeWidth="1.2" />
          {axlePositionsMm.map((axMm, i) => (
            <circle
              key={`pop-ax-${i}`}
              cx={sx(axMm)}
              cy="74"
              r={isHit('axles') ? 6.5 : 5.4}
              fill={isHit('axles') ? '#ea580c' : '#1e293b'}
              stroke="#ffffff"
              strokeWidth="1.2"
            />
          ))}

          {/* Side View Dimension Callouts */}
          {renderDimSpan(sx(0), sx(frontAxleMm), 92, 78, `FOH1:${Math.round(FOH1)}`, 'FOH1')}
          {renderDimSpan(sx(frontAxleMm), sx(rearAxleMm), 92, 78, `L1:${Math.round(L1)}`, 'L1')}

          {isSemi ? (
            <>
              {renderDimSpan(sx(kingpinMm), sx(trailerRearAxleMm), 92, 78, `Lt:${Math.round(Lt)}`, 'Lt')}
              {renderDimSpan(sx(trailerFrontMm), sx(trailerEndMm), 21, 30, `L2:${Math.round(L2)}`, 'L2', true)}
              {isHit('FOH2') &&
                renderDimSpan(sx(trailerFrontMm), sx(kingpinMm), 21, 30, `FOH2:${Math.round(FOH2)}`, 'FOH2', true)}
              {isHit('dc') &&
                renderDimSpan(sx(kingpinMm), sx(rearAxleMm), 21, 56, `dc:${Math.round(dc)}`, 'dc', true)}
              {isHit('ROH1') &&
                renderDimSpan(sx(rearAxleMm), sx(tractorEndMm), 92, 78, `ROH1:${Math.round(ROH1)}`, 'ROH1')}
            </>
          ) : (
            renderDimSpan(sx(rearAxleMm), sx(tractorEndMm), 92, 78, `ROH1:${Math.round(ROH1)}`, 'ROH1')
          )}

          {/* === TOP PLAN VIEW === */}
          <line x1="12" y1={planCenterY} x2="428" y2={planCenterY} stroke="#cbd5e1" strokeDasharray="5 3" strokeWidth="1" />

          {isCrane ? (
            <>
              {/* Crane Carrier Body */}
              <rect
                x={sx(Math.max(0, frontAxleMm - 1150))}
                y={planCenterY - halfW1Px}
                width={Math.max(40, sx(tractorEndMm) - sx(Math.max(0, frontAxleMm - 1150)))}
                height={halfW1Px * 2}
                rx="3"
                fill={isHit('W1') ? '#ffedd5' : '#fef9c3'}
                stroke={isHit('W1') ? '#ea580c' : '#a16207'}
                strokeWidth={isHit('W1') ? 2.4 : 1.4}
              />
              {/* Crane Boom in Plan View */}
              <rect
                x={sx(0)}
                y={planCenterY - halfW1Px * 0.3}
                width={Math.max(30, sx(rearAxleMm + ROH1 * 0.55) - sx(0))}
                height={halfW1Px * 0.6}
                rx="1.5"
                fill={isHit('FOH1') ? '#fdba74' : '#facc15'}
                stroke={isHit('FOH1') ? '#ea580c' : '#854d0e'}
                strokeWidth="1.4"
              />
              {/* Turret ring */}
              <circle
                cx={sx(frontAxleMm + L1 * 0.65)}
                cy={planCenterY}
                r={Math.max(7, halfW1Px * 0.48)}
                fill="none"
                stroke="#854d0e"
                strokeDasharray="2 2"
                strokeWidth="1"
              />
            </>
          ) : (
            <>
              {/* Tractor Plan */}
              <rect
                x={sx(0)}
                y={planCenterY - halfW1Px}
                width={Math.max(30, sx(tractorEndMm) - sx(0))}
                height={halfW1Px * 2}
                rx="3"
                fill={isHit('W1') ? '#ffedd5' : '#dbeafe'}
                stroke={isHit('W1') ? '#ea580c' : '#0284c7'}
                strokeWidth={isHit('W1') ? 2.4 : 1.4}
              />
              <rect
                x={sx(FOH1 * 0.25)}
                y={planCenterY - halfW1Px + 4}
                width={Math.max(8, sx(FOH1 * 0.85) - sx(FOH1 * 0.25))}
                height={Math.max(10, halfW1Px * 2 - 8)}
                rx="1.5"
                fill="#bae6fd"
                stroke="#0284c7"
                strokeWidth="0.9"
              />
            </>
          )}

          {/* Trailer Plan */}
          {isSemi && (
            <>
              <rect
                x={sx(trailerFrontMm)}
                y={planCenterY - halfW2Px}
                width={Math.max(36, sx(trailerEndMm) - sx(trailerFrontMm))}
                height={halfW2Px * 2}
                rx="2"
                fill={isHit('W2') ? '#ffedd5' : '#fee2e2'}
                fillOpacity="0.55"
                stroke={isHit('W2') ? '#ea580c' : '#dc2626'}
                strokeWidth={isHit('W2') ? 2.4 : 1.4}
              />
              <circle cx={sx(kingpinMm)} cy={planCenterY} r={isHit('dc') ? 4.5 : 3.2} fill={col('dc', '#dc2626')} />
            </>
          )}

          {/* Vertical Width Dimension Arrows (W1 & W2) */}
          <g opacity={isHit('W1') ? 1 : 0.45}>
            <line
              x1={sx(FOH1 + L1 * 0.45)}
              y1={planCenterY - halfW1Px}
              x2={sx(FOH1 + L1 * 0.45)}
              y2={planCenterY + halfW1Px}
              stroke={col('W1', '#0284c7')}
              strokeWidth={sw('W1')}
            />
            <text
              x={sx(FOH1 + L1 * 0.45)}
              y={planCenterY + halfW1Px + 14}
              textAnchor="middle"
              fontSize={isHit('W1') ? '9.5' : '8.5'}
              fontWeight="700"
              fill={col('W1', '#0369a1')}
              fontFamily="JetBrains Mono, monospace"
            >
              W1:{Math.round(W1)}mm
            </text>
          </g>

          {isSemi && (
            <g opacity={isHit('W2') || isHit('axles') ? 1 : 0.45}>
              <line
                x1={sx((trailerFrontMm + trailerEndMm) / 2)}
                y1={planCenterY - halfW2Px}
                x2={sx((trailerFrontMm + trailerEndMm) / 2)}
                y2={planCenterY + halfW2Px}
                stroke={col('W2', '#dc2626')}
                strokeWidth={sw('W2')}
              />
              <text
                x={sx((trailerFrontMm + trailerEndMm) / 2)}
                y={planCenterY + halfW2Px + 14}
                textAnchor="middle"
                fontSize={isHit('W2') || isHit('axles') ? '9.5' : '8.5'}
                fontWeight="700"
                fill={isHit('W2') || isHit('axles') ? '#c2410c' : '#b91c1c'}
                fontFamily="JetBrains Mono, monospace"
              >
                W2:{Math.round(W2)}mm ({axleCount}軸)
              </text>
            </g>
          )}

          {/* Turning Radius R_min visual arc & center ray */}
          <g opacity={isHit('Rmin') ? 1 : 0.35}>
            <path
              d={`M ${sx(frontAxleMm)} ${planCenterY - halfW1Px} A 42 42 0 0 1 ${sx(frontAxleMm) + 34} ${planCenterY - halfW1Px - 20}`}
              fill="none"
              stroke={col('Rmin', '#0284c7')}
              strokeWidth={isHit('Rmin') ? 2.5 : 1.2}
              strokeDasharray="4 2"
            />
            {isHit('Rmin') && (
              <>
                <line
                  x1={sx(frontAxleMm)}
                  y1={planCenterY - halfW1Px}
                  x2={sx(rearAxleMm)}
                  y2={planCenterY + halfW1Px + 16}
                  stroke="#ea580c"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
                <circle cx={sx(rearAxleMm)} cy={planCenterY + halfW1Px + 16} r="3" fill="#ea580c" />
                <text
                  x={sx(frontAxleMm) + 40}
                  y={planCenterY - halfW1Px - 14}
                  fontSize="10"
                  fontWeight="700"
                  fill="#c2410c"
                  fontFamily="JetBrains Mono, monospace"
                >
                  R_min = {specs.minTurnRadius.toLocaleString()}mm
                </text>
              </>
            )}
          </g>
        </svg>
      </div>

      {/* Footer Engineering Hint */}
      <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 text-[11px] leading-snug text-slate-600">
        {meta.hintVi}
      </div>
    </div>
  );
};
