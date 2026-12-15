import React, { useEffect, useRef, useState, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as turf from '@turf/turf';
import { SearchItem, MapObject, TextStrokeStyle, GtfsRoute } from '../types';
import {
  parseCoordinates,
  createCircleGeoJSON,
  PRESET_COLORS,
  CATEGORY_COLORS,
  getTileListForBounds,
  tile2quadkey
} from '../utils/geo';
import { getStoredRoutes } from '../utils/gtfs';
import {
  MapPin, Navigation, Square, Circle, Search, Eye,
  Maximize2, Type, Sliders, DownloadCloud, Plus, Minus, X, Trash2, Check, Edit2, Layers, Pause, Play, CheckCircle2
} from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
  activeTransitRoutes: string[];
  isVisible: boolean;
  onToggleTransitRoute?: (routeId: string) => void;
}

type SelectedMapItemType = 'mapObject' | 'task' | 'track' | 'transit';

interface SelectedItemContext {
  id: string;
  type: SelectedMapItemType;
  name: string;
  color: string;
  subTitle?: string;
}

const CACHE_NAME = 'liza_offline_tiles_v3';

// ============================================================================
// 0. ЛОКАЛЬНЫЕ ШРИФТЫ (GLYPHS) ИЗ ПАПКИ public/fonts
// ============================================================================
const LOCAL_GLYPHS_BASE = '/fonts';

let isGlyphsProtocolRegistered = false;

