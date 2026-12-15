import JSZip from 'jszip';
import { GtfsRoute, GtfsStop } from '../types';

const DB_NAME = 'LizaGtfsStorage';
const DB_VERSION = 3;

let memoryRoutesCache: GtfsRoute[] | null = null;

export async function openGtfsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains('routes')) db.deleteObjectStore('routes');
      if (db.objectStoreNames.contains('stops')) db.deleteObjectStore('stops');
      db.createObjectStore('routes', { keyPath: 'route_id' });
      db.createObjectStore('stops', { keyPath: 'stop_id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += char;
    }
  }
  result.push(cur.trim());
  return result;
}

export async function parseAndStoreGtfsZip(zipBuffer: ArrayBuffer): Promise<{ routesCount: number; stopsCount: number }> {
  // Загружаем ZIP без декомпрессии всех файлов сразу, чтобы не переполнять память
  const zip = await JSZip.loadAsync(zipBuffer);

  const routesEntry = zip.file('routes.txt') || zip.file(/routes\.txt$/i)[0];
  const stopsEntry = zip.file('stops.txt') || zip.file(/stops\.txt$/i)[0];
  const shapesEntry = zip.file('shapes.txt') || zip.file(/shapes\.txt$/i)[0];
  const tripsEntry = zip.file('trips.txt') || zip.file(/trips\.txt$/i)[0];

  if (!routesEntry || !stopsEntry) {
    throw new Error('Архив не содержит обязательных файлов routes.txt или stops.txt');
  }

  const [routesRaw, stopsRaw] = await Promise.all([
    routesEntry.async('string'),
    stopsEntry.async('string')
  ]);

  // Парсим остановки
  const stopsMap = new Map<string, GtfsStop>();
  const stopLines = stopsRaw.split(/\r?\n/);
  if (stopLines.length > 1) {
    const headers = parseCSVLine(stopLines[0]).map(h => h.replace(/^"|"$/g, ''));
    const idIdx = headers.indexOf('stop_id');
    const nameIdx = headers.indexOf('stop_name');
    const latIdx = headers.indexOf('stop_lat');
    const lonIdx = headers.indexOf('stop_lon');

    for (let i = 1; i < stopLines.length; i++) {
      if (!stopLines[i].trim()) continue;
      const parts = parseCSVLine(stopLines[i]);
      const lat = parseFloat(parts[latIdx]);
      const lon = parseFloat(parts[lonIdx]);
      if (!isNaN(lat) && !isNaN(lon)) {
        stopsMap.set(parts[idIdx], {
          stop_id: parts[idIdx],
          stop_name: parts[nameIdx] || 'Остановка',
          stop_lat: lat,
          stop_lon: lon
        });
      }
    }
  }

  // Парсим shapes (shapes.txt -> [lon, lat][])
  const shapesMap = new Map<string, [number, number][]>();
  if (shapesEntry) {
    const shapesRaw = await shapesEntry.async('string');
    const shapeLines = shapesRaw.split(/\r?\n/);
    if (shapeLines.length > 1) {
      const headers = parseCSVLine(shapeLines[0]).map(h => h.replace(/^"|"$/g, ''));
      const idIdx = headers.indexOf('shape_id');
      const latIdx = headers.indexOf('shape_pt_lat');
      const lonIdx = headers.indexOf('shape_pt_lon');

      for (let i = 1; i < shapeLines.length; i++) {
        if (!shapeLines[i].trim()) continue;
        const parts = parseCSVLine(shapeLines[i]);
        const id = parts[idIdx];
        const lat = parseFloat(parts[latIdx]);
        const lon = parseFloat(parts[lonIdx]);
        if (id && !isNaN(lat) && !isNaN(lon)) {
          if (!shapesMap.has(id)) shapesMap.set(id, []);
          shapesMap.get(id)!.push([lon, lat]); // СТРОГО [lon, lat] для MapLibre GeoJSON!
        }
      }
    }
  }

  // Привязка trips -> shape_id
  const routeToShape = new Map<string, string>();
  if (tripsEntry) {
    const tripsRaw = await tripsEntry.async('string');
    const tripLines = tripsRaw.split(/\r?\n/);
    if (tripLines.length > 1) {
      const headers = parseCSVLine(tripLines[0]).map(h => h.replace(/^"|"$/g, ''));
      const rIdIdx = headers.indexOf('route_id');
      const sIdIdx = headers.indexOf('shape_id');

      for (let i = 1; i < tripLines.length; i++) {
        if (!tripLines[i].trim()) continue;
        const parts = parseCSVLine(tripLines[i]);
        const rId = parts[rIdIdx];
        const sId = parts[sIdIdx];
        if (rId && sId && !routeToShape.has(rId)) {
          routeToShape.set(rId, sId);
        }
      }
    }
  }

  // Парсим маршруты
  const routesList: GtfsRoute[] = [];
  const routeLines = routesRaw.split(/\r?\n/);
  if (routeLines.length > 1) {
    const headers = parseCSVLine(routeLines[0]).map(h => h.replace(/^"|"$/g, ''));
    const idIdx = headers.indexOf('route_id');
    const shortIdx = headers.indexOf('route_short_name');
    const longIdx = headers.indexOf('route_long_name');
    const typeIdx = headers.indexOf('route_type');

    for (let i = 1; i < routeLines.length; i++) {
      if (!routeLines[i].trim()) continue;
      const parts = parseCSVLine(routeLines[i]);
      const rId = parts[idIdx];
      const shapeId = routeToShape.get(rId);
      const shape = shapeId ? shapesMap.get(shapeId) : undefined;

      routesList.push({
        route_id: rId,
        route_short_name: parts[shortIdx] || rId,
        route_long_name: parts[longIdx] || '',
        route_type: parts[typeIdx] || '3',
        shape: shape && shape.length > 1 ? shape : undefined
      });
    }
  }

  // Запись в IndexedDB
  const db = await openGtfsDB();
  const tx = db.transaction(['routes', 'stops'], 'readwrite');
  const rStore = tx.objectStore('routes');
  const sStore = tx.objectStore('stops');

  rStore.clear();
  sStore.clear();

  for (const r of routesList) rStore.put(r);
  for (const s of stopsMap.values()) sStore.put(s);

  memoryRoutesCache = routesList;

  return new Promise(resolve => {
    tx.oncomplete = () => resolve({ routesCount: routesList.length, stopsCount: stopsMap.size });
  });
}

export async function getStoredRoutes(): Promise<GtfsRoute[]> {
  if (memoryRoutesCache && memoryRoutesCache.length > 0) return memoryRoutesCache;
  const db = await openGtfsDB();
  return new Promise(resolve => {
    const tx = db.transaction('routes', 'readonly');
    const store = tx.objectStore('routes');
    const req = store.getAll();
    req.onsuccess = () => {
      memoryRoutesCache = req.result || [];
      resolve(memoryRoutesCache);
    };
    req.onerror = () => resolve([]);
  });
}