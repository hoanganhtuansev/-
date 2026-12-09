import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Map3D,
  useMap,
  useMap3D,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Globe,
  Map as MapIcon,
  PenTool,
  MousePointer,
  Trash2,
  Undo2,
  Redo2,
  Crosshair,
  RotateCw,
  Navigation,
  Search,
  AlertTriangle,
  ZoomIn,
  ZoomOut,
  Maximize2,
  LocateFixed,
} from 'lucide-react';
import {
  DEFAULT_CARGO_SPEC,
  DEFAULT_CRANE_LIFT_CONFIG,
  inferVehicleBodyStyle,
  type CargoPayloadSpec,
  type CraneLiftConfig,
  type LayerVisibility,
  type SimulationResult,
  type VehicleSpecs,
  type Waypoint,
} from '../types/kiseki';
import { assignAutoReverseCusps, resolveAutoGearForNextPoint } from '../utils/kinematics';
import { computeCraneLiftMetrics } from '../core/cranePhysics';
import {
  exportVehicleGlbAssets,
  type ExportedVehicleGlbAssets,
} from '../core/vehicleGlbExporter';
import {
  buildGeoSweptEnvelope,
  buildGeoVehicleRing,
  cadAngleToCompassHeadingDeg,
  getActiveGeoFocus,
  getVehicleExtrusionHeightsM,
  latLngToWorldMm,
  parseLatLngInput,
  worldMmToLatLng,
  worldMmToLatLngAlt,
  type GeoSiteOrigin,
} from '../utils/geoProjection';
import { useAppStore } from '../store/useAppStore';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export type GMapSurfaceMode = 'satellite2d' | 'earth3d';

interface GoogleMapsReviewViewProps {
  specs: VehicleSpecs;
  waypoints: Waypoint[];
  onChangeWaypoints: (next: Waypoint[], recordHistory?: boolean) => void;
  onClearRoute: () => void;
  simulation: SimulationResult;
  currentFrameIndex: number;
  layers: LayerVisibility;
  geoOrigin: GeoSiteOrigin;
  onChangeGeoOrigin: (next: GeoSiteOrigin) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isPlaying: boolean;
  cargo?: CargoPayloadSpec;
  craneLift?: CraneLiftConfig;
}

interface Map2DCameraCommand {
  seq: number;
  action: 'zoomIn' | 'zoomOut' | 'fitRoute' | 'centerVehicle';
}

interface Map3DCameraCommand {
  seq: number;
  tilt?: number;
  headingDelta?: number;
  range?: number;
  rangeFactor?: number;
  recenter?: boolean;
  fitRoute?: boolean;
}