function registerLizaGlyphsProtocol() {
  if (isGlyphsProtocolRegistered) return;
  isGlyphsProtocolRegistered = true;

  try {
    maplibregl.addProtocol('liza-glyphs', async (params, abortController) => {
      const path = decodeURIComponent(params.url.replace(/^liza-glyphs:\/\//, ''));
      const url = `${LOCAL_GLYPHS_BASE}/${path}`;
      console.info('glyphs запрос:', params.url, '->', url);
      try {
        const resp = await fetch(url, { signal: abortController.signal });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.arrayBuffer();
        if (data.byteLength === 0) throw new Error('пустой файл');
        console.info('glyphs OK:', url, data.byteLength);
        return { data };
      } catch (err) {
        console.warn('glyphs FAIL:', url, err);
        return { data: new ArrayBuffer(0) };
      }
    });
  } catch (err) {
    console.warn('Protocol liza-glyphs already registered:', err);
  }
}

// ============================================================================
// 1. РЕСЭМПЛЕР YANDEX SATELLITE (EPSG:3395 -> EPSG:3857)
// ============================================================================
const WGS84_E = 0.0818191908426;

function latFromMercatorY(tileY: number, z: number): number {
  const yNorm = tileY / Math.pow(2, z);
  const n = Math.PI - 2 * Math.PI * yNorm;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

function yandexTileYFromLat(latDeg: number, z: number): number {
  const latRad = (latDeg * Math.PI) / 180;
  const sinLat = Math.sin(latRad);
  if (Math.abs(sinLat) > 0.9999) {
    return sinLat > 0 ? 0 : Math.pow(2, z);
  }
  const phi = (1 - WGS84_E * sinLat) / (1 + WGS84_E * sinLat);
  const theta = Math.tan(Math.PI / 4 + latRad / 2) * Math.pow(phi, WGS84_E / 2);
  const yPixel = (Math.pow(2, z + 8) / 2) * (1 - Math.log(theta) / Math.PI);
  return yPixel / 256;
}

// Кэшируем Blob в оперативной памяти JS, а не текстуры в VRAM GPU
const yandexRawTileCache = new Map<string, Promise<Blob | null>>();
const MAX_RAW_CACHE = 150;

function fetchYandexRawTileBlob(x: number, y: number, z: number, signal?: AbortSignal): Promise<Blob | null> {
  const key = `${z}/${x}/${y}`;
  if (yandexRawTileCache.has(key)) {
    return yandexRawTileCache.get(key)!;
  }
  if (yandexRawTileCache.size >= MAX_RAW_CACHE) {
    const oldestKey = yandexRawTileCache.keys().next().value;
    if (oldestKey) yandexRawTileCache.delete(oldestKey);
  }

  const promise = (async () => {
    try {
      const url = `https://core-sat.maps.yandex.net/tiles?l=sat&x=${x}&y=${y}&z=${z}&lang=ru_RU`;
      const cache = await caches.open(CACHE_NAME);
      let resp = await cache.match(url);
      if (!resp) {
        resp = await fetch(url, { signal, mode: 'cors' });
        if (resp && resp.ok) {
          cache.put(url, resp.clone()).catch(() => {});
        }
      }
      if (!resp || !resp.ok) return null;
      return await resp.blob();
    } catch {
      return null;
    }
  })();

  yandexRawTileCache.set(key, promise);
  return promise;
}

let isYandexProtocolRegistered = false;

function registerYandexSatProtocol() {
  if (isYandexProtocolRegistered) return;
  isYandexProtocolRegistered = true;

  try {
    maplibregl.addProtocol('yandex-sat', async (params, abortController) => {
      const re = /yandex-sat:\/\/(\d+)\/(\d+)\/(\d+)/;
      const match = params.url.match(re);
      if (!match) throw new Error('Invalid Yandex Sat URL');

      const z = parseInt(match[1], 10);
      const x = parseInt(match[2], 10);
      const y = parseInt(match[3], 10);

      const canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(256, 256)
        : document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

      const STRIPS = 4;
      const stripHeight = 256 / STRIPS;
      const createdBitmaps: ImageBitmap[] = [];

      try {
        for (let s = 0; s < STRIPS; s++) {
          const dy1 = s * stripHeight;
          const dy2 = (s + 1) * stripHeight;

          const lat1 = latFromMercatorY(y + dy1 / 256, z);
          const lat2 = latFromMercatorY(y + dy2 / 256, z);

          const yaY1 = yandexTileYFromLat(lat1, z);
          const yaY2 = yandexTileYFromLat(lat2, z);

          const tileT1 = Math.floor(yaY1);
          const tileT2 = Math.floor(yaY2);

          if (tileT1 === tileT2) {
            const rawBlob = await fetchYandexRawTileBlob(x, tileT1, z, abortController.signal);
            if (rawBlob) {
              const rawTile = await createImageBitmap(rawBlob);
              createdBitmaps.push(rawTile);
              const sy = (yaY1 - tileT1) * 256;
              const sh = (yaY2 - yaY1) * 256;
              ctx.drawImage(rawTile, 0, sy, 256, sh, 0, dy1, 256, stripHeight);
            }
          } else {
            const splitRatio = (tileT2 - yaY1) / (yaY2 - yaY1);
            const splitDy = dy1 + splitRatio * stripHeight;

            const [blobA, blobB] = await Promise.all([
              fetchYandexRawTileBlob(x, tileT1, z, abortController.signal),
              fetchYandexRawTileBlob(x, tileT2, z, abortController.signal)
            ]);

            if (blobA) {
              const tileA = await createImageBitmap(blobA);
              createdBitmaps.push(tileA);
              const sy = (yaY1 - tileT1) * 256;
              const sh = 256 - sy;
              ctx.drawImage(tileA, 0, sy, 256, sh, 0, dy1, 256, splitDy - dy1);
            }
            if (blobB) {
              const tileB = await createImageBitmap(blobB);
              createdBitmaps.push(tileB);
              const sh = (yaY2 - tileT2) * 256;
              ctx.drawImage(tileB, 0, 0, 256, sh, 0, splitDy, 256, dy2 - splitDy);
            }
          }
        }

        let blob: Blob | null = null;
        if (canvas instanceof OffscreenCanvas) {
          blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        } else {
          blob = await new Promise<Blob | null>((resolve) => {
            (canvas as HTMLCanvasElement).toBlob(b => resolve(b), 'image/jpeg', 0.85);
          });
        }

        if (!blob) throw new Error('Encoding error');
        const arrayBuffer = await blob.arrayBuffer();
        return { data: arrayBuffer };
      } finally {
        // Освобождаем память видеокарты
        createdBitmaps.forEach(b => {
          try { b.close(); } catch {}
        });
      }
    });
  } catch (err) {
    console.warn('Protocol yandex-sat already registered:', err);
  }
}

// ============================================================================
// 2. ПРОТОКОЛ ТОПОГРАФИЧЕСКОЙ МОЗАИКИ ГГЦ м (gis.extremum.org / nakarte.me)
// ============================================================================
let isGgcProtocolRegistered = false;

function registerGgcMosaicProtocol() {
  if (isGgcProtocolRegistered) return;
  isGgcProtocolRegistered = true;

  try {
    maplibregl.addProtocol('ggc-m', async (params, abortController) => {
      const re = /ggc-m:\/\/(\d+)\/(\d+)\/(\d+)/;
      const match = params.url.match(re);
      if (!match) throw new Error('Invalid GGC URL');

      const z = parseInt(match[1], 10);
      const x = parseInt(match[2], 10);
      const y = parseInt(match[3], 10);

      const tmsY = Math.pow(2, z) - 1 - y;

      let layer = 'ggc1000';
      if (z <= 10) layer = 'ggc2000';
      else if (z >= 11 && z <= 12) layer = 'ggc1000';
      else if (z >= 13 && z <= 14) layer = 'ggc500';
      else if (z >= 15) layer = 'ggc250';

      const sub = ['a', 'b', 'c'][(x + y) % 3];
      const tileUrl = `https://${sub}.tiles.nakarte.me/${layer}/${z}/${x}/${tmsY}`;

      const cache = await caches.open(CACHE_NAME);
      let resp = await cache.match(tileUrl);
      if (!resp) {
        resp = await fetch(tileUrl, {
          signal: abortController.signal,
          mode: 'cors',
          headers: {
            'Referer': 'https://nakarte.me/'
          }
        });
        if (resp.ok) {
          cache.put(tileUrl, resp.clone()).catch(() => {});
        }
      }

      if (!resp || !resp.ok) {
        throw new Error(`Tile fetch error ${resp?.status}`);
      }

      const data = await resp.arrayBuffer();
      return { data };
    });
  } catch (err) {
    console.warn('Protocol ggc-m already registered:', err);
  }
}

// ============================================================================
// 3. ПРОТОКОЛ СКВОЗНОГО ОФЛАЙН-КЭШИРОВАНИЯ
// ============================================================================
let isLizaTileProtocolRegistered = false;

function registerLizaTileProtocol() {
  if (isLizaTileProtocolRegistered) return;
  isLizaTileProtocolRegistered = true;

  try {
    maplibregl.addProtocol('liza-tile', async (params, abortController) => {
      const actualUrl = params.url.replace(/^liza-tile:\/\//, '');
      const cache = await caches.open(CACHE_NAME);

      const match = await cache.match(actualUrl);
      if (match) {
        const data = await match.arrayBuffer();
        return { data };
      }

      const headers: Record<string, string> = {};
      if (actualUrl.includes('nakarte.me')) {
        headers['Referer'] = 'https://nakarte.me/';
      }

      const resp = await fetch(actualUrl, {
        signal: abortController.signal,
        mode: 'cors',
        headers
      });

      if (!resp.ok) {
        throw new Error(`Tile fetch error ${resp.status}`);
      }

      cache.put(actualUrl, resp.clone()).catch(() => {});

      const data = await resp.arrayBuffer();
      return { data };
    });
  } catch (err) {
    console.warn('Protocol liza-tile already registered:', err);
  }
}

const MAP_SOURCES: Record<string, { name: string; url: string; maxzoom: number }> = {
  'ggc-m': {
    name: 'ГГЦ м (Топокарта ГИС Экстремум)',
    url: 'ggc-m://{z}/{x}/{y}',
    maxzoom: 16
  },
  'yandex-sat': {
    name: 'Яндекс Спутник (Web Mercator)',
    url: 'yandex-sat://{z}/{x}/{y}',
    maxzoom: 19
  },
  'yandex-schema': {
    name: 'Яндекс Схема (Mercator)',
    url: 'liza-tile://https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU&projection=web_mercator',
    maxzoom: 21
  },
  'google-sat': {
    name: 'Google Спутник',
    url: 'liza-tile://https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    maxzoom: 21
  },
  'google-hybrid': {
    name: 'Google Гибрид (Спутник + дороги)',
    url: 'liza-tile://https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    maxzoom: 21
  },
  'esri-sat': {
    name: 'ESRI World Imagery',
    url: 'liza-tile://https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false',
    maxzoom: 19
  },
  'bing-sat': {
    name: 'Bing Satellite (Спутник)',
    url: 'liza-tile://https://ecn.t0.tiles.virtualearth.net/tiles/a{quadkey}.jpeg?g=1',
    maxzoom: 19
  },
  'osm': {
    name: 'OpenStreetMap (Стандарт)',
    url: 'liza-tile://https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxzoom: 19
  },
  'cyclosm': {
    name: 'CyclOSM (Тропы и просеки)',
    url: 'liza-tile://https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    maxzoom: 18
  },
  'opentopomap': {
    name: 'OpenTopoMap (Рельеф и высоты)',
    url: 'liza-tile://https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    maxzoom: 17
  }
};

export const MapTab: React.FC<Props> = ({
  search,
  onChange,
  activeTransitRoutes,
  isVisible,
  onToggleTransitRoute
}) => {
  const mapCanvasRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const isMapLoadedRef = useRef(false);

  const [activeLayer, setActiveLayer] = useState<string>(
    () => localStorage.getItem('liza_last_layer') || 'ggc-m'
  );

  const [drawingMode, setDrawingMode] = useState<'none' | 'Point' | 'LineString' | 'Polygon' | 'Circle'>('none');
  const [drawCoords, setDrawCoords] = useState<[number, number][]>([]);
  const [circleCenter, setCircleCenter] = useState<[number, number] | null>(null);
  const [activeColor, setActiveColor] = useState<string>('#ff6a00');

  const [editingObjectId, setEditingObjectId] = useState<string | null>(null);
  const editingObjectIdRef = useRef<string | null>(null);
  const editingObjRef = useRef<MapObject | null>(null);
  const editingBackupObjRef = useRef<MapObject | null>(null);
  const editMarkersRef = useRef<maplibregl.Marker[]>([]);

  const [fontEffect, setFontEffect] = useState<TextStrokeStyle>('dark');
  const [fontSizeRatio, setFontSizeRatio] = useState<number>(1);
  const [fontWeight, setFontWeight] = useState<'normal' | 'bold'>('bold');
  const [haloThickness, setHaloThickness] = useState<'thin' | 'medium' | 'thick'>('medium');

  const [showLabels, setShowLabels] = useState({
    objects: true,
    tasks: true,
    tracks: true,
    points: true,
    testimonies: true
  });

  const [visibility, setVisibility] = useState({
    points: true,
    testimonies: true,
    tasks: true,
    tracks: true,
    transit: true
  });

  const [openDropdown, setOpenDropdown] = useState<'none' | 'maps' | 'text' | 'labels' | 'layers' | 'cache'>('none');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{ name: string; coords: [number, number] }[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [selectedItem, setSelectedItem] = useState<SelectedItemContext | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editPointCoordsStr, setEditPointCoordsStr] = useState('');
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number>(10);

  const [isCaching, setIsCaching] = useState(false);
  const [isCachePaused, setIsCachePaused] = useState(false);
  const [cacheProgress, setCacheProgress] = useState(0);
  const [cacheCountText, setCacheCountText] = useState('');
  const [cacheMinZoom, setCacheMinZoom] = useState(11);
  const [cacheMaxZoom, setCacheMaxZoom] = useState(14);
  const [cacheSelectedLayers, setCacheSelectedLayers] = useState<string[]>(['ggc-m', 'yandex-sat']);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [cacheStatusBanner, setCacheStatusBanner] = useState<string | null>(null);

  const cacheAbortControllerRef = useRef<AbortController | null>(null);
  const cachePausedRef = useRef(false);
  cachePausedRef.current = isCachePaused;

  const [allTransitRoutes, setAllTransitRoutes] = useState<GtfsRoute[]>([]);
  const hasFittedRef = useRef<string | null>(null);

  useEffect(() => {
    registerLizaGlyphsProtocol();
    registerYandexSatProtocol();
    registerGgcMosaicProtocol();
    registerLizaTileProtocol();
  }, []);

  useEffect(() => {
    getStoredRoutes().then(setAllTransitRoutes);
  }, [activeTransitRoutes]);

  const drawingModeRef = useRef(drawingMode);
  drawingModeRef.current = drawingMode;
  const drawCoordsRef = useRef(drawCoords);
  drawCoordsRef.current = drawCoords;
  const circleCenterRef = useRef(circleCenter);
  circleCenterRef.current = circleCenter;
  const activeColorRef = useRef(activeColor);
  activeColorRef.current = activeColor;
  const searchRef = useRef(search);
  searchRef.current = search;

  useEffect(() => {
    if (!mapRef.current) return;
    const canvas = mapRef.current.getCanvas();
    if (canvas) {
      canvas.style.cursor = (drawingMode !== 'none' || editingObjectId !== null) ? 'crosshair' : '';
    }
  }, [drawingMode, editingObjectId]);

  const ensureGeoJSONSource = (map: maplibregl.Map, id: string, defaultData: any = { type: 'FeatureCollection', features: [] }) => {
    try {
      const src = map.getSource(id);
      if (!src) {
        map.addSource(id, { type: 'geojson', data: defaultData });
      }
    } catch (e) {
      console.warn(`Error ensuring source ${id}:`, e);
    }
  };

  const updateGeoJSONSource = (map: maplibregl.Map, id: string, data: any) => {
    try {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src && typeof src.setData === 'function') {
        src.setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
    } catch (e) {
      console.warn(`Error updating source ${id}:`, e);
    }
  };

  const renderDrawPreviewOnly = useCallback((map: maplibregl.Map, cursor: [number, number] | null) => {
    const mode = drawingModeRef.current;
    const coords = drawCoordsRef.current;
    const color = activeColorRef.current;
    const center = circleCenterRef.current;

    const previewFeatures: any[] = [];
    const measureLabels: any[] = [];

    if (mode === 'LineString' && coords.length > 0) {
      coords.forEach(p => {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'Point', coordinates: p }
        });
      });

      const pts = cursor ? [...coords, cursor] : coords;
      if (pts.length >= 2) {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'LineString', coordinates: pts }
        });

        let totalMeters = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const segDist = turf.distance(turf.point(pts[i]), turf.point(pts[i + 1]), { units: 'meters' });
          totalMeters += segDist;
          const mid = turf.midpoint(turf.point(pts[i]), turf.point(pts[i + 1]));
          measureLabels.push({
            type: 'Feature',
            properties: { text: `${Math.round(segDist)} м`, color },
            geometry: mid.geometry
          });
        }
        const lastPt = pts[pts.length - 1];
        measureLabels.push({
          type: 'Feature',
          properties: { text: `Длина: ${(totalMeters / 1000).toFixed(2)} км`, color },
          geometry: { type: 'Point', coordinates: lastPt }
        });
      }
    } else if (mode === 'Polygon' && coords.length > 0) {
      coords.forEach(p => {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'Point', coordinates: p }
        });
      });

      if (coords.length === 1 && cursor) {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'LineString', coordinates: [coords[0], cursor] }
        });
        const segDist = turf.distance(turf.point(coords[0]), turf.point(cursor), { units: 'meters' });
        const mid = turf.midpoint(turf.point(coords[0]), turf.point(cursor));
        measureLabels.push({
          type: 'Feature',
          properties: { text: `${Math.round(segDist)} м`, color },
          geometry: mid.geometry
        });
      } else if (coords.length >= 2) {
        const pts = cursor ? [...coords, cursor, coords[0]] : [...coords, coords[0]];
        if (pts.length >= 4) {
          const poly = turf.polygon([pts]);
          previewFeatures.push({
            type: 'Feature',
            properties: { color },
            geometry: poly.geometry
          });

          for (let i = 0; i < pts.length - 1; i++) {
            const edgeDist = turf.distance(turf.point(pts[i]), turf.point(pts[i + 1]), { units: 'meters' });
            const mid = turf.midpoint(turf.point(pts[i]), turf.point(pts[i + 1]));
            measureLabels.push({
              type: 'Feature',
              properties: { text: `${Math.round(edgeDist)} м`, color },
              geometry: mid.geometry
            });
          }

          const areaSqKm = turf.area(poly) / 1_000_000;
          const centerPt = turf.centerOfMass(poly);
          measureLabels.push({
            type: 'Feature',
            properties: { text: `S = ${areaSqKm.toFixed(2)} кв. км`, color },
            geometry: centerPt.geometry
          });
        }
      }
    } else if (mode === 'Circle' && center && cursor) {
      const dist = turf.distance(turf.point(center), turf.point(cursor), { units: 'kilometers' });
      const circlePoly = createCircleGeoJSON(center[1], center[0], dist);
      previewFeatures.push({
        type: 'Feature',
        properties: { color },
        geometry: circlePoly.geometry
      });

      const areaSqKm = Math.PI * dist * dist;
      measureLabels.push({
        type: 'Feature',
        properties: { text: `R = ${dist.toFixed(2)} км | S = ${areaSqKm.toFixed(2)} кв. км`, color },
        geometry: { type: 'Point', coordinates: center }
      });
    }

    updateGeoJSONSource(map, 'liza-draw-preview', { type: 'FeatureCollection', features: previewFeatures });
    updateGeoJSONSource(map, 'liza-draw-measures', { type: 'FeatureCollection', features: measureLabels });
  }, []);

  // Инициализация слоёв с гарантией их присутствия и корректного z-index
  const setupMapLayers = useCallback((map: maplibregl.Map) => {
    ensureGeoJSONSource(map, 'liza-objects');
    ensureGeoJSONSource(map, 'liza-points');
    ensureGeoJSONSource(map, 'liza-testimonies');
    ensureGeoJSONSource(map, 'liza-tracks');
    ensureGeoJSONSource(map, 'liza-transit-lines');
    ensureGeoJSONSource(map, 'liza-draw-preview');
    ensureGeoJSONSource(map, 'liza-draw-measures');

    if (!map.getLayer('layer-poly-fill')) {
      map.addLayer({
        id: 'layer-poly-fill',
        type: 'fill',
        source: 'liza-objects',
        filter: ['==', '$type', 'Polygon'],
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.25 }
      });
    }
    if (!map.getLayer('layer-poly-stroke')) {
      map.addLayer({
        id: 'layer-poly-stroke',
        type: 'line',
        source: 'liza-objects',
        filter: ['==', '$type', 'Polygon'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 2.5 }
      });
    }
    if (!map.getLayer('layer-lines')) {
      map.addLayer({
        id: 'layer-lines',
        type: 'line',
        source: 'liza-objects',
        filter: ['==', '$type', 'LineString'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 }
      });
    }
    if (!map.getLayer('layer-points')) {
      map.addLayer({
        id: 'layer-points',
        type: 'circle',
        source: 'liza-objects',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 7,
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fff'
        }
      });
    }

    if (!map.getLayer('layer-group-tracks')) {
      map.addLayer({
        id: 'layer-group-tracks',
        type: 'line',
        source: 'liza-tracks',
        paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 }
      });
    }

    if (!map.getLayer('layer-search-points')) {
      map.addLayer({
        id: 'layer-search-points',
        type: 'circle',
        source: 'liza-points',
        paint: {
          'circle-radius': 8,
          'circle-color': '#ff6a00',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fff'
        }
      });
    }

    if (!map.getLayer('layer-testimonies')) {
      map.addLayer({
        id: 'layer-testimonies',
        type: 'circle',
        source: 'liza-testimonies',
        paint: {
          'circle-radius': 8,
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fff'
        }
      });
    }

    if (!map.getLayer('layer-transit-lines')) {
      map.addLayer({
        id: 'layer-transit-lines',
        type: 'line',
        source: 'liza-transit-lines',
        paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 0.85 }
      });
    }

    if (!map.getLayer('layer-draw-preview-fill')) {
      map.addLayer({
        id: 'layer-draw-preview-fill',
        type: 'fill',
        source: 'liza-draw-preview',
        filter: ['==', '$type', 'Polygon'],
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.2
        }
      });
    }

    if (!map.getLayer('layer-draw-preview-lines')) {
      map.addLayer({
        id: 'layer-draw-preview-lines',
        type: 'line',
        source: 'liza-draw-preview',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2.5,
          'line-dasharray': [2, 2]
        }
      });
    }

    if (!map.getLayer('layer-draw-preview-points')) {
      map.addLayer({
        id: 'layer-draw-preview-points',
        type: 'circle',
        source: 'liza-draw-preview',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 8,
          'circle-color': ['get', 'color'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff'
        }
      });
    }

    const haloColor = fontEffect === 'light' ? '#ffffff' : '#000000';
    const baseHaloWidth = fontEffect === 'none' ? 0 : (haloThickness === 'thin' ? 1.5 : haloThickness === 'thick' ? 3.5 : 2.5);
    // Один существующий шрифт вместо составного стека: меньше шансов на 404 при загрузке glyphs
    const commonTextFont: any = fontWeight === 'bold' ? ['NotoSans-Bold'] : ['NotoSans-Regular'];
    const commonTextSize: any = ['interpolate', ['linear'], ['zoom'], 6, 8 * fontSizeRatio, 12, 12 * fontSizeRatio, 18, 15 * fontSizeRatio];

    const labelLayout: any = {
      'text-field': ['get', 'name'],
      'text-font': commonTextFont,
      'text-size': commonTextSize,
      'text-offset': [0, 1.2],
      'text-anchor': 'top',
      'text-allow-overlap': false
    };

    const labelPaint: any = {
      'text-color': ['get', 'color'],
      'text-halo-color': haloColor,
      'text-halo-width': baseHaloWidth
    };

    const textLayers = [
      { id: 'layer-labels-objects', source: 'liza-objects' },
      { id: 'layer-labels-points', source: 'liza-points' },
      { id: 'layer-labels-testimonies', source: 'liza-testimonies' },
      { id: 'layer-labels-tracks', source: 'liza-tracks' },
      { id: 'layer-labels-transit', source: 'liza-transit-lines' }
    ];

    textLayers.forEach(({ id, source }) => {
      if (!map.getLayer(id)) {
        map.addLayer({ id, type: 'symbol', source, layout: labelLayout, paint: labelPaint });
      } else {
        map.setLayoutProperty(id, 'text-font', commonTextFont);
        map.setLayoutProperty(id, 'text-size', commonTextSize);
        map.setPaintProperty(id, 'text-halo-color', haloColor);
        map.setPaintProperty(id, 'text-halo-width', baseHaloWidth);
      }
    });

    if (!map.getLayer('layer-draw-measures-text')) {
      map.addLayer({
        id: 'layer-draw-measures-text',
        type: 'symbol',
        source: 'liza-draw-measures',
        layout: {
          'text-field': ['get', 'text'],
          'text-font': commonTextFont,
          'text-size': commonTextSize,
          'text-offset': [0, -1.2],
          'text-anchor': 'bottom',
          'text-allow-overlap': true
        },
        paint: {
          'text-color': ['get', 'color'],
          'text-halo-color': haloColor,
          'text-halo-width': baseHaloWidth
        }
      });
    } else {
      map.setLayoutProperty('layer-draw-measures-text', 'text-font', commonTextFont);
      map.setLayoutProperty('layer-draw-measures-text', 'text-size', commonTextSize);
      map.setPaintProperty('layer-draw-measures-text', 'text-halo-color', haloColor);
      map.setPaintProperty('layer-draw-measures-text', 'text-halo-width', baseHaloWidth);
    }
  }, [fontEffect, fontSizeRatio, fontWeight, haloThickness]);

  useEffect(() => {
    if (mapRef.current && isMapLoadedRef.current) {
      setupMapLayers(mapRef.current);
    }
  }, [setupMapLayers]);

  const renderAllFeatures = useCallback((targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map || !isMapLoadedRef.current) return;

    // Гарантируем, что слои существуют перед отправкой данных
    setupMapLayers(map);

    const currentSearch = searchRef.current;
    if (!currentSearch) return;

    // 1. Нарисованные объекты (MapObjects)
    const objectFeatures = (currentSearch.mapObjects || []).map(obj => {
      if (!obj || !obj.coordinates || obj.id === editingObjectIdRef.current) return null;
      let geom: any;
      if (obj.type === 'Circle') {
        geom = createCircleGeoJSON(obj.coordinates[1], obj.coordinates[0], obj.radiusKm || 0.5).geometry;
      } else if (obj.type === 'Point') {
        geom = { type: 'Point', coordinates: obj.coordinates };
      } else if (obj.type === 'LineString') {
        geom = { type: 'LineString', coordinates: obj.coordinates };
      } else {
        geom = { type: 'Polygon', coordinates: obj.coordinates };
      }
      return {
        type: 'Feature',
        properties: {
          id: obj.id,
          itemType: 'mapObject',
          name: showLabels.objects ? obj.name : '',
          color: obj.color || '#ff6a00'
        },
        geometry: geom
      };
    }).filter(Boolean);

    // 2. Точки поиска
    const pointFeatures: any[] = [];
    if (visibility.points && currentSearch.general?.points) {
      currentSearch.general.points.forEach(pt => {
        if (!pt?.coords) return;
        const coords = parseCoordinates(pt.coords);
        if (!coords) return;
        pointFeatures.push({
          type: 'Feature',
          properties: { id: pt.id, itemType: 'point', name: showLabels.points ? pt.name : '', color: '#ff6a00' },
          geometry: { type: 'Point', coordinates: coords }
        });
      });
    }

    // 3. Свидетельства
    const testimonyFeatures: any[] = [];
    if (visibility.testimonies && currentSearch.testimonies) {
      currentSearch.testimonies.forEach(t => {
        if (!t.visibleOnMap || !t.coords) return;
        const coords = parseCoordinates(t.coords);
        if (!coords) return;
        const color = t.status === 'Подтверждено' ? '#28a745' : t.status === 'Не подтверждено' ? '#dc3545' : '#ffc107';
        testimonyFeatures.push({
          type: 'Feature',
          properties: { id: t.id, itemType: 'testimony', name: showLabels.testimonies ? (t.fio || t.address || 'Свидетельство') : '', color },
          geometry: { type: 'Point', coordinates: coords }
        });
      });
    }

    // 4. Треки задач и групп
    const trackLines: any[] = [];
    if (visibility.tasks && currentSearch.tasks) {
      currentSearch.tasks.forEach((task) => {
        if (!task.visibleOnMap) return;
        const col = task.color || CATEGORY_COLORS[task.category] || '#ff6a00';
        (task.gpxTracks || []).forEach((trk) => {
          if (trk?.coordinates?.length > 1) {
            trackLines.push({
              type: 'Feature',
              properties: {
                id: task.id,
                itemType: 'task',
                name: showLabels.tasks ? `Задача: ${task.groupName}` : '',
                color: col
              },
              geometry: { type: 'LineString', coordinates: trk.coordinates }
            });
          }
        });
      });
    }

    if (visibility.tracks && currentSearch.tracks) {
      currentSearch.tracks.forEach((track) => {
        if (!track.visibleOnMap) return;
        const col = track.color || CATEGORY_COLORS[track.category] || '#007acc';
        (track.gpxTracks || []).forEach((trk) => {
          if (trk?.coordinates?.length > 1) {
            trackLines.push({
              type: 'Feature',
              properties: {
                id: track.id,
                itemType: 'track',
                name: showLabels.tracks ? track.groupName : '',
                color: col
              },
              geometry: { type: 'LineString', coordinates: trk.coordinates }
            });
          }
        });
      });
    }

    // 5. Общественный транспорт
    const transitLines: any[] = [];
    if (visibility.transit && activeTransitRoutes.length > 0) {
      allTransitRoutes.forEach(r => {
        if (!activeTransitRoutes.includes(r.route_id)) return;
        const col = currentSearch.transitRouteColors?.[r.route_id] || '#ff6a00';
        if (r.shape && r.shape.length > 1) {
          transitLines.push({
            type: 'Feature',
            properties: {
              id: r.route_id,
              itemType: 'transit',
              name: `Маршрут №${r.route_short_name}`,
              color: col
            },
            geometry: { type: 'LineString', coordinates: r.shape }
          });
        }
      });
    }

    updateGeoJSONSource(map, 'liza-objects', { type: 'FeatureCollection', features: objectFeatures });
    updateGeoJSONSource(map, 'liza-points', { type: 'FeatureCollection', features: pointFeatures });
    updateGeoJSONSource(map, 'liza-testimonies', { type: 'FeatureCollection', features: testimonyFeatures });
    updateGeoJSONSource(map, 'liza-tracks', { type: 'FeatureCollection', features: trackLines });
    updateGeoJSONSource(map, 'liza-transit-lines', { type: 'FeatureCollection', features: transitLines });
  }, [allTransitRoutes, activeTransitRoutes, showLabels, visibility, setupMapLayers]);

  // Сбор координат и центрирование
  const fitToAllFeatures = useCallback((targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map) return;

    const coords: [number, number][] = [];
    (searchRef.current?.mapObjects || []).forEach(obj => {
      if (obj.type === 'Point' && obj.coordinates) coords.push(obj.coordinates);
      else if (obj.type === 'LineString' && obj.coordinates) coords.push(...obj.coordinates);
      else if (obj.type === 'Polygon' && obj.coordinates?.[0]) coords.push(...obj.coordinates[0]);
      else if (obj.type === 'Circle' && obj.coordinates) coords.push(obj.coordinates);
    });

    (searchRef.current?.general?.points || []).forEach(p => {
      const c = parseCoordinates(p.coords);
      if (c) coords.push(c);
    });

    (searchRef.current?.testimonies || []).forEach(t => {
      if (t.visibleOnMap) {
        const c = parseCoordinates(t.coords);
        if (c) coords.push(c);
      }
    });

    (searchRef.current?.tasks || []).forEach(task => {
      if (task.visibleOnMap) {
        task.gpxTracks?.forEach(trk => {
          trk.coordinates?.forEach(c => coords.push(c));
        });
      }
    });

    (searchRef.current?.tracks || []).forEach(track => {
      if (track.visibleOnMap) {
        track.gpxTracks?.forEach(trk => {
          trk.coordinates?.forEach(c => coords.push(c));
        });
      }
    });

    if (coords.length > 0) {
      if (coords.length === 1) {
        map.flyTo({ center: coords[0], zoom: 14, duration: 600 });
      } else {
        const bounds = coords.reduce(
          (b, coord) => b.extend(coord),
          new maplibregl.LngLatBounds(coords[0], coords[0])
        );
        map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 600 });
      }
    }
  }, []);

  useEffect(() => {
    if (isVisible && mapRef.current && isMapLoadedRef.current) {
      const map = mapRef.current;
      map.resize();
      renderAllFeatures(map);

      if (hasFittedRef.current !== search?.id) {
        fitToAllFeatures(map);
        hasFittedRef.current = search?.id || null;
      }
    }
  }, [isVisible, search?.id, renderAllFeatures, fitToAllFeatures]);

  useEffect(() => {
    searchRef.current = search;
    if (mapRef.current && isMapLoadedRef.current) {
      renderAllFeatures(mapRef.current);
    }
  }, [search, renderAllFeatures]);

  const saveNewObject = (obj: MapObject) => {
    const curSearch = searchRef.current;
    if (!curSearch) return;

    const updated = {
      ...curSearch,
      mapObjects: [...(curSearch.mapObjects || []), obj],
      updated_at: new Date().toISOString()
    };

    searchRef.current = updated;
    onChange(updated);

    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-draw-preview', { type: 'FeatureCollection', features: [] });
      updateGeoJSONSource(mapRef.current, 'liza-draw-measures', { type: 'FeatureCollection', features: [] });
      renderAllFeatures(mapRef.current);
    }
  };

  const finishDrawing = useCallback(() => {
    const mode = drawingModeRef.current;
    const coords = drawCoordsRef.current;
    const curSearch = searchRef.current;

    if (!curSearch) return;

    const existingObjects = curSearch.mapObjects || [];

    if (mode === 'LineString' && coords.length >= 2) {
      const newObj: MapObject = {
        id: `obj_${Date.now()}`,
        type: 'LineString',
        name: `Трек ${existingObjects.length + 1}`,
        color: activeColorRef.current,
        coordinates: coords
      };

      const updatedSearch: SearchItem = {
        ...curSearch,
        mapObjects: [...existingObjects, newObj],
        updated_at: new Date().toISOString()
      };

      searchRef.current = updatedSearch;
      onChange(updatedSearch);
    } else if (mode === 'Polygon' && coords.length >= 3) {
      const closed = [...coords, coords[0]];
      const newObj: MapObject = {
        id: `obj_${Date.now()}`,
        type: 'Polygon',
        name: `Область ${existingObjects.length + 1}`,
        color: activeColorRef.current,
        coordinates: [closed]
      };

      const updatedSearch: SearchItem = {
        ...curSearch,
        mapObjects: [...existingObjects, newObj],
        updated_at: new Date().toISOString()
      };

      searchRef.current = updatedSearch;
      onChange(updatedSearch);
    }

    setDrawingMode('none');
    drawingModeRef.current = 'none';
    setDrawCoords([]);
    drawCoordsRef.current = [];
    setCircleCenter(null);
    circleCenterRef.current = null;

    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-draw-preview', { type: 'FeatureCollection', features: [] });
      updateGeoJSONSource(mapRef.current, 'liza-draw-measures', { type: 'FeatureCollection', features: [] });
      renderAllFeatures(mapRef.current);
    }
  }, [onChange, renderAllFeatures]);

  // =========================================================================
  // ИНТЕРАКТИВНОЕ РЕДАКТИРОВАНИЕ ГЕОМЕТРИИ
  // =========================================================================

  const clearEditMarkers = useCallback(() => {
    editMarkersRef.current.forEach(m => m.remove());
    editMarkersRef.current = [];
  }, []);

  const updateEditPreview = useCallback((geomObj: MapObject) => {
    const map = mapRef.current;
    if (!map) return;

    const previewFeatures: any[] = [];
    const measureLabels: any[] = [];

    if (geomObj.type === 'Point') {
      previewFeatures.push({
        type: 'Feature',
        properties: { color: geomObj.color },
        geometry: { type: 'Point', coordinates: geomObj.coordinates }
      });
      measureLabels.push({
        type: 'Feature',
        properties: {
          text: `${geomObj.coordinates[1].toFixed(5)}, ${geomObj.coordinates[0].toFixed(5)}`,
          color: geomObj.color
        },
        geometry: { type: 'Point', coordinates: geomObj.coordinates }
      });
    } else if (geomObj.type === 'LineString') {
      const pts = geomObj.coordinates as [number, number][];
      if (pts.length > 1) {
        previewFeatures.push({
          type: 'Feature',
          properties: { color: geomObj.color },
          geometry: { type: 'LineString', coordinates: pts }
        });

        let totalMeters = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const segDist = turf.distance(turf.point(pts[i]), turf.point(pts[i + 1]), { units: 'meters' });
          totalMeters += segDist;
          const mid = turf.midpoint(turf.point(pts[i]), turf.point(pts[i + 1]));
          measureLabels.push({
            type: 'Feature',
            properties: { text: `${Math.round(segDist)} м`, color: geomObj.color },
            geometry: mid.geometry
          });
        }
        const lastPt = pts[pts.length - 1];
        measureLabels.push({
          type: 'Feature',
          properties: { text: `Длина: ${(totalMeters / 1000).toFixed(2)} км`, color: geomObj.color },
          geometry: { type: 'Point', coordinates: lastPt }
        });
      }
    } else if (geomObj.type === 'Polygon') {
      const raw = geomObj.coordinates;
      let ring: [number, number][] = [];
      if (Array.isArray(raw) && Array.isArray(raw[0])) {
        if (Array.isArray(raw[0][0])) {
          ring = raw[0];
        } else {
          ring = raw as [number, number][];
        }
      }

      try {
        let validRing = [...ring];
        if (validRing.length >= 3) {
          const first = validRing[0];
          const last = validRing[validRing.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1]) {
            validRing.push([first[0], first[1]]);
          }
        }

        if (validRing.length >= 4) {
          const poly = turf.polygon([validRing]);
          previewFeatures.push({
            type: 'Feature',
            properties: { color: geomObj.color },
            geometry: poly.geometry
          });

          for (let i = 0; i < validRing.length - 1; i++) {
            const p1 = validRing[i];
            const p2 = validRing[i + 1];
            if (p1 && p2) {
              const edgeDist = turf.distance(turf.point(p1), turf.point(p2), { units: 'meters' });
              const mid = turf.midpoint(turf.point(p1), turf.point(p2));
              measureLabels.push({
                type: 'Feature',
                properties: { text: `${Math.round(edgeDist)} м`, color: geomObj.color },
                geometry: mid.geometry
              });
            }
          }

          const areaSqKm = turf.area(poly) / 1_000_000;
          const centerPt = turf.centerOfMass(poly);
          measureLabels.push({
            type: 'Feature',
            properties: { text: `S = ${areaSqKm.toFixed(2)} кв. км`, color: geomObj.color },
            geometry: centerPt.geometry
          });
        }
      } catch (err) {
        console.warn('Error calculating polygon preview measures:', err);
      }
    } else if (geomObj.type === 'Circle') {
      const center = geomObj.coordinates as [number, number];
      const radius = geomObj.radiusKm || 0.5;
      const circlePoly = createCircleGeoJSON(center[1], center[0], radius);

      previewFeatures.push({
        type: 'Feature',
        properties: { color: geomObj.color },
        geometry: circlePoly.geometry
      });

      const areaSqKm = Math.PI * radius * radius;
      measureLabels.push({
        type: 'Feature',
        properties: { text: `R = ${radius.toFixed(2)} км | S = ${areaSqKm.toFixed(2)} кв. км`, color: geomObj.color },
        geometry: { type: 'Point', coordinates: center }
      });
    }

    updateGeoJSONSource(map, 'liza-draw-preview', { type: 'FeatureCollection', features: previewFeatures });
    updateGeoJSONSource(map, 'liza-draw-measures', { type: 'FeatureCollection', features: measureLabels });
  }, []);

  const setupEditingMarkers = useCallback((obj: MapObject) => {
    const map = mapRef.current;
    if (!map) return;

    clearEditMarkers();
    updateEditPreview(obj);

    const makeVertexEl = (color: string) => {
      const el = document.createElement('div');
      el.style.width = '14px';
      el.style.height = '14px';
      el.style.borderRadius = '50%';
      el.style.backgroundColor = '#ffffff';
      el.style.border = `3px solid ${color}`;
      el.style.boxShadow = '0 2px 6px rgba(0,0,0,0.6)';
      el.style.cursor = 'grab';
      return el;
    };

    const makeMidpointEl = (color: string) => {
      const el = document.createElement('div');
      el.style.width = '10px';
      el.style.height = '10px';
      el.style.borderRadius = '50%';
      el.style.backgroundColor = color;
      el.style.border = '2px solid #ffffff';
      el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.5)';
      el.style.opacity = '0.85';
      el.style.cursor = 'pointer';
      return el;
    };

    if (obj.type === 'Point') {
      const ptEl = makeVertexEl(obj.color);
      const marker = new maplibregl.Marker({ element: ptEl, draggable: true })
        .setLngLat(obj.coordinates)
        .addTo(map);

      marker.on('drag', () => {
        const lngLat = marker.getLngLat();
        obj.coordinates = [lngLat.lng, lngLat.lat];
        setEditPointCoordsStr(`${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}`);
        updateEditPreview(obj);
      });

      editMarkersRef.current.push(marker);
    } else if (obj.type === 'LineString') {
      const coords = [...(obj.coordinates as [number, number][])];
      const midMarkers: maplibregl.Marker[] = [];

      const updateMidpoints = () => {
        for (let i = 0; i < coords.length - 1; i++) {
          if (midMarkers[i]) {
            const midCoord: [number, number] = [
              (coords[i][0] + coords[i + 1][0]) / 2,
              (coords[i][1] + coords[i + 1][1]) / 2
            ];
            midMarkers[i].setLngLat(midCoord);
          }
        }
      };

      coords.forEach((pt, idx) => {
        const vEl = makeVertexEl(obj.color);

        vEl.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          if (coords.length > 2) {
            coords.splice(idx, 1);
            obj.coordinates = coords;
            setupEditingMarkers(obj);
          }
        });

        const marker = new maplibregl.Marker({ element: vEl, draggable: true })
          .setLngLat(pt)
          .addTo(map);

        marker.on('drag', () => {
          const lngLat = marker.getLngLat();
          coords[idx] = [lngLat.lng, lngLat.lat];
          obj.coordinates = coords;
          updateMidpoints();
          updateEditPreview(obj);
        });

        marker.on('dragend', () => {
          setupEditingMarkers(obj);
        });

        editMarkersRef.current.push(marker);
      });

      for (let i = 0; i < coords.length - 1; i++) {
        const midCoord: [number, number] = [
          (coords[i][0] + coords[i + 1][0]) / 2,
          (coords[i][1] + coords[i + 1][1]) / 2
        ];
        const midEl = makeMidpointEl(obj.color);

        const midMarker = new maplibregl.Marker({ element: midEl, draggable: true })
          .setLngLat(midCoord)
          .addTo(map);

        midMarker.on('dragstart', () => {
          const lngLat = midMarker.getLngLat();
          coords.splice(i + 1, 0, [lngLat.lng, lngLat.lat]);
          obj.coordinates = coords;
        });

        midMarker.on('drag', () => {
          const lngLat = midMarker.getLngLat();
          coords[i + 1] = [lngLat.lng, lngLat.lat];
          obj.coordinates = coords;
          updateEditPreview(obj);
        });

        midMarker.on('dragend', () => {
          setupEditingMarkers(obj);
        });

        midMarkers.push(midMarker);
        editMarkersRef.current.push(midMarker);
      }
    } else if (obj.type === 'Polygon') {
      const rawRing = (obj.coordinates[0] || obj.coordinates) as [number, number][];
      const uniqueVertices = rawRing[0] && rawRing[rawRing.length - 1] &&
        rawRing[0][0] === rawRing[rawRing.length - 1][0] && rawRing[0][1] === rawRing[rawRing.length - 1][1]
        ? rawRing.slice(0, -1)
        : [...rawRing];

      const midMarkers: maplibregl.Marker[] = [];

      const updatePolygonMidpoints = () => {
        const N = uniqueVertices.length;
        for (let i = 0; i < N; i++) {
          if (midMarkers[i]) {
            const nextIdx = (i + 1) % N;
            const midCoord: [number, number] = [
              (uniqueVertices[i][0] + uniqueVertices[nextIdx][0]) / 2,
              (uniqueVertices[i][1] + uniqueVertices[nextIdx][1]) / 2
            ];
            midMarkers[i].setLngLat(midCoord);
          }
        }
      };

      uniqueVertices.forEach((pt, idx) => {
        const vEl = makeVertexEl(obj.color);

        vEl.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          if (uniqueVertices.length > 3) {
            uniqueVertices.splice(idx, 1);
            obj.coordinates = [[...uniqueVertices, uniqueVertices[0]]];
            setupEditingMarkers(obj);
          }
        });

        const marker = new maplibregl.Marker({ element: vEl, draggable: true })
          .setLngLat(pt)
          .addTo(map);

        marker.on('drag', () => {
          const lngLat = marker.getLngLat();
          uniqueVertices[idx] = [lngLat.lng, lngLat.lat];
          obj.coordinates = [[...uniqueVertices, uniqueVertices[0]]];
          updatePolygonMidpoints();
          updateEditPreview(obj);
        });

        marker.on('dragend', () => {
          setupEditingMarkers(obj);
        });

        editMarkersRef.current.push(marker);
      });

      for (let i = 0; i < uniqueVertices.length; i++) {
        const nextIdx = (i + 1) % uniqueVertices.length;
        const midCoord: [number, number] = [
          (uniqueVertices[i][0] + uniqueVertices[nextIdx][0]) / 2,
          (uniqueVertices[i][1] + uniqueVertices[nextIdx][1]) / 2
        ];

        const midEl = makeMidpointEl(obj.color);
        const midMarker = new maplibregl.Marker({ element: midEl, draggable: true })
          .setLngLat(midCoord)
          .addTo(map);

        midMarker.on('dragstart', () => {
          const lngLat = midMarker.getLngLat();
          uniqueVertices.splice(i + 1, 0, [lngLat.lng, lngLat.lat]);
          obj.coordinates = [[...uniqueVertices, uniqueVertices[0]]];
        });

        midMarker.on('drag', () => {
          const lngLat = midMarker.getLngLat();
          uniqueVertices[i + 1] = [lngLat.lng, lngLat.lat];
          obj.coordinates = [[...uniqueVertices, uniqueVertices[0]]];
          updateEditPreview(obj);
        });

        midMarker.on('dragend', () => {
          setupEditingMarkers(obj);
        });

        midMarkers.push(midMarker);
        editMarkersRef.current.push(midMarker);
      }
    } else if (obj.type === 'Circle') {
      const center = [...(obj.coordinates as [number, number])] as [number, number];
      const radiusKm = obj.radiusKm || 0.5;

      const centerEl = makeVertexEl(obj.color);
      centerEl.style.backgroundColor = obj.color;
      const centerMarker = new maplibregl.Marker({ element: centerEl, draggable: true })
        .setLngLat(center)
        .addTo(map);

      const edgePoint = turf.destination(turf.point(center), radiusKm, 90, { units: 'kilometers' }).geometry.coordinates as [number, number];
      const edgeEl = makeVertexEl(obj.color);
      const edgeMarker = new maplibregl.Marker({ element: edgeEl, draggable: true })
        .setLngLat(edgePoint)
        .addTo(map);

      centerMarker.on('drag', () => {
        const lngLat = centerMarker.getLngLat();
        center[0] = lngLat.lng;
        center[1] = lngLat.lat;
        obj.coordinates = center;

        const newEdge = turf.destination(
          turf.point(center),
          obj.radiusKm || 0.5,
          90,
          { units: 'kilometers' }
        ).geometry.coordinates as [number, number];
        edgeMarker.setLngLat(newEdge);
        updateEditPreview(obj);
      });

      edgeMarker.on('drag', () => {
        const edgeLngLat = edgeMarker.getLngLat();
        const newRadius = turf.distance(
          turf.point(center),
          turf.point([edgeLngLat.lng, edgeLngLat.lat]),
          { units: 'kilometers' }
        );
        obj.radiusKm = Math.max(0.01, newRadius);
        updateEditPreview(obj);
      });

      editMarkersRef.current.push(centerMarker, edgeMarker);
    }
  }, [clearEditMarkers, updateEditPreview]);

  const startEditingGeometry = useCallback((targetObj: MapObject) => {
    setContextMenuPos(null);
    setSelectedItem(null);
    setEditingObjectId(targetObj.id);
    editingObjectIdRef.current = targetObj.id;

    editingBackupObjRef.current = JSON.parse(JSON.stringify(targetObj));
    editingObjRef.current = targetObj;

    if (mapRef.current && isMapLoadedRef.current) {
      renderAllFeatures(mapRef.current);
      setupEditingMarkers(targetObj);
    }
  }, [renderAllFeatures, setupEditingMarkers]);

  const finishEditingGeometry = useCallback(() => {
    const objId = editingObjectIdRef.current;
    if (!objId) return;

    clearEditMarkers();

    const curSearch = searchRef.current;
    const modifiedObj = editingObjRef.current;

    setEditingObjectId(null);
    editingObjectIdRef.current = null;
    editingObjRef.current = null;
    editingBackupObjRef.current = null;

    if (curSearch) {
      let updatedObjects = curSearch.mapObjects || [];
      if (modifiedObj) {
        updatedObjects = updatedObjects.map(o => (o.id === objId ? modifiedObj : o));
      }

      const updatedSearch: SearchItem = {
        ...curSearch,
        mapObjects: updatedObjects,
        updated_at: new Date().toISOString()
      };

      searchRef.current = updatedSearch;
      onChange(updatedSearch);
    }

    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-draw-preview', { type: 'FeatureCollection', features: [] });
      updateGeoJSONSource(mapRef.current, 'liza-draw-measures', { type: 'FeatureCollection', features: [] });
      renderAllFeatures(mapRef.current);
    }
  }, [clearEditMarkers, onChange, renderAllFeatures]);

  const cancelEditingGeometry = useCallback(() => {
    const objId = editingObjectIdRef.current;
    if (!objId) return;

    clearEditMarkers();
    const backup = editingBackupObjRef.current;
    const curSearch = searchRef.current;

    setEditingObjectId(null);
    editingObjectIdRef.current = null;
    editingObjRef.current = null;
    editingBackupObjRef.current = null;

    if (backup && curSearch) {
      const restored = (curSearch.mapObjects || []).map(o => (o.id === backup.id ? backup : o));
      const updatedSearch = { ...curSearch, mapObjects: restored, updated_at: new Date().toISOString() };
      searchRef.current = updatedSearch;
      onChange(updatedSearch);
    }

    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-draw-preview', { type: 'FeatureCollection', features: [] });
      updateGeoJSONSource(mapRef.current, 'liza-draw-measures', { type: 'FeatureCollection', features: [] });
      renderAllFeatures(mapRef.current);
    }
  }, [clearEditMarkers, onChange, renderAllFeatures]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (e.key === 'Enter') {
        if (drawingModeRef.current !== 'none') {
          e.preventDefault();
          e.stopPropagation();
          finishDrawing();
        } else if (editingObjectIdRef.current !== null) {
          e.preventDefault();
          e.stopPropagation();
          finishEditingGeometry();
        }
      } else if (e.key === 'Escape') {
        if (drawingModeRef.current !== 'none') {
          e.preventDefault();
          e.stopPropagation();
          setDrawingMode('none');
          drawingModeRef.current = 'none';
          setDrawCoords([]);
          drawCoordsRef.current = [];
          setCircleCenter(null);
          circleCenterRef.current = null;
          if (mapRef.current && isMapLoadedRef.current) {
            updateGeoJSONSource(mapRef.current, 'liza-draw-preview', { type: 'FeatureCollection', features: [] });
            updateGeoJSONSource(mapRef.current, 'liza-draw-measures', { type: 'FeatureCollection', features: [] });
            renderAllFeatures(mapRef.current);
          }
        } else if (editingObjectIdRef.current !== null) {
          e.preventDefault();
          e.stopPropagation();
          cancelEditingGeometry();
        } else if (contextMenuPos) {
          setContextMenuPos(null);
        } else if (openDropdown !== 'none') {
          setOpenDropdown('none');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [finishDrawing, finishEditingGeometry, cancelEditingGeometry, contextMenuPos, openDropdown, renderAllFeatures]);

  useEffect(() => {
    if (!mapRef.current) return;
    const bounds = mapRef.current.getBounds();
    const west = bounds.getWest();
    const south = bounds.getSouth();
    const east = bounds.getEast();
    const north = bounds.getNorth();

    const tiles = getTileListForBounds(west, south, east, north, cacheMinZoom, cacheMaxZoom);
    const totalTiles = tiles.length * cacheSelectedLayers.length;
    const estMb = ((totalTiles * 22) / 1024).toFixed(1);
    setCacheCountText(`${totalTiles} тайлов (~${estMb} МБ)`);
  }, [cacheMinZoom, cacheMaxZoom, cacheSelectedLayers, openDropdown]);

  const switchBaseLayer = (layerKey: string, targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map) return;

    localStorage.setItem('liza_last_layer', layerKey);
    setActiveLayer(layerKey);

    if (map.getLayer('base-tiles')) map.removeLayer('base-tiles');
    if (map.getSource('base-source')) map.removeSource('base-source');

    const src = MAP_SOURCES[layerKey] || MAP_SOURCES['ggc-m'];

    map.addSource('base-source', {
      type: 'raster',
      tiles: [src.url],
      tileSize: 256,
      maxzoom: src.maxzoom
    });

    // Всегда размещаем базовую подложку строго ПОД векторными слоями
    const beforeLayerId = map.getLayer('layer-poly-fill') ? 'layer-poly-fill' : undefined;

    map.addLayer(
      {
        id: 'base-tiles',
        type: 'raster',
        source: 'base-source',
        minzoom: 0,
        maxzoom: 24
      },
      beforeLayerId
    );
  };

  useEffect(() => {
    if (!mapCanvasRef.current || mapRef.current) return;

    // Протоколы должны быть зарегистрированы до создания карты (идемпотентно)
    registerLizaGlyphsProtocol();
    registerYandexSatProtocol();
    registerGgcMosaicProtocol();
    registerLizaTileProtocol();

    const canvasContainer = mapCanvasRef.current;

    const savedCenter = localStorage.getItem('liza_map_center');
    const initialCenter = savedCenter ? JSON.parse(savedCenter) : [30.3141, 59.9386];
    const savedZoom = localStorage.getItem('liza_map_zoom');
    const initialZoom = savedZoom ? parseFloat(savedZoom) : 10;

    const map = new maplibregl.Map({
      container: canvasContainer,
      style: {
        version: 8,
        glyphs: 'liza-glyphs://{fontstack}/{range}.pbf',
        sources: {},
        layers: []
      },
      center: initialCenter,
      zoom: initialZoom,
      maxZoom: 24,
      preserveDrawingBuffer: false,
      transformRequest: (url, resourceType) => {
        if (resourceType === 'Tile' || resourceType === 'Image') {
          return { url };
        }
        return { url };
      }
    });

    // События WebGL-контекста не всплывают до контейнера, их нужно вешать на сам canvas
    const glCanvas = map.getCanvas();

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      console.warn('WebGL context lost, recovering...');
    };

    const handleContextRestored = () => {
      console.info('WebGL context restored');
      const m = mapRef.current;
      if (m && isMapLoadedRef.current) {
        try {
          setupMapLayers(m);
          renderAllFeatures(m);
          m.resize();
          m.triggerRepaint();
        } catch (err) {
          console.warn('Error restoring map after context loss:', err);
        }
      }
    };

    glCanvas.addEventListener('webglcontextlost', handleContextLost, false);
    glCanvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    map.on('error', (ev: any) => {
      console.warn('Map error:', ev?.error?.message || ev);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      localStorage.setItem('liza_map_center', JSON.stringify([c.lng, c.lat]));
      localStorage.setItem('liza_map_zoom', map.getZoom().toString());
      setCurrentZoom(Math.round(map.getZoom() * 10) / 10);
    });

    map.on('mousemove', (e) => {
      if (drawingModeRef.current !== 'none') {
        renderDrawPreviewOnly(map, [e.lngLat.lng, e.lngLat.lat]);
      }
    });

    map.on('click', (e) => {
      setContextMenuPos(null);
      setOpenDropdown('none');
      const mode = drawingModeRef.current;
      if (mode === 'none') return;

      const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];

      if (mode === 'Point') {
        const newObj: MapObject = {
          id: `obj_${Date.now()}`,
          type: 'Point',
          name: `Точка ${(searchRef.current?.mapObjects?.length || 0) + 1}`,
          color: activeColorRef.current,
          coordinates: pt
        };
        saveNewObject(newObj);
        setDrawingMode('none');
        drawingModeRef.current = 'none';
      } else if (mode === 'LineString' || mode === 'Polygon') {
        const nextCoords = [...drawCoordsRef.current, pt];
        drawCoordsRef.current = nextCoords;
        setDrawCoords(nextCoords);
        renderDrawPreviewOnly(map, pt);
      } else if (mode === 'Circle') {
        const center = circleCenterRef.current;
        if (!center) {
          circleCenterRef.current = pt;
          setCircleCenter(pt);
          renderDrawPreviewOnly(map, pt);
        } else {
          const from = turf.point(center);
          const to = turf.point(pt);
          const distKmVal = turf.distance(from, to, { units: 'kilometers' });
          const newObj: MapObject = {
            id: `obj_${Date.now()}`,
            type: 'Circle',
            name: `Окружность R=${distKmVal.toFixed(2)}км`,
            color: activeColorRef.current,
            coordinates: center,
            radiusKm: distKmVal
          };
          saveNewObject(newObj);
          setDrawingMode('none');
          drawingModeRef.current = 'none';
          setCircleCenter(null);
          circleCenterRef.current = null;
        }
      }
    });

    map.on('contextmenu', (e) => {
      e.preventDefault();
      setOpenDropdown('none');
      const availableLayers = [
        'layer-points',
        'layer-lines',
        'layer-poly-fill',
        'layer-labels-objects',
        'layer-group-tracks',
        'layer-labels-tracks',
        'layer-transit-lines',
        'layer-labels-transit'
      ].filter(id => !!map.getLayer(id));

      if (availableLayers.length === 0) return;

      const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
        [e.point.x - 12, e.point.y - 12],
        [e.point.x + 12, e.point.y + 12]
      ];

      const features = map.queryRenderedFeatures(bbox, { layers: availableLayers });
      if (features.length > 0) {
        const feat = features[0];
        const objId = feat.properties?.id;
        const itemType = (feat.properties?.itemType as SelectedMapItemType) || 'mapObject';

        if (objId) {
          const curSearch = searchRef.current;
          let targetName = '';
          let targetSub = '';
          let targetColor = '#ff6a00';

          if (itemType === 'mapObject') {
            const targetObj = curSearch?.mapObjects?.find(o => o.id === objId);
            if (targetObj) {
              targetName = targetObj.name;
              targetSub = `Объект: ${targetObj.type}`;
              targetColor = targetObj.color || '#ff6a00';
              if (targetObj.type === 'Point' && targetObj.coordinates) {
                setEditPointCoordsStr(`${targetObj.coordinates[1].toFixed(5)}, ${targetObj.coordinates[0].toFixed(5)}`);
              }
            }
          } else if (itemType === 'task') {
            const targetTask = curSearch?.tasks?.find(t => t.id === objId);
            if (targetTask) {
              targetName = targetTask.groupName || 'Задача';
              targetSub = `Задача (${targetTask.category})`;
              targetColor = targetTask.color || CATEGORY_COLORS[targetTask.category] || '#ff6a00';
            }
          } else if (itemType === 'track') {
            const targetTrack = curSearch?.tracks?.find(t => t.id === objId);
            if (targetTrack) {
              targetName = targetTrack.groupName || 'Трек группы';
              targetSub = `Трек группы (${targetTrack.category})`;
              targetColor = targetTrack.color || CATEGORY_COLORS[targetTrack.category] || '#007acc';
            }
          } else if (itemType === 'transit') {
            const targetRoute = allTransitRoutes.find(r => r.route_id === objId);
            targetName = targetRoute ? `Маршрут №${targetRoute.route_short_name}` : `Маршрут ${objId}`;
            targetSub = targetRoute?.route_long_name || 'Общественный транспорт';
            targetColor = curSearch?.transitRouteColors?.[objId] || '#ff6a00';
          }

          if (targetName) {
            setSelectedItem({
              id: objId,
              type: itemType,
              name: targetName,
              subTitle: targetSub,
              color: targetColor
            });
            setEditItemName(targetName);
            setContextMenuPos({ x: e.point.x, y: e.point.y });
          }
        }
      }
    });

    map.on('load', () => {
      mapRef.current = map;
      if (mapCanvasRef.current) (mapCanvasRef.current as any)._mapInstance = map;
      isMapLoadedRef.current = true;
      map.resize();

      // 1. Создаем векторные слои и GeoJSON-источники
      setupMapLayers(map);
      // 2. Добавляем базовую карту строго ПОД векторные слои
      switchBaseLayer(activeLayer, map);
      // 3. Заполняем слои объектами и треками
      renderAllFeatures(map);

      if (searchRef.current?.mapObjects?.length > 0 || searchRef.current?.general?.points?.length > 0) {
        fitToAllFeatures(map);
        hasFittedRef.current = searchRef.current?.id || null;
      }
    });

    return () => {
      glCanvas.removeEventListener('webglcontextlost', handleContextLost);
      glCanvas.removeEventListener('webglcontextrestored', handleContextRestored);
      map.remove();
      mapRef.current = null;
      isMapLoadedRef.current = false;
    };
  }, [renderDrawPreviewOnly, setupMapLayers, renderAllFeatures, fitToAllFeatures]);

  const handleAddressSearch = async () => {
    if (!searchQuery.trim() || !mapRef.current) return;

    const parsed = parseCoordinates(searchQuery);
    if (parsed) {
      placeSearchMarker(parsed);
      setSearchResults([]);
      return;
    }

    setIsSearching(true);
    try {
      const bounds = mapRef.current.getBounds();
      const west = bounds.getWest();
      const south = bounds.getSouth();
      const east = bounds.getEast();
      const north = bounds.getNorth();

      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchQuery)}&viewbox=${west},${north},${east},${south}&bounded=0&limit=5&accept-language=ru`;
      const resp = await fetch(nomUrl, { headers: { 'User-Agent': 'LizaSearchAssistant/1.0' } });
      const data = await resp.json();

      if (data && data.length > 0) {
        const results = data.map((item: any) => ({
          name: item.display_name,
          coords: [parseFloat(item.lon), parseFloat(item.lat)] as [number, number]
        }));
        setSearchResults(results);
        placeSearchMarker(results[0].coords);
      } else {
        setSearchResults([]);
        alert('По заданному запросу адреса не найдены.');
      }
    } catch (e: any) {
      alert('Ошибка при поиске адреса: ' + e?.message);
    } finally {
      setIsSearching(false);
    }
  };

  const placeSearchMarker = (coords: [number, number]) => {
    if (!mapRef.current) return;
    if (searchMarkerRef.current) searchMarkerRef.current.remove();

    const m = new maplibregl.Marker({ color: '#ff6a00' })
      .setLngLat(coords)
      .addTo(mapRef.current);

    searchMarkerRef.current = m;
    mapRef.current.flyTo({ center: coords, zoom: 15 });
  };

  const clearSearch = () => {
    setSearchQuery('');
    setSearchResults([]);
    if (searchMarkerRef.current) {
      searchMarkerRef.current.remove();
      searchMarkerRef.current = null;
    }
  };

  const startOfflineCache = async () => {
    if (!mapRef.current) return;

    const bounds = mapRef.current.getBounds();
    const west = bounds.getWest();
    const south = bounds.getSouth();
    const east = bounds.getEast();
    const north = bounds.getNorth();

    const tiles = getTileListForBounds(west, south, east, north, cacheMinZoom, cacheMaxZoom);
    if (tiles.length === 0 || cacheSelectedLayers.length === 0) {
      alert('Не выбрано ни одной подложки или диапазон зума пуст.');
      return;
    }

    const abortController = new AbortController();
    cacheAbortControllerRef.current = abortController;
    setIsCaching(true);
    setIsCachePaused(false);
    setCacheProgress(0);

    try {
      const cache = await caches.open(CACHE_NAME);

      const urlsToDownload: string[] = [];
      for (const layerKey of cacheSelectedLayers) {
        const src = MAP_SOURCES[layerKey];
        if (!src) continue;

        for (const t of tiles) {
          if (layerKey === 'yandex-sat') {
            const yaTileY = Math.floor(yandexTileYFromLat(latFromMercatorY(t.y, t.z), t.z));
            urlsToDownload.push(
              `https://core-sat.maps.yandex.net/tiles?l=sat&x=${t.x}&y=${yaTileY}&z=${t.z}&lang=ru_RU`
            );
          } else if (layerKey === 'ggc-m') {
            const tmsY = Math.pow(2, t.z) - 1 - t.y;
            let l = 'ggc1000';
            if (t.z <= 10) l = 'ggc2000';
            else if (t.z >= 11 && t.z <= 12) l = 'ggc1000';
            else if (t.z >= 13 && t.z <= 14) l = 'ggc500';
            else if (t.z >= 15) l = 'ggc250';
            const sub = ['a', 'b', 'c'][(t.x + t.y) % 3];
            urlsToDownload.push(`https://${sub}.tiles.nakarte.me/${l}/${t.z}/${t.x}/${tmsY}`);
          } else {
            let rawUrl = src.url.replace(/^liza-tile:\/\//, '');
            let u = rawUrl
              .replace('{z}', t.z.toString())
              .replace('{x}', t.x.toString())
              .replace('{y}', t.y.toString());

            if (u.includes('{quadkey}')) {
              u = u.replace('{quadkey}', tile2quadkey(t.x, t.y, t.z));
            }
            urlsToDownload.push(u);
          }
        }
      }

      const uniqueUrls = Array.from(new Set(urlsToDownload));
      const total = uniqueUrls.length;
      let completed = 0;
      let activeNetworkFailures = 0;
      const CONCURRENCY = 6;

      const downloadTile = async (url: string) => {
        if (abortController.signal.aborted) return;

        while (cachePausedRef.current) {
          if (abortController.signal.aborted) return;
          await new Promise(r => setTimeout(r, 200));
        }

        const match = await cache.match(url);
        if (match) {
          completed++;
          setCacheProgress(Math.round((completed / total) * 100));
          return;
        }

        let success = false;
        while (!success && !abortController.signal.aborted) {
          while (cachePausedRef.current) {
            if (abortController.signal.aborted) return;
            await new Promise(r => setTimeout(r, 200));
          }

          try {
            const headers: Record<string, string> = {};
            if (url.includes('nakarte.me')) {
              headers['Referer'] = 'https://nakarte.me/';
            }
            const resp = await fetch(url, {
              signal: abortController.signal,
              mode: 'cors',
              headers
            });

            if (resp.ok) {
              await cache.put(url, resp.clone());
              success = true;
              completed++;
              setCacheProgress(Math.round((completed / total) * 100));
              if (activeNetworkFailures > 0) {
                activeNetworkFailures = 0;
                setCacheStatusBanner('Связь восстановлена, загрузка продолжается...');
              }
            } else if (resp.status === 404) {
              success = true;
              completed++;
              setCacheProgress(Math.round((completed / total) * 100));
            } else {
              await new Promise(r => setTimeout(r, 1200));
            }
          } catch {
            if (abortController.signal.aborted) return;
            activeNetworkFailures++;
            setCacheStatusBanner('⚠️ Связь потеряна. Ожидание интернета...');
            await new Promise(r => setTimeout(r, 2500));
          }
        }
      };

      let index = 0;
      const worker = async () => {
        while (index < uniqueUrls.length) {
          if (abortController.signal.aborted) break;
          const url = uniqueUrls[index++];
          await downloadTile(url);
        }
      };

      const workers = Array.from({ length: CONCURRENCY }, () => worker());
      await Promise.all(workers);

      if (!abortController.signal.aborted) {
        setCacheStatusBanner(`Кэш сохранён: ${completed} тайлов`);
        setTimeout(() => setCacheStatusBanner(null), 4000);
      }
    } catch (err: any) {
      if (!abortController.signal.aborted) {
        alert('Ошибка кэширования: ' + (err?.message || err));
      }
    } finally {
      setIsCaching(false);
      setIsCachePaused(false);
      cacheAbortControllerRef.current = null;
    }
  };

  const cancelOfflineCache = () => {
    if (cacheAbortControllerRef.current) {
      cacheAbortControllerRef.current.abort();
      cacheAbortControllerRef.current = null;
    }
    setIsCaching(false);
    setIsCachePaused(false);
  };

  const togglePauseCache = () => {
    setIsCachePaused(prev => !prev);
  };

  const handleConfirmClearCache = async () => {
    try {
      await caches.delete(CACHE_NAME);
      yandexRawTileCache.clear();
      setShowClearConfirm(false);
      setCacheProgress(0);
      setCacheStatusBanner('Офлайн-кэш полностью удалён');
      setTimeout(() => setCacheStatusBanner(null), 4000);
    } catch (err: any) {
      alert('Ошибка при очистке кэша: ' + (err?.message || err));
    }
  };

  const updateItemColor = (id: string, itemType: SelectedMapItemType, newColor: string) => {
    const curSearch = searchRef.current;
    if (!curSearch) return;

    let updatedSearch = { ...curSearch };

    if (itemType === 'mapObject') {
      updatedSearch.mapObjects = (curSearch.mapObjects || []).map(o =>
        o.id === id ? { ...o, color: newColor } : o
      );
    } else if (itemType === 'task') {
      updatedSearch.tasks = (curSearch.tasks || []).map(t =>
        t.id === id ? { ...t, color: newColor } : t
      );
    } else if (itemType === 'track') {
      updatedSearch.tracks = (curSearch.tracks || []).map(t =>
        t.id === id ? { ...t, color: newColor } : t
      );
    } else if (itemType === 'transit') {
      updatedSearch.transitRouteColors = {
        ...(curSearch.transitRouteColors || {}),
        [id]: newColor
      };
    }

    updatedSearch.updated_at = new Date().toISOString();
    searchRef.current = updatedSearch;
    onChange(updatedSearch);

    setSelectedItem(prev => (prev && prev.id === id ? { ...prev, color: newColor } : prev));

    if (mapRef.current && isMapLoadedRef.current) {
      renderAllFeatures(mapRef.current);
    }
  };

  const updateItemName = (id: string, itemType: SelectedMapItemType, newName: string) => {
    const curSearch = searchRef.current;
    if (!curSearch) return;

    let updatedSearch = { ...curSearch };

    if (itemType === 'mapObject') {
      updatedSearch.mapObjects = (curSearch.mapObjects || []).map(o =>
        o.id === id ? { ...o, name: newName } : o
      );
    } else if (itemType === 'task') {
      updatedSearch.tasks = (curSearch.tasks || []).map(t =>
        t.id === id ? { ...t, groupName: newName } : t
      );
    } else if (itemType === 'track') {
      updatedSearch.tracks = (curSearch.tracks || []).map(t =>
        t.id === id ? { ...t, groupName: newName } : t
      );
    }

    updatedSearch.updated_at = new Date().toISOString();
    searchRef.current = updatedSearch;
    onChange(updatedSearch);

    setSelectedItem(prev => (prev && prev.id === id ? { ...prev, name: newName } : prev));

    if (mapRef.current && isMapLoadedRef.current) {
      renderAllFeatures(mapRef.current);
    }
  };

  const deleteCurrentItem = (id: string, itemType: SelectedMapItemType) => {
    const curSearch = searchRef.current;
    if (!curSearch) return;

    let updatedSearch = { ...curSearch };

    if (itemType === 'mapObject') {
      updatedSearch.mapObjects = (curSearch.mapObjects || []).filter(o => o.id !== id);
    } else if (itemType === 'task') {
      updatedSearch.tasks = (curSearch.tasks || []).map(t =>
        t.id === id ? { ...t, visibleOnMap: false } : t
      );
    } else if (itemType === 'track') {
      updatedSearch.tracks = (curSearch.tracks || []).map(t =>
        t.id === id ? { ...t, visibleOnMap: false } : t
      );
    } else if (itemType === 'transit') {
      if (onToggleTransitRoute) {
        onToggleTransitRoute(id);
      }
    }

    updatedSearch.updated_at = new Date().toISOString();
    searchRef.current = updatedSearch;
    onChange(updatedSearch);

    setSelectedItem(null);
    setContextMenuPos(null);

    if (mapRef.current && isMapLoadedRef.current) {
      renderAllFeatures(mapRef.current);
    }
  };

  const updatePointCoordsByString = (id: string, coordStr: string) => {
    setEditPointCoordsStr(coordStr);
    const parsed = parseCoordinates(coordStr);
    if (parsed) {
      const updatedList = (search.mapObjects || []).map(o => (o.id === id ? { ...o, coordinates: parsed } : o));
      onChange({ ...search, mapObjects: updatedList, updated_at: new Date().toISOString() });
    }
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%'
      }}
    >
      <div
        ref={mapCanvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          cursor: (drawingMode !== 'none' || editingObjectId !== null) ? 'crosshair' : 'default'
        }}
      />

      {openDropdown !== 'none' && (
        <div
          onClick={() => {
            setOpenDropdown('none');
            setShowClearConfirm(false);
          }}
          style={{ position: 'absolute', inset: 0, zIndex: 15 }}
        />
      )}

      {/* ВЕРХНЯЯ ПАНЕЛЬ ИНСТРУМЕНТОВ */}
      <div style={{
        position: 'absolute', top: 12, left: 12, zIndex: 20,
        display: 'flex', gap: 6, alignItems: 'center',
        backgroundColor: 'var(--bg-secondary)', padding: '6px 10px',
        borderRadius: 6, border: '1px solid var(--border-color)', boxShadow: '0 2px 10px rgba(0,0,0,0.5)'
      }}>
        {editingObjectId ? (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            backgroundColor: 'rgba(255,106,0,0.15)', padding: '3px 8px', borderRadius: 4,
            border: '1px solid var(--accent-orange)'
          }}>
            <span style={{ fontSize: 12, color: 'var(--accent-orange)', fontWeight: 600 }}>
              Редактирование: {searchRef.current?.mapObjects?.find(o => o.id === editingObjectId)?.name || 'Объект'}
            </span>
            <button className="primary" onClick={finishEditingGeometry} title="Завершить и сохранить (Enter)">
              <Check size={14} /> Готово (Enter)
            </button>
            <button onClick={cancelEditingGeometry} title="Отменить изменения (Esc)">
              <X size={14} /> Отмена (Esc)
            </button>
          </div>
        ) : (
          <>
            <div style={{ position: 'relative' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  placeholder="Адрес или координаты..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddressSearch()}
                  style={{ width: 200 }}
                />
                {searchQuery && <button style={{ padding: 4 }} onClick={clearSearch}>✕</button>}
                <button onClick={handleAddressSearch} disabled={isSearching}>
                  <Search size={14} />
                </button>
              </div>

              {searchResults.length > 1 && (
                <div style={{
                  position: 'absolute', top: 36, left: 0, width: 340, backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)', borderRadius: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                  zIndex: 30, display: 'flex', flexDirection: 'column', maxHeight: 200, overflowY: 'auto'
                }}>
                  {searchResults.map((res, idx) => (
                    <div
                      key={idx}
                      onClick={() => {
                        placeSearchMarker(res.coords);
                        setSearchResults([]);
                      }}
                      style={{
                        padding: '8px 10px', borderBottom: '1px solid var(--border-color)',
                        fontSize: 11, cursor: 'pointer'
                      }}
                      onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--bg-tertiary)')}
                      onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
                    >
                      {res.name}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ width: 1, height: 20, backgroundColor: 'var(--border-color)' }} />

            <div style={{ position: 'relative' }}>
              <button onClick={() => setOpenDropdown(openDropdown === 'maps' ? 'none' : 'maps')}>
                <Layers size={14} color="var(--accent-orange)" />
                <span>{MAP_SOURCES[activeLayer]?.name.split(' (')[0] || 'Карта'}</span>
              </button>
              {openDropdown === 'maps' && (
                <div style={{
                  position: 'absolute', top: 34, left: 0, backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)', borderRadius: 6, padding: 8, width: 280, zIndex: 30,
                  display: 'flex', flexDirection: 'column', gap: 4, boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
                  maxHeight: 'calc(100vh - 120px)', overflowY: 'auto'
                }}>
                  <span style={{ fontWeight: 600, fontSize: 11, color: 'var(--text-muted)', padding: '2px 6px' }}>
                    Картографическая подложка:
                  </span>
                  {Object.entries(MAP_SOURCES).map(([k, v]) => {
                    const isSelected = activeLayer === k;
                    return (
                      <button
                        key={k}
                        onClick={() => {
                          switchBaseLayer(k);
                          setOpenDropdown('none');
                        }}
                        style={{
                          justifyContent: 'flex-start',
                          textAlign: 'left',
                          padding: '6px 10px',
                          borderRadius: 4,
                          backgroundColor: isSelected ? 'rgba(255,106,0,0.15)' : 'transparent',
                          borderColor: isSelected ? 'var(--accent-orange)' : 'transparent',
                          color: isSelected ? 'var(--accent-orange)' : 'var(--text-main)',
                          fontWeight: isSelected ? 600 : 400
                        }}
                      >
                        {v.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button onClick={() => fitToAllFeatures()} title="Вся зона поиска">
              <Maximize2 size={14} /> Вся зона
            </button>

            <div style={{ width: 1, height: 20, backgroundColor: 'var(--border-color)' }} />

            <button
              className={drawingMode === 'Point' ? 'primary' : ''}
              onClick={() => { setDrawingMode('Point'); setDrawCoords([]); }}
              title="Поставить точку"
            >
              <MapPin size={15} />
            </button>
            <button
              className={drawingMode === 'LineString' ? 'primary' : ''}
              onClick={() => { setDrawingMode('LineString'); setDrawCoords([]); }}
              title="Нарисовать трек"
            >
              <Navigation size={15} />
            </button>
            <button
              className={drawingMode === 'Polygon' ? 'primary' : ''}
              onClick={() => { setDrawingMode('Polygon'); setDrawCoords([]); }}
              title="Нарисовать область"
            >
              <Square size={15} />
            </button>
            <button
              className={drawingMode === 'Circle' ? 'primary' : ''}
              onClick={() => { setDrawingMode('Circle'); setCircleCenter(null); }}
              title="Нарисовать окружность"
            >
              <Circle size={15} />
            </button>

            <input
              type="color"
              value={activeColor}
              onChange={e => setActiveColor(e.target.value)}
              style={{ width: 22, height: 22, padding: 0, border: 'none', cursor: 'pointer', background: 'transparent' }}
              title="Цвет создаваемых объектов"
            />

            {drawingMode !== 'none' && (
              <button className="primary" onClick={finishDrawing} title="Завершить (Enter)">
                Готово (Enter)
              </button>
            )}

            <div style={{ width: 1, height: 20, backgroundColor: 'var(--border-color)' }} />

            <div style={{ position: 'relative' }}>
              <button onClick={() => setOpenDropdown(openDropdown === 'text' ? 'none' : 'text')}>
                <Type size={14} /> Шрифт
              </button>
              {openDropdown === 'text' && (
                <div style={{
                  position: 'absolute', top: 34, left: 0, backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)', borderRadius: 6, padding: 10, width: 220, zIndex: 30,
                  display: 'flex', flexDirection: 'column', gap: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.5)'
                }}>
                  <span style={{ fontWeight: 600, fontSize: 12 }}>Обводка текста:</span>
                  <select value={fontEffect} onChange={e => setFontEffect(e.target.value as TextStrokeStyle)}>
                    <option value="dark">Тёмная обводка</option>
                    <option value="light">Светлая обводка</option>
                    <option value="none">Без обводки</option>
                  </select>

                  <span style={{ fontWeight: 600, fontSize: 12 }}>Толщина шрифта (букв):</span>
                  <select value={fontWeight} onChange={e => setFontWeight(e.target.value as any)}>
                    <option value="bold">Жирный (Bold)</option>
                    <option value="normal">Обычный (Regular)</option>
                  </select>

                  <span style={{ fontWeight: 600, fontSize: 12 }}>Толщина обводки:</span>
                  <select value={haloThickness} onChange={e => setHaloThickness(e.target.value as any)}>
                    <option value="thin">Тонкая (1.5 px)</option>
                    <option value="medium">Средняя (2.5 px)</option>
                    <option value="thick">Широкая (3.5 px)</option>
                  </select>

                  <span style={{ fontWeight: 600, fontSize: 12 }}>Размер шрифта:</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <button style={{ flex: 1 }} onClick={() => setFontSizeRatio(r => Math.max(0.7, r - 0.1))}>-</button>
                    <span>{Math.round(fontSizeRatio * 100)}%</span>
                    <button style={{ flex: 1 }} onClick={() => setFontSizeRatio(r => Math.min(1.8, r + 0.1))}>+</button>
                  </div>
                </div>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <button onClick={() => setOpenDropdown(openDropdown === 'labels' ? 'none' : 'labels')}>
                <Sliders size={14} /> Подписи
              </button>
              {openDropdown === 'labels' && (
                <div style={{
                  position: 'absolute', top: 34, left: 0, backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)', borderRadius: 6, padding: 10, width: 200, zIndex: 30,
                  display: 'flex', flexDirection: 'column', gap: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.5)'
                }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={showLabels.objects} onChange={e => setShowLabels({ ...showLabels, objects: e.target.checked })} />
                    Названия объектов
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={showLabels.tasks} onChange={e => setShowLabels({ ...showLabels, tasks: e.target.checked })} />
                    Названия задач
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={showLabels.tracks} onChange={e => setShowLabels({ ...showLabels, tracks: e.target.checked })} />
                    Названия треков
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={showLabels.points} onChange={e => setShowLabels({ ...showLabels, points: e.target.checked })} />
                    Точки поиска
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={showLabels.testimonies} onChange={e => setShowLabels({ ...showLabels, testimonies: e.target.checked })} />
                    Свидетельства
                  </label>
                </div>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <button onClick={() => setOpenDropdown(openDropdown === 'layers' ? 'none' : 'layers')}>
                <Eye size={14} /> Слои
              </button>
              {openDropdown === 'layers' && (
                <div style={{
                  position: 'absolute', top: 34, left: 0, backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)', borderRadius: 6, padding: 10, width: 190, zIndex: 30,
                  display: 'flex', flexDirection: 'column', gap: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.5)'
                }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={visibility.points} onChange={e => setVisibility({ ...visibility, points: e.target.checked })} />
                    Точки поиска
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={visibility.testimonies} onChange={e => setVisibility({ ...visibility, testimonies: e.target.checked })} />
                    Свидетельства
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={visibility.tasks} onChange={e => setVisibility({ ...visibility, tasks: e.target.checked })} />
                    Задачи групп
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={visibility.tracks} onChange={e => setVisibility({ ...visibility, tracks: e.target.checked })} />
                    Треки групп
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={visibility.transit} onChange={e => setVisibility({ ...visibility, transit: e.target.checked })} />
                    Транспорт СПб
                  </label>
                </div>
              )}
            </div>

            <div style={{ position: 'relative' }}>
              <button onClick={() => setOpenDropdown(openDropdown === 'cache' ? 'none' : 'cache')}>
                <DownloadCloud size={14} /> Кэш
              </button>
              {openDropdown === 'cache' && (
                <div style={{
                  position: 'absolute',
                  top: 34,
                  right: 0,
                  left: 'auto',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 6,
                  padding: 12,
                  width: 320,
                  zIndex: 30,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  boxShadow: '0 4px 16px rgba(0,0,0,0.6)',
                  maxHeight: 'calc(100vh - 80px)',
                  overflowY: 'auto'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 12 }}>Кэширование зоны поиска</span>
                    <button style={{ border: 'none', background: 'transparent', padding: 2 }} onClick={() => setOpenDropdown('none')}>
                      <X size={15} />
                    </button>
                  </div>

                  {cacheStatusBanner && (
                    <div style={{
                      padding: '6px 10px', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 6,
                      backgroundColor: 'rgba(40,167,69,0.15)', border: '1px solid var(--accent-green)',
                      color: 'var(--accent-green)', fontSize: 11
                    }}>
                      <CheckCircle2 size={14} />
                      <span>{cacheStatusBanner}</span>
                    </div>
                  )}

                  <p style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Реальное скачивание тайлов видимого экрана в дисковое хранилище (Cache API) для работы в лесу без связи.
                  </p>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Подложки:
                    </label>
                    <div style={{ maxHeight: 90, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {Object.entries(MAP_SOURCES).map(([k, v]) => (
                        <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                          <input
                            type="checkbox"
                            checked={cacheSelectedLayers.includes(k)}
                            disabled={isCaching}
                            onChange={e => {
                              if (e.target.checked) setCacheSelectedLayers(prev => [...prev, k]);
                              else setCacheSelectedLayers(prev => prev.filter(x => x !== k));
                            }}
                          />
                          {v.name}
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Диапазон зума:
                    </label>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <div style={{ flex: 1 }}>
                        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Мин Z:</span>
                        <input
                          type="number"
                          min={6}
                          max={cacheMaxZoom}
                          value={cacheMinZoom}
                          disabled={isCaching}
                          onChange={e => setCacheMinZoom(Math.max(6, parseInt(e.target.value) || 6))}
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div style={{ flex: 1 }}>
                        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Макс Z:</span>
                        <input
                          type="number"
                          min={cacheMinZoom}
                          max={18}
                          value={cacheMaxZoom}
                          disabled={isCaching}
                          onChange={e => setCacheMaxZoom(Math.min(18, parseInt(e.target.value) || 18))}
                          style={{ width: '100%' }}
                        />
                      </div>
                    </div>
                  </div>

                  <div style={{ fontSize: 11, color: 'var(--accent-orange)', backgroundColor: 'var(--bg-tertiary)', padding: '4px 8px', borderRadius: 4 }}>
                    Расчёт: <strong>{cacheCountText}</strong>
                  </div>

                  {isCaching ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                        <span>{isCachePaused ? 'Приостановлено' : 'Загрузка тайлов...'}</span>
                        <span>{cacheProgress}%</span>
                      </div>
                      <div style={{ height: 6, backgroundColor: 'var(--bg-tertiary)', borderRadius: 3, overflow: 'hidden' }}>
                        <div style={{ width: `${cacheProgress}%`, height: '100%', backgroundColor: 'var(--accent-orange)' }} />
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button style={{ flex: 1, justifyContent: 'center' }} onClick={togglePauseCache}>
                          {isCachePaused ? <><Play size={13} /> Продолжить</> : <><Pause size={13} /> Пауза</>}
                        </button>
                        <button style={{ flex: 1, justifyContent: 'center', color: 'var(--accent-red)' }} onClick={cancelOfflineCache}>
                          Отмена
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className="primary"
                      onClick={startOfflineCache}
                      disabled={cacheSelectedLayers.length === 0}
                      style={{ justifyContent: 'center' }}
                    >
                      <DownloadCloud size={13} /> Скачать видимую зону
                    </button>
                  )}

                  {showClearConfirm ? (
                    <div style={{
                      backgroundColor: 'rgba(220,53,69,0.15)', border: '1px solid var(--accent-red)',
                      borderRadius: 4, padding: 8, display: 'flex', flexDirection: 'column', gap: 6
                    }}>
                      <span style={{ fontSize: 11, color: 'var(--text-main)', fontWeight: 500 }}>
                        Удалить все сохранённые офлайн-карты из памяти приложения?
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          style={{ flex: 1, backgroundColor: 'var(--accent-red)', borderColor: 'var(--accent-red)', color: '#fff', justifyContent: 'center', padding: '4px 8px', fontSize: 11 }}
                          onClick={handleConfirmClearCache}
                        >
                          Да, удалить
                        </button>
                        <button
                          style={{ flex: 1, justifyContent: 'center', padding: '4px 8px', fontSize: 11 }}
                          onClick={() => setShowClearConfirm(false)}
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      style={{ color: 'var(--accent-red)', justifyContent: 'center' }}
                      onClick={() => setShowClearConfirm(true)}
                      disabled={isCaching}
                    >
                      <Trash2 size={13} /> Очистить кэш с диска
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <div style={{
        position: 'absolute', top: 12, right: 12, zIndex: 20,
        display: 'flex', flexDirection: 'column', gap: 4,
        backgroundColor: 'var(--bg-secondary)', padding: 4, borderRadius: 6,
        border: '1px solid var(--border-color)', boxShadow: '0 2px 8px rgba(0,0,0,0.4)'
      }}>
        <button style={{ padding: 6 }} onClick={() => mapRef.current?.zoomIn()} title="Приблизить">
          <Plus size={16} />
        </button>
        <button style={{ padding: 6 }} onClick={() => mapRef.current?.zoomOut()} title="Отдалить">
          <Minus size={16} />
        </button>
        <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--text-muted)', paddingTop: 2 }}>
          Z {currentZoom}
        </div>
      </div>

      {selectedItem && contextMenuPos && !editingObjectId && (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: Math.min(contextMenuPos.y, window.innerHeight - 340),
            left: Math.min(contextMenuPos.x, window.innerWidth - 310),
            zIndex: 40,
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)',
            borderRadius: 6,
            padding: 12,
            width: 290,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-orange)' }}>
              {selectedItem.subTitle || 'Свойства объекта'}
            </span>
            <button style={{ border: 'none', background: 'transparent', padding: 2 }} onClick={() => setContextMenuPos(null)}>
              <X size={15} />
            </button>
          </div>

          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Название:</label>
            <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
              <input
                style={{ width: '100%' }}
                value={editItemName}
                readOnly={selectedItem.type === 'transit'}
                onChange={e => setEditItemName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && updateItemName(selectedItem.id, selectedItem.type, editItemName)}
              />
              {selectedItem.type !== 'transit' && (
                <button
                  style={{ padding: 4 }}
                  onClick={() => updateItemName(selectedItem.id, selectedItem.type, editItemName)}
                  title="Сохранить имя"
                >
                  <Check size={14} />
                </button>
              )}
            </div>
          </div>

          {selectedItem.type === 'mapObject' && (
            <>
              {searchRef.current?.mapObjects?.find(o => o.id === selectedItem.id)?.type === 'Point' && (
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Координаты (lat, lon):</label>
                  <input
                    style={{ width: '100%', marginTop: 2 }}
                    value={editPointCoordsStr}
                    onChange={e => updatePointCoordsByString(selectedItem.id, e.target.value)}
                    placeholder="59.9386, 30.3141"
                  />
                </div>
              )}

              <button
                className="primary"
                style={{ justifyContent: 'center' }}
                onClick={(e) => {
                  e.stopPropagation();
                  const targetObj = searchRef.current?.mapObjects?.find(o => o.id === selectedItem.id);
                  if (targetObj) {
                    startEditingGeometry(targetObj);
                  }
                }}
              >
                <Edit2 size={13} /> Редактировать на карте
              </button>
            </>
          )}

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Палитра (15 цветов):</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Свой цвет:</span>
                <input
                  type="color"
                  value={selectedItem.color}
                  onChange={e => updateItemColor(selectedItem.id, selectedItem.type, e.target.value)}
                  style={{ width: 22, height: 22, padding: 0, border: 'none', cursor: 'pointer', background: 'transparent' }}
                  title="Пипетка цвета"
                />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
              {PRESET_COLORS.map(c => (
                <div
                  key={c}
                  onClick={() => updateItemColor(selectedItem.id, selectedItem.type, c)}
                  style={{
                    height: 20, backgroundColor: c, borderRadius: 3, cursor: 'pointer',
                    border: selectedItem.color === c ? '2px solid #fff' : '1px solid rgba(0,0,0,0.2)'
                  }}
                />
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            {selectedItem.type === 'mapObject' ? (
              <button
                style={{ color: 'var(--accent-red)', flex: 1, justifyContent: 'center' }}
                onClick={() => deleteCurrentItem(selectedItem.id, selectedItem.type)}
              >
                <Trash2 size={13} /> Удалить объект
              </button>
            ) : (
              <button
                style={{ color: 'var(--accent-red)', flex: 1, justifyContent: 'center' }}
                onClick={() => deleteCurrentItem(selectedItem.id, selectedItem.type)}
              >
                <Eye size={13} /> Скрыть с карты
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};