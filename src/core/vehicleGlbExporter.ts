import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { CargoPayloadSpec, CraneLiftConfig, VehicleSpecs } from '../types/kiseki';
import { applyCraneRigPose3D, buildPhotorealisticVehicleRig } from './vehicle3dBuilder';

export interface ExportedVehicleGlbAssets {
  tractorUrl: string;
  trailerUrl: string | null;
  dispose: () => void;
}

/**
 * Pure rigid right-handed rotation (det = +1) from vehicle3dBuilder local frame
 * to Google Earth 3D `Model3DElement` Z-up ENU frame:
 *   +X_veh (Forward) -> +Y_enu (North at heading 0°)
 *   +Y_veh (Up)      -> +Z_enu (Up)
 *   +Z_veh (Right)   -> +X_enu (East at heading 0°)
 * Matches Google Maps `Model3DElement` directly with tilt=0, roll=0.
 */
const VEHICLE_TO_ENU_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().set(
    0, 0, 1, 0,
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 0, 1
  )
);

function toCoreGltfMaterial(
  mat: THREE.Material,
  cache: Map<THREE.Material, THREE.MeshStandardMaterial>
): THREE.MeshStandardMaterial {
  const cached = cache.get(mat);
  if (cached) return cached;

  const src = mat as THREE.MeshStandardMaterial & {
    color?: THREE.Color;
    map?: THREE.Texture | null;
    emissive?: THREE.Color;
    emissiveIntensity?: number;
    roughness?: number;
    metalness?: number;
  };

  // Normalize texture UV transform so GLTFExporter never emits KHR_texture_transform
  const tex = src.map ?? null;
  if (tex) {
    tex.repeat.set(1, 1);
    tex.offset.set(0, 0);
    tex.rotation = 0;
  }

  // Strictly core glTF 2.0 PBR (no MeshPhysicalMaterial, no emissiveIntensity > 1 -> no KHR extensions)
  const std = new THREE.MeshStandardMaterial({
    color: src.color ? src.color.clone() : new THREE.Color('#cbd5e1'),
    map: tex,
    roughness: typeof src.roughness === 'number' ? Math.min(1, Math.max(0.12, src.roughness)) : 0.45,
    metalness: typeof src.metalness === 'number' ? Math.min(1, Math.max(0, src.metalness)) : 0.25,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color('#000000'),
    emissiveIntensity:
      typeof src.emissiveIntensity === 'number' ? Math.min(1, Math.max(0, src.emissiveIntensity)) : 0,
    transparent: Boolean(src.transparent),
    opacity: typeof src.opacity === 'number' ? src.opacity : 1,
    side: src.side ?? THREE.FrontSide,
  });

  cache.set(mat, std);
  return std;
}

function sanitizeForEarthGlb(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const matCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const toRemove: THREE.Object3D[] = [];

  root.traverse((obj) => {
    if (
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineLoop ||
      obj instanceof THREE.LineSegments ||
      obj instanceof THREE.Points
    ) {
      toRemove.push(obj);
      return;
    }

    if (obj instanceof THREE.Mesh) {
      // Strip flat contact-shadow disc on ground (prevents z-fighting on Earth 3D tiles)
      if (
        obj.geometry instanceof THREE.CircleGeometry &&
        obj.material instanceof THREE.MeshBasicMaterial &&
        obj.position.y < 0.05
      ) {
        toRemove.push(obj);
        return;
      }

      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => toCoreGltfMaterial(m, matCache));
      } else if (obj.material) {
        obj.material = toCoreGltfMaterial(obj.material, matCache);
      }
    }
  });

  for (const obj of toRemove) {
    obj.parent?.remove(obj);
  }

  return Array.from(matCache.values());
}

function disposeThreeTree(root: THREE.Object3D, extraMaterials: THREE.Material[], textures: THREE.Texture[]) {
  const disposedGeo = new Set<THREE.BufferGeometry>();
  const disposedMat = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      if (obj.geometry && !disposedGeo.has(obj.geometry)) {
        disposedGeo.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const m of mats) {
        if (!disposedMat.has(m)) {
          disposedMat.add(m);
          m.dispose();
        }
      }
    }
  });

  for (const m of extraMaterials) {
    if (!disposedMat.has(m)) {
      disposedMat.add(m);
      m.dispose();
    }
  }
  for (const tex of textures) {
    tex.dispose();
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function exportGroupToGlbDataUri(exporter: GLTFExporter, group: THREE.Group): Promise<string> {
  const wrapper = new THREE.Group();
  wrapper.quaternion.copy(VEHICLE_TO_ENU_QUAT);
  wrapper.add(group);
  wrapper.updateMatrixWorld(true);

  const glb = await exporter.parseAsync(wrapper, {
    binary: true,
    onlyVisible: true,
  });
  if (!(glb instanceof ArrayBuffer)) {
    throw new Error('GLTFExporter did not return binary ArrayBuffer');
  }
  return `data:model/gltf-binary;base64,${arrayBufferToBase64(glb)}`;
}

/**
 * Exports our procedural photorealistic 3D vehicle (tractor/crane + optional trailer with BESS cargo)
 * into pure core glTF 2.0 `.glb` data URIs ready for Google Earth 3D `Model3DElement`.
 */
export async function exportVehicleGlbAssets(
  specs: VehicleSpecs,
  cargo: CargoPayloadSpec,
  craneLift: CraneLiftConfig
): Promise<ExportedVehicleGlbAssets> {
  const rig = buildPhotorealisticVehicleRig(specs, cargo, 2);
  if (rig.craneHandles) {
    applyCraneRigPose3D(rig.craneHandles, craneLift, cargo, specs);
    // Remove ground overlay ring/line from the GLB mesh (handled separately on Earth terrain)
    rig.craneHandles.workOverlayGroup.parent?.remove(rig.craneHandles.workOverlayGroup);
  }

  const exporter = new GLTFExporter();
  const tractorMats = sanitizeForEarthGlb(rig.tractorGroup);
  const hasTrailer =
    specs.vehicleType === 'tractor-trailer' && rig.trailerGroup.children.length > 0;
  const trailerMats = hasTrailer ? sanitizeForEarthGlb(rig.trailerGroup) : [];

  let tractorUrl = '';
  let trailerUrl: string | null = null;
  try {
    tractorUrl = await exportGroupToGlbDataUri(exporter, rig.tractorGroup);
    if (hasTrailer) {
      trailerUrl = await exportGroupToGlbDataUri(exporter, rig.trailerGroup);
    }
  } finally {
    disposeThreeTree(rig.tractorGroup, tractorMats, rig.textures);
    disposeThreeTree(rig.trailerGroup, trailerMats, []);
  }

  return {
    tractorUrl,
    trailerUrl,
    dispose: () => {
      // Data URIs are garbage-collected automatically once unreferenced
    },
  };
}
