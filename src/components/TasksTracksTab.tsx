import React, { useRef, useState, useEffect, useCallback, memo } from 'react';
import { SearchItem, GroupTask, GroupTrack, GroupCategory } from '../types';
import { parseGPX, generateGPXString, CATEGORY_COLORS, PRESET_COLORS } from '../utils/geo';
import {
  Plus, Upload, Download, Trash2, Edit3, Eye, EyeOff, Check, X,
  FileText, Image as ImageIcon, Video
} from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
  onNavigateToMap: () => void;
}

const CATEGORIES: GroupCategory[] = [
  'Лиса', 'ГБР', 'Ветер', 'Автоном', 'Кинолог', 'Пегас', 'БПЛА', 'Борт', 'Вода', 'МЧС', 'Полиция', 'Др Отряд'
];

// Изолированное текстовое поле отчета с локальным состоянием (печатается без лагов)
const TrackReportInput: React.FC<{
  initialValue: string;
  onSave: (val: string) => void;
}> = memo(({ initialValue, onSave }) => {
  const [val, setVal] = useState(initialValue);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setVal(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setVal(nextVal);

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      onSave(nextVal);
    }, 400);
  };

  const handleBlur = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    onSave(val);
  };

  return (
    <textarea
      rows={2}
      style={{ width: '100%', resize: 'vertical', fontSize: 12, lineHeight: 1.4 }}
      placeholder="Впишите отчёт группы (маршрут, препятствия, найденные ориентиры, координаты)..."
      value={val}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
});

