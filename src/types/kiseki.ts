export type VehicleType = 'rigid' | 'tractor-trailer';
export type VehicleBodyStyle = 'cargo' | 'container' | 'lowbed' | 'crane';

export interface VehicleSpecs {
  id: string;
  name: string;
  nameVi: string;
  vehicleType: VehicleType;
  bodyStyle?: VehicleBodyStyle;
  // Tractor / Rigid Truck / Crane dimensions (all in mm)
  tractorWheelbase: number;      // ホイールベース L1
  tractorWidth: number;          // トラクタ全幅 W1
  tractorFrontOverhang: number;  // フロントオーバーハング FOH1 (incl. crane boom tip)
  tractorRearOverhang: number;   // リアオーバーハング ROH1
  couplerOffset: number;         // カプラオフセット (positive = forward of rear axle)
  minTurnRadius: number;         // 最小回転半径 R_min (outer front wheel)
  // Trailer dimensions (all in mm, used when vehicleType === 'tractor-trailer')
  trailerLength: number;         // トレーラー全長 L2
  trailerWidth: number;          // トレーラー全幅 W2
  kingpinToRear: number;         // キングピン〜後軸中心距離
  trailerFrontOverhang: number;  // 前部オーバーハング (kingpin to front edge)
  trailerAxleCount: number;      // 後軸数 (1..6)
}

export interface Waypoint {
  id: string;
  x: number; // world mm
  y: number; // world mm
  reverse: boolean; // true = segment arriving at or departing? We'll define: waypoint[i].reverse = moving FROM waypoint[i-1] TO waypoint[i] in reverse
}

export interface Point2D {
  x: number;
  y: number;
}

export interface VehiclePolygon {
  corners: [Point2D, Point2D, Point2D, Point2D]; // FL, FR, RR, RL
}

export interface SimulationFrame {
  index: number;
  distanceMm: number;
  reverse: boolean;
  tractorRearAxle: Point2D;
  tractorFrontAxle: Point2D;
  kingpin: Point2D;
  trailerRearAxle: Point2D;
  tractorAngle: number;       // radians
  trailerAngle: number;       // radians
  articulationAngleDeg: number; // signed deg (tractor - trailer)
  steeringAngleDeg: number;
  effectiveTurnRadiusMm: number; // Infinity if straight
  turnRadiusViolation: boolean;
  jackknifeViolation: boolean;
  tractorPoly: VehiclePolygon;
  trailerPoly: VehiclePolygon | null;
  tractorFrontWheels: [Point2D, Point2D]; // [left, right]
  tractorRearWheels: [Point2D, Point2D];  // [left, right]
  trailerRearWheels: [Point2D, Point2D] | null; // [left, right] outermost axle
  trailerFrontCorners: [Point2D, Point2D] | null; // [frontLeft, frontRight] gooseneck swing
}

export interface KinematicViolation {
  frameIndex: number;
  x: number;
  y: number;
  type: 'turn-radius' | 'jackknife';
  actualValue: number;
  limitValue: number;
}

export interface SimulationResult {
  frames: SimulationFrame[];
  smoothPath: Array<Point2D & { reverse: boolean }>;
  outerEnvelopeLeft: Point2D[];
  outerEnvelopeRight: Point2D[];
  tractorFrontLeftTireTrack: Point2D[];
  tractorFrontRightTireTrack: Point2D[];
  tractorRearLeftTireTrack: Point2D[];
  tractorRearRightTireTrack: Point2D[];
  trailerRearLeftTireTrack: Point2D[];
  trailerRearRightTireTrack: Point2D[];
  gooseneckLeftTrack: Point2D[];
  gooseneckRightTrack: Point2D[];
  violations: KinematicViolation[];
  totalDistanceMm: number;
  minEncounteredTurnRadiusMm: number;
  maxArticulationDeg: number;
}

