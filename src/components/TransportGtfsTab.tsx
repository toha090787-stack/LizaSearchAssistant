import React, { useState, useEffect } from 'react';
import { GtfsRoute, SearchItem } from '../types';
import { parseAndStoreGtfsZip, getStoredRoutes, openGtfsDB } from '../utils/gtfs';
import { UploadCloud, Search, Eye, EyeOff, FileText, Bus } from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
  activeTransitRoutes?: string[];
  activeRoutesOnMap?: string[];
  onToggleRouteOnMap: (routeId: string) => void;
  onNavigateToMap: () => void;
}

const DEMO_ROUTES: GtfsRoute[] = [
  {
    route_id: 'bus_24',
    route_short_name: '24',
    route_long_name: 'Хасанская улица — Метро Василеостровская',
    route_type: '3',
    shape: [
      [30.4901, 59.9412], [30.4205, 59.9318], [30.3609, 59.9311],
      [30.3158, 59.9343], [30.2782, 59.9421]
    ]
  },
  {
    route_id: 'bus_1',
    route_short_name: '1',
    route_long_name: 'Наличная улица — Новосибирская улица',
    route_type: '3',
    shape: [
      [30.2281, 59.9420], [30.2815, 59.9472], [30.3012, 59.9540],
      [30.3114, 59.9721], [30.3182, 59.9880]
    ]
  },
  {
    route_id: 'tram_3',
    route_short_name: '3',
    route_long_name: 'Площадь Репина — Финляндский вокзал',
    route_type: '0',
    shape: [
      [30.2812, 59.9192], [30.3102, 59.9284], [30.3341, 59.9340],
      [30.3392, 59.9481], [30.3562, 59.9560]
    ]
  }
];

