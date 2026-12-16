import React, { useEffect, useRef, useState, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as turf from '@turf/turf';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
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
  Maximize2, Type, Sliders, DownloadCloud, Plus, Minus, X, Trash2, Check, Edit2, Layers, Pause, Play, CheckCircle2,
  ExternalLink, Copy, Loader2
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
  '2gis': {
    name: '2ГИС (Схема)',
    url: 'liza-tile://https://tile2.maps.2gis.com/tiles?x={x}&y={y}&z={z}&v=1',
    maxzoom: 18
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

// ============================================================================
// 4. НАКЛАДЫВАЕМЫЕ СЛОИ (OVERLAYS) ПОВЕРХ ПОДЛОЖКИ
// ============================================================================
const OVERLAY_SOURCES: Record<string, { name: string; url: string; maxzoom: number }> = {
  'wikimapia': {
    name: 'Wikimapia (объекты и подписи)',
    url: 'wikimapia://{z}/{x}/{y}',
    maxzoom: 18
  }
};

const OVERLAY_LAYER_IDS = Object.keys(OVERLAY_SOURCES).map(k => `overlay-${k}`);

function getWikimapiaTileUrl(x: number, y: number, z: number): string {
  // Сервера i0..i15 распределяются по координатам тайла
  const n = (x % 4) + (y % 4) * 4;
  return `https://i${n}.wikimapia.org/?x=${x}&y=${y}&zoom=${z}&r=0&type=hybrid&lng=1`;
}

let isWikimapiaProtocolRegistered = false;

function registerWikimapiaProtocol() {
  if (isWikimapiaProtocolRegistered) return;
  isWikimapiaProtocolRegistered = true;

  try {
    maplibregl.addProtocol('wikimapia', async (params, abortController) => {
      const re = /wikimapia:\/\/(\d+)\/(\d+)\/(\d+)/;
      const match = params.url.match(re);
      if (!match) throw new Error('Invalid Wikimapia URL');

      const z = parseInt(match[1], 10);
      const x = parseInt(match[2], 10);
      const y = parseInt(match[3], 10);

      const tileUrl = getWikimapiaTileUrl(x, y, z);
      const cache = await caches.open(CACHE_NAME);

      let resp = await cache.match(tileUrl);
      if (!resp) {
        resp = await fetch(tileUrl, { signal: abortController.signal, mode: 'cors' });
        if (resp.ok) {
          cache.put(tileUrl, resp.clone()).catch(() => {});
        }
      }

      if (!resp || !resp.ok) {
        throw new Error(`Wikimapia tile error ${resp?.status}`);
      }

      const data = await resp.arrayBuffer();
      return { data };
    });
  } catch (err) {
    console.warn('Protocol wikimapia already registered:', err);
  }
}

// ============================================================================
// 5. WIKIMAPIA API: КЛИКАБЕЛЬНЫЕ ОБЪЕКТЫ (НАЗВАНИЯ И ОПИСАНИЯ)
// ============================================================================
const WIKIMAPIA_API_BASE = 'https://api.wikimapia.org/';
const WIKIMAPIA_GRID_ZOOM = 14;           // Сетка, по которой запрашиваются объекты
const WIKIMAPIA_MIN_VIEW_ZOOM = 14;       // С какого зума карты подгружать объекты
const WIKIMAPIA_MAX_TILES_PER_VIEW = 16;  // Ограничение запросов за одно перемещение карты
const WIKIMAPIA_MAX_PAGES = 3;            // Не более 300 объектов на тайл сетки
const WIKIMAPIA_PAGE_SIZE = 100;          // Максимум, который отдаёт API за страницу
const WIKIMAPIA_MAX_STORE = 6000;         // Предел объектов в памяти
const WIKIMAPIA_REQUEST_DELAY_MS = 250;   // Пауза между сетевыми запросами (бережём лимиты ключа)
const WIKIMAPIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const WIKIMAPIA_CACHE_PREFIX = 'https://liza.local/wikimapia';
const WIKIMAPIA_HIGHLIGHT_COLOR = '#00b4ff';

interface WikimapiaPlace {
  id: number;
  title: string;
  polygon: [number, number][];
  center: [number, number];
  area: number;
  url: string;
}

interface WikimapiaPlaceDetails {
  id: number;
  title: string;
  description: string;
  address: string;
  tags: string[];
  photos: { thumb: string; full: string }[];
  url: string;
  wikipedia: string;
}

interface WikimapiaPanelState {
  place: WikimapiaPlace;
  details: WikimapiaPlaceDetails | null;
  loading: boolean;
  error: string | null;
}

const wikimapiaPlacesStore = new Map<number, WikimapiaPlace>();
const wikimapiaLoadedTiles = new Set<string>();
const wikimapiaDetailsMemCache = new Map<number, WikimapiaPlaceDetails>();

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Описания Wikimapia могут содержать HTML-сущности и теги — выводим только чистый текст
function decodeHtmlText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n');
  if (!/[<&]/.test(str)) return str.trim();
  try {
    const doc = new DOMParser().parseFromString(str, 'text/html');
    return (doc.body.textContent || '').trim();
  } catch {
    return str.trim();
  }
}

function normalizeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let u = raw.trim();
  if (u.startsWith('//')) u = 'https:' + u;
  if (u.startsWith('http://')) u = 'https://' + u.slice(7);
  return u;
}

function formatAreaText(areaSqM: number): string {
  if (!Number.isFinite(areaSqM) || areaSqM <= 0) return '—';
  if (areaSqM < 10_000) return `${Math.round(areaSqM)} кв. м`;
  if (areaSqM < 1_000_000) return `${(areaSqM / 10_000).toFixed(2)} га`;
  return `${(areaSqM / 1_000_000).toFixed(2)} кв. км`;
}

function normalizeWikimapiaPolygon(raw: any): [number, number][] | null {
  if (!Array.isArray(raw)) return null;
  const ring: [number, number][] = [];
  raw.forEach((p: any) => {
    const lon = parseFloat(p?.x);
    const lat = parseFloat(p?.y);
    if (Number.isFinite(lon) && Number.isFinite(lat)) ring.push([lon, lat]);
  });
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring.length >= 4 ? ring : null;
}

function normalizeWikimapiaPlace(raw: any): WikimapiaPlace | null {
  const id = parseInt(raw?.id, 10);
  if (!Number.isFinite(id) || id <= 0) return null;

  const polygon = normalizeWikimapiaPolygon(raw?.polygon);
  if (!polygon) return null;

  let area = 0;
  let center: [number, number] = [polygon[0][0], polygon[0][1]];
  try {
    const poly = turf.polygon([polygon]);
    area = turf.area(poly);
    center = turf.centerOfMass(poly).geometry.coordinates as [number, number];
  } catch {
    // Самопересекающиеся или вырожденные контуры — оставляем центр по первой вершине
  }

  const lat = parseFloat(raw?.location?.lat);
  const lon = parseFloat(raw?.location?.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    center = [lon, lat];
  }

  return {
    id,
    title: decodeHtmlText(raw?.title ?? raw?.name) || `Объект #${id}`,
    polygon,
    center,
    area,
    url: normalizeHttpsUrl(raw?.url) || `https://wikimapia.org/${id}/ru/`
  };
}

