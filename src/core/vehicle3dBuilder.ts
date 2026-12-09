import * as THREE from 'three';
import {
  inferVehicleBodyStyle,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type VehicleSpecs,
} from '../types/kiseki';
import { computeCraneLiftMetrics } from './cranePhysics';

const MM_TO_M = 0.001;

export interface CraneRigHandles {
  turretGroup: THREE.Group;
  boomPivotGroup: THREE.Group;
  boomStage2: THREE.Mesh;
  boomStage3: THREE.Mesh;
  boomStage4: THREE.Mesh;
  boomHeadGroup: THREE.Group;
  luffingCylinderBase: THREE.Vector3;
  luffingCylGroup: THREE.Group;
  luffingRodMesh: THREE.Mesh;
  hookHangGroup: THREE.Group;
  hoistCableMesh: THREE.Mesh;
  hookBlockGroup: THREE.Group;
  riggingGroup: THREE.Group;
  outriggerSlideBeams: Array<{ mesh: THREE.Group; side: -1 | 1; x: number }>;
  outriggerPads: THREE.Mesh[];
  workOverlayGroup: THREE.Group;
  workRadiusRing: THREE.Mesh;
  outriggerFootprintLine: THREE.LineLoop;
  travelBoomLenM: number;
  baseStageLenM: number;
  carrierWidthM: number;
  wheelR: number;
  turretPivotX: number;
  boomPivotLocalX: number;
  boomPivotLocalY: number;
  boomPivotLocalZ: number;
}

export interface VehicleRig3D {
  tractorGroup: THREE.Group;
  trailerGroup: THREE.Group;
  frontWheelSteerPivots: THREE.Group[];
  spinWheels: THREE.Group[];
  reverseLightMat: THREE.MeshStandardMaterial;
  craneHandles: CraneRigHandles | null;
  textures: THREE.Texture[];
}

// ============================================================================
// Procedural PBR Canvas Textures (High-Detail Industrial Finish)
// ============================================================================

function createHazardChevronTexture(anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#18181b';
    for (let x = -64; x < 320; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.lineTo(x + 16, 64);
      ctx.lineTo(x + 48, 0);
      ctx.lineTo(x + 32, 0);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function createDiamondPlateTexture(anisotropy: number, baseHex = '#334155'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.lineWidth = 2;
    for (let y = 8; y < 128; y += 16) {
      for (let x = 8; x < 128; x += 16) {
        const flip = ((x + y) / 16) % 2 === 0;
        ctx.beginPath();
        if (flip) {
          ctx.moveTo(x - 4, y - 4);
          ctx.lineTo(x + 4, y + 4);
        } else {
          ctx.moveTo(x + 4, y - 4);
          ctx.lineTo(x - 4, y + 4);
        }
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = anisotropy;
  return tex;
}

function createTireTreadTexture(anisotropy: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 256, 256);
    // Longitudinal grooves
    ctx.fillStyle = '#09090b';
    ctx.fillRect(58, 0, 10, 256);
    ctx.fillRect(123, 0, 10, 256);
    ctx.fillRect(188, 0, 10, 256);
    // Transverse tread blocks
    ctx.fillStyle = '#27272a';
    for (let y = 0; y < 256; y += 16) {
      ctx.fillRect(6, y + 2, 48, 10);
      ctx.fillRect(72, y + 5, 46, 9);
      ctx.fillRect(138, y + 2, 46, 9);
      ctx.fillRect(202, y + 5, 48, 10);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.anisotropy = anisotropy;
  return tex;
}

function createWheelRimTexture(anisotropy: number, rimHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 256, 256);

    // Outer rim flange
    const grad = ctx.createRadialGradient(128, 128, 22, 128, 128, 118);
    grad.addColorStop(0, '#94a3b8');
    grad.addColorStop(0.55, rimHex);
    grad.addColorStop(0.88, '#64748b');
    grad.addColorStop(1, '#334155');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(128, 128, 118, 0, Math.PI * 2);
    ctx.fill();

    // Ventilation cutouts (10 commercial truck hand holes)
    ctx.fillStyle = '#0f172a';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * 84, 128 + Math.sin(a) * 84, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center hub + 10 chrome lug nuts
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(128, 128, 42, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * 54, 128 + Math.sin(a) * 54, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(128, 128, 114, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function createCorrugatedContainerTexture(anisotropy: number, baseHex = '#e2e8f0'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 256);

    // Corrugated steel vertical flutes
    for (let x = 0; x < 512; x += 12) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.09)';
      ctx.fillRect(x, 14, 5, 228);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillRect(x + 5, 14, 2, 228);
    }

    // Top and bottom steel header rails
    ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
    ctx.fillRect(0, 0, 512, 14);
    ctx.fillRect(0, 242, 512, 14);

    // Subtle logistics accent band
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(0, 178, 512, 16);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('KISEKI LOGISTICS  20FT ISO', 28, 56);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function createBessExteriorTexture(
  anisotropy: number,
  cargo: CargoPayloadSpec
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    const isBess = cargo.kind === 'bess';
    const isTransformer = cargo.kind === 'transformer';

    // Base industrial cabinet paint
    ctx.fillStyle = isTransformer ? '#cbd5e1' : isBess ? '#f1f5f9' : '#e2e8f0';
    ctx.fillRect(0, 0, 1024, 512);

    // Top & bottom structural frame beams
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 1024, 24);
    ctx.fillRect(0, 480, 1024, 32);

    // Accent strip along lower panel
    ctx.fillStyle = isBess ? '#0284c7' : isTransformer ? '#d97706' : '#0f766e';
    ctx.fillRect(0, 456, 1024, 24);

    // Modular battery rack doors (5 bays)
    const bayCount = isBess ? 5 : 3;
    const margin = 36;
    const gap = 14;
    const bayW = (1024 - margin * 2 - gap * (bayCount - 1)) / bayCount;

    for (let i = 0; i < bayCount; i++) {
      const bx = margin + i * (bayW + gap);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(bx, 46, bayW, 392);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx, 46, bayW, 392);

      // Door latch handle
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(bx + bayW - 22, 224, 8, 44);

      // Upper HVAC / thermal ventilation louvers
      ctx.fillStyle = '#334155';
      for (let ly = 72; ly < 168; ly += 12) {
        ctx.fillRect(bx + 18, ly, bayW - 36, 5);
      }

      // Lower intake louver or radiator fins
      ctx.fillStyle = '#475569';
      for (let ly = 330; ly < 410; ly += 12) {
        ctx.fillRect(bx + 18, ly, bayW - 36, 5);
      }

      // LED status bar on Bay 0
      if (i === 0) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(bx + 22, 198, bayW - 44, 62);
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(bx + 32, 212, 16, 10);
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 16px monospace';
        ctx.fillText('SOC 100%', bx + 54, 223);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px monospace';
        ctx.fillText('1500V DC', bx + 32, 246);
      }
    }

    // High-voltage yellow warning triangle on right side
    const tx = 864;
    const ty = 212;
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx + 44, ty + 74);
    ctx.lineTo(tx - 44, ty + 74);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.fillStyle = '#09090b';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('⚡', tx, ty + 60);

    // Label stencil
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px monospace';
    const tag = isBess
      ? `BESS ${cargo.weightTon.toFixed(1)}t`
      : isTransformer
      ? `HV-TR ${cargo.weightTon.toFixed(1)}t`
      : `PCS ${cargo.weightTon.toFixed(1)}t`;
    ctx.fillText(tag, margin + 12, 434);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

// ============================================================================
// High-Detail Wheel & BESS Cargo Builders
// ============================================================================

function createDetailedWheel(
  radiusM: number,
  widthM: number,
  rimMat: THREE.Material,
  rimFaceMat: THREE.Material,
  tireMat: THREE.Material,
  tireSideMat: THREE.Material,
  dual = false
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const buildSingleTire = (zOff: number, w: number) => {
    const tireGeo = new THREE.CylinderGeometry(radiusM, radiusM, w, 24, 1, false);
    tireGeo.rotateX(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, [tireMat, tireSideMat, tireSideMat]);
    tire.position.z = zOff;
    tire.castShadow = true;
    tire.receiveShadow = true;
    wheelGroup.add(tire);

    // Beveled tire shoulder sidewall rings
    for (const s of [-1, 1]) {
      const shoulderGeo = new THREE.TorusGeometry(radiusM * 0.86, radiusM * 0.12, 8, 22);
      const shoulder = new THREE.Mesh(shoulderGeo, tireSideMat);
      shoulder.position.z = zOff + s * (w * 0.42);
      wheelGroup.add(shoulder);
    }
  };

  if (dual) {
    const singleW = widthM * 0.44;
    const gap = widthM * 0.1;
    buildSingleTire(-(singleW / 2 + gap / 2), singleW);
    buildSingleTire(singleW / 2 + gap / 2, singleW);
  } else {
    buildSingleTire(0, widthM);
  }

  // Rim barrel & textured 10-lug hub face
  const rimGeo = new THREE.CylinderGeometry(radiusM * 0.56, radiusM * 0.56, widthM + 0.02, 20);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, [rimMat, rimFaceMat, rimFaceMat]);
  wheelGroup.add(rim);

  // Outer hub dust cap
  const hubGeo = new THREE.CylinderGeometry(radiusM * 0.18, radiusM * 0.21, widthM + 0.06, 14);
  hubGeo.rotateX(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, rimMat);
  wheelGroup.add(hub);

  return wheelGroup;
}

