/**
 * Pure TypeScript Engineering Physics Engine:
 * 1. Mobile Crane Lifting Geometry, Load Chart Capacity & Auto-Recommendation (for BESS / Cabinets)
 * 2. Trailer Cargo (BESS / Transformer / Cabinet) Fit & Axle Load Check
 * 3. Site Terrain Slope / Ramp Elevation, Vehicle Pitch/Roll & Ground Clearance Check
 * Zero React or DOM dependencies.
 */
import type {
  CargoPayloadSpec,
  CraneLiftConfig,
  OutriggerMode,
  TerrainSlopeConfig,
  VehicleSpecs,
} from '../types/kiseki';
import { inferVehicleBodyStyle } from '../types/kiseki';

export interface CraneLiftMetrics {
  workingRadiusM: number;
  boomTipHeightM: number;
  hookHeightM: number;
  cargoBottomHeightM: number;
  /** Rated lifting capacity at current working radius, boom length, and outrigger span (tonnes) */
  ratedLoadTon: number;
  /** Total suspended load including hook block & sling rigging (~0.8t-1.6t) */
  totalSuspendedTon: number;
  utilizationPct: number;
  isSafe: boolean;
  /** Estimated peak ground bearing pressure under loaded outrigger mat (kN/m²) */
  groundPressureKpa: number;
  requiredSteelPlateMm: string;
}

export interface CraneRecommendation {
  recommendedClassTon: number;
  outriggerMode: OutriggerMode;
  outriggerSpanMm: number;
  boomLengthM: number;
  boomAngleDeg: number;
  hookDropM: number;
  counterweightTon: number;
  workingRadiusM: number;
  ratedLoadTon: number;
  utilizationPct: number;
  isFeasible: boolean;
  reasonJa: string;
  reasonVi: string;
}

export interface CargoTrailerCheck {
  fitsLength: boolean;
  fitsWidth: boolean;
  availableDeckLenMm: number;
  availableDeckWidthMm: number;
  estimatedTotalGvwTon: number;
  axleLoadTon: number;
  isOverweightWarning: boolean;
}

export interface SlopeClearanceResult {
  gradeDeg: number;
  crossSlopeDeg: number;
  /** Estimated belly/breakover clearance at ramp crest (mm). Negative = scrapes! */
  bellyClearanceMm: number;
  /** Front approach clearance (mm) */
  frontClearanceMm: number;
  /** Rear departure clearance (mm) */
  rearClearanceMm: number;
  isSafe: boolean;
  warningJa: string | null;
  warningVi: string | null;
}

/** Outrigger span ratio by extension preset */
export function getOutriggerSpanForMode(maxSpanMm: number, mode: OutriggerMode, carrierWidthMm: number): number {
  const safeMax = Math.max(carrierWidthMm + 1200, maxSpanMm);
  switch (mode) {
    case 'stowed':
      return carrierWidthMm;
    case 'min':
      return Math.round(carrierWidthMm + (safeMax - carrierWidthMm) * 0.32);
    case 'mid':
      return Math.round(carrierWidthMm + (safeMax - carrierWidthMm) * 0.68);
    case 'full':
    default:
      return Math.round(safeMax);
  }
}

/**
 * Computes mobile crane working radius, hook height, rated capacity (JIS B 8831 style load chart curve),
 * safety utilization, and ground bearing pressure.
 */