function normalizeWikimapiaDetails(raw: any, id: number): WikimapiaPlaceDetails {
  const loc = raw?.location || {};
  const addressParts = [loc.country, loc.state, loc.place, loc.street, loc.housenumber]
    .map(decodeHtmlText)
    .filter(Boolean);
  const uniqueAddress = addressParts.filter((part, idx) => addressParts.indexOf(part) === idx);

  const tags: string[] = Array.isArray(raw?.tags)
    ? raw.tags.map((t: any) => decodeHtmlText(t?.title ?? t?.name)).filter(Boolean)
    : [];

  const photos: { thumb: string; full: string }[] = Array.isArray(raw?.photos)
    ? raw.photos
      .map((p: any) => {
        const full = normalizeHttpsUrl(p?.big_url || p?.['1280_url'] || p?.['960_url'] || p?.full_url);
        const thumb = normalizeHttpsUrl(p?.thumbnail_url || p?.['141_url'] || p?.['75_url'] || p?.t_url) || full;
        return { thumb, full: full || thumb };
      })
      .filter((p: { thumb: string; full: string }) => !!p.thumb)
      .slice(0, 6)
    : [];

  return {
    id,
    title: decodeHtmlText(raw?.title ?? raw?.name) || `Объект #${id}`,
    description: decodeHtmlText(raw?.description),
    address: uniqueAddress.join(', '),
    tags,
    photos,
    url: normalizeHttpsUrl(raw?.url) || `https://wikimapia.org/${id}/ru/`,
    wikipedia: normalizeHttpsUrl(raw?.wikipedia)
  };
}

async function wikimapiaApiCall(params: Record<string, string>, apiKey: string, signal?: AbortSignal): Promise<any> {
  const qs = new URLSearchParams({ ...params, key: apiKey, format: 'json', language: 'ru' });
  const resp = await fetch(`${WIKIMAPIA_API_BASE}?${qs.toString()}`, { signal, mode: 'cors' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  const debug = json?.debug;
  if (debug && debug.code && Number(debug.code) !== 0) {
    throw new Error(`${debug.code}: ${debug.message || 'ошибка API'}`);
  }
  return json;
}

async function readWikimapiaCache<T>(key: string): Promise<{ ts: number; data: T } | null> {
  try {
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(key);
    if (!resp) return null;
    const json = await resp.json();
    if (!json || typeof json.ts !== 'number') return null;
    return json;
  } catch {
    return null;
  }
}

async function writeWikimapiaCache(key: string, data: unknown): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      key,
      new Response(JSON.stringify({ ts: Date.now(), data }), { headers: { 'Content-Type': 'application/json' } })
    );
  } catch {
    // Переполнение квоты хранилища не должно ломать работу карты
  }
}

async function fetchWikimapiaTilePlaces(
  x: number,
  y: number,
  z: number,
  apiKey: string,
  signal?: AbortSignal
): Promise<{ places: WikimapiaPlace[]; fromNetwork: boolean }> {
  const cacheKey = `${WIKIMAPIA_CACHE_PREFIX}/area/${z}/${x}/${y}`;
  const cached = await readWikimapiaCache<WikimapiaPlace[]>(cacheKey);
  if (cached && Array.isArray(cached.data) && Date.now() - cached.ts < WIKIMAPIA_CACHE_TTL_MS) {
    return { places: cached.data, fromNetwork: false };
  }

  const west = (x / Math.pow(2, z)) * 360 - 180;
  const east = ((x + 1) / Math.pow(2, z)) * 360 - 180;
  const north = latFromMercatorY(y, z);
  const south = latFromMercatorY(y + 1, z);
  const bbox = `${west.toFixed(6)},${south.toFixed(6)},${east.toFixed(6)},${north.toFixed(6)}`;

  try {
    const collected = new Map<number, WikimapiaPlace>();
    for (let page = 1; page <= WIKIMAPIA_MAX_PAGES; page++) {
      const json = await wikimapiaApiCall(
        {
          function: 'place.getbyarea',
          bbox,
          count: String(WIKIMAPIA_PAGE_SIZE),
          page: String(page),
          data_blocks: 'main,geometry,location'
        },
        apiKey,
        signal
      );

      const rawPlaces = Array.isArray(json?.places) ? json.places : [];
      rawPlaces.forEach((r: any) => {
        const p = normalizeWikimapiaPlace(r);
        if (p) collected.set(p.id, p);
      });

      const found = parseInt(json?.found, 10);
      if (
        rawPlaces.length < WIKIMAPIA_PAGE_SIZE ||
        !Number.isFinite(found) ||
        page * WIKIMAPIA_PAGE_SIZE >= found
      ) {
        break;
      }
      await sleep(WIKIMAPIA_REQUEST_DELAY_MS);
    }

    const places = Array.from(collected.values());
    await writeWikimapiaCache(cacheKey, places);
    return { places, fromNetwork: true };
  } catch (err) {
    // Нет сети или исчерпан лимит — используем устаревший кэш, если он есть
    if (cached && Array.isArray(cached.data)) {
      return { places: cached.data, fromNetwork: false };
    }
    throw err;
  }
}

async function fetchWikimapiaPlaceDetails(id: number, apiKey: string, signal?: AbortSignal): Promise<WikimapiaPlaceDetails> {
  const mem = wikimapiaDetailsMemCache.get(id);
  if (mem) return mem;

  const cacheKey = `${WIKIMAPIA_CACHE_PREFIX}/place/${id}`;
  const cached = await readWikimapiaCache<WikimapiaPlaceDetails>(cacheKey);
  if (cached?.data && Date.now() - cached.ts < WIKIMAPIA_CACHE_TTL_MS) {
    wikimapiaDetailsMemCache.set(id, cached.data);
    return cached.data;
  }

  if (!apiKey) {
    if (cached?.data) return cached.data;
    throw new Error('не указан API-ключ Wikimapia');
  }

  try {
    const json = await wikimapiaApiCall(
      { function: 'place.getbyid', id: String(id), data_blocks: 'main,location,photos' },
      apiKey,
      signal
    );
    const details = normalizeWikimapiaDetails(json, id);
    wikimapiaDetailsMemCache.set(id, details);
    await writeWikimapiaCache(cacheKey, details);
    return details;
  } catch (err) {
    if (cached?.data) return cached.data;
    throw err;
  }
}

// ============================================================================
// 6. АРХИВ ПОИСКОВ ГИС ЭКСТРЕМУМ (GeoJSON-тайлы треков layers.extremum.org)
// ============================================================================
const ARCHIVE_ENABLED_KEY = 'liza_archive_enabled';
const ARCHIVE_URL_KEY = 'liza_archive_url';
const ARCHIVE_LAYERS_KEY = 'liza_archive_layers';
const ARCHIVE_AUTH_KEY = 'liza_archive_auth';
// В Tauri запросы идут напрямую через plugin-http (без CORS),
// в обычном браузере — через прокси Vite /extremum-layers
const ARCHIVE_PROXY_PREFIX = '/extremum-layers';
const ARCHIVE_DIRECT_HOST = 'https://a11.layers.extremum.org';
const ARCHIVE_DEFAULT_URL = `${ARCHIVE_PROXY_PREFIX}/v3/selector/tracks/{z}/{x}/{y}.geojson?layers={layers}&tileSize=256`;
const ARCHIVE_DEFAULT_LAYERS = 'Extremum/LizaAlert/Otklik/Other/Yarspas';
const ARCHIVE_MIN_VIEW_ZOOM = 10;
const ARCHIVE_MAX_GRID_ZOOM = 14;
const ARCHIVE_MAX_TILES_PER_VIEW = 24;
const ARCHIVE_CONCURRENCY = 3;
const ARCHIVE_MAX_TILES_IN_MEMORY = 600;
const ARCHIVE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ARCHIVE_CACHE_PREFIX = 'https://liza.local/archive';
const ARCHIVE_DEFAULT_COLOR = '#00FFFF';
const ARCHIVE_HIGHLIGHT_COLOR = '#ff00aa';

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface ArchiveTrackInfo {
  aid: string;
  name: string;
  color: string;
  coordinates: [number, number][];
  lengthKm: number;
}

const archiveTileStore = new Map<string, any[]>();
const archiveFeatureIndex = new Map<string, any>();

function archiveGridZoom(mapZoom: number): number {
  return Math.max(ARCHIVE_MIN_VIEW_ZOOM, Math.min(ARCHIVE_MAX_GRID_ZOOM, Math.floor(mapZoom)));
}

function archiveTileKey(layers: string, z: number, x: number, y: number): string {
  return `${layers}|${z}/${x}/${y}`;
}

