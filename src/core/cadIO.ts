/**
 * Pure TypeScript CAD I/O Engine (DXF, DWG, PDF & Project JSON)
 * Zero React dependencies.
 */
export {
  convertDwgDatabaseToCadState,
  inspectDwgHeader,
  parseDwgBuffer,
  parseDxfText,
} from '../utils/cadImport';
export { generateKisekiDxf } from '../utils/dxfExport';
export { buildPdfFromJpegBytes, exportKisekiVisualPdf } from '../utils/pdfExport';
export {
  extractPdfVectorsFromOpList,
  renderPdfPageToDataUrl,
  vectorizeImageDataUrlToPolylines,
} from '../utils/pdfImport';

import type {
  CargoPayloadSpec,
  CraneLiftConfig,
  LayerVisibility,
  SiteObstacle,
  TerrainSlopeConfig,
  VehicleSpecs,
  Waypoint,
} from '../types/kiseki';
import type { GeoSiteOrigin } from './geometry';

export interface KisekiProjectFile {
  schemaVersion: 1;
  savedAt: string;
  projectTitle: string;
  specs: VehicleSpecs;
  waypoints: Waypoint[];
  obstacles: SiteObstacle[];
  layers: LayerVisibility;
  geoOrigin?: GeoSiteOrigin;
  cargo?: CargoPayloadSpec;
  craneLift?: CraneLiftConfig;
  terrainSlope?: TerrainSlopeConfig;
}

export function serializeProjectJson(payload: Omit<KisekiProjectFile, 'schemaVersion' | 'savedAt'>): string {
  const doc: KisekiProjectFile = {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    ...payload,
  };
  return JSON.stringify(doc, null, 2);
}

export function parseProjectJson(rawText: string): KisekiProjectFile {
  const parsed = JSON.parse(rawText) as Partial<KisekiProjectFile>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid project file format.');
  }
  if (!parsed.specs || !Array.isArray(parsed.waypoints)) {
    throw new Error('Missing vehicle specs or waypoints in project file.');
  }
  return {
    schemaVersion: 1,
    savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    projectTitle: typeof parsed.projectTitle === 'string' ? parsed.projectTitle : 'Kiseki-zu Project',
    specs: parsed.specs,
    waypoints: parsed.waypoints,
    obstacles: Array.isArray(parsed.obstacles) ? parsed.obstacles : [],
    layers: parsed.layers ?? {
      sweptArea: true,
      outerBody: true,
      tireTracks: true,
      gooseneckSwing: true,
      ghostFrames: true,
      waypoints: true,
      demoSitePlan: false,
      obstacles: true,
      cadOverlay: true,
      grid: true,
    },
    geoOrigin: parsed.geoOrigin,
    cargo: parsed.cargo,
    craneLift: parsed.craneLift,
    terrainSlope: parsed.terrainSlope,
  };
}