export type ViewMode = '2d' | '3d' | 'split' | 'gmap';
export type CameraPreset3D = 'orbit' | 'top' | 'chase' | 'driver';
export type ObstacleKind = 'wall' | 'building' | 'tree' | 'pole';
export type BarrierStyle = 'curb' | 'guardrail' | 'wall';
export type WorkspaceSourceMode = 'blank' | 'pdf' | 'image' | 'cad' | 'sample';

export interface SiteObstacle {
  id: string;
  kind: ObstacleKind;
  barrierStyle?: BarrierStyle;
  label: string;
  // For 'wall' (also curb/guardrail): polyline points in world mm
  points?: Point2D[];
  thicknessMm?: number;
  // For 'building', 'tree', 'pole': center in world mm
  center?: Point2D;
  widthMm?: number;
  depthMm?: number;
  radiusMm?: number;
  angleRad?: number;
  heightMm: number;
}

export interface ObstacleCollision {
  obstacleId: string;
  obstacleLabel: string;
  frameIndex: number;
  x: number;
  y: number;
}

export interface CadPolylineEntity {
  type: 'polyline';
  layer: string;
  color: string;
  points: Point2D[];
  closed: boolean;
}

export interface CadTextEntity {
  type: 'text';
  layer: string;
  color: string;
  position: Point2D;
  text: string;
  heightMm: number;
}

export type CadEntity = CadPolylineEntity | CadTextEntity;

