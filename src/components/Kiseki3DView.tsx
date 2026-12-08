import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Eye, Compass, Video, Navigation } from 'lucide-react';
import type {
  BackgroundImageState,
  CadDrawingState,
  CameraPreset3D,
  LayerVisibility,
  ObstacleCollision,
  SimulationResult,
  SiteObstacle,
  VehicleSpecs,
} from '../types/kiseki';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from '../utils/demoScene';

export interface Kiseki3DHandle {
  exportPng: () => void;
  setCameraPreset: (preset: CameraPreset3D) => void;
}

interface Kiseki3DViewProps {
  specs: VehicleSpecs;
  simulation: SimulationResult;
  currentFrameIndex: number;
  layers: LayerVisibility;
  bgImage: BackgroundImageState | null;
  cadDrawing: CadDrawingState | null;
  obstacles: SiteObstacle[];
  collisions: ObstacleCollision[];
  cameraPreset: CameraPreset3D;
  onChangeCameraPreset: (preset: CameraPreset3D) => void;
  ref?: React.Ref<Kiseki3DHandle>;
}

const MM_TO_M = 0.001;

// Pre-allocated scratch helpers (zero GC inside render/damp loops)
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1600; i++) {
      const x = (i * 73) % 256;
      const y = (i * 137) % 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(148,163,184,0.22)' : 'rgba(255,255,255,0.28)';
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, 255, 255);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(45, 45);
  return tex;
}

function disposeGroupContents(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else if (obj.material) {
          obj.material.dispose();
        }
      }
    });
  }
}