export const TransportGtfsTab: React.FC<Props> = ({
  search,
  onChange,
  activeTransitRoutes,
  activeRoutesOnMap,
  onToggleRouteOnMap,
  onNavigateToMap
}) => {
  // Защита от undefined с поддержкой обоих вариантов передачи пропсов
  const activeRoutes: string[] = activeTransitRoutes || activeRoutesOnMap || [];

  const [routes, setRoutes] = useState<GtfsRoute[]>([]);
  const [filterType, setFilterType] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>(
    () => sessionStorage.getItem('liza_gtfs_search_query') || ''
  );
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    loadRoutes();
  }, []);

  useEffect(() => {
    sessionStorage.setItem('liza_gtfs_search_query', searchQuery);
  }, [searchQuery]);

  const loadRoutes = async () => {
    setIsLoading(true);
    try {
      let list = await getStoredRoutes();
      if (!list || list.length === 0) {
        const db = await openGtfsDB();
        const tx = db.transaction('routes', 'readwrite');
        const store = tx.objectStore('routes');
        DEMO_ROUTES.forEach(r => store.put(r));
        list = DEMO_ROUTES;
      }
      setRoutes(list);
    } finally {
      setIsLoading(false);
    }
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    setStatusMsg('Обработка feed.zip...');
    try {
      const buf = await file.arrayBuffer();
      const res = await parseAndStoreGtfsZip(buf);
      setStatusMsg(`Успешно загружено: ${res.routesCount} маршрутов, ${res.stopsCount} остановок.`);
      await loadRoutes();
    } catch (err: any) {
      alert('Ошибка обработки GTFS архива: ' + (err?.message || err));
      setStatusMsg(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleToggle = (route: GtfsRoute) => {
    onToggleRouteOnMap(route.route_id);
    if (!activeRoutes.includes(route.route_id)) {
      onNavigateToMap();
    }
  };

  const updateRouteColor = (routeId: string, newColor: string) => {
    const updatedColors = {
      ...(search?.transitRouteColors || {}),
      [routeId]: newColor
    };
    onChange({
      ...search,
      transitRouteColors: updatedColors,
      updated_at: new Date().toISOString()
    });
  };

  const exportRouteToGpx = (route: GtfsRoute) => {
    const coords = route.shape || [];
    let trkpts = '';
    coords.forEach(([lon, lat]) => {
      trkpts += `      <trkpt lat="${lat}" lon="${lon}"></trkpt>\n`;
    });

    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="LizaSearchAssistant">
  <trk>
    <name>Маршрут №${route.route_short_name} (${route.route_long_name})</name>
    <trkseg>
${trkpts}    </trkseg>
  </trk>
</gpx>`;

    const blob = new Blob([gpx], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `route_${route.route_short_name}.gpx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const q = searchQuery.toLowerCase().trim();
  const filtered = routes.filter(r => {
    const matchText =
      (r.route_short_name || '').toLowerCase().includes(q) ||
      (r.route_long_name || '').toLowerCase().includes(q);

    if (!matchText) return false;
    if (filterType === 'bus') return r.route_type === '3';
    if (filterType === 'tram') return r.route_type === '0';
    if (filterType === 'trolley') return r.route_type === '800';
    return true;
  });

  const sortedFiltered = [...filtered].sort((a, b) => {
    const aActive = activeRoutes.includes(a.route_id) ? 1 : 0;
    const bActive = activeRoutes.includes(b.route_id) ? 1 : 0;
    return bActive - aActive;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 20, gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bus color="var(--accent-orange)" />
            Общественный транспорт СПб и ЛО (GTFS)
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            Поиск маршрутов, наложение трасс на карту и локализация путей движения.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{
            cursor: 'pointer', padding: '6px 12px', backgroundColor: 'var(--accent-orange)',
            color: '#fff', borderRadius: 4, display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13
          }}>
            <UploadCloud size={15} />
            {isLoading ? 'Загрузка...' : 'Загрузить feed.zip'}
            <input type="file" accept=".zip" style={{ display: 'none' }} onChange={handleZipUpload} disabled={isLoading} />
          </label>
        </div>
      </div>

      {statusMsg && (
        <div style={{ padding: '8px 12px', borderRadius: 4, backgroundColor: 'var(--bg-tertiary)', fontSize: 12, color: 'var(--accent-orange)' }}>
          {statusMsg}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <div style={{ position: 'relative', width: 340 }}>
          <Search size={14} style={{ position: 'absolute', left: 8, top: 9, color: 'var(--text-muted)' }} />
          <input
            style={{ width: '100%', paddingLeft: 28 }}
            placeholder="Номер или направление маршрута..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        <select value={filterType} onChange={e => setFilterType(e.target.value)}>
          <option value="all">Все виды транспорта</option>
          <option value="bus">Автобусы</option>
          <option value="tram">Трамваи</option>
          <option value="trolley">Троллейбусы</option>
        </select>

        <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
          Маршрутов: <strong>{sortedFiltered.length}</strong> (на карте: {activeRoutes.length})
        </span>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 6 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: 1 }}>
              <th style={{ padding: 10, width: 140 }}>Номер / Цвет</th>
              <th style={{ padding: 10 }}>Направление / Трасса</th>
              <th style={{ padding: 10, width: 110 }}>Тип</th>
              <th style={{ padding: 10, width: 220, textAlign: 'right' }}>Действия</th>
            </tr>
          </thead>
          <tbody>
            {sortedFiltered.map(r => {
              const isOnMap = activeRoutes.includes(r.route_id);
              const routeColor = search?.transitRouteColors?.[r.route_id] || '#ff6a00';

              return (
                <tr
                  key={r.route_id}
                  style={{
                    borderBottom: '1px solid var(--border-color)',
                    backgroundColor: isOnMap ? 'rgba(255,106,0,0.08)' : 'transparent'
                  }}
                >
                  <td style={{ padding: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', position: 'relative' }} title="Нажмите, чтобы изменить цвет линии маршрута">
                        <span style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: routeColor, border: '2px solid #fff', display: 'inline-block', flexShrink: 0 }}></span>
                        <input
                          type="color"
                          value={routeColor}
                          onChange={e => updateRouteColor(r.route_id, e.target.value)}
                          style={{ position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' }}
                        />
                      </label>
                      <strong style={{ fontSize: 13, color: routeColor }}>
                        № {r.route_short_name}
                      </strong>
                    </div>
                  </td>
                  <td style={{ padding: 10 }}>
                    <div style={{ fontWeight: isOnMap ? 600 : 400 }}>{r.route_long_name}</div>
                  </td>
                  <td style={{ padding: 10, color: 'var(--text-muted)' }}>
                    {r.route_type === '3' ? 'Автобус' : r.route_type === '0' ? 'Трамвай' : 'Троллейбус'}
                  </td>
                  <td style={{ padding: 10, textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <button
                        className={isOnMap ? '' : 'primary'}
                        style={isOnMap ? { backgroundColor: 'var(--accent-red)', borderColor: 'var(--accent-red)', color: '#fff' } : {}}
                        onClick={() => handleToggle(r)}
                      >
                        {isOnMap ? <><EyeOff size={13} /> Скрыть</> : <><Eye size={13} /> На карту</>}
                      </button>
                      <button onClick={() => exportRouteToGpx(r)}>
                        <FileText size={13} /> GPX
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}

            {sortedFiltered.length === 0 && (
              <tr>
                <td colSpan={4} style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Маршруты не найдены.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};