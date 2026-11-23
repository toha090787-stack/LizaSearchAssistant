import React, { useState } from 'react';
import { SearchItem, CallRecord } from '../types';
import { Plus, Search, Trash2, Edit3, Check, X, PhoneCall } from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
}

export const CallsTab: React.FC<Props> = ({ search, onChange }) => {
  const [searchFilter, setSearchFilter] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Partial<CallRecord>>({});

  const calls = search.calls || [];

  const handleAdd = () => {
    const newItem: CallRecord = {
      id: `call_${Date.now()}`,
      dateTime: new Date().toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }),
      targetName: '',
      phone: '',
      executor: '',
      text: ''
    };
    const updated = {
      ...search,
      calls: [newItem, ...calls],
      updated_at: new Date().toISOString()
    };
    onChange(updated);
    setEditingId(newItem.id);
    setFormData(newItem);
  };

  const handleSave = () => {
    if (!editingId) return;
    const nextCalls = calls.map(c => (c.id === editingId ? ({ ...c, ...formData } as CallRecord) : c));
    onChange({
      ...search,
      calls: nextCalls,
      updated_at: new Date().toISOString()
    });
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    if (!confirm('Удалить запись прозвона?')) return;
    const nextCalls = calls.filter(c => c.id !== id);
    onChange({
      ...search,
      calls: nextCalls,
      updated_at: new Date().toISOString()
    });
  };

  const filtered = calls.filter(c =>
    (c.targetName || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (c.phone || '').includes(searchFilter) ||
    (c.executor || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (c.text || '').toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 20, gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <PhoneCall color="var(--accent-orange)" size={22} />
          <h2>Прозвоны ({calls.length})</h2>
        </div>
        <button className="primary" onClick={handleAdd}>
          <Plus size={15} /> Добавить звонок
        </button>
      </div>

      <div style={{ position: 'relative', width: 320 }}>
        <Search size={14} style={{ position: 'absolute', left: 8, top: 9, color: 'var(--text-muted)' }} />
        <input
          style={{ width: '100%', paddingLeft: 28 }}
          placeholder="Поиск по абоненту, номеру, результату..."
          value={searchFilter}
          onChange={e => setSearchFilter(e.target.value)}
        />
      </div>

      <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 6 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: 1 }}>
              <th style={{ padding: '8px 12px', width: 140 }}>Дата и время</th>
              <th style={{ padding: '8px 12px', width: 220 }}>Кому звонили (Организация / ФИО)</th>
              <th style={{ padding: '8px 12px', width: 160 }}>Номер телефона</th>
              <th style={{ padding: '8px 12px', width: 160 }}>Кто звонил</th>
              <th style={{ padding: '8px 12px', width: 100, textAlign: 'right' }}>Действия</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(item => {
              const isEditing = item.id === editingId;

              if (isEditing) {
                return (
                  <React.Fragment key={item.id}>
                    <tr style={{ backgroundColor: 'var(--bg-tertiary)' }}>
                      <td style={{ padding: '6px 10px' }}>
                        <input
                          style={{ width: '100%' }}
                          value={formData.dateTime ?? ''}
                          onChange={e => setFormData({ ...formData, dateTime: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '6px 10px' }}>
                        <input
                          style={{ width: '100%' }}
                          placeholder="Больница / Морг / Родственник"
                          value={formData.targetName ?? ''}
                          onChange={e => setFormData({ ...formData, targetName: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '6px 10px' }}>
                        <input
                          style={{ width: '100%' }}
                          placeholder="+7..."
                          value={formData.phone ?? ''}
                          onChange={e => setFormData({ ...formData, phone: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '6px 10px' }}>
                        <input
                          style={{ width: '100%' }}
                          placeholder="Позывной прозванивающего"
                          value={formData.executor ?? ''}
                          onChange={e => setFormData({ ...formData, executor: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button className="primary" style={{ padding: 4 }} onClick={handleSave} title="Сохранить">
                            <Check size={14} />
                          </button>
                          <button style={{ padding: 4 }} onClick={() => setEditingId(null)} title="Отмена">
                            <X size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    <tr style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
                      <td colSpan={5} style={{ padding: '4px 10px 10px 10px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Результат прозвона:</span>
                          <textarea
                            rows={2}
                            style={{ width: '100%', resize: 'vertical' }}
                            placeholder="Опишите результат звонка, полученную информацию..."
                            value={formData.text ?? ''}
                            onChange={e => setFormData({ ...formData, text: e.target.value })}
                          />
                        </div>
                      </td>
                    </tr>
                  </React.Fragment>
                );
              }

              return (
                <React.Fragment key={item.id}>
                  <tr>
                    <td style={{ padding: '8px 12px', color: 'var(--text-muted)', verticalAlign: 'top' }}>
                      {item.dateTime}
                    </td>
                    <td style={{ padding: '8px 12px', fontWeight: 600, verticalAlign: 'top' }}>
                      {item.targetName || '—'}
                    </td>
                    <td style={{ padding: '8px 12px', verticalAlign: 'top' }}>
                      {item.phone || '—'}
                    </td>
                    <td style={{ padding: '8px 12px', color: 'var(--text-muted)', verticalAlign: 'top' }}>
                      {item.executor || '—'}
                    </td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', verticalAlign: 'top' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button style={{ padding: 4 }} onClick={() => { setEditingId(item.id); setFormData(item); }}>
                          <Edit3 size={14} />
                        </button>
                        <button style={{ padding: 4 }} onClick={() => handleDelete(item.id)}>
                          <Trash2 size={14} color="var(--accent-red)" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td colSpan={5} style={{ padding: '0 12px 10px 12px' }}>
                      <div style={{
                        backgroundColor: 'var(--bg-tertiary)',
                        borderRadius: 4,
                        padding: '6px 10px',
                        fontSize: 12,
                        whiteSpace: 'pre-wrap',
                        color: item.text ? 'var(--text-main)' : 'var(--text-muted)'
                      }}>
                        <strong style={{ color: 'var(--text-muted)', marginRight: 6 }}>Результат:</strong>
                        {item.text || 'Нет информации'}
                      </div>
                    </td>
                  </tr>
                </React.Fragment>
              );
            })}

            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Записи прозвонов отсутствуют
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