function createWheelMesh(radiusM: number, widthM: number, rimMat: THREE.Material, tireMat: THREE.Material): THREE.Group {
  const wheelGroup = new THREE.Group();
  const tireGeo = new THREE.CylinderGeometry(radiusM, radiusM, widthM, 18);
  tireGeo.rotateX(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  wheelGroup.add(tire);

  const rimGeo = new THREE.CylinderGeometry(radiusM * 0.54, radiusM * 0.54, widthM + 0.02, 12);
  rimGeo.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  wheelGroup.add(rim);
  return wheelGroup;
}

/**
 * Builds a composite 10+ part procedural 3D Tractor & Semitrailer rig.
 * Origin of tractorGroup = Tractor rear axle center on ground (y=0).
 * Origin of trailerGroup = Kingpin on ground (y=0).
 */
function buildVehicleRig(specs: VehicleSpecs) {
  const tractorGroup = new THREE.Group();
  const trailerGroup = new THREE.Group();
  const frontWheelSteerPivots: THREE.Group[] = [];
  const spinWheels: THREE.Group[] = [];

  const L1 = Math.max(1.5, specs.tractorWheelbase * MM_TO_M);
  const W1 = Math.max(1.5, specs.tractorWidth * MM_TO_M);
  const FOH1 = Math.max(0.4, specs.tractorFrontOverhang * MM_TO_M);
  const ROH1 = Math.max(0.4, specs.tractorRearOverhang * MM_TO_M);
  const halfTrack1 = Math.max(0.5, (W1 - 0.32) / 2);
  const wheelR = 0.5;

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: '#0284c7',
    roughness: 0.25,
    metalness: 0.2,
    clearcoat: 0.85,
    clearcoatRoughness: 0.15,
  });
  const chassisMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.65,
    metalness: 0.55,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.16,
    metalness: 0.92,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.08,
    metalness: 0.3,
    transparent: true,
    opacity: 0.72,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#18181b',
    roughness: 0.88,
    metalness: 0.05,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#fef08a',
    emissive: '#fef08a',
    emissiveIntensity: 0.65,
    roughness: 0.2,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#dc2626',
    emissiveIntensity: 0.55,
    roughness: 0.3,
  });

  // 1. Tractor chassis frame rails
  const chassisLen = L1 + FOH1 + ROH1 - 0.15;
  const chassisGeo = new THREE.BoxGeometry(chassisLen, 0.28, W1 * 0.42);
  const chassisMesh = new THREE.Mesh(chassisGeo, chassisMat);
  chassisMesh.position.set((L1 + FOH1 - ROH1) / 2, wheelR + 0.12, 0);
  chassisMesh.castShadow = true;
  tractorGroup.add(chassisMesh);

  // 2. Tractor Cab (or cargo box if rigid truck)
  if (specs.vehicleType === 'rigid') {
    const cabLen = Math.min(2.35, L1 * 0.45 + FOH1);
    const cabGeo = new THREE.BoxGeometry(cabLen, 2.35, W1 * 0.96);
    const cab = new THREE.Mesh(cabGeo, paintMat);
    cab.position.set(L1 + FOH1 - cabLen / 2, wheelR + 1.38, 0);
    cab.castShadow = true;
    tractorGroup.add(cab);

    // Rigid rear cargo body
    const bodyLen = Math.max(2.0, L1 + FOH1 + ROH1 - cabLen - 0.25);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#f1f5f9',
      roughness: 0.45,
      metalness: 0.15,
    });
    const cargoGeo = new THREE.BoxGeometry(bodyLen, 2.55, W1);
    const cargo = new THREE.Mesh(cargoGeo, bodyMat);
    cargo.position.set(-ROH1 + bodyLen / 2, wheelR + 1.55, 0);
    cargo.castShadow = true;
    tractorGroup.add(cargo);
  } else {
    // Heavy tractor cab + sleeper
    const cabLen = Math.min(2.7, L1 * 0.55 + FOH1 * 0.8);
    const cabGeo = new THREE.BoxGeometry(cabLen, 2.55, W1 * 0.96);
    const cab = new THREE.Mesh(cabGeo, paintMat);
    cab.position.set(L1 + FOH1 - cabLen / 2, wheelR + 1.52, 0);
    cab.castShadow = true;
    tractorGroup.add(cab);

    // Aerodynamic roof fairing
    const roofGeo = new THREE.BoxGeometry(cabLen * 0.72, 0.42, W1 * 0.88);
    const roof = new THREE.Mesh(roofGeo, paintMat);
    roof.position.set(L1 + FOH1 - cabLen * 0.56, wheelR + 2.98, 0);
    roof.castShadow = true;
    tractorGroup.add(roof);

    // Chrome exhaust stacks
    for (const side of [-1, 1]) {
      const stackGeo = new THREE.CylinderGeometry(0.06, 0.06, 2.4, 10);
      const stack = new THREE.Mesh(stackGeo, chromeMat);
      stack.position.set(L1 + FOH1 - cabLen - 0.08, wheelR + 1.9, side * (W1 * 0.44));
      tractorGroup.add(stack);
    }

    // Fifth wheel coupler plate
    const fwGeo = new THREE.CylinderGeometry(0.45, 0.48, 0.12, 16);
    const fw = new THREE.Mesh(fwGeo, chassisMat);
    fw.position.set(specs.couplerOffset * MM_TO_M, wheelR + 0.34, 0);
    tractorGroup.add(fw);
  }

  // 3. Windshield, Grille, Mirrors, Bumper & Headlights
  const windGeo = new THREE.BoxGeometry(0.08, 0.88, W1 * 0.86);
  const wind = new THREE.Mesh(windGeo, glassMat);
  wind.position.set(L1 + FOH1 + 0.01, wheelR + 1.98, 0);
  tractorGroup.add(wind);

  const grilleGeo = new THREE.BoxGeometry(0.08, 0.75, W1 * 0.65);
  const grille = new THREE.Mesh(grilleGeo, chromeMat);
  grille.position.set(L1 + FOH1 + 0.02, wheelR + 0.85, 0);
  tractorGroup.add(grille);

  const bumperGeo = new THREE.BoxGeometry(0.18, 0.32, W1 * 0.98);
  const bumper = new THREE.Mesh(bumperGeo, chassisMat);
  bumper.position.set(L1 + FOH1 + 0.04, wheelR + 0.12, 0);
  tractorGroup.add(bumper);

  for (const side of [-1, 1]) {
    const hlGeo = new THREE.BoxGeometry(0.08, 0.18, 0.28);
    const hl = new THREE.Mesh(hlGeo, headlightMat);
    hl.position.set(L1 + FOH1 + 0.05, wheelR + 0.48, side * (W1 * 0.38));
    tractorGroup.add(hl);

    // Side mirrors
    const mirGeo = new THREE.BoxGeometry(0.12, 0.38, 0.14);
    const mir = new THREE.Mesh(mirGeo, chassisMat);
    mir.position.set(L1 + FOH1 - 0.32, wheelR + 1.9, side * (W1 * 0.54));
    tractorGroup.add(mir);
  }

  // 4. Steered front wheels & rear drive wheels
  for (const side of [-1, 1]) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(L1, wheelR, side * halfTrack1);
    const fw = createWheelMesh(wheelR, 0.32, chromeMat, tireMat);
    steerPivot.add(fw);
    tractorGroup.add(steerPivot);
    frontWheelSteerPivots.push(steerPivot);
    spinWheels.push(fw);

    const rw = createWheelMesh(wheelR, 0.38, chromeMat, tireMat);
    rw.position.set(0, wheelR, side * halfTrack1);
    tractorGroup.add(rw);
    spinWheels.push(rw);
  }

  // Contact shadow disc under tractor
  const shadowGeo = new THREE.CircleGeometry(Math.max(W1, L1) * 0.58, 24);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: '#0f172a',
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const tractorShadow = new THREE.Mesh(shadowGeo, shadowMat);
  tractorShadow.position.set(L1 * 0.45, 0.014, 0);
  tractorGroup.add(tractorShadow);

  // 5. Trailer Group (if tractor-trailer)
  if (specs.vehicleType === 'tractor-trailer' && specs.trailerLength > 0) {
    const L2 = specs.trailerLength * MM_TO_M;
    const W2 = (specs.trailerWidth || specs.tractorWidth) * MM_TO_M;
    const Lt = specs.kingpinToRear * MM_TO_M;
    const FOH2 = specs.trailerFrontOverhang * MM_TO_M;
    const ROH2 = Math.max(0.2, L2 - FOH2 - Lt);
    const halfTrack2 = Math.max(0.5, (W2 - 0.32) / 2);
    const isLowbed = specs.id.includes('35t') || W2 > 2.6 || specs.trailerAxleCount >= 3;

    const trailerBodyMat = new THREE.MeshStandardMaterial({
      color: isLowbed ? '#dc2626' : '#e2e8f0',
      roughness: 0.52,
      metalness: isLowbed ? 0.35 : 0.18,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.78,
      metalness: 0.25,
    });

    if (isLowbed) {
      // Gooseneck front step + lowbed main deck
      const neckLen = FOH2 + 1.8;
      const neckGeo = new THREE.BoxGeometry(neckLen, 0.38, W2 * 0.72);
      const neck = new THREE.Mesh(neckGeo, trailerBodyMat);
      neck.position.set(FOH2 - neckLen / 2, wheelR + 0.65, 0);
      neck.castShadow = true;
      trailerGroup.add(neck);

      const deckLen = Math.max(3.0, L2 - neckLen);
      const deckGeo = new THREE.BoxGeometry(deckLen, 0.42, W2);
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.set(FOH2 - neckLen - deckLen / 2, wheelR + 0.35, 0);
      deck.castShadow = true;
      trailerGroup.add(deck);

      // Side rub rails on lowbed
      for (const side of [-1, 1]) {
        const railGeo = new THREE.BoxGeometry(deckLen, 0.16, 0.12);
        const rail = new THREE.Mesh(railGeo, trailerBodyMat);
        rail.position.set(FOH2 - neckLen - deckLen / 2, wheelR + 0.58, side * (W2 / 2 - 0.06));
        trailerGroup.add(rail);
      }
    } else {
      // Standard container / box semi-trailer
      const boxGeo = new THREE.BoxGeometry(L2, 2.65, W2);
      const box = new THREE.Mesh(boxGeo, trailerBodyMat);
      box.position.set(FOH2 - L2 / 2, wheelR + 1.82, 0);
      box.castShadow = true;
      trailerGroup.add(box);

      // Steel undercarriage spine
      const spineGeo = new THREE.BoxGeometry(L2 - 0.2, 0.28, W2 * 0.55);
      const spine = new THREE.Mesh(spineGeo, chassisMat);
      spine.position.set(FOH2 - L2 / 2, wheelR + 0.38, 0);
      trailerGroup.add(spine);

      // Accent stripe along container
      for (const side of [-1, 1]) {
        const stripeGeo = new THREE.BoxGeometry(L2 * 0.96, 0.18, 0.02);
        const stripe = new THREE.Mesh(stripeGeo, paintMat);
        stripe.position.set(FOH2 - L2 / 2, wheelR + 1.55, side * (W2 / 2 + 0.005));
        trailerGroup.add(stripe);
      }
    }

    // Rear bumper & taillights
    const rBumperGeo = new THREE.BoxGeometry(0.14, 0.24, W2 * 0.94);
    const rBumper = new THREE.Mesh(rBumperGeo, chassisMat);
    rBumper.position.set(-(Lt + ROH2) + 0.05, wheelR + 0.15, 0);
    trailerGroup.add(rBumper);

    for (const side of [-1, 1]) {
      const tlGeo = new THREE.BoxGeometry(0.06, 0.16, 0.26);
      const tl = new THREE.Mesh(tlGeo, taillightMat);
      tl.position.set(-(Lt + ROH2) - 0.01, wheelR + 0.45, side * (W2 * 0.38));
      trailerGroup.add(tl);
    }

    // Multi-axle trailer wheels
    const axleCount = Math.max(1, Math.min(6, specs.trailerAxleCount || 2));
    const axleSpacing = 1.25;
    const tWheelR = isLowbed ? 0.42 : 0.48;
    for (let a = 0; a < axleCount; a++) {
      const xOff = -Lt + (a - (axleCount - 1) / 2) * axleSpacing;
      for (const side of [-1, 1]) {
        const tw = createWheelMesh(tWheelR, 0.36, chromeMat, tireMat);
        tw.position.set(xOff, tWheelR, side * halfTrack2);
        trailerGroup.add(tw);
        spinWheels.push(tw);
      }
    }

    // Trailer shadow disc
    const tShadowGeo = new THREE.CircleGeometry(L2 * 0.48, 24);
    tShadowGeo.rotateX(-Math.PI / 2);
    const tShadow = new THREE.Mesh(tShadowGeo, shadowMat);
    tShadow.position.set(FOH2 - L2 / 2, 0.014, 0);
    trailerGroup.add(tShadow);
  }

  return { tractorGroup, trailerGroup, frontWheelSteerPivots, spinWheels };
}

