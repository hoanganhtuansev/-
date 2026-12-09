import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Eye, Compass, Video, Navigation, Hand, Rotate3d, ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';
import {
  DEFAULT_CARGO_SPEC,
  DEFAULT_CRANE_LIFT_CONFIG,
  DEFAULT_TERRAIN_SLOPE,
  type BackgroundImageState,
  type CadDrawingState,
  type CameraPreset3D,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type LayerVisibility,
  type ObstacleCollision,
  type SimulationResult,
  type SiteObstacle,
  type TerrainSlopeConfig,
  type VehicleSpecs,
} from '../types/kiseki';
import { DEMO_GATE_PILLARS, DEMO_ROAD_POLYLINES } from '../utils/demoScene';
import { useAppStore } from '../store/useAppStore';
import {
  applyCraneRigPose3D,
  buildPhotorealisticVehicleRig,
  type CraneRigHandles,
} from '../core/vehicle3dBuilder';
import { getTerrainElevationMm, getTerrainPitchRollRad } from '../core/cranePhysics';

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
  cargo?: CargoPayloadSpec;
  craneLift?: CraneLiftConfig;
  terrainSlope?: TerrainSlopeConfig;
  ref?: React.Ref<Kiseki3DHandle>;
}

const MM_TO_M = 0.001;

// Pre-allocated scratch helpers (zero GC inside render loops)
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
    ctx.fillStyle = '#dfe6ee';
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
  tex.repeat.set(42, 42);
  return tex;
}

