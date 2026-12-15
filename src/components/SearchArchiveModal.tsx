import React, { useEffect, useRef, useState } from 'react';
import { SearchItem } from '../types';
import { X, Download, Upload, ShieldCheck, CheckSquare, Square, AlertCircle, CheckCircle2 } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  searches: SearchItem[];
  onImport: (imported: SearchItem[]) => void;
}

export const SearchArchiveModal: React.FC<Props> = ({ isOpen, onClose, searches, onImport }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>(searches.map(s => s.id));
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(searches.map(s => s.id));
    }
  }, [isOpen, searches]);

  if (!isOpen) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const selectAll = () => setSelectedIds(searches.map(s => s.id));
  const deselectAll = () => setSelectedIds([]);

  const generateId = () =>
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? `search_${crypto.randomUUID()}`
      : `search_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const handleExportSelected = () => {
    try {
      const itemsToExport = searches.filter(s => selectedIds.includes(s.id));
      if (itemsToExport.length === 0) {
        setNotification({ type: 'error', message: 'Не выбрано ни одной карточки для экспорта.' });
        return;
      }

      const payload = {
        version: '2.0',
        exported_at: new Date().toISOString(),
        generator: 'LizaSearchAssistant',
        count: itemsToExport.length,
        data: itemsToExport
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `liza_archive_${new Date().toISOString().slice(0, 10)}_${Date.now()}.liza`;
      a.click();
      URL.revokeObjectURL(url);

      setNotification({
        type: 'success',
        message: `Архив успешно сохранён! Экспортировано карточек: ${itemsToExport.length}`
      });
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: `Ошибка при создании архива: ${err?.message || err}`
      });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onerror = () => {
      setNotification({ type: 'error', message: 'Не удалось прочитать выбранный файл.' });
      input.value = '';
    };
    reader.onload = (event) => {
      try {
        const raw = event.target?.result as string;
        const parsed = JSON.parse(raw);
        let items: SearchItem[] = [];

        if (Array.isArray(parsed)) {
          items = parsed;
        } else if (parsed && Array.isArray(parsed.data)) {
          items = parsed.data;
        } else if (parsed && Array.isArray(parsed.searches)) {
          items = parsed.searches;
        } else if (parsed && parsed.id && parsed.name) {
          items = [parsed];
        }

        // Оставляем только корректные объекты
        items = items.filter(it => it && typeof it === 'object');

        // Гарантируем уникальность id: и внутри архива, и относительно текущих карточек
        const usedIds = new Set<string>(searches.map(s => s.id));
        const prepared: SearchItem[] = items.map(it => {
          let id = it.id !== undefined && it.id !== null ? String(it.id) : '';
          if (!id || usedIds.has(id)) {
            id = generateId();
          }
          usedIds.add(id);
          return { ...it, id };
        });

        if (prepared.length > 0) {
          onImport(prepared);
          setNotification({ type: 'success', message: `Успешно импортировано карточек: ${prepared.length}` });
        } else {
          setNotification({ type: 'error', message: 'Файл не содержит корректных записей поисков.' });
        }
      } catch (err: any) {
        setNotification({ type: 'error', message: `Ошибка структуры архива: ${err?.message || err}` });
      } finally {
        // Позволяет повторно выбрать тот же файл
        input.value = '';
      }
    };
    reader.readAsText(file);
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 9999
    }}>
      <div style={{
        backgroundColor: 'var(--bg-secondary)', width: 540, maxHeight: '85vh', borderRadius: 8,
        border: '1px solid var(--border-color)', padding: 20, display: 'flex', flexDirection: 'column', gap: 14
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16 }}>
            <ShieldCheck color="var(--accent-orange)" />
            Архив и перенос данных (.liza)
          </h3>
          <button onClick={onClose} style={{ border: 'none', background: 'transparent' }}><X size={18} /></button>
        </div>

        {notification && (
          <div style={{
            padding: '10px 12px', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 8,
            backgroundColor: notification.type === 'success' ? 'rgba(40,167,69,0.15)' : 'rgba(220,53,69,0.15)',
            border: `1px solid ${notification.type === 'success' ? 'var(--accent-green)' : 'var(--accent-red)'}`,
            color: notification.type === 'success' ? '#28a745' : '#dc3545', fontSize: 12
          }}>
            {notification.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            <span>{notification.message}</span>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Выберите карточки для выгрузки в файл архива:
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button style={{ padding: '2px 8px', fontSize: 11 }} onClick={selectAll}>Все</button>
            <button style={{ padding: '2px 8px', fontSize: 11 }} onClick={deselectAll}>Снять</button>
          </div>
        </div>

        <div style={{
          flex: 1, minHeight: 180, maxHeight: 260, overflowY: 'auto',
          border: '1px solid var(--border-color)', borderRadius: 6, padding: 6,
          display: 'flex', flexDirection: 'column', gap: 4
        }}>
          {searches.map(s => {
            const isChecked = selectedIds.includes(s.id);
            return (
              <div
                key={s.id}
                onClick={() => toggleSelect(s.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px',
                  borderRadius: 4, cursor: 'pointer',
                  backgroundColor: isChecked ? 'var(--bg-tertiary)' : 'transparent'
                }}
              >
                {isChecked ? <CheckSquare size={15} color="var(--accent-orange)" /> : <Square size={15} />}
                <div style={{ flex: 1, overflow: 'hidden' }}>
                  <div style={{ fontWeight: 500, fontSize: 12 }}>{s.name || 'Без имени'}</div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    {s.general.applicationType || 'Тип не указан'} • {s.status} • {s.general.requestDate || 'Без даты'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
          <button
            className="primary"
            onClick={handleExportSelected}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            <Download size={15} /> Экспортировать выбранные ({selectedIds.length})
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            <Upload size={15} /> Импортировать архив
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".liza,.json"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
      </div>
    </div>
  );
};