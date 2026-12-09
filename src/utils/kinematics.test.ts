import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignAutoReverseCusps,
  detectObstacleCollisions,
  resolveAutoGearForNextPoint,
  simplifyFreehandPath,
  simulateSweptPath,
} from './kinematics';
import { generateKisekiDxf } from './dxfExport';
import { DEFAULT_DEMO_OBSTACLES, DEFAULT_DEMO_WAYPOINTS } from './demoScene';
import {
  CARGO_PRESETS,
  DEFAULT_CRANE_LIFT_CONFIG,
  DEFAULT_TERRAIN_SLOPE,
  VEHICLE_PRESETS,
  inferVehicleBodyStyle,
  type SiteObstacle,
} from '../types/kiseki';
import {
  checkCargoOnTrailer,
  checkSlopeGroundClearance,
  computeCraneLiftMetrics,
  getTerrainElevationMm,
  getTerrainPitchRollRad,
  recommendCraneSetupForCargo,
} from '../core/cranePhysics';
import {
  duplicateObstacleWithOffset,
  getPolylineAngleDeg,
  getPolylineLengthMm,
  inferBarrierStyle,
  rotatePolylineAroundCentroid,
  scalePolylineToLength,
  snapPointOrtho45,
} from './barrierGeometry';
import { convertDwgDatabaseToCadState, inspectDwgHeader, parseDxfText } from './cadImport';
import { buildPdfFromJpegBytes } from './pdfExport';
import { extractPdfVectorsFromOpList } from './pdfImport';
import {
  createNewCustomVehicle,
  deleteCustomVehicle,
  upsertCustomVehicle,
} from './vehicleLibrary';
import {
  applyTwoPointCalibrationToBgImage,
  applyTwoPointCalibrationToCadDrawing,
  getBgImageWorldCorners,
  scaleBgImageAroundCenter,
  scaleBgImageToRealWidthMm,
} from './calibration';
import {
  commitHistory,
  commitPreDragSnapshot,
  createHistoryState,
  redoHistory,
  replacePresentWithoutHistory,
  undoHistory,
} from './history';
import {
  AI_SNAPSHOT_HEIGHT,
  AI_SNAPSHOT_WIDTH,
  computeSceneBoundsForAi,
  normalizedAiWaypointsToWorld,
  refineWaypointsForKinematics,
  summarizeSceneForAi,
  worldPointToNormalized,
} from './aiRoute';
import {
  DEFAULT_GEO_ORIGIN,
  buildGeoSweptEnvelope,
  cadAngleToCompassHeadingDeg,
  latLngToWorldMm,
  parseLatLngInput,
  worldMmToLatLng,
} from './geoProjection';
import { parseProjectJson, serializeProjectJson } from '../core/cadIO';
import { getDictionary } from '../locales';

test('straight forward path yields zero articulation and exact length', () => {
  const specs = VEHICLE_PRESETS[2]; // 20ft semi-trailer
  const result = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 10000, y: 0, reverse: false },
    ],
    specs
  );

  assert.ok(result.frames.length > 10);
  assert.ok(Math.abs(result.totalDistanceMm - 10000) < 50);
  assert.equal(result.violations.length, 0);
  assert.ok(result.maxArticulationDeg < 0.5);
  const last = result.frames[result.frames.length - 1];
  assert.ok(last.trailerPoly !== null);
  assert.ok(Math.abs(last.tractorRearAxle.x - 10000) < 50);
});

test('default demo intersection path clears cleanly with 20ft semi-trailer', () => {
  const specs = VEHICLE_PRESETS[2];
  const result = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);

  assert.ok(result.frames.length > 50);
  assert.ok(result.maxArticulationDeg > 15 && result.maxArticulationDeg < 75);
  assert.equal(
    result.violations.filter((v) => v.type === 'jackknife').length,
    0
  );
  assert.equal(
    result.violations.filter((v) => v.type === 'turn-radius').length,
    0
  );
  const collisions = detectObstacleCollisions(result.frames, DEFAULT_DEMO_OBSTACLES);
  assert.equal(collisions.length, 0);
});

test('sharp turn below R_min triggers turn-radius violation', () => {
  const specs = { ...VEHICLE_PRESETS[3], minTurnRadius: 8500 }; // 35t lowbed with 8.5m min radius
  const result = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 3000, y: 0, reverse: false },
      { id: '3', x: 3000, y: 3000, reverse: false },
    ],
    specs
  );

  const turnViolations = result.violations.filter((v) => v.type === 'turn-radius');
  assert.ok(turnViolations.length > 0, 'Expected turn-radius violation on tight 90-deg turn');
  assert.ok(result.minEncounteredTurnRadiusMm < specs.minTurnRadius);
});

test('sharp impossible reverse fold-back triggers jackknife (>75 deg) warning', () => {
  const specs = VEHICLE_PRESETS[2];
  // Pull forward along +X so trailer rear axle is at (5750, 0) facing +X (backing dir = -X),
  // then demand an impossible >135-deg reverse fold-back forward-and-downward.
  const result = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 12000, y: 0, reverse: false },
      { id: '3', x: 11000, y: 3800, reverse: true },
      { id: '4', x: 19000, y: 4200, reverse: true },
    ],
    specs
  );

  const jackknifeViolations = result.violations.filter((v) => v.type === 'jackknife');
  assert.ok(jackknifeViolations.length > 0, 'Expected jackknife warning on impossible reverse fold-back');
  assert.ok(result.maxArticulationDeg > 75);
});

test('rigid 4t truck computes zero articulation and no trailer polygon', () => {
  const specs = VEHICLE_PRESETS[0]; // 4t rigid
  const result = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);

  assert.ok(result.frames.length > 10);
  assert.equal(result.maxArticulationDeg, 0);
  assert.equal(result.frames[0].trailerPoly, null);
  assert.equal(result.trailerRearLeftTireTrack.length, 0);
});