export const Kiseki3DView: React.FC<Kiseki3DViewProps> = ({
  specs,
  simulation,
  currentFrameIndex,
  layers,
  bgImage,
  cadDrawing,
  obstacles,
  collisions,
  cameraPreset,
  onChangeCameraPreset,
  ref,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);

  // Refs synced to latest React props so WebGL initializes ONCE
  const propsRef = useRef({
    specs,
    simulation,
    currentFrameIndex,
    layers,
    bgImage,
    cadDrawing,
    obstacles,
    collisions,
    cameraPreset,
  });
  propsRef.current = {
    specs,
    simulation,
    currentFrameIndex,
    layers,
    bgImage,
    cadDrawing,
    obstacles,
    collisions,
    cameraPreset,
  };

  const sceneCtxRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    isSoftwareGl: boolean;
    requestRender: () => void;
    vehicleRoot: THREE.Group;
    tractorGroup: THREE.Group;
    trailerGroup: THREE.Group;
    frontSteerPivots: THREE.Group[];
    spinWheels: THREE.Group[];
    siteGroup: THREE.Group;
    bgGroup: THREE.Group;
    cadGroup: THREE.Group;
    sweptGroup: THREE.Group;
    obstaclesGroup: THREE.Group;
    camTransitionActive: boolean;
    activePreset: CameraPreset3D;
    lastCamFrameIdx: number;
  } | null>(null);

  // Mount WebGLRenderer & Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);

    const canvasEl = renderer.domElement;
    canvasEl.style.display = 'block';
    canvasEl.style.width = '100%';
    canvasEl.style.height = '100%';
    canvasEl.setAttribute('data-testid', 'kiseki-3d-canvas');
    container.appendChild(canvasEl);

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => setContextLost(false);
    canvasEl.addEventListener('webglcontextlost', onLost);
    canvasEl.addEventListener('webglcontextrestored', onRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dce8f5');
    scene.fog = new THREE.Fog('#dce8f5', 65, 220);

    // Studio RoomEnvironment reflection map
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 800) / (container.clientHeight || 600),
      0.2,
      450
    );
    camera.position.set(-20, 30, 40);

    const controls = new OrbitControls(camera, canvasEl);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 4;
    controls.maxDistance = 140;
    controls.target.set(0, 0, 4);
    controls.update();

    // Warm/cool 3-point lighting rig
    const hemi = new THREE.HemisphereLight('#e0f2fe', '#94a3b8', 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff7ed', 1.7);
    keyLight.position.set(22, 38, -18);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 110;
      const d = 38;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#bae6fd', 0.55);
    rimLight.position.set(-25, 16, 28);
    scene.add(rimLight);

    // Ground plane
    const groundTex = createAsphaltTexture();
    groundTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const groundGeo = new THREE.PlaneGeometry(360, 360);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: groundTex,
      roughness: 0.92,
      metalness: 0.02,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);

    const gridHelper = new THREE.GridHelper(160, 80, '#cbd5e1', '#e2e8f0');
    gridHelper.position.y = 0.006;
    scene.add(gridHelper);

    // Scene Layer Groups
    const siteGroup = new THREE.Group();
    const bgGroup = new THREE.Group();
    const cadGroup = new THREE.Group();
    const sweptGroup = new THREE.Group();
    const obstaclesGroup = new THREE.Group();
    const vehicleRoot = new THREE.Group();

    scene.add(siteGroup, bgGroup, cadGroup, sweptGroup, obstaclesGroup, vehicleRoot);

    // Coalesced on-demand renderer + software-WebGL afterDraw pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        // Apply smooth camera preset transition or chase/driver follow if active
        const ctxState = sceneCtxRef.current;
        if (ctxState) {
          const { simulation: sim, currentFrameIndex: fIdx } = propsRef.current;
          const activeFrame = sim.frames[Math.max(0, Math.min(sim.frames.length - 1, fIdx))];
          const preset = ctxState.activePreset;

          if (preset === 'chase' && activeFrame) {
            const tx = activeFrame.tractorRearAxle.x * MM_TO_M;
            const tz = activeFrame.tractorRearAxle.y * MM_TO_M;
            const ang = activeFrame.tractorAngle;
            _targetCamPos.set(
              tx - Math.cos(ang) * 14,
              7.5,
              tz - Math.sin(ang) * 14
            );
            _targetLookAt.set(
              tx + Math.cos(ang) * 5,
              1.6,
              tz + Math.sin(ang) * 5
            );
            camera.position.lerp(_targetCamPos, isSoftwareGl ? 1 : 0.25);
            controls.target.lerp(_targetLookAt, isSoftwareGl ? 1 : 0.25);
          } else if (preset === 'driver' && activeFrame) {
            const fx = activeFrame.tractorFrontAxle.x * MM_TO_M;
            const fz = activeFrame.tractorFrontAxle.y * MM_TO_M;
            const ang = activeFrame.tractorAngle;
            _targetCamPos.set(
              fx + Math.cos(ang) * 0.4,
              2.85,
              fz + Math.sin(ang) * 0.4
            );
            _targetLookAt.set(
              fx + Math.cos(ang) * 18,
              1.4,
              fz + Math.sin(ang) * 18
            );
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetLookAt);
          } else if (ctxState.camTransitionActive) {
            if (preset === 'top') {
              _targetCamPos.set(6, 52, 8);
              _targetLookAt.set(6, 0, 7);
            } else {
              _targetCamPos.set(-20, 30, 40);
              _targetLookAt.set(0, 0, 4);
            }
            camera.position.lerp(_targetCamPos, isSoftwareGl ? 1 : 0.22);
            controls.target.lerp(_targetLookAt, isSoftwareGl ? 1 : 0.22);
            if (camera.position.distanceTo(_targetCamPos) < 0.25) {
              ctxState.camTransitionActive = false;
            } else {
              renderDirty = true;
            }
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const onControlStart = () => {
      if (sceneCtxRef.current) {
        sceneCtxRef.current.camTransitionActive = false;
        if (sceneCtxRef.current.activePreset === 'chase' || sceneCtxRef.current.activePreset === 'driver') {
          sceneCtxRef.current.activePreset = 'orbit';
          onChangeCameraPreset('orbit');
        }
      }
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', requestRender);

    const rig = buildVehicleRig(propsRef.current.specs);
    vehicleRoot.add(rig.tractorGroup, rig.trailerGroup);

    sceneCtxRef.current = {
      renderer,
      scene,
      camera,
      controls,
      isSoftwareGl,
      requestRender,
      vehicleRoot,
      tractorGroup: rig.tractorGroup,
      trailerGroup: rig.trailerGroup,
      frontSteerPivots: rig.frontWheelSteerPivots,
      spinWheels: rig.spinWheels,
      siteGroup,
      bgGroup,
      cadGroup,
      sweptGroup,
      obstaclesGroup,
      camTransitionActive: false,
      activePreset: propsRef.current.cameraPreset,
      lastCamFrameIdx: -1,
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, Math.floor(entry.contentRect.width));
        const h = Math.max(100, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObs.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObs.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      canvasEl.removeEventListener('webglcontextlost', onLost);
      canvasEl.removeEventListener('webglcontextrestored', onRestored);
      envTex.dispose();
      groundTex.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      disposeGroupContents(siteGroup);
      disposeGroupContents(bgGroup);
      disposeGroupContents(cadGroup);
      disposeGroupContents(sweptGroup);
      disposeGroupContents(obstaclesGroup);
      disposeGroupContents(vehicleRoot);
      renderer.dispose();
      if (canvasEl.parentNode === container) {
        container.removeChild(canvasEl);
      }
      sceneCtxRef.current = null;
    };
  }, []);

  // Sync camera preset changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    ctx.activePreset = cameraPreset;
    if (cameraPreset === 'top' || cameraPreset === 'orbit') {
      ctx.camTransitionActive = true;
    }
    ctx.requestRender();
  }, [cameraPreset]);

  // Rebuild Vehicle Rig when specs change
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.vehicleRoot);
    const rig = buildVehicleRig(specs);
    ctx.tractorGroup = rig.tractorGroup;
    ctx.trailerGroup = rig.trailerGroup;
    ctx.frontSteerPivots = rig.frontWheelSteerPivots;
    ctx.spinWheels = rig.spinWheels;
    ctx.vehicleRoot.add(rig.tractorGroup, rig.trailerGroup);
    ctx.requestRender();
  }, [specs]);

  // Rebuild Demo Site Plan 3D Geometry when layers.demoSitePlan changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.siteGroup);

    if (layers.demoSitePlan) {
      // Road asphalt polygons
      const roadMat = new THREE.MeshStandardMaterial({
        color: '#64748b',
        roughness: 0.88,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const mainRoadGeo = new THREE.PlaneGeometry(58, 9);
      mainRoadGeo.rotateX(-Math.PI / 2);
      const mainRoad = new THREE.Mesh(mainRoadGeo, roadMat);
      mainRoad.position.set(3, 0.015, 0);
      mainRoad.receiveShadow = true;
      ctx.siteGroup.add(mainRoad);

      const gateRoadGeo = new THREE.PlaneGeometry(9, 19);
      gateRoadGeo.rotateX(-Math.PI / 2);
      const gateRoad = new THREE.Mesh(gateRoadGeo, roadMat);
      gateRoad.position.set(15, 0.016, 13.5);
      gateRoad.receiveShadow = true;
      ctx.siteGroup.add(gateRoad);

      // Raised concrete curbs along DEMO_ROAD_POLYLINES
      const curbMat = new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.72,
        metalness: 0.05,
      });
      for (const poly of DEMO_ROAD_POLYLINES) {
        for (let i = 0; i < poly.length - 1; i++) {
          const a = poly[i];
          const b = poly[i + 1];
          const dx = (b.x - a.x) * MM_TO_M;
          const dz = (b.y - a.y) * MM_TO_M;
          const len = Math.hypot(dx, dz);
          if (len < 0.05) continue;
          const curbGeo = new THREE.BoxGeometry(len, 0.16, 0.24);
          const curb = new THREE.Mesh(curbGeo, curbMat);
          curb.position.set(((a.x + b.x) / 2) * MM_TO_M, 0.08, ((a.y + b.y) / 2) * MM_TO_M);
          curb.rotation.y = -Math.atan2(dz, dx);
          curb.castShadow = true;
          curb.receiveShadow = true;
          ctx.siteGroup.add(curb);
        }
      }

      // 3D Gate Pillars
      const pillarMat = new THREE.MeshStandardMaterial({
        color: '#475569',
        roughness: 0.6,
        metalness: 0.2,
      });
      for (const p of DEMO_GATE_PILLARS) {
        const w = p.w * MM_TO_M;
        const d = p.h * MM_TO_M;
        const h = 2.4;
        const pGeo = new THREE.BoxGeometry(w, h, d);
        const mesh = new THREE.Mesh(pGeo, pillarMat);
        mesh.position.set(p.x * MM_TO_M + w / 2, h / 2, p.y * MM_TO_M + d / 2);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        ctx.siteGroup.add(mesh);

        // Beacon cap on pillar
        const capGeo = new THREE.BoxGeometry(w + 0.14, 0.14, d + 0.14);
        const capMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.4 });
        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.set(p.x * MM_TO_M + w / 2, h + 0.07, p.y * MM_TO_M + d / 2);
        ctx.siteGroup.add(cap);
      }
    }

    ctx.requestRender();
  }, [layers.demoSitePlan]);

  // Project uploaded PDF / Drone Background Image onto 3D ground
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.bgGroup);

    if (bgImage) {
      const loader = new THREE.TextureLoader();
      loader.load(bgImage.dataUrl, (tex) => {
        if (!sceneCtxRef.current) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
        const wM = bgImage.naturalWidth * bgImage.mmPerPixel * MM_TO_M;
        const hM = bgImage.naturalHeight * bgImage.mmPerPixel * MM_TO_M;
        const geo = new THREE.PlaneGeometry(wM, hM);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: tex,
          roughness: 0.9,
          metalness: 0.0,
          transparent: bgImage.opacity < 0.99,
          opacity: bgImage.opacity,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const plane = new THREE.Mesh(geo, mat);
        const rot = bgImage.rotationRad ?? 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        plane.position.set(
          bgImage.offsetX * MM_TO_M + (wM / 2) * cos - (hM / 2) * sin,
          0.012,
          bgImage.offsetY * MM_TO_M + (wM / 2) * sin + (hM / 2) * cos
        );
        plane.rotation.y = -rot;
        plane.receiveShadow = true;
        ctx.bgGroup.add(plane);
        ctx.requestRender();
      });
    } else {
      ctx.requestRender();
    }
  }, [bgImage]);

  // Render Imported DXF CAD Entities on 3D ground
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.cadGroup);

    if (cadDrawing && cadDrawing.visible && layers.cadOverlay) {
      const { offsetX, offsetY, scaleMultiplier } = cadDrawing;
      const rot = cadDrawing.rotationRad ?? 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      for (const ent of cadDrawing.entities) {
        if (ent.type === 'polyline' && ent.points.length >= 2) {
          const pts = ent.points.map((p) => {
            const sx = p.x * scaleMultiplier;
            const sy = p.y * scaleMultiplier;
            const wx = sx * cos - sy * sin + offsetX;
            const wy = sx * sin + sy * cos + offsetY;
            return new THREE.Vector3(wx * MM_TO_M, 0.032, wy * MM_TO_M);
          });
          if (ent.closed) pts.push(pts[0].clone());
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          const mat = new THREE.LineBasicMaterial({ color: ent.color || '#334155' });
          ctx.cadGroup.add(new THREE.Line(geo, mat));
        }
      }
    }
    ctx.requestRender();
  }, [cadDrawing, layers.cadOverlay]);

  // Rebuild 3D Swept Path Envelope & Tire Tracks when simulation or layers change
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.sweptGroup);

    if (layers.outerBody && simulation.outerEnvelopeLeft.length > 1) {
      const leftPts = simulation.outerEnvelopeLeft.map(
        (p) => new THREE.Vector3(p.x * MM_TO_M, 0.045, p.y * MM_TO_M)
      );
      const rightPts = simulation.outerEnvelopeRight.map(
        (p) => new THREE.Vector3(p.x * MM_TO_M, 0.045, p.y * MM_TO_M)
      );
      const envMat = new THREE.LineBasicMaterial({ color: '#dc2626' });
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(leftPts), envMat));
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rightPts), envMat));
    }

    if (layers.sweptArea && simulation.frames.length > 1) {
      // Build a smooth ground swept ribbon mesh from outerEnvelopeLeft & outerEnvelopeRight
      const n = Math.min(simulation.outerEnvelopeLeft.length, simulation.outerEnvelopeRight.length);
      if (n >= 2) {
        const vertices: number[] = [];
        const indices: number[] = [];
        for (let i = 0; i < n; i++) {
          const l = simulation.outerEnvelopeLeft[i];
          const r = simulation.outerEnvelopeRight[i];
          vertices.push(l.x * MM_TO_M, 0.022, l.y * MM_TO_M);
          vertices.push(r.x * MM_TO_M, 0.022, r.y * MM_TO_M);
          if (i < n - 1) {
            const b = i * 2;
            indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
          }
        }
        const sweptGeo = new THREE.BufferGeometry();
        sweptGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        sweptGeo.setIndex(indices);
        const sweptMat = new THREE.MeshBasicMaterial({
          color: '#0284c7',
          transparent: true,
          opacity: 0.22,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        ctx.sweptGroup.add(new THREE.Mesh(sweptGeo, sweptMat));
      }
    }

    if (layers.tireTracks && simulation.tractorFrontLeftTireTrack.length > 1) {
      const tireMat = new THREE.LineDashedMaterial({
        color: '#0284c7',
        dashSize: 0.5,
        gapSize: 0.35,
      });
      const tracks = [
        simulation.tractorFrontLeftTireTrack,
        simulation.tractorFrontRightTireTrack,
        ...(simulation.trailerRearLeftTireTrack.length > 1
          ? [simulation.trailerRearLeftTireTrack, simulation.trailerRearRightTireTrack]
          : [simulation.tractorRearLeftTireTrack, simulation.tractorRearRightTireTrack]),
      ];
      for (const tr of tracks) {
        const pts = tr.map((p) => new THREE.Vector3(p.x * MM_TO_M, 0.04, p.y * MM_TO_M));
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), tireMat);
        line.computeLineDistances();
        ctx.sweptGroup.add(line);
      }
    }

    if (layers.waypoints && simulation.smoothPath.length > 1) {
      const pathPts = simulation.smoothPath.map(
        (p) => new THREE.Vector3(p.x * MM_TO_M, 0.05, p.y * MM_TO_M)
      );
      const pathMat = new THREE.LineBasicMaterial({ color: '#059669' });
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pathPts), pathMat));
    }

    ctx.requestRender();
  }, [simulation, layers.outerBody, layers.sweptArea, layers.tireTracks, layers.waypoints]);

  // Rebuild 3D Site Obstacles (Walls, Buildings, Trees, Poles)
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.obstaclesGroup);

    if (layers.obstacles) {
      const hitSet = new Set(collisions.map((c) => c.obstacleId));

      for (const obs of obstacles) {
        const isHit = hitSet.has(obs.id);
        const hM = Math.max(0.5, obs.heightMm * MM_TO_M);

        if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
          const wallMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#dc2626' : '#94a3b8',
            roughness: 0.78,
            metalness: 0.1,
          });
          const capMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#991b1b' : '#475569',
            roughness: 0.65,
          });
          const tM = Math.max(0.15, (obs.thicknessMm ?? 250) * MM_TO_M);
          for (let i = 0; i < obs.points.length - 1; i++) {
            const a = obs.points[i];
            const b = obs.points[i + 1];
            const dx = (b.x - a.x) * MM_TO_M;
            const dz = (b.y - a.y) * MM_TO_M;
            const len = Math.hypot(dx, dz);
            if (len < 0.05) continue;

            const wallGroup = new THREE.Group();
            wallGroup.position.set(((a.x + b.x) / 2) * MM_TO_M, 0, ((a.y + b.y) / 2) * MM_TO_M);
            wallGroup.rotation.y = -Math.atan2(dz, dx);

            const body = new THREE.Mesh(new THREE.BoxGeometry(len, hM, tM), wallMat);
            body.position.y = hM / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            wallGroup.add(body);

            const coping = new THREE.Mesh(new THREE.BoxGeometry(len + 0.04, 0.12, tM + 0.08), capMat);
            coping.position.y = hM + 0.06;
            wallGroup.add(coping);

            ctx.obstaclesGroup.add(wallGroup);
          }
        } else if (obs.kind === 'building' && obs.center) {
          const wM = (obs.widthMm ?? 3000) * MM_TO_M;
          const dM = (obs.depthMm ?? 3000) * MM_TO_M;
          const bGroup = new THREE.Group();
          bGroup.position.set(obs.center.x * MM_TO_M, 0, obs.center.y * MM_TO_M);
          bGroup.rotation.y = -(obs.angleRad ?? 0);

          const bodyMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#ef4444' : '#e2e8f0',
            roughness: 0.65,
            metalness: 0.1,
          });
          const roofMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#991b1b' : '#334155',
            roughness: 0.5,
            metalness: 0.25,
          });
          const winMat = new THREE.MeshStandardMaterial({
            color: '#38bdf8',
            roughness: 0.15,
            metalness: 0.4,
          });

          const body = new THREE.Mesh(new THREE.BoxGeometry(wM, hM, dM), bodyMat);
          body.position.y = hM / 2;
          body.castShadow = true;
          body.receiveShadow = true;
          bGroup.add(body);

          const roof = new THREE.Mesh(new THREE.BoxGeometry(wM + 0.25, 0.18, dM + 0.25), roofMat);
          roof.position.y = hM + 0.09;
          roof.castShadow = true;
          bGroup.add(roof);

          // Window band detail
          const winBand = new THREE.Mesh(new THREE.BoxGeometry(wM + 0.04, hM * 0.28, dM * 0.72), winMat);
          winBand.position.y = hM * 0.62;
          bGroup.add(winBand);

          ctx.obstaclesGroup.add(bGroup);
        } else if (obs.kind === 'tree' && obs.center) {
          const rM = Math.max(0.5, (obs.radiusMm ?? 1200) * MM_TO_M);
          const tGroup = new THREE.Group();
          tGroup.position.set(obs.center.x * MM_TO_M, 0, obs.center.y * MM_TO_M);

          const trunkMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.9 });
          const leafMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#dc2626' : '#15803d',
            roughness: 0.82,
          });
          const leafLightMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#ef4444' : '#22c55e',
            roughness: 0.78,
          });

          const trunkH = hM * 0.42;
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.14, rM * 0.2, trunkH, 8), trunkMat);
          trunk.position.y = trunkH / 2;
          trunk.castShadow = true;
          tGroup.add(trunk);

          const crown1 = new THREE.Mesh(new THREE.ConeGeometry(rM, hM * 0.55, 10), leafMat);
          crown1.position.y = trunkH + hM * 0.25;
          crown1.castShadow = true;
          tGroup.add(crown1);

          const crown2 = new THREE.Mesh(new THREE.ConeGeometry(rM * 0.75, hM * 0.45, 10), leafLightMat);
          crown2.position.y = trunkH + hM * 0.48;
          crown2.castShadow = true;
          tGroup.add(crown2);

          ctx.obstaclesGroup.add(tGroup);
        } else if (obs.kind === 'pole' && obs.center) {
          const rM = Math.max(0.12, (obs.radiusMm ?? 250) * MM_TO_M);
          const pGroup = new THREE.Group();
          pGroup.position.set(obs.center.x * MM_TO_M, 0, obs.center.y * MM_TO_M);

          const poleMat = new THREE.MeshStandardMaterial({
            color: isHit ? '#dc2626' : '#f59e0b',
            roughness: 0.4,
            metalness: 0.5,
          });
          const baseMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 });

          const base = new THREE.Mesh(new THREE.CylinderGeometry(rM * 1.4, rM * 1.5, 0.25, 12), baseMat);
          base.position.y = 0.125;
          pGroup.add(base);

          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(rM * 0.7, rM * 0.9, hM, 12), poleMat);
          shaft.position.y = hM / 2;
          shaft.castShadow = true;
          pGroup.add(shaft);

          ctx.obstaclesGroup.add(pGroup);
        }
      }
    }
    ctx.requestRender();
  }, [obstacles, collisions, layers.obstacles]);

  // Update 3D Vehicle Pose when currentFrameIndex or simulation changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    const frame =
      simulation.frames[Math.max(0, Math.min(simulation.frames.length - 1, currentFrameIndex))];
    if (frame) {
      ctx.tractorGroup.visible = true;
      ctx.tractorGroup.position.set(
        frame.tractorRearAxle.x * MM_TO_M,
        0,
        frame.tractorRearAxle.y * MM_TO_M
      );
      ctx.tractorGroup.rotation.y = -frame.tractorAngle;

      // Steer front wheels and spin all wheels by distance traveled
      const steerRad = (-frame.steeringAngleDeg * Math.PI) / 180;
      for (const pivot of ctx.frontSteerPivots) {
        pivot.rotation.y = steerRad;
      }
      const wheelRot = -(frame.distanceMm * MM_TO_M) / 0.5;
      for (const w of ctx.spinWheels) {
        w.rotation.z = wheelRot;
      }

      if (specs.vehicleType === 'tractor-trailer' && frame.trailerPoly) {
        ctx.trailerGroup.visible = true;
        ctx.trailerGroup.position.set(frame.kingpin.x * MM_TO_M, 0, frame.kingpin.y * MM_TO_M);
        ctx.trailerGroup.rotation.y = -frame.trailerAngle;
      } else {
        ctx.trailerGroup.visible = false;
      }
    } else {
      ctx.tractorGroup.visible = false;
      ctx.trailerGroup.visible = false;
    }

    ctx.requestRender();
  }, [simulation, currentFrameIndex, specs.vehicleType]);

  useImperativeHandle(ref, () => ({
    exportPng: () => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;
      ctx.renderer.render(ctx.scene, ctx.camera);
      const url = ctx.renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiseki-3d-${Date.now()}.png`;
      a.click();
    },
    setCameraPreset: (preset: CameraPreset3D) => {
      onChangeCameraPreset(preset);
    },
  }));

  const presets: Array<{ id: CameraPreset3D; label: string; icon: React.ReactNode }> = [
    { id: 'orbit', label: '自由視点 / Tự do', icon: <Compass className="w-3.5 h-3.5" /> },
    { id: 'top', label: '俯瞰 / Toàn cảnh', icon: <Eye className="w-3.5 h-3.5" /> },
    { id: 'chase', label: '追従 / Bám đuôi', icon: <Video className="w-3.5 h-3.5" /> },
    { id: 'driver', label: '運転席 / Tài xế', icon: <Navigation className="w-3.5 h-3.5" /> },
  ];

  return (
    <div data-testid="kiseki-3d-view" className="relative flex-1 h-full overflow-hidden bg-sky-100">
      <div ref={mountRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 text-slate-800 text-xs font-medium">
          WebGL 3D context bị tạm dừng. Đang khôi phục...
        </div>
      )}

      {/* Top-Left 3D Camera Preset Strip (Solid surface, no backdrop-filter over WebGL) */}
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1 bg-white/95 border border-slate-200 rounded-md p-1 shadow-xs z-10">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onChangeCameraPreset(p.id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              cameraPreset === p.id
                ? 'bg-sky-600 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {p.icon}
            <span>{p.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