// В Tauri путь прокси заменяется на прямой адрес сервера слоёв
function resolveArchiveTemplate(template: string): string {
  const t = template.trim();
  if (IS_TAURI && t.startsWith(ARCHIVE_PROXY_PREFIX)) {
    return ARCHIVE_DIRECT_HOST + t.slice(ARCHIVE_PROXY_PREFIX.length);
  }
  return t;
}

function buildArchiveTileUrl(template: string, layers: string, z: number, x: number, y: number): string {
  return resolveArchiveTemplate(template)
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y))
    .replace(/\{layers\}/g, encodeURI(layers));
}

async function archiveHttpGet(url: string, signal?: AbortSignal): Promise<Response> {
  if (IS_TAURI && /^https?:\/\//i.test(url)) {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'Origin': 'https://gis.extremum.org',
      'Referer': 'https://gis.extremum.org/'
    };
    const auth = (localStorage.getItem(ARCHIVE_AUTH_KEY) || '').trim();
    if (auth) {
      headers['Cookie'] = `gis-auth=${auth}`;
    }
    return tauriFetch(url, { method: 'GET', headers, signal });
  }
  return fetch(url, { signal });
}

function normalizeArchiveFeatures(json: any, tileKey: string): any[] {
  const raw = Array.isArray(json?.features) ? json.features : [];
  const out: any[] = [];
  raw.forEach((f: any, i: number) => {
    const g = f?.geometry;
    if (!g || (g.type !== 'LineString' && g.type !== 'MultiLineString')) return;
    if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) return;
    const p = f.properties || {};
    const color = typeof p.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : ARCHIVE_DEFAULT_COLOR;
    const weight = Number.isFinite(Number(p.weight)) && Number(p.weight) > 0 ? Number(p.weight) : 1;
    const opacity = Number.isFinite(Number(p.opacity)) ? Math.min(1, Math.max(0.1, Number(p.opacity))) : 1;
    out.push({
      type: 'Feature',
      properties: {
        aid: `${tileKey}#${i}`,
        name: String(p.name ?? '').replace(/\u202F/g, ' ').trim() || 'Трек архива',
        color,
        weight,
        opacity
      },
      geometry: g
    });
  });
  return out;
}

