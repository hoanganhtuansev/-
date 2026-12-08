import type {
  KinematicViolation,
  ObstacleCollision,
  Point2D,
  SimulationFrame,
  SimulationResult,
  SiteObstacle,
  VehiclePolygon,
  VehicleSpecs,
  Waypoint,
} from '../types/kiseki';

export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function distanceBetween(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Evaluate Catmull-Rom spline point for t in [0, 1] between p1 and p2.
 */
function catmullRomPoint(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/**
 * Splits waypoints into contiguous direction runs (forward or reverse)
 * and resamples each run smoothly at uniform stepSizeMm (default 200mm).
 */
export function buildSmoothPath(
  waypoints: Waypoint[],
  stepSizeMm = 200
): Array<Point2D & { reverse: boolean }> {
  if (waypoints.length < 2) {
    return waypoints.map((w) => ({ x: w.x, y: w.y, reverse: w.reverse }));
  }

  // Group consecutive edges sharing the same reverse flag
  interface Run {
    points: Point2D[];
    reverse: boolean;
  }

  const runs: Run[] = [];
  for (let i = 1; i < waypoints.length; i++) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    const rev = Boolean(curr.reverse);
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.reverse === rev) {
      lastRun.points.push({ x: curr.x, y: curr.y });
    } else {
      runs.push({
        points: [
          { x: prev.x, y: prev.y },
          { x: curr.x, y: curr.y },
        ],
        reverse: rev,
      });
    }
  }

  const result: Array<Point2D & { reverse: boolean }> = [];

  for (const run of runs) {
    const pts = run.points;
    if (pts.length < 2) continue;

    // Generate dense spline samples for this run
    const dense: Point2D[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = i === 0 ? { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y } : pts[i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 =
        i + 2 < pts.length
          ? pts[i + 2]
          : { x: 2 * pts[pts.length - 1].x - pts[pts.length - 2].x, y: 2 * pts[pts.length - 1].y - pts[pts.length - 2].y };

      const segDist = distanceBetween(p1, p2);
      const subSteps = Math.max(8, Math.ceil(segDist / 120));
      for (let s = 0; s < subSteps; s++) {
        dense.push(catmullRomPoint(p0, p1, p2, p3, s / subSteps));
      }
    }
    dense.push(pts[pts.length - 1]);

    // Resample dense polyline by uniform arc length stepSizeMm
    const resampled: Point2D[] = [dense[0]];
    let accumulated = 0;
    let prevPt = dense[0];

    for (let i = 1; i < dense.length; i++) {
      let currPt = dense[i];
      let d = distanceBetween(prevPt, currPt);
      while (accumulated + d >= stepSizeMm) {
        const remain = stepSizeMm - accumulated;
        const ratio = remain / d;
        const interp = {
          x: prevPt.x + (currPt.x - prevPt.x) * ratio,
          y: prevPt.y + (currPt.y - prevPt.y) * ratio,
        };
        resampled.push(interp);
        prevPt = interp;
        d = distanceBetween(prevPt, currPt);
        accumulated = 0;
      }
      accumulated += d;
      prevPt = currPt;
    }

    const lastDense = dense[dense.length - 1];
    if (distanceBetween(resampled[resampled.length - 1], lastDense) > 20) {
      resampled.push(lastDense);
    }

    for (let k = 0; k < resampled.length; k++) {
      // Avoid duplicating the exact cusp point between runs
      if (k === 0 && result.length > 0 && distanceBetween(result[result.length - 1], resampled[0]) < 10) {
        continue;
      }
      result.push({ x: resampled[k].x, y: resampled[k].y, reverse: run.reverse });
    }
  }

  return result;
}

function makeRectCorners(
  origin: Point2D,
  angle: number,
  frontDist: number,
  rearDist: number,
  halfWidth: number
): VehiclePolygon {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Local coordinates: +x forward, +y right (in screen/world coordinates where y increases downward, right vector is (-sin, cos))
  const toWorld = (lx: number, ly: number): Point2D => ({
    x: origin.x + lx * cos - ly * sin,
    y: origin.y + lx * sin + ly * cos,
  });
  return {
    corners: [
      toWorld(frontDist, -halfWidth), // FL
      toWorld(frontDist, halfWidth),  // FR
      toWorld(-rearDist, halfWidth),  // RR
      toWorld(-rearDist, -halfWidth), // RL
    ],
  };
}

function localOffset(origin: Point2D, angle: number, lx: number, ly: number): Point2D {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: origin.x + lx * cos - ly * sin,
    y: origin.y + lx * sin + ly * cos,
  };
}

