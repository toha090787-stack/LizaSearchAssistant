import React, { useState } from 'react';
import { SearchItem, SearchStatus } from '../types';
import { Search, Plus, Copy, Trash2, FolderArchive, ChevronLeft, ChevronRight, Lock, Unlock } from 'lucide-react';

interface Props {
  searches: SearchItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDuplicate: (item: SearchItem) => void;
  onDelete: (id: string) => void;
  onToggleLock: (id: string) => void;
  onOpenArchive: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

const STATUS_COLORS: Record<SearchStatus, string> = {
  'Активный': '#dc3545',
  'Информационный': '#17a2b8',
  'Приостановлен': '#ffc107',
  'Завершен': '#28a745'
};

export const SearchList: React.FC<Props> = ({
  searches,
  activeId,
  onSelect,
  onCreate,
  onDuplicate,
  onDelete,
  onToggleLock,
  onOpenArchive,
  isCollapsed,
  onToggleCollapse
}) => {
  const [filterText, setFilterText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('Все');

  const filtered = searches.filter(s => {
    const matchText = (s.name || '').toLowerCase().includes(filterText.toLowerCase()) ||
      (s.general.searchArea || '').toLowerCase().includes(filterText.toLowerCase());
    const matchStatus = statusFilter === 'Все' || s.status === statusFilter;
    return matchText && matchStatus;
  });

  if (isCollapsed) {
    return (
      <div style={{
        width: 44, borderRight: '1px solid var(--border-color)', backgroundColor: 'var(--bg-primary)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '10px 4px', gap: 12
      }}>
        <button onClick={onToggleCollapse} title="Развернуть реестр поисков" style={{ padding: 6 }}>
          <ChevronRight size={16} />
        </button>
        <button className="primary" onClick={onCreate} title="Новый поиск" style={{ padding: 6 }}>
          <Plus size={16} />
        </button>
        <button onClick={onOpenArchive} title="Архив / Экспорт" style={{ padding: 6 }}>
          <FolderArchive size={16} />
        </button>
        <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', color: 'var(--text-muted)', fontSize: 11, marginTop: 12 }}>
          Реестр ({searches.length})
        </div>
      </div>
    );
  }

  return (
    <div style={{
      width: 320, borderRight: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column',
      backgroundColor: 'var(--bg-primary)', height: '100%', position: 'relative'
    }}>
      <div style={{ padding: 12, borderBottom: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>Реестр поисков ({filtered.length})</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button onClick={onOpenArchive} title="Архив / Синхронизация"><FolderArchive size={15} /></button>
            <button className="primary" onClick={onCreate}><Plus size={15} /> Новый</button>
            <button onClick={onToggleCollapse} title="Свернуть реестр"><ChevronLeft size={15} /></button>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: 8, top: 9, color: 'var(--text-muted)' }} />
          <input
            style={{ width: '100%', paddingLeft: 28 }}
            placeholder="Поиск по ФИО / району..."
            value={filterText}
            onChange={e => setFilterText(e.target.value)}
          />
        </div>

        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="Все">Все статусы</option>
          <option value="Активный">Активный</option>
          <option value="Информационный">Информационный</option>
          <option value="Приостановлен">Приостановлен</option>
          <option value="Завершен">Завершен</option>
        </select>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {filtered.map(item => {
          const isSelected = item.id === activeId;
          return (
            <div
              key={item.id}
              onClick={() => onSelect(item.id)}
              style={{
                padding: 10,
                borderRadius: 6,
                backgroundColor: isSelected ? 'var(--bg-tertiary)' : 'var(--bg-secondary)',
                border: `1px solid ${isSelected ? 'var(--accent-orange)' : 'var(--border-color)'}`,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <span style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
                  {item.isLocked && <Lock size={11} color="var(--accent-orange)" />}
                  {item.name || 'Без имени'}
                </span>
                <span style={{
                  fontSize: 10,
                  padding: '2px 6px',
                  borderRadius: 3,
                  backgroundColor: STATUS_COLORS[item.status] || '#6c757d',
                  color: '#fff'
                }}>
                  {item.status}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                <span>Тип: <strong style={{ color: 'var(--text-main)' }}>{item.general.applicationType || 'Город'}</strong></span>
                <span>{item.general.requestDate ? `Заявка: ${item.general.requestDate}` : ''}</span>
              </div>

              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {item.general.searchArea || 'Район не указан'}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  Обновлено: {new Date(item.updated_at).toLocaleDateString()}
                </span>
                <div style={{ display: 'flex', gap: 4 }} onClick={e => e.stopPropagation()}>
                  <button
                    style={{ padding: 3 }}
                    title={item.isLocked ? 'Снять блокировку' : 'Заблокировать от изменений'}
                    onClick={() => onToggleLock(item.id)}
                  >
                    {item.isLocked ? <Lock size={12} color="var(--accent-orange)" /> : <Unlock size={12} />}
                  </button>
                  <button style={{ padding: 3 }} title="Дублировать карточку" onClick={() => onDuplicate(item)}>
                    <Copy size={12} />
                  </button>
                  <button
                    style={{ padding: 3, opacity: item.isLocked ? 0.4 : 1 }}
                    title={item.isLocked ? 'Карточка заблокирована' : 'Удалить карточку'}
                    onClick={() => onDelete(item.id)}
                  >
                    <Trash2 size={12} color="var(--accent-red)" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};