export function buildBessCargoMesh(
  cargo: CargoPayloadSpec,
  anisotropy: number,
  texturesOut: THREE.Texture[],
  includeStraps = false
): THREE.Group {
  const group = new THREE.Group();
  const lenM = Math.max(0.8, cargo.lengthMm * MM_TO_M);
  const widM = Math.max(0.6, cargo.widthMm * MM_TO_M);
  const heiM = Math.max(0.6, cargo.heightMm * MM_TO_M);

  const bessTex = createBessExteriorTexture(anisotropy, cargo);
  texturesOut.push(bessTex);

  const sideMat = new THREE.MeshStandardMaterial({
    map: bessTex,
    roughness: 0.34,
    metalness: 0.22,
  });
  const endMat = new THREE.MeshStandardMaterial({
    color: cargo.kind === 'transformer' ? '#94a3b8' : '#e2e8f0',
    roughness: 0.38,
    metalness: 0.28,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.45,
    metalness: 0.35,
  });
  const darkFrameMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.55,
    metalness: 0.6,
  });
  const coolingFinMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.42,
    metalness: 0.72,
  });
  const copperAccentMat = new THREE.MeshStandardMaterial({
    color: '#f97316',
    roughness: 0.48,
    metalness: 0.12,
  });

  // Main enclosure box (origin at bottom center y=0)
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  const bodyGeo = new THREE.BoxGeometry(lenM, heiM, widM);
  const body = new THREE.Mesh(bodyGeo, [endMat, endMat, roofMat, darkFrameMat, sideMat, sideMat]);
  body.position.y = heiM / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 8 ISO Corner Castings / Lifting Lugs
  const cornerGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  for (const sx of [-1, 1]) {
    for (const sy of [0.09, heiM - 0.09]) {
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(cornerGeo, darkFrameMat);
        c.position.set(sx * (lenM / 2 - 0.06), sy, sz * (widM / 2 - 0.06));
        group.add(c);
      }
    }
  }

  // Roof-mounted HVAC thermal liquid-cooling units + exhaust vents (for BESS)
  if (cargo.kind === 'bess') {
    const unitCount = lenM >= 5 ? 2 : 1;
    for (let u = 0; u < unitCount; u++) {
      const ux = unitCount === 2 ? (u === 0 ? -lenM * 0.24 : lenM * 0.24) : 0;
      const hvac = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(1.5, lenM * 0.26), 0.28, widM * 0.68),
        coolingFinMat
      );
      hvac.position.set(ux, heiM + 0.14, 0);
      hvac.castShadow = true;
      group.add(hvac);

      // Dual cooling fan shrouds
      for (const fz of [-0.36, 0.36]) {
        const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.06, 14), darkFrameMat);
        fan.position.set(ux, heiM + 0.3, fz);
        group.add(fan);
      }
    }
  } else if (cargo.kind === 'transformer') {
    // High-voltage ceramic bushings on top of transformer
    const insulatorMat = new THREE.MeshStandardMaterial({
      color: '#7c2d12',
      roughness: 0.22,
      metalness: 0.1,
    });
    for (let b = -1; b <= 1; b++) {
      const bush = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.68, 12), insulatorMat);
      bush.position.set(b * 0.45, heiM + 0.34, 0);
      bush.castShadow = true;
      group.add(bush);
    }
  }

  // Heavy transport dunnage timbers & bright orange ratchet lashing straps when riding on trailer
  if (includeStraps) {
    const timberMat = new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.9 });
    const strapCount = lenM >= 4.5 ? 3 : 2;
    for (let s = 0; s < strapCount; s++) {
      const sx = -lenM * 0.34 + (s / Math.max(1, strapCount - 1)) * (lenM * 0.68);
      // Timber sleeper underneath
      const sleeper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, widM + 0.12), timberMat);
      sleeper.position.set(sx, 0.04, 0);
      group.add(sleeper);

      // Top & side ratchet lashing strap
      const topStrap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, widM + 0.06), copperAccentMat);
      topStrap.position.set(sx, heiM + 0.02, 0);
      group.add(topStrap);

      for (const sz of [-1, 1]) {
        const sideStrap = new THREE.Mesh(new THREE.BoxGeometry(0.08, heiM + 0.08, 0.03), copperAccentMat);
        sideStrap.position.set(sx, heiM / 2, sz * (widM / 2 + 0.02));
        group.add(sideStrap);
      }
    }
  }

  return group;
}

// ============================================================================
// Aerodynamic Sculpted Japanese Truck / Tractor Cab
// ============================================================================