/**
 * Tractor-Trailer Bicycle Kinematic Solver.
 * Evaluates swept trajectory, outer/inner body envelopes, wheel tracks,
 * gooseneck swing, minimum turning radius violations, and >75 deg jackknife warnings.
 */
export function simulateSweptPath(
  waypoints: Waypoint[],
  specs: VehicleSpecs
): SimulationResult {
  const emptyResult: SimulationResult = {
    frames: [],
    smoothPath: [],
    outerEnvelopeLeft: [],
    outerEnvelopeRight: [],
    tractorFrontLeftTireTrack: [],
    tractorFrontRightTireTrack: [],
    tractorRearLeftTireTrack: [],
    tractorRearRightTireTrack: [],
    trailerRearLeftTireTrack: [],
    trailerRearRightTireTrack: [],
    gooseneckLeftTrack: [],
    gooseneckRightTrack: [],
    violations: [],
    totalDistanceMm: 0,
    minEncounteredTurnRadiusMm: Infinity,
    maxArticulationDeg: 0,
  };

  if (waypoints.length < 2) {
    return emptyResult;
  }

  const smoothPath = buildSmoothPath(waypoints, 120);
  if (smoothPath.length < 2) {
    return emptyResult;
  }

  const isTrailer = specs.vehicleType === 'tractor-trailer' && specs.trailerLength > 0 && specs.kingpinToRear > 0;
  const L1 = Math.max(1000, specs.tractorWheelbase);
  const W1 = Math.max(1000, specs.tractorWidth);
  const FOH1 = Math.max(200, specs.tractorFrontOverhang);
  const ROH1 = Math.max(200, specs.tractorRearOverhang);
  const dc = specs.couplerOffset;
  const Rmin = Math.max(2000, specs.minTurnRadius);

  const L2 = Math.max(0, specs.trailerLength);
  const W2 = Math.max(1000, specs.trailerWidth || W1);
  const Lt = Math.max(1000, specs.kingpinToRear);
  const FOH2 = Math.max(0, specs.trailerFrontOverhang);
  const ROH2 = Math.max(200, L2 - FOH2 - Lt);

  const tractorHalfTrack = Math.max(400, (W1 - 300) / 2);
  const trailerHalfTrack = Math.max(400, (W2 - 300) / 2);

  // Compute initial tractor heading from first segment (reversed if first edge is reverse)
  const firstMoveAngle = Math.atan2(
    smoothPath[1].y - smoothPath[0].y,
    smoothPath[1].x - smoothPath[0].x
  );
  let theta1 = smoothPath[1].reverse ? normalizeAngle(firstMoveAngle + Math.PI) : firstMoveAngle;
  let theta2 = theta1; // Initially aligned straight

  let prevKingpin: Point2D = {
    x: smoothPath[0].x + dc * Math.cos(theta1),
    y: smoothPath[0].y + dc * Math.sin(theta1),
  };

  const frames: SimulationFrame[] = [];
  const violations: KinematicViolation[] = [];

  const outerEnvelopeLeft: Point2D[] = [];
  const outerEnvelopeRight: Point2D[] = [];
  const tractorFrontLeftTireTrack: Point2D[] = [];
  const tractorFrontRightTireTrack: Point2D[] = [];
  const tractorRearLeftTireTrack: Point2D[] = [];
  const tractorRearRightTireTrack: Point2D[] = [];
  const trailerRearLeftTireTrack: Point2D[] = [];
  const trailerRearRightTireTrack: Point2D[] = [];
  const gooseneckLeftTrack: Point2D[] = [];
  const gooseneckRightTrack: Point2D[] = [];

  let totalDistanceMm = 0;
  let minEncounteredTurnRadiusMm = Infinity;
  let maxArticulationDeg = 0;

  for (let i = 0; i < smoothPath.length; i++) {
    const pt = smoothPath[i];
    const isRev = i > 0 ? pt.reverse : smoothPath[1].reverse;

    let ds = 0;
    let dTheta1 = 0;

    if (i > 0) {
      const prevPt = smoothPath[i - 1];
      ds = distanceBetween(prevPt, pt);
      totalDistanceMm += ds;

      // Tangent angle of motion
      let tangentAngle: number;
      if (i < smoothPath.length - 1 && smoothPath[i + 1].reverse === isRev) {
        tangentAngle = Math.atan2(smoothPath[i + 1].y - prevPt.y, smoothPath[i + 1].x - prevPt.x);
      } else {
        tangentAngle = Math.atan2(pt.y - prevPt.y, pt.x - prevPt.x);
      }

      const nextTheta1 = isRev ? normalizeAngle(tangentAngle + Math.PI) : tangentAngle;
      dTheta1 = normalizeAngle(nextTheta1 - theta1);
      theta1 = nextTheta1;
    }

    const kingpin: Point2D = {
      x: pt.x + dc * Math.cos(theta1),
      y: pt.y + dc * Math.sin(theta1),
    };

    // Sub-step trailer kinematic integration for high accuracy even on tight turns
    if (i > 0 && isTrailer) {
      const dxk = kingpin.x - prevKingpin.x;
      const dyk = kingpin.y - prevKingpin.y;
      const distK = Math.hypot(dxk, dyk);
      const subSteps = Math.max(1, Math.ceil(distK / 25));
      const stepDx = dxk / subSteps;
      const stepDy = dyk / subSteps;

      for (let s = 0; s < subSteps; s++) {
        // RK2 Midpoint integration for dTheta2 = (dy_k * cos(theta2) - dx_k * sin(theta2)) / Lt
        const k1 = (stepDy * Math.cos(theta2) - stepDx * Math.sin(theta2)) / Lt;
        const midTheta = theta2 + 0.5 * k1;
        const k2 = (stepDy * Math.cos(midTheta) - stepDx * Math.sin(midTheta)) / Lt;
        theta2 = normalizeAngle(theta2 + k2);
      }
    } else if (!isTrailer) {
      theta2 = theta1;
    }

    prevKingpin = kingpin;

    // Turning radius & steering angle at this frame
    let effectiveTurnRadiusMm = Infinity;
    let steeringAngleDeg = 0;
    if (i > 0 && ds > 1) {
      const kappa = Math.abs(dTheta1) / ds;
      if (kappa > 1e-7) {
        const rearAxleTurnR = 1 / kappa;
        // Japanese standard outer front wheel turning radius:
        // R_outer = sqrt((R_rear + halfTrack)^2 + L1^2)
        effectiveTurnRadiusMm = Math.sqrt(
          Math.pow(rearAxleTurnR + tractorHalfTrack, 2) + L1 * L1
        );
        const signedKappa = dTheta1 / ds;
        steeringAngleDeg = radToDeg(Math.atan(L1 * signedKappa));
      }
    }

    const turnRadiusViolation =
      Number.isFinite(effectiveTurnRadiusMm) && effectiveTurnRadiusMm < Rmin;

    if (effectiveTurnRadiusMm < minEncounteredTurnRadiusMm) {
      minEncounteredTurnRadiusMm = effectiveTurnRadiusMm;
    }

    const artDeg = isTrailer ? radToDeg(normalizeAngle(theta1 - theta2)) : 0;
    const absArtDeg = Math.abs(artDeg);
    if (absArtDeg > maxArticulationDeg) {
      maxArticulationDeg = absArtDeg;
    }
    const jackknifeViolation = isTrailer && absArtDeg > 75;

    if (turnRadiusViolation) {
      violations.push({
        frameIndex: i,
        x: pt.x,
        y: pt.y,
        type: 'turn-radius',
        actualValue: Math.round(effectiveTurnRadiusMm),
        limitValue: Rmin,
      });
    }
    if (jackknifeViolation) {
      violations.push({
        frameIndex: i,
        x: kingpin.x,
        y: kingpin.y,
        type: 'jackknife',
        actualValue: Math.round(absArtDeg * 10) / 10,
        limitValue: 75,
      });
    }

    const tractorFrontAxle = localOffset(pt, theta1, L1, 0);
    const tractorPoly = makeRectCorners(pt, theta1, L1 + FOH1, ROH1, W1 / 2);

    const tractorFrontWheels: [Point2D, Point2D] = [
      localOffset(pt, theta1, L1, -tractorHalfTrack),
      localOffset(pt, theta1, L1, tractorHalfTrack),
    ];
    const tractorRearWheels: [Point2D, Point2D] = [
      localOffset(pt, theta1, 0, -tractorHalfTrack),
      localOffset(pt, theta1, 0, tractorHalfTrack),
    ];

    let trailerRearAxle: Point2D = { ...kingpin };
    let trailerPoly: VehiclePolygon | null = null;
    let trailerRearWheels: [Point2D, Point2D] | null = null;
    let trailerFrontCorners: [Point2D, Point2D] | null = null;

    if (isTrailer) {
      trailerRearAxle = localOffset(kingpin, theta2, -Lt, 0);
      trailerPoly = makeRectCorners(kingpin, theta2, FOH2, Lt + ROH2, W2 / 2);
      trailerRearWheels = [
        localOffset(kingpin, theta2, -Lt, -trailerHalfTrack),
        localOffset(kingpin, theta2, -Lt, trailerHalfTrack),
      ];
      trailerFrontCorners = [
        trailerPoly.corners[0], // FL
        trailerPoly.corners[1], // FR
      ];
    }

    // Track tire trajectories
    tractorFrontLeftTireTrack.push(tractorFrontWheels[0]);
    tractorFrontRightTireTrack.push(tractorFrontWheels[1]);
    tractorRearLeftTireTrack.push(tractorRearWheels[0]);
    tractorRearRightTireTrack.push(tractorRearWheels[1]);
    if (trailerRearWheels) {
      trailerRearLeftTireTrack.push(trailerRearWheels[0]);
      trailerRearRightTireTrack.push(trailerRearWheels[1]);
    }
    if (trailerFrontCorners) {
      gooseneckLeftTrack.push(trailerFrontCorners[0]);
      gooseneckRightTrack.push(trailerFrontCorners[1]);
    }

    // Smooth outer/inner body envelope:
    // On left/right turns, the tractor front outer corner traces the widest outer arc,
    // and the trailer rear inner corner traces the deepest inner cut-in (内輪差).
    // For DXF & vector lines, we take the tractor front outer corner on the outside of the turn,
    // and the trailer rear inner corner (or tractor rear inner if rigid) on the inside of the turn.
    const turningRight = steeringAngleDeg >= 0;
    if (isTrailer && trailerPoly) {
      if (turningRight) {
        outerEnvelopeLeft.push(tractorPoly.corners[0]);  // Tractor FL sweeps widest left
        outerEnvelopeRight.push(trailerPoly.corners[2]); // Trailer RR cuts deepest right
      } else {
        outerEnvelopeLeft.push(trailerPoly.corners[3]);  // Trailer RL cuts deepest left
        outerEnvelopeRight.push(tractorPoly.corners[1]); // Tractor FR sweeps widest right
      }
    } else {
      if (turningRight) {
        outerEnvelopeLeft.push(tractorPoly.corners[0]);  // FL
        outerEnvelopeRight.push(tractorPoly.corners[2]); // RR
      } else {
        outerEnvelopeLeft.push(tractorPoly.corners[3]);  // RL
        outerEnvelopeRight.push(tractorPoly.corners[1]); // FR
      }
    }

    frames.push({
      index: i,
      distanceMm: totalDistanceMm,
      reverse: isRev,
      tractorRearAxle: { x: pt.x, y: pt.y },
      tractorFrontAxle,
      kingpin,
      trailerRearAxle,
      tractorAngle: theta1,
      trailerAngle: theta2,
      articulationAngleDeg: artDeg,
      steeringAngleDeg,
      effectiveTurnRadiusMm,
      turnRadiusViolation,
      jackknifeViolation,
      tractorPoly,
      trailerPoly,
      tractorFrontWheels,
      tractorRearWheels,
      trailerRearWheels,
      trailerFrontCorners,
    });
  }

  return {
    frames,
    smoothPath,
    outerEnvelopeLeft,
    outerEnvelopeRight,
    tractorFrontLeftTireTrack,
    tractorFrontRightTireTrack,
    tractorRearLeftTireTrack,
    tractorRearRightTireTrack,
    trailerRearLeftTireTrack,
    trailerRearRightTireTrack,
    gooseneckLeftTrack,
    gooseneckRightTrack,
    violations,
    totalDistanceMm,
    minEncounteredTurnRadiusMm,
    maxArticulationDeg,
  };
}