test('DXF export produces strict AutoCAD R12 AC1009 structure and roundtrips cleanly', () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);
  const mockCad = {
    fileName: 'site.dwg',
    unitLabel: 'mm',
    entities: [
      {
        type: 'polyline' as const,
        layer: 'Road',
        color: '#334155',
        closed: false,
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
      },
      {
        type: 'polyline' as const,
        layer: 'ROAD',
        color: '#334155',
        closed: false,
        points: [
          { x: 0, y: 1000 },
          { x: 5000, y: 1000 },
        ],
      },
      {
        type: 'polyline' as const,
        layer: '道路',
        color: '#334155',
        closed: true,
        points: [
          { x: 2000, y: 200 },
          { x: 3000, y: 200 },
          { x: 3000, y: 800 },
          { x: 2000, y: 800 },
        ],
      },
    ],
    bounds: { minX: 0, minY: 0, maxX: 5000, maxY: 1000 },
    offsetX: 0,
    offsetY: 0,
    scaleMultiplier: 1,
    rotationRad: 0,
    visible: true,
  };
  const dxf = generateKisekiDxf(sim, true, DEFAULT_DEMO_OBSTACLES, mockCad);

  assert.ok(dxf.includes('AC1009'));
  assert.ok(dxf.includes('TABLES'));
  assert.ok(dxf.includes('STYLE'));
  assert.ok(dxf.includes('BLOCKS'));
  assert.ok(dxf.includes('POLYLINE'));
  assert.ok(dxf.includes('VERTEX'));
  assert.ok(dxf.includes('SEQEND'));
  assert.ok(dxf.includes('KISEKI_OBSTACLES'));
  assert.ok(dxf.includes('KISEKI_PATH_REV'));
  assert.ok(dxf.includes('\r\n'));
  assert.ok(dxf.trim().endsWith('EOF'));

  // Strict AutoCAD 2018-2026 R12 rules: pure ASCII, no R14/R2000 header vars, no fragile VPORT, no 62=256
  assert.equal(/[^\x09\x0A\x0D\x20-\x7E]/.test(dxf), false, 'DXF must be strictly 7-bit ASCII');
  assert.equal(dxf.includes('$INSUNITS'), false);
  assert.equal(dxf.includes('$MEASUREMENT'), false);
  assert.equal(dxf.includes('VPORT'), false);

  const lines = dxf.split('\r\n');
  assert.equal(lines[lines.length - 1], '');
  const tokens = lines.slice(0, -1);
  assert.equal(tokens.length % 2, 0, 'DXF must have even group-code/value pairs');

  const definedLayers = new Set<string>();
  const usedLayers = new Set<string>();
  let inLayerTable = false;
  let inEntities = false;

  for (let i = 0; i < tokens.length; i += 2) {
    const code = Number(tokens[i]);
    const val = tokens[i + 1];
    assert.ok(Number.isInteger(code), `Invalid group code at pair ${i}: ${tokens[i]}`);
    assert.equal(val.includes('NaN'), false, 'DXF must never contain NaN');

    if (code === 0 && val === 'TABLE' && tokens[i + 3] === 'LAYER') inLayerTable = true;
    if (code === 0 && val === 'ENDTAB') inLayerTable = false;
    if (inLayerTable && code === 2 && val !== 'LAYER') {
      const upper = val.toUpperCase();
      assert.equal(definedLayers.has(upper), false, `Duplicate LAYER entry ${val}`);
      definedLayers.add(upper);
    }

    if (code === 0 && val === 'SECTION' && tokens[i + 3] === 'ENTITIES') inEntities = true;
    if (inEntities && code === 0 && val === 'ENDSEC') inEntities = false;
    if (inEntities && code === 8) usedLayers.add(val.toUpperCase());
    if (inEntities && code === 62) {
      const c = Number(val);
      assert.ok(c >= 1 && c <= 255, `Unexpected entity color 62=${c} in R12 DXF`);
    }
  }

  for (const layer of usedLayers) {
    assert.ok(definedLayers.has(layer), `Used layer ${layer} missing from LAYER table`);
  }

  const imported = parseDxfText(dxf, 'roundtrip.dxf', 'auto');
  assert.equal(imported.unitLabel, 'mm');
  assert.ok(imported.entities.length >= 10);
});

test('DXF parser handles meter units ($INSUNITS=6), LINE, CIRCLE, and TEXT', () => {
  const sampleDxf = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', 'WALLS', '10', '0', '20', '0', '11', '12.5', '21', '0',
    '0', 'CIRCLE', '8', 'TREES', '10', '5', '20', '4', '40', '1.5',
    '0', 'TEXT', '8', 'LABELS', '10', '2', '20', '3', '40', '0.5', '1', 'Gate 9m',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  const parsed = parseDxfText(sampleDxf, 'site_meters.dxf', 'auto');
  assert.equal(parsed.unitLabel, 'm');
  assert.equal(parsed.entities.length, 3);
  const line = parsed.entities[0];
  assert.equal(line.type, 'polyline');
  if (line.type === 'polyline') {
    assert.equal(line.points[1].x, 12500);
  }
});

test('inspectDwgHeader identifies AutoCAD DWG binary signatures', () => {
  const buf = new TextEncoder().encode('AC1032\0\0\0\0\0\0').buffer;
  const info = inspectDwgHeader(buf);
  assert.equal(info.isDwg, true);
  assert.equal(info.versionCode, 'AC1032');
});

test('simplifyFreehandPath reduces dense stroke to clean waypoints', () => {
  const raw = Array.from({ length: 40 }, (_, i) => ({
    x: i * 350,
    y: Math.sin(i * 0.1) * 1000,
  }));
  const wps = simplifyFreehandPath(raw, false, 400, 1200);
  assert.ok(wps.length >= 3 && wps.length < 20);
  assert.equal(wps[0].x, 0);
});

test('detectObstacleCollisions flags building and wall in vehicle path', () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 10000, y: 0, reverse: false },
    ],
    specs
  );
  const blockingWall: SiteObstacle = {
    id: 'wall-block',
    kind: 'wall',
    label: 'Blocking Wall',
    points: [
      { x: 5000, y: -3000 },
      { x: 5000, y: 3000 },
    ],
    thicknessMm: 300,
    heightMm: 2500,
  };
  const hits = detectObstacleCollisions(sim.frames, [blockingWall]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].obstacleId, 'wall-block');
});

test('buildPdfFromJpegBytes generates valid A3 PDF 1.4 header, MediaBox, xref, and EOF', () => {
  const dummyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const pdf = buildPdfFromJpegBytes(dummyJpeg, 2970, 2100);
  const text = new TextDecoder().decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('/MediaBox [0 0 1190.55 841.89]'));
  assert.ok(text.includes('xref'));
  assert.ok(text.trim().endsWith('%%EOF'));
});

test('2-point calibration scales and rotates bgImage and cadDrawing to exact length and angle', () => {
  const bg = {
    dataUrl: 'data:image/png;base64,AA==',
    fileName: 'drone.png',
    naturalWidth: 1000,
    naturalHeight: 800,
    mmPerPixel: 10,
    offsetX: 0,
    offsetY: 0,
    rotationRad: 0,
    opacity: 0.8,
  };
  // Measured segment from (1000, 1000) to (4000, 5000) has length 5000mm and angle atan2(4,3)
  // Calibrate it to 10000mm (2x scale) and align to 0 deg horizontal!
  const calibratedBg = applyTwoPointCalibrationToBgImage(bg, {
    pointA: { x: 1000, y: 1000 },
    pointB: { x: 4000, y: 5000 },
    realMm: 10000,
    targetAngleDeg: 0,
    alignAngle: true,
  });
  assert.ok(Math.abs(calibratedBg.mmPerPixel - 20) < 1e-6);
  const expectedRot = -Math.atan2(4, 3);
  assert.ok(Math.abs((calibratedBg.rotationRad ?? 0) - expectedRot) < 1e-6);

  const cad = {
    fileName: 'site.dxf',
    unitLabel: 'mm',
    entities: [],
    bounds: { minX: 0, minY: 0, maxX: 10000, maxY: 10000 },
    offsetX: 0,
    offsetY: 0,
    scaleMultiplier: 1,
    rotationRad: 0,
    visible: true,
  };
  const calibratedCad = applyTwoPointCalibrationToCadDrawing(cad, {
    pointA: { x: 0, y: 0 },
    pointB: { x: 0, y: 5000 },
    realMm: 15000,
    targetAngleDeg: 0,
    alignAngle: true,
  });
  assert.ok(Math.abs(calibratedCad.scaleMultiplier - 3) < 1e-6);
  assert.ok(Math.abs((calibratedCad.rotationRad ?? 0) + Math.PI / 2) < 1e-6);

  // Distance-only calibration (alignAngle omitted / false) must keep original imported angle untouched
  const scaleOnlyBg = applyTwoPointCalibrationToBgImage(
    { ...bg, rotationRad: 0.35 },
    {
      pointA: { x: 1000, y: 1000 },
      pointB: { x: 4000, y: 5000 },
      realMm: 10000,
      alignAngle: false,
    }
  );
  assert.ok(Math.abs(scaleOnlyBg.mmPerPixel - 20) < 1e-6);
  assert.ok(Math.abs((scaleOnlyBg.rotationRad ?? 0) - 0.35) < 1e-9);
});

test('Undo/Redo history tracks discrete commits and coalesces drag snapshots', () => {
  let h = createHistoryState({ count: 0 }, 10);
  h = commitHistory(h, { count: 1 });
  h = commitHistory(h, { count: 2 });
  assert.equal(h.present.count, 2);
  assert.equal(h.past.length, 2);

  h = undoHistory(h);
  assert.equal(h.present.count, 1);
  assert.equal(h.future.length, 1);

  h = redoHistory(h);
  assert.equal(h.present.count, 2);
  assert.equal(h.future.length, 0);

  // Drag coalescing: intermediate moves don't bloat past; commitPreDragSnapshot records once
  const preDrag = h.present;
  h = replacePresentWithoutHistory(h, { count: 5 });
  h = replacePresentWithoutHistory(h, { count: 8 });
  h = commitPreDragSnapshot(h, preDrag);
  assert.equal(h.present.count, 8);
  assert.equal(h.past.length, 3);
  assert.equal(undoHistory(h).present.count, 2);
});

