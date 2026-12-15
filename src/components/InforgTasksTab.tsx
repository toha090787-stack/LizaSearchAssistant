import React, { useState } from 'react';
import { SearchItem, InforgTask, InforgTaskType } from '../types';
import { Plus, Copy, Trash2, Edit3, CheckSquare, Square, FileCheck, Check, X } from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
}

const TASK_TYPES: InforgTaskType[] = [
  'Поиск автономных групп',
  'Запрос ГБР',
  'Готовим Выезд',
  'Запрос ГОО',
  'Запрос ГКП',
  'Запрос на камеры БГ',
  'Оповещение Мегафон',
  'Оповещение Билайн',
  'Допрозвон',
  'Запрос печати ориентировок',
  'Запрос на карты',
  'Запрос на самокаты',
  'Запрос на Пеленг',
  'Запрос на ГСН',
  'Контроль ЛНС',
  'Запрос на кинологические расчеты',
  'Запрос Пегасов',
  'Запрос БПЛА',
  'Запрос Ангелов',
  'Пользовательский запрос'
];

export const InforgTasksTab: React.FC<Props> = ({ search, onChange }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Partial<InforgTask>>({});

  const tasks = search.inforgTasks || [];

  const handleAdd = () => {
    const newTask: InforgTask = {
      id: `inforg_${Date.now()}`,
      type: 'Поиск автономных групп',
      date: new Date().toLocaleDateString(),
      completed: false
    };
    onChange({ ...search, inforgTasks: [newTask, ...tasks], updated_at: new Date().toISOString() });
    setEditingId(newTask.id);
    setFormData(newTask);
  };

  const handleSave = () => {
    if (!editingId) return;
    const nextList = tasks.map(t => (t.id === editingId ? ({ ...t, ...formData } as InforgTask) : t));
    onChange({ ...search, inforgTasks: nextList, updated_at: new Date().toISOString() });
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    if (!confirm('Удалить задачу инфорга?')) return;
    onChange({ ...search, inforgTasks: tasks.filter(t => t.id !== id), updated_at: new Date().toISOString() });
  };

  const toggleCompleted = (id: string) => {
    const nextList = tasks.map(t => (t.id === id ? { ...t, completed: !t.completed } : t));
    onChange({ ...search, inforgTasks: nextList, updated_at: new Date().toISOString() });
  };

  // Формирование текста для отправки инфоргу по утверждённому образцу
  const formatTaskForClipboard = (task: InforgTask): string => {
    if (task.type === 'Готовим Выезд' && task.departureData) {
      const d = task.departureData;
      return `Готовим выезд
⛺ Адрес штаба: ${d.address || '—'}
📍 Координаты штаба: ${d.coords || '—'}
⏰ Дата и время сбора штаба: ${d.time || '—'}
👔 Форма одежды: ${d.dressCode || '—'}
🎒 Взять с собой: ${d.takeWith.join(', ') || '—'}

📦 Оборудование:
- Навигаторы: ${d.equipment.navigators || 0}
- Рации: ${d.equipment.walkieTalkies || 0}
- Фонари: ${d.equipment.flashlights || 0}
- Компасы: ${d.equipment.compasses || 0}
- Аккумуляторы: ${d.equipment.batteries || 0}
${d.equipment.inverter ? '- Инвертор\n' : ''}${d.equipment.tape ? '- Скотч\n' : ''}${d.equipment.powerBank ? '- Power bank\n' : ''}${d.equipment.evacuationKit ? '- Комплект эвакуации\n' : ''}
👥 Штабная команда:
${d.staffTeam.registrar ? '- Регистратор\n' : ''}${d.staffTeam.cartographer ? '- Оперативный картограф\n' : ''}${d.staffTeam.comms !== 'Нет' ? `- Связь (${d.staffTeam.comms})\n` : ''}${d.staffTeam.camp ? '- Табор\n' : ''}${d.staffTeam.assistantCoordinator ? '- Помощник координатора\n' : ''}
🧢 Техника: 
${d.tech.staffCar ? '- Штабной автомобиль\n' : ''}${d.tech.offRoad ? '- Проходимая техника\n' : ''}${d.tech.snowshoes ? '- Снегоступы\n' : ''}${d.tech.swampVehicle ? '- Болотоход\n' : ''}${d.tech.sherp ? '- Шерп\n' : ''}${d.tech.tentKit ? '- Комплект Шатер\n' : ''}`;
    }

    let extra = '';
    if (task.description) extra += `\nОписание: ${task.description}`;
    if (task.quantity) extra += `\nКоличество: ${task.quantity} шт.`;
    if (task.centerCoords) extra += `\nЦентр: ${task.centerCoords} | Ограничители: ${task.zoneBounds || '—'} | Сетка: ${task.gridStep || '—'}`;

    return `ЗАДАЧА: ${task.type}${extra}`;
  };

  const copyToClipboard = (task: InforgTask) => {
    const text = formatTaskForClipboard(task);
    navigator.clipboard.writeText(text);
    alert('Текст задачи скопирован в буфер обмена!');
  };

  const initDepartureData = () => ({
    address: '',
    coords: '',
    time: '',
    dressCode: 'Город/Лес' as const,
    takeWith: ['вода', 'питание', 'сменная одежда'],
    equipment: {
      navigators: 5,
      walkieTalkies: 5,
      flashlights: 5,
      compasses: 5,
      batteries: 10,
      inverter: false,
      tape: true,
      powerBank: true,
      evacuationKit: true
    },
    staffTeam: {
      registrar: true,
      cartographer: true,
      comms: 'Аналог' as const,
      camp: false,
      assistantCoordinator: true
    },
    tech: {
      staffCar: true,
      offRoad: false,
      snowshoes: false,
      swampVehicle: false,
      sherp: false,
      tentKit: false
    }
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 20, gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <FileCheck color="var(--accent-orange)" size={22} />
          <h2>Задачи Инфорга ({tasks.length})</h2>
        </div>
        <button className="primary" onClick={handleAdd}><Plus size={15} /> Добавить задачу</button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {tasks.map(item => {
          const isEditing = item.id === editingId;

          if (isEditing) {
            const dep = formData.departureData || initDepartureData();

            return (
              <div key={item.id} style={{ backgroundColor: 'var(--bg-tertiary)', border: '1px solid var(--accent-orange)', borderRadius: 6, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                  <select
                    value={formData.type ?? 'Поиск автономных групп'}
                    onChange={e => {
                      const t = e.target.value as InforgTaskType;
                      setFormData({
                        ...formData,
                        type: t,
                        departureData: t === 'Готовим Выезд' ? (formData.departureData || initDepartureData()) : undefined
                      });
                    }}
                  >
                    {TASK_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>

                  <input value={formData.date ?? ''} onChange={e => setFormData({ ...formData, date: e.target.value })} />
                </div>

                {(formData.type === 'Запрос ГОО' || formData.type === 'Запрос ГКП' || formData.type === 'Допрозвон' || formData.type === 'Пользовательский запрос') && (
                  <textarea rows={3} value={formData.description ?? ''} onChange={e => setFormData({ ...formData, description: e.target.value })} />
                )}

                {(formData.type === 'Запрос печати ориентировок' || formData.type === 'Запрос на самокаты') && (
                  <div>
                    <label style={{ display: 'block', fontSize: 11, marginBottom: 4 }}>Количество (шт.)</label>
                    <input type="number" value={formData.quantity ?? ''} onChange={e => setFormData({ ...formData, quantity: parseInt(e.target.value) || 0 })} />
                  </div>
                )}

                {formData.type === 'Запрос на карты' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                    <div>
                      <label style={{ fontSize: 11 }}>Координаты центра зоны</label>
                      <input style={{ width: '100%' }} value={formData.centerCoords ?? ''} onChange={e => setFormData({ ...formData, centerCoords: e.target.value })} />
                    </div>
                    <div>
                      <label style={{ fontSize: 11 }}>Ограничители зоны</label>
                      <input style={{ width: '100%' }} value={formData.zoneBounds ?? ''} onChange={e => setFormData({ ...formData, zoneBounds: e.target.value })} />
                    </div>
                    <div>
                      <label style={{ fontSize: 11 }}>Шаг сетки</label>
                      <input style={{ width: '100%' }} value={formData.gridStep ?? ''} onChange={e => setFormData({ ...formData, gridStep: e.target.value })} />
                    </div>
                  </div>
                )}

                {/* БЛОК «ГОТОВИМ ВЫЕЗД» СО ВСЕМИ ПОЛЯМИ И ПОДПИСЯМИ */}
                {formData.type === 'Готовим Выезд' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, backgroundColor: 'var(--bg-secondary)', padding: 12, borderRadius: 6, border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: 8 }}>
                      <div>
                        <label style={{ fontSize: 11 }}>Адрес штаба</label>
                        <input style={{ width: '100%' }} value={dep.address} onChange={e => setFormData({ ...formData, departureData: { ...dep, address: e.target.value } })} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11 }}>Координаты штаба</label>
                        <input style={{ width: '100%' }} value={dep.coords} onChange={e => setFormData({ ...formData, departureData: { ...dep, coords: e.target.value } })} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11 }}>Время штаба</label>
                        <input style={{ width: '100%' }} value={dep.time} onChange={e => setFormData({ ...formData, departureData: { ...dep, time: e.target.value } })} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11 }}>Форма одежды</label>
                        <select style={{ width: '100%' }} value={dep.dressCode} onChange={e => setFormData({ ...formData, departureData: { ...dep, dressCode: e.target.value as any } })}>
                          <option value="Город">Город</option>
                          <option value="Лес">Лес</option>
                          <option value="Город/Лес">Город/Лес</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-orange)' }}>Оборудование:</span>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, marginTop: 4 }}>
                        <div>
                          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Навигаторы (шт)</label>
                          <input type="number" style={{ width: '100%' }} value={dep.equipment.navigators} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, navigators: parseInt(e.target.value) || 0 } } })} />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Рации (шт)</label>
                          <input type="number" style={{ width: '100%' }} value={dep.equipment.walkieTalkies} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, walkieTalkies: parseInt(e.target.value) || 0 } } })} />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Фонари (шт)</label>
                          <input type="number" style={{ width: '100%' }} value={dep.equipment.flashlights} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, flashlights: parseInt(e.target.value) || 0 } } })} />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Компасы (шт)</label>
                          <input type="number" style={{ width: '100%' }} value={dep.equipment.compasses} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, compasses: parseInt(e.target.value) || 0 } } })} />
                        </div>
                        <div>
                          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>АКБ (шт)</label>
                          <input type="number" style={{ width: '100%' }} value={dep.equipment.batteries} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, batteries: parseInt(e.target.value) || 0 } } })} />
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.equipment.inverter} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, inverter: e.target.checked } } })} /> Инвертор
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.equipment.tape} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, tape: e.target.checked } } })} /> Скотч
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.equipment.powerBank} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, powerBank: e.target.checked } } })} /> Power bank
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.equipment.evacuationKit} onChange={e => setFormData({ ...formData, departureData: { ...dep, equipment: { ...dep.equipment, evacuationKit: e.target.checked } } })} /> Комплект эвакуации
                        </label>
                      </div>
                    </div>

                    <div>
                      <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-orange)' }}>Штабная команда:</span>
                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.staffTeam.registrar} onChange={e => setFormData({ ...formData, departureData: { ...dep, staffTeam: { ...dep.staffTeam, registrar: e.target.checked } } })} /> Регистратор
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.staffTeam.cartographer} onChange={e => setFormData({ ...formData, departureData: { ...dep, staffTeam: { ...dep.staffTeam, cartographer: e.target.checked } } })} /> Оперативный картограф
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.staffTeam.camp} onChange={e => setFormData({ ...formData, departureData: { ...dep, staffTeam: { ...dep.staffTeam, camp: e.target.checked } } })} /> Табор
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.staffTeam.assistantCoordinator} onChange={e => setFormData({ ...formData, departureData: { ...dep, staffTeam: { ...dep.staffTeam, assistantCoordinator: e.target.checked } } })} /> Помощник координатора
                        </label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <span>Связь:</span>
                          <select value={dep.staffTeam.comms} onChange={e => setFormData({ ...formData, departureData: { ...dep, staffTeam: { ...dep.staffTeam, comms: e.target.value as any } } })}>
                            <option value="Нет">Нет</option>
                            <option value="Аналог">Аналог</option>
                            <option value="Цифра">Цифра</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    <div>
                      <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--accent-orange)' }}>Техника:</span>
                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.staffCar} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, staffCar: e.target.checked } } })} /> Штабной автомобиль
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.offRoad} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, offRoad: e.target.checked } } })} /> Проходимая техника
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.snowshoes} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, snowshoes: e.target.checked } } })} /> Снегоступы
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.swampVehicle} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, swampVehicle: e.target.checked } } })} /> Болотоход
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.sherp} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, sherp: e.target.checked } } })} /> Шерп
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          <input type="checkbox" checked={dep.tech.tentKit} onChange={e => setFormData({ ...formData, departureData: { ...dep, tech: { ...dep.tech, tentKit: e.target.checked } } })} /> Комплект Шатер
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                  <button className="primary" onClick={handleSave}><Check size={14} /> Сохранить</button>
                  <button onClick={() => setEditingId(null)}><X size={14} /> Отмена</button>
                </div>
              </div>
            );
          }

          return (
            <div
              key={item.id}
              style={{
                backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)',
                borderRadius: 6, padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button
                  style={{ border: 'none', background: 'transparent', padding: 0 }}
                  onClick={() => toggleCompleted(item.id)}
                >
                  {item.completed ? <CheckSquare color="var(--accent-green)" size={18} /> : <Square size={18} />}
                </button>

                <div>
                  <div style={{
                    fontWeight: 600, fontSize: 13,
                    textDecoration: item.completed ? 'line-through' : 'none',
                    color: item.completed ? 'var(--text-muted)' : 'var(--text-main)'
                  }}>
                    {item.type}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {item.date} {item.description ? `• ${item.description}` : ''} {item.quantity ? `• ${item.quantity} шт.` : ''}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => copyToClipboard(item)}
                  title="Скопировать текст задачи"
                >
                  <Copy size={13} /> Копировать
                </button>
                <button style={{ padding: 5 }} onClick={() => { setEditingId(item.id); setFormData(item); }}>
                  <Edit3 size={14} />
                </button>
                <button style={{ padding: 5 }} onClick={() => handleDelete(item.id)}>
                  <Trash2 size={14} color="var(--accent-red)" />
                </button>
              </div>
            </div>
          );
        })}

        {tasks.length === 0 && (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
            Задачи инфорга отсутствуют. Нажмите «Добавить задачу».
          </div>
        )}
      </div>
    </div>
  );
};