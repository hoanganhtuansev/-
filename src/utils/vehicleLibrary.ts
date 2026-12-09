import { VEHICLE_PRESETS, type VehicleSpecs } from '../types/kiseki';

export const VEHICLE_LIBRARY_STORAGE_KEY = 'kiseki_custom_vehicles_v1';

export function isCustomVehicleId(id: string): boolean {
  return id.startsWith('custom-');
}

export function createCustomVehicleId(): string {
  return `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createNewCustomVehicle(base?: VehicleSpecs): VehicleSpecs {
  const template = base ?? VEHICLE_PRESETS[2];
  return {
    ...template,
    id: createCustomVehicleId(),
    name: `${template.name} (新規)`,
    nameVi: `${template.nameVi} (Mới)`,
  };
}

function isValidVehicleSpecs(item: unknown): item is VehicleSpecs {
  if (!item || typeof item !== 'object') return false;
  const v = item as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.nameVi === 'string' &&
    (v.vehicleType === 'rigid' || v.vehicleType === 'tractor-trailer') &&
    typeof v.tractorWheelbase === 'number' &&
    typeof v.tractorWidth === 'number' &&
    typeof v.minTurnRadius === 'number'
  );
}

export function loadCustomVehicles(): VehicleSpecs[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(VEHICLE_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidVehicleSpecs);
  } catch {
    return [];
  }
}

export function saveCustomVehicles(list: VehicleSpecs[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(VEHICLE_LIBRARY_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota or private mode errors cleanly
  }
}

/**
 * Inserts a new custom vehicle or updates an existing custom vehicle by ID.
 * If the incoming vehicle is a preset or AI temp spec, assigns a new custom ID.
 */
export function upsertCustomVehicle(
  list: VehicleSpecs[],
  vehicle: VehicleSpecs
): { list: VehicleSpecs[]; saved: VehicleSpecs } {
  const cleanName = vehicle.name.trim() || vehicle.nameVi.trim() || 'カスタム車両';
  const cleanNameVi = vehicle.nameVi.trim() || cleanName;
  const targetId = isCustomVehicleId(vehicle.id) ? vehicle.id : createCustomVehicleId();

  const saved: VehicleSpecs = {
    ...vehicle,
    id: targetId,
    name: cleanName,
    nameVi: cleanNameVi,
  };

  const existingIdx = list.findIndex((item) => item.id === targetId);
  const nextList =
    existingIdx >= 0
      ? list.map((item, idx) => (idx === existingIdx ? saved : item))
      : [saved, ...list];

  saveCustomVehicles(nextList);
  return { list: nextList, saved };
}

export function deleteCustomVehicle(list: VehicleSpecs[], id: string): VehicleSpecs[] {
  const nextList = list.filter((item) => item.id !== id);
  saveCustomVehicles(nextList);
  return nextList;
}
