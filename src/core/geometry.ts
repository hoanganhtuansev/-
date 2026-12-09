/**
 * Pure TypeScript Geometry, Clearance & Calibration Engine
 * Zero React or DOM dependencies.
 */
export { detectObstacleCollisions } from '../utils/kinematics';
export {
  BARRIER_STYLE_PRESETS,
  duplicateObstacleWithOffset,
  getPolylineAngleDeg,
  getPolylineCentroid,
  getPolylineLengthMm,
  inferBarrierStyle,
  rotatePolylineAroundCentroid,
  scalePolylineToLength,
  snapPointOrtho45,
} from '../utils/barrierGeometry';
export {
  applyTwoPointCalibrationToBgImage,
  applyTwoPointCalibrationToCadDrawing,
  getBgImageWorldCorners,
  scaleBgImageAroundCenter,
  scaleBgImageToRealWidthMm,
  type CalibrationMeasurement,
} from '../utils/calibration';
export {
  DEFAULT_GEO_ORIGIN,
  buildGeoSweptEnvelope,
  buildGeoVehicleRing,
  cadAngleToCompassHeadingDeg,
  getActiveGeoFocus,
  getVehicleExtrusionHeightsM,
  latLngToWorldMm,
  parseLatLngInput,
  worldMmToLatLng,
  worldMmToLatLngAlt,
  type GeoLatLng,
  type GeoLatLngAlt,
  type GeoSiteOrigin,
} from '../utils/geoProjection';