function buildSculptedTruckCab(
  cabLen: number,
  cabH: number,
  W1: number,
  paintMat: THREE.Material,
  darkMetalMat: THREE.Material,
  chassisMat: THREE.Material,
  chromeMat: THREE.Material,
  glassMat: THREE.Material,
  headlightMat: THREE.Material,
  amberLampMat: THREE.Material,
  isTractor: boolean
): THREE.Group {
  const cabGroup = new THREE.Group();

  // Beveled side profile extruded along Z (centered around 0)
  const halfL = cabLen / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0);
  shape.lineTo(halfL - 0.14, 0);
  shape.lineTo(halfL, 0.24);
  shape.lineTo(halfL, cabH * 0.56);
  // Aerodynamic sloped front windshield face
  shape.lineTo(halfL - 0.26, cabH - 0.14);
  shape.lineTo(halfL - 0.44, cabH);
  shape.lineTo(-halfL + 0.12, cabH);
  shape.lineTo(-halfL, cabH - 0.12);
  shape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: W1 * 0.9,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.045,
    bevelThickness: 0.045,
  });
  extrudeGeo.translate(0, 0, -(W1 * 0.9) / 2);

  const cabShell = new THREE.Mesh(extrudeGeo, paintMat);
  cabShell.castShadow = true;
  cabShell.receiveShadow = true;
  cabGroup.add(cabShell);

  // Dark cabin interior core (gives depth behind windshield glass)
  const interior = new THREE.Mesh(
    new THREE.BoxGeometry(cabLen * 0.72, cabH * 0.34, W1 * 0.78),
    chassisMat
  );
  interior.position.set(0.08, cabH * 0.72, 0);
  cabGroup.add(interior);

  // Sloped front windshield glass matching cab rake angle
  const windH = cabH * 0.38;
  const wind = new THREE.Mesh(new THREE.BoxGeometry(0.06, windH, W1 * 0.84), glassMat);
  wind.position.set(halfL - 0.13, cabH * 0.75, 0);
  wind.rotation.z = 0.26;
  cabGroup.add(wind);

  // Windshield wiper blades
  for (const wz of [-W1 * 0.18, W1 * 0.16]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.48), chassisMat);
    wiper.position.set(halfL - 0.04, cabH * 0.58, wz);
    wiper.rotation.x = 0.18;
    cabGroup.add(wiper);
  }

  // Side cab door windows + black B-pillar trim
  const sideWin = new THREE.Mesh(
    new THREE.BoxGeometry(cabLen * 0.48, cabH * 0.32, W1 * 0.995),
    glassMat
  );
  sideWin.position.set(halfL - cabLen * 0.36, cabH * 0.74, 0);
  cabGroup.add(sideWin);

  // Exterior sun visor above windshield
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, W1 * 0.92), darkMetalMat);
  visor.position.set(halfL - 0.24, cabH - 0.05, 0);
  visor.rotation.z = -0.22;
  visor.castShadow = true;
  cabGroup.add(visor);

  // Front recessed multi-slat chrome radiator grille
  const grilleW = W1 * 0.72;
  const grilleH = cabH * 0.34;
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.08, grilleH, grilleW), darkMetalMat);
  grille.position.set(halfL + 0.03, cabH * 0.34, 0);
  cabGroup.add(grille);

  for (let g = 0; g < 4; g++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.04, grilleW * 0.92), chromeMat);
    slat.position.set(halfL + 0.04, cabH * 0.21 + g * (grilleH / 4.2), 0);
    cabGroup.add(slat);
  }

  // Heavy molded front bumper + recessed fog/headlamps + license plate
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.36, W1 * 0.98), chassisMat);
  bumper.position.set(halfL + 0.05, 0.12, 0);
  bumper.castShadow = true;
  cabGroup.add(bumper);

  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.16, 0.36),
    new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.4 })
  );
  plate.position.set(halfL + 0.17, 0.12, 0);
  cabGroup.add(plate);

  for (const side of [-1, 1]) {
    // LED projector headlight + daytime strip
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.3), headlightMat);
    hl.position.set(halfL + 0.14, 0.18, side * (W1 * 0.35));
    cabGroup.add(hl);

    // Corner amber turn signal
    const sig = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.13, 0.11), amberLampMat);
    sig.position.set(halfL + 0.11, 0.24, side * (W1 * 0.46));
    cabGroup.add(sig);

    // Roof clearance marker lamp
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.1), amberLampMat);
    marker.position.set(halfL - 0.32, cabH + 0.06, side * (W1 * 0.36));
    cabGroup.add(marker);

    // Boarding step recesses & vertical door grab handle
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.12), chromeMat);
    step.position.set(halfL - cabLen * 0.32, 0.06, side * (W1 * 0.48));
    cabGroup.add(step);

    // Dual-arm West-Coast side mirrors
    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.24), chassisMat);
    upperArm.position.set(halfL - 0.14, cabH * 0.88, side * (W1 * 0.52));
    cabGroup.add(upperArm);

    const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.24), chassisMat);
    lowerArm.position.set(halfL - 0.1, cabH * 0.62, side * (W1 * 0.52));
    cabGroup.add(lowerArm);

    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.46, 0.14), darkMetalMat);
    mirrorHousing.position.set(halfL - 0.06, cabH * 0.75, side * (W1 * 0.6));
    mirrorHousing.castShadow = true;
    cabGroup.add(mirrorHousing);
  }

  // Twin chrome air horns on roof
  if (isTractor) {
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.48, 10), chromeMat);
      horn.rotation.z = Math.PI / 2;
      horn.position.set(halfL - 0.6, cabH + 0.08, side * (W1 * 0.24));
      cabGroup.add(horn);
    }

    // Sloped aerodynamic roof wind deflector
    const fairingShape = new THREE.Shape();
    fairingShape.moveTo(-cabLen * 0.46, 0);
    fairingShape.lineTo(cabLen * 0.24, 0);
    fairingShape.lineTo(-cabLen * 0.46, 0.62);
    fairingShape.closePath();
    const fairingGeo = new THREE.ExtrudeGeometry(fairingShape, {
      depth: W1 * 0.86,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03,
      bevelSegments: 2,
    });
    fairingGeo.translate(0, 0, -(W1 * 0.86) / 2);
    const fairing = new THREE.Mesh(fairingGeo, paintMat);
    fairing.position.set(-0.06, cabH, 0);
    fairing.castShadow = true;
    cabGroup.add(fairing);
  }

  return cabGroup;
}

// ============================================================================
// Main Photorealistic 3D Vehicle Rig Builder
// ============================================================================