function hasWebGL2Support(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function computeLocalRectCornersWorld(
  originX: number,
  originY: number,
  angleRad: number,
  frontX: number,
  rearX: number,
  halfW: number
): [
  { x: number; y: number },
  { x: number; y: number },
  { x: number; y: number },
  { x: number; y: number },
] {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const toW = (lx: number, ly: number) => ({
    x: originX + lx * cos - ly * sin,
    y: originY + lx * sin + ly * cos,
  });
  return [
    toW(frontX, -halfW),
    toW(frontX, halfW),
    toW(rearX, halfW),
    toW(rearX, -halfW),
  ];
}

/**
 * Imperative Places API (New) PlaceAutocompleteElement wrapper (CF8 compliant).
 */
const SitePlaceSearchBox: React.FC<{
  onSelectLocation: (loc: { lat: number; lng: number; label: string }) => void;
}> = ({ onSelectLocation }) => {
  const placesLibrary = useMapsLibrary('places');
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  useEffect(() => {
    if (!placesLibrary || !containerRef.current) return;
    const container = containerRef.current;
    container.innerHTML = '';

    const autocomplete = new placesLibrary.PlaceAutocompleteElement();
    autocomplete.style.width = '100%';
    container.appendChild(autocomplete);

    const handleSelect = (e: Event) => {
      const selectEvent = e as unknown as {
        placePrediction?: {
          toPlace: () => google.maps.places.Place;
        };
      };
      const prediction = selectEvent.placePrediction;
      if (!prediction) return;
      const place = prediction.toPlace();
      void place
        .fetchFields({
          fields: ['location', 'displayName', 'formattedAddress'],
        })
        .then(() => {
          if (place.location) {
            onSelectRef.current({
              lat: place.location.lat(),
              lng: place.location.lng(),
              label:
                place.displayName ||
                place.formattedAddress ||
                `${place.location.lat().toFixed(5)}, ${place.location.lng().toFixed(5)}`,
            });
          }
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (
            msg.includes('429') ||
            msg.includes('OVER_QUERY_LIMIT') ||
            msg.includes('RESOURCE_EXHAUSTED')
          ) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          console.error('Place details fetch failed:', err);
        });
    };

    autocomplete.addEventListener('gmp-select', handleSelect);
    return () => {
      autocomplete.removeEventListener('gmp-select', handleSelect);
      container.innerHTML = '';
    };
  }, [placesLibrary]);

  return (
    <div
      ref={containerRef}
      className="min-w-[210px] max-w-[290px] rounded overflow-hidden border border-[#E4E4E7] dark:border-[#3F3F46] bg-white shadow-2xs"
    />
  );
};

/**
 * Imperative 2D Satellite Swept-Path, Detailed Vehicle Footprint, BESS & Crane Overlays.
 */
const Map2DSweptPathOverlay: React.FC<{
  specs: VehicleSpecs;
  simulation: SimulationResult;
  currentFrameIndex: number;
  layers: LayerVisibility;
  geoOrigin: GeoSiteOrigin;
  waypoints: Waypoint[];
  followVehicle: boolean;
  cargo: CargoPayloadSpec;
  craneLift: CraneLiftConfig;
  cameraCommand: Map2DCameraCommand | null;
}> = ({
  specs,
  simulation,
  currentFrameIndex,
  layers,
  geoOrigin,
  waypoints,
  followVehicle,
  cargo,
  craneLift,
  cameraCommand,
}) => {
  const map = useMap();
  const overlaysRef = useRef<{
    sweptPoly: google.maps.Polygon | null;
    outerLeft: google.maps.Polyline | null;
    outerRight: google.maps.Polyline | null;
    routeLines: google.maps.Polyline[];
    tireLines: google.maps.Polyline[];
    tractorPoly: google.maps.Polygon | null;
    cabRoofPoly: google.maps.Polygon | null;
    windshieldPoly: google.maps.Polygon | null;
    trailerPoly: google.maps.Polygon | null;
    trailerDeckPoly: google.maps.Polygon | null;
    wheelPolys: google.maps.Polygon[];
    bessCargoPoly: google.maps.Polygon | null;
    craneRadiusCircle: google.maps.Circle | null;
    craneBoomLine: google.maps.Polyline | null;
    lastViolation: boolean | null;
  }>({
    sweptPoly: null,
    outerLeft: null,
    outerRight: null,
    routeLines: [],
    tireLines: [],
    tractorPoly: null,
    cabRoofPoly: null,
    windshieldPoly: null,
    trailerPoly: null,
    trailerDeckPoly: null,
    wheelPolys: [],
    bessCargoPoly: null,
    craneRadiusCircle: null,
    craneBoomLine: null,
    lastViolation: null,
  });

  const latestRef = useRef({ simulation, currentFrameIndex, geoOrigin, waypoints });
  latestRef.current = { simulation, currentFrameIndex, geoOrigin, waypoints };
  const lastCmdSeqRef = useRef<number>(0);

  const clearAll = useCallback(() => {
    const o = overlaysRef.current;
    o.sweptPoly?.setMap(null);
    o.outerLeft?.setMap(null);
    o.outerRight?.setMap(null);
    o.tractorPoly?.setMap(null);
    o.cabRoofPoly?.setMap(null);
    o.windshieldPoly?.setMap(null);
    o.trailerPoly?.setMap(null);
    o.trailerDeckPoly?.setMap(null);
    o.wheelPolys.forEach((p) => p.setMap(null));
    o.bessCargoPoly?.setMap(null);
    o.craneRadiusCircle?.setMap(null);
    o.craneBoomLine?.setMap(null);
    o.routeLines.forEach((p) => p.setMap(null));
    o.tireLines.forEach((p) => p.setMap(null));
    o.sweptPoly = null;
    o.outerLeft = null;
    o.outerRight = null;
    o.tractorPoly = null;
    o.cabRoofPoly = null;
    o.windshieldPoly = null;
    o.trailerPoly = null;
    o.trailerDeckPoly = null;
    o.wheelPolys = [];
    o.bessCargoPoly = null;
    o.craneRadiusCircle = null;
    o.craneBoomLine = null;
    o.routeLines = [];
    o.tireLines = [];
    o.lastViolation = null;
  }, []);

  // Re-pan when site origin explicitly changes
  useEffect(() => {
    if (!map) return;
    map.panTo({ lat: geoOrigin.lat, lng: geoOrigin.lng });
  }, [map, geoOrigin.lat, geoOrigin.lng]);

  // Execute one-shot 2D Map zoom/fit/center commands cleanly (never locks user pan/zoom)
  useEffect(() => {
    if (!map || !cameraCommand || cameraCommand.seq === lastCmdSeqRef.current) return;
    lastCmdSeqRef.current = cameraCommand.seq;
    const { simulation: sim, currentFrameIndex: idx, geoOrigin: origin, waypoints: wps } = latestRef.current;

    if (cameraCommand.action === 'zoomIn') {
      const z = map.getZoom() ?? 19;
      map.setZoom(Math.min(22, z + 1));
    } else if (cameraCommand.action === 'zoomOut') {
      const z = map.getZoom() ?? 19;
      map.setZoom(Math.max(12, z - 1));
    } else if (cameraCommand.action === 'centerVehicle') {
      const frame = sim.frames[idx] ?? sim.frames[0];
      const focus = getActiveGeoFocus(frame, origin);
      map.panTo(focus);
      if ((map.getZoom() ?? 18) < 19) map.setZoom(20);
    } else if (cameraCommand.action === 'fitRoute') {
      const bounds = new google.maps.LatLngBounds();
      let count = 0;
      for (const wp of wps) {
        bounds.extend(worldMmToLatLng(wp, origin));
        count++;
      }
      const stride = Math.max(1, Math.floor(sim.outerEnvelopeLeft.length / 40));
      for (let i = 0; i < sim.outerEnvelopeLeft.length; i += stride) {
        bounds.extend(worldMmToLatLng(sim.outerEnvelopeLeft[i], origin));
        count++;
      }
      if (count >= 2) {
        map.fitBounds(bounds, 70);
      } else {
        map.panTo({ lat: origin.lat, lng: origin.lng });
        map.setZoom(19);
      }
    }
  }, [map, cameraCommand]);

  // Static swept path geometry (envelope, outer border, tire tracks, waypoints)
  useEffect(() => {
    if (!map) return;
    const o = overlaysRef.current;

    o.sweptPoly?.setMap(null);
    o.outerLeft?.setMap(null);
    o.outerRight?.setMap(null);
    o.routeLines.forEach((p) => p.setMap(null));
    o.tireLines.forEach((p) => p.setMap(null));
    o.sweptPoly = null;
    o.outerLeft = null;
    o.outerRight = null;
    o.routeLines = [];
    o.tireLines = [];

    if (simulation.frames.length < 2) return;

    if (layers.sweptArea) {
      const envRing = buildGeoSweptEnvelope(simulation, geoOrigin, 0).map((p) => ({
        lat: p.lat,
        lng: p.lng,
      }));
      if (envRing.length >= 3) {
        o.sweptPoly = new google.maps.Polygon({
          map,
          paths: envRing,
          fillColor: '#2563eb',
          fillOpacity: 0.24,
          strokeColor: '#1d4ed8',
          strokeOpacity: 0.72,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 10,
        });
      }
    }

    if (layers.outerBody && simulation.outerEnvelopeLeft.length >= 2) {
      const stride = Math.max(1, Math.floor(simulation.outerEnvelopeLeft.length / 130));
      const leftPath = simulation.outerEnvelopeLeft
        .filter((_, idx) => idx % stride === 0 || idx === simulation.outerEnvelopeLeft.length - 1)
        .map((p) => worldMmToLatLng(p, geoOrigin));
      const rightPath = simulation.outerEnvelopeRight
        .filter((_, idx) => idx % stride === 0 || idx === simulation.outerEnvelopeRight.length - 1)
        .map((p) => worldMmToLatLng(p, geoOrigin));

      o.outerLeft = new google.maps.Polyline({
        map,
        path: leftPath,
        strokeColor: '#ef4444',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        clickable: false,
        zIndex: 12,
      });
      o.outerRight = new google.maps.Polyline({
        map,
        path: rightPath,
        strokeColor: '#ef4444',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        clickable: false,
        zIndex: 12,
      });
    }

    if (layers.tireTracks) {
      const trackSets = [
        simulation.tractorRearLeftTireTrack,
        simulation.tractorRearRightTireTrack,
        simulation.trailerRearLeftTireTrack,
        simulation.trailerRearRightTireTrack,
      ];
      for (const pts of trackSets) {
        if (pts.length < 2) continue;
        const stride = Math.max(1, Math.floor(pts.length / 100));
        const geoPts = pts
          .filter((_, idx) => idx % stride === 0 || idx === pts.length - 1)
          .map((p) => worldMmToLatLng(p, geoOrigin));
        o.tireLines.push(
          new google.maps.Polyline({
            map,
            path: geoPts,
            strokeColor: '#f59e0b',
            strokeOpacity: 0.7,
            strokeWeight: 1.5,
            clickable: false,
            zIndex: 11,
          })
        );
      }
    }

    if (waypoints.length >= 2) {
      for (let i = 1; i < waypoints.length; i++) {
        const a = worldMmToLatLng(waypoints[i - 1], geoOrigin);
        const b = worldMmToLatLng(waypoints[i], geoOrigin);
        const isRev = Boolean(waypoints[i].reverse);
        o.routeLines.push(
          new google.maps.Polyline({
            map,
            path: [a, b],
            strokeColor: isRev ? '#f97316' : '#10b981',
            strokeOpacity: 0.95,
            strokeWeight: 3,
            clickable: false,
            zIndex: 15,
          })
        );
      }
    }
  }, [map, simulation, layers, geoOrigin.lat, geoOrigin.lng, waypoints]);

  // Update detailed animated vehicle footprint, BESS cargo block & crane working radius
  useEffect(() => {
    if (!map) return;
    const o = overlaysRef.current;
    const frame = simulation.frames[currentFrameIndex] ?? simulation.frames[0];

    if (!frame) {
      o.tractorPoly?.setMap(null);
      o.cabRoofPoly?.setMap(null);
      o.windshieldPoly?.setMap(null);
      o.trailerPoly?.setMap(null);
      o.trailerDeckPoly?.setMap(null);
      o.wheelPolys.forEach((p) => p.setMap(null));
      o.bessCargoPoly?.setMap(null);
      o.craneRadiusCircle?.setMap(null);
      o.craneBoomLine?.setMap(null);
      o.tractorPoly = null;
      o.cabRoofPoly = null;
      o.windshieldPoly = null;
      o.trailerPoly = null;
      o.trailerDeckPoly = null;
      o.wheelPolys = [];
      o.bessCargoPoly = null;
      o.craneRadiusCircle = null;
      o.craneBoomLine = null;
      return;
    }

    const style = inferVehicleBodyStyle(specs);
    const tractorPath = frame.tractorPoly.corners.map((c) => worldMmToLatLng(c, geoOrigin));
    const isViolation = frame.turnRadiusViolation || frame.jackknifeViolation;
    const tractorFill = isViolation
      ? '#dc2626'
      : style === 'crane'
      ? '#eab308'
      : style === 'lowbed' || style === 'container'
      ? '#1d4ed8'
      : '#2563eb';

    if (!o.tractorPoly) {
      o.tractorPoly = new google.maps.Polygon({
        map,
        paths: tractorPath,
        fillColor: tractorFill,
        fillOpacity: 0.88,
        strokeColor: '#0f172a',
        strokeOpacity: 0.95,
        strokeWeight: 1.5,
        clickable: false,
        zIndex: 30,
      });
    } else {
      o.tractorPoly.setPath(tractorPath);
      if (o.lastViolation !== isViolation) {
        o.tractorPoly.setOptions({ fillColor: tractorFill });
      }
    }

    // Realistic top-down cab roof + panoramic dark tinted windshield glass
    const frontX = specs.tractorWheelbase + specs.tractorFrontOverhang;
    const cabRearX = Math.max(
      -specs.tractorRearOverhang + 400,
      frontX - Math.min(2500, specs.tractorWheelbase * 0.65)
    );
    const cabHalfW = specs.tractorWidth * 0.44;
    const cabRoofGeo = computeLocalRectCornersWorld(
      frame.tractorRearAxle.x,
      frame.tractorRearAxle.y,
      frame.tractorAngle,
      frontX - 180,
      cabRearX,
      cabHalfW
    ).map((c) => worldMmToLatLng(c, geoOrigin));
    if (!o.cabRoofPoly) {
      o.cabRoofPoly = new google.maps.Polygon({
        map,
        paths: cabRoofGeo,
        fillColor: style === 'crane' ? '#facc15' : '#f8fafc',
        fillOpacity: 0.92,
        strokeColor: '#334155',
        strokeOpacity: 0.8,
        strokeWeight: 1,
        clickable: false,
        zIndex: 32,
      });
    } else {
      o.cabRoofPoly.setPath(cabRoofGeo);
    }

    const windGeo = computeLocalRectCornersWorld(
      frame.tractorRearAxle.x,
      frame.tractorRearAxle.y,
      frame.tractorAngle,
      frontX - 240,
      frontX - 780,
      cabHalfW * 0.88
    ).map((c) => worldMmToLatLng(c, geoOrigin));
    if (!o.windshieldPoly) {
      o.windshieldPoly = new google.maps.Polygon({
        map,
        paths: windGeo,
        fillColor: '#0f172a',
        fillOpacity: 0.9,
        strokeColor: '#38bdf8',
        strokeOpacity: 0.7,
        strokeWeight: 1,
        clickable: false,
        zIndex: 34,
      });
    } else {
      o.windshieldPoly.setPath(windGeo);
    }

    // Trailer footprint + inner deck detail
    if (frame.trailerPoly) {
      const trailerPath = frame.trailerPoly.corners.map((c) => worldMmToLatLng(c, geoOrigin));
      const trailerFill = isViolation
        ? '#ef4444'
        : style === 'lowbed'
        ? '#991b1b'
        : style === 'container'
        ? '#1e3a5f'
        : '#334155';
      if (!o.trailerPoly) {
        o.trailerPoly = new google.maps.Polygon({
          map,
          paths: trailerPath,
          fillColor: trailerFill,
          fillOpacity: 0.88,
          strokeColor: '#f8fafc',
          strokeOpacity: 0.95,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 28,
        });
      } else {
        o.trailerPoly.setPath(trailerPath);
        if (o.lastViolation !== isViolation) {
          o.trailerPoly.setOptions({ fillColor: trailerFill });
        }
      }

      const deckGeo = computeLocalRectCornersWorld(
        frame.kingpin.x,
        frame.kingpin.y,
        frame.trailerAngle,
        specs.trailerFrontOverhang - 400,
        specs.trailerFrontOverhang - specs.trailerLength + 300,
        specs.trailerWidth * 0.42
      ).map((c) => worldMmToLatLng(c, geoOrigin));
      if (!o.trailerDeckPoly) {
        o.trailerDeckPoly = new google.maps.Polygon({
          map,
          paths: deckGeo,
          fillColor: '#475569',
          fillOpacity: 0.65,
          strokeColor: '#94a3b8',
          strokeOpacity: 0.65,
          strokeWeight: 1,
          clickable: false,
          zIndex: 29,
        });
      } else {
        o.trailerDeckPoly.setPath(deckGeo);
      }
    } else {
      if (o.trailerPoly) {
        o.trailerPoly.setMap(null);
        o.trailerPoly = null;
      }
      if (o.trailerDeckPoly) {
        o.trailerDeckPoly.setMap(null);
        o.trailerDeckPoly = null;
      }
    }

    // Axle wheel blocks (dark rubber tires on left/right sides)
    const wheelRects: Array<Array<{ lat: number; lng: number }>> = [];
    const halfTW = specs.tractorWidth / 2;
    for (const axX of [specs.tractorWheelbase, 0]) {
      for (const side of [-1, 1]) {
        const yCenter = side * (halfTW - 180);
        const cos = Math.cos(frame.tractorAngle);
        const sin = Math.sin(frame.tractorAngle);
        const toW = (lx: number, ly: number) => ({
          x: frame.tractorRearAxle.x + lx * cos - ly * sin,
          y: frame.tractorRearAxle.y + lx * sin + ly * cos,
        });
        wheelRects.push(
          [
            toW(axX + 520, yCenter - 190),
            toW(axX + 520, yCenter + 190),
            toW(axX - 520, yCenter + 190),
            toW(axX - 520, yCenter - 190),
          ].map((c) => worldMmToLatLng(c, geoOrigin))
        );
      }
    }
    if (frame.trailerPoly) {
      const halfTrW = specs.trailerWidth / 2;
      const axleCount = Math.min(4, Math.max(1, specs.trailerAxleCount || 2));
      const baseX = -specs.kingpinToRear;
      const spacing = 1280;
      const cos = Math.cos(frame.trailerAngle);
      const sin = Math.sin(frame.trailerAngle);
      const toW = (lx: number, ly: number) => ({
        x: frame.kingpin.x + lx * cos - ly * sin,
        y: frame.kingpin.y + lx * sin + ly * cos,
      });
      for (let a = 0; a < axleCount; a++) {
        const axX = baseX + (a - (axleCount - 1) / 2) * spacing;
        for (const side of [-1, 1]) {
          const yCenter = side * (halfTrW - 180);
          wheelRects.push(
            [
              toW(axX + 480, yCenter - 180),
              toW(axX + 480, yCenter + 180),
              toW(axX - 480, yCenter + 180),
              toW(axX - 480, yCenter - 180),
            ].map((c) => worldMmToLatLng(c, geoOrigin))
          );
        }
      }
    }
    while (o.wheelPolys.length > wheelRects.length) {
      o.wheelPolys.pop()?.setMap(null);
    }
    for (let i = 0; i < wheelRects.length; i++) {
      if (!o.wheelPolys[i]) {
        o.wheelPolys[i] = new google.maps.Polygon({
          map,
          paths: wheelRects[i],
          fillColor: '#09090b',
          fillOpacity: 0.95,
          strokeColor: '#3f3f46',
          strokeOpacity: 0.9,
          strokeWeight: 1,
          clickable: false,
          zIndex: 31,
        });
      } else {
        o.wheelPolys[i].setPath(wheelRects[i]);
      }
    }

    // BESS / Cabinet Cargo footprint on trailer/truck
    if (cargo.enabled && style !== 'crane') {
      const halfL = cargo.lengthMm / 2;
      const halfW = cargo.widthMm / 2;
      let cargoCornersWorld: Array<{ x: number; y: number }> | null = null;
      if (frame.trailerPoly) {
        const deckCenterLocalX = specs.trailerFrontOverhang - specs.trailerLength / 2;
        cargoCornersWorld = computeLocalRectCornersWorld(
          frame.kingpin.x,
          frame.kingpin.y,
          frame.trailerAngle,
          deckCenterLocalX + halfL,
          deckCenterLocalX - halfL,
          halfW
        );
      } else if (specs.vehicleType === 'rigid') {
        const centerX = specs.tractorWheelbase * 0.25;
        cargoCornersWorld = computeLocalRectCornersWorld(
          frame.tractorRearAxle.x,
          frame.tractorRearAxle.y,
          frame.tractorAngle,
          centerX + halfL,
          centerX - halfL,
          halfW
        );
      }
      if (cargoCornersWorld) {
        const cargoGeo = cargoCornersWorld.map((c) => worldMmToLatLng(c, geoOrigin));
        if (!o.bessCargoPoly) {
          o.bessCargoPoly = new google.maps.Polygon({
            map,
            paths: cargoGeo,
            fillColor: '#0ea5e9',
            fillOpacity: 0.85,
            strokeColor: '#facc15',
            strokeOpacity: 1,
            strokeWeight: 2,
            clickable: false,
            zIndex: 33,
          });
        } else {
          o.bessCargoPoly.setPath(cargoGeo);
        }
      }
    } else if (o.bessCargoPoly) {
      o.bessCargoPoly.setMap(null);
      o.bessCargoPoly = null;
    }

    // Crane Working Radius Circle & Slewed Boom Projection Line
    if (style === 'crane' && craneLift.workMode) {
      const metrics = computeCraneLiftMetrics(craneLift, cargo, specs);
      const pivotWorld = {
        x: frame.tractorRearAxle.x + Math.cos(frame.tractorAngle) * (specs.tractorWheelbase * 0.36),
        y: frame.tractorRearAxle.y + Math.sin(frame.tractorAngle) * (specs.tractorWheelbase * 0.36),
      };
      const pivotGeo = worldMmToLatLng(pivotWorld, geoOrigin);
      const slewTotal = frame.tractorAngle + (craneLift.slewAngleDeg * Math.PI) / 180;
      const tipWorld = {
        x: pivotWorld.x + Math.cos(slewTotal) * metrics.workingRadiusM * 1000,
        y: pivotWorld.y + Math.sin(slewTotal) * metrics.workingRadiusM * 1000,
      };
      const tipGeo = worldMmToLatLng(tipWorld, geoOrigin);
      const ringColor =
        !metrics.isSafe ? '#ef4444' : metrics.utilizationPct >= 80 ? '#f59e0b' : '#2563eb';

      if (!o.craneRadiusCircle) {
        o.craneRadiusCircle = new google.maps.Circle({
          map,
          center: pivotGeo,
          radius: metrics.workingRadiusM,
          fillColor: ringColor,
          fillOpacity: 0.1,
          strokeColor: ringColor,
          strokeOpacity: 0.85,
          strokeWeight: 2,
          clickable: false,
          zIndex: 25,
        });
      } else {
        o.craneRadiusCircle.setCenter(pivotGeo);
        o.craneRadiusCircle.setRadius(metrics.workingRadiusM);
        o.craneRadiusCircle.setOptions({ fillColor: ringColor, strokeColor: ringColor });
      }

      if (!o.craneBoomLine) {
        o.craneBoomLine = new google.maps.Polyline({
          map,
          path: [pivotGeo, tipGeo],
          strokeColor: '#eab308',
          strokeOpacity: 1,
          strokeWeight: 4,
          clickable: false,
          zIndex: 36,
        });
      } else {
        o.craneBoomLine.setPath([pivotGeo, tipGeo]);
      }
    } else {
      if (o.craneRadiusCircle) {
        o.craneRadiusCircle.setMap(null);
        o.craneRadiusCircle = null;
      }
      if (o.craneBoomLine) {
        o.craneBoomLine.setMap(null);
        o.craneBoomLine = null;
      }
    }

    o.lastViolation = isViolation;

    if (followVehicle) {
      const focus = getActiveGeoFocus(frame, geoOrigin);
      map.panTo(focus);
    }
  }, [
    map,
    specs,
    simulation,
    currentFrameIndex,
    geoOrigin.lat,
    geoOrigin.lng,
    followVehicle,
    cargo,
    craneLift,
  ]);

  useEffect(() => {
    return () => clearAll();
  }, [clearAll]);

  return null;
};

/**
 * Photorealistic Google Earth 3D (`Map3D`) Swept-Path & 3D `.glb` Vehicle Overlay.
 * - Exports our detailed Three.js vehicle rig (cab, wheels, gooseneck, BESS cargo, crane boom/outriggers)
 *   to core glTF 2.0 `.glb` assets rendered natively via `Model3DElement`.
 * - Falls back automatically to extruded `Polygon3DElement` if `Model3DElement` is unavailable.
 * - Camera commands execute strictly once per seq (never fights user drag/zoom).
 */
const Map3DSweptPathOverlay: React.FC<{
  specs: VehicleSpecs;
  simulation: SimulationResult;
  currentFrameIndex: number;
  layers: LayerVisibility;
  geoOrigin: GeoSiteOrigin;
  waypoints: Waypoint[];
  drawMode: boolean;
  onClickEarthSurface: (latLng: { lat: number; lng: number }) => void;
  followVehicle: boolean;
  isPlaying: boolean;
  cargo: CargoPayloadSpec;
  craneLift: CraneLiftConfig;
  cameraCommand: Map3DCameraCommand | null;
}> = ({
  specs,
  simulation,
  currentFrameIndex,
  layers,
  geoOrigin,
  waypoints,
  drawMode,
  onClickEarthSurface,
  followVehicle,
  isPlaying,
  cargo,
  craneLift,
  cameraCommand,
}) => {
  const map3d = useMap3D();
  const maps3dLib = useMapsLibrary('maps3d');
  const onClickRef = useRef(onClickEarthSurface);
  onClickRef.current = onClickEarthSurface;
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  const latestRef = useRef({ simulation, currentFrameIndex, geoOrigin, waypoints });
  latestRef.current = { simulation, currentFrameIndex, geoOrigin, waypoints };
  const lastCmdSeqRef = useRef<number>(0);
  const last3DUpdateTsRef = useRef<number>(0);
  const lastViolationRef = useRef<boolean | null>(null);

  const [glbAssets, setGlbAssets] = useState<ExportedVehicleGlbAssets | null>(null);
  const [glbFailed, setGlbFailed] = useState(false);

  const staticElementsRef = useRef<HTMLElement[]>([]);
  const modelElementsRef = useRef<{
    tractor: HTMLElement | null;
    trailer: HTMLElement | null;
    tractorSrc: string | null;
    trailerSrc: string | null;
    craneRadiusRing: HTMLElement | null;
  }>({
    tractor: null,
    trailer: null,
    tractorSrc: null,
    trailerSrc: null,
    craneRadiusRing: null,
  });
  const fallbackElementsRef = useRef<{
    tractor: HTMLElement | null;
    trailer: HTMLElement | null;
    bess: HTMLElement | null;
  }>({ tractor: null, trailer: null, bess: null });

  // Build photorealistic core glTF 2.0 .glb models whenever vehicle/cargo/crane configuration changes
  useEffect(() => {
    let cancelled = false;
    let currentAssets: ExportedVehicleGlbAssets | null = null;
    const timer = window.setTimeout(() => {
      void exportVehicleGlbAssets(specs, cargo, craneLift)
        .then((assets) => {
          if (cancelled) {
            assets.dispose();
            return;
          }
          currentAssets = assets;
          setGlbFailed(false);
          setGlbAssets((prev) => {
            prev?.dispose();
            return assets;
          });
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            console.warn('3D GLB export unavailable, falling back to extruded footprint:', err);
            setGlbFailed(true);
          }
        });
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (currentAssets) {
        currentAssets.dispose();
      }
    };
  }, [specs, cargo, craneLift]);

  // Place waypoints on Photorealistic 3D Earth surface
  useEffect(() => {
    if (!map3d) return;
    const handleClick = (ev: Event) => {
      if (!drawModeRef.current) return;
      const locEv = ev as unknown as {
        position?: { lat?: number | (() => number); lng?: number | (() => number) };
      };
      const pos = locEv.position;
      if (!pos) return;
      const lat = typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
      const lng = typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        onClickRef.current({ lat, lng });
      }
    };
    map3d.addEventListener('gmp-click', handleClick);
    return () => {
      map3d.removeEventListener('gmp-click', handleClick);
    };
  }, [map3d]);

  // Recenter camera ONLY when geoOrigin lat/lng changes
  useEffect(() => {
    if (!map3d) return;
    const el = map3d as unknown as {
      center?: { lat: number; lng: number; altitude: number };
      range?: number;
      tilt?: number;
    };
    el.center = { lat: geoOrigin.lat, lng: geoOrigin.lng, altitude: 0 };
    el.range = 125;
    el.tilt = 52;
  }, [map3d, geoOrigin.lat, geoOrigin.lng]);

  // Execute explicit camera commands STRICTLY ONCE per command seq (fixes zoom/pan lockup!)
  useEffect(() => {
    if (!map3d || !cameraCommand || cameraCommand.seq === lastCmdSeqRef.current) return;
    lastCmdSeqRef.current = cameraCommand.seq;
    const el = map3d as unknown as {
      center?: { lat: number; lng: number; altitude: number };
      tilt?: number;
      heading?: number;
      range?: number;
    };
    const { simulation: sim, currentFrameIndex: idx, geoOrigin: origin, waypoints: wps } =
      latestRef.current;

    if (cameraCommand.fitRoute) {
      if (wps.length >= 2) {
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const w of wps) {
          if (w.x < minX) minX = w.x;
          if (w.x > maxX) maxX = w.x;
          if (w.y < minY) minY = w.y;
          if (w.y > maxY) maxY = w.y;
        }
        const midGeo = worldMmToLatLng({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, origin);
        const spanM = Math.max(25, Math.hypot(maxX - minX, maxY - minY) / 1000);
        el.center = { lat: midGeo.lat, lng: midGeo.lng, altitude: 0 };
        el.range = Math.max(70, Math.min(900, spanM * 2.1));
      } else {
        el.center = { lat: origin.lat, lng: origin.lng, altitude: 0 };
        el.range = 120;
      }
    } else if (cameraCommand.recenter) {
      const frame = sim.frames[idx] ?? sim.frames[0];
      const focus = getActiveGeoFocus(frame, origin);
      el.center = { lat: focus.lat, lng: focus.lng, altitude: 0 };
      if (cameraCommand.range !== undefined) el.range = cameraCommand.range;
    }

    if (cameraCommand.tilt !== undefined) {
      el.tilt = cameraCommand.tilt;
    }
    if (cameraCommand.headingDelta !== undefined) {
      el.heading = ((el.heading ?? 0) + cameraCommand.headingDelta + 360) % 360;
    }
    if (cameraCommand.rangeFactor !== undefined) {
      const currentRange = el.range ?? 130;
      el.range = Math.max(25, Math.min(1800, currentRange * cameraCommand.rangeFactor));
    } else if (cameraCommand.range !== undefined && !cameraCommand.recenter) {
      el.range = cameraCommand.range;
    }
  }, [map3d, cameraCommand]);

  // Build static 3D swept envelope + merged route path (low-overhead, no occlusion depth peeling)
  useEffect(() => {
    if (!map3d || !maps3dLib) return;

    for (const node of staticElementsRef.current) {
      if (node.parentNode) node.parentNode.removeChild(node);
    }
    staticElementsRef.current = [];

    const { Polygon3DElement, Polyline3DElement, AltitudeMode } = maps3dLib;
    const created: HTMLElement[] = [];

    if (layers.sweptArea && simulation.frames.length >= 2) {
      const envRing = buildGeoSweptEnvelope(simulation, geoOrigin, 0.25);
      if (envRing.length >= 4) {
        const poly = new Polygon3DElement({
          altitudeMode: AltitudeMode.CLAMP_TO_GROUND,
          fillColor: 'rgba(37, 99, 235, 0.34)',
          strokeColor: '#ef4444',
          strokeWidth: 2.5,
          extruded: false,
          drawsOccludedSegments: false,
        });
        poly.path = envRing;
        map3d.appendChild(poly);
        created.push(poly);
      }
    }

    // Group contiguous forward/reverse route segments into minimal Polyline3DElement nodes
    if (waypoints.length >= 2) {
      let runStart = 0;
      let runRev = Boolean(waypoints[1].reverse);
      const flushRun = (startIdx: number, endIdx: number, isRev: boolean) => {
        const pts = waypoints
          .slice(startIdx, endIdx + 1)
          .map((w) => worldMmToLatLngAlt(w, geoOrigin, 0.35));
        if (pts.length < 2) return;
        const line = new Polyline3DElement({
          altitudeMode: AltitudeMode.CLAMP_TO_GROUND,
          strokeColor: isRev ? '#f97316' : '#10b981',
          strokeWidth: 4.5,
          drawsOccludedSegments: false,
        });
        line.path = pts;
        map3d.appendChild(line);
        created.push(line);
      };
      for (let i = 2; i < waypoints.length; i++) {
        const rev = Boolean(waypoints[i].reverse);
        if (rev !== runRev) {
          flushRun(runStart, i - 1, runRev);
          runStart = i - 1;
          runRev = rev;
        }
      }
      flushRun(runStart, waypoints.length - 1, runRev);
    }

    if (layers.tireTracks && simulation.frames.length >= 2) {
      const trackSets = [
        simulation.tractorRearLeftTireTrack,
        simulation.tractorRearRightTireTrack,
        simulation.trailerRearLeftTireTrack,
        simulation.trailerRearRightTireTrack,
      ];
      for (const pts of trackSets) {
        if (pts.length < 2) continue;
        const stride = Math.max(1, Math.floor(pts.length / 55));
        const geoPts = pts
          .filter((_, idx) => idx % stride === 0 || idx === pts.length - 1)
          .map((p) => worldMmToLatLngAlt(p, geoOrigin, 0.15));
        const line = new Polyline3DElement({
          altitudeMode: AltitudeMode.CLAMP_TO_GROUND,
          strokeColor: 'rgba(245, 158, 11, 0.8)',
          strokeWidth: 2,
          drawsOccludedSegments: false,
        });
        line.path = geoPts;
        map3d.appendChild(line);
        created.push(line);
      }
    }

    staticElementsRef.current = created;
  }, [map3d, maps3dLib, simulation, layers, geoOrigin.lat, geoOrigin.lng, waypoints]);

  // Live update for Photorealistic 3D `.glb` Tractor, Articulated Trailer & Crane/BESS (with Polygon fallback)
  useEffect(() => {
    if (!map3d || !maps3dLib) return;

    const Model3DCtor = (
      maps3dLib as unknown as {
        Model3DElement?: new (opts: Record<string, unknown>) => HTMLElement & {
          src?: string;
          position?: { lat: number; lng: number; altitude: number };
          orientation?: { heading: number; tilt: number; roll: number };
          scale?: number;
          altitudeMode?: string;
        };
      }
    ).Model3DElement;

    const useGlbModels = Boolean(Model3DCtor && glbAssets && !glbFailed);

    // Smooth throttle during playback (~55ms for Model3DElement, ~140ms for Polygon fallback)
    const now = performance.now();
    const minInterval = useGlbModels ? 55 : 140;
    if (isPlaying && now - last3DUpdateTsRef.current < minInterval) {
      return;
    }
    last3DUpdateTsRef.current = now;

    const { Polygon3DElement, AltitudeMode } = maps3dLib;
    const frame = simulation.frames[currentFrameIndex] ?? simulation.frames[0];
    const mod = modelElementsRef.current;
    const fb = fallbackElementsRef.current;

    const clearFallback = () => {
      if (fb.tractor?.parentNode) fb.tractor.parentNode.removeChild(fb.tractor);
      if (fb.trailer?.parentNode) fb.trailer.parentNode.removeChild(fb.trailer);
      if (fb.bess?.parentNode) fb.bess.parentNode.removeChild(fb.bess);
      fb.tractor = null;
      fb.trailer = null;
      fb.bess = null;
    };

    const clearModels = () => {
      if (mod.tractor?.parentNode) mod.tractor.parentNode.removeChild(mod.tractor);
      if (mod.trailer?.parentNode) mod.trailer.parentNode.removeChild(mod.trailer);
      if (mod.craneRadiusRing?.parentNode) {
        mod.craneRadiusRing.parentNode.removeChild(mod.craneRadiusRing);
      }
      mod.tractor = null;
      mod.trailer = null;
      mod.tractorSrc = null;
      mod.trailerSrc = null;
      mod.craneRadiusRing = null;
    };

    if (!frame) {
      clearModels();
      clearFallback();
      return;
    }

    const style = inferVehicleBodyStyle(specs);

    if (useGlbModels && Model3DCtor && glbAssets) {
      clearFallback();

      const meshAltMode =
        (AltitudeMode as unknown as { RELATIVE_TO_MESH?: string }).RELATIVE_TO_MESH ??
        AltitudeMode.CLAMP_TO_GROUND;
      const tractorPos = worldMmToLatLngAlt(frame.tractorRearAxle, geoOrigin, 0.05);
      const tractorOri = {
        heading: cadAngleToCompassHeadingDeg(frame.tractorAngle),
        tilt: 0,
        roll: 0,
      };

      if (!mod.tractor || mod.tractorSrc !== glbAssets.tractorUrl) {
        if (mod.tractor?.parentNode) mod.tractor.parentNode.removeChild(mod.tractor);
        const modelEl = new Model3DCtor({
          src: glbAssets.tractorUrl,
          position: tractorPos,
          orientation: tractorOri,
          scale: 1,
          altitudeMode: meshAltMode,
        });
        map3d.appendChild(modelEl);
        mod.tractor = modelEl;
        mod.tractorSrc = glbAssets.tractorUrl;
      } else {
        const modelEl = mod.tractor as HTMLElement & {
          position?: { lat: number; lng: number; altitude: number };
          orientation?: { heading: number; tilt: number; roll: number };
        };
        modelEl.position = tractorPos;
        modelEl.orientation = tractorOri;
      }

      if (frame.trailerPoly && glbAssets.trailerUrl) {
        const trailerPos = worldMmToLatLngAlt(frame.kingpin, geoOrigin, 0.05);
        const trailerOri = {
          heading: cadAngleToCompassHeadingDeg(frame.trailerAngle),
          tilt: 0,
          roll: 0,
        };
        if (!mod.trailer || mod.trailerSrc !== glbAssets.trailerUrl) {
          if (mod.trailer?.parentNode) mod.trailer.parentNode.removeChild(mod.trailer);
          const modelEl = new Model3DCtor({
            src: glbAssets.trailerUrl,
            position: trailerPos,
            orientation: trailerOri,
            scale: 1,
            altitudeMode: meshAltMode,
          });
          map3d.appendChild(modelEl);
          mod.trailer = modelEl;
          mod.trailerSrc = glbAssets.trailerUrl;
        } else {
          const modelEl = mod.trailer as HTMLElement & {
            position?: { lat: number; lng: number; altitude: number };
            orientation?: { heading: number; tilt: number; roll: number };
          };
          modelEl.position = trailerPos;
          modelEl.orientation = trailerOri;
        }
      } else if (mod.trailer) {
        if (mod.trailer.parentNode) mod.trailer.parentNode.removeChild(mod.trailer);
        mod.trailer = null;
        mod.trailerSrc = null;
      }

      // Ground-clamped crane working radius ring on Earth 3D
      if (style === 'crane' && craneLift.workMode) {
        const metrics = computeCraneLiftMetrics(craneLift, cargo, specs);
        const pivotWorld = {
          x: frame.tractorRearAxle.x + Math.cos(frame.tractorAngle) * (specs.tractorWheelbase * 0.36),
          y: frame.tractorRearAxle.y + Math.sin(frame.tractorAngle) * (specs.tractorWheelbase * 0.36),
        };
        const radiusMm = metrics.workingRadiusM * 1000;
        const ringPts = [];
        for (let i = 0; i <= 36; i++) {
          const a = (i / 36) * Math.PI * 2;
          ringPts.push(
            worldMmToLatLngAlt(
              {
                x: pivotWorld.x + Math.cos(a) * radiusMm,
                y: pivotWorld.y + Math.sin(a) * radiusMm,
              },
              geoOrigin,
              0.2
            )
          );
        }
        const ringStroke = !metrics.isSafe
          ? '#ef4444'
          : metrics.utilizationPct >= 80
          ? '#f59e0b'
          : '#38bdf8';
        if (!mod.craneRadiusRing) {
          const ring = new Polygon3DElement({
            altitudeMode: AltitudeMode.CLAMP_TO_GROUND,
            fillColor: 'rgba(56, 189, 248, 0.12)',
            strokeColor: ringStroke,
            strokeWidth: 2.5,
            extruded: false,
            drawsOccludedSegments: false,
          });
          ring.path = ringPts;
          map3d.appendChild(ring);
          mod.craneRadiusRing = ring;
        } else {
          const ring = mod.craneRadiusRing as google.maps.maps3d.Polygon3DElement;
          ring.path = ringPts;
          ring.strokeColor = ringStroke;
        }
      } else if (mod.craneRadiusRing) {
        if (mod.craneRadiusRing.parentNode) {
          mod.craneRadiusRing.parentNode.removeChild(mod.craneRadiusRing);
        }
        mod.craneRadiusRing = null;
      }
    } else if (glbFailed || !Model3DCtor) {
      // Fallback to extruded Polygon3DElement ONLY when Model3DElement or GLB export is unavailable
      clearModels();
      const { tractorHeightM, trailerHeightM } = getVehicleExtrusionHeightsM(specs);
      const isViolation = frame.turnRadiusViolation || frame.jackknifeViolation;
      const violationChanged = lastViolationRef.current !== isViolation;
      lastViolationRef.current = isViolation;

      const tractorFill = isViolation
        ? 'rgba(220, 38, 38, 0.88)'
        : style === 'crane'
        ? 'rgba(234, 179, 8, 0.9)'
        : 'rgba(37, 99, 235, 0.88)';
      const tractorRing = buildGeoVehicleRing(frame.tractorPoly.corners, geoOrigin, tractorHeightM);

      if (!fb.tractor) {
        const poly = new Polygon3DElement({
          altitudeMode: AltitudeMode.RELATIVE_TO_GROUND,
          extruded: true,
          fillColor: tractorFill,
          strokeColor: '#ffffff',
          strokeWidth: 2,
          drawsOccludedSegments: false,
        });
        poly.path = tractorRing;
        map3d.appendChild(poly);
        fb.tractor = poly;
      } else {
        const poly = fb.tractor as google.maps.maps3d.Polygon3DElement;
        poly.path = tractorRing;
        if (violationChanged) poly.fillColor = tractorFill;
      }

      if (frame.trailerPoly && trailerHeightM > 0) {
        const trailerFill = isViolation ? 'rgba(239, 68, 68, 0.84)' : 'rgba(185, 28, 28, 0.82)';
        const trailerRing = buildGeoVehicleRing(frame.trailerPoly.corners, geoOrigin, trailerHeightM);
        if (!fb.trailer) {
          const poly = new Polygon3DElement({
            altitudeMode: AltitudeMode.RELATIVE_TO_GROUND,
            extruded: true,
            fillColor: trailerFill,
            strokeColor: '#ffffff',
            strokeWidth: 2,
            drawsOccludedSegments: false,
          });
          poly.path = trailerRing;
          map3d.appendChild(poly);
          fb.trailer = poly;
        } else {
          const poly = fb.trailer as google.maps.maps3d.Polygon3DElement;
          poly.path = trailerRing;
          if (violationChanged) poly.fillColor = trailerFill;
        }
      } else if (fb.trailer) {
        if (fb.trailer.parentNode) fb.trailer.parentNode.removeChild(fb.trailer);
        fb.trailer = null;
      }
    }

    if (followVehicle) {
      const focus = getActiveGeoFocus(frame, geoOrigin);
      const el = map3d as unknown as {
        center?: { lat: number; lng: number; altitude: number };
        heading?: number;
      };
      el.center = { lat: focus.lat, lng: focus.lng, altitude: 0 };
      el.heading = cadAngleToCompassHeadingDeg(frame.tractorAngle);
    }
  }, [
    map3d,
    maps3dLib,
    glbAssets,
    glbFailed,
    specs,
    simulation,
    currentFrameIndex,
    geoOrigin.lat,
    geoOrigin.lng,
    followVehicle,
    isPlaying,
    cargo,
    craneLift,
  ]);

  // Cleanup all imperative elements & blob URLs on unmount
  useEffect(() => {
    return () => {
      for (const node of staticElementsRef.current) {
        if (node.parentNode) node.parentNode.removeChild(node);
      }
      staticElementsRef.current = [];
      const mod = modelElementsRef.current;
      if (mod.tractor?.parentNode) mod.tractor.parentNode.removeChild(mod.tractor);
      if (mod.trailer?.parentNode) mod.trailer.parentNode.removeChild(mod.trailer);
      if (mod.craneRadiusRing?.parentNode) {
        mod.craneRadiusRing.parentNode.removeChild(mod.craneRadiusRing);
      }
      mod.tractor = null;
      mod.trailer = null;
      mod.craneRadiusRing = null;
      const fb = fallbackElementsRef.current;
      if (fb.tractor?.parentNode) fb.tractor.parentNode.removeChild(fb.tractor);
      if (fb.trailer?.parentNode) fb.trailer.parentNode.removeChild(fb.trailer);
      if (fb.bess?.parentNode) fb.bess.parentNode.removeChild(fb.bess);
      fb.tractor = null;
      fb.trailer = null;
      fb.bess = null;
    };
  }, []);

  return null;
};