function disposeGroupContents(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineLoop) {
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

function deformPlaneToTerrain(
  geo: THREE.PlaneGeometry,
  centerX: number,
  centerZ: number,
  rotY: number,
  slope: TerrainSlopeConfig,
  yOffsetM = 0
) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const lz = pos.getZ(i);
    // World XZ for a mesh positioned at (centerX, 0, centerZ) rotated by rotY around Y
    const wx = centerX + lx * cos + lz * sin;
    const wz = centerZ - lx * sin + lz * cos;
    const elevM = getTerrainElevationMm(wx * 1000, wz * 1000, slope) * MM_TO_M;
    pos.setY(i, elevM + yOffsetM);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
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
  cargo = DEFAULT_CARGO_SPEC,
  craneLift = DEFAULT_CRANE_LIFT_CONFIG,
  terrainSlope = DEFAULT_TERRAIN_SLOPE,
  ref,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);
  const [navMode, setNavMode] = useState<'orbit' | 'pan'>('orbit');
  const skipNextPresetTransitionRef = useRef(false);

  const signedDistancesMm = useMemo(() => {
    const out: number[] = [];
    let acc = 0;
    for (let i = 0; i < simulation.frames.length; i++) {
      if (i > 0) {
        const ds = simulation.frames[i].distanceMm - simulation.frames[i - 1].distanceMm;
        acc += simulation.frames[i].reverse ? -ds : ds;
      }
      out.push(acc);
    }
    return out;
  }, [simulation.frames]);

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
    cargo,
    craneLift,
    terrainSlope,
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
    cargo,
    craneLift,
    terrainSlope,
  };

  const { theme, locale } = useAppStore();
  const isJa = locale === 'ja';

  const sceneCtxRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    isSoftwareGl: boolean;
    requestRender: () => void;
    groundGeo: THREE.PlaneGeometry;
    gridGroup: THREE.Group;
    vehicleRoot: THREE.Group;
    tractorGroup: THREE.Group;
    trailerGroup: THREE.Group;
    frontSteerPivots: THREE.Group[];
    spinWheels: THREE.Group[];
    reverseLightMat: THREE.MeshStandardMaterial;
    craneHandles: CraneRigHandles | null;
    rigTextures: THREE.Texture[];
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
    scene.fog = new THREE.Fog('#dce8f5', 75, 240);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 800) / (container.clientHeight || 600),
      0.2,
      500
    );
    camera.position.set(-8, 22, 30);

    const controls = new OrbitControls(camera, canvasEl);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.zoomSpeed = 1.15;
    controls.panSpeed = 1.0;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 4;
    controls.maxDistance = 180;
    controls.target.set(10, 0, 7);
    controls.update();

    // 3-point architectural daylight rig
    const hemi = new THREE.HemisphereLight('#e0f2fe', '#94a3b8', 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff7ed', 1.75);
    keyLight.position.set(24, 42, -20);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 125;
      const d = 42;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#bae6fd', 0.58);
    rimLight.position.set(-28, 18, 28);
    scene.add(rimLight);

    // Subdivided Deformable Terrain Ground Mesh (supports inclined ramps & cross-slope)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const groundTex = createAsphaltTexture();
    groundTex.anisotropy = maxAniso;
    const groundGeo = new THREE.PlaneGeometry(220, 220, 64, 64);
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

    const gridGroup = new THREE.Group();
    const siteGroup = new THREE.Group();
    const bgGroup = new THREE.Group();
    const cadGroup = new THREE.Group();
    const sweptGroup = new THREE.Group();
    const obstaclesGroup = new THREE.Group();
    const vehicleRoot = new THREE.Group();

    scene.add(gridGroup, siteGroup, bgGroup, cadGroup, sweptGroup, obstaclesGroup, vehicleRoot);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const startTime = performance.now();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED && performance.now() - startTime < 350) {
            frameId = window.setTimeout(poll, 16);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 50);
          }
        };
        frameId = window.setTimeout(poll, 16);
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

        const ctxState = sceneCtxRef.current;
        if (ctxState) {
          const {
            simulation: sim,
            currentFrameIndex: fIdx,
            terrainSlope: slopeCfg,
          } = propsRef.current;
          const activeFrame = sim.frames[Math.max(0, Math.min(sim.frames.length - 1, fIdx))];
          const preset = ctxState.activePreset;

          if (preset === 'chase' && activeFrame) {
            const tx = activeFrame.tractorRearAxle.x * MM_TO_M;
            const tz = activeFrame.tractorRearAxle.y * MM_TO_M;
            const ty =
              getTerrainElevationMm(
                activeFrame.tractorRearAxle.x,
                activeFrame.tractorRearAxle.y,
                slopeCfg
              ) * MM_TO_M;
            const ang = activeFrame.tractorAngle;
            _targetCamPos.set(tx - Math.cos(ang) * 14, ty + 7.5, tz - Math.sin(ang) * 14);
            _targetLookAt.set(tx + Math.cos(ang) * 5, ty + 1.8, tz + Math.sin(ang) * 5);
            camera.position.lerp(_targetCamPos, isSoftwareGl ? 1 : 0.25);
            controls.target.lerp(_targetLookAt, isSoftwareGl ? 1 : 0.25);
          } else if (preset === 'driver' && activeFrame) {
            const fx = activeFrame.tractorFrontAxle.x * MM_TO_M;
            const fz = activeFrame.tractorFrontAxle.y * MM_TO_M;
            const fy =
              getTerrainElevationMm(
                activeFrame.tractorFrontAxle.x,
                activeFrame.tractorFrontAxle.y,
                slopeCfg
              ) * MM_TO_M;
            const ang = activeFrame.tractorAngle;
            _targetCamPos.set(fx + Math.cos(ang) * 0.4, fy + 2.85, fz + Math.sin(ang) * 0.4);
            _targetLookAt.set(fx + Math.cos(ang) * 18, fy + 1.4, fz + Math.sin(ang) * 18);
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetLookAt);
          } else if (ctxState.camTransitionActive) {
            if (preset === 'top') {
              _targetCamPos.set(10, 52, 8);
              _targetLookAt.set(10, 0, 7);
            } else {
              _targetCamPos.set(-8, 22, 30);
              _targetLookAt.set(10, 0, 7);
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
        if (
          sceneCtxRef.current.activePreset === 'chase' ||
          sceneCtxRef.current.activePreset === 'driver'
        ) {
          sceneCtxRef.current.activePreset = 'orbit';
          skipNextPresetTransitionRef.current = true;
          onChangeCameraPreset('orbit');
        }
      }
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', requestRender);

    const rig = buildPhotorealisticVehicleRig(
      propsRef.current.specs,
      propsRef.current.cargo,
      maxAniso
    );
    applyCraneRigPose3D(
      rig.craneHandles,
      propsRef.current.craneLift,
      propsRef.current.cargo,
      propsRef.current.specs
    );
    vehicleRoot.add(rig.tractorGroup, rig.trailerGroup);

    sceneCtxRef.current = {
      renderer,
      scene,
      camera,
      controls,
      isSoftwareGl,
      requestRender,
      groundGeo,
      gridGroup,
      vehicleRoot,
      tractorGroup: rig.tractorGroup,
      trailerGroup: rig.trailerGroup,
      frontSteerPivots: rig.frontWheelSteerPivots,
      spinWheels: rig.spinWheels,
      reverseLightMat: rig.reverseLightMat,
      craneHandles: rig.craneHandles,
      rigTextures: rig.textures,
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
        controls.update();
        renderer.render(scene, camera);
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
      disposeGroupContents(gridGroup);
      disposeGroupContents(siteGroup);
      disposeGroupContents(bgGroup);
      disposeGroupContents(cadGroup);
      disposeGroupContents(sweptGroup);
      disposeGroupContents(obstaclesGroup);
      disposeGroupContents(vehicleRoot);
      if (sceneCtxRef.current) {
        sceneCtxRef.current.rigTextures.forEach((t) => t.dispose());
      }
      renderer.dispose();
      if (canvasEl.parentNode === container) {
        container.removeChild(canvasEl);
      }
      sceneCtxRef.current = null;
    };
  }, []);

  // Deform 3D Terrain Ground Mesh & Engineering Grid whenever terrainSlope changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    deformPlaneToTerrain(ctx.groundGeo, 0, 0, 0, terrainSlope, 0);

    // Rebuild draped engineering grid lines over the terrain
    disposeGroupContents(ctx.gridGroup);
    const gridMat = new THREE.LineBasicMaterial({
      color: terrainSlope.enabled ? '#94a3b8' : '#cbd5e1',
      transparent: true,
      opacity: 0.45,
    });
    const extent = 60;
    const step = 4;
    const sampleStep = 4;

    for (let z = -extent; z <= extent; z += step) {
      const pts: THREE.Vector3[] = [];
      for (let x = -extent; x <= extent; x += sampleStep) {
        const y = getTerrainElevationMm(x * 1000, z * 1000, terrainSlope) * MM_TO_M + 0.01;
        pts.push(new THREE.Vector3(x, y, z));
      }
      ctx.gridGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
    }
    for (let x = -extent; x <= extent; x += step) {
      const pts: THREE.Vector3[] = [];
      for (let z = -extent; z <= extent; z += sampleStep) {
        const y = getTerrainElevationMm(x * 1000, z * 1000, terrainSlope) * MM_TO_M + 0.01;
        pts.push(new THREE.Vector3(x, y, z));
      }
      ctx.gridGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
    }
    ctx.requestRender();
  }, [terrainSlope]);

  // Sync camera preset changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    ctx.activePreset = cameraPreset;
    if (skipNextPresetTransitionRef.current) {
      skipNextPresetTransitionRef.current = false;
      ctx.camTransitionActive = false;
    } else if (cameraPreset === 'top' || cameraPreset === 'orbit') {
      ctx.camTransitionActive = true;
    }
    ctx.requestRender();
  }, [cameraPreset]);

  // Sync Orbit vs Pan mouse mapping
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    if (navMode === 'pan') {
      ctx.controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
    } else {
      ctx.controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      };
    }
    ctx.controls.update();
  }, [navMode]);

  const zoomCameraBy = useCallback(
    (factor: number) => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;
      ctx.camTransitionActive = false;
      if (ctx.activePreset === 'chase' || ctx.activePreset === 'driver') {
        ctx.activePreset = 'orbit';
        skipNextPresetTransitionRef.current = true;
        onChangeCameraPreset('orbit');
      }
      const offset = ctx.camera.position.clone().sub(ctx.controls.target);
      const nextLen = THREE.MathUtils.clamp(
        offset.length() * factor,
        ctx.controls.minDistance,
        ctx.controls.maxDistance
      );
      offset.setLength(nextLen);
      ctx.camera.position.copy(ctx.controls.target).add(offset);
      ctx.controls.update();
      ctx.requestRender();
    },
    [onChangeCameraPreset]
  );

  const fitCameraToScene = useCallback(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const pt of propsRef.current.simulation.smoothPath) {
      const x = pt.x * MM_TO_M;
      const z = pt.y * MM_TO_M;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    for (const obs of propsRef.current.obstacles) {
      if (obs.center) {
        const x = obs.center.x * MM_TO_M;
        const z = obs.center.y * MM_TO_M;
        minX = Math.min(minX, x - 2);
        maxX = Math.max(maxX, x + 2);
        minZ = Math.min(minZ, z - 2);
        maxZ = Math.max(maxZ, z + 2);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = -20;
      maxX = 28;
      minZ = -8;
      maxZ = 22;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const cy = getTerrainElevationMm(cx * 1000, cz * 1000, propsRef.current.terrainSlope) * MM_TO_M;
    const span = Math.max(18, maxX - minX, maxZ - minZ);

    ctx.camTransitionActive = false;
    ctx.activePreset = 'orbit';
    skipNextPresetTransitionRef.current = true;
    onChangeCameraPreset('orbit');
    ctx.controls.target.set(cx, cy + 1.5, cz);
    ctx.camera.position.set(cx - span * 0.48, cy + span * 0.62, cz + span * 0.72);
    ctx.controls.update();
    ctx.requestRender();
  }, [onChangeCameraPreset]);

  // Rebuild Photorealistic Vehicle + BESS Cargo Rig when specs or cargo geometry change
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.vehicleRoot);
    ctx.rigTextures.forEach((t) => t.dispose());
    const rig = buildPhotorealisticVehicleRig(
      specs,
      cargo,
      ctx.renderer.capabilities.getMaxAnisotropy()
    );
    ctx.tractorGroup = rig.tractorGroup;
    ctx.trailerGroup = rig.trailerGroup;
    ctx.frontSteerPivots = rig.frontWheelSteerPivots;
    ctx.spinWheels = rig.spinWheels;
    ctx.reverseLightMat = rig.reverseLightMat;
    ctx.craneHandles = rig.craneHandles;
    ctx.rigTextures = rig.textures;
    ctx.vehicleRoot.add(rig.tractorGroup, rig.trailerGroup);
    applyCraneRigPose3D(rig.craneHandles, propsRef.current.craneLift, cargo, specs);
    ctx.requestRender();
  }, [
    specs,
    cargo.enabled,
    cargo.kind,
    cargo.lengthMm,
    cargo.widthMm,
    cargo.heightMm,
    cargo.weightTon,
  ]);

  // Live update Crane Outriggers, Turret Slew, Boom Length/Angle, Hook Drop
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx || !ctx.craneHandles) return;
    applyCraneRigPose3D(ctx.craneHandles, craneLift, cargo, specs);
    ctx.requestRender();
  }, [craneLift, cargo, specs]);

  // Rebuild Demo Site Plan 3D Geometry draped onto Terrain Slope
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.siteGroup);

    if (layers.demoSitePlan) {
      const roadMat = new THREE.MeshStandardMaterial({
        color: '#64748b',
        roughness: 0.88,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const mainRoadGeo = new THREE.PlaneGeometry(61.5, 9, 28, 6);
      mainRoadGeo.rotateX(-Math.PI / 2);
      deformPlaneToTerrain(mainRoadGeo, 4.75, 0, 0, terrainSlope, 0.016);
      const mainRoad = new THREE.Mesh(mainRoadGeo, roadMat);
      mainRoad.position.set(4.75, 0, 0);
      mainRoad.receiveShadow = true;
      ctx.siteGroup.add(mainRoad);

      const gateRoadGeo = new THREE.PlaneGeometry(9, 19, 6, 12);
      gateRoadGeo.rotateX(-Math.PI / 2);
      deformPlaneToTerrain(gateRoadGeo, 15, 13.5, 0, terrainSlope, 0.018);
      const gateRoad = new THREE.Mesh(gateRoadGeo, roadMat);
      gateRoad.position.set(15, 0, 13.5);
      gateRoad.receiveShadow = true;
      ctx.siteGroup.add(gateRoad);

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
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const ya = getTerrainElevationMm(a.x, a.y, terrainSlope) * MM_TO_M;
          const yb = getTerrainElevationMm(b.x, b.y, terrainSlope) * MM_TO_M;
          const pitch = Math.atan2(yb - ya, len);
          const curbGeo = new THREE.BoxGeometry(len, 0.16, 0.24);
          const curb = new THREE.Mesh(curbGeo, curbMat);
          curb.rotation.order = 'YZX';
          curb.position.set(mx * MM_TO_M, (ya + yb) / 2 + 0.08, my * MM_TO_M);
          curb.rotation.y = -Math.atan2(dz, dx);
          curb.rotation.z = pitch;
          curb.castShadow = true;
          curb.receiveShadow = true;
          ctx.siteGroup.add(curb);
        }
      }

      const pillarMat = new THREE.MeshStandardMaterial({
        color: '#475569',
        roughness: 0.6,
        metalness: 0.2,
      });
      const capMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.4 });
      for (const p of DEMO_GATE_PILLARS) {
        const w = p.w * MM_TO_M;
        const d = p.h * MM_TO_M;
        const h = 2.4;
        const px = p.x * MM_TO_M + w / 2;
        const pz = p.y * MM_TO_M + d / 2;
        const py = getTerrainElevationMm(px * 1000, pz * 1000, terrainSlope) * MM_TO_M;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), pillarMat);
        mesh.position.set(px, py + h / 2, pz);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        ctx.siteGroup.add(mesh);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.14, d + 0.14), capMat);
        cap.position.set(px, py + h + 0.07, pz);
        ctx.siteGroup.add(cap);
      }
    }

    ctx.requestRender();
  }, [layers.demoSitePlan, terrainSlope]);

  // Project uploaded PDF / Drone Background Image draped onto 3D Terrain
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    let cancelled = false;
    disposeGroupContents(ctx.bgGroup);

    if (bgImage) {
      const loader = new THREE.TextureLoader();
      loader.load(bgImage.dataUrl, (tex) => {
        if (cancelled || !sceneCtxRef.current) {
          tex.dispose();
          return;
        }
        disposeGroupContents(ctx.bgGroup);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
        const wM = bgImage.naturalWidth * bgImage.mmPerPixel * MM_TO_M;
        const hM = bgImage.naturalHeight * bgImage.mmPerPixel * MM_TO_M;
        const geo = new THREE.PlaneGeometry(wM, hM, 24, 24);
        geo.rotateX(-Math.PI / 2);
        const rot = bgImage.rotationRad ?? 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const cx = bgImage.offsetX * MM_TO_M + (wM / 2) * cos - (hM / 2) * sin;
        const cz = bgImage.offsetY * MM_TO_M + (wM / 2) * sin + (hM / 2) * cos;
        deformPlaneToTerrain(geo, cx, cz, -rot, terrainSlope, 0.014);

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
        plane.position.set(cx, 0, cz);
        plane.rotation.y = -rot;
        plane.receiveShadow = true;
        ctx.bgGroup.add(plane);
        ctx.requestRender();
      });
    } else {
      ctx.requestRender();
    }
    return () => {
      cancelled = true;
    };
  }, [bgImage, terrainSlope]);

  // Render Imported DXF CAD Entities draped onto 3D Terrain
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
            const elevM = getTerrainElevationMm(wx, wy, terrainSlope) * MM_TO_M;
            return new THREE.Vector3(wx * MM_TO_M, elevM + 0.032, wy * MM_TO_M);
          });
          if (ent.closed) pts.push(pts[0].clone());
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          const mat = new THREE.LineBasicMaterial({ color: ent.color || '#334155' });
          ctx.cadGroup.add(new THREE.Line(geo, mat));
        }
      }
    }
    ctx.requestRender();
  }, [cadDrawing, layers.cadOverlay, terrainSlope]);

  // Rebuild 3D Swept Path Envelope & Tire Tracks draped onto Terrain Slope
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.sweptGroup);

    if (layers.outerBody && simulation.outerEnvelopeLeft.length > 1) {
      const leftPts = simulation.outerEnvelopeLeft.map((p) => {
        const y = getTerrainElevationMm(p.x, p.y, terrainSlope) * MM_TO_M + 0.048;
        return new THREE.Vector3(p.x * MM_TO_M, y, p.y * MM_TO_M);
      });
      const rightPts = simulation.outerEnvelopeRight.map((p) => {
        const y = getTerrainElevationMm(p.x, p.y, terrainSlope) * MM_TO_M + 0.048;
        return new THREE.Vector3(p.x * MM_TO_M, y, p.y * MM_TO_M);
      });
      const envMat = new THREE.LineBasicMaterial({ color: '#dc2626' });
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(leftPts), envMat));
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rightPts), envMat));
    }

    if (layers.sweptArea && simulation.frames.length > 1) {
      const n = Math.min(simulation.outerEnvelopeLeft.length, simulation.outerEnvelopeRight.length);
      if (n >= 2) {
        const vertices: number[] = [];
        const indices: number[] = [];
        for (let i = 0; i < n; i++) {
          const l = simulation.outerEnvelopeLeft[i];
          const r = simulation.outerEnvelopeRight[i];
          const ly = getTerrainElevationMm(l.x, l.y, terrainSlope) * MM_TO_M + 0.024;
          const ry = getTerrainElevationMm(r.x, r.y, terrainSlope) * MM_TO_M + 0.024;
          vertices.push(l.x * MM_TO_M, ly, l.y * MM_TO_M);
          vertices.push(r.x * MM_TO_M, ry, r.y * MM_TO_M);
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
        const pts = tr.map((p) => {
          const y = getTerrainElevationMm(p.x, p.y, terrainSlope) * MM_TO_M + 0.042;
          return new THREE.Vector3(p.x * MM_TO_M, y, p.y * MM_TO_M);
        });
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), tireMat);
        line.computeLineDistances();
        ctx.sweptGroup.add(line);
      }
    }

    if (layers.waypoints && simulation.smoothPath.length > 1) {
      const pathPts = simulation.smoothPath.map((p) => {
        const y = getTerrainElevationMm(p.x, p.y, terrainSlope) * MM_TO_M + 0.052;
        return new THREE.Vector3(p.x * MM_TO_M, y, p.y * MM_TO_M);
      });
      const pathMat = new THREE.LineBasicMaterial({ color: '#059669' });
      ctx.sweptGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pathPts), pathMat));
    }

    ctx.requestRender();
  }, [simulation, layers.outerBody, layers.sweptArea, layers.tireTracks, layers.waypoints, terrainSlope]);

  // Rebuild 3D Site Obstacles grounded cleanly onto Terrain Slope
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeGroupContents(ctx.obstaclesGroup);

    if (layers.obstacles) {
      const hitSet = new Set(collisions.map((c) => c.obstacleId));

      for (const obs of obstacles) {
        const isHit = hitSet.has(obs.id);
        const bStyle = obs.barrierStyle ?? (obs.heightMm <= 350 ? 'curb' : 'wall');
        const hM = Math.max(bStyle === 'curb' ? 0.14 : 0.4, obs.heightMm * MM_TO_M);

        if (obs.kind === 'wall' && obs.points && obs.points.length >= 2) {
          const tM = Math.max(0.12, (obs.thicknessMm ?? 220) * MM_TO_M);
          for (let i = 0; i < obs.points.length - 1; i++) {
            const a = obs.points[i];
            const b = obs.points[i + 1];
            const dx = (b.x - a.x) * MM_TO_M;
            const dz = (b.y - a.y) * MM_TO_M;
            const len = Math.hypot(dx, dz);
            if (len < 0.05) continue;

            const ya = getTerrainElevationMm(a.x, a.y, terrainSlope) * MM_TO_M;
            const yb = getTerrainElevationMm(b.x, b.y, terrainSlope) * MM_TO_M;
            const wallGroup = new THREE.Group();
            wallGroup.rotation.order = 'YZX';
            wallGroup.position.set(
              ((a.x + b.x) / 2) * MM_TO_M,
              (ya + yb) / 2,
              ((a.y + b.y) / 2) * MM_TO_M
            );
            wallGroup.rotation.y = -Math.atan2(dz, dx);
            wallGroup.rotation.z = Math.atan2(yb - ya, len);

            if (bStyle === 'curb') {
              const curbMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#dc2626' : '#cbd5e1',
                roughness: 0.85,
                metalness: 0.05,
              });
              const edgeMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#991b1b' : '#94a3b8',
                roughness: 0.78,
              });
              const base = new THREE.Mesh(new THREE.BoxGeometry(len, hM * 0.75, tM), curbMat);
              base.position.y = (hM * 0.75) / 2;
              base.castShadow = true;
              base.receiveShadow = true;
              wallGroup.add(base);

              const topBevel = new THREE.Mesh(
                new THREE.BoxGeometry(len, hM * 0.28, tM * 0.82),
                edgeMat
              );
              topBevel.position.y = hM * 0.86;
              wallGroup.add(topBevel);
            } else if (bStyle === 'guardrail') {
              const railMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#ef4444' : '#f8fafc',
                roughness: 0.32,
                metalness: 0.45,
              });
              const postMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#991b1b' : '#64748b',
                roughness: 0.45,
                metalness: 0.65,
              });
              const reflectorMat = new THREE.MeshStandardMaterial({
                color: '#f59e0b',
                emissive: '#f59e0b',
                emissiveIntensity: 0.45,
              });

              const beamUpper = new THREE.Mesh(
                new THREE.BoxGeometry(len, 0.28, Math.max(0.08, tM * 0.5)),
                railMat
              );
              beamUpper.position.y = Math.max(0.55, hM - 0.16);
              beamUpper.castShadow = true;
              wallGroup.add(beamUpper);

              const postCount = Math.max(2, Math.floor(len / 2.0) + 1);
              for (let p = 0; p < postCount; p++) {
                const px = -len / 2 + (p / Math.max(1, postCount - 1)) * len;
                const post = new THREE.Mesh(
                  new THREE.CylinderGeometry(0.055, 0.055, hM, 8),
                  postMat
                );
                post.position.set(px, hM / 2, 0);
                post.castShadow = true;
                wallGroup.add(post);

                if (p % 2 === 0) {
                  const refl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.14), reflectorMat);
                  refl.position.set(px, hM + 0.04, 0);
                  wallGroup.add(refl);
                }
              }
            } else {
              const wallMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#dc2626' : '#94a3b8',
                roughness: 0.78,
                metalness: 0.1,
              });
              const capMat = new THREE.MeshStandardMaterial({
                color: isHit ? '#991b1b' : '#475569',
                roughness: 0.65,
              });
              const body = new THREE.Mesh(new THREE.BoxGeometry(len, hM, tM), wallMat);
              body.position.y = hM / 2;
              body.castShadow = true;
              body.receiveShadow = true;
              wallGroup.add(body);

              const coping = new THREE.Mesh(new THREE.BoxGeometry(len + 0.04, 0.12, tM + 0.08), capMat);
              coping.position.y = hM + 0.06;
              wallGroup.add(coping);
            }

            ctx.obstaclesGroup.add(wallGroup);
          }
        } else if (obs.kind === 'building' && obs.center) {
          const wM = (obs.widthMm ?? 3000) * MM_TO_M;
          const dM = (obs.depthMm ?? 3000) * MM_TO_M;
          const elevM = getTerrainElevationMm(obs.center.x, obs.center.y, terrainSlope) * MM_TO_M;
          const bGroup = new THREE.Group();
          bGroup.position.set(obs.center.x * MM_TO_M, elevM, obs.center.y * MM_TO_M);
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

          const winBand = new THREE.Mesh(new THREE.BoxGeometry(wM + 0.04, hM * 0.28, dM * 0.72), winMat);
          winBand.position.y = hM * 0.62;
          bGroup.add(winBand);

          ctx.obstaclesGroup.add(bGroup);
        } else if (obs.kind === 'tree' && obs.center) {
          const rM = Math.max(0.5, (obs.radiusMm ?? 1200) * MM_TO_M);
          const elevM = getTerrainElevationMm(obs.center.x, obs.center.y, terrainSlope) * MM_TO_M;
          const tGroup = new THREE.Group();
          tGroup.position.set(obs.center.x * MM_TO_M, elevM, obs.center.y * MM_TO_M);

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
          const elevM = getTerrainElevationMm(obs.center.x, obs.center.y, terrainSlope) * MM_TO_M;
          const pGroup = new THREE.Group();
          pGroup.position.set(obs.center.x * MM_TO_M, elevM, obs.center.y * MM_TO_M);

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
  }, [obstacles, collisions, layers.obstacles, terrainSlope]);

  // Update 3D Vehicle Pose (with realistic Terrain Pitch & Roll on inclined ramps!)
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    const safeIdx = Math.max(0, Math.min(simulation.frames.length - 1, currentFrameIndex));
    const frame = simulation.frames[safeIdx];
    if (frame) {
      const txMm = frame.tractorRearAxle.x;
      const tyMm = frame.tractorRearAxle.y;
      const tElevM = getTerrainElevationMm(txMm, tyMm, terrainSlope) * MM_TO_M;
      const tTilt = getTerrainPitchRollRad(txMm, tyMm, frame.tractorAngle, terrainSlope);

      ctx.tractorGroup.visible = true;
      ctx.tractorGroup.rotation.order = 'YZX';
      ctx.tractorGroup.position.set(txMm * MM_TO_M, tElevM, tyMm * MM_TO_M);
      ctx.tractorGroup.rotation.set(tTilt.rollRad, -frame.tractorAngle, tTilt.pitchRad);

      const steerRad = (-frame.steeringAngleDeg * Math.PI) / 180;
      for (const pivot of ctx.frontSteerPivots) {
        pivot.rotation.y = steerRad;
      }
      const signedDistMm = signedDistancesMm[safeIdx] ?? frame.distanceMm;
      const wheelRot = -(signedDistMm * MM_TO_M) / 0.52;
      for (const w of ctx.spinWheels) {
        w.rotation.z = wheelRot;
      }

      if (ctx.reverseLightMat) {
        ctx.reverseLightMat.emissiveIntensity = frame.reverse ? 2.2 : 0;
        ctx.reverseLightMat.color.set(frame.reverse ? '#ffffff' : '#64748b');
      }

      if (specs.vehicleType === 'tractor-trailer' && frame.trailerPoly) {
        const kxMm = frame.kingpin.x;
        const kyMm = frame.kingpin.y;
        const kElevM = getTerrainElevationMm(kxMm, kyMm, terrainSlope) * MM_TO_M;
        const trTilt = getTerrainPitchRollRad(kxMm, kyMm, frame.trailerAngle, terrainSlope);

        ctx.trailerGroup.visible = true;
        ctx.trailerGroup.rotation.order = 'YZX';
        ctx.trailerGroup.position.set(kxMm * MM_TO_M, kElevM, kyMm * MM_TO_M);
        ctx.trailerGroup.rotation.set(trTilt.rollRad, -frame.trailerAngle, trTilt.pitchRad);
      } else {
        ctx.trailerGroup.visible = false;
      }
    } else {
      ctx.tractorGroup.visible = false;
      ctx.trailerGroup.visible = false;
    }

    ctx.requestRender();
  }, [simulation, currentFrameIndex, specs.vehicleType, signedDistancesMm, terrainSlope]);

  // Sync 3D backdrop & fog cleanly with CAD Dark/Light theme
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const bgHex = theme === 'dark' ? '#16171c' : '#dce8f5';
    ctx.scene.background = new THREE.Color(bgHex);
    ctx.scene.fog = new THREE.Fog(bgHex, 75, 240);
    ctx.requestRender();
  }, [theme]);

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
    { id: 'orbit', label: isJa ? '自由視点' : 'Tự do', icon: <Compass className="w-3.5 h-3.5" /> },
    { id: 'top', label: isJa ? '俯瞰' : 'Toàn cảnh', icon: <Eye className="w-3.5 h-3.5" /> },
    { id: 'chase', label: isJa ? '追従' : 'Bám đuôi', icon: <Video className="w-3.5 h-3.5" /> },
    { id: 'driver', label: isJa ? '運転席' : 'Tài xế', icon: <Navigation className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      data-testid="kiseki-3d-view"
      className="relative flex-1 h-full overflow-hidden bg-[#dce8f5] dark:bg-[#16171c]"
    >
      <div
        ref={mountRef}
        className={`w-full h-full ${navMode === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-move'}`}
      />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#F4F5F7] dark:bg-[#18181B] text-zinc-800 dark:text-zinc-200 text-xs font-medium">
          {isJa ? 'WebGL 3Dコンテキストを復元中...' : 'WebGL 3D context bị tạm dừng. Đang khôi phục...'}
        </div>
      )}

      {/* Top-Left 3D Camera Preset + Orbit/Pan/Zoom Toolbar (Solid surface, no backdrop-filter over WebGL) */}
      <div className="absolute top-3 left-3 max-w-[calc(100%-24px)] flex flex-wrap items-center gap-0.5 bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] rounded-lg p-1 shadow-md z-10">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onChangeCameraPreset(p.id)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              cameraPreset === p.id
                ? 'bg-[#2563EB] text-white'
                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
            }`}
          >
            {p.icon}
            <span>{p.label}</span>
          </button>
        ))}

        <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A] mx-0.5" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setNavMode('orbit')}
          title={isJa ? '左ドラッグで3D回転' : 'Kéo chuột trái để xoay 3D'}
          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            navMode === 'orbit'
              ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-2xs'
              : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
          }`}
        >
          <Rotate3d className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isJa ? '回転' : 'Xoay'}</span>
        </button>

        <button
          type="button"
          onClick={() => setNavMode('pan')}
          title={isJa ? '左ドラッグで視点移動' : 'Kéo chuột trái để dịch chuyển 3D'}
          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            navMode === 'pan'
              ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-2xs'
              : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
          }`}
        >
          <Hand className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isJa ? '移動' : 'Kéo'}</span>
        </button>

        <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A] mx-0.5" aria-hidden="true" />

        <button
          type="button"
          aria-label={isJa ? '3D拡大' : 'Phóng to 3D'}
          onClick={() => zoomCameraBy(0.8)}
          className="p-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label={isJa ? '3D縮小' : 'Thu nhỏ 3D'}
          onClick={() => zoomCameraBy(1.25)}
          className="p-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label={isJa ? '3D全体表示' : 'Vừa khung hình 3D'}
          onClick={fitCameraToScene}
          className="p-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Active Engineering Telemetry Tag (Slope / Crane / BESS) */}
      {(terrainSlope.enabled || cargo.enabled || craneLift.workMode) && (
        <div className="absolute bottom-3 right-3 flex flex-col items-end gap-1 z-10 pointer-events-none">
          {terrainSlope.enabled && (
            <div className="px-2 py-0.5 rounded bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] text-[10px] font-mono text-zinc-700 dark:text-zinc-200 shadow-sm tabular-nums">
              {isJa ? '勾配' : 'Dốc'} {terrainSlope.gradePercent >= 0 ? '+' : ''}
              {terrainSlope.gradePercent.toFixed(1)}%
              {terrainSlope.crossSlopePercent !== 0
                ? ` / ${isJa ? '横断' : 'Ngang'} ${terrainSlope.crossSlopePercent.toFixed(1)}%`
                : ''}
            </div>
          )}
          {cargo.enabled && (
            <div className="px-2 py-0.5 rounded bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] text-[10px] font-mono text-zinc-700 dark:text-zinc-200 shadow-sm tabular-nums">
              {cargo.name} • {cargo.weightTon.toFixed(1)}t
            </div>
          )}
        </div>
      )}
    </div>
  );
};