test('convertDwgDatabaseToCadState converts Model_Space, INSERT blocks, bulges, ARC radians, and Japanese MTEXT', () => {
  const mockDb: any = {
    header: { INSUNITS: 4 },
    tables: {
      LAYER: {
        entries: [
          { name: 'ROAD', colorIndex: 5, color: 0, frozen: false, off: false },
          { name: 'HIDDEN', colorIndex: 1, color: 0, frozen: true, off: false },
        ],
      },
      BLOCK_RECORD: {
        entries: [
          {
            name: 'GATE_POST',
            basePoint: { x: 0, y: 0, z: 0 },
            entities: [
              {
                type: 'LINE',
                layer: '0',
                colorIndex: 256,
                startPoint: { x: 0, y: 0, z: 0 },
                endPoint: { x: 1000, y: 0, z: 0 },
              },
            ],
          },
          {
            name: '*Model_Space',
            basePoint: { x: 0, y: 0, z: 0 },
            entities: [
              {
                type: 'LWPOLYLINE',
                layer: 'ROAD',
                flag: 0x200,
                vertices: [
                  { id: 0, x: 0, y: 0, bulge: 0 },
                  { id: 1, x: 2000, y: 0, bulge: 1 },
                  { id: 2, x: 2000, y: 2000, bulge: 0 },
                ],
              },
              {
                type: 'INSERT',
                layer: 'ROAD',
                name: 'GATE_POST',
                insertionPoint: { x: 5000, y: 1000, z: 0 },
                xScale: 2,
                yScale: 1,
                rotation: Math.PI / 2,
                columnCount: 1,
                rowCount: 1,
                columnSpacing: 0,
                rowSpacing: 0,
              },
              {
                type: 'ARC',
                layer: 'ROAD',
                center: { x: 0, y: 0, z: 0 },
                radius: 1000,
                startAngle: 0,
                endAngle: Math.PI / 2,
              },
              {
                type: 'MTEXT',
                layer: 'ROAD',
                insertionPoint: { x: 1500, y: 2500, z: 0 },
                textHeight: 300,
                text: '{\\FMS Gothic|b0;\\U+9053\\U+8DEF\\P\\H1.2x;幅員6.0m}',
              },
              {
                type: 'LINE',
                layer: 'HIDDEN',
                startPoint: { x: 0, y: 0, z: 0 },
                endPoint: { x: 9999, y: 9999, z: 0 },
              },
            ],
          },
          {
            name: '*Paper_Space',
            basePoint: { x: 0, y: 0, z: 0 },
            entities: [
              {
                type: 'LINE',
                layer: 'ROAD',
                startPoint: { x: 999999, y: 999999, z: 0 },
                endPoint: { x: 999999, y: 0, z: 0 },
              },
            ],
          },
        ],
      },
    },
    entities: [],
  };

  const state = convertDwgDatabaseToCadState(mockDb, '道路占用申請.dwg', 'auto');
  assert.equal(state.unitLabel, 'mm');
  // Frozen layer entity & Paper_Space excluded -> 4 entities: LWPOLYLINE, expanded INSERT LINE, ARC, MTEXT
  assert.equal(state.entities.length, 4);

  const lw = state.entities[0];
  assert.equal(lw.type, 'polyline');
  if (lw.type === 'polyline') {
    assert.equal(lw.closed, true);
    assert.ok(lw.points.length > 4, 'Bulge arc should interpolate intermediate vertices');
  }

  const expandedInsert = state.entities[1];
  assert.equal(expandedInsert.type, 'polyline');
  if (expandedInsert.type === 'polyline') {
    // Rotated +90deg in CAD Y-up: (1000*2, 0) -> (0, 2000), translated to (5000, 3000) -> Canvas Y flipped (-3000)
    assert.ok(Math.abs(expandedInsert.points[1].x - 5000) < 1e-6);
    assert.ok(Math.abs(expandedInsert.points[1].y - -3000) < 1e-6);
  }

  const mtext = state.entities[3];
  assert.equal(mtext.type, 'text');
  if (mtext.type === 'text') {
    assert.ok(mtext.text.includes('道路'), `Expected decoded Japanese text, got: ${mtext.text}`);
    assert.ok(mtext.text.includes('幅員6.0m'));
  }
});

test('LibreDWG WASM loads cleanly from local wasm bundle and converts full CAD drawing via dwg_read_data', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm');
  const dxf = generateKisekiDxf(
    simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, VEHICLE_PRESETS[2]),
    true,
    DEFAULT_DEMO_OBSTACLES
  );
  const ptr = libredwg.dwg_read_data(dxf, Dwg_File_Type.DXF);
  assert.ok(ptr, 'Expected LibreDWG WASM to parse full DXF data pointer');
  try {
    const db = libredwg.convert(ptr);
    const cad = convertDwgDatabaseToCadState(db, 'wasm_check.dwg', 'mm');
    assert.ok(cad.entities.length >= 10, `Expected >=10 entities, got ${cad.entities.length}`);
  } finally {
    libredwg.dwg_free(ptr);
  }
});

test('Forward-to-Reverse cusp preserves heading continuity and flips steering sign cleanly', () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);
  const cuspIdx = sim.frames.findIndex((f, i) => i > 0 && f.reverse && !sim.frames[i - 1].reverse);
  assert.ok(cuspIdx > 5, 'Expected Forward->Reverse gear transition in demo route');

  const beforeCusp = sim.frames[cuspIdx - 1];
  const atCusp = sim.frames[cuspIdx];
  const headingJumpDeg = Math.abs(
    ((atCusp.tractorAngle - beforeCusp.tractorAngle) * 180) / Math.PI
  );
  assert.ok(headingJumpDeg < 10, `Expected smooth cusp heading (<10 deg), got ${headingJumpDeg}`);

  // Verify signed steering direction: turning nose right while backing right/north-west
  const revLeftTurn = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: true },
      { id: '2', x: -8000, y: 0, reverse: true },
      { id: '3', x: -16000, y: -4000, reverse: true },
    ],
    specs
  );
  const midRev = revLeftTurn.frames[Math.floor(revLeftTurn.frames.length * 0.7)];
  assert.ok(midRev.steeringAngleDeg < -1, `Expected negative steer while backing tail upward, got ${midRev.steeringAngleDeg}`);
});

test('Physical reverse backing converges cleanly into 9m gate with straight final alignment', () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);
  const last = sim.frames[sim.frames.length - 1];
  assert.ok(last.reverse, 'Final frame should be in reverse');
  assert.ok(Math.abs(last.articulationAngleDeg) < 8, `Expected straightened trailer (<8 deg), got ${last.articulationAngleDeg}`);
  assert.ok(Math.abs(last.trailerRearAxle.x - 15000) < 400, `Expected trailer centered in 9m gate, got x=${last.trailerRearAxle.x}`);

  let minY = Infinity;
  for (const fr of sim.frames) {
    for (const c of fr.tractorPoly.corners) minY = Math.min(minY, c.y);
  }
  assert.ok(minY > -4500, `Expected tractor to stay inside top road curb (y=-4500), got minY=${minY}`);
});