export function computeCraneLiftMetrics(
  crane: CraneLiftConfig,
  cargo: CargoPayloadSpec,
  specs: VehicleSpecs
): CraneLiftMetrics {
  const angleRad = (Math.max(10, Math.min(84, crane.boomAngleDeg)) * Math.PI) / 180;
  const boomPivotHeightM = 2.65;
  const boomPivotBackOffsetM = 0.85; // pivot slightly aft of slewing center

  const safeBoomLenM = Math.max(2, crane.boomLengthM);
  const workingRadiusM = Math.max(
    2.5,
    safeBoomLenM * Math.cos(angleRad) - boomPivotBackOffsetM
  );
  const boomTipHeightM = boomPivotHeightM + safeBoomLenM * Math.sin(angleRad);
  const hookHeightM = Math.max(0.5, boomTipHeightM - Math.max(0, crane.hookDropM));
  const cargoHeightM = cargo.enabled ? Math.max(0, cargo.heightMm) / 1000 : 0;
  const riggingClearanceM = 1.65; // sling + spreader beam height
  const cargoBottomHeightM = Math.max(0, hookHeightM - riggingClearanceM - cargoHeightM);

  // Realistic mobile crane load chart curve:
  // Full rated tonnage at ~3.0m radius, decaying with tipping moment (~ 1 / (R / 3.0)^1.18)
  // scaled by outrigger span ratio (tipping lever arm) and slight boom weight penalty.
  const spanFactor =
    crane.outriggerMode === 'stowed'
      ? 0.22
      : Math.pow(
          Math.max(0.45, crane.outriggerSpanMm / Math.max(3800, crane.outriggerMaxSpanMm)),
          1.45
        );
  const radiusRefM = crane.ratedCapacityTon >= 60 ? 3.5 : 3.0;
  const momentDecay = Math.pow(radiusRefM / Math.max(radiusRefM, workingRadiusM), 1.18);
  const boomPenalty = 1 - Math.max(0, (safeBoomLenM - crane.boomMinLengthM) / 120);
  const rawRated = crane.ratedCapacityTon * momentDecay * spanFactor * Math.max(0.75, boomPenalty);
  const ratedLoadTon = Math.max(0.5, Math.min(crane.ratedCapacityTon, Math.round(rawRated * 10) / 10));

  const hookAndRiggingTon = crane.ratedCapacityTon >= 60 ? 1.4 : 0.7;
  const cargoWeight = cargo.enabled && crane.attachCargoToHook ? Math.max(0, cargo.weightTon) : 0;
  const totalSuspendedTon = Math.round((cargoWeight + hookAndRiggingTon) * 10) / 10;

  const utilizationPct = Math.max(0, Math.round((totalSuspendedTon / Math.max(0.1, ratedLoadTon)) * 100));
  const isSafe = utilizationPct <= 90 && crane.outriggerMode !== 'stowed';

  // Peak outrigger vertical reaction (approx 45% of machine + 75% of load on nearest corner)
  const machineMassTon = Math.max(22, crane.ratedCapacityTon * 0.92 + crane.counterweightTon);
  const peakCornerForceKn = (machineMassTon * 0.42 + totalSuspendedTon * 0.72) * 9.81;
  // Assume 1.5m x 1.5m (2.25 m²) steel mat for >=50t crane, or 1.0m x 1.0m for 25t
  const matAreaM2 = crane.ratedCapacityTon >= 50 ? 2.25 : 1.0;
  const groundPressureKpa = Math.round(peakCornerForceKn / matAreaM2);
  const requiredSteelPlateMm =
    groundPressureKpa > 180
      ? '22mm × 1524 × 3048 (敷鉄板2枚)'
      : groundPressureKpa > 110
      ? '22mm × 1524 × 3048 (敷鉄板1枚)'
      : 'アウトリガー敷板 (600×600mm)';

  return {
    workingRadiusM: Math.round(workingRadiusM * 10) / 10,
    boomTipHeightM: Math.round(boomTipHeightM * 10) / 10,
    hookHeightM: Math.round(hookHeightM * 10) / 10,
    cargoBottomHeightM: Math.round(cargoBottomHeightM * 10) / 10,
    ratedLoadTon,
    totalSuspendedTon,
    utilizationPct,
    isSafe,
    groundPressureKpa,
    requiredSteelPlateMm,
  };
}

/**
 * Recommends optimal crane class, outrigger span, boom length, and boom angle for lifting a BESS / Cabinet
 * at the requested working radius and target lift clearance height.
 */