export interface CadDrawingState {
  fileName: string;
  unitLabel: string;
  entities: CadEntity[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  offsetX: number;
  offsetY: number;
  scaleMultiplier: number;
  rotationRad?: number;
  visible: boolean;
}

export interface LayerVisibility {
  sweptArea: boolean;       // 掃過領域 (20% fill)
  outerBody: boolean;       // 車体最外軌跡
  tireTracks: boolean;      // タイヤ軌跡
  gooseneckSwing: boolean;  // 前部オーバーハング軌跡 (Cổ ngỗng)
  ghostFrames: boolean;     // 中間車両フレーム
  waypoints: boolean;       // 経路・ポイント
  demoSitePlan: boolean;    // サンプル交差点図面
  obstacles: boolean;       // 障害物・壁・樹木
  cadOverlay: boolean;      // インポートCAD図面
  grid: boolean;            // CADグリッド
}

export interface BackgroundImageState {
  dataUrl: string;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  mmPerPixel: number; // Scale factor
  offsetX: number;    // World mm of image top-left anchor
  offsetY: number;    // World mm of image top-left anchor
  rotationRad?: number;
  opacity: number;
  pageNumber?: number;
  totalPages?: number;
  vectorPolylines?: Array<{ points: Point2D[]; closed: boolean }>;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  fileName?: string;
  timestamp: string;
  appliedSpecsName?: string;
  extractedSpecs?: VehicleSpecs;
}

export function inferVehicleBodyStyle(specs: VehicleSpecs): VehicleBodyStyle {
  if (specs.bodyStyle) return specs.bodyStyle;
  const text = `${specs.id} ${specs.name} ${specs.nameVi}`.toLowerCase();
  if (text.includes('crane') || text.includes('クレーン') || text.includes('ラフター') || text.includes('cẩu')) {
    return 'crane';
  }
  if (specs.vehicleType === 'tractor-trailer') {
    if (
      text.includes('35t') ||
      text.includes('lowbed') ||
      text.includes('低床') ||
      text.includes('sàn thấp') ||
      specs.trailerWidth > 2600 ||
      specs.trailerAxleCount >= 3
    ) {
      return 'lowbed';
    }
    return 'container';
  }
  return 'cargo';
}

export type CargoKind = 'bess' | 'transformer' | 'cabinet' | 'custom';

export interface CargoPayloadSpec {
  enabled: boolean;
  kind: CargoKind;
  name: string;
  nameVi: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightTon: number;
  /** Offset from rear of trailer/deck (mm), 0 = centered on deck */
  offsetFromCenterMm: number;
}

export type OutriggerMode = 'stowed' | 'min' | 'mid' | 'full';

export interface CraneLiftConfig {
  /** Whether the crane is deployed on outriggers in lifting mode (false = road travel mode) */
  workMode: boolean;
  ratedCapacityTon: number;
  counterweightTon: number;
  outriggerMode: OutriggerMode;
  outriggerMaxSpanMm: number;
  outriggerSpanMm: number;
  boomMinLengthM: number;
  boomMaxLengthM: number;
  boomLengthM: number;
  boomAngleDeg: number; // 15..82
  slewAngleDeg: number; // -180..180 (0 = straight ahead of carrier)
  hookDropM: number;    // vertical cable length below boom tip
  attachCargoToHook: boolean;
  targetRadiusM: number;
  targetLiftHeightM: number;
}

export interface TerrainSlopeConfig {
  enabled: boolean;
  /** Longitudinal road/ramp slope in % (-15 to +15) */
  gradePercent: number;
  /** Lateral cross-slope / banking in % (-6 to +6) */
  crossSlopePercent: number;
  /** Direction of uphill climb in CAD degrees (0 = +X East, 90 = +Y South) */
  directionDeg: number;
  /** World coordinate projection along slope direction where ramp begins (mm) */
  rampStartMm: number;
  /** Length of sloped ramp transition (mm); 0 = uniform tilted plane across entire site */
  rampLengthMm: number;
}

export const CARGO_PRESETS: Array<Omit<CargoPayloadSpec, 'enabled' | 'offsetFromCenterMm'>> = [
  {
    kind: 'bess',
    name: '20ft BESS コンテナ蓄電池 (28t)',
    nameVi: 'Container pin lưu trữ BESS 20ft (28 tấn)',
    lengthMm: 6058,
    widthMm: 2438,
    heightMm: 2896,
    weightTon: 28.0,
  },
  {
    kind: 'bess',
    name: '大型 BESS ユニット Megapack級 (36t)',
    nameVi: 'Khối BESS công suất lớn Megapack (36 tấn)',
    lengthMm: 7200,
    widthMm: 2550,
    heightMm: 2850,
    weightTon: 36.0,
  },
  {
    kind: 'cabinet',
    name: 'PCS パワコン盤・受変電キュービクル (8.5t)',
    nameVi: 'Tủ điện PCS / Tủ biến tần BESS (8.5 tấn)',
    lengthMm: 3200,
    widthMm: 2200,
    heightMm: 2450,
    weightTon: 8.5,
  },
  {
    kind: 'transformer',
    name: '特高変圧器 トランス (16t)',
    nameVi: 'Máy biến áp trạm (16 tấn)',
    lengthMm: 3800,
    widthMm: 2350,
    heightMm: 2650,
    weightTon: 16.0,
  },
];

export const DEFAULT_CARGO_SPEC: CargoPayloadSpec = {
  enabled: false,
  ...CARGO_PRESETS[0],
  offsetFromCenterMm: 0,
};

export const DEFAULT_CRANE_LIFT_CONFIG: CraneLiftConfig = {
  workMode: false,
  ratedCapacityTon: 25,
  counterweightTon: 4.8,
  outriggerMode: 'full',
  outriggerMaxSpanMm: 6600,
  outriggerSpanMm: 6600,
  boomMinLengthM: 9.3,
  boomMaxLengthM: 30.5,
  boomLengthM: 16.0,
  boomAngleDeg: 58,
  slewAngleDeg: 35,
  hookDropM: 4.5,
  attachCargoToHook: true,
  targetRadiusM: 8.5,
  targetLiftHeightM: 6.0,
};

export const DEFAULT_TERRAIN_SLOPE: TerrainSlopeConfig = {
  enabled: false,
  gradePercent: 6.0,
  crossSlopePercent: 0,
  directionDeg: 0,
  rampStartMm: -5000,
  rampLengthMm: 25000,
};

export const VEHICLE_PRESETS: VehicleSpecs[] = [
  {
    id: 'preset-4t',
    name: '4tトラック (標準ボディ)',
    nameVi: 'Xe tải 4 tấn (Thùng tiêu chuẩn)',
    vehicleType: 'rigid',
    bodyStyle: 'cargo',
    tractorWheelbase: 3800,
    tractorWidth: 2200,
    tractorFrontOverhang: 1180,
    tractorRearOverhang: 1750,
    couplerOffset: 0,
    minTurnRadius: 6400,
    trailerLength: 0,
    trailerWidth: 0,
    kingpinToRear: 0,
    trailerFrontOverhang: 0,
    trailerAxleCount: 0,
  },
  {
    id: 'preset-10t',
    name: '10tトラック (大型カーゴ)',
    nameVi: 'Xe tải 10 tấn (Thùng dài 12m)',
    vehicleType: 'rigid',
    bodyStyle: 'cargo',
    tractorWheelbase: 5900,
    tractorWidth: 2490,
    tractorFrontOverhang: 1450,
    tractorRearOverhang: 2950,
    couplerOffset: 0,
    minTurnRadius: 8900,
    trailerLength: 0,
    trailerWidth: 0,
    kingpinToRear: 0,
    trailerFrontOverhang: 0,
    trailerAxleCount: 0,
  },
  {
    id: 'preset-20ft',
    name: '20ft セミトレーラー (海上コンテナ)',
    nameVi: 'Đầu kéo rơ-moóc 20ft (Container)',
    vehicleType: 'tractor-trailer',
    bodyStyle: 'container',
    tractorWheelbase: 3800,
    tractorWidth: 2490,
    tractorFrontOverhang: 1420,
    tractorRearOverhang: 850,
    couplerOffset: 450,
    minTurnRadius: 6200,
    trailerLength: 9200,
    trailerWidth: 2490,
    kingpinToRear: 6700,
    trailerFrontOverhang: 1200,
    trailerAxleCount: 2,
  },
  {
    id: 'preset-35t-lowbed',
    name: '35t 低床16輪セミトレーラー',
    nameVi: 'Rơ-moóc sàn thấp 16 bánh 35 tấn',
    vehicleType: 'tractor-trailer',
    bodyStyle: 'lowbed',
    tractorWheelbase: 4100,
    tractorWidth: 2490,
    tractorFrontOverhang: 1450,
    tractorRearOverhang: 920,
    couplerOffset: 480,
    minTurnRadius: 7200,
    trailerLength: 13800,
    trailerWidth: 2990,
    kingpinToRear: 10200,
    trailerFrontOverhang: 1550,
    trailerAxleCount: 4,
  },
  {
    id: 'preset-crane-25t',
    name: '25t ラフタークレーン (移動式クレーン)',
    nameVi: 'Xe cẩu bánh lốp 25 tấn (クレーン)',
    vehicleType: 'rigid',
    bodyStyle: 'crane',
    tractorWheelbase: 3650,
    tractorWidth: 2620,
    tractorFrontOverhang: 4150,
    tractorRearOverhang: 3350,
    couplerOffset: 0,
    minTurnRadius: 5300,
    trailerLength: 0,
    trailerWidth: 0,
    kingpinToRear: 0,
    trailerFrontOverhang: 0,
    trailerAxleCount: 0,
  },
  {
    id: 'preset-crane-70t',
    name: '70t ラフタークレーン (BESS揚重対応)',
    nameVi: 'Xe cẩu 70 tấn chuyên cẩu BESS (クレーン)',
    vehicleType: 'rigid',
    bodyStyle: 'crane',
    tractorWheelbase: 4200,
    tractorWidth: 2990,
    tractorFrontOverhang: 5100,
    tractorRearOverhang: 3900,
    couplerOffset: 0,
    minTurnRadius: 6500,
    trailerLength: 0,
    trailerWidth: 0,
    kingpinToRear: 0,
    trailerFrontOverhang: 0,
    trailerAxleCount: 0,
  },
];