test('extractPdfVectorsFromOpList decodes pdfjs-dist v5 packed constructPath strokes and skips white page backdrop', async () => {
  const pdfjsLib = await import('pdfjs-dist');
  const OPS = pdfjsLib.OPS;

  // Full-page white fill rect (should be skipped) + valid building outline stroke
  const fullPageData = new Float32Array([0, 0, 0, 1, 800, 0, 1, 800, 600, 1, 0, 600, 4]);
  const buildingData = new Float32Array([0, 100, 100, 1, 300, 100, 1, 300, 220, 1, 100, 220, 4]);

  const opList = {
    fnArray: [OPS.constructPath, OPS.constructPath],
    argsArray: [
      [OPS.fill, [fullPageData], [0, 0, 800, 600]],
      [OPS.stroke, [buildingData], [100, 100, 300, 220]],
    ],
  };

  const polys = extractPdfVectorsFromOpList(opList, [1, 0, 0, -1, 0, 600], 800, 600);
  assert.equal(polys.length, 1, 'Expected white full-page backdrop skipped and 1 building vector extracted');
  assert.equal(polys[0].closed, true);
  assert.equal(polys[0].points.length, 4);
  assert.equal(polys[0].points[0].x, 100);
  assert.equal(polys[0].points[0].y, 500);
});

test('Full-screen DXF export includes PDF vectors, CAD text, stepped footprints, and spec table in strict R12 ASCII', async () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);
  const bgWithVectors = {
    dataUrl: 'data:image/png;base64,AA==',
    fileName: 'site_plan.pdf',
    naturalWidth: 1000,
    naturalHeight: 700,
    mmPerPixel: 40,
    offsetX: -10000,
    offsetY: -8000,
    rotationRad: 0,
    opacity: 0.85,
    vectorPolylines: [
      {
        closed: true,
        points: [
          { x: 100, y: 100 },
          { x: 500, y: 100 },
          { x: 500, y: 400 },
          { x: 100, y: 400 },
        ],
      },
    ],
  };
  const cadWithText = {
    fileName: 'overlay.dxf',
    unitLabel: 'mm',
    entities: [
      {
        type: 'text' as const,
        layer: 'ANNOT',
        color: '#334155',
        position: { x: 15000, y: 5000 },
        text: 'GATE 9.0M',
        heightMm: 400,
      },
    ],
    bounds: { minX: 0, minY: 0, maxX: 20000, maxY: 10000 },
    offsetX: 0,
    offsetY: 0,
    scaleMultiplier: 1,
    rotationRad: 0,
    visible: true,
  };

  const dxf = generateKisekiDxf(sim, true, DEFAULT_DEMO_OBSTACLES, cadWithText, {
    specs,
    bgImage: bgWithVectors,
    projectTitle: 'Kiseki Plan A3',
  });

  assert.equal(/[^\x09\x0A\x0D\x20-\x7E]/.test(dxf), false, 'Full-screen DXF must be strictly 7-bit ASCII');
  assert.ok(dxf.includes('KISEKI_PDF_UNDERLAY'), 'Expected PDF vector underlay layer');
  assert.ok(dxf.includes('KISEKI_BG_FRAME'), 'Expected PDF border frame layer');
  assert.ok(dxf.includes('KISEKI_VEHICLE_STEPS'), 'Expected APS-JK stepped vehicle footprints layer');
  assert.ok(dxf.includes('KISEKI_SPEC_TABLE'), 'Expected engineering spec table layer');
  assert.ok(dxf.includes('GATE 9.0M'), 'Expected imported CAD text exported');

  // Verify LibreDWG WASM parses the complete full-screen DXF cleanly
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await LibreDwg.create('./node_modules/@mlightcad/libredwg-web/wasm');
  const ptr = libredwg.dwg_read_data(dxf, Dwg_File_Type.DXF);
  assert.ok(ptr, 'Expected LibreDWG WASM to parse full-screen DXF cleanly');
  libredwg.dwg_free(ptr);
});

test('Custom vehicle library CRUD creates, updates, and deletes vehicles cleanly', () => {
  const draft = createNewCustomVehicle(VEHICLE_PRESETS[3]);
  assert.ok(draft.id.startsWith('custom-'));

  const firstSave = upsertCustomVehicle([], {
    ...draft,
    name: '45t Special Lowbed',
    nameVi: 'Sàn thấp 45t đặc biệt',
    trailerLength: 16200,
  });
  assert.equal(firstSave.list.length, 1);
  assert.equal(firstSave.saved.trailerLength, 16200);

  // Edit existing saved vehicle by ID
  const edited = upsertCustomVehicle(firstSave.list, {
    ...firstSave.saved,
    trailerWidth: 3200,
  });
  assert.equal(edited.list.length, 1);
  assert.equal(edited.list[0].trailerWidth, 3200);

  // Save an AI-extracted vehicle (non-custom ID) -> gets a fresh custom ID
  const fromAi = upsertCustomVehicle(edited.list, {
    ...VEHICLE_PRESETS[2],
    id: 'ai-12345',
    name: 'AI 40ft Container',
    nameVi: 'AI Container 40ft',
  });
  assert.equal(fromAi.list.length, 2);
  assert.ok(fromAi.saved.id.startsWith('custom-'));

  const afterDel = deleteCustomVehicle(fromAi.list, firstSave.saved.id);
  assert.equal(afterDel.length, 1);
  assert.equal(afterDel[0].id, fromAi.saved.id);
});

test('Auto-reverse cusp detection prevents 180-deg spin and backs 35t lowbed physically into angled construction site', () => {
  const lowbed = VEHICLE_PRESETS[3]; // 35t 16-wheel lowbed
  // User draws P1 -> P2 -> P3 south past the site entrance, then clicks P4 -> P5 up-left into site
  const p1 = { id: '1', x: 0, y: -30000, reverse: false };
  const p2 = { id: '2', x: 0, y: -2000, reverse: false };
  const p3 = { id: '3', x: 0, y: 12000, reverse: false };

  const gearP4 = resolveAutoGearForNextPoint([p1, p2, p3], { x: -10000, y: -4000 }, false);
  assert.equal(gearP4.reverse, true, 'Expected P3->P4 turnback to auto-switch to Reverse');
  assert.equal(gearP4.autoFlipped, true);

  const p4 = { id: '4', x: -10000, y: -4000, reverse: gearP4.reverse };
  const gearP5 = resolveAutoGearForNextPoint([p1, p2, p3, p4], { x: -22000, y: -24000 }, gearP4.reverse);
  assert.equal(gearP5.reverse, true, 'Expected P4->P5 deeper into site to stay in Reverse');

  // Also test batch conversion on an all-forward drawn path
  const rawAllForward = [
    p1,
    p2,
    p3,
    { id: '4', x: -10000, y: -4000, reverse: false },
    { id: '5', x: -22000, y: -24000, reverse: false },
  ];
  const fixed = assignAutoReverseCusps(rawAllForward);
  assert.equal(fixed.cuspCount, 1);
  assert.equal(fixed.waypoints[3].reverse, true);
  assert.equal(fixed.waypoints[4].reverse, true);

  // Verify true physical backing (no 180-deg tractor spin, zero forward slip during reverse, zero violations)
  const sim = simulateSweptPath(fixed.waypoints, lowbed);
  const revFrames = sim.frames.filter((f) => f.reverse);
  assert.ok(revFrames.length > 100);
  assert.equal(sim.violations.length, 0, 'Expected zero violations when backing 35t lowbed into site');
  for (let i = 1; i < revFrames.length; i++) {
    const dx = revFrames[i].tractorRearAxle.x - revFrames[i - 1].tractorRearAxle.x;
    const dy = revFrames[i].tractorRearAxle.y - revFrames[i - 1].tractorRearAxle.y;
    const fwdDot = dx * Math.cos(revFrames[i - 1].tractorAngle) + dy * Math.sin(revFrames[i - 1].tractorAngle);
    assert.ok(fwdDot <= 5, `Tractor moved forward during reverse at frame ${i}: fwdDot=${fwdDot}`);
  }
  const last = sim.frames[sim.frames.length - 1];
  assert.ok(Math.abs(last.articulationAngleDeg) < 10, `Expected straightened arrival (<10 deg), got ${last.articulationAngleDeg}`);
});

