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

function normalizeVec(dx: number, dy: number): Point2D {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 1, y: 0 };
  return { x: dx / len, y: dy / len };
}

function cubicHermitePoint(
  p0: Point2D,
  t0: Point2D,
  p1: Point2D,
  t1: Point2D,
  t: number
): Point2D {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return {
    x: h00 * p0.x + h10 * t0.x + h01 * p1.x + h11 * t1.x,
    y: h00 * p0.y + h10 * t0.y + h01 * p1.y + h11 * t1.y,
  };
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

function buildRunSmoothCurve(
  pts: Point2D[],
  stepSizeMm: number,
  initialTangentDir: Point2D | null = null
): Point2D[] {
  if (pts.length < 2) return pts.map((p) => ({ ...p }));
  const dense: Point2D[] = [];

  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const segDist = distanceBetween(p1, p2);
    if (segDist < 1) continue;
    const subSteps = Math.max(8, Math.ceil(segDist / 120));

    if (i === 0 && initialTangentDir !== null) {
      const chordDir = normalizeVec(p2.x - p1.x, p2.y - p1.y);
      const endTangentDir =
        pts.length >= 3
          ? normalizeVec(pts[2].x - pts[0].x, pts[2].y - pts[0].y)
          : chordDir;
      const t0 = { x: initialTangentDir.x * segDist * 0.72, y: initialTangentDir.y * segDist * 0.72 };
      const t1 = { x: endTangentDir.x * segDist * 0.62, y: endTangentDir.y * segDist * 0.62 };
      for (let s = 0; s < subSteps; s++) {
        dense.push(cubicHermitePoint(p1, t0, p2, t1, s / subSteps));
      }
      continue;
    }

    const p0 =
      i === 0
        ? { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y }
        : pts[i - 1];
    const p3 =
      i + 2 < pts.length
        ? pts[i + 2]
        : {
            x: 2 * pts[pts.length - 1].x - pts[pts.length - 2].x,
            y: 2 * pts[pts.length - 1].y - pts[pts.length - 2].y,
          };

    for (let s = 0; s < subSteps; s++) {
      dense.push(catmullRomPoint(p0, p1, p2, p3, s / subSteps));
    }
  }
  dense.push(pts[pts.length - 1]);
  if (dense.length < 2) return dense;

  const resampled: Point2D[] = [dense[0]];
  let accumulated = 0;
  let prevPt = dense[0];

  for (let i = 1; i < dense.length; i++) {
    const currPt = dense[i];
    let d = distanceBetween(prevPt, currPt);
    while (accumulated + d >= stepSizeMm && d > 1e-6) {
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
  return resampled;
}

/**
 * Tractor-Trailer Bicycle Kinematic Solver.
 * Evaluates physically accurate forward driving and closed-loop non-holonomic reverse backing
 * (counter-steer -> arc tracking -> straighten out), swept envelopes, wheel tracks,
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

  const isTrailer =
    specs.vehicleType === 'tractor-trailer' &&
    specs.trailerLength > 0 &&
    specs.kingpinToRear > 0;
  const L1 = Math.max(1000, specs.tractorWheelbase);
  const W1 = Math.max(1000, specs.tractorWidth);
  const FOH1 = Math.max(200, specs.tractorFrontOverhang);
  const ROH1 = Math.max(200, specs.tractorRearOverhang);
  const dc = specs.couplerOffset;
  const Rmin = Math.max(2000, specs.minTurnRadius);

  const L2 = Math.max(0, specs.trailerLength);
  const W2 = Math.max(1000, specs.trailerWidth || W1);
  const FOH2 = Math.max(0, Math.min(specs.trailerFrontOverhang, Math.max(0, L2 - 1000)));
  const Lt = isTrailer ? Math.max(1000, Math.min(specs.kingpinToRear, Math.max(1000, L2 - FOH2))) : 1000;
  const ROH2 = isTrailer ? Math.max(0, L2 - FOH2 - Lt) : 0;

  const tractorHalfTrack = Math.max(400, (W1 - 300) / 2);
  const trailerHalfTrack = Math.max(400, (W2 - 300) / 2);

  // Physical maximum steering angle corresponding to specs.minTurnRadius
  const minRearAxleR = Math.max(
    1200,
    Math.sqrt(Math.max(1, Rmin * Rmin - L1 * L1)) - tractorHalfTrack
  );
  const maxPhysicalSteerRad = Math.min((50 * Math.PI) / 180, Math.atan(L1 / minRearAxleR));

  // Group consecutive waypoint edges sharing the same reverse flag
  interface DirectionRun {
    points: Point2D[];
    reverse: boolean;
  }
  const runs: DirectionRun[] = [];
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
  if (runs.length === 0) return emptyResult;

  const frames: SimulationFrame[] = [];
  const smoothPath: Array<Point2D & { reverse: boolean }> = [];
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

  let initialized = false;
  let x1 = runs[0].points[0].x;
  let y1 = runs[0].points[0].y;
  let theta1 = 0;
  let theta2 = 0;
  let prevKingpin: Point2D = { x: x1, y: y1 };

  const integrateTrailerFromKingpin = (newKingpin: Point2D) => {
    if (!isTrailer) {
      theta2 = theta1;
      prevKingpin = newKingpin;
      return;
    }
    const dxk = newKingpin.x - prevKingpin.x;
    const dyk = newKingpin.y - prevKingpin.y;
    const distK = Math.hypot(dxk, dyk);
    const subSteps = Math.max(1, Math.ceil(distK / 20));
    const stepDx = dxk / subSteps;
    const stepDy = dyk / subSteps;
    for (let s = 0; s < subSteps; s++) {
      // Exact no-lateral-slip RK2 integration at the trailer rear axle
      const k1 = (stepDy * Math.cos(theta2) - stepDx * Math.sin(theta2)) / Lt;
      const midTheta = theta2 + 0.5 * k1;
      const k2 = (stepDy * Math.cos(midTheta) - stepDx * Math.sin(midTheta)) / Lt;
      theta2 = normalizeAngle(theta2 + k2);
    }
    prevKingpin = newKingpin;
  };

  const pushFrame = (
    isRev: boolean,
    ds: number,
    dTheta1: number,
    explicitSteerRad: number | null,
    guidePathPt?: Point2D
  ) => {
    const pt: Point2D = { x: x1, y: y1 };
    const kingpin: Point2D = {
      x: pt.x + dc * Math.cos(theta1),
      y: pt.y + dc * Math.sin(theta1),
    };

    let effectiveTurnRadiusMm = Infinity;
    let steeringAngleDeg = 0;
    if (explicitSteerRad !== null) {
      steeringAngleDeg = radToDeg(explicitSteerRad);
      const absTan = Math.abs(Math.tan(explicitSteerRad));
      if (absTan > 1e-6) {
        const rearAxleTurnR = L1 / absTan;
        effectiveTurnRadiusMm = Math.sqrt(
          Math.pow(rearAxleTurnR + tractorHalfTrack, 2) + L1 * L1
        );
      }
    } else if (frames.length > 0 && ds > 1) {
      const kappa = Math.abs(dTheta1) / ds;
      if (kappa > 1e-7) {
        const rearAxleTurnR = 1 / kappa;
        effectiveTurnRadiusMm = Math.sqrt(
          Math.pow(rearAxleTurnR + tractorHalfTrack, 2) + L1 * L1
        );
        const signedKappa = dTheta1 / (isRev ? -ds : ds);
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

    const frameIdx = frames.length;
    if (turnRadiusViolation) {
      violations.push({
        frameIndex: frameIdx,
        x: pt.x,
        y: pt.y,
        type: 'turn-radius',
        actualValue: Math.round(effectiveTurnRadiusMm),
        limitValue: Rmin,
      });
    }
    if (jackknifeViolation) {
      violations.push({
        frameIndex: frameIdx,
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
      trailerFrontCorners = [trailerPoly.corners[0], trailerPoly.corners[1]];
    }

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

    // Continuous lateral swept-envelope projection onto frame cross-section (Lipschitz-continuous across S-curve inflections)
    const rightNx = -Math.sin(theta1);
    const rightNy = Math.cos(theta1);
    let minLat = Infinity;
    let maxLat = -Infinity;

    const considerCorner = (c: Point2D) => {
      const lat = (c.x - pt.x) * rightNx + (c.y - pt.y) * rightNy;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    };
    for (let ci = 0; ci < 4; ci++) considerCorner(tractorPoly.corners[ci]);
    if (isTrailer && trailerPoly) {
      for (let ci = 0; ci < 4; ci++) considerCorner(trailerPoly.corners[ci]);
    }
    outerEnvelopeLeft.push({
      x: pt.x + minLat * rightNx,
      y: pt.y + minLat * rightNy,
    });
    outerEnvelopeRight.push({
      x: pt.x + maxLat * rightNx,
      y: pt.y + maxLat * rightNy,
    });

    const pathAnchor = guidePathPt ?? pt;
    smoothPath.push({ x: pathAnchor.x, y: pathAnchor.y, reverse: isRev });

    frames.push({
      index: frameIdx,
      distanceMm: totalDistanceMm,
      reverse: isRev,
      tractorRearAxle: pt,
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
  };

  const stepSizeMm = 120;

  for (const run of runs) {
    if (run.points.length < 2) continue;

    if (!run.reverse || !isTrailer) {
      // Forward (tractor-trailer or rigid) OR Reverse (rigid truck):
      // Rear axle tracks smooth spline with exact heading continuity across gear cusps.
      const runPts = initialized
        ? [{ x: x1, y: y1 }, ...run.points.slice(1)]
        : run.points;
      const initTangent = initialized
        ? run.reverse
          ? { x: -Math.cos(theta1), y: -Math.sin(theta1) }
          : { x: Math.cos(theta1), y: Math.sin(theta1) }
        : null;

      const curve = buildRunSmoothCurve(runPts, stepSizeMm, initTangent);
      if (curve.length < 2) continue;

      if (!initialized) {
        x1 = curve[0].x;
        y1 = curve[0].y;
        const firstMoveAngle = Math.atan2(curve[1].y - curve[0].y, curve[1].x - curve[0].x);
        theta1 = run.reverse ? normalizeAngle(firstMoveAngle + Math.PI) : firstMoveAngle;
        theta2 = theta1;
        prevKingpin = {
          x: x1 + dc * Math.cos(theta1),
          y: y1 + dc * Math.sin(theta1),
        };
        initialized = true;
        pushFrame(run.reverse, 0, 0, 0);
      }

      for (let i = 1; i < curve.length; i++) {
        const prevPt = curve[i - 1];
        const pt = curve[i];
        const ds = distanceBetween(prevPt, pt);
        if (ds < 0.5) continue;
        totalDistanceMm += ds;

        const tangentAngle =
          i < curve.length - 1
            ? Math.atan2(curve[i + 1].y - prevPt.y, curve[i + 1].x - prevPt.x)
            : Math.atan2(pt.y - prevPt.y, pt.x - prevPt.x);
        const nextTheta1 = run.reverse
          ? normalizeAngle(tangentAngle + Math.PI)
          : tangentAngle;
        const dTheta1 = normalizeAngle(nextTheta1 - theta1);

        x1 = pt.x;
        y1 = pt.y;
        theta1 = nextTheta1;
        integrateTrailerFromKingpin({
          x: x1 + dc * Math.cos(theta1),
          y: y1 + dc * Math.sin(theta1),
        });
        pushFrame(run.reverse, ds, dTheta1, null);
      }
      continue;
    }

    // Articulated Tractor-Trailer REVERSE (run.reverse && isTrailer):
    // True non-holonomic closed-loop backing controller:
    // Trailer rear axle tracks the reverse guide curve while the tractor physically
    // counter-steers, holds articulation around curves, and chases/straightens behind the trailer.
    if (!initialized) {
      x1 = run.points[0].x;
      y1 = run.points[0].y;
      const firstMoveAngle = Math.atan2(
        run.points[1].y - run.points[0].y,
        run.points[1].x - run.points[0].x
      );
      theta1 = normalizeAngle(firstMoveAngle + Math.PI);
      theta2 = theta1;
      prevKingpin = {
        x: x1 + dc * Math.cos(theta1),
        y: y1 + dc * Math.sin(theta1),
      };
      initialized = true;
      pushFrame(true, 0, 0, 0);
    }

    const r2Start: Point2D = {
      x: prevKingpin.x - Lt * Math.cos(theta2),
      y: prevKingpin.y - Lt * Math.sin(theta2),
    };
    const backDir: Point2D = { x: -Math.cos(theta2), y: -Math.sin(theta2) };
    const cuspPt = run.points[0];
    const tailWps = run.points.slice(1);
    const lastWp = tailWps[tailWps.length - 1];

    const relLastX = lastWp.x - r2Start.x;
    const relLastY = lastWp.y - r2Start.y;
    const projLast = relLastX * backDir.x + relLastY * backDir.y;
    const latLast = Math.abs(-relLastX * backDir.y + relLastY * backDir.x);

    // Determine trailer target waypoints:
    // - Bay/gate backing or long reverse: trailer rear axle starts at r2Start and targets the user's reverse points.
    // - Short straight pull-back (< Lt - dc): translate reverse waypoints by (r2Start - cuspPt) so vehicle backs the exact requested distance.
    let targetWps: Point2D[];
    if (projLast > 1400 || latLast > 1800) {
      const filtered: Point2D[] = [];
      for (let idx = 0; idx < tailWps.length; idx++) {
        const w = tailWps[idx];
        const isLast = idx === tailWps.length - 1;
        const rx = w.x - r2Start.x;
        const ry = w.y - r2Start.y;
        const p = rx * backDir.x + ry * backDir.y;
        const l = Math.abs(-rx * backDir.y + ry * backDir.x);
        if (isLast || p > 900 || l > 1800) {
          filtered.push(w);
        }
      }
      targetWps = [r2Start, ...filtered];
    } else {
      const shiftX = r2Start.x - cuspPt.x;
      const shiftY = r2Start.y - cuspPt.y;
      targetWps = run.points.map((p) => ({ x: p.x + shiftX, y: p.y + shiftY }));
    }

    const realGuide = buildRunSmoothCurve(targetWps, stepSizeMm, backDir);
    if (realGuide.length < 2) continue;

    // Closed-loop backing parameters calibrated to vehicle geometry for critically damped straightening
    const lookaheadMm = Math.max(4200, Math.min(10200, Lt * 0.95));
    const lookaheadIdxOffset = Math.max(18, Math.round(lookaheadMm / stepSizeMm));

    // Virtual straight lead-out extension past final waypoint so lookahead straightens the trailer cleanly upon arrival
    const endTangent = normalizeVec(
      realGuide[realGuide.length - 1].x - realGuide[realGuide.length - 2].x,
      realGuide[realGuide.length - 1].y - realGuide[realGuide.length - 2].y
    );
    const guideWithLeadout: Point2D[] = [...realGuide];
    const leadoutSteps = Math.ceil(Math.max(8500, lookaheadMm * 1.5) / stepSizeMm);
    const realEndPt = realGuide[realGuide.length - 1];
    for (let k = 1; k <= leadoutSteps; k++) {
      guideWithLeadout.push({
        x: realEndPt.x + endTangent.x * k * stepSizeMm,
        y: realEndPt.y + endTangent.y * k * stepSizeMm,
      });
    }

    const realEndIdx = realGuide.length - 1;
    const realGuideLenMm = realEndIdx * stepSizeMm;
    const maxSteps = Math.max(40, Math.ceil((realGuideLenMm * 1.9 + 16000) / stepSizeMm));
    const kGamma = 2.45 / L1;
    const maxSteerRatePerStep = 1.45 * (stepSizeMm / 1000); // crawl-speed hydraulic steering
    let currentSteerRad = 0;
    let progressIdx = 0;

    for (let step = 0; step < maxSteps; step++) {
      const r2: Point2D = {
        x: prevKingpin.x - Lt * Math.cos(theta2),
        y: prevKingpin.y - Lt * Math.sin(theta2),
      };

      // Advance monotonic closest point on guide curve
      const searchEnd = Math.min(realEndIdx, progressIdx + 36);
      let bestIdx = progressIdx;
      let bestDistSq = Infinity;
      for (let j = progressIdx; j <= searchEnd; j++) {
        const dx = guideWithLeadout[j].x - r2.x;
        const dy = guideWithLeadout[j].y - r2.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = j;
        }
      }
      progressIdx = bestIdx;

      // Stop once trailer rear axle reaches the destination waypoint
      const distToEnd = distanceBetween(r2, realEndPt);
      const pastEndProj =
        (r2.x - realEndPt.x) * endTangent.x + (r2.y - realEndPt.y) * endTangent.y;
      if (progressIdx >= realEndIdx - 1 && (distToEnd < 420 || pastEndProj >= -120)) {
        break;
      }

      const lookIdx = Math.min(guideWithLeadout.length - 1, progressIdx + lookaheadIdxOffset);
      const pLook = guideWithLeadout[lookIdx];
      const lookDist = Math.max(1500, distanceBetween(r2, pLook));

      // Outer loop: Pure Pursuit on the trailer rear axle -> desired articulation angle gamma_des
      const psiLook = Math.atan2(pLook.y - r2.y, pLook.x - r2.x);
      const psiTrailerBack = normalizeAngle(theta2 + Math.PI);
      const alpha = normalizeAngle(psiLook - psiTrailerBack);
      const effectiveSinAlpha =
        Math.abs(alpha) > Math.PI / 2 ? Math.sign(alpha) : Math.sin(alpha);
      const kappa2Des = (2 * effectiveSinAlpha) / lookDist;

      const rawGammaDes = Math.atan(-Lt * kappa2Des);
      // Normal feasible backing (including tight 90-deg site entrances) stays <= 54 deg;
      // only if the requested reverse turn folds back past 108 deg over the tractor cab
      // (physically impossible without pulling forward) does it fold past 75 deg and flag jackknife.
      const impossibleFoldBack = Math.abs(alpha) > (108 * Math.PI) / 180;
      const gammaCapRad = impossibleFoldBack ? (86 * Math.PI) / 180 : (54 * Math.PI) / 180;
      const gammaDes = impossibleFoldBack
        ? -Math.sign(alpha) * ((82 * Math.PI) / 180)
        : Math.max(-gammaCapRad, Math.min(gammaCapRad, rawGammaDes));

      // Inner loop: Exact feedback linearization for tractor steering angle delta
      const gamma = normalizeAngle(theta1 - theta2);
      const denom = Math.max(0.35, 1 + (dc / Lt) * Math.cos(gamma));
      const tanDeltaCmd = (L1 / denom) * (Math.sin(gamma) / Lt - kGamma * (gammaDes - gamma));
      let targetSteerRad = Math.atan(tanDeltaCmd);

      // Respect physical steering lock (R_min)
      const steerLimitRad = maxPhysicalSteerRad * 0.96;
      targetSteerRad = Math.max(-steerLimitRad, Math.min(steerLimitRad, targetSteerRad));

      if (step === 0) {
        currentSteerRad = targetSteerRad;
      } else {
        const deltaDiff = targetSteerRad - currentSteerRad;
        if (Math.abs(deltaDiff) > maxSteerRatePerStep) {
          currentSteerRad += Math.sign(deltaDiff) * maxSteerRatePerStep;
        } else {
          currentSteerRad = targetSteerRad;
        }
      }

      // Exact non-holonomic RK2 sub-step integration (tractor rear axle moves backward at -1)
      const prevTheta1 = theta1;
      const subSteps = 6;
      const h = stepSizeMm / subSteps;
      const tanDelta = Math.tan(currentSteerRad);
      for (let s = 0; s < subSteps; s++) {
        const dTh1 = -(h / L1) * tanDelta;
        const midTh1 = theta1 + 0.5 * dTh1;
        x1 -= h * Math.cos(midTh1);
        y1 -= h * Math.sin(midTh1);
        theta1 = normalizeAngle(theta1 + dTh1);
        const newK: Point2D = {
          x: x1 + dc * Math.cos(theta1),
          y: y1 + dc * Math.sin(theta1),
        };
        const dxk = newK.x - prevKingpin.x;
        const dyk = newK.y - prevKingpin.y;
        const kt1 = (dyk * Math.cos(theta2) - dxk * Math.sin(theta2)) / Lt;
        const midT2 = theta2 + 0.5 * kt1;
        const kt2 = (dyk * Math.cos(midT2) - dxk * Math.sin(midT2)) / Lt;
        theta2 = normalizeAngle(theta2 + kt2);
        prevKingpin = newK;
      }

      totalDistanceMm += stepSizeMm;
      const stepDTheta1 = normalizeAngle(theta1 - prevTheta1);
      const updatedR2: Point2D = {
        x: prevKingpin.x - Lt * Math.cos(theta2),
        y: prevKingpin.y - Lt * Math.sin(theta2),
      };
      pushFrame(true, stepSizeMm, stepDTheta1, currentSteerRad, updatedR2);

      // Physical mechanical stop if jackknife exceeds 105 deg
      if (Math.abs(radToDeg(normalizeAngle(theta1 - theta2))) > 105) {
        break;
      }
    }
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

/**
 * Determines the physically realistic gear (Forward vs Reverse) when appending a new waypoint
 * in interactive drawing mode. If the new segment reverses sharply (>105 deg) against the previous
 * travel direction, automatically flips gear (Forward -> Reverse or Reverse -> Forward) so
 * 3-point backing into construction gates never spins the tractor 180 deg in place.
 */
export function resolveAutoGearForNextPoint(
  existingWaypoints: Waypoint[],
  nextPoint: Point2D,
  currentReverseMode: boolean
): { reverse: boolean; autoFlipped: boolean } {
  if (existingWaypoints.length < 2) {
    return { reverse: currentReverseMode, autoFlipped: false };
  }
  const prev = existingWaypoints[existingWaypoints.length - 1];
  const prevPrev = existingWaypoints[existingWaypoints.length - 2];

  const prevDx = prev.x - prevPrev.x;
  const prevDy = prev.y - prevPrev.y;
  const prevLen = Math.hypot(prevDx, prevDy);

  const newDx = nextPoint.x - prev.x;
  const newDy = nextPoint.y - prev.y;
  const newLen = Math.hypot(newDx, newDy);

  if (prevLen < 800 || newLen < 500) {
    return { reverse: currentReverseMode, autoFlipped: false };
  }

  const dot = (prevDx * newDx + prevDy * newDy) / (prevLen * newLen);
  // cos(105 deg) ≈ -0.2588: sharp turnback indicates a gear-change cusp (pull-past -> back-in)
  if (dot < -0.26) {
    const prevEdgeReverse = Boolean(prev.reverse);
    const flippedGear = !prevEdgeReverse;
    return {
      reverse: flippedGear,
      autoFlipped: flippedGear !== currentReverseMode,
    };
  }

  return { reverse: currentReverseMode, autoFlipped: false };
}

/**
 * Scans a waypoint chain and flips gear (Forward <-> Reverse) at any physically impossible
 * sharp reversal cusp (>105 deg turnback), preventing 180-deg tractor spins on drawn routes.
 */
export function assignAutoReverseCusps(waypoints: Waypoint[]): {
  waypoints: Waypoint[];
  cuspCount: number;
} {
  if (waypoints.length < 3) return { waypoints, cuspCount: 0 };
  const result: Waypoint[] = [{ ...waypoints[0] }, { ...waypoints[1] }];
  let currentRev = Boolean(waypoints[1].reverse);
  let cuspCount = 0;

  for (let i = 2; i < waypoints.length; i++) {
    const p0 = result[i - 2];
    const p1 = result[i - 1];
    const p2 = waypoints[i];

    const v1x = p1.x - p0.x;
    const v1y = p1.y - p0.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = p2.x - p1.x;
    const v2y = p2.y - p1.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 >= 800 && len2 >= 500) {
      const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
      if (dot < -0.26) {
        currentRev = !currentRev;
        cuspCount++;
      }
    }
    result.push({ ...p2, reverse: currentRev });
  }

  return { waypoints: result, cuspCount };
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

interface Box2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function computePolyBox(poly: Point2D[]): Box2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY };
}