export function buildPhotorealisticVehicleRig(
  specs: VehicleSpecs,
  cargo: CargoPayloadSpec,
  anisotropy = 4
): VehicleRig3D {
  const tractorGroup = new THREE.Group();
  const trailerGroup = new THREE.Group();
  const frontWheelSteerPivots: THREE.Group[] = [];
  const spinWheels: THREE.Group[] = [];
  const textures: THREE.Texture[] = [];
  let craneHandles: CraneRigHandles | null = null;

  const style = inferVehicleBodyStyle(specs);
  const L1 = Math.max(1.5, specs.tractorWheelbase * MM_TO_M);
  const W1 = Math.max(1.5, specs.tractorWidth * MM_TO_M);
  const FOH1 = Math.max(0.4, specs.tractorFrontOverhang * MM_TO_M);
  const ROH1 = Math.max(0.4, specs.tractorRearOverhang * MM_TO_M);
  const halfTrack1 = Math.max(0.5, (W1 - 0.36) / 2);
  const wheelR = style === 'crane' ? 0.68 : 0.52;

  const hazardTex = createHazardChevronTexture(anisotropy);
  const diamondTex = createDiamondPlateTexture(anisotropy);
  const tireTreadTex = createTireTreadTexture(anisotropy);
  const alloyRimTex = createWheelRimTexture(anisotropy, style === 'crane' ? '#eab308' : '#cbd5e1');
  textures.push(hazardTex, diamondTex, tireTreadTex, alloyRimTex);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: style === 'crane' ? '#eab308' : style === 'cargo' ? '#f8fafc' : '#0369a1',
    roughness: 0.22,
    metalness: 0.2,
    clearcoat: 0.92,
    clearcoatRoughness: 0.12,
  });
  const chassisMat = new THREE.MeshStandardMaterial({
    color: '#18181b',
    roughness: 0.62,
    metalness: 0.58,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.48,
    metalness: 0.65,
  });
  const diamondDeckMat = new THREE.MeshStandardMaterial({
    map: diamondTex,
    roughness: 0.46,
    metalness: 0.72,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.14,
    metalness: 0.95,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.36,
    metalness: 0.16,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#0c192c',
    roughness: 0.05,
    metalness: 0.22,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.78,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    map: tireTreadTex,
    roughness: 0.9,
    metalness: 0.04,
  });
  const tireSideMat = new THREE.MeshStandardMaterial({
    color: '#18181b',
    roughness: 0.88,
    metalness: 0.05,
  });
  const rimFaceMat = new THREE.MeshStandardMaterial({
    map: alloyRimTex,
    roughness: 0.28,
    metalness: 0.82,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#fef9c3',
    emissive: '#fef08a',
    emissiveIntensity: 0.95,
    roughness: 0.12,
  });
  const amberLampMat = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    emissive: '#f59e0b',
    emissiveIntensity: 0.75,
    roughness: 0.2,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#dc2626',
    emissiveIntensity: 0.7,
    roughness: 0.22,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    emissive: '#fffbeb',
    emissiveIntensity: 0,
    roughness: 0.2,
  });

  if (style === 'crane') {
    // =========================================================================
    // PHOTOREALISTIC MOBILE CRANE (25t - 70t+ Rough/All-Terrain Crane)
    // =========================================================================
    const isHeavyCrane = L1 >= 4.0 || /70|80|100|120/i.test(specs.name);
    const craneYellowMat = paintMat;
    const boomMidMat = new THREE.MeshPhysicalMaterial({
      color: '#d97706',
      roughness: 0.28,
      metalness: 0.35,
      clearcoat: 0.65,
    });
    const boomInnerMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.36,
      metalness: 0.68,
    });
    const steelPlateMat = new THREE.MeshStandardMaterial({
      map: diamondTex,
      color: '#64748b',
      roughness: 0.55,
      metalness: 0.76,
    });

    const carrierFront = Math.min(L1 + FOH1 * 0.46, L1 + 1.55);
    const carrierRear = -Math.min(ROH1 * 0.72, 2.35);
    const carrierLen = carrierFront - carrierRear;
    const carrierCenterX = (carrierFront + carrierRear) / 2;

    // Lower carrier steel deck + diamond-plate walkways
    const carrierDeck = new THREE.Mesh(
      new THREE.BoxGeometry(carrierLen, 0.44, W1 * 0.9),
      diamondDeckMat
    );
    carrierDeck.position.set(carrierCenterX, wheelR + 0.44, 0);
    carrierDeck.castShadow = true;
    carrierDeck.receiveShadow = true;
    tractorGroup.add(carrierDeck);

    // Front & rear hazard bumper beams
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.26, W1 * 0.96), hazardMat);
    frontBumper.position.set(carrierFront + 0.06, wheelR + 0.22, 0);
    tractorGroup.add(frontBumper);

    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.26, W1 * 0.96), hazardMat);
    rearBumper.position.set(carrierRear - 0.06, wheelR + 0.22, 0);
    tractorGroup.add(rearBumper);

    // Side fender housings + boarding ladders
    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(
        new THREE.BoxGeometry(carrierLen * 0.9, 0.14, 0.28),
        chassisMat
      );
      fender.position.set(carrierCenterX, wheelR + 0.7, side * (W1 * 0.43));
      tractorGroup.add(fender);

      // Headlights, taillights & reverse lamps
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.26), headlightMat);
      hl.position.set(carrierFront + 0.04, wheelR + 0.48, side * (W1 * 0.34));
      tractorGroup.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.24), taillightMat);
      tl.position.set(carrierRear - 0.04, wheelR + 0.48, side * (W1 * 0.34));
      tractorGroup.add(tl);

      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.18), reverseLightMat);
      rl.position.set(carrierRear - 0.045, wheelR + 0.48, side * (W1 * 0.18));
      tractorGroup.add(rl);
    }

    // 4 Telescoping H-Type Outrigger Boxes + Animated Slide Beams + Hydraulic Jacks + Steel Mats
    const outriggerXs = [carrierFront - 0.38, carrierRear + 0.38];
    const outriggerSlideBeams: Array<{ mesh: THREE.Group; side: -1 | 1; x: number }> = [];
    const outriggerPads: THREE.Mesh[] = [];

    for (const ox of outriggerXs) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.48, W1 * 0.96), chassisMat);
      housing.position.set(ox, wheelR + 0.18, 0);
      housing.castShadow = true;
      tractorGroup.add(housing);

      for (const side of [-1, 1] as const) {
        const slideGroup = new THREE.Group();
        slideGroup.position.set(ox, wheelR + 0.18, side * (W1 * 0.46));

        // Inner telescoping steel outrigger beam (points back toward carrier)
        const beamMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.36, 0.32, 3.2),
          craneYellowMat
        );
        beamMesh.position.set(0, 0, -side * 1.48);
        beamMesh.castShadow = true;
        slideGroup.add(beamMesh);

        // Hazard tip cap
        const tipCap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.14), hazardMat);
        tipCap.position.set(0, 0, side * 0.14);
        slideGroup.add(tipCap);

        // Vertical hydraulic jack housing
        const jackTube = new THREE.Mesh(
          new THREE.CylinderGeometry(0.13, 0.14, 0.72, 12),
          darkMetalMat
        );
        jackTube.position.set(0, -0.14, side * 0.04);
        jackTube.castShadow = true;
        slideGroup.add(jackTube);

        // Extendable chrome jack piston rod + float pad + steel spreader mat (敷鉄板)
        const jackRod = new THREE.Mesh(
          new THREE.CylinderGeometry(0.085, 0.085, wheelR + 0.18, 12),
          chromeMat
        );
        jackRod.position.set(0, -(wheelR + 0.16) / 2 - 0.08, side * 0.04);
        slideGroup.add(jackRod);

        const floatPad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.32, 0.09, 14),
          hazardMat
        );
        floatPad.position.set(0, -(wheelR + 0.14), side * 0.04);
        slideGroup.add(floatPad);

        // Heavy steel ground mat (敷鉄板 1.5m x 1.5m) shown when deployed
        const steelMat = new THREE.Mesh(
          new THREE.BoxGeometry(1.45, 0.06, 1.45),
          steelPlateMat
        );
        steelMat.position.set(0, -(wheelR + 0.16), side * 0.04);
        steelMat.receiveShadow = true;
        steelMat.visible = false;
        slideGroup.add(steelMat);

        tractorGroup.add(slideGroup);
        outriggerSlideBeams.push({ mesh: slideGroup, side, x: ox });
        outriggerPads.push(steelMat);
      }
    }

    // Slewing Turntable Bearing Ring
    const turretPivotX = L1 * 0.36;
    const slewingRing = new THREE.Mesh(
      new THREE.CylinderGeometry(1.04, 1.12, 0.3, 28),
      chassisMat
    );
    slewingRing.position.set(turretPivotX, wheelR + 0.82, 0);
    tractorGroup.add(slewingRing);

    // =========================================================================
    // REVOLVING UPPER TURRET GROUP (rotates by slewAngleDeg)
    // =========================================================================
    const turretGroup = new THREE.Group();
    turretGroup.position.set(turretPivotX, wheelR + 0.96, 0);
    tractorGroup.add(turretGroup);

    const upperRearLocalX = -ROH1 - turretPivotX;
    const upperFrontLocalX = L1 * 0.76 - turretPivotX;
    const upperLen = upperFrontLocalX - upperRearLocalX;

    const upperDeck = new THREE.Mesh(
      new THREE.BoxGeometry(upperLen, 0.52, W1 * 0.84),
      craneYellowMat
    );
    upperDeck.position.set((upperFrontLocalX + upperRearLocalX) / 2, 0.26, 0);
    upperDeck.castShadow = true;
    turretGroup.add(upperDeck);

    // Stacked Heavy Rear Counterweight Slabs with Hazard Stripes & Lifting Lugs
    const cwLen = Math.max(1.25, ROH1 * 0.44);
    const cw = new THREE.Mesh(
      new THREE.BoxGeometry(cwLen, isHeavyCrane ? 1.42 : 1.16, W1 * 0.94),
      darkMetalMat
    );
    cw.position.set(upperRearLocalX + cwLen / 2, 0.72, 0);
    cw.castShadow = true;
    turretGroup.add(cw);

    const cwStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.28, W1 * 0.88),
      hazardMat
    );
    cwStripe.position.set(upperRearLocalX - 0.01, 0.48, 0);
    turretGroup.add(cwStripe);

    // Engine hood + vertical exhaust muffler + winch drum on left side
    const engineHood = new THREE.Mesh(
      new THREE.BoxGeometry(upperLen * 0.5, 0.86, W1 * 0.34),
      craneYellowMat
    );
    engineHood.position.set(upperRearLocalX + cwLen + upperLen * 0.22, 0.9, -W1 * 0.24);
    engineHood.castShadow = true;
    turretGroup.add(engineHood);

    const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.35, 10), chromeMat);
    exhaustPipe.position.set(upperRearLocalX + cwLen + 0.35, 1.45, -W1 * 0.38);
    turretGroup.add(exhaustPipe);

    const winchDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.72, 16),
      chassisMat
    );
    winchDrum.rotation.x = Math.PI / 2;
    winchDrum.position.set(upperRearLocalX + cwLen + 0.48, 0.84, 0);
    turretGroup.add(winchDrum);

    // Modern Panoramic Operator Cabin on Right Side of Turret
    const cabW = W1 * 0.38;
    const cabL = 2.25;
    const cabH = 1.72;
    const cabLocalX = 0.72;
    const cabLocalZ = W1 * 0.28;

    const opCab = new THREE.Mesh(new THREE.BoxGeometry(cabL, cabH, cabW), craneYellowMat);
    opCab.position.set(cabLocalX, 0.92, cabLocalZ);
    opCab.castShadow = true;
    turretGroup.add(opCab);

    const opFrontGlass = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, cabH * 0.68, cabW * 0.86),
      glassMat
    );
    opFrontGlass.position.set(cabLocalX + cabL / 2 + 0.01, 1.02, cabLocalZ);
    opFrontGlass.rotation.z = 0.12;
    turretGroup.add(opFrontGlass);

    const opTopGlass = new THREE.Mesh(
      new THREE.BoxGeometry(cabL * 0.56, 0.05, cabW * 0.82),
      glassMat
    );
    opTopGlass.position.set(cabLocalX + 0.28, 0.92 + cabH / 2 + 0.01, cabLocalZ);
    turretGroup.add(opTopGlass);

    const opSideGlass = new THREE.Mesh(
      new THREE.BoxGeometry(cabL * 0.72, cabH * 0.56, cabW + 0.03),
      glassMat
    );
    opSideGlass.position.set(cabLocalX + 0.14, 1.04, cabLocalZ);
    turretGroup.add(opSideGlass);

    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.18, 12), amberLampMat);
    beacon.position.set(cabLocalX - 0.58, 0.92 + cabH / 2 + 0.1, cabLocalZ);
    turretGroup.add(beacon);

    // =========================================================================
    // TELESCOPIC 4-STAGE BOOM & HYDRAULIC LUFFING CYLINDER
    // =========================================================================
    const boomPivotLocalX = upperRearLocalX + cwLen + 0.18;
    const boomPivotLocalY = 1.24;
    const boomPivotLocalZ = -W1 * 0.1;

    const boomTipTravelLocalX = L1 + FOH1 - turretPivotX;
    const travelBoomLenM = Math.max(6.5, boomTipTravelLocalX - boomPivotLocalX);
    const baseStageLenM = travelBoomLenM * 0.78;

    const boomPivotGroup = new THREE.Group();
    boomPivotGroup.position.set(boomPivotLocalX, boomPivotLocalY, boomPivotLocalZ);
    turretGroup.add(boomPivotGroup);

    // Stage 1 (Outer base box boom)
    const stage1 = new THREE.Mesh(
      new THREE.BoxGeometry(baseStageLenM, 0.78, 0.68),
      craneYellowMat
    );
    stage1.position.set(baseStageLenM / 2, 0, 0);
    stage1.castShadow = true;
    boomPivotGroup.add(stage1);

    // Stage 2, 3, 4 telescoping inner sections (positions updated dynamically in updateCraneRig3D)
    const stage2Len = baseStageLenM * 0.92;
    const boomStage2 = new THREE.Mesh(
      new THREE.BoxGeometry(stage2Len, 0.66, 0.58),
      boomMidMat
    );
    boomStage2.castShadow = true;
    boomPivotGroup.add(boomStage2);

    const stage3Len = baseStageLenM * 0.88;
    const boomStage3 = new THREE.Mesh(
      new THREE.BoxGeometry(stage3Len, 0.54, 0.48),
      craneYellowMat
    );
    boomStage3.castShadow = true;
    boomPivotGroup.add(boomStage3);

    const stage4Len = baseStageLenM * 0.84;
    const boomStage4 = new THREE.Mesh(
      new THREE.BoxGeometry(stage4Len, 0.44, 0.38),
      boomInnerMat
    );
    boomStage4.castShadow = true;
    boomPivotGroup.add(boomStage4);

    // Boom Sheave Head (at exact tip of boom)
    const boomHeadGroup = new THREE.Group();
    const headBody = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.66, 0.56), darkMetalMat);
    headBody.position.set(-0.22, -0.04, 0);
    headBody.castShadow = true;
    boomHeadGroup.add(headBody);

    const sheaveWheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.34, 16),
      hazardMat
    );
    sheaveWheel.rotation.x = Math.PI / 2;
    sheaveWheel.position.set(0.05, -0.1, 0);
    boomHeadGroup.add(sheaveWheel);

    // Plumb-hanging Hook + Hoist Cable + Spreader Beam + Suspended BESS Group
    const hookHangGroup = new THREE.Group();
    hookHangGroup.position.set(0.05, -0.22, 0);
    boomHeadGroup.add(hookHangGroup);

    const hoistCableMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 1.0, 8),
      chassisMat
    );
    hookHangGroup.add(hoistCableMesh);

    const hookBlockGroup = new THREE.Group();
    const hookSheaveBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.28), hazardMat);
    hookSheaveBox.castShadow = true;
    hookBlockGroup.add(hookSheaveBox);

    const hookCurve = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.045, 8, 16, Math.PI * 1.4),
      darkMetalMat
    );
    hookCurve.position.set(0, -0.36, 0);
    hookCurve.rotation.z = Math.PI * 0.75;
    hookBlockGroup.add(hookCurve);
    hookHangGroup.add(hookBlockGroup);

    // Rigging (Spreader Beam + 4 Wire Slings + Suspended BESS/Cabinet Cargo)
    const riggingGroup = new THREE.Group();
    if (cargo.enabled) {
      const cLen = Math.max(0.8, cargo.lengthMm * MM_TO_M);
      const cWid = Math.max(0.6, cargo.widthMm * MM_TO_M);
      const cHei = Math.max(0.6, cargo.heightMm * MM_TO_M);
      const spreaderY = -0.95;
      const cargoTopY = -2.35;

      // Steel spreader lifting beam (天秤ビーム)
      const spreader = new THREE.Mesh(
        new THREE.BoxGeometry(cLen * 0.86, 0.16, 0.18),
        hazardMat
      );
      spreader.position.set(0, spreaderY, 0);
      spreader.castShadow = true;
      riggingGroup.add(spreader);

      // 2 upper slings from hook to spreader beam
      const slingMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.8, roughness: 0.35 });
      const addSling = (p1: THREE.Vector3, p2: THREE.Vector3) => {
        const dir = p2.clone().sub(p1);
        const len = dir.length();
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, len, 6), slingMat);
        mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        riggingGroup.add(mesh);
      };

      const hookOrigin = new THREE.Vector3(0, -0.42, 0);
      addSling(hookOrigin, new THREE.Vector3(-cLen * 0.38, spreaderY + 0.06, 0));
      addSling(hookOrigin, new THREE.Vector3(cLen * 0.38, spreaderY + 0.06, 0));

      // 4 lower slings from spreader beam to 4 top corners of BESS/Cabinet
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addSling(
            new THREE.Vector3(sx * cLen * 0.38, spreaderY - 0.06, 0),
            new THREE.Vector3(sx * (cLen * 0.46), cargoTopY, sz * (cWid * 0.46))
          );
        }
      }

      const suspendedCargo = buildBessCargoMesh(cargo, anisotropy, textures, false);
      suspendedCargo.position.set(0, cargoTopY - cHei, 0);
      riggingGroup.add(suspendedCargo);
    }
    riggingGroup.visible = false;
    hookBlockGroup.add(riggingGroup);

    boomPivotGroup.add(boomHeadGroup);

    // Hydraulic Luffing Cylinder (dynamically aimed at boom underside)
    const luffingCylinderBase = new THREE.Vector3(
      boomPivotLocalX + 1.55,
      0.56,
      boomPivotLocalZ
    );
    const luffingCylGroup = new THREE.Group();
    luffingCylGroup.position.copy(luffingCylinderBase);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.16, 2.2, 12),
      darkMetalMat
    );
    barrel.position.y = 1.1;
    luffingCylGroup.add(barrel);

    const luffingRodMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 1.0, 12),
      chromeMat
    );
    luffingCylGroup.add(luffingRodMesh);
    turretGroup.add(luffingCylGroup);

    // Work-Mode Ground Safety Overlay (Working Radius Ring & Outrigger Support Perimeter)
    const workOverlayGroup = new THREE.Group();
    workOverlayGroup.position.set(turretPivotX, 0.04, 0);
    const ringGeo = new THREE.RingGeometry(0.95, 1.0, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#2563eb',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const workRadiusRing = new THREE.Mesh(ringGeo, ringMat);
    workOverlayGroup.add(workRadiusRing);

    const fpPts = [
      new THREE.Vector3(-2, 0.02, -3),
      new THREE.Vector3(2, 0.02, -3),
      new THREE.Vector3(2, 0.02, 3),
      new THREE.Vector3(-2, 0.02, 3),
    ];
    const outriggerFootprintLine = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(fpPts),
      new THREE.LineBasicMaterial({ color: '#f59e0b' })
    );
    workOverlayGroup.add(outriggerFootprintLine);
    workOverlayGroup.visible = false;
    tractorGroup.add(workOverlayGroup);

    // Carrier Axles & Oversized Off-Road Treaded Crane Tires (2 axles for 25t, 4 axles for 70t)
    const axleXs = isHeavyCrane ? [L1, L1 * 0.68, L1 * 0.3, 0] : [L1, 0];
    for (let ai = 0; ai < axleXs.length; ai++) {
      const ax = axleXs[ai];
      const isSteered = ai === 0 || (isHeavyCrane && ai === 1);
      // Heavy steel axle tube under carrier
      const axleTube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, halfTrack1 * 1.9, 10),
        chassisMat
      );
      axleTube.rotation.x = Math.PI / 2;
      axleTube.position.set(ax, wheelR, 0);
      tractorGroup.add(axleTube);

      for (const side of [-1, 1]) {
        const wMesh = createDetailedWheel(
          wheelR,
          0.48,
          craneYellowMat,
          rimFaceMat,
          tireMat,
          tireSideMat,
          false
        );
        if (isSteered) {
          const pivot = new THREE.Group();
          pivot.position.set(ax, wheelR, side * halfTrack1);
          pivot.add(wMesh);
          tractorGroup.add(pivot);
          frontWheelSteerPivots.push(pivot);
        } else {
          wMesh.position.set(ax, wheelR, side * halfTrack1);
          tractorGroup.add(wMesh);
        }
        spinWheels.push(wMesh);
      }
    }

    craneHandles = {
      turretGroup,
      boomPivotGroup,
      boomStage2,
      boomStage3,
      boomStage4,
      boomHeadGroup,
      luffingCylinderBase,
      luffingCylGroup,
      luffingRodMesh,
      hookHangGroup,
      hoistCableMesh,
      hookBlockGroup,
      riggingGroup,
      outriggerSlideBeams,
      outriggerPads,
      workOverlayGroup,
      workRadiusRing,
      outriggerFootprintLine,
      travelBoomLenM,
      baseStageLenM,
      carrierWidthM: W1,
      wheelR,
      turretPivotX,
      boomPivotLocalX,
      boomPivotLocalY,
      boomPivotLocalZ,
    };
  } else {
    // =========================================================================
    // PHOTOREALISTIC TRUCK / SEMI-TRACTOR CAB & CHASSIS
    // =========================================================================
    const chassisLen = L1 + FOH1 + ROH1 - 0.1;
    const chassisCenterX = (L1 + FOH1 - ROH1) / 2;

    // Twin parallel C-channel steel frame rails + crossmembers
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(chassisLen, 0.28, 0.12),
        chassisMat
      );
      rail.position.set(chassisCenterX, wheelR + 0.14, side * (W1 * 0.22));
      rail.castShadow = true;
      tractorGroup.add(rail);
    }

    const cabLen =
      specs.vehicleType === 'rigid'
        ? Math.min(2.25, L1 * 0.42 + FOH1 * 0.9)
        : Math.min(2.75, L1 * 0.56 + FOH1 * 0.85);
    const cabH = specs.vehicleType === 'rigid' ? 2.28 : 2.58;
    const cabCenterX = L1 + FOH1 - cabLen / 2;

    const cab = buildSculptedTruckCab(
      cabLen,
      cabH,
      W1,
      paintMat,
      darkMetalMat,
      chassisMat,
      chromeMat,
      glassMat,
      headlightMat,
      amberLampMat,
      specs.vehicleType === 'tractor-trailer'
    );
    cab.position.set(cabCenterX, wheelR + 0.26, 0);
    tractorGroup.add(cab);

    // Under-frame aluminum cylindrical fuel tanks, battery box, mudguards
    for (const side of [-1, 1]) {
      const tankLen = Math.min(1.5, L1 * 0.36);
      const tank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.26, tankLen, 16),
        chromeMat
      );
      tank.rotation.z = Math.PI / 2;
      tank.position.set(L1 * 0.44, wheelR + 0.04, side * (W1 * 0.38));
      tank.castShadow = true;
      tractorGroup.add(tank);

      // Black tank mounting straps
      for (const st of [-0.32, 0.32]) {
        const strap = new THREE.Mesh(
          new THREE.CylinderGeometry(0.275, 0.275, 0.06, 16),
          chassisMat
        );
        strap.rotation.z = Math.PI / 2;
        strap.position.set(L1 * 0.44 + st * tankLen, wheelR + 0.04, side * (W1 * 0.38));
        tractorGroup.add(strap);
      }

      // Wheel arch fenders
      const fGuard = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.12, 0.42), chassisMat);
      fGuard.position.set(L1, wheelR + 0.62, side * halfTrack1);
      tractorGroup.add(fGuard);
    }

    if (specs.vehicleType === 'rigid') {
      const bodyLen = Math.max(2.2, L1 + FOH1 + ROH1 - cabLen - 0.22);
      const cargoCenterX = -ROH1 + bodyLen / 2;

      if (cargo.enabled) {
        // Flatbed Rigid Truck carrying strapped BESS/Cabinet Cargo!
        const bed = new THREE.Mesh(
          new THREE.BoxGeometry(bodyLen, 0.22, W1 * 0.98),
          diamondDeckMat
        );
        bed.position.set(cargoCenterX, wheelR + 0.38, 0);
        bed.castShadow = true;
        bed.receiveShadow = true;
        tractorGroup.add(bed);

        const headboard = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 1.35, W1 * 0.94),
          darkMetalMat
        );
        headboard.position.set(cargoCenterX + bodyLen / 2 - 0.08, wheelR + 1.1, 0);
        tractorGroup.add(headboard);

        const cargoMesh = buildBessCargoMesh(cargo, anisotropy, textures, true);
        cargoMesh.position.set(cargoCenterX - 0.06, wheelR + 0.49, 0);
        tractorGroup.add(cargoMesh);
      } else {
        // Corrugated Aluminum Wing-Body Cargo Van
        const corrTex = createCorrugatedContainerTexture(anisotropy, '#f8fafc');
        textures.push(corrTex);
        const vanSideMat = new THREE.MeshStandardMaterial({
          map: corrTex,
          roughness: 0.32,
          metalness: 0.3,
        });
        const vanTopMat = new THREE.MeshStandardMaterial({
          color: '#f1f5f9',
          roughness: 0.4,
          metalness: 0.25,
        });
        const cargoH = 2.58;
        const van = new THREE.Mesh(
          new THREE.BoxGeometry(bodyLen, cargoH, W1),
          [vanTopMat, vanTopMat, vanTopMat, chassisMat, vanSideMat, vanSideMat]
        );
        van.position.set(cargoCenterX, wheelR + 0.36 + cargoH / 2, 0);
        van.castShadow = true;
        van.receiveShadow = true;
        tractorGroup.add(van);
      }

      // Side underrun guards + rear bumper + lights
      for (const side of [-1, 1]) {
        const underrun = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(1.2, L1 - 1.35), 0.14, 0.06),
          chromeMat
        );
        underrun.position.set(L1 * 0.5, wheelR - 0.08, side * (W1 * 0.48));
        tractorGroup.add(underrun);

        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.26), taillightMat);
        tl.position.set(-ROH1 - 0.01, wheelR + 0.44, side * (W1 * 0.38));
        tractorGroup.add(tl);

        const rl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.18), reverseLightMat);
        rl.position.set(-ROH1 - 0.015, wheelR + 0.44, side * (W1 * 0.22));
        tractorGroup.add(rl);
      }
      const rearBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, W1 * 0.94), chassisMat);
      rearBar.position.set(-ROH1 + 0.05, wheelR - 0.06, 0);
      tractorGroup.add(rearBar);
    } else {
      // Heavy Semi-Tractor Behind-Cab Catwalk, Twin Exhaust Stacks, Air Hoses & Fifth Wheel
      const catwalk = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.06, W1 * 0.66),
        diamondDeckMat
      );
      catwalk.position.set(L1 + FOH1 - cabLen - 0.62, wheelR + 0.32, 0);
      tractorGroup.add(catwalk);

      for (const side of [-1, 1]) {
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 12), chromeMat);
        stack.position.set(L1 + FOH1 - cabLen - 0.1, wheelR + 1.98, side * (W1 * 0.44));
        stack.castShadow = true;
        tractorGroup.add(stack);

        const rGuard = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.52), chassisMat);
        rGuard.position.set(0, wheelR + 0.62, side * halfTrack1);
        tractorGroup.add(rGuard);
      }

      // Fifth wheel coupler plate
      const fifthWheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.48, 0.52, 0.14, 20),
        darkMetalMat
      );
      fifthWheel.position.set(specs.couplerOffset * MM_TO_M, wheelR + 0.36, 0);
      tractorGroup.add(fifthWheel);
    }

    // Steered Front Wheels & Dual Rear Drive Wheels
    for (const side of [-1, 1]) {
      const steerPivot = new THREE.Group();
      steerPivot.position.set(L1, wheelR, side * halfTrack1);
      const fw = createDetailedWheel(wheelR, 0.34, chromeMat, rimFaceMat, tireMat, tireSideMat, false);
      steerPivot.add(fw);
      tractorGroup.add(steerPivot);
      frontWheelSteerPivots.push(steerPivot);
      spinWheels.push(fw);

      const rw = createDetailedWheel(wheelR, 0.5, chromeMat, rimFaceMat, tireMat, tireSideMat, true);
      rw.position.set(0, wheelR, side * (halfTrack1 - 0.04));
      tractorGroup.add(rw);
      spinWheels.push(rw);
    }
  }

  // Soft contact shadow disc under tractor/crane
  const shadowGeo = new THREE.CircleGeometry(Math.max(W1, L1) * 0.62, 24);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#09090b',
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const tractorShadow = new THREE.Mesh(shadowGeo, shadowMat);
  tractorShadow.position.set(L1 * 0.45, 0.016, 0);
  tractorGroup.add(tractorShadow);

  // =========================================================================
  // PHOTOREALISTIC SEMI-TRAILER + BESS CARGO PAYLOAD
  // =========================================================================
  if (specs.vehicleType === 'tractor-trailer' && specs.trailerLength > 0) {
    const L2 = specs.trailerLength * MM_TO_M;
    const W2 = (specs.trailerWidth || specs.tractorWidth) * MM_TO_M;
    const Lt = specs.kingpinToRear * MM_TO_M;
    const FOH2 = specs.trailerFrontOverhang * MM_TO_M;
    const ROH2 = Math.max(0.2, L2 - FOH2 - Lt);
    const halfTrack2 = Math.max(0.5, (W2 - 0.4) / 2);
    const isLowbed = style === 'lowbed';

    const trailerPaintMat = new THREE.MeshPhysicalMaterial({
      color: isLowbed ? '#b91c1c' : '#334155',
      roughness: 0.32,
      metalness: 0.38,
      clearcoat: 0.65,
    });
    const deckWoodMat = new THREE.MeshStandardMaterial({
      color: '#57534e',
      roughness: 0.85,
      metalness: 0.1,
    });

    if (isLowbed) {
      // Heavy 16-Wheel Gooseneck Lowbed Trailer (重機・BESS運搬用低床トレーラ)
      const neckLen = FOH2 + 1.9;
      const neck = new THREE.Mesh(new THREE.BoxGeometry(neckLen, 0.38, W2 * 0.74), trailerPaintMat);
      neck.position.set(FOH2 - neckLen / 2, wheelR + 0.72, 0);
      neck.castShadow = true;
      trailerGroup.add(neck);

      const headboard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.05, W2 * 0.74), trailerPaintMat);
      headboard.position.set(FOH2 - 0.08, wheelR + 1.32, 0);
      headboard.castShadow = true;
      trailerGroup.add(headboard);

      // Sloped transition gooseneck beams
      const stepBeam = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.34, W2 * 0.68), trailerPaintMat);
      stepBeam.position.set(FOH2 - neckLen - 0.28, wheelR + 0.48, 0);
      stepBeam.rotation.z = 0.44;
      trailerGroup.add(stepBeam);

      const deckLen = Math.max(3.2, L2 - neckLen);
      const deckCenterX = FOH2 - neckLen - deckLen / 2;
      const deckTopY = wheelR + 0.52;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.36, W2 * 0.94), deckWoodMat);
      deck.position.set(deckCenterX, deckTopY - 0.18, 0);
      deck.castShadow = true;
      deck.receiveShadow = true;
      trailerGroup.add(deck);

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.28, 0.15), trailerPaintMat);
        rail.position.set(deckCenterX, deckTopY - 0.12, side * (W2 / 2 - 0.075));
        trailerGroup.add(rail);
      }

      // Rear loading dovetail & yellow/black hazard stripe
      const rearHazard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, W2 * 0.92), hazardMat);
      rearHazard.position.set(-(Lt + ROH2) + 0.05, deckTopY - 0.14, 0);
      trailerGroup.add(rearHazard);

      // Mount strapped 3D BESS / Heavy Cabinet Cargo onto Lowbed Deck
      if (cargo.enabled) {
        const bessMesh = buildBessCargoMesh(cargo, anisotropy, textures, true);
        bessMesh.position.set(deckCenterX + 0.35, deckTopY, 0);
        trailerGroup.add(bessMesh);
      }
    } else if (cargo.enabled) {
      // Skeletal / Flatbed Container Semi-Trailer carrying strapped BESS / Megapack Cargo!
      const deckTopY = wheelR + 0.68;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(L2 - 0.12, 0.34, W2 * 0.92), diamondDeckMat);
      spine.position.set(FOH2 - L2 / 2, deckTopY - 0.17, 0);
      spine.castShadow = true;
      spine.receiveShadow = true;
      trailerGroup.add(spine);

      // Side rub rails + twist-lock bolsters
      for (const side of [-1, 1]) {
        const rub = new THREE.Mesh(new THREE.BoxGeometry(L2, 0.22, 0.1), trailerPaintMat);
        rub.position.set(FOH2 - L2 / 2, deckTopY - 0.12, side * (W2 / 2 - 0.05));
        trailerGroup.add(rub);

        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.88, 0.16), darkMetalMat);
        leg.position.set(-1.35, wheelR + 0.02, side * (W2 * 0.34));
        trailerGroup.add(leg);
      }

      const bessMesh = buildBessCargoMesh(cargo, anisotropy, textures, true);
      bessMesh.position.set(FOH2 - L2 / 2, deckTopY, 0);
      trailerGroup.add(bessMesh);
    } else {
      // High-Detail Corrugated ISO Container Semi-Trailer
      const corrTex = createCorrugatedContainerTexture(anisotropy, '#e2e8f0');
      textures.push(corrTex);
      const contSideMat = new THREE.MeshStandardMaterial({
        map: corrTex,
        roughness: 0.38,
        metalness: 0.28,
      });
      const contTopMat = new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.42,
        metalness: 0.3,
      });

      const box = new THREE.Mesh(
        new THREE.BoxGeometry(L2, 2.68, W2),
        [contTopMat, contTopMat, contTopMat, chassisMat, contSideMat, contSideMat]
      );
      box.position.set(FOH2 - L2 / 2, wheelR + 1.88, 0);
      box.castShadow = true;
      box.receiveShadow = true;
      trailerGroup.add(box);

      const spine = new THREE.Mesh(new THREE.BoxGeometry(L2 - 0.2, 0.3, W2 * 0.6), chassisMat);
      spine.position.set(FOH2 - L2 / 2, wheelR + 0.4, 0);
      trailerGroup.add(spine);

      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.88, 0.15), darkMetalMat);
        leg.position.set(-1.35, wheelR + 0.02, side * (W2 * 0.34));
        trailerGroup.add(leg);

        const sideGuard = new THREE.Mesh(new THREE.BoxGeometry(L2 * 0.45, 0.16, 0.06), chromeMat);
        sideGuard.position.set(-Lt * 0.48, wheelR - 0.06, side * (W2 * 0.48));
        trailerGroup.add(sideGuard);
      }
    }

    // Rear bumper + taillights + glowing reverse lamps + mudflaps
    const rBumper = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, W2 * 0.94), chassisMat);
    rBumper.position.set(-(Lt + ROH2) + 0.05, wheelR + 0.1, 0);
    trailerGroup.add(rBumper);

    for (const side of [-1, 1]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.28), taillightMat);
      tl.position.set(-(Lt + ROH2) - 0.01, wheelR + 0.42, side * (W2 * 0.38));
      trailerGroup.add(tl);

      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.18), reverseLightMat);
      rl.position.set(-(Lt + ROH2) - 0.015, wheelR + 0.42, side * (W2 * 0.22));
      trailerGroup.add(rl);
    }

    // Multi-axle dual bogie trailer wheels
    const axleCount = Math.max(1, Math.min(6, specs.trailerAxleCount || 2));
    const axleSpacing = 1.28;
    const tWheelR = isLowbed ? 0.42 : 0.48;
    for (let a = 0; a < axleCount; a++) {
      const xOff = -Lt + (a - (axleCount - 1) / 2) * axleSpacing;
      const axleTube = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, halfTrack2 * 1.9, 8),
        chassisMat
      );
      axleTube.rotation.x = Math.PI / 2;
      axleTube.position.set(xOff, tWheelR, 0);
      trailerGroup.add(axleTube);

      for (const side of [-1, 1]) {
        const tw = createDetailedWheel(
          tWheelR,
          0.46,
          chromeMat,
          rimFaceMat,
          tireMat,
          tireSideMat,
          true
        );
        tw.position.set(xOff, tWheelR, side * halfTrack2);
        trailerGroup.add(tw);
        spinWheels.push(tw);
      }
    }

    // Soft trailer ground shadow disc
    const tShadowGeo = new THREE.CircleGeometry(L2 * 0.46, 24);
    tShadowGeo.rotateX(-Math.PI / 2);
    const tShadow = new THREE.Mesh(tShadowGeo, shadowMat);
    tShadow.position.set(FOH2 - L2 / 2, 0.016, 0);
    trailerGroup.add(tShadow);
  }

  return {
    tractorGroup,
    trailerGroup,
    frontWheelSteerPivots,
    spinWheels,
    reverseLightMat,
    craneHandles,
    textures,
  };
}