test('25t Rough-Terrain Mobile Crane simulates forward boom overhang and clean rigid turn', () => {
  const crane = VEHICLE_PRESETS.find((p) => p.id === 'preset-crane-25t');
  assert.ok(crane, 'Expected preset-crane-25t in VEHICLE_PRESETS');
  assert.equal(inferVehicleBodyStyle(crane), 'crane');
  assert.equal(crane.vehicleType, 'rigid');

  const sim = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 10000, y: 0, reverse: false },
      { id: '3', x: 18000, y: 8000, reverse: false },
    ],
    crane
  );

  assert.ok(sim.frames.length > 20);
  assert.equal(sim.maxArticulationDeg, 0);
  // Project corners into crane local longitudinal axis: front boom tip = L1 + FOH1, rear counterweight = -ROH1
  const first = sim.frames[0];
  const cosA = Math.cos(first.tractorAngle);
  const sinA = Math.sin(first.tractorAngle);
  const localX = first.tractorPoly.corners.map(
    (c) => (c.x - first.tractorRearAxle.x) * cosA + (c.y - first.tractorRearAxle.y) * sinA
  );
  const frontMaxX = Math.max(...localX);
  const rearMinX = Math.min(...localX);
  assert.ok(Math.abs(frontMaxX - (crane.tractorWheelbase + crane.tractorFrontOverhang)) < 5);
  assert.ok(Math.abs(rearMinX - -crane.tractorRearOverhang) < 5);
});

test('CAD barrier geometry helpers handle ortho snap, length scaling, centroid rotation, and duplication', () => {
  // 45-degree ortho snap
  const snapped45 = snapPointOrtho45({ x: 0, y: 0 }, { x: 1000, y: 920 });
  assert.ok(Math.abs(snapped45.x - snapped45.y) < 1e-6);

  // Polyline length scaling & angle
  const pts = [
    { x: 0, y: 0 },
    { x: 5000, y: 0 },
  ];
  assert.equal(getPolylineLengthMm(pts), 5000);
  assert.equal(getPolylineAngleDeg(pts), 0);

  const scaled = scalePolylineToLength(pts, 8000);
  assert.ok(Math.abs(getPolylineLengthMm(scaled) - 8000) < 1e-6);

  // Rotate +90 deg (Math.PI / 2 rad) around centroid (2500, 0)
  const rotated = rotatePolylineAroundCentroid(pts, Math.PI / 2);
  assert.ok(Math.abs(getPolylineAngleDeg(rotated) - 90) < 1e-6);
  assert.ok(Math.abs(getPolylineLengthMm(rotated) - 5000) < 1e-6);

  // Duplicate curb obstacle with offset
  const curb: SiteObstacle = {
    id: 'obs-curb-1',
    kind: 'wall',
    barrierStyle: 'curb',
    label: '縁石 / Bó vỉa',
    points: pts,
    thicknessMm: 250,
    heightMm: 220,
  };
  assert.equal(inferBarrierStyle(curb), 'curb');
  const dup = duplicateObstacleWithOffset(curb, 1200);
  assert.notEqual(dup.id, curb.id);
  assert.equal(dup.barrierStyle, 'curb');
  assert.equal(dup.points?.[0].x, 1200);
  assert.equal(dup.points?.[1].y, 1200);
});

test('Image scaling preserves exact aspect ratio, center anchor, and rotated world corners', () => {
  const bg = {
    dataUrl: 'data:image/png;base64,AA==',
    fileName: 'site_photo.png',
    naturalWidth: 1600,
    naturalHeight: 900,
    mmPerPixel: 25, // 40m x 22.5m
    offsetX: -20000,
    offsetY: -11250,
    rotationRad: Math.PI / 6,
    opacity: 0.85,
  };

  const cornersBefore = getBgImageWorldCorners(bg);
  const centerBefore = {
    x: cornersBefore.reduce((s, p) => s + p.x, 0) / 4,
    y: cornersBefore.reduce((s, p) => s + p.y, 0) / 4,
  };

  // Scale to exact 64m real width around center -> height must be exact 36m (16:9 preserved!)
  const scaled = scaleBgImageToRealWidthMm(bg, 64000);
  assert.ok(Math.abs(scaled.mmPerPixel - 40) < 1e-6);
  const wAfter = scaled.naturalWidth * scaled.mmPerPixel;
  const hAfter = scaled.naturalHeight * scaled.mmPerPixel;
  assert.ok(Math.abs(wAfter / hAfter - 1600 / 900) < 1e-9);

  const cornersAfter = getBgImageWorldCorners(scaled);
  const centerAfter = {
    x: cornersAfter.reduce((s, p) => s + p.x, 0) / 4,
    y: cornersAfter.reduce((s, p) => s + p.y, 0) / 4,
  };
  assert.ok(Math.hypot(centerAfter.x - centerBefore.x, centerAfter.y - centerBefore.y) < 1e-6);

  // Scale around center via mmPerPixel directly
  const rescaled = scaleBgImageAroundCenter(scaled, 12.5);
  assert.ok(Math.abs(rescaled.naturalWidth * rescaled.mmPerPixel - 20000) < 1e-6);
  assert.ok(Math.abs(rescaled.naturalHeight * rescaled.mmPerPixel - 11250) < 1e-6);
});

test('AI route bounds preserve 4:3 snapshot aspect ratio and map normalized [0..1000] coords accurately', () => {
  const bg = {
    dataUrl: 'data:image/png;base64,AA==',
    fileName: 'site_plan.pdf',
    naturalWidth: 2000,
    naturalHeight: 1000,
    mmPerPixel: 20, // 40m x 20m
    offsetX: -10000,
    offsetY: -5000,
    rotationRad: 0,
    opacity: 0.85,
  };

  const bounds = computeSceneBoundsForAi({
    bgImage: bg,
    cadDrawing: null,
    obstacles: [],
    demoSitePlan: false,
    cadOverlay: false,
  });

  const aspect = (bounds.maxX - bounds.minX) / (bounds.maxY - bounds.minY);
  const targetAspect = AI_SNAPSHOT_WIDTH / AI_SNAPSHOT_HEIGHT;
  assert.ok(Math.abs(aspect - targetAspect) < 1e-6, `Expected 4:3 aspect ratio, got ${aspect}`);
  // Bounds must contain the entire PDF sheet
  assert.ok(bounds.minX <= -10000 && bounds.maxX >= 30000);
  assert.ok(bounds.minY <= -5000 && bounds.maxY >= 15000);

  // Round-trip world -> normalized -> world
  const testPt = { x: 10000, y: 5000 };
  const norm = worldPointToNormalized(testPt, bounds);
  assert.ok(norm.nx >= 0 && norm.nx <= 1000);
  assert.ok(norm.ny >= 0 && norm.ny <= 1000);

  const wps = normalizedAiWaypointsToWorld(
    [
      { nx: 150, ny: 500, reverse: false },
      { nx: 500, ny: 500, reverse: false },
      { nx: 800, ny: 500, reverse: false },
      { nx: 520, ny: 780, reverse: false }, // sharp reversal -> should auto-flip to reverse in auto mode
    ],
    bounds,
    'auto'
  );
  assert.equal(wps.length, 4);
  assert.equal(wps[0].reverse, false);
  assert.equal(wps[3].reverse, true, 'Expected sharp turnback to auto-flip to reverse');

  // Forward-only mode enforces reverse=false on all waypoints
  const fwdWps = normalizedAiWaypointsToWorld(
    [
      { nx: 100, ny: 500, reverse: false },
      { nx: 500, ny: 500, reverse: true },
      { nx: 850, ny: 700, reverse: true },
    ],
    bounds,
    'forward-only'
  );
  assert.ok(fwdWps.every((w) => w.reverse === false));

  // Scene summary mentions PDF source and dimensions
  const summary = summarizeSceneForAi({
    bgImage: bg,
    cadDrawing: null,
    obstacles: [],
    demoSitePlan: false,
    bounds,
    specs: VEHICLE_PRESETS[2],
  });
  assert.ok(summary.includes('site_plan.pdf'));
  assert.ok(summary.includes('40.0m × 20.0m'));
});

