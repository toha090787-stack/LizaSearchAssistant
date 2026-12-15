import React, { useState, useEffect } from 'react';
import { SearchItem } from './types';
import { fetchAllSearches, persistSearch, removeSearch } from './utils/db';
import { SearchList } from './components/SearchList';
import { GeneralTab } from './components/GeneralTab';
import { CallsTab } from './components/CallsTab';
import { TestimoniesTab } from './components/TestimoniesTab';
import { TasksTracksTab } from './components/TasksTracksTab';
import { InforgTasksTab } from './components/InforgTasksTab';
import { MapTab } from './components/MapTab';
import { TransportGtfsTab } from './components/TransportGtfsTab';
import { ReportsTab } from './components/ReportsTab';
import { SearchArchiveModal } from './components/SearchArchiveModal';
import {
  FileText, Map, Bus, Sun, Moon, PhoneCall,
  MapPin, CheckSquare, FileCheck, ClipboardList, Lock, Unlock
} from 'lucide-react';

export const App: React.FC = () => {
  const [searches, setSearches] = useState<SearchItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'general' | 'calls' | 'testimonies' | 'tasks' | 'inforg' | 'map' | 'transport' | 'reports'
  >('general');
  const [isArchiveOpen, setIsArchiveOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('liza_theme');
    return (saved === 'light' || saved === 'dark') ? saved : 'dark';
  });

  const [activeTransitRoutes, setActiveTransitRoutes] = useState<string[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('liza_theme', theme);
  }, [theme]);

  useEffect(() => {
    (async () => {
      const list = await fetchAllSearches();
      setSearches(list);
      if (list.length > 0) {
        setActiveId(list[0].id);
      }
    })();
  }, []);

  const activeSearch = searches.find(s => s.id === activeId) || null;

  const handleCreate = async () => {
    const newItem: SearchItem = {
      id: `search_${Date.now()}`,
      name: 'Новый поиск',
      status: 'Активный',
      updated_at: new Date().toISOString(),
      isLocked: false,
      general: {
        applicationType: 'Город',
        status: 'Активный',
        requestDate: new Date().toISOString().slice(0, 10),
        fio: '',
        birthDate: '',
        age: '',
        gender: 'Не указан',
        missingDate: '',
        phone: '',
        missingAddress: '',
        registrationAddress: '',
        actualAddress: '',
        tiedPlaces: '',
        circumstances: '',
        searchArea: '',
        foundCoords: '',
        health: '',
        features: '',
        specialFeatures: '',
        clothing: '',
        belongings: '',
        additionalInfo: '',
        applicant: '',
        police: '',
        relativesContacts: '',
        orientationPhoto: null,
        extraPhotos: [],
        points: [],
        orientationText: '',
        isOrientationTextLocked: false
      },
      calls: [],
      testimonies: [],
      tasks: [],
      tracks: [],
      inforgTasks: [],
      mapObjects: [],
      reports: []
    };
    await persistSearch(newItem, true);
    setSearches(prev => [newItem, ...prev]);
    setActiveId(newItem.id);
  };

  const handleUpdate = (updated: SearchItem) => {
    // Заблокированная карточка не принимает изменений
    const current = searches.find(s => s.id === updated.id);
    if (current?.isLocked) return;

    // Синхронизируем статус между корнем и объектом general
    const resolvedStatus = updated.general?.status || updated.status || 'Активный';
    
    // Синхронизируем имя карточки с ФИО, если ФИО заполнено
    const resolvedName = updated.general?.fio?.trim() 
      ? updated.general.fio.trim() 
      : (updated.name || 'Новый поиск');

    const syncedItem: SearchItem = {
      ...updated,
      name: resolvedName,
      status: resolvedStatus,
      updated_at: new Date().toISOString(),
      general: {
        ...updated.general,
        status: resolvedStatus
      }
    };

    setSearches(prev => prev.map(s => (s.id === syncedItem.id ? syncedItem : s)));
    persistSearch(syncedItem).catch(err => console.warn('Tauri DB save error:', err));
  };

  const handleToggleLock = (id: string) => {
    const target = searches.find(s => s.id === id);
    if (!target) return;
    const toggled: SearchItem = {
      ...target,
      isLocked: !target.isLocked,
      updated_at: new Date().toISOString()
    };
    setSearches(prev => prev.map(s => (s.id === id ? toggled : s)));
    persistSearch(toggled, true).catch(err => console.warn('Lock save error:', err));
  };

  const handleDuplicate = async (item: SearchItem) => {
    const dup: SearchItem = {
      ...JSON.parse(JSON.stringify(item)),
      id: `search_${Date.now()}`,
      name: `${item.name} (Копия)`,
      isLocked: false,
      updated_at: new Date().toISOString()
    };
    await persistSearch(dup, true);
    setSearches(prev => [dup, ...prev]);
    setActiveId(dup.id);
  };

  const handleDelete = async (id: string) => {
    if (searches.find(s => s.id === id)?.isLocked) {
      alert('Карточка заблокирована. Сначала снимите блокировку.');
      return;
    }
    if (!confirm('Вы действительно хотите удалить этот поиск?')) return;
    await removeSearch(id);
    const filtered = searches.filter(s => s.id !== id);
    setSearches(filtered);
    if (activeId === id) {
      setActiveId(filtered.length > 0 ? filtered[0].id : null);
    }
  };

  const handleImport = async (importedList: SearchItem[]) => {
    const saved: SearchItem[] = [];
    for (const item of importedList) {
      try {
        // immediate = true: каждая карточка сохраняется сразу, без общего debounce
        await persistSearch(item, true);
        saved.push(item);
      } catch (err) {
        console.error('Import: не удалось сохранить карточку', item.id, err);
      }
    }

    setSearches(prev => {
      const savedIds = new Set(saved.map(s => s.id));
      return [...saved, ...prev.filter(s => !savedIds.has(s.id))];
    });

    if (saved.length > 0) setActiveId(saved[0].id);
  };

  const toggleTransitRoute = (routeId: string) => {
    setActiveTransitRoutes(prev =>
      prev.includes(routeId) ? prev.filter(id => id !== routeId) : [...prev, routeId]
    );
  };

  return (
    <div style={{ display: 'flex', width: '100vw', height: '100vh', backgroundColor: 'var(--bg-primary)' }}>
      <SearchList
        searches={searches}
        activeId={activeId}
        onSelect={setActiveId}
        onCreate={handleCreate}
        onDuplicate={handleDuplicate}
        onDelete={handleDelete}
        onToggleLock={handleToggleLock}
        onOpenArchive={() => setIsArchiveOpen(true)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
      />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{
          height: 48, borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 14px'
        }}>
          <div style={{ display: 'flex', gap: 4, overflowX: 'auto' }}>
            <button
              className={activeTab === 'general' ? 'primary' : ''}
              onClick={() => setActiveTab('general')}
            >
              <FileText size={14} /> Общие сведения
            </button>
            <button
              className={activeTab === 'calls' ? 'primary' : ''}
              onClick={() => setActiveTab('calls')}
            >
              <PhoneCall size={14} /> Прозвоны
            </button>
            <button
              className={activeTab === 'testimonies' ? 'primary' : ''}
              onClick={() => setActiveTab('testimonies')}
            >
              <MapPin size={14} /> Свидетельства
            </button>
            <button
              className={activeTab === 'tasks' ? 'primary' : ''}
              onClick={() => setActiveTab('tasks')}
            >
              <CheckSquare size={14} /> Задачи и треки
            </button>
            <button
              className={activeTab === 'inforg' ? 'primary' : ''}
              onClick={() => setActiveTab('inforg')}
            >
              <FileCheck size={14} /> Задачи Инфорга
            </button>
            <button
              className={activeTab === 'map' ? 'primary' : ''}
              onClick={() => setActiveTab('map')}
            >
              <Map size={14} /> Карта
            </button>
            <button
              className={activeTab === 'transport' ? 'primary' : ''}
              onClick={() => setActiveTab('transport')}
            >
              <Bus size={14} /> Транспорт СПб и ЛО
            </button>
            <button
              className={activeTab === 'reports' ? 'primary' : ''}
              onClick={() => setActiveTab('reports')}
            >
              <ClipboardList size={14} /> Отчёты
            </button>
          </div>

          <button
            onClick={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}
            title="Сменить тему оформления"
            style={{ padding: 6 }}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>

        {activeSearch && activeSearch.isLocked && (
          <div style={{
            padding: '6px 14px', fontSize: 12, display: 'flex',
            justifyContent: 'space-between', alignItems: 'center',
            backgroundColor: 'rgba(255,193,7,0.15)', borderBottom: '1px solid #ffc107',
            color: 'var(--text-main)'
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={12} /> Карточка заблокирована от изменений
            </span>
            <button
              onClick={() => handleToggleLock(activeSearch.id)}
              style={{ padding: '2px 8px', fontSize: 11 }}
            >
              <Unlock size={12} /> Разблокировать
            </button>
          </div>
        )}

        <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
          {activeSearch ? (
            <>
              <fieldset
                disabled={!!activeSearch.isLocked}
                style={{
                  border: 0, margin: 0, padding: 0, minWidth: 0,
                  width: '100%', height: '100%'
                }}
              >
                {activeTab === 'general' && (
                  <GeneralTab search={activeSearch} onChange={handleUpdate} />
                )}
                {activeTab === 'calls' && (
                  <CallsTab search={activeSearch} onChange={handleUpdate} />
                )}
                {activeTab === 'testimonies' && (
                  <TestimoniesTab
                    search={activeSearch}
                    onChange={handleUpdate}
                    onNavigateToMap={() => setActiveTab('map')}
                  />
                )}
                {activeTab === 'tasks' && (
                  <TasksTracksTab
                    search={activeSearch}
                    onChange={handleUpdate}
                    onNavigateToMap={() => setActiveTab('map')}
                  />
                )}
                {activeTab === 'inforg' && (
                  <InforgTasksTab search={activeSearch} onChange={handleUpdate} />
                )}
                {activeTab === 'transport' && (
                  <TransportGtfsTab
                    search={activeSearch}
                    onChange={handleUpdate}
                    activeTransitRoutes={activeTransitRoutes}
                    onToggleRouteOnMap={toggleTransitRoute}
                    onNavigateToMap={() => setActiveTab('map')}
                  />
                )}
                {activeTab === 'reports' && (
                  <ReportsTab search={activeSearch} onChange={handleUpdate} />
                )}
              </fieldset>

              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                opacity: activeTab === 'map' ? 1 : 0,
                pointerEvents: activeTab === 'map' ? 'auto' : 'none',
                zIndex: activeTab === 'map' ? 10 : -10
              }}>
                <MapTab
                  search={activeSearch}
                  onChange={handleUpdate}
                  activeTransitRoutes={activeTransitRoutes}
                  isVisible={activeTab === 'map'}
                  onToggleTransitRoute={toggleTransitRoute}
                />
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
              Выберите поиск из списка слева или создайте новый.
            </div>
          )}
        </div>
      </div>

      <SearchArchiveModal
        isOpen={isArchiveOpen}
        onClose={() => setIsArchiveOpen(false)}
        searches={searches}
        onImport={handleImport}
      />
    </div>
  );
};