export function recommendCraneSetupForCargo(
  cargo: CargoPayloadSpec,
  targetRadiusM: number,
  targetLiftHeightM: number,
  currentCrane: CraneLiftConfig,
  specs: VehicleSpecs
): CraneRecommendation {
  const safeRadius = Math.max(4.5, Math.min(28, targetRadiusM));
  const cargoH = cargo.enabled ? cargo.heightMm / 1000 : 2.5;
  const cargoW = cargo.enabled ? cargo.weightTon : 10;
  const riggingH = 1.85; // spreader + slings + hook block
  const requiredTipHeightM = Math.max(6.5, targetLiftHeightM + cargoH + riggingH + 1.2);
  const boomPivotHeightM = 2.65;
  const dY = Math.max(2.5, requiredTipHeightM - boomPivotHeightM);
  const dX = safeRadius + 0.85;

  const rawBoomLenM = Math.hypot(dX, dY);
  const boomAngleDeg = Math.round(Math.max(30, Math.min(78, (Math.atan2(dY, dX) * 180) / Math.PI)));

  // Pick realistic Japanese mobile crane tonnage class for BESS / heavy equipment
  const requiredMomentFactor = (cargoW + 1.4) * Math.pow(safeRadius / 3.2, 1.18) * 1.18;
  const classes = [
    { ton: 25, maxSpan: 6600, minBoom: 9.3, maxBoom: 30.5, cw: 4.8 },
    { ton: 50, maxSpan: 7200, minBoom: 10.6, maxBoom: 42.0, cw: 9.5 },
    { ton: 70, maxSpan: 7600, minBoom: 11.1, maxBoom: 44.0, cw: 13.8 },
    { ton: 100, maxSpan: 8000, minBoom: 12.2, maxBoom: 51.0, cw: 22.0 },
    { ton: 160, maxSpan: 8400, minBoom: 13.2, maxBoom: 60.0, cw: 40.0 },
  ];

  const chosen =
    classes.find((c) => c.ton >= requiredMomentFactor && c.maxBoom >= rawBoomLenM) ??
    classes[classes.length - 1];

  const boomLengthM = Math.round(Math.max(chosen.minBoom, Math.min(chosen.maxBoom, rawBoomLenM)) * 10) / 10;
  // Choose full outriggers for heavy loads (>12t or radius >8m), otherwise mid can suffice
  const outriggerMode: OutriggerMode = cargoW >= 12 || safeRadius >= 8.5 ? 'full' : 'mid';
  const outriggerSpanMm = getOutriggerSpanForMode(chosen.maxSpan, outriggerMode, specs.tractorWidth);
  const hookDropM = Math.max(1.8, Math.round((requiredTipHeightM - (targetLiftHeightM + cargoH + riggingH) + 1.5) * 10) / 10);

  const testConfig: CraneLiftConfig = {
    ...currentCrane,
    workMode: true,
    ratedCapacityTon: chosen.ton,
    counterweightTon: chosen.cw,
    outriggerMode,
    outriggerMaxSpanMm: chosen.maxSpan,
    outriggerSpanMm,
    boomMinLengthM: chosen.minBoom,
    boomMaxLengthM: chosen.maxBoom,
    boomLengthM,
    boomAngleDeg,
    hookDropM,
    attachCargoToHook: true,
    targetRadiusM: safeRadius,
    targetLiftHeightM,
  };

  const metrics = computeCraneLiftMetrics(testConfig, { ...cargo, enabled: true }, specs);

  return {
    recommendedClassTon: chosen.ton,
    outriggerMode,
    outriggerSpanMm,
    boomLengthM,
    boomAngleDeg,
    hookDropM,
    counterweightTon: chosen.cw,
    workingRadiusM: metrics.workingRadiusM,
    ratedLoadTon: metrics.ratedLoadTon,
    utilizationPct: metrics.utilizationPct,
    isFeasible: metrics.isSafe,
    reasonJa: `${chosen.ton}tクレーン・アウトリガー${outriggerMode === 'full' ? '全張出' : '中間'} (${(outriggerSpanMm / 1000).toFixed(1)}m)・ブーム${boomLengthM}m・角度${boomAngleDeg}°で揚重率${metrics.utilizationPct}%`,
    reasonVi: `Đề xuất cẩu ${chosen.ton} tấn • Chân chống ${outriggerMode === 'full' ? 'mở tối đa' : 'mở trung bình'} ${(outriggerSpanMm / 1000).toFixed(1)}m • Cần ${boomLengthM}m góc ${boomAngleDeg}° (tải ${metrics.utilizationPct}%)`,
  };
}

/**
 * Checks whether the BESS / Cabinet fits onto the current trailer/truck bed and estimates axle load.
 */