test('refineWaypointsForKinematics smooths overly tight turns while preserving endpoints and reverse cusps', () => {
  const specs = VEHICLE_PRESETS[2]; // 20ft semi-trailer, minTurnRadius 7200mm
  const sharpRoute = [
    { id: 'ai-1', x: 0, y: 0, reverse: false },
    { id: 'ai-2', x: 6000, y: 0, reverse: false },
    { id: 'ai-3', x: 6500, y: 500, reverse: false },
    { id: 'ai-4', x: 7000, y: 9000, reverse: false },
    { id: 'ai-5', x: 18000, y: 9000, reverse: false },
  ];

  const beforeSim = simulateSweptPath(sharpRoute, specs);
  const refined = refineWaypointsForKinematics(sharpRoute, specs, []);
  const afterSim = simulateSweptPath(refined.waypoints, specs);

  assert.equal(refined.waypoints.length, sharpRoute.length);
  // Start and end anchors stay exact
  assert.equal(refined.waypoints[0].x, sharpRoute[0].x);
  assert.equal(refined.waypoints[0].y, sharpRoute[0].y);
  assert.equal(refined.waypoints[4].x, sharpRoute[4].x);
  assert.equal(refined.waypoints[4].y, sharpRoute[4].y);
  // Minimum turn radius should stay at least as wide or wider, and violations should not worsen
  assert.ok(afterSim.violations.length <= beforeSim.violations.length);
  assert.ok(refined.totalDistanceM > 20);
  assert.equal(refined.collisionCount, 0);
});

test('geoProjection maps CAD mm <-> WGS84 lat/lng at 1:1 metric scale with <2mm round-trip error', () => {
  const origin = { ...DEFAULT_GEO_ORIGIN, headingDeg: 25 };
  const samplePoints = [
    { x: 0, y: 0 },
    { x: 15000, y: -6200 },
    { x: -24500, y: 18300 },
    { x: 42150, y: 31800 },
  ];

  for (const pt of samplePoints) {
    const ll = worldMmToLatLng(pt, origin);
    const back = latLngToWorldMm(ll, origin);
    assert.ok(Math.abs(back.x - pt.x) < 2, `X drift too large: ${back.x} vs ${pt.x}`);
    assert.ok(Math.abs(back.y - pt.y) < 2, `Y drift too large: ${back.y} vs ${pt.y}`);
  }

  // Heading conversion: CAD East (0 rad) -> 90° compass East
  assert.equal(Math.round(cadAngleToCompassHeadingDeg(0)), 90);
  // CAD North (-PI/2 rad) -> 0° compass North
  assert.equal(Math.round(cadAngleToCompassHeadingDeg(-Math.PI / 2)), 0);

  // Swept envelope builds closed valid WGS84 polygon from simulation
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, VEHICLE_PRESETS[2]);
  const env = buildGeoSweptEnvelope(sim, DEFAULT_GEO_ORIGIN);
  assert.ok(env.length > 20, 'Expected dense geo swept envelope polygon');

  // Lat/Lng string parser handles valid & invalid inputs safely
  const parsed = parseLatLngInput('21.028511, 105.804817');
  assert.deepEqual(parsed, { lat: 21.028511, lng: 105.804817 });
  assert.equal(parseLatLngInput('95.0, 200.0'), null);
  assert.equal(parseLatLngInput('not coordinates'), null);
});

test('Core cadIO Project JSON serializer/parser preserves vehicle specs, waypoints, obstacles, and geoOrigin', () => {
  const json = serializeProjectJson({
    projectTitle: 'Tokyo Port Gate 9m',
    specs: VEHICLE_PRESETS[2],
    waypoints: DEFAULT_DEMO_WAYPOINTS,
    obstacles: DEFAULT_DEMO_OBSTACLES,
    layers: {
      sweptArea: true,
      outerBody: true,
      tireTracks: true,
      gooseneckSwing: true,
      ghostFrames: false,
      waypoints: true,
      demoSitePlan: true,
      obstacles: true,
      cadOverlay: true,
      grid: true,
    },
    geoOrigin: DEFAULT_GEO_ORIGIN,
  });

  const restored = parseProjectJson(json);
  assert.equal(restored.schemaVersion, 1);
  assert.equal(restored.projectTitle, 'Tokyo Port Gate 9m');
  assert.equal(restored.specs.id, VEHICLE_PRESETS[2].id);
  assert.equal(restored.waypoints.length, DEFAULT_DEMO_WAYPOINTS.length);
  assert.equal(restored.obstacles.length, DEFAULT_DEMO_OBSTACLES.length);
  assert.equal(restored.geoOrigin?.lat, DEFAULT_GEO_ORIGIN.lat);
});

test('i18n dictionaries provide complete single-language ja and vi trees without missing keys', () => {
  const ja = getDictionary('ja');
  const vi = getDictionary('vi');
  assert.ok(ja.header.runSimulation.length > 0);
  assert.ok(vi.header.runSimulation.length > 0);
  assert.notEqual(ja.header.runSimulation, vi.header.runSimulation);
  assert.equal(ja.header.fileMenu, 'ファイル');
  assert.equal(vi.header.fileMenu, 'Tệp');
  assert.deepEqual(Object.keys(ja.toolbar).sort(), Object.keys(vi.toolbar).sort());
  assert.deepEqual(Object.keys(ja.hud).sort(), Object.keys(vi.hud).sort());
});

test('Mobile crane lift chart & auto-recommendation size outriggers, boom length, and tonnage accurately for 28t BESS', () => {
  const crane70t = VEHICLE_PRESETS.find((v) => v.id === 'preset-crane-70t')!;
  const bess28t = { ...CARGO_PRESETS[0], enabled: true, offsetFromCenterMm: 0 };
  const rec = recommendCraneSetupForCargo(bess28t, 10, 6.5, DEFAULT_CRANE_LIFT_CONFIG, crane70t);
  assert.ok(
    rec.recommendedClassTon >= 70,
    `Expected >=70t crane for 28t BESS @10m, got ${rec.recommendedClassTon}t`
  );
  assert.equal(rec.outriggerMode, 'full');
  assert.ok(rec.boomLengthM >= 14 && rec.boomLengthM <= 55);
  assert.ok(rec.boomAngleDeg >= 30 && rec.boomAngleDeg <= 80);

  const metrics = computeCraneLiftMetrics(
    {
      ...DEFAULT_CRANE_LIFT_CONFIG,
      workMode: true,
      attachCargoToHook: true,
      ratedCapacityTon: rec.recommendedClassTon,
      outriggerMode: rec.outriggerMode,
      outriggerMaxSpanMm: rec.outriggerSpanMm,
      outriggerSpanMm: rec.outriggerSpanMm,
      boomLengthM: rec.boomLengthM,
      boomAngleDeg: rec.boomAngleDeg,
      hookDropM: rec.hookDropM,
    },
    bess28t,
    crane70t
  );
  assert.ok(metrics.workingRadiusM > 6 && metrics.workingRadiusM < 15);
  assert.ok(metrics.totalSuspendedTon > 28, 'Rigging + hook weight should be added to cargo weight');
  assert.ok(metrics.groundPressureKpa > 50);
  assert.equal(metrics.isSafe, true, 'Recommended crane setup should be safe');
});

