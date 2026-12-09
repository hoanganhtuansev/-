import type { Point2D, SimulationFrame, SimulationResult, VehicleSpecs } from '../types/kiseki';

export interface GeoLatLng {
  lat: number;
  lng: number;
}

export interface GeoLatLngAlt {
  lat: number;
  lng: number;
  altitude: number;
}

export interface GeoSiteOrigin {
  lat: number;
  lng: number;
  label: string;
}

// Default real-world civil engineering staging intersection (Tokyo Bay / Ariake Logistics District)
export const DEFAULT_GEO_ORIGIN: GeoSiteOrigin = {
  lat: 35.63182,
  lng: 139.79165,
  label: 'Tokyo Bay Logistics District (有明・東京湾)',
};

const METERS_PER_DEG_LAT = 111132.92;

function metersPerDegLngAtLat(latDeg: number): number {
  const rad = (latDeg * Math.PI) / 180;
  return Math.max(1000, 111412.84 * Math.cos(rad));
}

/**
 * Converts local CAD world coordinates (mm, +X = East, +Y = South)
 * into exact WGS84 { lat, lng } anchored at `origin`.
 */
export function worldMmToLatLng(pt: Point2D, origin: GeoLatLng): GeoLatLng {
  const eastM = pt.x / 1000;
  const southM = pt.y / 1000;
  const dLat = -southM / METERS_PER_DEG_LAT;
  const dLng = eastM / metersPerDegLngAtLat(origin.lat);
  return {
    lat: origin.lat + dLat,
    lng: origin.lng + dLng,
  };
}

/**
 * Converts a WGS84 { lat, lng } click on Google Maps 2D or Google Earth 3D
 * into exact local CAD world coordinates (mm, +X = East, +Y = South).
 */
export function latLngToWorldMm(geo: GeoLatLng, origin: GeoLatLng): Point2D {
  const dLat = geo.lat - origin.lat;
  const dLng = geo.lng - origin.lng;
  const eastM = dLng * metersPerDegLngAtLat(origin.lat);
  const southM = -dLat * METERS_PER_DEG_LAT;
  return {
    x: Math.round(eastM * 1000),
    y: Math.round(southM * 1000),
  };
}

/**
 * Converts local CAD world mm into WGS84 { lat, lng, altitude } (meters) for Map3D overlays.
 */
export function worldMmToLatLngAlt(
  pt: Point2D,
  origin: GeoLatLng,
  altitudeM = 0
): GeoLatLngAlt {
  const ll = worldMmToLatLng(pt, origin);
  return { lat: ll.lat, lng: ll.lng, altitude: altitudeM };
}

/**
 * Builds the closed swept-area envelope polygon in Geo coordinates.
 * Downsamples smoothly when frame counts are large for crisp 60fps map rendering.
 */
export function buildGeoSweptEnvelope(
  simulation: SimulationResult,
  origin: GeoLatLng,
  altitudeM = 0.25
): GeoLatLngAlt[] {
  const left = simulation.outerEnvelopeLeft;
  const right = simulation.outerEnvelopeRight;
  if (left.length < 2 || right.length < 2) return [];

  const stride = Math.max(1, Math.floor(left.length / 120));
  const ring: GeoLatLngAlt[] = [];

  for (let i = 0; i < left.length; i += stride) {
    ring.push(worldMmToLatLngAlt(left[i], origin, altitudeM));
  }
  if ((left.length - 1) % stride !== 0) {
    ring.push(worldMmToLatLngAlt(left[left.length - 1], origin, altitudeM));
  }

  for (let i = right.length - 1; i >= 0; i -= stride) {
    ring.push(worldMmToLatLngAlt(right[i], origin, altitudeM));
  }
  if ((right.length - 1) % stride !== 0 && right.length > 0) {
    ring.push(worldMmToLatLngAlt(right[0], origin, altitudeM));
  }

  if (ring.length >= 3) {
    ring.push({ ...ring[0] });
  }
  return ring;
}

/**
 * Converts a vehicle polygon (4 corners) from a SimulationFrame into a closed Geo ring.
 */
export function buildGeoVehicleRing(
  corners: [Point2D, Point2D, Point2D, Point2D],
  origin: GeoLatLng,
  altitudeM = 3.2
): GeoLatLngAlt[] {
  const pts = corners.map((c) => worldMmToLatLngAlt(c, origin, altitudeM));
  return [...pts, { ...pts[0] }];
}

/**
 * Returns realistic extrusion heights (meters) for 3D Earth vehicle footprints.
 */
export function getVehicleExtrusionHeightsM(specs: VehicleSpecs): {
  tractorHeightM: number;
  trailerHeightM: number;
} {
  const style = specs.bodyStyle;
  if (style === 'crane') {
    return { tractorHeightM: 3.6, trailerHeightM: 0 };
  }
  if (specs.vehicleType === 'tractor-trailer') {
    return {
      tractorHeightM: 3.2,
      trailerHeightM: style === 'lowbed' ? 1.45 : 3.7,
    };
  }
  return { tractorHeightM: 3.1, trailerHeightM: 0 };
}

/**
 * Computes the heading in degrees (0 = North, 90 = East) from a CAD frame's tractorAngle
 * (where 0 rad = East, +PI/2 = South).
 */
export function cadAngleToCompassHeadingDeg(tractorAngleRad: number): number {
  const degFromEastClockwise = (tractorAngleRad * 180) / Math.PI;
  const heading = (90 + degFromEastClockwise) % 360;
  return heading < 0 ? heading + 360 : heading;
}

/**
 * Computes the geo centroid of the active frame or waypoints for camera framing.
 */
export function getActiveGeoFocus(
  frame: SimulationFrame | undefined,
  origin: GeoLatLng
): GeoLatLng {
  if (frame) {
    return worldMmToLatLng(frame.tractorRearAxle, origin);
  }
  return { lat: origin.lat, lng: origin.lng };
}

/**
 * Parses a "lat, lng" coordinate string entered by the user.
 */
export function parseLatLngInput(raw: string): GeoLatLng | null {
  const cleaned = raw.trim().replace(/[()]/g, '');
  const parts = cleaned.split(/[,\s]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -85 ||
    lat > 85 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}