function perpendicularDistance(pt: Point2D, lineStart: Point2D, lineEnd: Point2D): number {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return distanceBetween(pt, lineStart);
  const num = Math.abs(dy * pt.x - dx * pt.y + lineEnd.x * lineStart.y - lineEnd.y * lineStart.x);
  return num / Math.sqrt(lenSq);
}

function rdpSimplify(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let maxIdx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], points[0], points[points.length - 1]);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[points.length - 1]];
}

/**
 * Converts a raw dense freehand mouse stroke into clean, smooth editable waypoints.
 */
export function simplifyFreehandPath(
  rawPoints: Point2D[],
  reverse = false,
  epsilonMm = 500,
  minSpacingMm = 1400
): Waypoint[] {
  if (rawPoints.length < 2) return [];
  const simplified = rdpSimplify(rawPoints, epsilonMm);
  const filtered: Point2D[] = [simplified[0]];
  for (let i = 1; i < simplified.length - 1; i++) {
    if (distanceBetween(filtered[filtered.length - 1], simplified[i]) >= minSpacingMm) {
      filtered.push(simplified[i]);
    }
  }
  const last = simplified[simplified.length - 1];
  if (distanceBetween(filtered[filtered.length - 1], last) > 300) {
    filtered.push(last);
  }
  return filtered.map((p, idx) => ({
    id: `wp-free-${Date.now()}-${idx}`,
    x: Math.round(p.x),
    y: Math.round(p.y),
    reverse,
  }));
}

