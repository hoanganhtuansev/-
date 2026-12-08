import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectObstacleCollisions,
  simplifyFreehandPath,
  simulateSweptPath,
} from './kinematics';
import { generateKisekiDxf } from './dxfExport';
import { DEFAULT_DEMO_OBSTACLES, DEFAULT_DEMO_WAYPOINTS } from './demoScene';
import { VEHICLE_PRESETS, type SiteObstacle } from '../types/kiseki';
import { inspectDwgHeader, parseDxfText } from './cadImport';
import { buildPdfFromJpegBytes } from './pdfExport';
import {
  applyTwoPointCalibrationToBgImage,
  applyTwoPointCalibrationToCadDrawing,
} from './calibration';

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

test('sharp reverse turn triggers jackknife (>75 deg) warning', () => {
  const specs = VEHICLE_PRESETS[2];
  const result = simulateSweptPath(
    [
      { id: '1', x: 0, y: 0, reverse: false },
      { id: '2', x: 4000, y: 0, reverse: false },
      { id: '3', x: 3000, y: 4000, reverse: true },
      { id: '4', x: 0, y: 5000, reverse: true },
    ],
    specs
  );

  const jackknifeViolations = result.violations.filter((v) => v.type === 'jackknife');
  assert.ok(jackknifeViolations.length > 0, 'Expected jackknife warning on sharp reverse turn');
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

test('DXF export produces AutoCAD R12 AC1009 structure and roundtrips cleanly', () => {
  const specs = VEHICLE_PRESETS[2];
  const sim = simulateSweptPath(DEFAULT_DEMO_WAYPOINTS, specs);
  const dxf = generateKisekiDxf(sim, true, DEFAULT_DEMO_OBSTACLES);

  assert.ok(dxf.includes('AC1009'));
  assert.ok(dxf.includes('TABLES'));
  assert.ok(dxf.includes('BLOCKS'));
  assert.ok(dxf.includes('POLYLINE'));
  assert.ok(dxf.includes('VERTEX'));
  assert.ok(dxf.includes('SEQEND'));
  assert.ok(dxf.includes('KISEKI_OBSTACLES'));
  assert.ok(dxf.includes('\r\n'));
  assert.ok(dxf.trim().endsWith('EOF'));

  const imported = parseDxfText(dxf, 'roundtrip.dxf', 'auto');
  assert.equal(imported.unitLabel, 'mm');
  assert.ok(imported.entities.length >= 8);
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
});