async function fetchArchiveTile(
  z: number,
  x: number,
  y: number,
  template: string,
  layers: string,
  signal?: AbortSignal
): Promise<{ features: any[]; fromNetwork: boolean; quota: string | null }> {
  const tileKey = archiveTileKey(layers, z, x, y);
  const cacheKey = `${ARCHIVE_CACHE_PREFIX}/${encodeURIComponent(layers)}/${z}/${x}/${y}`;
  const cached = await readWikimapiaCache<any[]>(cacheKey);
  if (cached && Array.isArray(cached.data) && Date.now() - cached.ts < ARCHIVE_CACHE_TTL_MS) {
    return { features: cached.data, fromNetwork: false, quota: null };
  }

  try {
    const url = buildArchiveTileUrl(template, layers, z, x, y);
    if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) {
      throw new Error('некорректный адрес тайлов');
    }

    const resp = await archiveHttpGet(url, signal);
    const quota = resp.headers.get('X-Quota-Remaining');

    if (resp.status === 401 || resp.status === 403) {
      throw new Error(`доступ запрещён (HTTP ${resp.status}), укажите cookie gis-auth в настройках слоя`);
    }
    if (resp.status === 429) {
      throw new Error('превышена квота запросов, попробуйте позже');
    }
    if (resp.status === 404 || resp.status === 204) {
      // Пустой тайл в Cache API не пишем, чтобы ошибка настройки не закэшировалась
      return { features: [], fromNetwork: true, quota };
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const contentType = resp.headers.get('Content-Type') || '';
    if (contentType.includes('text/html')) {
      throw new Error(
        IS_TAURI
          ? 'вместо GeoJSON пришла HTML-страница — проверьте адрес тайлов (нужен https://...layers.extremum.org/...)'
          : 'вместо GeoJSON пришла HTML-страница — прокси /extremum-layers не настроен'
      );
    }

    const features = normalizeArchiveFeatures(await resp.json(), tileKey);
    await writeWikimapiaCache(cacheKey, features);
    return { features, fromNetwork: true, quota };
  } catch (err) {
    // Нет сети — отдаём устаревший кэш, если он есть
    if (cached && Array.isArray(cached.data)) {
      return { features: cached.data, fromNetwork: false, quota: null };
    }
    throw err;
  }
}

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

  const [activeOverlays, setActiveOverlays] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('liza_overlays') || '[]');
    } catch {
      return [];
    }
  });
  const [overlayOpacity, setOverlayOpacity] = useState<number>(
    () => parseFloat(localStorage.getItem('liza_overlay_opacity') || '0.85')
  );
  const activeOverlaysRef = useRef(activeOverlays);
  activeOverlaysRef.current = activeOverlays;
  const overlayOpacityRef = useRef(overlayOpacity);
  overlayOpacityRef.current = overlayOpacity;

  const [wikimapiaApiKey, setWikimapiaApiKey] = useState<string>(
    () => localStorage.getItem('liza_wikimapia_key') || ''
  );
  const wikimapiaApiKeyRef = useRef(wikimapiaApiKey);
  wikimapiaApiKeyRef.current = wikimapiaApiKey;
  const [wikimapiaStatus, setWikimapiaStatus] = useState<string>('');
  const [wikimapiaPanel, setWikimapiaPanel] = useState<WikimapiaPanelState | null>(null);
  const [wikimapiaNotice, setWikimapiaNotice] = useState<string | null>(null);
  const wikimapiaLoadTimerRef = useRef<number | null>(null);
  const wikimapiaAbortRef = useRef<AbortController | null>(null);
  const wikimapiaDetailsAbortRef = useRef<AbortController | null>(null);
  const wikimapiaHoverIdRef = useRef<number | null>(null);
  const wikimapiaClickRef = useRef<(point: maplibregl.Point) => void>(() => {});
  const wikimapiaHoverRef = useRef<(point: maplibregl.Point) => void>(() => {});
  const scheduleWikimapiaLoadRef = useRef<(delay?: number) => void>(() => {});

  const [archiveEnabled, setArchiveEnabled] = useState<boolean>(
    () => localStorage.getItem(ARCHIVE_ENABLED_KEY) === '1'
  );
  const [archiveTemplate, setArchiveTemplate] = useState<string>(
    () => localStorage.getItem(ARCHIVE_URL_KEY) || ARCHIVE_DEFAULT_URL
  );
  const [archiveLayers, setArchiveLayers] = useState<string>(
    () => localStorage.getItem(ARCHIVE_LAYERS_KEY) || ARCHIVE_DEFAULT_LAYERS
  );
  const archiveEnabledRef = useRef(archiveEnabled);
  archiveEnabledRef.current = archiveEnabled;
  const archiveTemplateRef = useRef(archiveTemplate);
  archiveTemplateRef.current = archiveTemplate;
  const archiveLayersRef = useRef(archiveLayers);
  archiveLayersRef.current = archiveLayers;
  const [archiveStatus, setArchiveStatus] = useState<string>('');
  const [archiveInfo, setArchiveInfo] = useState<ArchiveTrackInfo | null>(null);
  const [isArchivePrefetching, setIsArchivePrefetching] = useState(false);
  const archiveAbortRef = useRef<AbortController | null>(null);
  const archiveTimerRef = useRef<number | null>(null);
  const scheduleArchiveLoadRef = useRef<(delay?: number) => void>(() => {});
  const archiveClickRef = useRef<(point: maplibregl.Point) => boolean>(() => false);
  const [archiveAuth, setArchiveAuth] = useState<string>(
    () => localStorage.getItem(ARCHIVE_AUTH_KEY) || ''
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
    registerWikimapiaProtocol();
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
    // Векторные слои Wikimapia: выше подложки и оверлеев, но ниже объектов поиска
    if (!map.getSource('liza-wikimapia')) {
      map.addSource('liza-wikimapia', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'id'
      });
    }
    ensureGeoJSONSource(map, 'liza-wikimapia-selected');

    const lizaAnchorId = map.getLayer('layer-poly-fill') ? 'layer-poly-fill' : undefined;

    if (!map.getLayer('layer-wikimapia-fill')) {
      map.addLayer(
        {
          id: 'layer-wikimapia-fill',
          type: 'fill',
          source: 'liza-wikimapia',
          paint: {
            'fill-color': WIKIMAPIA_HIGHLIGHT_COLOR,
            // Прозрачная заливка служит областью клика, при наведении подсвечивается
            'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.18, 0]
          }
        },
        lizaAnchorId
      );
    }
    if (!map.getLayer('layer-wikimapia-hover-line')) {
      map.addLayer(
        {
          id: 'layer-wikimapia-hover-line',
          type: 'line',
          source: 'liza-wikimapia',
          paint: {
            'line-color': WIKIMAPIA_HIGHLIGHT_COLOR,
            'line-width': 1.5,
            'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.9, 0]
          }
        },
        lizaAnchorId
      );
    }
    if (!map.getLayer('layer-wikimapia-selected-fill')) {
      map.addLayer(
        {
          id: 'layer-wikimapia-selected-fill',
          type: 'fill',
          source: 'liza-wikimapia-selected',
          paint: { 'fill-color': WIKIMAPIA_HIGHLIGHT_COLOR, 'fill-opacity': 0.12 }
        },
        lizaAnchorId
      );
    }
    if (!map.getLayer('layer-wikimapia-selected-line')) {
      map.addLayer(
        {
          id: 'layer-wikimapia-selected-line',
          type: 'line',
          source: 'liza-wikimapia-selected',
          paint: { 'line-color': WIKIMAPIA_HIGHLIGHT_COLOR, 'line-width': 3 }
        },
        lizaAnchorId
      );
    }

    // Треки архива поисков: выше Wikimapia, но ниже объектов текущего поиска
    ensureGeoJSONSource(map, 'liza-archive');
    ensureGeoJSONSource(map, 'liza-archive-selected');

    if (!map.getLayer('layer-archive-casing')) {
      map.addLayer(
        {
          id: 'layer-archive-casing',
          type: 'line',
          source: 'liza-archive',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#000000',
            'line-opacity': 0.35,
            'line-width': ['interpolate', ['linear'], ['zoom'],
              10, ['+', ['get', 'weight'], 2],
              16, ['+', ['*', ['get', 'weight'], 3], 3]
            ]
          }
        },
        lizaAnchorId
      );
    }
    if (!map.getLayer('layer-archive-lines')) {
      map.addLayer(
        {
          id: 'layer-archive-lines',
          type: 'line',
          source: 'liza-archive',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-opacity': ['get', 'opacity'],
            'line-width': ['interpolate', ['linear'], ['zoom'],
              10, ['get', 'weight'],
              16, ['*', ['get', 'weight'], 3]
            ]
          }
        },
        lizaAnchorId
      );
    }
    if (!map.getLayer('layer-archive-selected')) {
      map.addLayer(
        {
          id: 'layer-archive-selected',
          type: 'line',
          source: 'liza-archive-selected',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': ARCHIVE_HIGHLIGHT_COLOR, 'line-width': 5, 'line-opacity': 0.9 }
        },
        lizaAnchorId
      );
    }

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

  // =========================================================================
  // WIKIMAPIA: ЗАГРУЗКА ОБЪЕКТОВ, НАВЕДЕНИЕ И КЛИК
  // =========================================================================

  const renderWikimapiaFeatures = useCallback((targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map || !isMapLoadedRef.current) return;

    const enabled = activeOverlaysRef.current.includes('wikimapia');
    const features = enabled
      ? Array.from(wikimapiaPlacesStore.values()).map(p => ({
        type: 'Feature',
        id: p.id,
        properties: { id: p.id, title: p.title, area: p.area },
        geometry: { type: 'Polygon', coordinates: [p.polygon] }
      }))
      : [];

    updateGeoJSONSource(map, 'liza-wikimapia', { type: 'FeatureCollection', features });
  }, []);

  const loadWikimapiaForView = useCallback(async () => {
    const map = mapRef.current;
    if (!map || !isMapLoadedRef.current) return;
    if (!activeOverlaysRef.current.includes('wikimapia')) return;

    const apiKey = wikimapiaApiKeyRef.current.trim();
    if (!apiKey) {
      setWikimapiaStatus('Укажите API-ключ, чтобы объекты стали кликабельными');
      return;
    }
    if (map.getZoom() < WIKIMAPIA_MIN_VIEW_ZOOM) {
      setWikimapiaStatus(`Объекты для клика подгружаются с зума ${WIKIMAPIA_MIN_VIEW_ZOOM}`);
      return;
    }

    wikimapiaAbortRef.current?.abort();
    const ac = new AbortController();
    wikimapiaAbortRef.current = ac;

    // Защита от разрастания памяти: сбрасываем хранилище, тайлы повторно поднимутся из Cache API
    if (wikimapiaPlacesStore.size > WIKIMAPIA_MAX_STORE) {
      wikimapiaPlacesStore.clear();
      wikimapiaLoadedTiles.clear();
    }

    const b = map.getBounds();
    const tiles = getTileListForBounds(
      b.getWest(), b.getSouth(), b.getEast(), b.getNorth(),
      WIKIMAPIA_GRID_ZOOM, WIKIMAPIA_GRID_ZOOM
    );
    const pending = tiles
      .filter(t => !wikimapiaLoadedTiles.has(`${t.z}/${t.x}/${t.y}`))
      .slice(0, WIKIMAPIA_MAX_TILES_PER_VIEW);

    if (pending.length === 0) {
      setWikimapiaStatus(`Объектов Wikimapia в памяти: ${wikimapiaPlacesStore.size}`);
      return;
    }

    setWikimapiaStatus('Загрузка объектов Wikimapia...');
    let errorMsg: string | null = null;

    for (const t of pending) {
      if (ac.signal.aborted) return;
      const tileKey = `${t.z}/${t.x}/${t.y}`;
      try {
        const { places, fromNetwork } = await fetchWikimapiaTilePlaces(t.x, t.y, t.z, apiKey, ac.signal);
        if (ac.signal.aborted) return;
        places.forEach(p => wikimapiaPlacesStore.set(p.id, p));
        wikimapiaLoadedTiles.add(tileKey);
        renderWikimapiaFeatures(map);
        if (fromNetwork) await sleep(WIKIMAPIA_REQUEST_DELAY_MS);
      } catch (err: any) {
        if (ac.signal.aborted) return;
        errorMsg = err?.message || String(err);
        // При ошибке ключа, лимита или CORS не продолжаем отправлять запросы
        break;
      }
    }

    if (ac.signal.aborted) return;
    setWikimapiaStatus(
      errorMsg
        ? `Ошибка Wikimapia API: ${errorMsg}`
        : `Объектов Wikimapia в памяти: ${wikimapiaPlacesStore.size}`
    );
  }, [renderWikimapiaFeatures]);

  const scheduleWikimapiaLoad = useCallback((delay: number = 500) => {
    if (wikimapiaLoadTimerRef.current !== null) {
      window.clearTimeout(wikimapiaLoadTimerRef.current);
    }
    wikimapiaLoadTimerRef.current = window.setTimeout(() => {
      wikimapiaLoadTimerRef.current = null;
      loadWikimapiaForView();
    }, delay);
  }, [loadWikimapiaForView]);
  scheduleWikimapiaLoadRef.current = scheduleWikimapiaLoad;

  const closeWikimapiaPanel = useCallback(() => {
    wikimapiaDetailsAbortRef.current?.abort();
    wikimapiaDetailsAbortRef.current = null;
    setWikimapiaPanel(null);
    setWikimapiaNotice(null);
    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-wikimapia-selected', { type: 'FeatureCollection', features: [] });
    }
  }, []);

  const openWikimapiaPlace = useCallback(async (place: WikimapiaPlace) => {
    wikimapiaDetailsAbortRef.current?.abort();
    const ac = new AbortController();
    wikimapiaDetailsAbortRef.current = ac;

    setContextMenuPos(null);
    setSelectedItem(null);
    setWikimapiaNotice(null);
    setWikimapiaPanel({ place, details: null, loading: true, error: null });

    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-wikimapia-selected', {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [place.polygon] }
        }]
      });
    }

    try {
      const details = await fetchWikimapiaPlaceDetails(place.id, wikimapiaApiKeyRef.current.trim(), ac.signal);
      if (ac.signal.aborted) return;
      setWikimapiaPanel(prev => (prev && prev.place.id === place.id ? { ...prev, details, loading: false } : prev));
    } catch (err: any) {
      if (ac.signal.aborted) return;
      setWikimapiaPanel(prev => (
        prev && prev.place.id === place.id
          ? { ...prev, loading: false, error: err?.message || String(err) }
          : prev
      ));
    }
  }, []);

  // Из нескольких вложенных объектов (район → квартал → здание) выбираем самый маленький
  const pickWikimapiaPlaceIdAt = (map: maplibregl.Map, point: maplibregl.Point, pad: number): number | null => {
    if (!activeOverlaysRef.current.includes('wikimapia')) return null;
    if (!map.getLayer('layer-wikimapia-fill')) return null;

    const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
      [point.x - pad, point.y - pad],
      [point.x + pad, point.y + pad]
    ];
    const feats = map.queryRenderedFeatures(bbox, { layers: ['layer-wikimapia-fill'] });
    if (feats.length === 0) return null;

    let bestId: number | null = null;
    let bestArea = Number.POSITIVE_INFINITY;
    feats.forEach(f => {
      const id = Number(f.properties?.id);
      if (!Number.isFinite(id)) return;
      const rawArea = Number(f.properties?.area);
      const area = Number.isFinite(rawArea) && rawArea > 0 ? rawArea : Number.MAX_SAFE_INTEGER;
      if (bestId === null || area < bestArea) {
        bestId = id;
        bestArea = area;
      }
    });
    return bestId;
  };

  const handleWikimapiaClick = (point: maplibregl.Point) => {
    const map = mapRef.current;
    if (!map) return;
    if (!activeOverlaysRef.current.includes('wikimapia')) return;

    // Клик по собственным точкам поиска не должен открывать карточку Wikimapia
    const ownLayers = ['layer-points', 'layer-search-points', 'layer-testimonies'].filter(id => !!map.getLayer(id));
    if (ownLayers.length > 0) {
      const ownHits = map.queryRenderedFeatures(
        [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]],
        { layers: ownLayers }
      );
      if (ownHits.length > 0) return;
    }

    const placeId = pickWikimapiaPlaceIdAt(map, point, 2);
    if (placeId === null) {
      closeWikimapiaPanel();
      return;
    }
    const place = wikimapiaPlacesStore.get(placeId);
    if (place) {
      openWikimapiaPlace(place);
    }
  };
  wikimapiaClickRef.current = handleWikimapiaClick;

  const handleWikimapiaHover = (point: maplibregl.Point) => {
    const map = mapRef.current;
    if (!map) return;

    const newId = pickWikimapiaPlaceIdAt(map, point, 0);
    const prevId = wikimapiaHoverIdRef.current;
    if (newId === prevId) return;

    try {
      if (prevId !== null) map.setFeatureState({ source: 'liza-wikimapia', id: prevId }, { hover: false });
      if (newId !== null) map.setFeatureState({ source: 'liza-wikimapia', id: newId }, { hover: true });
    } catch {
      // Объект мог исчезнуть из источника между событиями
    }
    wikimapiaHoverIdRef.current = newId;
    map.getCanvas().style.cursor = newId !== null ? 'pointer' : '';
  };
  wikimapiaHoverRef.current = handleWikimapiaHover;

  // =========================================================================
  // АРХИВ ПОИСКОВ: ЗАГРУЗКА ТАЙЛОВ, ОТРИСОВКА И КЛИК
  // =========================================================================

  const renderArchiveFeatures = useCallback((targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map || !isMapLoadedRef.current) return;

    archiveFeatureIndex.clear();
    const features: any[] = [];

    if (archiveEnabledRef.current && map.getZoom() >= ARCHIVE_MIN_VIEW_ZOOM) {
      const z = archiveGridZoom(map.getZoom());
      const layers = archiveLayersRef.current.trim();
      const b = map.getBounds();
      getTileListForBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), z, z).forEach(t => {
        const list = archiveTileStore.get(archiveTileKey(layers, t.z, t.x, t.y));
        if (!list) return;
        list.forEach(f => {
          archiveFeatureIndex.set(f.properties.aid, f);
          features.push(f);
        });
      });
    }

    updateGeoJSONSource(map, 'liza-archive', { type: 'FeatureCollection', features });
  }, []);

  const loadArchiveForView = useCallback(async () => {
    const map = mapRef.current;
    if (!map || !isMapLoadedRef.current) return;
    if (!archiveEnabledRef.current) return;

    const template = archiveTemplateRef.current.trim();
    const layers = archiveLayersRef.current.trim();
    if (!template || !layers) {
      setArchiveStatus('Укажите адрес тайлов и набор слоёв');
      return;
    }
    if (map.getZoom() < ARCHIVE_MIN_VIEW_ZOOM) {
      renderArchiveFeatures(map);
      setArchiveStatus(`Треки архива показываются с зума ${ARCHIVE_MIN_VIEW_ZOOM}`);
      return;
    }

    archiveAbortRef.current?.abort();
    const ac = new AbortController();
    archiveAbortRef.current = ac;

    if (archiveTileStore.size > ARCHIVE_MAX_TILES_IN_MEMORY) {
      archiveTileStore.clear();
    }

    const z = archiveGridZoom(map.getZoom());
    const b = map.getBounds();
    const tiles = getTileListForBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), z, z);
    const pending = tiles.filter(t => !archiveTileStore.has(archiveTileKey(layers, t.z, t.x, t.y)));
    const queue = pending.slice(0, ARCHIVE_MAX_TILES_PER_VIEW);

    renderArchiveFeatures(map);
    if (queue.length === 0) {
      setArchiveStatus(`Треков архива на экране: ${archiveFeatureIndex.size}`);
      return;
    }

    const state = { idx: 0, done: 0, error: null as string | null, quota: null as string | null };
    setArchiveStatus(`Загрузка архива: 0/${queue.length}...`);

    const worker = async () => {
      while (state.idx < queue.length && !state.error && !ac.signal.aborted) {
        const t = queue[state.idx++];
        try {
          const res = await fetchArchiveTile(t.z, t.x, t.y, template, layers, ac.signal);
          if (ac.signal.aborted) return;
          archiveTileStore.set(archiveTileKey(layers, t.z, t.x, t.y), res.features);
          if (res.quota !== null) state.quota = res.quota;
          state.done++;
          renderArchiveFeatures(map);
          setArchiveStatus(`Загрузка архива: ${state.done}/${queue.length}...`);
        } catch (err: any) {
          if (ac.signal.aborted) return;
          state.error = err?.message || String(err);
        }
      }
    };

    await Promise.all(Array.from({ length: ARCHIVE_CONCURRENCY }, () => worker()));
    if (ac.signal.aborted) return;

    const parts = [
      state.error ? `Ошибка архива: ${state.error}` : `Треков архива на экране: ${archiveFeatureIndex.size}`
    ];
    if (state.quota !== null) parts.push(`остаток квоты: ${state.quota}`);
    setArchiveStatus(parts.join(' · '));

    // Если тайлов больше лимита одного прохода — догружаем следующей порцией
    if (!state.error && pending.length > queue.length) {
      scheduleArchiveLoadRef.current(300);
    }
  }, [renderArchiveFeatures]);

  const scheduleArchiveLoad = useCallback((delay: number = 500) => {
    if (archiveTimerRef.current !== null) {
      window.clearTimeout(archiveTimerRef.current);
    }
    archiveTimerRef.current = window.setTimeout(() => {
      archiveTimerRef.current = null;
      loadArchiveForView();
    }, delay);
  }, [loadArchiveForView]);
  scheduleArchiveLoadRef.current = scheduleArchiveLoad;

  const closeArchiveInfo = useCallback(() => {
    setArchiveInfo(null);
    if (mapRef.current && isMapLoadedRef.current) {
      updateGeoJSONSource(mapRef.current, 'liza-archive-selected', { type: 'FeatureCollection', features: [] });
    }
  }, []);

  // Возвращает true, если клик пришёлся на трек архива
  const handleArchiveClick = (point: maplibregl.Point): boolean => {
    const map = mapRef.current;
    if (!map || !archiveEnabledRef.current || !map.getLayer('layer-archive-lines')) return false;

    // Клик по собственным точкам поиска обрабатывается не архивом
    const ownLayers = ['layer-points', 'layer-search-points', 'layer-testimonies'].filter(id => !!map.getLayer(id));
    if (ownLayers.length > 0) {
      const ownHits = map.queryRenderedFeatures(
        [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]],
        { layers: ownLayers }
      );
      if (ownHits.length > 0) return false;
    }

    const hits = map.queryRenderedFeatures(
      [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]],
      { layers: ['layer-archive-lines'] }
    );
    if (hits.length === 0) {
      closeArchiveInfo();
      return false;
    }

    const aid = String(hits[0].properties?.aid || '');
    const feat = archiveFeatureIndex.get(aid);
    if (!feat) return false;

    const g = feat.geometry;
    const coords: [number, number][] = g.type === 'LineString'
      ? g.coordinates
      : (g.coordinates as [number, number][][]).reduce(
        (best, part) => (part.length > best.length ? part : best),
        [] as [number, number][]
      );

    let lengthKm = 0;
    try {
      if (coords.length > 1) lengthKm = turf.length(turf.lineString(coords), { units: 'kilometers' });
    } catch {
      // Вырожденная геометрия — длину не показываем
    }

    closeWikimapiaPanel();
    setContextMenuPos(null);
    setSelectedItem(null);
    setArchiveInfo({
      aid,
      name: feat.properties.name,
      color: feat.properties.color,
      coordinates: coords,
      lengthKm
    });
    updateGeoJSONSource(map, 'liza-archive-selected', {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: g }]
    });
    return true;
  };
  archiveClickRef.current = handleArchiveClick;

  const prefetchArchiveForView = async () => {
    const map = mapRef.current;
    if (!map) return;
    const template = archiveTemplateRef.current.trim();
    const layers = archiveLayersRef.current.trim();
    if (!template || !layers) return;

    const b = map.getBounds();
    const tiles = getTileListForBounds(
      b.getWest(), b.getSouth(), b.getEast(), b.getNorth(),
      ARCHIVE_MIN_VIEW_ZOOM, ARCHIVE_MAX_GRID_ZOOM
    );
    if (tiles.length > 1500 && !window.confirm(`Будет загружено ${tiles.length} тайлов архива. Продолжить?`)) {
      return;
    }

    setIsArchivePrefetching(true);
    const state = { idx: 0, done: 0, failed: 0 };

    const worker = async () => {
      while (state.idx < tiles.length) {
        const t = tiles[state.idx++];
        try {
          await fetchArchiveTile(t.z, t.x, t.y, template, layers);
        } catch {
          state.failed++;
        }
        state.done++;
        if (state.done % 10 === 0 || state.done === tiles.length) {
          setArchiveStatus(`Офлайн-загрузка архива: ${state.done}/${tiles.length}`);
        }
      }
    };

    await Promise.all(Array.from({ length: ARCHIVE_CONCURRENCY }, () => worker()));
    setIsArchivePrefetching(false);
    setArchiveStatus(
      state.failed > 0
        ? `Архив сохранён с ошибками: ${state.failed} из ${tiles.length} тайлов не загружено`
        : `Архив сохранён офлайн: ${tiles.length} тайлов`
    );
    scheduleArchiveLoad(0);
  };

  useEffect(() => {
    localStorage.setItem(ARCHIVE_ENABLED_KEY, archiveEnabled ? '1' : '0');
    localStorage.setItem(ARCHIVE_URL_KEY, archiveTemplate.trim());
    localStorage.setItem(ARCHIVE_LAYERS_KEY, archiveLayers.trim());

    if (mapRef.current && isMapLoadedRef.current) {
      renderArchiveFeatures(mapRef.current);
    }

    if (archiveEnabled) {
      scheduleArchiveLoad(600);
    } else {
      archiveAbortRef.current?.abort();
      archiveAbortRef.current = null;
      setArchiveStatus('');
      closeArchiveInfo();
    }
  }, [archiveEnabled, archiveTemplate, archiveLayers, renderArchiveFeatures, scheduleArchiveLoad, closeArchiveInfo]);

  useEffect(() => {
    localStorage.setItem(ARCHIVE_AUTH_KEY, archiveAuth.trim());
    if (archiveEnabledRef.current) {
      scheduleArchiveLoad(800);
    }
  }, [archiveAuth, scheduleArchiveLoad]);

  useEffect(() => {
    return () => {
      if (archiveTimerRef.current !== null) {
        window.clearTimeout(archiveTimerRef.current);
        archiveTimerRef.current = null;
      }
      archiveAbortRef.current?.abort();
    };
  }, []);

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

  const addWikimapiaPlaceToObjects = (place: WikimapiaPlace, asPoint: boolean) => {
    const title = wikimapiaPanel?.details?.title || place.title;
    const newObj: MapObject = asPoint
      ? {
        id: `obj_${Date.now()}`,
        type: 'Point',
        name: title,
        color: activeColorRef.current,
        coordinates: [place.center[0], place.center[1]]
      }
      : {
        id: `obj_${Date.now()}`,
        type: 'Polygon',
        name: title,
        color: activeColorRef.current,
        coordinates: [place.polygon.map(c => [c[0], c[1]] as [number, number])]
      };
    saveNewObject(newObj);
    setWikimapiaNotice(asPoint ? 'Точка добавлена в объекты поиска' : 'Контур добавлен в объекты поиска');
    window.setTimeout(() => setWikimapiaNotice(null), 2500);
  };

  const copyWikimapiaCoords = async (place: WikimapiaPlace) => {
    const text = `${place.center[1].toFixed(6)}, ${place.center[0].toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(text);
      setWikimapiaNotice(`Скопировано: ${text}`);
    } catch {
      setWikimapiaNotice(`Координаты: ${text}`);
    }
    window.setTimeout(() => setWikimapiaNotice(null), 2500);
  };

  const addArchiveTrackToObjects = (info: ArchiveTrackInfo) => {
    if (info.coordinates.length < 2) return;
    saveNewObject({
      id: `obj_${Date.now()}`,
      type: 'LineString',
      name: `Архив: ${info.name}`,
      color: activeColorRef.current,
      coordinates: info.coordinates.map(c => [c[0], c[1]] as [number, number])
    });
    closeArchiveInfo();
  };

  const fitArchiveTrack = (info: ArchiveTrackInfo) => {
    const map = mapRef.current;
    if (!map || info.coordinates.length === 0) return;
    const bounds = info.coordinates.reduce(
      (bb, c) => bb.extend(c),
      new maplibregl.LngLatBounds(info.coordinates[0], info.coordinates[0])
    );
    map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 600 });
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
        } else if (archiveInfo) {
          closeArchiveInfo();
        } else if (wikimapiaPanel) {
          closeWikimapiaPanel();
        } else if (openDropdown !== 'none') {
          setOpenDropdown('none');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [finishDrawing, finishEditingGeometry, cancelEditingGeometry, contextMenuPos, openDropdown, renderAllFeatures, wikimapiaPanel, closeWikimapiaPanel, archiveInfo, closeArchiveInfo]);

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

    // Подложка всегда ниже оверлеев, слоёв Wikimapia и векторных объектов поиска
    const beforeLayerId = [...OVERLAY_LAYER_IDS, 'layer-wikimapia-fill', 'layer-poly-fill']
      .find(id => !!map.getLayer(id));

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

  const syncOverlays = (targetMap?: maplibregl.Map) => {
    const map = targetMap || mapRef.current;
    if (!map) return;

    const active = activeOverlaysRef.current;
    const opacity = overlayOpacityRef.current;

    Object.entries(OVERLAY_SOURCES).forEach(([key, src]) => {
      const layerId = `overlay-${key}`;
      const sourceId = `overlay-src-${key}`;

      if (active.includes(key)) {
        if (!map.getSource(sourceId)) {
          map.addSource(sourceId, {
            type: 'raster',
            tiles: [src.url],
            tileSize: 256,
            maxzoom: src.maxzoom
          });
        }
        if (!map.getLayer(layerId)) {
          // Оверлей: выше подложки, но ниже кликабельных слоёв Wikimapia и объектов поиска
          const beforeLayerId = ['layer-wikimapia-fill', 'layer-poly-fill'].find(id => !!map.getLayer(id));
          map.addLayer(
            {
              id: layerId,
              type: 'raster',
              source: sourceId,
              paint: { 'raster-opacity': opacity }
            },
            beforeLayerId
          );
        } else {
          map.setPaintProperty(layerId, 'raster-opacity', opacity);
        }
      } else {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      }
    });
  };

  useEffect(() => {
    localStorage.setItem('liza_overlays', JSON.stringify(activeOverlays));
    localStorage.setItem('liza_overlay_opacity', overlayOpacity.toString());
    if (mapRef.current && isMapLoadedRef.current) {
      syncOverlays(mapRef.current);
      renderWikimapiaFeatures(mapRef.current);
    }

    if (activeOverlays.includes('wikimapia')) {
      scheduleWikimapiaLoad(100);
    } else {
      wikimapiaAbortRef.current?.abort();
      wikimapiaAbortRef.current = null;
      wikimapiaHoverIdRef.current = null;
      setWikimapiaStatus('');
      closeWikimapiaPanel();
    }
  }, [activeOverlays, overlayOpacity]);

  useEffect(() => {
    localStorage.setItem('liza_wikimapia_key', wikimapiaApiKey.trim());
    if (activeOverlaysRef.current.includes('wikimapia')) {
      scheduleWikimapiaLoad(800);
    }
  }, [wikimapiaApiKey, scheduleWikimapiaLoad]);

  useEffect(() => {
    return () => {
      if (wikimapiaLoadTimerRef.current !== null) {
        window.clearTimeout(wikimapiaLoadTimerRef.current);
        wikimapiaLoadTimerRef.current = null;
      }
      wikimapiaAbortRef.current?.abort();
      wikimapiaDetailsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!mapCanvasRef.current || mapRef.current) return;

    // Протоколы должны быть зарегистрированы до создания карты (идемпотентно)
    registerLizaGlyphsProtocol();
    registerYandexSatProtocol();
    registerGgcMosaicProtocol();
    registerLizaTileProtocol();
    registerWikimapiaProtocol();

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
          renderWikimapiaFeatures(m);
          renderArchiveFeatures(m);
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
      scheduleWikimapiaLoadRef.current(400);
      scheduleArchiveLoadRef.current(400);
    });

    map.on('mousemove', (e) => {
      if (drawingModeRef.current !== 'none') {
        renderDrawPreviewOnly(map, [e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      if (editingObjectIdRef.current !== null) return;
      wikimapiaHoverRef.current(e.point);
    });

    map.on('click', (e) => {
      setContextMenuPos(null);
      setOpenDropdown('none');
      const mode = drawingModeRef.current;
      if (mode === 'none') {
        if (editingObjectIdRef.current === null) {
          if (archiveClickRef.current(e.point)) return;
          wikimapiaClickRef.current(e.point);
        }
        return;
      }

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
      // 2.1. Накладываемые слои (Wikimapia и т.п.) поверх подложки
      syncOverlays(map);
      // 3. Заполняем слои объектами и треками
      renderAllFeatures(map);
      // 4. Кликабельные объекты Wikimapia из памяти и подгрузка для текущего вида
      renderWikimapiaFeatures(map);
      scheduleWikimapiaLoadRef.current(0);
      // 5. Треки архива поисков ГИС Экстремум
      renderArchiveFeatures(map);
      scheduleArchiveLoadRef.current(0);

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
      wikimapiaHoverIdRef.current = null;
    };
  }, [renderDrawPreviewOnly, setupMapLayers, renderAllFeatures, fitToAllFeatures, renderArchiveFeatures]);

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
        const src = MAP_SOURCES[layerKey] || OVERLAY_SOURCES[layerKey];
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
          } else if (layerKey === 'wikimapia') {
            urlsToDownload.push(getWikimapiaTileUrl(t.x, t.y, t.z));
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
      wikimapiaPlacesStore.clear();
      wikimapiaLoadedTiles.clear();
      wikimapiaDetailsMemCache.clear();
      archiveTileStore.clear();
      archiveFeatureIndex.clear();
      renderWikimapiaFeatures();
      renderArchiveFeatures();
      closeWikimapiaPanel();
      closeArchiveInfo();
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

                  <div style={{ height: 1, backgroundColor: 'var(--border-color)', margin: '6px 0' }} />
                  <span style={{ fontWeight: 600, fontSize: 11, color: 'var(--text-muted)', padding: '2px 6px' }}>
                    Дополнительные слои:
                  </span>
                  {Object.entries(OVERLAY_SOURCES).map(([k, v]) => (
                    <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 10px' }}>
                      <input
                        type="checkbox"
                        checked={activeOverlays.includes(k)}
                        onChange={e => {
                          if (e.target.checked) setActiveOverlays(prev => [...prev, k]);
                          else setActiveOverlays(prev => prev.filter(x => x !== k));
                        }}
                      />
                      {v.name}
                    </label>
                  ))}
                  {activeOverlays.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', fontSize: 11 }}>
                      <span style={{ color: 'var(--text-muted)' }}>Прозрачность:</span>
                      <input
                        type="range"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={overlayOpacity}
                        onChange={e => setOverlayOpacity(parseFloat(e.target.value))}
                        style={{ flex: 1 }}
                      />
                      <span>{Math.round(overlayOpacity * 100)}%</span>
                    </div>
                  )}
                  {activeOverlays.includes('wikimapia') && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 10px' }}>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        API-ключ Wikimapia (клик по объектам):
                      </span>
                      <input
                        type="text"
                        value={wikimapiaApiKey}
                        onChange={e => setWikimapiaApiKey(e.target.value)}
                        placeholder="Ключ с wikimapia.org/api"
                        spellCheck={false}
                        autoComplete="off"
                        style={{ width: '100%', fontSize: 11 }}
                      />
                      {wikimapiaStatus && (
                        <span style={{
                          fontSize: 10,
                          color: wikimapiaStatus.startsWith('Ошибка') ? 'var(--accent-red)' : 'var(--text-muted)'
                        }}>
                          {wikimapiaStatus}
                        </span>
                      )}
                    </div>
                  )}

                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 10px' }}>
                    <input
                      type="checkbox"
                      checked={archiveEnabled}
                      onChange={e => setArchiveEnabled(e.target.checked)}
                    />
                    Архив поисков (ГИС Экстремум)
                  </label>
                  {archiveEnabled && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 10px' }}>
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Адрес тайлов:
                      </span>
                      <input
                        type="text"
                        value={archiveTemplate}
                        onChange={e => setArchiveTemplate(e.target.value)}
                        spellCheck={false}
                        autoComplete="off"
                        style={{ width: '100%', fontSize: 11 }}
                      />
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Набор слоёв (параметр layers):
                      </span>
                      <input
                        type="text"
                        value={archiveLayers}
                        onChange={e => setArchiveLayers(e.target.value)}
                        spellCheck={false}
                        autoComplete="off"
                        style={{ width: '100%', fontSize: 11 }}
                      />
                      {IS_TAURI && (
                        <>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            Cookie gis-auth (только если сервер отвечает 401/403):
                          </span>
                          <input
                            type="password"
                            value={archiveAuth}
                            onChange={e => setArchiveAuth(e.target.value)}
                            placeholder="значение gis-auth без «gis-auth=»"
                            spellCheck={false}
                            autoComplete="off"
                            style={{ width: '100%', fontSize: 11 }}
                          />
                        </>
                      )}
                      <button
                        style={{ justifyContent: 'center', fontSize: 11 }}
                        onClick={prefetchArchiveForView}
                        disabled={isArchivePrefetching}
                        title="Сохранить треки архива видимой зоны для работы без связи"
                      >
                        <DownloadCloud size={13} />
                        {isArchivePrefetching
                          ? 'Загрузка...'
                          : `Сохранить офлайн (z${ARCHIVE_MIN_VIEW_ZOOM}–${ARCHIVE_MAX_GRID_ZOOM})`}
                      </button>
                      {archiveStatus && (
                        <span style={{
                          fontSize: 10,
                          color: archiveStatus.startsWith('Ошибка') ? 'var(--accent-red)' : 'var(--text-muted)'
                        }}>
                          {archiveStatus}
                        </span>
                      )}
                    </div>
                  )}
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
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input type="checkbox" checked={archiveEnabled} onChange={e => setArchiveEnabled(e.target.checked)} />
                    Архив поисков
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
                      {Object.entries({ ...MAP_SOURCES, ...OVERLAY_SOURCES }).map(([k, v]) => (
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

                  {archiveEnabled && (
                    <button
                      onClick={prefetchArchiveForView}
                      disabled={isArchivePrefetching}
                      style={{ justifyContent: 'center' }}
                      title="Сохранить треки архива поисков видимой зоны"
                    >
                      <DownloadCloud size={13} />
                      {isArchivePrefetching ? 'Загрузка архива...' : 'Скачать архив поисков зоны'}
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

      {/* КАРТОЧКА ОБЪЕКТА WIKIMAPIA */}
      {wikimapiaPanel && !editingObjectId && (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: 64,
            right: 64,
            zIndex: 35,
            width: 340,
            maxHeight: 'calc(100% - 84px)',
            overflowY: 'auto',
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)',
            borderRadius: 6,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 10, color: 'var(--text-muted)', letterSpacing: 0.5 }}>
                WIKIMAPIA · #{wikimapiaPanel.place.id}
              </span>
              <span style={{ fontWeight: 600, fontSize: 13, color: WIKIMAPIA_HIGHLIGHT_COLOR, wordBreak: 'break-word' }}>
                {wikimapiaPanel.details?.title || wikimapiaPanel.place.title}
              </span>
            </div>
            <button
              style={{ border: 'none', background: 'transparent', padding: 2 }}
              onClick={closeWikimapiaPanel}
              title="Закрыть (Esc)"
            >
              <X size={15} />
            </button>
          </div>

          {wikimapiaPanel.details?.address && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {wikimapiaPanel.details.address}
            </span>
          )}

          {wikimapiaPanel.loading && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
              <Loader2 size={13} />
              <span>Загрузка описания...</span>
            </div>
          )}

          {wikimapiaPanel.error && (
            <div style={{
              fontSize: 11, padding: '6px 8px', borderRadius: 4,
              backgroundColor: 'rgba(220,53,69,0.15)', border: '1px solid var(--accent-red)', color: 'var(--text-main)'
            }}>
              Не удалось загрузить описание: {wikimapiaPanel.error}
            </div>
          )}

          {wikimapiaPanel.details && (
            wikimapiaPanel.details.description ? (
              <div style={{
                fontSize: 12, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                maxHeight: 220, overflowY: 'auto', backgroundColor: 'var(--bg-tertiary)',
                padding: '6px 8px', borderRadius: 4
              }}>
                {wikimapiaPanel.details.description}
              </div>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Описание отсутствует</span>
            )
          )}

          {wikimapiaPanel.details && wikimapiaPanel.details.tags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {wikimapiaPanel.details.tags.map((tag, idx) => (
                <span
                  key={`${tag}_${idx}`}
                  style={{
                    fontSize: 10, padding: '2px 6px', borderRadius: 10,
                    backgroundColor: 'rgba(0,180,255,0.15)', border: `1px solid ${WIKIMAPIA_HIGHLIGHT_COLOR}`,
                    color: 'var(--text-main)'
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {wikimapiaPanel.details && wikimapiaPanel.details.photos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
              {wikimapiaPanel.details.photos.map((photo, idx) => (
                <img
                  key={`${photo.thumb}_${idx}`}
                  src={photo.thumb}
                  alt=""
                  loading="lazy"
                  onClick={() => window.open(photo.full, '_blank', 'noopener,noreferrer')}
                  style={{
                    width: '100%', height: 70, objectFit: 'cover', borderRadius: 3,
                    cursor: 'pointer', border: '1px solid var(--border-color)'
                  }}
                />
              ))}
            </div>
          )}

          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Центр: {wikimapiaPanel.place.center[1].toFixed(6)}, {wikimapiaPanel.place.center[0].toFixed(6)}
            {' · '}
            Площадь: {formatAreaText(wikimapiaPanel.place.area)}
          </div>

          {wikimapiaNotice && (
            <div style={{
              padding: '4px 8px', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 6,
              backgroundColor: 'rgba(40,167,69,0.15)', border: '1px solid var(--accent-green)',
              color: 'var(--accent-green)', fontSize: 11
            }}>
              <CheckCircle2 size={13} />
              <span>{wikimapiaNotice}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => window.open(
                wikimapiaPanel.details?.url || wikimapiaPanel.place.url,
                '_blank',
                'noopener,noreferrer'
              )}
            >
              <ExternalLink size={13} /> Wikimapia
            </button>
            {wikimapiaPanel.details?.wikipedia && (
              <button
                style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                onClick={() => window.open(wikimapiaPanel.details!.wikipedia, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink size={13} /> Википедия
              </button>
            )}
            <button
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => copyWikimapiaCoords(wikimapiaPanel.place)}
            >
              <Copy size={13} /> Координаты
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="primary"
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => addWikimapiaPlaceToObjects(wikimapiaPanel.place, false)}
              title="Скопировать контур объекта в объекты поиска текущим цветом"
            >
              <Square size={13} /> Добавить контур
            </button>
            <button
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => addWikimapiaPlaceToObjects(wikimapiaPanel.place, true)}
              title="Поставить точку в центре объекта"
            >
              <MapPin size={13} /> Добавить точку
            </button>
          </div>
        </div>
      )}

      {/* КАРТОЧКА ТРЕКА ИЗ АРХИВА ПОИСКОВ */}
      {archiveInfo && !editingObjectId && (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            bottom: 16,
            left: 12,
            zIndex: 35,
            width: 320,
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)',
            borderRadius: 6,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            boxShadow: '0 6px 20px rgba(0,0,0,0.6)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 10, color: 'var(--text-muted)', letterSpacing: 0.5 }}>
                АРХИВ ПОИСКОВ
              </span>
              <span style={{ fontWeight: 600, fontSize: 13, color: archiveInfo.color, wordBreak: 'break-word' }}>
                {archiveInfo.name}
              </span>
            </div>
            <button
              style={{ border: 'none', background: 'transparent', padding: 2 }}
              onClick={closeArchiveInfo}
              title="Закрыть (Esc)"
            >
              <X size={15} />
            </button>
          </div>

          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Длина фрагмента: {archiveInfo.lengthKm.toFixed(2)} км · точек: {archiveInfo.coordinates.length}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="primary"
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => addArchiveTrackToObjects(archiveInfo)}
              title="Скопировать трек в объекты поиска текущим цветом"
            >
              <Navigation size={13} /> В объекты поиска
            </button>
            <button
              style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
              onClick={() => fitArchiveTrack(archiveInfo)}
            >
              <Maximize2 size={13} /> Показать
            </button>
          </div>
        </div>
      )}
    </div>
  );
};