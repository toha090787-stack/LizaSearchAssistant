import * as turf from '@turf/turf';
import { MapObject } from '../types';

export function parseCoordinates(coordStr: string): [number, number] | null {
  if (!coordStr) return null;
  const match = coordStr.trim().match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lon = parseFloat(match[2]);
  if (isNaN(lat) || isNaN(lon)) return null;
  return [lon, lat]; // GeoJSON: [lon, lat]
}

export function createCircleGeoJSON(centerLat: number, centerLon: number, radiusKm: number, steps = 64) {
  return turf.circle([centerLon, centerLat], radiusKm, { steps, units: 'kilometers' });
}

export const CATEGORY_COLORS: Record<string, string> = {
  'Лиса': '#ff6a00',
  'Ветер': '#007acc',
  'Автоном': '#dc3545',
  'Кинолог': '#6f42c1',
  'Пегас': '#8b4513',
  'БПЛА': '#f8f9fa',
  'Борт': '#e9ecef',
  'Вода': '#17a2b8',
  'МЧС': '#6c757d',
  'Полиция': '#495057',
  'Др Отряд': '#343a40'
};

export const PRESET_COLORS: string[] = [
  '#ff6a00', '#dc3545', '#ffc107', '#28a745', '#17a2b8',
  '#007acc', '#6f42c1', '#e83e8c', '#fd7e14', '#20c997',
  '#ffffff', '#adb5bd', '#6c757d', '#8b4513', '#1f2937'
];

export function parseGPX(xmlText: string): { name: string; coordinates: [number, number][] }[] {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  const tracks: { name: string; coordinates: [number, number][] }[] = [];

  const trkElements = xml.querySelectorAll('trk');
  if (trkElements.length > 0) {
    trkElements.forEach((trk) => {
      const name = trk.querySelector('name')?.textContent || 'GPX Трек';
      const coords: [number, number][] = [];
      trk.querySelectorAll('trkpt').forEach((pt) => {
        const lat = parseFloat(pt.getAttribute('lat') || '0');
        const lon = parseFloat(pt.getAttribute('lon') || '0');
        if (lat && lon) coords.push([lon, lat]);
      });
      if (coords.length > 0) tracks.push({ name, coordinates: coords });
    });
  } else {
    const rteElements = xml.querySelectorAll('rte');
    rteElements.forEach((rte) => {
      const name = rte.querySelector('name')?.textContent || 'GPX Маршрут';
      const coords: [number, number][] = [];
      rte.querySelectorAll('rtept').forEach((pt) => {
        const lat = parseFloat(pt.getAttribute('lat') || '0');
        const lon = parseFloat(pt.getAttribute('lon') || '0');
        if (lat && lon) coords.push([lon, lat]);
      });
      if (coords.length > 0) tracks.push({ name, coordinates: coords });
    });
  }

  return tracks;
}

export function generateGPXString(
  tracks: { name: string; coordinates: [number, number][] }[],
  attachedObjects: MapObject[] = []
): string {
  let body = '';

  tracks.forEach((t) => {
    let pts = '';
    t.coordinates.forEach(([lon, lat]) => {
      pts += `      <trkpt lat="${lat}" lon="${lon}"></trkpt>\n`;
    });
    body += `  <trk>\n    <name>${t.name}</name>\n    <trkseg>\n${pts}    </trkseg>\n  </trk>\n`;
  });

  attachedObjects.forEach((obj) => {
    if (obj.type === 'Point') {
      body += `  <wpt lat="${obj.coordinates[1]}" lon="${obj.coordinates[0]}">\n    <name>${obj.name}</name>\n  </wpt>\n`;
    } else if (obj.type === 'LineString') {
      let pts = '';
      (obj.coordinates || []).forEach((coord: any) => {
        const lon = coord[0];
        const lat = coord[1];
        pts += `      <trkpt lat="${lat}" lon="${lon}"></trkpt>\n`;
      });
      body += `  <trk>\n    <name>${obj.name}</name>\n    <trkseg>\n${pts}    </trkseg>\n  </trk>\n`;
    } else if (obj.type === 'Polygon') {
      let pts = '';
      const ring = (obj.coordinates && obj.coordinates[0]) || [];
      ring.forEach((coord: any) => {
        const lon = coord[0];
        const lat = coord[1];
        pts += `      <trkpt lat="${lat}" lon="${lon}"></trkpt>\n`;
      });
      body += `  <trk>\n    <name>${obj.name} (Область)</name>\n    <trkseg>\n${pts}    </trkseg>\n  </trk>\n`;
    } else if (obj.type === 'Circle') {
      const circlePoly = createCircleGeoJSON(obj.coordinates[1], obj.coordinates[0], obj.radiusKm || 0.5);
      let pts = '';
      const ring = (circlePoly.geometry && circlePoly.geometry.coordinates && circlePoly.geometry.coordinates[0]) || [];
      ring.forEach((coord: any) => {
        const lon = coord[0];
        const lat = coord[1];
        pts += `      <trkpt lat="${lat}" lon="${lon}"></trkpt>\n`;
      });
      body += `  <trk>\n    <name>${obj.name} (Окружность)</name>\n    <trkseg>\n${pts}    </trkseg>\n  </trk>\n`;
    }
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="LizaSearchAssistant">
${body}</gpx>`;
}

export function lon2tile(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

export function lat2tile(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom)
  );
}

export function tile2quadkey(x: number, y: number, z: number): string {
  let quadkey = '';
  for (let i = z; i > 0; i--) {
    let digit = 0;
    const mask = 1 << (i - 1);
    if ((x & mask) !== 0) digit += 1;
    if ((y & mask) !== 0) digit += 2;
    quadkey += digit.toString();
  }
  return quadkey;
}

export function getTileListForBounds(
  west: number,
  south: number,
  east: number,
  north: number,
  minZ: number,
  maxZ: number
): { x: number; y: number; z: number }[] {
  const tiles: { x: number; y: number; z: number }[] = [];

  for (let z = minZ; z <= maxZ; z++) {
    const minX = Math.max(0, lon2tile(west, z));
    const maxX = Math.min(Math.pow(2, z) - 1, lon2tile(east, z));
    const minY = Math.max(0, lat2tile(north, z));
    const maxY = Math.min(Math.pow(2, z) - 1, lat2tile(south, z));

    for (let x = Math.min(minX, maxX); x <= Math.max(minX, maxX); x++) {
      for (let y = Math.min(minY, maxY); y <= Math.max(minY, maxY); y++) {
        tiles.push({ x, y, z });
      }
    }
  }

  return tiles;
}