// Изолированная карточка трека: не перерисовывает соседей при наборе текста
const TrackCardItem: React.FC<{
  item: GroupTrack;
  isEditing: boolean;
  trackForm: Partial<GroupTrack>;
  setTrackForm: (f: Partial<GroupTrack>) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onStartEdit: (t: GroupTrack) => void;
  onDelete: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onUpdateColor: (id: string, color: string) => void;
  onUpdateReport: (id: string, report: string) => void;
  onUploadGpxClick: (id: string) => void;
  onDeleteGpx: (trackId: string, idx: number) => void;
  onUploadPhotoClick: (id: string) => void;
  onDeletePhoto: (trackId: string, idx: number) => void;
  onUploadVideoClick: (id: string) => void;
  onDeleteVideo: (trackId: string, idx: number) => void;
  onOpenLightbox: (url: string) => void;
}> = memo(({
  item, isEditing, trackForm, setTrackForm, onSaveEdit, onCancelEdit, onStartEdit,
  onDelete, onToggleVisibility, onUpdateColor, onUpdateReport, onUploadGpxClick,
  onDeleteGpx, onUploadPhotoClick, onDeletePhoto, onUploadVideoClick, onDeleteVideo, onOpenLightbox
}) => {
  const catColor = item.color || CATEGORY_COLORS[item.category] || '#007acc';

  if (isEditing) {
    return (
      <div style={{
        backgroundColor: 'var(--bg-secondary)', border: '2px solid var(--accent-orange)',
        borderRadius: 6, padding: 14, display: 'flex', flexDirection: 'column', gap: 12
      }}>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 10, alignItems: 'center' }}>
          <input
            placeholder="Название группы (напр. Лиса 1)"
            value={trackForm.groupName ?? ''}
            onChange={e => setTrackForm({ ...trackForm, groupName: e.target.value })}
            style={{ fontWeight: 600 }}
          />
          <select
            value={trackForm.category ?? 'Лиса'}
            onChange={e => {
              const cat = e.target.value as GroupCategory;
              setTrackForm({ ...trackForm, category: cat, color: CATEGORY_COLORS[cat] });
            }}
          >
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <input
            placeholder="Дата"
            value={trackForm.date ?? ''}
            onChange={e => setTrackForm({ ...trackForm, date: e.target.value })}
          />
          <input
            placeholder="Старший группы"
            value={trackForm.leader ?? ''}
            onChange={e => setTrackForm({ ...trackForm, leader: e.target.value })}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="primary" onClick={onSaveEdit} title="Сохранить"><Check size={14} /> Сохранить</button>
            <button onClick={onCancelEdit} title="Отмена"><X size={14} /></button>
          </div>
        </div>

        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Цвет трека:</label>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="color"
              value={trackForm.color || catColor}
              onChange={e => setTrackForm({ ...trackForm, color: e.target.value })}
              style={{ width: 26, height: 26, padding: 0, border: 'none', cursor: 'pointer', background: 'transparent' }}
            />
            <div style={{ display: 'flex', gap: 4 }}>
              {PRESET_COLORS.map(c => (
                <div
                  key={c}
                  onClick={() => setTrackForm({ ...trackForm, color: c })}
                  style={{
                    width: 18, height: 18, backgroundColor: c, borderRadius: 3, cursor: 'pointer',
                    border: (trackForm.color || catColor) === c ? '2px solid #fff' : '1px solid rgba(0,0,0,0.2)'
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div>
          <label style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Отчёт группы по треку:</label>
          <textarea
            rows={3}
            style={{ width: '100%', resize: 'vertical' }}
            placeholder="Опишите ход выполнения задачи..."
            value={trackForm.report ?? ''}
            onChange={e => setTrackForm({ ...trackForm, report: e.target.value })}
          />
        </div>
      </div>
    );
  }

  return (
    <div style={{
      backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)',
      borderRadius: 6, padding: 14, display: 'flex', flexDirection: 'column', gap: 12
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', position: 'relative' }} title="Изменить цвет трека">
            <span style={{ width: 16, height: 16, borderRadius: '50%', backgroundColor: catColor, border: '2px solid #fff', display: 'inline-block' }} />
            <input
              type="color"
              value={catColor}
              onChange={e => onUpdateColor(item.id, e.target.value)}
              style={{ position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' }}
            />
          </label>
          <div>
            <strong style={{ fontSize: 14 }}>{item.groupName || 'Без названия'}</strong>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>({item.category})</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>• {item.date}</span>
          {item.leader && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>• Старший: <strong>{item.leader}</strong></span>}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => onUploadGpxClick(item.id)}>
            <Upload size={12} /> Загрузить GPX
          </button>
          <button
            style={{ padding: 4, color: item.visibleOnMap ? 'var(--accent-orange)' : 'var(--text-muted)' }}
            onClick={() => onToggleVisibility(item.id)}
            title={item.visibleOnMap ? 'Скрыть с карты' : 'Показать на карте'}
          >
            {item.visibleOnMap ? <Eye size={15} /> : <EyeOff size={15} />}
          </button>
          <button style={{ padding: 4 }} onClick={() => onStartEdit(item)}>
            <Edit3 size={15} />
          </button>
          <button style={{ padding: 4 }} onClick={() => onDelete(item.id)}>
            <Trash2 size={15} color="var(--accent-red)" />
          </button>
        </div>
      </div>

      {item.gpxTracks.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>GPX файлы:</span>
          {item.gpxTracks.map((tr, idx) => (
            <div key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, backgroundColor: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: 4 }}>
              <span>{tr.name} ({tr.coordinates.length} тчк)</span>
              <button
                style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer' }}
                onClick={() => onDeleteGpx(item.id, idx)}
                title="Удалить GPX трек"
              >
                <X size={12} color="var(--accent-red)" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
          <FileText size={13} color="var(--accent-orange)" />
          <span style={{ fontSize: 12, fontWeight: 600 }}>Отчёт группы:</span>
        </div>
        <TrackReportInput
          initialValue={item.report || ''}
          onSave={r => onUpdateReport(item.id, r)}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, borderTop: '1px solid var(--border-color)', paddingTop: 10 }}>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <ImageIcon size={13} color="var(--accent-orange)" /> Фотографии ({item.photos?.length || 0})
            </span>
            <button style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => onUploadPhotoClick(item.id)}>
              <Plus size={12} /> Добавить фото
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(item.photos || []).map((photo, pIdx) => (
              <div
                key={pIdx}
                onDoubleClick={() => onOpenLightbox(photo)}
                title="Двойной клик для увеличения"
                style={{
                  position: 'relative', width: 75, height: 75, borderRadius: 4,
                  overflow: 'hidden', border: '1px solid var(--border-color)',
                  cursor: 'zoom-in', backgroundColor: 'var(--bg-tertiary)'
                }}
              >
                <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                <button
                  onClick={(e) => { e.stopPropagation(); onDeletePhoto(item.id, pIdx); }}
                  style={{
                    position: 'absolute', top: 2, right: 2, padding: 2,
                    backgroundColor: 'rgba(0,0,0,0.6)', border: 'none', borderRadius: '50%', color: '#fff', cursor: 'pointer'
                  }}
                  title="Удалить фото"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
            {(!item.photos || item.photos.length === 0) && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Фотографии не прикреплены</span>
            )}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Video size={13} color="var(--accent-orange)" /> Видеозаписи ({item.videos?.length || 0})
            </span>
            <button style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => onUploadVideoClick(item.id)}>
              <Plus size={12} /> Добавить видео
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(item.videos || []).map((vid, vIdx) => (
              <div
                key={vIdx}
                style={{
                  position: 'relative', width: 140, height: 85, borderRadius: 4,
                  overflow: 'hidden', border: '1px solid var(--border-color)', backgroundColor: '#000'
                }}
              >
                <video src={vid} controls style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                <button
                  onClick={() => onDeleteVideo(item.id, vIdx)}
                  style={{
                    position: 'absolute', top: 2, right: 2, padding: 2,
                    backgroundColor: 'rgba(0,0,0,0.6)', border: 'none', borderRadius: '50%', color: '#fff', cursor: 'pointer'
                  }}
                  title="Удалить видео"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
            {(!item.videos || item.videos.length === 0) && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Видеозаписи не прикреплены</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

export const TasksTracksTab: React.FC<Props> = ({ search, onChange }) => {
  const [activeSubTab, setActiveSubTab] = useState<'tracks' | 'tasks'>('tracks');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState<Partial<GroupTask>>({});
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [trackForm, setTrackForm] = useState<Partial<GroupTrack>>({});

  const [activeUploadId, setActiveUploadId] = useState<string | null>(null);
  const gpxTaskInputRef = useRef<HTMLInputElement>(null);
  const gpxTrackInputRef = useRef<HTMLInputElement>(null);
  const trackPhotoInputRef = useRef<HTMLInputElement>(null);
  const trackVideoInputRef = useRef<HTMLInputElement>(null);

  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const tasks = search.tasks || [];
  const tracks = search.tracks || [];

  const handleAddTrack = () => {
    const newTrack: GroupTrack = {
      id: `track_${Date.now()}`,
      groupName: '',
      category: 'Лиса',
      date: new Date().toLocaleDateString(),
      leader: '',
      visibleOnMap: true,
      color: CATEGORY_COLORS['Лиса'],
      gpxTracks: [],
      report: '',
      photos: [],
      videos: []
    };
    onChange({ ...search, tracks: [newTrack, ...tracks], updated_at: new Date().toISOString() });
    setEditingTrackId(newTrack.id);
    setTrackForm(newTrack);
  };

  const handleSaveTrack = useCallback(() => {
    if (!editingTrackId) return;
    const nextTracks = tracks.map(t => (t.id === editingTrackId ? ({ ...t, ...trackForm } as GroupTrack) : t));
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
    setEditingTrackId(null);
  }, [editingTrackId, tracks, trackForm, search, onChange]);

  const handleDeleteTrack = useCallback((id: string) => {
    if (!confirm('Удалить трек группы?')) return;
    onChange({ ...search, tracks: tracks.filter(t => t.id !== id), updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleToggleTrackVisibility = useCallback((id: string) => {
    const next = tracks.map(t => (t.id === id ? { ...t, visibleOnMap: !t.visibleOnMap } : t));
    onChange({ ...search, tracks: next, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleUpdateTrackColor = useCallback((id: string, color: string) => {
    const nextTracks = tracks.map(t => (t.id === id ? { ...t, color } : t));
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleUpdateTrackReport = useCallback((id: string, report: string) => {
    const nextTracks = tracks.map(t => (t.id === id ? { ...t, report } : t));
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleDeleteTrackGpx = useCallback((trackId: string, trackIdx: number) => {
    const nextTracks = tracks.map(t => {
      if (t.id === trackId) {
        return { ...t, gpxTracks: t.gpxTracks.filter((_, idx) => idx !== trackIdx) };
      }
      return t;
    });
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleDeleteTrackPhoto = useCallback((trackId: string, photoIdx: number) => {
    const nextTracks = tracks.map(t => {
      if (t.id === trackId) {
        return { ...t, photos: (t.photos || []).filter((_, idx) => idx !== photoIdx) };
      }
      return t;
    });
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleDeleteTrackVideo = useCallback((trackId: string, videoIdx: number) => {
    const nextTracks = tracks.map(t => {
      if (t.id === trackId) {
        return { ...t, videos: (t.videos || []).filter((_, idx) => idx !== videoIdx) };
      }
      return t;
    });
    onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
  }, [tracks, search, onChange]);

  const handleTrackGpxUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeUploadId) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const xml = event.target?.result as string;
        const parsed = parseGPX(xml);
        if (parsed.length > 0) {
          const nextTracks = tracks.map(t => (t.id === activeUploadId ? { ...t, gpxTracks: [...t.gpxTracks, ...parsed] } : t));
          onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
        }
      } catch (err: any) {
        alert('Ошибка чтения GPX: ' + err?.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleTrackPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeUploadId) return;

    const targetTrack = tracks.find(t => t.id === activeUploadId);
    if (!targetTrack) return;

    const currentPhotos = [...(targetTrack.photos || [])];
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        currentPhotos.push(event.target?.result as string);
        const nextTracks = tracks.map(t => (t.id === activeUploadId ? { ...t, photos: currentPhotos } : t));
        onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleTrackVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeUploadId) return;

    const targetTrack = tracks.find(t => t.id === activeUploadId);
    if (!targetTrack) return;

    const currentVideos = [...(targetTrack.videos || [])];
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        currentVideos.push(event.target?.result as string);
        const nextTracks = tracks.map(t => (t.id === activeUploadId ? { ...t, videos: currentVideos } : t));
        onChange({ ...search, tracks: nextTracks, updated_at: new Date().toISOString() });
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  // Задачи
  const handleAddTask = () => {
    const newTask: GroupTask = {
      id: `task_${Date.now()}`,
      groupName: '',
      category: 'Лиса',
      date: new Date().toLocaleDateString(),
      leader: '',
      description: '',
      visibleOnMap: true,
      color: CATEGORY_COLORS['Лиса'],
      gpxTracks: [],
      attachedObjectIds: []
    };
    onChange({ ...search, tasks: [newTask, ...tasks], updated_at: new Date().toISOString() });
    setEditingTaskId(newTask.id);
    setTaskForm(newTask);
  };

  const handleSaveTask = () => {
    if (!editingTaskId) return;
    const nextTasks = tasks.map(t => (t.id === editingTaskId ? ({ ...t, ...taskForm } as GroupTask) : t));
    onChange({ ...search, tasks: nextTasks, updated_at: new Date().toISOString() });
    setEditingTaskId(null);
  };

  const handleDeleteTask = (id: string) => {
    if (!confirm('Удалить задачу?')) return;
    onChange({ ...search, tasks: tasks.filter(t => t.id !== id), updated_at: new Date().toISOString() });
  };

  const handleDeleteTaskGpx = (taskId: string, trackIdx: number) => {
    const nextTasks = tasks.map(t => {
      if (t.id === taskId) {
        return { ...t, gpxTracks: t.gpxTracks.filter((_, idx) => idx !== trackIdx) };
      }
      return t;
    });
    onChange({ ...search, tasks: nextTasks, updated_at: new Date().toISOString() });
  };

  const handleRemoveAttachedObject = (taskId: string, objId: string) => {
    const nextTasks = tasks.map(t => {
      if (t.id === taskId) {
        return { ...t, attachedObjectIds: (t.attachedObjectIds || []).filter(id => id !== objId) };
      }
      return t;
    });
    onChange({ ...search, tasks: nextTasks, updated_at: new Date().toISOString() });
  };

  const handleTaskGpxUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeUploadId) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const xml = event.target?.result as string;
        const parsed = parseGPX(xml);
        if (parsed.length > 0) {
          const nextTasks = tasks.map(t => (t.id === activeUploadId ? { ...t, gpxTracks: [...t.gpxTracks, ...parsed] } : t));
          onChange({ ...search, tasks: nextTasks, updated_at: new Date().toISOString() });
        }
      } catch (err: any) {
        alert('Ошибка чтения GPX: ' + err?.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDownloadTaskGpx = (task: GroupTask) => {
    const attachedObjs = (search.mapObjects || []).filter(o => (task.attachedObjectIds || []).includes(o.id));
    if ((!task.gpxTracks || task.gpxTracks.length === 0) && attachedObjs.length === 0) {
      alert('У данной задачи нет ни GPX треков, ни привязанных объектов карты.');
      return;
    }
    const gpxStr = generateGPXString(task.gpxTracks, attachedObjs);
    const blob = new Blob([gpxStr], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `task_${task.groupName || 'liza'}.gpx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 20, gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className={activeSubTab === 'tracks' ? 'primary' : ''}
            onClick={() => setActiveSubTab('tracks')}
          >
            Треки групп ({tracks.length})
          </button>
          <button
            className={activeSubTab === 'tasks' ? 'primary' : ''}
            onClick={() => setActiveSubTab('tasks')}
          >
            Задачи ({tasks.length})
          </button>
        </div>

        {activeSubTab === 'tracks' ? (
          <button className="primary" onClick={handleAddTrack}><Plus size={15} /> Добавить трек группы</button>
        ) : (
          <button className="primary" onClick={handleAddTask}><Plus size={15} /> Создать задачу</button>
        )}
      </div>

      <input ref={gpxTaskInputRef} type="file" accept=".gpx" style={{ display: 'none' }} onChange={handleTaskGpxUpload} />
      <input ref={gpxTrackInputRef} type="file" accept=".gpx" style={{ display: 'none' }} onChange={handleTrackGpxUpload} />
      <input ref={trackPhotoInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handleTrackPhotoUpload} />
      <input ref={trackVideoInputRef} type="file" accept="video/*" multiple style={{ display: 'none' }} onChange={handleTrackVideoUpload} />

      {activeSubTab === 'tracks' && (
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tracks.map(item => (
            <TrackCardItem
              key={item.id}
              item={item}
              isEditing={item.id === editingTrackId}
              trackForm={trackForm}
              setTrackForm={setTrackForm}
              onSaveEdit={handleSaveTrack}
              onCancelEdit={() => setEditingTrackId(null)}
              onStartEdit={(t) => { setEditingTrackId(t.id); setTrackForm(t); }}
              onDelete={handleDeleteTrack}
              onToggleVisibility={handleToggleTrackVisibility}
              onUpdateColor={handleUpdateTrackColor}
              onUpdateReport={handleUpdateTrackReport}
              onUploadGpxClick={(id) => { setActiveUploadId(id); gpxTrackInputRef.current?.click(); }}
              onDeleteGpx={handleDeleteTrackGpx}
              onUploadPhotoClick={(id) => { setActiveUploadId(id); trackPhotoInputRef.current?.click(); }}
              onDeletePhoto={handleDeleteTrackPhoto}
              onUploadVideoClick={(id) => { setActiveUploadId(id); trackVideoInputRef.current?.click(); }}
              onDeleteVideo={handleDeleteTrackVideo}
              onOpenLightbox={setLightboxImage}
            />
          ))}

          {tracks.length === 0 && (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)', backgroundColor: 'var(--bg-secondary)', borderRadius: 6 }}>
              Треки групп не добавлены. Нажмите «Добавить трек группы».
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'tasks' && (
        <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 6 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: 1 }}>
                <th style={{ padding: 10, width: 220 }}>Группа / Цвет</th>
                <th style={{ padding: 10, width: 110 }}>Дата</th>
                <th style={{ padding: 10, width: 140 }}>Старший</th>
                <th style={{ padding: 10 }}>Описание задачи</th>
                <th style={{ padding: 10, width: 220 }}>Загруженные треки GPX</th>
                <th style={{ padding: 10, width: 200 }}>Привязанные объекты карты</th>
                <th style={{ padding: 10, width: 130, textAlign: 'right' }}>Действия</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map(item => {
                const isEditing = item.id === editingTaskId;
                const catColor = item.color || CATEGORY_COLORS[item.category] || '#6c757d';
                const attachedObjects = (search.mapObjects || []).filter(o => (item.attachedObjectIds || []).includes(o.id));

                if (isEditing) {
                  return (
                    <tr key={item.id} style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: 6 }}>
                        <input
                          style={{ width: '100%', marginBottom: 4 }}
                          placeholder="Название группы"
                          value={taskForm.groupName ?? ''}
                          onChange={e => setTaskForm({ ...taskForm, groupName: e.target.value })}
                        />
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <select
                            style={{ flex: 1 }}
                            value={taskForm.category ?? 'Лиса'}
                            onChange={e => {
                              const cat = e.target.value as GroupCategory;
                              setTaskForm({ ...taskForm, category: cat, color: CATEGORY_COLORS[cat] });
                            }}
                          >
                            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                          <input
                            type="color"
                            value={taskForm.color || catColor}
                            onChange={e => setTaskForm({ ...taskForm, color: e.target.value })}
                            style={{ width: 28, height: 28, padding: 0, border: 'none', cursor: 'pointer', background: 'transparent' }}
                          />
                        </div>
                      </td>
                      <td style={{ padding: 6 }}>
                        <input style={{ width: '100%' }} value={taskForm.date ?? ''} onChange={e => setTaskForm({ ...taskForm, date: e.target.value })} />
                      </td>
                      <td style={{ padding: 6 }}>
                        <input style={{ width: '100%' }} placeholder="Старший" value={taskForm.leader ?? ''} onChange={e => setTaskForm({ ...taskForm, leader: e.target.value })} />
                      </td>
                      <td style={{ padding: 6 }}>
                        <textarea rows={2} style={{ width: '100%' }} placeholder="Описание задачи..." value={taskForm.description ?? ''} onChange={e => setTaskForm({ ...taskForm, description: e.target.value })} />
                      </td>
                      <td style={{ padding: 6 }} colSpan={2}>
                        <label style={{ fontSize: 11, display: 'block', marginBottom: 2 }}>Привязка объектов с карты:</label>
                        <select
                          multiple
                          style={{ width: '100%', height: 65 }}
                          value={taskForm.attachedObjectIds ?? []}
                          onChange={e => {
                            const vals = Array.from(e.target.selectedOptions, opt => opt.value);
                            setTaskForm({ ...taskForm, attachedObjectIds: vals });
                          }}
                        >
                          {search.mapObjects.map(obj => (
                            <option key={obj.id} value={obj.id}>{obj.name} ({obj.type})</option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: 6, textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button className="primary" style={{ padding: 4 }} onClick={handleSaveTask}><Check size={14} /></button>
                          <button style={{ padding: 4 }} onClick={() => setEditingTaskId(null)}><X size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={item.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: catColor, border: '2px solid #fff', display: 'inline-block', flexShrink: 0 }} />
                        <strong style={{ fontSize: 13 }}>{item.groupName || 'Без названия'}</strong>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 20 }}>{item.category}</div>
                    </td>
                    <td style={{ padding: 10, color: 'var(--text-muted)' }}>{item.date}</td>
                    <td style={{ padding: 10 }}>{item.leader || '—'}</td>
                    <td style={{ padding: 10, whiteSpace: 'pre-wrap' }}>{item.description || '—'}</td>
                    <td style={{ padding: 10 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button
                            style={{ padding: '3px 8px', fontSize: 11 }}
                            onClick={() => { setActiveUploadId(item.id); gpxTaskInputRef.current?.click(); }}
                            title="Загрузить GPX"
                          >
                            <Upload size={12} /> Загрузить GPX
                          </button>
                          {(item.gpxTracks.length > 0 || attachedObjects.length > 0) && (
                            <button
                              style={{ padding: '3px 8px', fontSize: 11 }}
                              onClick={() => handleDownloadTaskGpx(item)}
                              title="Скачать GPX"
                            >
                              <Download size={12} /> Скачать GPX
                            </button>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
                          {item.gpxTracks.map((tr, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, backgroundColor: 'var(--bg-tertiary)', padding: '2px 6px', borderRadius: 3 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }} title={tr.name}>
                                {tr.name} ({tr.coordinates.length} тчк)
                              </span>
                              <button
                                style={{ border: 'none', background: 'transparent', padding: 2, cursor: 'pointer' }}
                                onClick={() => handleDeleteTaskGpx(item.id, idx)}
                                title="Удалить трек"
                              >
                                <X size={12} color="var(--accent-red)" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: 10 }}>
                      {attachedObjects.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          {attachedObjects.map(obj => (
                            <div key={obj.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, backgroundColor: 'rgba(255,106,0,0.1)', padding: '2px 6px', borderRadius: 3 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130, color: 'var(--accent-orange)' }}>
                                • {obj.name}
                              </span>
                              <button
                                style={{ border: 'none', background: 'transparent', padding: 2, cursor: 'pointer' }}
                                onClick={() => handleRemoveAttachedObject(item.id, obj.id)}
                                title="Отвязать объект"
                              >
                                <X size={12} color="var(--accent-red)" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Нет привязок</span>
                      )}
                    </td>
                    <td style={{ padding: 10, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          style={{ padding: 4, color: item.visibleOnMap ? 'var(--accent-orange)' : 'var(--text-muted)' }}
                          onClick={() => {
                            const next = tasks.map(t => (t.id === item.id ? { ...t, visibleOnMap: !t.visibleOnMap } : t));
                            onChange({ ...search, tasks: next, updated_at: new Date().toISOString() });
                          }}
                          title={item.visibleOnMap ? 'Скрыть с карты' : 'Показать на карте'}
                        >
                          {item.visibleOnMap ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                        <button style={{ padding: 4 }} onClick={() => { setEditingTaskId(item.id); setTaskForm(item); }}>
                          <Edit3 size={14} />
                        </button>
                        <button style={{ padding: 4 }} onClick={() => handleDeleteTask(item.id)}>
                          <Trash2 size={14} color="var(--accent-red)" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {tasks.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                    Задачи не добавлены
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ЛАЙТБОКС ФОТОГРАФИЙ */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 99999,
            backgroundColor: 'rgba(0, 0, 0, 0.85)', display: 'flex', alignItems: 'center',
            justifyContent: 'center', backdropFilter: 'blur(4px)', cursor: 'zoom-out'
          }}
        >
          <div onClick={e => e.stopPropagation()} style={{ position: 'relative', maxWidth: '90vw', maxHeight: '90vh' }}>
            <img src={lightboxImage} alt="" style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: 6 }} />
            <button
              onClick={() => setLightboxImage(null)}
              style={{
                position: 'absolute', top: -38, right: 0, background: 'rgba(255, 255, 255, 0.25)',
                border: 'none', color: '#fff', borderRadius: '50%', width: 32, height: 32, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}
            >
              <X size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};