export function checkCargoOnTrailer(specs: VehicleSpecs, cargo: CargoPayloadSpec): CargoTrailerCheck {
  const style = inferVehicleBodyStyle(specs);
  let availableDeckLenMm = 0;
  let availableDeckWidthMm = specs.tractorWidth;

  if (specs.vehicleType === 'tractor-trailer') {
    availableDeckLenMm =
      style === 'lowbed'
        ? Math.max(4000, specs.trailerLength - specs.trailerFrontOverhang - 1850)
        : Math.max(4000, specs.trailerLength - 200);
    availableDeckWidthMm = specs.trailerWidth || specs.tractorWidth;
  } else if (style === 'cargo') {
    availableDeckLenMm = Math.max(
      2500,
      specs.tractorWheelbase + specs.tractorFrontOverhang + specs.tractorRearOverhang - 2400
    );
    availableDeckWidthMm = specs.tractorWidth;
  }

  const safeCargoLen = Math.max(0, cargo.lengthMm);
  const safeCargoWidth = Math.max(0, cargo.widthMm);
  const safeCargoTon = Math.max(0, cargo.weightTon);
  const isCrane = style === 'crane';

  const fitsLength = isCrane ? true : safeCargoLen <= availableDeckLenMm + 150;
  const fitsWidth = isCrane ? true : safeCargoWidth <= availableDeckWidthMm + 120;
  const tareTon =
    specs.vehicleType === 'tractor-trailer'
      ? style === 'lowbed'
        ? 18.5
        : 13.5
      : isCrane
      ? 26.5
      : 6.5;
  const estimatedTotalGvwTon =
    Math.round((tareTon + (!isCrane && cargo.enabled ? safeCargoTon : 0)) * 10) / 10;
  const totalAxles = Math.max(
    2,
    2 + (specs.vehicleType === 'tractor-trailer' ? Math.max(1, specs.trailerAxleCount || 1) : 0)
  );
  const axleLoadTon = Math.round((estimatedTotalGvwTon / totalAxles) * 10) / 10;
  const isOverweightWarning = isCrane ? false : axleLoadTon > 10.5 || !fitsLength || !fitsWidth;

  return {
    fitsLength,
    fitsWidth,
    availableDeckLenMm: Math.round(availableDeckLenMm),
    availableDeckWidthMm: Math.round(availableDeckWidthMm),
    estimatedTotalGvwTon,
    axleLoadTon,
    isOverweightWarning,
  };
}

/**
 * Computes terrain ground elevation Z (in mm) at world CAD point (xMm, yMm).
 * Supports both uniform inclined plane (rampLengthMm === 0) and smooth flat->ramp->upper-pad transition!
 */
export function getTerrainElevationMm(
  xMm: number,
  yMm: number,
  slope: TerrainSlopeConfig | null | undefined
): number {
  if (!slope || !slope.enabled) return 0;
  const dirRad = (slope.directionDeg * Math.PI) / 180;
  const cosD = Math.cos(dirRad);
  const sinD = Math.sin(dirRad);

  // Longitudinal & lateral coordinates along slope frame
  const sLong = xMm * cosD + yMm * sinD;
  const sLat = -xMm * sinD + yMm * cosD;

  const gradeRatio = slope.gradePercent / 100;
  const crossRatio = slope.crossSlopePercent / 100;

  let zLong = 0;
  if (slope.rampLengthMm <= 0) {
    zLong = (sLong - slope.rampStartMm) * gradeRatio;
  } else {
    const start = slope.rampStartMm;
    const end = slope.rampStartMm + slope.rampLengthMm;
    if (sLong <= start) {
      zLong = 0;
    } else if (sLong >= end) {
      zLong = slope.rampLengthMm * gradeRatio;
    } else {
      // Exact C1-continuous quadratic-linear-quadratic vertical transition curve (no step jump at fillets)
      const u = (sLong - start) / slope.rampLengthMm;
      const f = 0.15; // 15% entry & exit vertical transition curves
      const denom = 1 - f;
      const blend =
        u < f
          ? (u * u) / (2 * f * denom)
          : u > 1 - f
          ? 1 - ((1 - u) * (1 - u)) / (2 * f * denom)
          : (u - f * 0.5) / denom;
      zLong = blend * slope.rampLengthMm * gradeRatio;
    }
  }

  const zLat = sLat * crossRatio;
  return zLong + zLat;
}

/**
 * Computes local pitch (nose-up positive, rad) and roll (right-down positive, rad) of a vehicle
 * at position (xMm, yMm) heading along headingRad on sloped terrain.
 */
export function getTerrainPitchRollRad(
  xMm: number,
  yMm: number,
  headingRad: number,
  slope: TerrainSlopeConfig | null | undefined,
  sampleSpanMm = 2000
): { pitchRad: number; rollRad: number; elevationMm: number } {
  if (!slope || !slope.enabled) {
    return { pitchRad: 0, rollRad: 0, elevationMm: 0 };
  }
  const elevationMm = getTerrainElevationMm(xMm, yMm, slope);
  const cosH = Math.cos(headingRad);
  const sinH = Math.sin(headingRad);

  const zFront = getTerrainElevationMm(xMm + cosH * sampleSpanMm, yMm + sinH * sampleSpanMm, slope);
  const zBack = getTerrainElevationMm(xMm - cosH * sampleSpanMm, yMm - sinH * sampleSpanMm, slope);
  const pitchRad = Math.atan2(zFront - zBack, sampleSpanMm * 2);

  // Right vector in CAD (x right, y down): (-sinH, cosH)
  const zRight = getTerrainElevationMm(xMm - sinH * 1000, yMm + cosH * 1000, slope);
  const zLeft = getTerrainElevationMm(xMm + sinH * 1000, yMm - cosH * 1000, slope);
  const rollRad = Math.atan2(zRight - zLeft, 2000);

  return { pitchRad, rollRad, elevationMm };
}