export const GoogleMapsReviewView: React.FC<GoogleMapsReviewViewProps> = ({
  specs,
  waypoints,
  onChangeWaypoints,
  onClearRoute,
  simulation,
  currentFrameIndex,
  layers,
  geoOrigin,
  onChangeGeoOrigin,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isPlaying,
  cargo = DEFAULT_CARGO_SPEC,
  craneLift = DEFAULT_CRANE_LIFT_CONFIG,
}) => {
  const { locale } = useAppStore();
  const isJa = locale === 'ja';

  const [surfaceMode, setSurfaceMode] = useState<GMapSurfaceMode>('satellite2d');
  const [mapType2D, setMapType2D] = useState<'hybrid' | 'satellite' | 'roadmap'>('hybrid');
  const [drawRouteMode, setDrawRouteMode] = useState<boolean>(true);
  const [drawReverseMode, setDrawReverseMode] = useState<boolean>(false);
  const [autoSwitchGear, setAutoSwitchGear] = useState<boolean>(true);
  const [followVehicle, setFollowVehicle] = useState<boolean>(false);
  const [coordInput, setCoordInput] = useState<string>(
    `${geoOrigin.lat.toFixed(5)}, ${geoOrigin.lng.toFixed(5)}`
  );
  const [coordError, setCoordError] = useState<string | null>(null);
  const [map2dCmd, setMap2dCmd] = useState<Map2DCameraCommand | null>(null);
  const [map3dCmd, setMap3dCmd] = useState<Map3DCameraCommand | null>(null);

  const webgl2Ready = useMemo(() => hasWebGL2Support(), []);

  useEffect(() => {
    setCoordInput(`${geoOrigin.lat.toFixed(5)}, ${geoOrigin.lng.toFixed(5)}`);
  }, [geoOrigin.lat, geoOrigin.lng]);

  const handleAddGeoWaypoint = useCallback(
    (geo: { lat: number; lng: number }) => {
      const worldPt = latLngToWorldMm(geo, geoOrigin);
      const resolved = autoSwitchGear
        ? resolveAutoGearForNextPoint(waypoints, worldPt, drawReverseMode)
        : { reverse: drawReverseMode, autoFlipped: false };
      if (resolved.autoFlipped) {
        setDrawReverseMode(resolved.reverse);
      }
      const nextWp: Waypoint = {
        id: `gmap-wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: worldPt.x,
        y: worldPt.y,
        reverse: resolved.reverse,
      };
      onChangeWaypoints([...waypoints, nextWp]);
    },
    [geoOrigin, autoSwitchGear, waypoints, drawReverseMode, onChangeWaypoints]
  );

  const handleDragWaypointMarker = useCallback(
    (wpId: string, geo: { lat: number; lng: number }) => {
      const worldPt = latLngToWorldMm(geo, geoOrigin);
      const updated = waypoints.map((w) =>
        w.id === wpId ? { ...w, x: worldPt.x, y: worldPt.y } : w
      );
      if (autoSwitchGear && updated.length >= 3) {
        onChangeWaypoints(assignAutoReverseCusps(updated).waypoints);
      } else {
        onChangeWaypoints(updated);
      }
    },
    [geoOrigin, waypoints, autoSwitchGear, onChangeWaypoints]
  );

  const handleJumpCoords = () => {
    const parsed = parseLatLngInput(coordInput);
    if (!parsed) {
      setCoordError(isJa ? '座標形式: 35.63182, 139.79165' : 'Nhập tọa độ dạng: 35.63182, 139.79165');
      return;
    }
    setCoordError(null);
    onChangeGeoOrigin({
      lat: parsed.lat,
      lng: parsed.lng,
      label: `${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}`,
    });
  };

  if (!MAPS_API_KEY || MAPS_API_KEY === 'MY_GOOGLE_MAPS_API_KEY') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#F4F5F7] dark:bg-[#111113] p-6 text-center">
        <div className="max-w-md bg-white dark:bg-[#18181B] border border-[#E4E4E7] dark:border-[#27272A] rounded-lg p-5 shadow-xs space-y-2">
          <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {isJa ? 'Google Maps APIキーが未設定です' : 'Chưa kích hoạt khóa Google Maps Platform'}
          </h3>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            {isJa
              ? 'Google Maps 2D衛星・Google Earth 3Dを利用するには、設定からGoogle Maps Platformを有効にしてください。'
              : 'Vui lòng kích hoạt Google Maps Platform trong phần thiết lập ứng dụng để sử dụng Google Maps 2D và Google Earth 3D.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={MAPS_API_KEY} version="beta" language={isJa ? 'ja' : 'vi'} region="JP">
      <div className="relative flex-1 w-full h-full min-h-[360px] flex flex-col bg-[#111113] overflow-hidden">
        {/* Top Floating CAD Google Maps / Earth 3D Toolbar */}
        <div className="absolute top-3 left-3 right-3 z-20 flex flex-col items-start gap-1.5 pointer-events-none">
          <div className="pointer-events-auto max-w-full flex flex-wrap items-center gap-1.5 bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] rounded-lg p-1.5 shadow-md text-xs">
            {/* Switch between Google Maps 2D & Google Earth 3D */}
            <div className="inline-flex items-center p-0.5 bg-zinc-200/70 dark:bg-[#111113] rounded-md border border-[#E4E4E7] dark:border-[#27272A]">
              <button
                type="button"
                onClick={() => setSurfaceMode('satellite2d')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  surfaceMode === 'satellite2d'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Maps 2D</span>
              </button>
              <button
                type="button"
                onClick={() => setSurfaceMode('earth3d')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  surfaceMode === 'earth3d'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Earth 3D</span>
              </button>
            </div>

            <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A]" aria-hidden="true" />

            <SitePlaceSearchBox
              onSelectLocation={(loc) => {
                onChangeGeoOrigin({ lat: loc.lat, lng: loc.lng, label: loc.label });
              }}
            />

            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                value={coordInput}
                onChange={(e) => setCoordInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleJumpCoords();
                }}
                aria-label={isJa ? '緯度・経度' : 'Tọa độ Lat, Lng'}
                placeholder="35.63182, 139.79165"
                className="w-36 px-2 py-1 bg-white dark:bg-[#111113] border border-[#E4E4E7] dark:border-[#27272A] rounded font-mono text-[11px] text-zinc-900 dark:text-zinc-100 tabular-nums"
              />
              <button
                type="button"
                onClick={handleJumpCoords}
                className="inline-flex items-center gap-1 px-2 py-1 bg-white dark:bg-[#27272A] hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-[#E4E4E7] dark:border-[#3F3F46] rounded text-zinc-700 dark:text-zinc-200 text-[11px] font-medium cursor-pointer"
              >
                <Search className="w-3 h-3" aria-hidden="true" />
                <span>{isJa ? '移動' : 'Đi tới'}</span>
              </button>
            </div>
          </div>

          {/* Second Compact Row: Route Drafting + Fast Zoom/Fit Controls */}
          <div className="pointer-events-auto max-w-full flex flex-wrap items-center gap-1 bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] rounded-lg px-2 py-1 shadow-md text-xs">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo"
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo"
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A]" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setDrawRouteMode(true)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                drawRouteMode
                  ? 'bg-[#2563EB] text-white'
                  : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isJa ? 'ルート描画' : 'Vẽ điểm'} ({waypoints.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDrawRouteMode(false)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                !drawRouteMode
                  ? 'bg-zinc-800 dark:bg-zinc-200 text-white dark:text-zinc-900'
                  : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
              }`}
            >
              <MousePointer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isJa ? '移動/閲覧' : 'Kéo map'}</span>
            </button>

            {drawRouteMode && (
              <>
                <div className="inline-flex items-center p-0.5 bg-zinc-200/70 dark:bg-[#111113] rounded border border-[#E4E4E7] dark:border-[#27272A]">
                  <button
                    type="button"
                    onClick={() => setDrawReverseMode(false)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                      !drawReverseMode
                        ? 'bg-[#2563EB] text-white'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {isJa ? '前進' : 'Tiến'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawReverseMode(true)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                      drawReverseMode
                        ? 'bg-[#2563EB] text-white'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {isJa ? '後退' : 'Lùi'}
                  </button>
                </div>
                <label className="inline-flex items-center gap-1 text-[11px] text-zinc-600 dark:text-zinc-300 cursor-pointer select-none px-1">
                  <input
                    type="checkbox"
                    checked={autoSwitchGear}
                    onChange={(e) => setAutoSwitchGear(e.target.checked)}
                    className="accent-[#2563EB]"
                  />
                  <span>{isJa ? '自動切替' : 'Tự đổi Lùi'}</span>
                </label>
              </>
            )}

            <button
              type="button"
              disabled={waypoints.length === 0}
              onClick={onClearRoute}
              title={isJa ? 'ルート消去' : 'Xóa lộ trình'}
              className="p-1 rounded text-red-500 hover:bg-red-500/10 disabled:opacity-30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A]" aria-hidden="true" />

            {/* Crisp Zoom & Fit Controls for both 2D Maps and 3D Earth */}
            <button
              type="button"
              aria-label={isJa ? '拡大' : 'Phóng to'}
              onClick={() =>
                surfaceMode === 'satellite2d'
                  ? setMap2dCmd({ seq: Date.now(), action: 'zoomIn' })
                  : setMap3dCmd({ seq: Date.now(), rangeFactor: 0.72 })
              }
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={isJa ? '縮小' : 'Thu nhỏ'}
              onClick={() =>
                surfaceMode === 'satellite2d'
                  ? setMap2dCmd({ seq: Date.now(), action: 'zoomOut' })
                  : setMap3dCmd({ seq: Date.now(), rangeFactor: 1.38 })
              }
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={isJa ? 'ルート全体を表示' : 'Vừa toàn bộ lộ trình'}
              onClick={() =>
                surfaceMode === 'satellite2d'
                  ? setMap2dCmd({ seq: Date.now(), action: 'fitRoute' })
                  : setMap3dCmd({ seq: Date.now(), fitRoute: true })
              }
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={isJa ? '車両を中心に移動' : 'Canh giữa vào xe'}
              onClick={() =>
                surfaceMode === 'satellite2d'
                  ? setMap2dCmd({ seq: Date.now(), action: 'centerVehicle' })
                  : setMap3dCmd({ seq: Date.now(), recenter: true, range: 95 })
              }
              className="p-1 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <LocateFixed className="w-3.5 h-3.5" />
            </button>

            <div className="w-px h-4 bg-[#E4E4E7] dark:bg-[#27272A]" aria-hidden="true" />

            {surfaceMode === 'satellite2d' ? (
              <div className="inline-flex items-center p-0.5 bg-zinc-200/70 dark:bg-[#111113] rounded border border-[#E4E4E7] dark:border-[#27272A]">
                {(
                  [
                    { id: 'hybrid', label: isJa ? '航空+道路' : 'Vệ tinh+' },
                    { id: 'satellite', label: isJa ? '航空写真' : 'Vệ tinh' },
                    { id: 'roadmap', label: isJa ? '地図' : 'Bản đồ' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMapType2D(item.id)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                      mapType2D === item.id
                        ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-2xs'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setMap3dCmd({ seq: Date.now(), tilt: 58, range: 115, recenter: true })
                  }
                  className="px-2 py-0.5 bg-white dark:bg-[#27272A] hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-[#E4E4E7] dark:border-[#3F3F46] rounded text-[10px] font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer"
                >
                  {isJa ? '俯角60°' : 'Nghiêng 60°'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMap3dCmd({ seq: Date.now(), tilt: 0, range: 110, recenter: true })
                  }
                  className="px-2 py-0.5 bg-white dark:bg-[#27272A] hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-[#E4E4E7] dark:border-[#3F3F46] rounded text-[10px] font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer"
                >
                  {isJa ? '真上2D' : 'Thẳng đứng'}
                </button>
                <button
                  type="button"
                  onClick={() => setMap3dCmd({ seq: Date.now(), headingDelta: 45 })}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 bg-white dark:bg-[#27272A] hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-[#E4E4E7] dark:border-[#3F3F46] rounded text-[10px] font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" aria-hidden="true" />
                  <span>+45°</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setFollowVehicle((f) => !f)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer border ${
                followVehicle
                  ? 'bg-[#2563EB]/15 text-[#2563EB] dark:text-blue-400 border-[#2563EB]/40'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
              }`}
            >
              <Navigation className="w-3 h-3" aria-hidden="true" />
              <span>{isJa ? '追従' : 'Bám xe'}</span>
            </button>
          </div>

          {coordError && (
            <div className="pointer-events-auto bg-red-500/15 border border-red-500/40 text-red-700 dark:text-red-300 rounded px-2.5 py-1 text-xs">
              {coordError}
            </div>
          )}
        </div>

        {/* Bottom-Left Metric Scale & Location Readout */}
        <div className="absolute bottom-3 left-3 z-20 pointer-events-none bg-[#F4F5F7]/95 dark:bg-[#18181B]/95 border border-[#E4E4E7] dark:border-[#27272A] rounded-md px-2.5 py-1 shadow-sm text-[11px] text-zinc-700 dark:text-zinc-200 flex items-center gap-2">
          <Crosshair className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
          <span className="font-medium truncate max-w-[240px]">{geoOrigin.label}</span>
          <span className="text-zinc-300 dark:text-zinc-700">|</span>
          <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
            1:1 WGS84 •{' '}
            {drawRouteMode
              ? isJa
                ? 'クリックで通過点追加'
                : 'Click đặt điểm lộ trình'
              : isJa
              ? 'ドラッグで地図移動'
              : 'Kéo để di chuyển bản đồ'}
          </span>
        </div>

        {/* Main Active Map Surface */}
        <div className="flex-1 w-full h-full min-h-[360px]">
          {surfaceMode === 'satellite2d' ? (
            <GoogleMap
              internalUsageAttributionIds={ATTRIBUTION_IDS}
              mapId="DEMO_MAP_ID"
              defaultCenter={{ lat: geoOrigin.lat, lng: geoOrigin.lng }}
              defaultZoom={19}
              mapTypeId={mapType2D}
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={true}
              tilt={0}
              style={{ width: '100%', height: '100%' }}
              onClick={(ev) => {
                if (!drawRouteMode) return;
                const latLng = ev.detail.latLng;
                if (latLng) {
                  handleAddGeoWaypoint({ lat: latLng.lat, lng: latLng.lng });
                }
              }}
            >
              <Map2DSweptPathOverlay
                specs={specs}
                simulation={simulation}
                currentFrameIndex={currentFrameIndex}
                layers={layers}
                geoOrigin={geoOrigin}
                waypoints={waypoints}
                followVehicle={followVehicle}
                cargo={cargo}
                craneLift={craneLift}
                cameraCommand={map2dCmd}
              />

              {layers.waypoints &&
                waypoints.map((wp, idx) => {
                  const pos = worldMmToLatLng(wp, geoOrigin);
                  return (
                    <AdvancedMarker
                      key={wp.id}
                      position={pos}
                      draggable={true}
                      onDragEnd={(e) => {
                        if (e.latLng) {
                          handleDragWaypointMarker(wp.id, {
                            lat: e.latLng.lat(),
                            lng: e.latLng.lng(),
                          });
                        }
                      }}
                      title={`P${idx + 1}`}
                    >
                      <div
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-white border border-white shadow-md select-none ${
                          wp.reverse ? 'bg-orange-600' : 'bg-[#2563EB]'
                        }`}
                      >
                        P{idx + 1}
                        {wp.reverse ? 'R' : ''}
                      </div>
                    </AdvancedMarker>
                  );
                })}
            </GoogleMap>
          ) : !webgl2Ready ? (
            <div className="w-full h-full flex flex-col items-center justify-center bg-[#111113] text-zinc-100 p-6 text-center gap-3">
              <Globe className="w-9 h-9 text-[#2563EB]" aria-hidden="true" />
              <div className="text-sm font-semibold">
                {isJa
                  ? 'Google Earth 3DにはWebGL2が必要です'
                  : 'Trình duyệt hiện tại không bật WebGL2 cho Google Earth 3D'}
              </div>
              <button
                type="button"
                onClick={() => setSurfaceMode('satellite2d')}
                className="px-3 py-1.5 bg-[#2563EB] hover:bg-blue-700 text-white rounded text-xs font-medium cursor-pointer"
              >
                {isJa ? 'Google Maps 2Dへ切替' : 'Chuyển sang Google Maps 2D'}
              </button>
            </div>
          ) : (
            <Map3D
              internalUsageAttributionIds={ATTRIBUTION_IDS}
              mode="HYBRID"
              defaultCenter={{ lat: geoOrigin.lat, lng: geoOrigin.lng, altitude: 0 }}
              defaultRange={125}
              defaultTilt={52}
              defaultHeading={0}
              style={{ width: '100%', height: '100%' }}
            >
              <Map3DSweptPathOverlay
                specs={specs}
                simulation={simulation}
                currentFrameIndex={currentFrameIndex}
                layers={layers}
                geoOrigin={geoOrigin}
                waypoints={waypoints}
                drawMode={drawRouteMode}
                onClickEarthSurface={handleAddGeoWaypoint}
                followVehicle={followVehicle}
                isPlaying={isPlaying}
                cargo={cargo}
                craneLift={craneLift}
                cameraCommand={map3dCmd}
              />
            </Map3D>
          )}
        </div>
      </div>
    </APIProvider>
  );
};