function polygonsIntersect(polyA: Point2D[], polyB: Point2D[]): boolean {
  const polys = [polyA, polyB];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const nx = -(p2.y - p1.y);
      const ny = p2.x - p1.x;

      let minA = Infinity,
        maxA = -Infinity;
      for (const p of polyA) {
        const proj = p.x * nx + p.y * ny;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }

      let minB = Infinity,
        maxB = -Infinity;
      for (const p of polyB) {
        const proj = p.x * nx + p.y * ny;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      if (maxA < minB || maxB < minA) return false;
    }
  }
  return true;
}

function distPointToSegment(pt: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return distanceBetween(pt, a);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  return distanceBetween(pt, { x: a.x + t * dx, y: a.y + t * dy });
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x,
      yi = poly[i].y;
    const xj = poly[j].x,
      yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polygonIntersectsCircle(poly: Point2D[], center: Point2D, radius: number): boolean {
  if (pointInPolygon(center, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    if (distPointToSegment(center, poly[i], poly[(i + 1) % poly.length]) <= radius) {
      return true;
    }
  }
  return false;
}

function obstacleBuildingCorners(obs: SiteObstacle): Point2D[] {
  const cx = obs.center?.x ?? 0;
  const cy = obs.center?.y ?? 0;
  const hw = (obs.widthMm ?? 3000) / 2;
  const hd = (obs.depthMm ?? 3000) / 2;
  const a = obs.angleRad ?? 0;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [
    { x: cx + (-hw * cos - -hd * sin), y: cy + (-hw * sin + -hd * cos) },
    { x: cx + (hw * cos - -hd * sin), y: cy + (hw * sin + -hd * cos) },
    { x: cx + (hw * cos - hd * sin), y: cy + (hw * sin + hd * cos) },
    { x: cx + (-hw * cos - hd * sin), y: cy + (-hw * sin + hd * cos) },
  ];
}

function wallSegmentCorners(a: Point2D, b: Point2D, halfThickness: number): Point2D[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * halfThickness;
  const ny = (dx / len) * halfThickness;
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ];
}

/**
 * Checks every swept vehicle frame against user-drawn walls, buildings, trees, and poles.
 */
export function detectObstacleCollisions(
  frames: SimulationFrame[],
  obstacles: SiteObstacle[]
): ObstacleCollision[] {
  if (frames.length === 0 || obstacles.length === 0) return [];
  const collisions: ObstacleCollision[] = [];

  for (const obs of obstacles) {
    let hitFound = false;
    for (let fIdx = 0; fIdx < frames.length && !hitFound; fIdx++) {
      const frame = frames[fIdx];
      const vehPolys = frame.trailerPoly
        ? [frame.tractorPoly.corners, frame.trailerPoly.corners]
        : [frame.tractorPoly.corners];

      for (const vPoly of vehPolys) {
        if (obs.kind === 'building' && obs.center) {
          const bPoly = obstacleBuildingCorners(obs);
          if (polygonsIntersect(vPoly, bPoly)) {
            collisions.push({
              obstacleId: obs.id,
              obstacleLabel: obs.label,
              frameIndex: fIdx,
              x: obs.center.x,
              y: obs.center.y,
            });
            hitFound = true;
            break;
          }
        } else if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
          const halfT = (obs.thicknessMm ?? 250) / 2;
          for (let s = 0; s < obs.points.length - 1; s++) {
            const wPoly = wallSegmentCorners(obs.points[s], obs.points[s + 1], halfT);
            if (polygonsIntersect(vPoly, wPoly)) {
              collisions.push({
                obstacleId: obs.id,
                obstacleLabel: obs.label,
                frameIndex: fIdx,
                x: (obs.points[s].x + obs.points[s + 1].x) / 2,
                y: (obs.points[s].y + obs.points[s + 1].y) / 2,
              });
              hitFound = true;
              break;
            }
          }
        } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
          const rad = obs.kind === 'tree' ? (obs.radiusMm ?? 900) * 0.35 : obs.radiusMm ?? 300;
          if (polygonIntersectsCircle(vPoly, obs.center, rad)) {
            collisions.push({
              obstacleId: obs.id,
              obstacleLabel: obs.label,
              frameIndex: fIdx,
              x: obs.center.x,
              y: obs.center.y,
            });
            hitFound = true;
            break;
          }
        }
        if (hitFound) break;
      }
    }
  }

  return collisions;
}
