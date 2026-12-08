export type VehicleType = 'rigid' | 'tractor-trailer';

export interface VehicleSpecs {
  id: string;
  name: string;
  nameVi: string;
  vehicleType: VehicleType;
  // Tractor / Rigid Truck dimensions (all in mm)
  tractorWheelbase: number;      // ホイールベース L1
  tractorWidth: number;          // トラクタ全幅 W1
  tractorFrontOverhang: number;  // フロントオーバーハング FOH1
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

export type ViewMode = '2d' | '3d' | 'split';
export type CameraPreset3D = 'orbit' | 'top' | 'chase' | 'driver';
export type ObstacleKind = 'wall' | 'building' | 'tree' | 'pole';
export type WorkspaceSourceMode = 'blank' | 'pdf' | 'image' | 'cad' | 'sample';

export interface SiteObstacle {
  id: string;
  kind: ObstacleKind;
  label: string;
  // For 'wall': polyline points in world mm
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
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  fileName?: string;
  timestamp: string;
  appliedSpecsName?: string;
}

export const VEHICLE_PRESETS: VehicleSpecs[] = [
  {
    id: 'preset-4t',
    name: '4tトラック (標準ボディ)',
    nameVi: 'Xe tải 4 tấn (Thùng tiêu chuẩn)',
    vehicleType: 'rigid',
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
];
