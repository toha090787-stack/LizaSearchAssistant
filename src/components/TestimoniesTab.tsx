import React, { useState } from 'react';
import { SearchItem, TestimonyRecord, TestimonySource, TestimonyStatus } from '../types';
import { Plus, Search, Trash2, Edit3, Eye, EyeOff, MapPin, Check, X } from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
  onNavigateToMap?: () => void;
}

const STATUS_BADGE_STYLE: Record<TestimonyStatus, { bg: string; text: string }> = {
  'Подтверждено': { bg: 'rgba(40,167,69,0.2)', text: '#28a745' },
  'Не подтверждено': { bg: 'rgba(220,53,69,0.2)', text: '#dc3545' },
  'Сомнительно': { bg: 'rgba(255,193,7,0.2)', text: '#ffc107' }
};

export const TestimoniesTab: React.FC<Props> = ({ search, onChange }) => {
  const [searchFilter, setSearchFilter] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Partial<TestimonyRecord>>({});

  const testimonies = search.testimonies || [];

  const handleAdd = () => {
    const newItem: TestimonyRecord = {
      id: `test_${Date.now()}`,
      dateTime: new Date().toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }),
      fio: 'Очевидец ' + (testimonies.length + 1),
      phone: '',
      description: 'Видели похожего человека...',
      source: 'Горячая линия',
      address: search.general.searchArea || search.general.missingAddress || '',
      coords: search.general.foundCoords || '',
      status: 'Сомнительно',
      visibleOnMap: true
    };
    const updated = { ...search, testimonies: [newItem, ...testimonies], updated_at: new Date().toISOString() };
    onChange(updated);
    setEditingId(newItem.id);
    setFormData(newItem);
  };

  const handleSave = () => {
    if (!editingId) return;
    const nextList = testimonies.map(t => (t.id === editingId ? ({ ...t, ...formData } as TestimonyRecord) : t));
    onChange({ ...search, testimonies: nextList, updated_at: new Date().toISOString() });
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    if (!confirm('Удалить свидетельство?')) return;
    const nextList = testimonies.filter(t => t.id !== id);
    onChange({ ...search, testimonies: nextList, updated_at: new Date().toISOString() });
  };

  const toggleVisibility = (id: string) => {
    const nextList = testimonies.map(t => (t.id === id ? { ...t, visibleOnMap: !t.visibleOnMap } : t));
    onChange({ ...search, testimonies: nextList, updated_at: new Date().toISOString() });
  };

  const filtered = testimonies.filter(t =>
    (t.fio || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (t.phone || '').includes(searchFilter) ||
    (t.description || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (t.address || '').toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 20, gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <MapPin color="var(--accent-orange)" size={22} />
          <h2>Свидетельства ({testimonies.length})</h2>
        </div>
        <button className="primary" onClick={handleAdd}><Plus size={15} /> Добавить свидетельство</button>
      </div>

      <div style={{ position: 'relative', width: 320 }}>
        <Search size={14} style={{ position: 'absolute', left: 8, top: 9, color: 'var(--text-muted)' }} />
        <input
          style={{ width: '100%', paddingLeft: 28 }}
          placeholder="Поиск по свидетельствам..."
          value={searchFilter}
          onChange={e => setSearchFilter(e.target.value)}
        />
      </div>

      <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 6 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
              <th style={{ padding: 10, width: 130 }}>Дата/время</th>
              <th style={{ padding: 10, width: 140 }}>Источник</th>
              <th style={{ padding: 10, width: 180 }}>Очевидец / Тел</th>
              <th style={{ padding: 10, width: 220 }}>Место / Координаты</th>
              <th style={{ padding: 10 }}>Описание</th>
              <th style={{ padding: 10, width: 140 }}>Статус</th>
              <th style={{ padding: 10, width: 120, textAlign: 'right' }}>Действия</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(item => {
              const isEditing = item.id === editingId;
              if (isEditing) {
                return (
                  <tr key={item.id} style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: 6 }}>
                      <input style={{ width: '100%' }} value={formData.dateTime ?? ''} onChange={e => setFormData({ ...formData, dateTime: e.target.value })} />
                    </td>
                    <td style={{ padding: 6 }}>
                      <select style={{ width: '100%' }} value={formData.source ?? 'Горячая линия'} onChange={e => setFormData({ ...formData, source: e.target.value as TestimonySource })}>
                        <option value="Горячая линия">Горячая линия</option>
                        <option value="Полиция">Полиция</option>
                        <option value="Инфоргу">Инфоргу</option>
                        <option value="В штабе">В штабе</option>
                        <option value="Группой">Группой</option>
                      </select>
                    </td>
                    <td style={{ padding: 6 }}>
                      <input style={{ width: '100%', marginBottom: 4 }} value={formData.fio ?? ''} onChange={e => setFormData({ ...formData, fio: e.target.value })} />
                      <input style={{ width: '100%' }} value={formData.phone ?? ''} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
                    </td>
                    <td style={{ padding: 6 }}>
                      <input style={{ width: '100%', marginBottom: 4 }} value={formData.address ?? ''} onChange={e => setFormData({ ...formData, address: e.target.value })} />
                      <input style={{ width: '100%' }} value={formData.coords ?? ''} onChange={e => setFormData({ ...formData, coords: e.target.value })} />
                    </td>
                    <td style={{ padding: 6 }}>
                      <textarea rows={2} style={{ width: '100%' }} value={formData.description ?? ''} onChange={e => setFormData({ ...formData, description: e.target.value })} />
                    </td>
                    <td style={{ padding: 6 }}>
                      <select style={{ width: '100%' }} value={formData.status ?? 'Сомнительно'} onChange={e => setFormData({ ...formData, status: e.target.value as TestimonyStatus })}>
                        <option value="Подтверждено">Подтверждено</option>
                        <option value="Не подтверждено">Не подтверждено</option>
                        <option value="Сомнительно">Сомнительно</option>
                      </select>
                    </td>
                    <td style={{ padding: 6, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button className="primary" style={{ padding: 4 }} onClick={handleSave}><Check size={14} /></button>
                        <button style={{ padding: 4 }} onClick={() => setEditingId(null)}><X size={14} /></button>
                      </div>
                    </td>
                  </tr>
                );
              }

              const badge = STATUS_BADGE_STYLE[item.status] || STATUS_BADGE_STYLE['Сомнительно'];

              return (
                <tr key={item.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <td style={{ padding: 10, color: 'var(--text-muted)' }}>{item.dateTime}</td>
                  <td style={{ padding: 10 }}>{item.source}</td>
                  <td style={{ padding: 10 }}>
                    <div style={{ fontWeight: 500 }}>{item.fio || '—'}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.phone}</div>
                  </td>
                  <td style={{ padding: 10 }}>
                    <div>{item.address || '—'}</div>
                    {item.coords && <div style={{ fontSize: 11, color: 'var(--accent-orange)' }}>{item.coords}</div>}
                  </td>
                  <td style={{ padding: 10, whiteSpace: 'pre-wrap' }}>{item.description}</td>
                  <td style={{ padding: 10 }}>
                    <span style={{
                      padding: '3px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                      backgroundColor: badge.bg, color: badge.text
                    }}>
                      {item.status}
                    </span>
                  </td>
                  <td style={{ padding: 10, textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button
                        style={{ padding: 4, color: item.visibleOnMap ? 'var(--accent-orange)' : 'var(--text-muted)' }}
                        onClick={() => toggleVisibility(item.id)}
                        title={item.visibleOnMap ? 'Скрыть с карты' : 'Показать на карте'}
                      >
                        {item.visibleOnMap ? <Eye size={14} /> : <EyeOff size={14} />}
                      </button>
                      <button style={{ padding: 4 }} onClick={() => { setEditingId(item.id); setFormData(item); }}>
                        <Edit3 size={14} />
                      </button>
                      <button style={{ padding: 4 }} onClick={() => handleDelete(item.id)}>
                        <Trash2 size={14} color="var(--accent-red)" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Свидетельства отсутствуют
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