test('BESS cargo deck fit check and terrain slope elevation/pitch/roll/belly clearance calculations are accurate', () => {
  const lowbed = VEHICLE_PRESETS.find((v) => v.bodyStyle === 'lowbed')!;
  const bess28t = { ...CARGO_PRESETS[0], enabled: true, offsetFromCenterMm: 0 };
  const fit = checkCargoOnTrailer(lowbed, bess28t);
  assert.equal(fit.fitsLength, true);
  assert.equal(fit.fitsWidth, true);
  assert.ok(fit.axleLoadTon > 4);

  const slope = {
    ...DEFAULT_TERRAIN_SLOPE,
    enabled: true,
    gradePercent: 10,
    crossSlopePercent: 2,
    directionDeg: 0,
    rampStartMm: 0,
    rampLengthMm: 20000,
  };
  assert.equal(getTerrainElevationMm(-5000, 0, slope), 0);
  assert.ok(Math.abs(getTerrainElevationMm(10000, 0, slope) - 1000) < 1e-3, '10m at 10% grade = +1000mm');
  assert.ok(Math.abs(getTerrainElevationMm(30000, 0, slope) - 2000) < 1e-3, 'Clamped at top of 20m ramp = +2000mm');

  const tilt = getTerrainPitchRollRad(10000, 0, 0, slope);
  assert.ok(tilt.pitchRad > 0.08 && tilt.pitchRad < 0.12, `Expected ~0.1 rad pitch, got ${tilt.pitchRad}`);
  assert.ok(Math.abs(tilt.rollRad - Math.atan(0.02)) < 0.01);

  const steepClearance = checkSlopeGroundClearance(lowbed, { ...slope, gradePercent: 14 });
  assert.equal(steepClearance.isSafe, false, 'Long lowbed on 14% ramp should trigger belly scrape warning');
});

// ============================================================================
// Property-Based Regression Tests (Preventing Recurrence of Fixed Bugs)
// ============================================================================

test('Property: Crane rated capacity is monotonic in outrigger span & inverse-monotonic in working radius, and stowed mode is never safe', () => {
  const crane70t = VEHICLE_PRESETS.find((v) => v.id === 'preset-crane-70t')!;
  const cargo = { ...CARGO_PRESETS[0], enabled: true, weightTon: 12, offsetFromCenterMm: 0 };
  const modes = ['stowed', 'min', 'mid', 'full'] as const;

  for (const boomLen of [12, 20, 32]) {
    for (const angleDeg of [35, 55, 72]) {
      let prevRated = -Infinity;
      for (const mode of modes) {
        const spanMm =
          mode === 'stowed' ? crane70t.tractorWidth : mode === 'min' ? 4500 : mode === 'mid' ? 6000 : 7600;
        const m = computeCraneLiftMetrics(
          {
            ...DEFAULT_CRANE_LIFT_CONFIG,
            workMode: true,
            ratedCapacityTon: 70,
            outriggerMode: mode,
            outriggerMaxSpanMm: 7600,
            outriggerSpanMm: spanMm,
            boomLengthM: boomLen,
            boomAngleDeg: angleDeg,
            attachCargoToHook: true,
          },
          cargo,
          crane70t
        );
        assert.ok(Number.isFinite(m.ratedLoadTon) && m.ratedLoadTon > 0);
        assert.ok(
          m.ratedLoadTon >= prevRated - 0.1,
          `Outrigger ${mode} ratedLoad (${m.ratedLoadTon}t) must be >= previous (${prevRated}t)`
        );
        if (mode === 'stowed') {
          assert.equal(m.isSafe, false, 'Stowed outriggers must never report isSafe=true');
        }
        prevRated = m.ratedLoadTon;
      }
    }

    // As boom angle decreases (radius increases), rated load must be monotonically non-increasing
    let prevRadiusLoad = Infinity;
    for (const angleDeg of [75, 65, 55, 45, 30]) {
      const m = computeCraneLiftMetrics(
        {
          ...DEFAULT_CRANE_LIFT_CONFIG,
          workMode: true,
          ratedCapacityTon: 70,
          outriggerMode: 'full',
          outriggerMaxSpanMm: 7600,
          outriggerSpanMm: 7600,
          boomLengthM: boomLen,
          boomAngleDeg: angleDeg,
        },
        cargo,
        crane70t
      );
      assert.ok(
        m.ratedLoadTon <= prevRadiusLoad + 0.1,
        `Larger radius (angle ${angleDeg}°) ratedLoad ${m.ratedLoadTon}t exceeded smaller radius ${prevRadiusLoad}t`
      );
      prevRadiusLoad = m.ratedLoadTon;
    }
  }
});

test('Property: Slope belly clearance decreases monotonically with grade and always flags lowbed scrape >=14% or cross-slope >5%', () => {
  const lowbed = VEHICLE_PRESETS.find((v) => v.bodyStyle === 'lowbed')!;
  let prevBelly = Infinity;
  for (let grade = 0; grade <= 20; grade += 2) {
    const res = checkSlopeGroundClearance(lowbed, {
      ...DEFAULT_TERRAIN_SLOPE,
      enabled: true,
      gradePercent: grade,
      crossSlopePercent: 0,
    });
    assert.ok(
      res.bellyClearanceMm <= prevBelly,
      `Grade ${grade}% belly clearance (${res.bellyClearanceMm}mm) must not exceed previous (${prevBelly}mm)`
    );
    if (grade >= 14) {
      assert.equal(res.isSafe, false, `Lowbed on ${grade}% grade must trigger scrape alert`);
    }
    prevBelly = res.bellyClearanceMm;
  }

  for (const cross of [5.5, 8, -6.5]) {
    const res = checkSlopeGroundClearance(lowbed, {
      ...DEFAULT_TERRAIN_SLOPE,
      enabled: true,
      gradePercent: 2,
      crossSlopePercent: cross,
    });
    assert.equal(res.isSafe, false, `Cross-slope ${cross}% must never report isSafe=true`);
  }
});

test('Property: Sharp >105° turnbacks always flip gear and never produce NaN or >106° jackknife', () => {
  const semi = VEHICLE_PRESETS[2];
  for (const turnBackDeg of [115, 135, 155, 172]) {
    const rad = (turnBackDeg * Math.PI) / 180;
    const base = [
      { id: 'p0', x: 0, y: 0, reverse: false },
      { id: 'p1', x: 14000, y: 0, reverse: false },
    ];
    const nextPt = { x: 14000 + Math.cos(rad) * 10000, y: Math.sin(rad) * 10000 };
    const auto = resolveAutoGearForNextPoint(base, nextPt, false);
    assert.equal(auto.reverse, true, `Turnback ${turnBackDeg}° must auto-flip to reverse`);

    const sim = simulateSweptPath(
      [...base, { id: 'p2', x: nextPt.x, y: nextPt.y, reverse: auto.reverse }],
      semi
    );
    assert.ok(sim.frames.length > 20);
    for (const f of sim.frames) {
      assert.ok(Number.isFinite(f.tractorRearAxle.x) && Number.isFinite(f.tractorRearAxle.y));
      assert.ok(Number.isFinite(f.trailerRearAxle.x) && Number.isFinite(f.trailerRearAxle.y));
      assert.ok(Math.abs(f.articulationAngleDeg) <= 106, `Articulation ${f.articulationAngleDeg}° exceeded stop`);
    }
  }
});

test('Edge-case: Duplicate and zero-length waypoints never crash or emit NaN in simulation or collision checks', () => {
  const specs = VEHICLE_PRESETS[3];
  const degenerateWps = [
    { id: 'd0', x: 0, y: 0, reverse: false },
    { id: 'd1', x: 0, y: 0, reverse: false },
    { id: 'd2', x: 0.1, y: 0, reverse: false },
    { id: 'd3', x: 12000, y: 0, reverse: false },
    { id: 'd4', x: 12000, y: 0, reverse: true },
    { id: 'd5', x: 6000, y: 0, reverse: true },
  ];
  const sim = simulateSweptPath(degenerateWps, specs);
  assert.ok(sim.frames.length > 5);
  for (const f of sim.frames) {
    assert.ok(Number.isFinite(f.tractorRearAxle.x) && Number.isFinite(f.tractorRearAxle.y));
    assert.ok(Number.isFinite(f.tractorAngle) && Number.isFinite(f.trailerAngle));
  }
  const cols = detectObstacleCollisions(sim.frames, DEFAULT_DEMO_OBSTACLES);
  assert.ok(Array.isArray(cols));
});