function boxesOverlap(a: Box2D, b: Box2D): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/**
 * Checks every swept vehicle frame against user-drawn walls, buildings, trees, and poles.
 * Uses precomputed obstacle geometry + AABB broad-phase pruning for ~10-30x faster checks.
 */
export function detectObstacleCollisions(
  frames: SimulationFrame[],
  obstacles: SiteObstacle[]
): ObstacleCollision[] {
  if (frames.length === 0 || obstacles.length === 0) return [];
  const collisions: ObstacleCollision[] = [];

  // Broad-phase: precompute per-frame vehicle boxes once
  const frameCount = frames.length;
  const tractorBoxes: Box2D[] = new Array(frameCount);
  const trailerBoxes: Array<Box2D | null> = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    tractorBoxes[i] = computePolyBox(frames[i].tractorPoly.corners);
    trailerBoxes[i] = frames[i].trailerPoly
      ? computePolyBox(frames[i].trailerPoly!.corners)
      : null;
  }

  for (const obs of obstacles) {
    if (obs.kind === 'building' && obs.center) {
      const bPoly = obstacleBuildingCorners(obs);
      const bBox = computePolyBox(bPoly);
      for (let fIdx = 0; fIdx < frameCount; fIdx++) {
        const frame = frames[fIdx];
        const hitTractor =
          boxesOverlap(tractorBoxes[fIdx], bBox) &&
          polygonsIntersect(frame.tractorPoly.corners, bPoly);
        const hitTrailer =
          !hitTractor &&
          frame.trailerPoly !== null &&
          trailerBoxes[fIdx] !== null &&
          boxesOverlap(trailerBoxes[fIdx]!, bBox) &&
          polygonsIntersect(frame.trailerPoly.corners, bPoly);
        if (hitTractor || hitTrailer) {
          collisions.push({
            obstacleId: obs.id,
            obstacleLabel: obs.label,
            frameIndex: fIdx,
            x: obs.center.x,
            y: obs.center.y,
          });
          break;
        }
      }
    } else if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
      const halfT = (obs.thicknessMm ?? 250) / 2;
      const segs: Array<{ poly: Point2D[]; box: Box2D; midX: number; midY: number }> = [];
      let wallMinX = Infinity,
        wallMaxX = -Infinity,
        wallMinY = Infinity,
        wallMaxY = -Infinity;

      for (let s = 0; s < obs.points.length - 1; s++) {
        const a = obs.points[s];
        const b = obs.points[s + 1];
        const poly = wallSegmentCorners(a, b, halfT);
        const box = computePolyBox(poly);
        if (box.minX < wallMinX) wallMinX = box.minX;
        if (box.maxX > wallMaxX) wallMaxX = box.maxX;
        if (box.minY < wallMinY) wallMinY = box.minY;
        if (box.maxY > wallMaxY) wallMaxY = box.maxY;
        segs.push({ poly, box, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 });
      }
      const wallBox: Box2D = { minX: wallMinX, maxX: wallMaxX, minY: wallMinY, maxY: wallMaxY };

      let hitFound = false;
      for (let fIdx = 0; fIdx < frameCount && !hitFound; fIdx++) {
        const frame = frames[fIdx];
        const tOverlap = boxesOverlap(tractorBoxes[fIdx], wallBox);
        const trOverlap =
          frame.trailerPoly !== null &&
          trailerBoxes[fIdx] !== null &&
          boxesOverlap(trailerBoxes[fIdx]!, wallBox);
        if (!tOverlap && !trOverlap) continue;

        for (let s = 0; s < segs.length; s++) {
          const seg = segs[s];
          const hitTractor =
            tOverlap &&
            boxesOverlap(tractorBoxes[fIdx], seg.box) &&
            polygonsIntersect(frame.tractorPoly.corners, seg.poly);
          const hitTrailer =
            !hitTractor &&
            trOverlap &&
            boxesOverlap(trailerBoxes[fIdx]!, seg.box) &&
            polygonsIntersect(frame.trailerPoly!.corners, seg.poly);
          if (hitTractor || hitTrailer) {
            collisions.push({
              obstacleId: obs.id,
              obstacleLabel: obs.label,
              frameIndex: fIdx,
              x: seg.midX,
              y: seg.midY,
            });
            hitFound = true;
            break;
          }
        }
      }
    } else if ((obs.kind === 'tree' || obs.kind === 'pole') && obs.center) {
      const rad = obs.kind === 'tree' ? (obs.radiusMm ?? 900) * 0.35 : obs.radiusMm ?? 300;
      const cBox: Box2D = {
        minX: obs.center.x - rad,
        maxX: obs.center.x + rad,
        minY: obs.center.y - rad,
        maxY: obs.center.y + rad,
      };
      for (let fIdx = 0; fIdx < frameCount; fIdx++) {
        const frame = frames[fIdx];
        const hitTractor =
          boxesOverlap(tractorBoxes[fIdx], cBox) &&
          polygonIntersectsCircle(frame.tractorPoly.corners, obs.center, rad);
        const hitTrailer =
          !hitTractor &&
          frame.trailerPoly !== null &&
          trailerBoxes[fIdx] !== null &&
          boxesOverlap(trailerBoxes[fIdx]!, cBox) &&
          polygonIntersectsCircle(frame.trailerPoly.corners, obs.center, rad);
        if (hitTractor || hitTrailer) {
          collisions.push({
            obstacleId: obs.id,
            obstacleLabel: obs.label,
            frameIndex: fIdx,
            x: obs.center.x,
            y: obs.center.y,
          });
          break;
        }
      }
    }
  }

  return collisions;
}