// ============================================================================
// Live Crane Articulation Updater (Outriggers, Turret Slew, Telescopic Boom, Hook)
// ============================================================================

export function applyCraneRigPose3D(
  handles: CraneRigHandles | null,
  craneLift: CraneLiftConfig,
  cargo: CargoPayloadSpec,
  specs: VehicleSpecs
): void {
  if (!handles) return;

  const isWork = craneLift.workMode;
  const metrics = computeCraneLiftMetrics(craneLift, cargo, specs);

  // 1. Outrigger Beam Extension & Steel Spreader Mats
  const halfSpanM = isWork
    ? Math.max(handles.carrierWidthM * 0.5, (craneLift.outriggerSpanMm * MM_TO_M) / 2)
    : handles.carrierWidthM * 0.46;

  for (const item of handles.outriggerSlideBeams) {
    item.mesh.position.z = item.side * halfSpanM;
  }
  for (const pad of handles.outriggerPads) {
    pad.visible = isWork;
  }

  // 2. Upper Turret Slewing Angle
  const slewRad = isWork ? -THREE.MathUtils.degToRad(craneLift.slewAngleDeg) : 0;
  handles.turretGroup.rotation.y = slewRad;

  // 3. Telescopic Boom Extension & Elevation Angle
  const targetBoomLenM = isWork
    ? Math.max(handles.baseStageLenM + 0.6, craneLift.boomLengthM)
    : handles.travelBoomLenM;
  const boomAngleRad = isWork
    ? THREE.MathUtils.degToRad(Math.max(12, Math.min(82, craneLift.boomAngleDeg)))
    : THREE.MathUtils.degToRad(4.5);

  handles.boomPivotGroup.rotation.z = boomAngleRad;

  const extraLen = Math.max(0, targetBoomLenM - handles.baseStageLenM);
  const ext2 = extraLen * 0.34;
  const ext3 = extraLen * 0.67;
  const ext4 = extraLen;

  const s2Geo = handles.boomStage2.geometry as THREE.BoxGeometry;
  const s3Geo = handles.boomStage3.geometry as THREE.BoxGeometry;
  const s4Geo = handles.boomStage4.geometry as THREE.BoxGeometry;

  handles.boomStage2.position.x = handles.baseStageLenM + ext2 - s2Geo.parameters.width / 2;
  handles.boomStage3.position.x = handles.baseStageLenM + ext3 - s3Geo.parameters.width / 2;
  handles.boomStage4.position.x = handles.baseStageLenM + ext4 - s4Geo.parameters.width / 2;
  handles.boomHeadGroup.position.x = targetBoomLenM;

  // 4. Dynamic Hydraulic Luffing Cylinder Geometry
  const attachDist = Math.min(handles.baseStageLenM * 0.54, 4.4);
  const attachPt = new THREE.Vector3(
    handles.boomPivotLocalX + Math.cos(boomAngleRad) * attachDist,
    handles.boomPivotLocalY + Math.sin(boomAngleRad) * attachDist - 0.34,
    handles.boomPivotLocalZ
  );
  const cylVec = attachPt.clone().sub(handles.luffingCylinderBase);
  const cylTotalLen = Math.max(1.4, cylVec.length());
  handles.luffingCylGroup.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    cylVec.clone().normalize()
  );
  handles.luffingRodMesh.scale.set(1, cylTotalLen, 1);
  handles.luffingRodMesh.position.y = cylTotalLen / 2;

  // 5. Plumb Hoist Cable, Hook Block & Suspended BESS Cargo
  handles.hookHangGroup.rotation.z = -boomAngleRad;
  const cableLen = isWork ? Math.max(1.2, craneLift.hookDropM) : 1.05;
  handles.hoistCableMesh.scale.set(1, cableLen, 1);
  handles.hoistCableMesh.position.y = -cableLen / 2;
  handles.hookBlockGroup.position.y = -cableLen;
  handles.riggingGroup.visible = isWork && cargo.enabled;

  // 6. Ground Working-Radius Ring & Outrigger Safety Box
  handles.workOverlayGroup.visible = isWork;
  if (isWork) {
    const r = Math.max(2.5, metrics.workingRadiusM);
    handles.workRadiusRing.scale.set(r, 1, r);
    const ringMat = handles.workRadiusRing.material as THREE.MeshBasicMaterial;
    ringMat.color.set(
      !metrics.isSafe
        ? '#ef4444'
        : metrics.utilizationPct >= 80
        ? '#f59e0b'
        : '#2563eb'
    );

    // Update outrigger perimeter rectangle vertices
    const oxMin = handles.outriggerSlideBeams.reduce((m, o) => Math.min(m, o.x), 0) - handles.turretPivotX;
    const oxMax = handles.outriggerSlideBeams.reduce((m, o) => Math.max(m, o.x), 0) - handles.turretPivotX;
    const posAttr = handles.outriggerFootprintLine.geometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    posAttr.setXYZ(0, oxMin, 0.03, -halfSpanM);
    posAttr.setXYZ(1, oxMax, 0.03, -halfSpanM);
    posAttr.setXYZ(2, oxMax, 0.03, halfSpanM);
    posAttr.setXYZ(3, oxMin, 0.03, halfSpanM);
    posAttr.needsUpdate = true;
  }
}
