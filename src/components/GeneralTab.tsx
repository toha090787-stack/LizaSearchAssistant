import React, { useEffect, useRef, useState, useCallback } from 'react';
import { SearchItem, SearchPoint, SearchGeneral } from '../types';
import { Plus, Trash2, Camera, Lock, Unlock, MapPin, X, RefreshCw, ZoomIn } from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
}

function buildOrientationText(g: SearchGeneral): string {
  const isFemale = g.gender === 'Женский';
  const verbPropala = isFemale ? 'Пропала' : 'Пропал';
  const verbOdet = isFemale ? 'БЫЛА ОДЕТА' : 'БЫЛ ОДЕТ';

  const parts: string[] = [];
  parts.push('ВНИМАНИЕ! ПОМОГИТЕ НАЙТИ ЧЕЛОВЕКА!');
  parts.push('');

  let header = `${verbPropala} ${g.fio ? g.fio.trim() : 'ФИО не указано'}`;
  if (g.age) header += `, ${g.age} лет`;
  if (g.searchArea || g.missingAddress) header += ` (${g.searchArea || g.missingAddress})`;
  parts.push(header);
  parts.push('');

  let missingInfo = g.missingDate ? `С ${g.missingDate} года ` : 'В настоящее время ';
  missingInfo += 'местонахождение неизвестно.';
  if (g.missingAddress) missingInfo += ` Последний раз видели: ${g.missingAddress}.`;
  parts.push(missingInfo);
  parts.push('');

  if (g.circumstances) {
    parts.push(`Обстоятельства пропажи: ${g.circumstances}`);
    parts.push('');
  }

  if (g.health) {
    parts.push('МОЖЕТ НУЖДАТЬСЯ В МЕДИЦИНСКОЙ ПОМОЩИ!');
    parts.push(`Состояние здоровья: ${g.health}`);
    parts.push('');
  }

  parts.push('ПРИМЕТЫ:');
  parts.push(g.features || 'рост, телосложение, цвет волос не указаны');
  if (g.specialFeatures) parts.push(`Особые приметы: ${g.specialFeatures}`);
  parts.push('');

  parts.push(`${verbOdet}:`);
  parts.push(g.clothing || 'информация уточняется');
  parts.push('');

  if (g.belongings) {
    parts.push('С СОБОЙ:');
    parts.push(g.belongings);
    parts.push('');
  }

  if (g.additionalInfo) {
    parts.push(`Дополнительно: ${g.additionalInfo}`);
    parts.push('');
  }

  parts.push('Всех, кто обладает какой-либо информацией о местонахождении пропавшего(-ей), просим сообщить по телефону горячей линии отряда «ЛизаАлерт» 8 (800) 700-54-52 или по номеру 112.');

  return parts.join('\n');
}