/**
 * Evaluates ramp breakover (belly) and front/rear overhang scraping risk on inclined terrain.
 * Crucial for 35t Lowbed trailers carrying BESS units over sloped site entrances!
 */
export function checkSlopeGroundClearance(
  specs: VehicleSpecs,
  slope: TerrainSlopeConfig
): SlopeClearanceResult {
  const style = inferVehicleBodyStyle(specs);
  const absGrade = Math.abs(slope.gradePercent);
  const gradeRad = Math.atan(absGrade / 100);
  const gradeDeg = Math.round(((gradeRad * 180) / Math.PI) * 10) / 10;
  const crossSlopeDeg = Math.round(((Math.atan(Math.abs(slope.crossSlopePercent) / 100) * 180) / Math.PI) * 10) / 10;

  if (!slope.enabled || (absGrade < 0.1 && Math.abs(slope.crossSlopePercent) < 0.1)) {
    return {
      gradeDeg: 0,
      crossSlopeDeg: 0,
      bellyClearanceMm: style === 'lowbed' ? 280 : 420,
      frontClearanceMm: 350,
      rearClearanceMm: 380,
      isSafe: true,
      warningJa: null,
      warningVi: null,
    };
  }

  // Nominal static ground clearance (mm)
  const staticBellyMm = style === 'lowbed' ? 260 : specs.vehicleType === 'tractor-trailer' ? 420 : 360;
  const staticFrontMm = style === 'crane' ? 480 : 320;
  const staticRearMm = style === 'lowbed' ? 280 : 380;

  // Crest breakover rise across effective wheelbase / kingpin-to-rear span
  const effectiveSpanMm =
    specs.vehicleType === 'tractor-trailer' ? Math.max(specs.kingpinToRear, 6000) : specs.tractorWheelbase;
  // Ramp breakover intrusion at grade transition (chord sag over ramp crest)
  const crestDropMm = (effectiveSpanMm * 0.25) * Math.tan(gradeRad * 0.85);
  const bellyClearanceMm = Math.round(staticBellyMm - crestDropMm);

  const frontDropMm = specs.tractorFrontOverhang * Math.sin(gradeRad) * 0.45;
  const rearOverhangMm =
    specs.vehicleType === 'tractor-trailer'
      ? Math.max(600, specs.trailerLength - specs.kingpinToRear - specs.trailerFrontOverhang)
      : specs.tractorRearOverhang;
  const rearDropMm = rearOverhangMm * Math.sin(gradeRad) * 0.45;

  const frontClearanceMm = Math.round(staticFrontMm - frontDropMm);
  const rearClearanceMm = Math.round(staticRearMm - rearDropMm);

  const minClearance = Math.min(bellyClearanceMm, frontClearanceMm, rearClearanceMm);
  const isSafe = minClearance >= 40 && Math.abs(slope.crossSlopePercent) <= 5.0;

  let warningJa: string | null = null;
  let warningVi: string | null = null;
  if (bellyClearanceMm < 40) {
    warningJa = `勾配${absGrade}%で低床腹打ちの恐れ（余裕 ${bellyClearanceMm}mm）`;
    warningVi = `Cảnh báo chạm gầm (bụng xe) tại đỉnh dốc ${absGrade}% (khoảng sáng ${bellyClearanceMm}mm)`;
  } else if (frontClearanceMm < 40 || rearClearanceMm < 40) {
    warningJa = `勾配${absGrade}%で前後オーバーハング干渉の恐れ`;
    warningVi = `Cảnh báo quệt mũi/đuôi xe tại chân dốc ${absGrade}%`;
  } else if (Math.abs(slope.crossSlopePercent) > 5.0) {
    warningJa = `横断勾配${Math.abs(slope.crossSlopePercent)}%超過（横転・クレーン設置注意）`;
    warningVi = `Độ nghiêng ngang ${Math.abs(slope.crossSlopePercent)}% quá cao (nguy cơ mất cân bằng/lật)`;
  }

  return {
    gradeDeg,
    crossSlopeDeg,
    bellyClearanceMm,
    frontClearanceMm,
    rearClearanceMm,
    isSafe,
    warningJa,
    warningVi,
  };
}
