import type { Point2D, SiteObstacle, Waypoint } from '../types/kiseki';

/**
 * Pre-loaded Japanese 9m-wide intersection + 9m gate site plan (in mm).
 * Main road runs horizontally (Y: -4500 to +4500, width = 9000mm).
 * Branch gate road turns right/south (X: 10500 to 19500, width = 9000mm, Y: 4500 to 23000)
 * with R=2500mm curb fillets at the corners.
 */
function buildArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number, steps = 12): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((startDeg + ((endDeg - startDeg) * i) / steps) * Math.PI) / 180;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

export const DEMO_ROAD_POLYLINES: Point2D[][] = [
  // Top curb of main horizontal road
  [
    { x: -26000, y: -4500 },
    { x: 32000, y: -4500 },
  ],
  // Bottom-left curb turning down into gate left edge (with R=2500mm fillet centered at (8000, 7000))
  [
    { x: -26000, y: 4500 },
    ...buildArc(8000, 7000, 2500, -90, 0, 14),
    { x: 10500, y: 23000 },
  ],
  // Bottom-right curb turning down into gate right edge (with R=2500mm fillet centered at (22000, 7000))
  [
    { x: 19500, y: 23000 },
    ...buildArc(22000, 7000, 2500, 180, 270, 14),
    { x: 32000, y: 4500 },
  ],
];

export const DEMO_GATE_PILLARS: Array<{ x: number; y: number; w: number; h: number }> = [
  { x: 9900, y: 8200, w: 600, h: 1200 },
  { x: 19500, y: 8200, w: 600, h: 1200 },
];

export const DEFAULT_DEMO_WAYPOINTS: Waypoint[] = [
  { id: 'wp-1', x: -10500, y: 800, reverse: false },
  { id: 'wp-2', x: 1500, y: 600, reverse: false },
  { id: 'wp-3', x: 10500, y: 1200, reverse: false },
  { id: 'wp-4', x: 14700, y: 5500, reverse: false },
  { id: 'wp-5', x: 15000, y: 12800, reverse: false },
  { id: 'wp-6', x: 15000, y: 20500, reverse: false },
];

export const DEFAULT_DEMO_OBSTACLES: SiteObstacle[] = [
  {
    id: 'obs-demo-guardhouse',
    kind: 'building',
    label: '守衛所 / Nhà bảo vệ',
    center: { x: 22400, y: 9800 },
    widthMm: 3400,
    depthMm: 2600,
    angleRad: 0,
    heightMm: 3100,
  },
  {
    id: 'obs-demo-wall',
    kind: 'wall',
    label: '境界塀 / Tường rào bãi',
    points: [
      { x: 8600, y: 10200 },
      { x: 8600, y: 22200 },
    ],
    thicknessMm: 280,
    heightMm: 2200,
  },
  {
    id: 'obs-demo-tree-1',
    kind: 'tree',
    label: '街路樹 1 / Cây xanh 1',
    center: { x: 3500, y: 7400 },
    radiusMm: 1350,
    heightMm: 5200,
  },
  {
    id: 'obs-demo-tree-2',
    kind: 'tree',
    label: '街路樹 2 / Cây xanh 2',
    center: { x: -7500, y: 7400 },
    radiusMm: 1200,
    heightMm: 4800,
  },
];