const AutoExpandingTextarea: React.FC<{
  value?: string;
  placeholder?: string;
  onChange: (val: string) => void;
  minRows?: number;
}> = ({ value = '', placeholder = '', onChange, minRows = 1 }) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const minHeight = minRows * 22 + 12;
    el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`;
  }, [minRows]);

  useEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const target = e.target;
    const cursor = target.selectionStart;
    onChange(target.value);

    requestAnimationFrame(() => {
      if (textareaRef.current && cursor !== null) {
        textareaRef.current.setSelectionRange(cursor, cursor);
      }
    });
  };

  return (
    <textarea
      ref={textareaRef}
      value={value || ''}
      placeholder={placeholder}
      onChange={handleChange}
      rows={minRows}
      style={{
        width: '100%',
        minHeight: `${minRows * 22 + 12}px`,
        resize: 'none',
        overflow: 'hidden',
        lineHeight: '1.4',
        padding: '6px 10px',
        boxSizing: 'border-box'
      }}
    />
  );
};

export const GeneralTab: React.FC<Props> = ({ search, onChange }) => {
  const g = search.general;
  const mainPhotoInputRef = useRef<HTMLInputElement>(null);
  const extraPhotoInputRef = useRef<HTMLInputElement>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && previewImage) setPreviewImage(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewImage]);

  const updateGeneral = (fields: Partial<typeof g>) => {
    const nextGen = { ...g, ...fields };

    if (!nextGen.isOrientationTextLocked && fields.orientationText === undefined) {
      nextGen.orientationText = buildOrientationText(nextGen);
    }

    const nextName = fields.fio !== undefined
      ? (fields.fio.trim() ? fields.fio.trim() : 'Новый поиск')
      : search.name;

    onChange({
      ...search,
      name: nextName,
      general: nextGen,
      updated_at: new Date().toISOString()
    });
  };

  const toggleOrientationLock = () => {
    if (g.isOrientationTextLocked) {
      const regenerated = buildOrientationText(g);
      updateGeneral({ isOrientationTextLocked: false, orientationText: regenerated });
    } else {
      updateGeneral({ isOrientationTextLocked: true });
    }
  };

  const handleRegenerateText = () => {
    const regenerated = buildOrientationText(g);
    updateGeneral({ orientationText: regenerated });
  };

  const handleMainPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => updateGeneral({ orientationPhoto: event.target?.result as string });
    reader.readAsDataURL(file);
  };

  const handleExtraPhotosUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const current = [...(g.extraPhotos || [])];

    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        current.push(event.target?.result as string);
        updateGeneral({ extraPhotos: current });
      };
      reader.readAsDataURL(file);
    });
  };

  const removeExtraPhoto = (idx: number) => {
    const current = (g.extraPhotos || []).filter((_, i) => i !== idx);
    updateGeneral({ extraPhotos: current });
  };

  const addPoint = () => {
    const nextNum = (g.points || []).length + 1;
    const newPt: SearchPoint = {
      id: `pt_${Date.now()}`,
      number: nextNum,
      name: `Точка ${nextNum}`,
      address: '',
      coords: ''
    };
    updateGeneral({ points: [...(g.points || []), newPt] });
  };

  const updatePoint = (id: string, fields: Partial<SearchPoint>) => {
    const nextPts = (g.points || []).map(p => (p.id === id ? { ...p, ...fields } : p));
    updateGeneral({ points: nextPts });
  };

  const removePoint = (id: string) => {
    const nextPts = (g.points || []).filter(p => p.id !== id);
    updateGeneral({ points: nextPts });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', padding: '16px 20px', gap: 16 }}>
      {/* 1. БАЗОВАЯ ИНФОРМАЦИЯ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--accent-orange)' }}>Основная информация о заявке</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Тип заявки</label>
            <select
              value={g.applicationType || 'Город'}
              onChange={e => updateGeneral({ applicationType: e.target.value as any })}
              style={{ width: '100%' }}
            >
              <option value="Город">Город</option>
              <option value="Лес">Лес</option>
              <option value="Город + Лес">Город + Лес</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Статус поиска</label>
            <select
              value={g.status || 'Активный'}
              onChange={e => updateGeneral({ status: e.target.value as any })}
              style={{ width: '100%' }}
            >
              <option value="Активный">Активный</option>
              <option value="Информационный">Информационный</option>
              <option value="Приостановлен">Приостановлен</option>
              <option value="Завершен">Завершен</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата заявки</label>
            <input
              type="date"
              value={g.requestDate || ''}
              onChange={e => updateGeneral({ requestDate: e.target.value })}
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата и время пропажи</label>
            <input
              value={g.missingDate || ''}
              onChange={e => updateGeneral({ missingDate: e.target.value })}
              placeholder="ДД.ММ.ГГГГ, 14:00"
              style={{ width: '100%' }}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: 12, marginTop: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>ФИО пропавшего</label>
            <input
              value={g.fio || ''}
              onChange={e => updateGeneral({ fio: e.target.value })}
              placeholder="Иванов Иван Иванович"
              style={{ width: '100%', fontWeight: 600 }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата рождения</label>
            <input
              value={g.birthDate || ''}
              onChange={e => updateGeneral({ birthDate: e.target.value })}
              placeholder="ДД.ММ.ГГГГ"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Возраст (полных лет)</label>
            <input
              value={g.age || ''}
              onChange={e => updateGeneral({ age: e.target.value })}
              placeholder="напр. 74"
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Пол</label>
            <select
              value={g.gender || 'Не указан'}
              onChange={e => updateGeneral({ gender: e.target.value as any })}
              style={{ width: '100%' }}
            >
              <option value="Не указан">Не указан</option>
              <option value="Мужской">Мужской</option>
              <option value="Женский">Женский</option>
            </select>
          </div>
        </div>
      </div>

      {/* 2. АДРЕСА И ЛОКАЦИИ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--accent-orange)' }}>Адреса и локации</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Место пропажи</label>
            <AutoExpandingTextarea
              value={g.missingAddress}
              onChange={val => updateGeneral({ missingAddress: val })}
              placeholder="Адрес, откуда ушёл или где видели в последний раз..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Адрес регистрации</label>
            <AutoExpandingTextarea
              value={g.registrationAddress}
              onChange={val => updateGeneral({ registrationAddress: val })}
              placeholder="Адрес по паспорту..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Адрес проживания (фактический)</label>
            <AutoExpandingTextarea
              value={g.actualAddress}
              onChange={val => updateGeneral({ actualAddress: val })}
              placeholder="Фактическое место жительства..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Места привязи</label>
            <AutoExpandingTextarea
              value={g.tiedPlaces}
              onChange={val => updateGeneral({ tiedPlaces: val })}
              placeholder="Дачи, родственники, прошлые места работы, любимые парки..."
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Район поиска</label>
            <AutoExpandingTextarea
              value={g.searchArea}
              onChange={val => updateGeneral({ searchArea: val })}
              placeholder="Ориентировочный район, лесной массив или населённый пункт..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Координаты обнаружения / точки сбора штаба</label>
            <AutoExpandingTextarea
              value={g.foundCoords}
              onChange={val => updateGeneral({ foundCoords: val })}
              placeholder="59.9386, 30.3141"
            />
          </div>
        </div>
      </div>

      {/* 3. ОБСТОЯТЕЛЬСТВА ПРОПАЖИ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 8, color: 'var(--accent-orange)' }}>Обстоятельства пропажи</h3>
        <AutoExpandingTextarea
          value={g.circumstances}
          onChange={val => updateGeneral({ circumstances: val })}
          placeholder="Куда и зачем направился, на чём передвигался, наличие денег/проездного, конфликтные ситуации, дезориентация..."
          minRows={2}
        />
      </div>

      {/* 4. ПРИМЕТЫ И СОСТОЯНИЕ ЗДОРОВЬЯ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--accent-orange)' }}>Приметы и состояние</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Здоровье</label>
            <AutoExpandingTextarea
              value={g.health}
              onChange={val => updateGeneral({ health: val })}
              placeholder="Хронические заболевания, потеря памяти, необходимость приёма лекарств..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Приметы</label>
            <AutoExpandingTextarea
              value={g.features}
              onChange={val => updateGeneral({ features: val })}
              placeholder="Рост, телосложение, цвет волос, цвет глаз..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Особые приметы</label>
            <AutoExpandingTextarea
              value={g.specialFeatures}
              onChange={val => updateGeneral({ specialFeatures: val })}
              placeholder="Шрамы, татуировки, родинки, хромота, особенности походки/речи..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Одежда</label>
            <AutoExpandingTextarea
              value={g.clothing}
              onChange={val => updateGeneral({ clothing: val })}
              placeholder="Куртка, обувь, головной убор (цвета и фасоны)..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>С собой</label>
            <AutoExpandingTextarea
              value={g.belongings}
              onChange={val => updateGeneral({ belongings: val })}
              placeholder="Рюкзак, сумка, телефон, трость, ключи, документы..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дополнительная информация</label>
            <AutoExpandingTextarea
              value={g.additionalInfo}
              onChange={val => updateGeneral({ additionalInfo: val })}
              placeholder="Любые важные нюансы, повадки, маршруты..."
            />
          </div>
        </div>
      </div>

      {/* 5. КОНТАКТЫ И ЗАЯВИТЕЛИ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--accent-orange)' }}>Контакты и службы</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Заявитель</label>
            <AutoExpandingTextarea
              value={g.applicant}
              onChange={val => updateGeneral({ applicant: val })}
              placeholder="ФИО заявителя, степень родства, номер телефона..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Полиция</label>
            <AutoExpandingTextarea
              value={g.police}
              onChange={val => updateGeneral({ police: val })}
              placeholder="ОП, ФИО сотрудника, контакты, номер КУСП..."
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Контакты родственников</label>
            <AutoExpandingTextarea
              value={g.relativesContacts}
              onChange={val => updateGeneral({ relativesContacts: val })}
              placeholder="Номера телефонов близких родственников..."
            />
          </div>
        </div>
      </div>

      {/* 6. ФОТОГРАФИИ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--accent-orange)' }}>Фотографии</h3>

        <input ref={mainPhotoInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleMainPhotoUpload} />
        <input ref={extraPhotoInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handleExtraPhotosUpload} />

        <div style={{ display: 'flex', gap: 16 }}>
          <div style={{ width: 140 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>Главное фото</span>
            <div
              onDoubleClick={() => {
                if (g.orientationPhoto) setPreviewImage(g.orientationPhoto);
              }}
              onClick={() => {
                if (!g.orientationPhoto) mainPhotoInputRef.current?.click();
              }}
              title={g.orientationPhoto ? 'Двойной клик для увеличения' : 'Нажмите для загрузки фото'}
              style={{
                width: 140, height: 170, border: '1px dashed var(--border-color)', borderRadius: 6,
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                cursor: g.orientationPhoto ? 'zoom-in' : 'pointer', overflow: 'hidden', backgroundColor: 'var(--bg-tertiary)',
                position: 'relative'
              }}
            >
              {g.orientationPhoto ? (
                <img src={g.orientationPhoto} alt="Ориентировка" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 10 }}>
                  <Camera size={24} style={{ marginBottom: 4 }} />
                  <div style={{ fontSize: 11 }}>Загрузить фото</div>
                </div>
              )}
            </div>
            {g.orientationPhoto && (
              <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                <button
                  style={{ flex: 1, padding: '3px 0', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
                  onClick={() => setPreviewImage(g.orientationPhoto)}
                  title="Увеличить фото"
                >
                  <ZoomIn size={12} /> Просмотр
                </button>
                <button
                  style={{ padding: '3px 6px', fontSize: 11, color: 'var(--accent-red)' }}
                  onClick={() => updateGeneral({ orientationPhoto: null })}
                  title="Удалить фото"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
          </div>

          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дополнительные фотографии</span>
              <button style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => extraPhotoInputRef.current?.click()}>
                <Plus size={12} /> Добавить фото
              </button>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {(g.extraPhotos || []).map((photo, idx) => (
                <div
                  key={idx}
                  onDoubleClick={() => setPreviewImage(photo)}
                  title="Двойной клик для увеличения"
                  style={{
                    position: 'relative', width: 90, height: 110, borderRadius: 4,
                    overflow: 'hidden', border: '1px solid var(--border-color)',
                    cursor: 'zoom-in'
                  }}
                >
                  <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeExtraPhoto(idx);
                    }}
                    style={{
                      position: 'absolute', top: 2, right: 2, padding: 2,
                      backgroundColor: 'rgba(0,0,0,0.6)', border: 'none', borderRadius: '50%', color: '#fff',
                      cursor: 'pointer'
                    }}
                    title="Удалить"
                  >
                    <Trash2 size={12} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreviewImage(photo);
                    }}
                    style={{
                      position: 'absolute', bottom: 2, right: 2, padding: 2,
                      backgroundColor: 'rgba(0,0,0,0.6)', border: 'none', borderRadius: '50%', color: '#fff',
                      cursor: 'pointer'
                    }}
                    title="Увеличить"
                  >
                    <ZoomIn size={12} />
                  </button>
                </div>
              ))}
              {(g.extraPhotos || []).length === 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '20px 0' }}>
                  Дополнительные фотографии не загружены
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 7. ТОЧКИ ПОИСКА */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ fontSize: 13, color: 'var(--accent-orange)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={15} /> Контрольные точки поиска
          </h3>
          <button className="primary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={addPoint}>
            <Plus size={13} /> Добавить точку
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(g.points || []).map(pt => (
            <div
              key={pt.id}
              style={{
                display: 'grid', gridTemplateColumns: '140px 1fr 180px 32px', gap: 10,
                alignItems: 'center', backgroundColor: 'var(--bg-tertiary)', padding: '6px 10px', borderRadius: 4
              }}
            >
              <input
                value={pt.name}
                onChange={e => updatePoint(pt.id, { name: e.target.value })}
                placeholder="Название"
                style={{ width: '100%' }}
              />
              <AutoExpandingTextarea
                value={pt.address}
                onChange={val => updatePoint(pt.id, { address: val })}
                placeholder="Адрес или описание места..."
              />
              <input
                value={pt.coords}
                onChange={e => updatePoint(pt.id, { coords: e.target.value })}
                placeholder="59.9386, 30.3141"
                style={{ width: '100%' }}
              />
              <button
                style={{ padding: 6, color: 'var(--accent-red)', border: 'none', background: 'transparent' }}
                onClick={() => removePoint(pt.id)}
                title="Удалить точку"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          {(g.points || []).length === 0 && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', padding: 12 }}>
              Точки не добавлены.
            </div>
          )}
        </div>
      </div>

      {/* 8. ТЕКСТ ОРИЕНТИРОВКИ */}
      <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontSize: 13, color: 'var(--accent-orange)' }}>Текст ориентировки для печати и репостов</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              style={{ padding: '3px 8px', fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}
              onClick={handleRegenerateText}
              title="Сгенерировать текст заново на основе заполненных полей"
            >
              <RefreshCw size={12} /> Обновить текст
            </button>
            <button
              style={{ padding: '3px 8px', fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}
              onClick={toggleOrientationLock}
              title={g.isOrientationTextLocked ? 'Снять блокировку и обновить' : 'Заблокировать от изменений'}
            >
              {g.isOrientationTextLocked ? <><Lock size={12} /> Заблокировано</> : <><Unlock size={12} /> Разблокировано</>}
            </button>
          </div>
        </div>
        <textarea
          rows={6}
          value={g.orientationText || ''}
          disabled={g.isOrientationTextLocked}
          onChange={e => updateGeneral({ orientationText: e.target.value })}
          placeholder="Текст ориентировки..."
          style={{ width: '100%', resize: 'vertical', lineHeight: '1.45', boxSizing: 'border-box' }}
        />
      </div>

      {/* ПОЛНОЭКРАННЫЙ ЛАЙТБОКС */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 99999,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backdropFilter: 'blur(4px)',
            cursor: 'zoom-out'
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{ position: 'relative', maxWidth: '90vw', maxHeight: '90vh', cursor: 'default' }}
          >
            <img
              src={previewImage}
              alt="Увеличенный просмотр"
              style={{
                maxWidth: '90vw',
                maxHeight: '90vh',
                objectFit: 'contain',
                borderRadius: 6,
                boxShadow: '0 8px 30px rgba(0, 0, 0, 0.8)'
              }}
            />
            <button
              onClick={() => setPreviewImage(null)}
              style={{
                position: 'absolute',
                top: -38,
                right: 0,
                background: 'rgba(255, 255, 255, 0.25)',
                border: 'none',
                color: '#fff',
                borderRadius: '50%',
                width: 32,
                height: 32,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
              title="Закрыть (Esc)"
            >
              <X size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