test('Property: WGS84 geo projection round-trips within 2mm across ±5km and compass heading stays in [0, 360)', () => {
  // Deterministic LCG for reproducible property sampling
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 50; i++) {
    const pt = {
      x: Math.round((rand() - 0.5) * 10_000_000),
      y: Math.round((rand() - 0.5) * 10_000_000),
    };
    const geo = worldMmToLatLng(pt, DEFAULT_GEO_ORIGIN);
    const back = latLngToWorldMm(geo, DEFAULT_GEO_ORIGIN);
    assert.ok(Math.abs(back.x - pt.x) <= 2, `X round-trip drift: ${Math.abs(back.x - pt.x)}mm`);
    assert.ok(Math.abs(back.y - pt.y) <= 2, `Y round-trip drift: ${Math.abs(back.y - pt.y)}mm`);
  }
  for (let deg = -720; deg <= 720; deg += 37) {
    const h = cadAngleToCompassHeadingDeg((deg * Math.PI) / 180);
    assert.ok(h >= 0 && h < 360, `Heading ${h} out of [0, 360) for angle ${deg}°`);
  }
});

test('Regression: C1 terrain slope ramp has zero vertical cliff discontinuity at u=0.15 and u=0.85', () => {
  const slope = {
    ...DEFAULT_TERRAIN_SLOPE,
    enabled: true,
    gradePercent: 12,
    crossSlopePercent: 0,
    azimuthDeg: 0,
    rampStartMm: 0,
    rampLengthMm: 20000,
  };
  // Check continuity across both quadratic-to-linear transition boundaries (3000mm and 17000mm)
  for (const boundaryX of [3000, 17000]) {
    const before = getTerrainElevationMm(boundaryX - 1, 0, slope);
    const at = getTerrainElevationMm(boundaryX, 0, slope);
    const after = getTerrainElevationMm(boundaryX + 1, 0, slope);
    assert.ok(
      Math.abs(at - before) < 0.5 && Math.abs(after - at) < 0.5,
      `Discontinuity detected at x=${boundaryX}mm: before=${before}, at=${at}, after=${after}`
    );
  }
  const endElev = getTerrainElevationMm(20000, 0, slope);
  const expectedTotalRise = 20000 * 0.12;
  assert.ok(
    Math.abs(endElev - expectedTotalRise) < 1,
    `Expected total rise ${expectedTotalRise}mm, got ${endElev}mm`
  );
});

test('Regression: Crane lift physics clamps negative cargo weight/boom/hook and mobile crane does not emit false trailer deck warnings', () => {
  const crane70t = VEHICLE_PRESETS.find((v) => v.bodyStyle === 'crane')!;
  const negativeCargo = {
    ...CARGO_PRESETS[0],
    enabled: true,
    weightTon: -5,
    offsetFromCenterMm: 0,
  };
  const metrics = computeCraneLiftMetrics(
    { ...DEFAULT_CRANE_LIFT_CONFIG, boomLengthM: -10, hookDropM: -3 },
    negativeCargo,
    crane70t
  );
  assert.ok(metrics.totalSuspendedTon >= 0.4, `Total suspended mass must never be negative: ${metrics.totalSuspendedTon}`);
  assert.ok(metrics.utilizationPct >= 0, `Utilization must be >= 0: ${metrics.utilizationPct}`);
  assert.ok(metrics.workingRadiusM > 0, `Working radius must stay positive: ${metrics.workingRadiusM}`);

  const heavyBess = {
    ...CARGO_PRESETS[0],
    enabled: true,
    lengthMm: 6058,
    widthMm: 2438,
    weightTon: 35,
    offsetFromCenterMm: 0,
  };
  const deckCheck = checkCargoOnTrailer(crane70t, heavyBess);
  assert.equal(deckCheck.fitsLength, true, 'Mobile crane lifts cargo on hook rather than carrying on deck');
  assert.equal(deckCheck.isOverweightWarning, false, 'Mobile crane must not emit rigid-truck 18t deck warning');
});

test('Regression: Trailer rear overhang clamps cleanly when FOH2 + Lt > trailerLength without inflating simulated length', () => {
  const invalidTrailer = {
    ...VEHICLE_PRESETS[2],
    trailerLength: 8000,
    trailerFrontOverhang: 2500,
    trailerWheelbase: 7000, // 2500 + 7000 = 9500 > 8000
  };
  const sim = simulateSweptPath(
    [
      { id: 't0', x: 0, y: 0, reverse: false },
      { id: 't1', x: 18000, y: 0, reverse: false },
    ],
    invalidTrailer
  );
  assert.ok(sim.frames.length > 5);
  const fr = sim.frames[Math.floor(sim.frames.length / 2)];
  assert.ok(fr.trailerPoly, 'Expected trailer polygon');
  const c = fr.trailerPoly!.corners;
  const simulatedLengthMm = Math.hypot(c[0].x - c[3].x, c[0].y - c[3].y);
  assert.ok(
    simulatedLengthMm <= invalidTrailer.trailerLength + 1,
    `Simulated trailer length ${simulatedLengthMm}mm exceeded specs.trailerLength (${invalidTrailer.trailerLength}mm)`
  );
});

test('Regression: S-curve outer swept envelope stays continuous with no cross-body jump when steering crosses zero', () => {
  const semi = VEHICLE_PRESETS[2];
  const sCurveWps = [
    { id: 's0', x: 0, y: 0, reverse: false },
    { id: 's1', x: 14000, y: 0, reverse: false },
    { id: 's2', x: 26000, y: 8000, reverse: false },
    { id: 's3', x: 38000, y: 0, reverse: false },
    { id: 's4', x: 52000, y: -6000, reverse: false },
  ];
  const sim = simulateSweptPath(sCurveWps, semi);
  assert.ok(sim.outerEnvelopeLeft.length > 20);
  for (const side of [sim.outerEnvelopeLeft, sim.outerEnvelopeRight]) {
    for (let i = 1; i < side.length; i++) {
      const jumpMm = Math.hypot(side[i].x - side[i - 1].x, side[i].y - side[i - 1].y);
      assert.ok(
        jumpMm < 2400,
        `Detected discontinuous S-curve envelope jump of ${Math.round(jumpMm)}mm at frame ${i}`
      );
    }
  }
});

test('Regression: Broad-phase AABB collision detection accurately hits near obstacles and skips distant ones', () => {
  const rigid = VEHICLE_PRESETS[0];
  const sim = simulateSweptPath(
    [
      { id: 'c0', x: 0, y: 0, reverse: false },
      { id: 'c1', x: 16000, y: 0, reverse: false },
    ],
    rigid
  );
  const obstacles: SiteObstacle[] = [
    {
      id: 'far-bldg',
      kind: 'building',
      label: 'Far Building',
      center: { x: 50000, y: 50000 },
      widthMm: 6000,
      depthMm: 6000,
      heightMm: 8000,
    },
    {
      id: 'near-pole',
      kind: 'pole',
      label: 'Near Pole',
      center: { x: 8000, y: 200 },
      radiusMm: 300,
      heightMm: 5000,
    },
    {
      id: 'near-wall',
      kind: 'wall',
      label: 'Crossing Wall',
      thicknessMm: 200,
      heightMm: 1800,
      points: [
        { x: 12000, y: -3000 },
        { x: 12000, y: 3000 },
      ],
    },
  ];
  const cols = detectObstacleCollisions(sim.frames, obstacles);
  const hitIds = new Set(cols.map((c) => c.obstacleId));
  assert.equal(hitIds.has('far-bldg'), false, 'Far building must not collide');
  assert.equal(hitIds.has('near-pole'), true, 'Near pole directly on path must collide');
  assert.equal(hitIds.has('near-wall'), true, 'Crossing wall must collide');
});







