import React, { useState, useEffect } from 'react';
import * as turf from '@turf/turf';
import {
  SearchItem,
  SearchReportItem,
  SearchReportCategoryStat,
  GroupCategory,
  CallRecord,
  TestimonyRecord,
  TestimonyStatus
} from '../types';
import {
  Plus,
  Trash2,
  Printer,
  Calendar,
  FileDown,
  X,
  Edit3,
  Check,
  FileCode
} from 'lucide-react';

interface Props {
  search: SearchItem;
  onChange: (updated: SearchItem) => void;
}

function parseDateFlexible(dStr?: string): Date | null {
  if (!dStr) return null;
  const s = dStr.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  const parts = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (parts) {
    const d = new Date(parseInt(parts[3], 10), parseInt(parts[2], 10) - 1, parseInt(parts[1], 10));
    return isNaN(d.getTime()) ? null : d;
  }
  const fallback = new Date(s);
  return isNaN(fallback.getTime()) ? null : fallback;
}

function isDateInRange(targetDateStr: string, fromDateStr: string, toDateStr: string): boolean {
  if (!fromDateStr && !toDateStr) return true;
  const target = parseDateFlexible(targetDateStr);
  if (!target) return true;

  if (fromDateStr) {
    const from = parseDateFlexible(fromDateStr);
    if (from && target.getTime() < from.getTime()) return false;
  }
  if (toDateStr) {
    const to = parseDateFlexible(toDateStr);
    if (to) {
      to.setHours(23, 59, 59, 999);
      if (target.getTime() > to.getTime()) return false;
    }
  }
  return true;
}

// Экспорт отчета в Word (.doc) с надёжно внедрённым скриншотом через MHTML
function exportToDocxWithImage(report: SearchReportItem) {
  const boundary = '----=_NextPart_LIZA_' + Date.now();
  const imageName = 'map_screenshot.jpg';

  const escapeHtml = (str: string = '') =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  let imagePart = '';
  let imgHtmlTag = '';

  if (report.mapScreenshot && report.mapScreenshot.startsWith('data:')) {
    const commaIdx = report.mapScreenshot.indexOf(',');
    if (commaIdx !== -1) {
      const mime = report.mapScreenshot.slice(5, report.mapScreenshot.indexOf(';')) || 'image/jpeg';
      const rawBase64 = report.mapScreenshot.slice(commaIdx + 1);
      const formattedBase64 = rawBase64.match(/.{1,76}/g)?.join('\r\n') || rawBase64;

      imgHtmlTag = `<div style="margin: 14px 0;"><img src="${imageName}" alt="Карта зоны поиска" width="620" style="max-width: 620px; width: 100%; border: 1px solid #ccc;" /></div>`;

      imagePart = `\r\n--${boundary}\r\nContent-Type: ${mime}\r\nContent-Transfer-Encoding: base64\r\nContent-Location: ${imageName}\r\n\r\n${formattedBase64}\r\n`;
    }
  }

  const htmlBody = `<!DOCTYPE html>
<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(report.title)}</title>
  <!--[if gte mso 9]>
  <xml>
    <w:WordDocument>
      <w:View>Print</w:View>
      <w:Zoom>100</w:Zoom>
      <w:DoNotOptimizeForBrowser/>
    </w:WordDocument>
  </xml>
  <![endif]-->
  <style>
    body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; color: #111; line-height: 1.4; }
    h1 { color: #ff6a00; font-size: 18pt; margin-bottom: 4px; }
    h2 { color: #ff6a00; font-size: 13pt; margin-top: 16px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
    p { margin: 4px 0; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; font-size: 10pt; text-align: left; }
    th { background-color: #f2f2f2; }
  </style>
</head>
<body>
  <h1>${escapeHtml(report.title)}</h1>
  <p><strong>Период:</strong> ${escapeHtml(report.periodFrom)} — ${escapeHtml(report.periodTo)} (Создан: ${escapeHtml(report.createdAt)})</p>

  <h2>Сведения о заявке и пропавшем</h2>
  ${report.requestDate ? `<p><strong>Дата заявки:</strong> ${escapeHtml(report.requestDate)}</p>` : ''}
  ${report.fio ? `<p><strong>ФИО пропавшего:</strong> ${escapeHtml(report.fio)}</p>` : ''}
  ${report.birthDate ? `<p><strong>Дата рождения:</strong> ${escapeHtml(report.birthDate)}</p>` : ''}
  ${report.age ? `<p><strong>Возраст:</strong> ${escapeHtml(report.age)}</p>` : ''}
  ${report.gender ? `<p><strong>Пол:</strong> ${escapeHtml(report.gender)}</p>` : ''}
  ${report.missingDate ? `<p><strong>Дата и время пропажи:</strong> ${escapeHtml(report.missingDate)}</p>` : ''}
  ${report.missingAddress ? `<p><strong>Место пропажи:</strong> ${escapeHtml(report.missingAddress)}</p>` : ''}
  ${report.registrationAddress ? `<p><strong>Адрес регистрации:</strong> ${escapeHtml(report.registrationAddress)}</p>` : ''}
  ${report.actualAddress ? `<p><strong>Фактический адрес:</strong> ${escapeHtml(report.actualAddress)}</p>` : ''}
  ${report.foundCoords ? `<p><strong>Координаты обнаружения / штаба:</strong> ${escapeHtml(report.foundCoords)}</p>` : ''}

  ${report.healthAndFeatures ? `<h2>Приметы и состояние</h2><p>${escapeHtml(report.healthAndFeatures).replace(/\n/g, '<br/>')}</p>` : ''}
  ${report.circumstances ? `<h2>Обстоятельства пропажи</h2><p>${escapeHtml(report.circumstances).replace(/\n/g, '<br/>')}</p>` : ''}

  ${report.selectedCalls && report.selectedCalls.length > 0 ? `
    <h2>Прозвоны (${report.selectedCalls.length})</h2>
    <table>
      <tr><th>Дата/время</th><th>Кому</th><th>Телефон</th><th>Кто</th><th>Результат</th></tr>
      ${report.selectedCalls.map(c => `<tr><td>${escapeHtml(c.dateTime)}</td><td>${escapeHtml(c.targetName)}</td><td>${escapeHtml(c.phone)}</td><td>${escapeHtml(c.executor)}</td><td>${escapeHtml(c.text)}</td></tr>`).join('')}
    </table>
  ` : ''}

  ${report.selectedTestimonies && report.selectedTestimonies.length > 0 ? `
    <h2>Свидетельства (${report.selectedTestimonies.length})</h2>
    <table>
      <tr><th>Дата</th><th>Очевидец / Тел</th><th>Адрес / Координаты</th><th>Описание</th><th>Статус</th></tr>
      ${report.selectedTestimonies.map(t => `<tr><td>${escapeHtml(t.dateTime)}</td><td>${escapeHtml(t.fio)} (${escapeHtml(t.phone)})</td><td>${escapeHtml(t.address || t.coords)}</td><td>${escapeHtml(t.description)}</td><td>${escapeHtml(t.status)}</td></tr>`).join('')}
    </table>
  ` : ''}

  ${report.totalGroupsCount !== undefined ? `
    <h2>Информация по трекам групп (Всего задействовано групп: ${report.totalGroupsCount})</h2>
    <table>
      <tr><th>Категория группы</th><th>Количество групп</th><th>Суммарный километраж</th></tr>
      ${(report.categoryStats || []).map(st => `<tr><td><strong>${escapeHtml(st.category)}</strong></td><td>${st.groupsCount}</td><td>${st.totalKm} км</td></tr>`).join('')}
    </table>
  ` : ''}

  ${imgHtmlTag ? `<h2>Скриншот зоны поиска на карте</h2>${imgHtmlTag}` : ''}

  ${report.description ? `<h2>Описание и комментарии координатора</h2><p>${escapeHtml(report.description).replace(/\n/g, '<br/>')}</p>` : ''}
</body>
</html>`;

  const mhtml = `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${boundary}"\r\n\r\n--${boundary}\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Location: report.html\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${htmlBody}\r\n${imagePart}--${boundary}--\r\n`;

  const blob = new Blob([mhtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${report.title || 'Отчёт_по_поиску'}.doc`;
  a.click();
  URL.revokeObjectURL(url);
}

// Прямое сохранение чистого HTML-отчёта (для открытия в Safari / Chrome и печати в PDF по Cmd+P)
function downloadStandaloneHtmlReport(report: SearchReportItem) {
  const printElem = document.getElementById('print-modal-content');
  if (!printElem) return;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${report.title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; padding: 30px; color: #111; line-height: 1.45; }
    h1 { color: #ff6a00; font-size: 20pt; margin-bottom: 4px; }
    h2 { color: #ff6a00; font-size: 13pt; margin-top: 18px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0; }
    th, td { border: 1px solid #ccc; padding: 6px 10px; font-size: 11px; text-align: left; }
    th { background-color: #f2f2f2; }
    img { max-width: 100%; height: auto; border: 1px solid #ddd; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  ${printElem.innerHTML}
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${report.title || 'Отчёт_по_поиску'}.html`;
  a.click();
  URL.revokeObjectURL(url);
}

export const ReportsTab: React.FC<Props> = ({ search, onChange }) => {
  const reports = search.reports || [];
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    reports.length > 0 ? reports[0].id : null
  );

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isTakingScreenshot, setIsTakingScreenshot] = useState(false);

  // Редактирование звонков внутри отчета
  const [editingCallIdx, setEditingCallIdx] = useState<number | null>(null);
  const [callEditForm, setCallEditForm] = useState<Partial<CallRecord>>({});

  // Редактирование свидетельств внутри отчета
  const [editingTestimonyIdx, setEditingTestimonyIdx] = useState<number | null>(null);
  const [testimonyEditForm, setTestimonyEditForm] = useState<Partial<TestimonyRecord>>({});

  const [periodFrom, setPeriodFrom] = useState(() => {
    return search.general.requestDate || new Date().toISOString().slice(0, 10);
  });
  const [periodTo, setPeriodTo] = useState(() => {
    return new Date().toISOString().slice(0, 10);
  });

  const [includeFields, setIncludeFields] = useState({
    requestDate: true,
    fio: true,
    birthDate: true,
    age: true,
    gender: true,
    missingDate: true,
    missingAddress: true,
    registrationAddress: true,
    actualAddress: true,
    foundCoords: true,
    healthAndFeatures: true,
    circumstances: true,
    calls: true,
    testimonies: true,
    tracksStats: true,
    mapScreenshot: true
  });

  const [selectedCallIds, setSelectedCallIds] = useState<string[]>([]);
  const [selectedTestimonyIds, setSelectedTestimonyIds] = useState<string[]>([]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPrintModalOpen(false);
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const openCreateModal = () => {
    const today = new Date().toISOString().slice(0, 10);
    const reqD = search.general.requestDate || today;
    setPeriodFrom(reqD);
    setPeriodTo(today);
    setSelectedCallIds((search.calls || []).map(c => c.id));
    setSelectedTestimonyIds((search.testimonies || []).map(t => t.id));
    setIsModalOpen(true);
  };

  // Захват скриншота карты области «Вся зона»
  const captureMapScreenshot = async (): Promise<string | null> => {
    try {
      // 1. Принудительно вызываем зум ко «Всей зоне»
      if (typeof (window as any)._lizaFitToAllFeatures === 'function') {
        (window as any)._lizaFitToAllFeatures();
      }

      // 2. Ждем отрисовку кадра WebGL
      await new Promise(r => setTimeout(r, 450));

      const canvas = document.querySelector('.maplibregl-canvas') as HTMLCanvasElement | null;
      if (!canvas || canvas.width === 0 || canvas.height === 0) return null;

      const offscreen = document.createElement('canvas');
      offscreen.width = canvas.width;
      offscreen.height = canvas.height;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, offscreen.width, offscreen.height);
      ctx.drawImage(canvas, 0, 0);

      return offscreen.toDataURL('image/jpeg', 0.85);
    } catch (e) {
      console.warn('Screenshot capture error:', e);
      return null;
    }
  };

  const handleGenerateReport = async () => {
    setIsTakingScreenshot(true);
    const g = search.general;
    const createdAt = new Date().toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

    let totalGroups = 0;
    const catMap = new Map<GroupCategory, { count: number; meters: number }>();

    (search.tracks || []).forEach(tr => {
      if (!isDateInRange(tr.date, periodFrom, periodTo)) return;
      totalGroups++;
      const cat = tr.category;
      if (!catMap.has(cat)) {
        catMap.set(cat, { count: 0, meters: 0 });
      }
      const entry = catMap.get(cat)!;
      entry.count += 1;

      (tr.gpxTracks || []).forEach(t => {
        if (t.coordinates && t.coordinates.length > 1) {
          const line = turf.lineString(t.coordinates);
          const lenM = turf.length(line, { units: 'meters' });
          entry.meters += lenM;
        }
      });
    });

    const categoryStats: SearchReportCategoryStat[] = [];
    catMap.forEach((val, cat) => {
      categoryStats.push({
        category: cat,
        groupsCount: val.count,
        totalKm: Math.round((val.meters / 1000) * 10) / 10
      });
    });

    let screenshotData: string | null = null;
    if (includeFields.mapScreenshot) {
      screenshotData = await captureMapScreenshot();
    }

    const healthParts = [];
    if (g.health) healthParts.push(`Здоровье: ${g.health}`);
    if (g.features) healthParts.push(`Приметы: ${g.features}`);
    if (g.specialFeatures) healthParts.push(`Особые приметы: ${g.specialFeatures}`);
    if (g.clothing) healthParts.push(`Одежда: ${g.clothing}`);
    if (g.belongings) healthParts.push(`С собой: ${g.belongings}`);

    const chosenCalls: CallRecord[] = includeFields.calls
      ? (search.calls || []).filter(c => selectedCallIds.includes(c.id)).map(c => ({ ...c }))
      : [];

    const chosenTestimonies: TestimonyRecord[] = includeFields.testimonies
      ? (search.testimonies || []).filter(t => selectedTestimonyIds.includes(t.id)).map(t => ({ ...t }))
      : [];

    const newReport: SearchReportItem = {
      id: `rep_${Date.now()}`,
      title: `Отчёт за ${periodFrom} — ${periodTo}`,
      createdAt,
      periodFrom,
      periodTo,
      description: '',
      requestDate: includeFields.requestDate ? g.requestDate : undefined,
      fio: includeFields.fio ? g.fio : undefined,
      birthDate: includeFields.birthDate ? g.birthDate : undefined,
      age: includeFields.age ? g.age : undefined,
      gender: includeFields.gender ? g.gender : undefined,
      missingDate: includeFields.missingDate ? g.missingDate : undefined,
      missingAddress: includeFields.missingAddress ? g.missingAddress : undefined,
      registrationAddress: includeFields.registrationAddress ? g.registrationAddress : undefined,
      actualAddress: includeFields.actualAddress ? g.actualAddress : undefined,
      foundCoords: includeFields.foundCoords ? g.foundCoords : undefined,
      healthAndFeatures: includeFields.healthAndFeatures ? healthParts.join('\n') : undefined,
      circumstances: includeFields.circumstances ? g.circumstances : undefined,
      selectedCalls: includeFields.calls ? chosenCalls : undefined,
      selectedTestimonies: includeFields.testimonies ? chosenTestimonies : undefined,
      totalGroupsCount: includeFields.tracksStats ? totalGroups : undefined,
      categoryStats: includeFields.tracksStats ? categoryStats : undefined,
      mapScreenshot: screenshotData
    };

    const updatedReports = [newReport, ...reports];
    onChange({
      ...search,
      reports: updatedReports,
      updated_at: new Date().toISOString()
    });

    setSelectedReportId(newReport.id);
    setIsTakingScreenshot(false);
    setIsModalOpen(false);
  };

  const updateCurrentReport = (fields: Partial<SearchReportItem>) => {
    if (!selectedReportId) return;
    const updated = reports.map(r => (r.id === selectedReportId ? { ...r, ...fields } : r));
    onChange({
      ...search,
      reports: updated,
      updated_at: new Date().toISOString()
    });
  };

  const deleteReport = (id: string) => {
    if (!confirm('Удалить этот отчёт?')) return;
    const updated = reports.filter(r => r.id !== id);
    onChange({
      ...search,
      reports: updated,
      updated_at: new Date().toISOString()
    });
    if (selectedReportId === id) {
      setSelectedReportId(updated.length > 0 ? updated[0].id : null);
    }
  };

  const currentReport = reports.find(r => r.id === selectedReportId);

  // Редактирование звонка
  const startEditCall = (idx: number, call: CallRecord) => {
    setEditingCallIdx(idx);
    setCallEditForm({ ...call });
  };

  const saveEditCall = () => {
    if (editingCallIdx === null || !currentReport) return;
    const nextCalls = [...(currentReport.selectedCalls || [])];
    nextCalls[editingCallIdx] = { ...nextCalls[editingCallIdx], ...callEditForm } as CallRecord;
    updateCurrentReport({ selectedCalls: nextCalls });
    setEditingCallIdx(null);
  };

  const deleteCallFromReport = (idx: number) => {
    if (!currentReport) return;
    const nextCalls = (currentReport.selectedCalls || []).filter((_, i) => i !== idx);
    updateCurrentReport({ selectedCalls: nextCalls });
    if (editingCallIdx === idx) setEditingCallIdx(null);
  };

  const addCallToReport = () => {
    if (!currentReport) return;
    const newCall: CallRecord = {
      id: `rep_call_${Date.now()}`,
      dateTime: new Date().toLocaleDateString(),
      targetName: 'Новый абонент',
      phone: '',
      executor: '',
      text: ''
    };
    const nextCalls = [...(currentReport.selectedCalls || []), newCall];
    updateCurrentReport({ selectedCalls: nextCalls });
    startEditCall(nextCalls.length - 1, newCall);
  };

  // Редактирование свидетельства
  const startEditTestimony = (idx: number, test: TestimonyRecord) => {
    setEditingTestimonyIdx(idx);
    setTestimonyEditForm({ ...test });
  };

  const saveEditTestimony = () => {
    if (editingTestimonyIdx === null || !currentReport) return;
    const nextTestimonies = [...(currentReport.selectedTestimonies || [])];
    nextTestimonies[editingTestimonyIdx] = {
      ...nextTestimonies[editingTestimonyIdx],
      ...testimonyEditForm
    } as TestimonyRecord;
    updateCurrentReport({ selectedTestimonies: nextTestimonies });
    setEditingTestimonyIdx(null);
  };

  const deleteTestimonyFromReport = (idx: number) => {
    if (!currentReport) return;
    const nextTestimonies = (currentReport.selectedTestimonies || []).filter((_, i) => i !== idx);
    updateCurrentReport({ selectedTestimonies: nextTestimonies });
    if (editingTestimonyIdx === idx) setEditingTestimonyIdx(null);
  };

  const addTestimonyToReport = () => {
    if (!currentReport) return;
    const newTest: TestimonyRecord = {
      id: `rep_test_${Date.now()}`,
      dateTime: new Date().toLocaleDateString(),
      fio: 'Очевидец',
      phone: '',
      description: '',
      source: 'Горячая линия',
      address: '',
      coords: '',
      status: 'Сомнительно',
      visibleOnMap: false
    };
    const nextTestimonies = [...(currentReport.selectedTestimonies || []), newTest];
    updateCurrentReport({ selectedTestimonies: nextTestimonies });
    startEditTestimony(nextTestimonies.length - 1, newTest);
  };

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%', overflow: 'hidden' }}>
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #print-modal-content, #print-modal-content * {
            visibility: visible !important;
          }
          #print-modal-content {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 12px !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      {/* ЛЕВАЯ КОЛОНКА */}
      <div style={{
        width: 300, borderRight: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)',
        display: 'flex', flexDirection: 'column'
      }}>
        <div style={{ padding: 14, borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ fontSize: 14, color: 'var(--accent-orange)' }}>Отчёты по поиску</h3>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Всего отчётов: {reports.length}</span>
          </div>
          <button className="primary" onClick={openCreateModal} title="Составить новый отчёт" style={{ padding: '6px 10px' }}>
            <Plus size={14} /> Создать
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {reports.map(rep => {
            const isSelected = rep.id === selectedReportId;
            return (
              <div
                key={rep.id}
                onClick={() => setSelectedReportId(rep.id)}
                style={{
                  padding: '10px 12px',
                  borderRadius: 6,
                  cursor: 'pointer',
                  border: isSelected ? '1px solid var(--accent-orange)' : '1px solid var(--border-color)',
                  backgroundColor: isSelected ? 'rgba(255,106,0,0.1)' : 'var(--bg-tertiary)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                    {rep.title}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    Период: {rep.periodFrom} — {rep.periodTo}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    Создан: {rep.createdAt}
                  </div>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); deleteReport(rep.id); }}
                  style={{ border: 'none', background: 'transparent', padding: 4, color: 'var(--text-muted)', cursor: 'pointer' }}
                  title="Удалить отчёт"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}

          {reports.length === 0 && (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, padding: '30px 10px' }}>
              Отчёты ещё не сформированы. Нажмите «Создать» для составления.
            </div>
          )}
        </div>
      </div>

      {/* ПРАВАЯ ОБЛАСТЬ */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-primary)', overflow: 'hidden' }}>
        {currentReport ? (
          <>
            <div style={{
              padding: '10px 20px', borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  value={currentReport.title}
                  onChange={e => updateCurrentReport({ title: e.target.value })}
                  style={{ fontSize: 15, fontWeight: 700, width: 340 }}
                />
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Создан: {currentReport.createdAt}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => exportToDocxWithImage(currentReport)} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileDown size={14} /> Экспорт в DOCX (Word)
                </button>
                <button onClick={() => setIsPrintModalOpen(true)} className="primary" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Printer size={14} /> Печать / PDF
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* ПЕРИОД */}
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', backgroundColor: 'var(--bg-secondary)', padding: '10px 14px', borderRadius: 6 }}>
                <Calendar size={16} color="var(--accent-orange)" />
                <span style={{ fontSize: 12, fontWeight: 600 }}>Период отчёта:</span>
                <input
                  type="date"
                  value={currentReport.periodFrom}
                  onChange={e => updateCurrentReport({ periodFrom: e.target.value })}
                />
                <span>—</span>
                <input
                  type="date"
                  value={currentReport.periodTo}
                  onChange={e => updateCurrentReport({ periodTo: e.target.value })}
                />
              </div>

              {/* СВЕДЕНИЯ О ПРОПАВШЕМ */}
              <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                <h4 style={{ fontSize: 13, color: 'var(--accent-orange)', marginBottom: 12 }}>
                  Сведения о заявке и пропавшем
                </h4>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {currentReport.requestDate !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата заявки:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.requestDate}
                        onChange={e => updateCurrentReport({ requestDate: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.fio !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>ФИО пропавшего:</label>
                      <input
                        style={{ width: '100%', fontWeight: 600 }}
                        value={currentReport.fio}
                        onChange={e => updateCurrentReport({ fio: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.birthDate !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата рождения:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.birthDate}
                        onChange={e => updateCurrentReport({ birthDate: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.age !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Возраст:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.age}
                        onChange={e => updateCurrentReport({ age: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.gender !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Пол:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.gender}
                        onChange={e => updateCurrentReport({ gender: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.missingDate !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Дата и время пропажи:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.missingDate}
                        onChange={e => updateCurrentReport({ missingDate: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginTop: 10 }}>
                  {currentReport.missingAddress !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Место пропажи:</label>
                      <textarea
                        rows={2}
                        style={{ width: '100%', resize: 'vertical' }}
                        value={currentReport.missingAddress}
                        onChange={e => updateCurrentReport({ missingAddress: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.registrationAddress !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Адрес регистрации:</label>
                      <textarea
                        rows={2}
                        style={{ width: '100%', resize: 'vertical' }}
                        value={currentReport.registrationAddress}
                        onChange={e => updateCurrentReport({ registrationAddress: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.actualAddress !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Фактический адрес:</label>
                      <textarea
                        rows={2}
                        style={{ width: '100%', resize: 'vertical' }}
                        value={currentReport.actualAddress}
                        onChange={e => updateCurrentReport({ actualAddress: e.target.value })}
                      />
                    </div>
                  )}
                  {currentReport.foundCoords !== undefined && (
                    <div>
                      <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Координаты обнаружения / штаба:</label>
                      <input
                        style={{ width: '100%' }}
                        value={currentReport.foundCoords}
                        onChange={e => updateCurrentReport({ foundCoords: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* ПРИМЕТЫ И ОБСТОЯТЕЛЬСТВА */}
              {(currentReport.healthAndFeatures !== undefined || currentReport.circumstances !== undefined) && (
                <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                  <h4 style={{ fontSize: 13, color: 'var(--accent-orange)', marginBottom: 12 }}>
                    Приметы и обстоятельства
                  </h4>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    {currentReport.healthAndFeatures !== undefined && (
                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Приметы и состояние:</label>
                        <textarea
                          rows={4}
                          style={{ width: '100%', resize: 'vertical' }}
                          value={currentReport.healthAndFeatures}
                          onChange={e => updateCurrentReport({ healthAndFeatures: e.target.value })}
                        />
                      </div>
                    )}
                    {currentReport.circumstances !== undefined && (
                      <div>
                        <label style={{ fontSize: 11, color: 'var(--text-muted)' }}>Обстоятельства пропажи:</label>
                        <textarea
                          rows={4}
                          style={{ width: '100%', resize: 'vertical' }}
                          value={currentReport.circumstances}
                          onChange={e => updateCurrentReport({ circumstances: e.target.value })}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ПРОЗВОНЫ С РЕДАКТИРОВАНИЕМ */}
              {currentReport.selectedCalls !== undefined && (
                <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <h4 style={{ fontSize: 13, color: 'var(--accent-orange)' }}>
                      Прозвоны ({currentReport.selectedCalls.length})
                    </h4>
                    <button
                      onClick={addCallToReport}
                      style={{ fontSize: 11, padding: '3px 8px', display: 'flex', alignItems: 'center', gap: 4 }}
                    >
                      <Plus size={12} /> Добавить звонок в отчёт
                    </button>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: 6, textAlign: 'left', width: 120 }}>Дата/время</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 180 }}>Кому</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 130 }}>Телефон</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 120 }}>Кто звонил</th>
                        <th style={{ padding: 6, textAlign: 'left' }}>Результат</th>
                        <th style={{ padding: 6, textAlign: 'right', width: 80 }}>Действия</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentReport.selectedCalls.map((c, i) => {
                        const isEditing = editingCallIdx === i;
                        if (isEditing) {
                          return (
                            <tr key={i} style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={callEditForm.dateTime || ''}
                                  onChange={e => setCallEditForm({ ...callEditForm, dateTime: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={callEditForm.targetName || ''}
                                  onChange={e => setCallEditForm({ ...callEditForm, targetName: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={callEditForm.phone || ''}
                                  onChange={e => setCallEditForm({ ...callEditForm, phone: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={callEditForm.executor || ''}
                                  onChange={e => setCallEditForm({ ...callEditForm, executor: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={callEditForm.text || ''}
                                  onChange={e => setCallEditForm({ ...callEditForm, text: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4, textAlign: 'right' }}>
                                <div style={{ display: 'inline-flex', gap: 4 }}>
                                  <button className="primary" style={{ padding: 3 }} onClick={saveEditCall} title="Сохранить"><Check size={12} /></button>
                                  <button style={{ padding: 3 }} onClick={() => setEditingCallIdx(null)} title="Отмена"><X size={12} /></button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={i} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: 6, color: 'var(--text-muted)' }}>{c.dateTime}</td>
                            <td style={{ padding: 6, fontWeight: 600 }}>{c.targetName}</td>
                            <td style={{ padding: 6 }}>{c.phone}</td>
                            <td style={{ padding: 6, color: 'var(--text-muted)' }}>{c.executor}</td>
                            <td style={{ padding: 6 }}>{c.text}</td>
                            <td style={{ padding: 6, textAlign: 'right' }}>
                              <div style={{ display: 'inline-flex', gap: 4 }}>
                                <button style={{ padding: 3 }} onClick={() => startEditCall(i, c)} title="Редактировать"><Edit3 size={12} /></button>
                                <button style={{ padding: 3 }} onClick={() => deleteCallFromReport(i)} title="Удалить из отчёта"><Trash2 size={12} color="var(--accent-red)" /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {currentReport.selectedCalls.length === 0 && (
                        <tr>
                          <td colSpan={6} style={{ padding: 10, textAlign: 'center', color: 'var(--text-muted)' }}>
                            Звонки не добавлены
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* СВИДЕТЕЛЬСТВА С РЕДАКТИРОВАНИЕМ */}
              {currentReport.selectedTestimonies !== undefined && (
                <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <h4 style={{ fontSize: 13, color: 'var(--accent-orange)' }}>
                      Свидетельства ({currentReport.selectedTestimonies.length})
                    </h4>
                    <button
                      onClick={addTestimonyToReport}
                      style={{ fontSize: 11, padding: '3px 8px', display: 'flex', alignItems: 'center', gap: 4 }}
                    >
                      <Plus size={12} /> Добавить свидетельство в отчёт
                    </button>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: 6, textAlign: 'left', width: 110 }}>Дата</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 180 }}>Очевидец / Телефон</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 180 }}>Адрес / Координаты</th>
                        <th style={{ padding: 6, textAlign: 'left' }}>Описание</th>
                        <th style={{ padding: 6, textAlign: 'left', width: 120 }}>Статус</th>
                        <th style={{ padding: 6, textAlign: 'right', width: 80 }}>Действия</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentReport.selectedTestimonies.map((t, i) => {
                        const isEditing = editingTestimonyIdx === i;
                        if (isEditing) {
                          return (
                            <tr key={i} style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={testimonyEditForm.dateTime || ''}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, dateTime: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%', marginBottom: 2 }}
                                  placeholder="ФИО"
                                  value={testimonyEditForm.fio || ''}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, fio: e.target.value })}
                                />
                                <input
                                  style={{ width: '100%' }}
                                  placeholder="Телефон"
                                  value={testimonyEditForm.phone || ''}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, phone: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={testimonyEditForm.address || testimonyEditForm.coords || ''}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, address: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <input
                                  style={{ width: '100%' }}
                                  value={testimonyEditForm.description || ''}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, description: e.target.value })}
                                />
                              </td>
                              <td style={{ padding: 4 }}>
                                <select
                                  style={{ width: '100%' }}
                                  value={testimonyEditForm.status || 'Сомнительно'}
                                  onChange={e => setTestimonyEditForm({ ...testimonyEditForm, status: e.target.value as TestimonyStatus })}
                                >
                                  <option value="Подтверждено">Подтверждено</option>
                                  <option value="Не подтверждено">Не подтверждено</option>
                                  <option value="Сомнительно">Сомнительно</option>
                                </select>
                              </td>
                              <td style={{ padding: 4, textAlign: 'right' }}>
                                <div style={{ display: 'inline-flex', gap: 4 }}>
                                  <button className="primary" style={{ padding: 3 }} onClick={saveEditTestimony} title="Сохранить"><Check size={12} /></button>
                                  <button style={{ padding: 3 }} onClick={() => setEditingTestimonyIdx(null)} title="Отмена"><X size={12} /></button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={i} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: 6, color: 'var(--text-muted)' }}>{t.dateTime}</td>
                            <td style={{ padding: 6 }}>{t.fio} {t.phone && `(${t.phone})`}</td>
                            <td style={{ padding: 6 }}>{t.address || t.coords}</td>
                            <td style={{ padding: 6 }}>{t.description}</td>
                            <td style={{ padding: 6, fontWeight: 600 }}>{t.status}</td>
                            <td style={{ padding: 6, textAlign: 'right' }}>
                              <div style={{ display: 'inline-flex', gap: 4 }}>
                                <button style={{ padding: 3 }} onClick={() => startEditTestimony(i, t)} title="Редактировать"><Edit3 size={12} /></button>
                                <button style={{ padding: 3 }} onClick={() => deleteTestimonyFromReport(i)} title="Удалить из отчёта"><Trash2 size={12} color="var(--accent-red)" /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {currentReport.selectedTestimonies.length === 0 && (
                        <tr>
                          <td colSpan={6} style={{ padding: 10, textAlign: 'center', color: 'var(--text-muted)' }}>
                            Свидетельства не добавлены
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* СТАТИСТИКА ТРЕКОВ ГРУПП */}
              {currentReport.totalGroupsCount !== undefined && (
                <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                  <h4 style={{ fontSize: 13, color: 'var(--accent-orange)', marginBottom: 10 }}>
                    Информация по трекам групп (задействовано групп: {currentReport.totalGroupsCount})
                  </h4>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, maxWidth: 500 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: 6, textAlign: 'left' }}>Категория группы</th>
                        <th style={{ padding: 6, textAlign: 'center', width: 120 }}>Количество групп</th>
                        <th style={{ padding: 6, textAlign: 'right', width: 140 }}>Суммарный трек</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(currentReport.categoryStats || []).map((st, i) => (
                        <tr key={i} style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <td style={{ padding: 6, fontWeight: 600 }}>{st.category}</td>
                          <td style={{ padding: 6, textAlign: 'center' }}>{st.groupsCount}</td>
                          <td style={{ padding: 6, textAlign: 'right' }}>{st.totalKm} км</td>
                        </tr>
                      ))}
                      {(!currentReport.categoryStats || currentReport.categoryStats.length === 0) && (
                        <tr>
                          <td colSpan={3} style={{ padding: 10, textAlign: 'center', color: 'var(--text-muted)' }}>
                            За указанный период группы не зафиксированы
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* СКРИНШОТ КАРТЫ */}
              {currentReport.mapScreenshot && (
                <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <h4 style={{ fontSize: 13, color: 'var(--accent-orange)' }}>
                      Скриншот зоны поиска на карте
                    </h4>
                    <button
                      onClick={() => updateCurrentReport({ mapScreenshot: null })}
                      style={{ fontSize: 11, color: 'var(--accent-red)', padding: '2px 6px' }}
                    >
                      Удалить скриншот
                    </button>
                  </div>
                  <div style={{ border: '1px solid var(--border-color)', borderRadius: 4, overflow: 'hidden', maxHeight: 420 }}>
                    <img src={currentReport.mapScreenshot} alt="Карта зоны" style={{ width: '100%', height: 'auto', display: 'block' }} />
                  </div>
                </div>
              )}

              {/* ОПИСАНИЕ И ИТОГИ ОТЧЕТА */}
              <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, padding: 14 }}>
                <h4 style={{ fontSize: 13, color: 'var(--accent-orange)', marginBottom: 8 }}>
                  Описание и комментарии координатора
                </h4>
                <textarea
                  rows={6}
                  style={{ width: '100%', resize: 'vertical', lineHeight: 1.45 }}
                  placeholder="Впишите ход поисковых мероприятий, выводы координатора..."
                  value={currentReport.description}
                  onChange={e => updateCurrentReport({ description: e.target.value })}
                />
              </div>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
            Выберите отчёт из списка слева или создайте новый.
          </div>
        )}
      </div>

      {/* МОДАЛЬНОЕ ОКНО ПРЕДПРОСМОТРА И ПЕЧАТИ В PDF */}
      {isPrintModalOpen && currentReport && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 99999,
          backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          backdropFilter: 'blur(4px)'
        }}>
          <div style={{
            backgroundColor: '#ffffff', color: '#111111', borderRadius: 8, width: 850,
            maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: '0 10px 40px rgba(0,0,0,0.5)',
            overflow: 'hidden'
          }}>
            <div className="no-print" style={{
              padding: '12px 20px', borderBottom: '1px solid #ddd', backgroundColor: '#f8f9fa',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <div>
                <strong style={{ fontSize: 14, color: '#333' }}>Предпросмотр перед печатью / PDF</strong>
                <div style={{ fontSize: 11, color: '#666' }}>Нажмите «Печать в PDF» или скачайте готовый HTML для печати через Safari/Chrome</div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={() => window.print()}
                  style={{
                    backgroundColor: '#ff6a00', color: '#fff', border: 'none', borderRadius: 4,
                    padding: '6px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6
                  }}
                  title="Открыть диалог печати"
                >
                  <Printer size={15} /> Печать в PDF
                </button>
                <button
                  onClick={() => downloadStandaloneHtmlReport(currentReport)}
                  style={{
                    backgroundColor: '#007acc', color: '#fff', border: 'none', borderRadius: 4,
                    padding: '6px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6
                  }}
                  title="Сохранить файл HTML для открытия в браузере и печати через Cmd+P"
                >
                  <FileCode size={15} /> Скачать HTML
                </button>
                <button
                  onClick={() => setIsPrintModalOpen(false)}
                  style={{ border: '1px solid #ccc', background: '#fff', borderRadius: 4, padding: '6px 12px', cursor: 'pointer' }}
                >
                  Закрыть (Esc)
                </button>
              </div>
            </div>

            <div id="print-modal-content" style={{ flex: 1, overflowY: 'auto', padding: '24px 32px' }}>
              <h1 style={{ color: '#ff6a00', fontSize: '20pt', marginBottom: 4 }}>{currentReport.title}</h1>
              <p style={{ fontSize: '10.5pt', color: '#555', marginBottom: 16 }}>
                <strong>Период поиска:</strong> {currentReport.periodFrom} — {currentReport.periodTo} | <strong>Дата формирования:</strong> {currentReport.createdAt}
              </p>
              <hr style={{ border: 'none', borderTop: '1px solid #e0e0e0', margin: '14px 0' }} />

              <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 14, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                Сведения о заявке и пропавшем
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: '10.5pt' }}>
                {currentReport.requestDate && <div><strong>Дата заявки:</strong> {currentReport.requestDate}</div>}
                {currentReport.fio && <div><strong>ФИО:</strong> {currentReport.fio}</div>}
                {currentReport.birthDate && <div><strong>Дата рождения:</strong> {currentReport.birthDate}</div>}
                {currentReport.age && <div><strong>Возраст:</strong> {currentReport.age}</div>}
                {currentReport.gender && <div><strong>Пол:</strong> {currentReport.gender}</div>}
                {currentReport.missingDate && <div><strong>Дата/время пропажи:</strong> {currentReport.missingDate}</div>}
                {currentReport.missingAddress && <div style={{ gridColumn: 'span 2' }}><strong>Место пропажи:</strong> {currentReport.missingAddress}</div>}
                {currentReport.registrationAddress && <div style={{ gridColumn: 'span 2' }}><strong>Адрес регистрации:</strong> {currentReport.registrationAddress}</div>}
                {currentReport.actualAddress && <div style={{ gridColumn: 'span 2' }}><strong>Фактический адрес:</strong> {currentReport.actualAddress}</div>}
                {currentReport.foundCoords && <div style={{ gridColumn: 'span 2' }}><strong>Координаты:</strong> {currentReport.foundCoords}</div>}
              </div>

              {currentReport.healthAndFeatures && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Приметы и состояние
                  </h2>
                  <p style={{ whiteSpace: 'pre-wrap', fontSize: '10.5pt' }}>{currentReport.healthAndFeatures}</p>
                </>
              )}

              {currentReport.circumstances && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Обстоятельства пропажи
                  </h2>
                  <p style={{ whiteSpace: 'pre-wrap', fontSize: '10.5pt' }}>{currentReport.circumstances}</p>
                </>
              )}

              {currentReport.selectedCalls && currentReport.selectedCalls.length > 0 && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Прозвоны ({currentReport.selectedCalls.length})
                  </h2>
                  <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                    <thead>
                      <tr style={{ background: '#f5f5f5' }}>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Дата/время</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Кому</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Телефон</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Кто</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Результат</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentReport.selectedCalls.map((c, i) => (
                        <tr key={i}>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{c.dateTime}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt', fontWeight: 600 }}>{c.targetName}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{c.phone}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{c.executor}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{c.text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {currentReport.selectedTestimonies && currentReport.selectedTestimonies.length > 0 && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Свидетельства ({currentReport.selectedTestimonies.length})
                  </h2>
                  <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                    <thead>
                      <tr style={{ background: '#f5f5f5' }}>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Дата</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Очевидец / Тел</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Адрес / Координаты</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Описание</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Статус</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentReport.selectedTestimonies.map((t, i) => (
                        <tr key={i}>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{t.dateTime}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{t.fio} ({t.phone})</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{t.address || t.coords}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt' }}>{t.description}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt', fontWeight: 600 }}>{t.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {currentReport.totalGroupsCount !== undefined && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Информация по трекам групп (Всего задействовано групп: {currentReport.totalGroupsCount})
                  </h2>
                  <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8, maxWidth: 500 }}>
                    <thead>
                      <tr style={{ background: '#f5f5f5' }}>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt' }}>Категория</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt', textAlign: 'center' }}>Количество групп</th>
                        <th style={{ border: '1px solid #ccc', padding: 6, fontSize: '10pt', textAlign: 'right' }}>Суммарный километраж</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(currentReport.categoryStats || []).map((st, i) => (
                        <tr key={i}>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt', fontWeight: 600 }}>{st.category}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt', textAlign: 'center' }}>{st.groupsCount}</td>
                          <td style={{ border: '1px solid #ccc', padding: 6, fontSize: '9.5pt', textAlign: 'right' }}>{st.totalKm} км</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {currentReport.mapScreenshot && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Скриншот зоны поиска на карте
                  </h2>
                  <div style={{ marginTop: 8 }}>
                    <img src={currentReport.mapScreenshot} alt="Карта зоны" style={{ width: '100%', height: 'auto', border: '1px solid #ccc' }} />
                  </div>
                </>
              )}

              {currentReport.description && (
                <>
                  <h2 style={{ color: '#ff6a00', fontSize: '13pt', marginTop: 16, borderBottom: '1px solid #eee', paddingBottom: 4 }}>
                    Описание и комментарии координатора
                  </h2>
                  <p style={{ whiteSpace: 'pre-wrap', fontSize: '10.5pt' }}>{currentReport.description}</p>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* МОДАЛЬНОЕ ОКНО СОЗДАНИЯ */}
      {isModalOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9999,
          backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          backdropFilter: 'blur(3px)'
        }}>
          <div style={{
            backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 8,
            width: 580, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 32px rgba(0,0,0,0.6)'
          }}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent-orange)' }}>
                Параметры составления отчёта
              </h3>
              <button onClick={() => setIsModalOpen(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                  Установите период формирования отчёта:
                </label>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>С:</span>
                  <input
                    type="date"
                    value={periodFrom}
                    onChange={e => setPeriodFrom(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>По:</span>
                  <input
                    type="date"
                    value={periodTo}
                    onChange={e => setPeriodTo(e.target.value)}
                    style={{ flex: 1 }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                  Какие сведения включить в отчёт:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, backgroundColor: 'var(--bg-tertiary)', padding: 12, borderRadius: 6 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.requestDate} onChange={e => setIncludeFields({ ...includeFields, requestDate: e.target.checked })} />
                    Дата заявки
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.fio} onChange={e => setIncludeFields({ ...includeFields, fio: e.target.checked })} />
                    ФИО пропавшего
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.birthDate} onChange={e => setIncludeFields({ ...includeFields, birthDate: e.target.checked })} />
                    Дата рождения
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.age} onChange={e => setIncludeFields({ ...includeFields, age: e.target.checked })} />
                    Возраст
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.gender} onChange={e => setIncludeFields({ ...includeFields, gender: e.target.checked })} />
                    Пол
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.missingDate} onChange={e => setIncludeFields({ ...includeFields, missingDate: e.target.checked })} />
                    Дата и время пропажи
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.missingAddress} onChange={e => setIncludeFields({ ...includeFields, missingAddress: e.target.checked })} />
                    Место пропажи
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.registrationAddress} onChange={e => setIncludeFields({ ...includeFields, registrationAddress: e.target.checked })} />
                    Адрес регистрации
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.actualAddress} onChange={e => setIncludeFields({ ...includeFields, actualAddress: e.target.checked })} />
                    Фактический адрес
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.foundCoords} onChange={e => setIncludeFields({ ...includeFields, foundCoords: e.target.checked })} />
                    Координаты обнаружения
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.healthAndFeatures} onChange={e => setIncludeFields({ ...includeFields, healthAndFeatures: e.target.checked })} />
                    Приметы и состояние
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.circumstances} onChange={e => setIncludeFields({ ...includeFields, circumstances: e.target.checked })} />
                    Обстоятельства пропажи
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.calls} onChange={e => setIncludeFields({ ...includeFields, calls: e.target.checked })} />
                    Прозвоны
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.testimonies} onChange={e => setIncludeFields({ ...includeFields, testimonies: e.target.checked })} />
                    Свидетельства
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.tracksStats} onChange={e => setIncludeFields({ ...includeFields, tracksStats: e.target.checked })} />
                    Треки групп и километраж
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={includeFields.mapScreenshot} onChange={e => setIncludeFields({ ...includeFields, mapScreenshot: e.target.checked })} />
                    Скриншот карты
                  </label>
                </div>
              </div>

              {includeFields.calls && (search.calls || []).length > 0 && (
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Выберите звонки для включения:</span>
                  <div style={{ maxHeight: 90, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 4, padding: 6, marginTop: 4 }}>
                    {(search.calls || []).map(c => (
                      <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, cursor: 'pointer', padding: '2px 0' }}>
                        <input
                          type="checkbox"
                          checked={selectedCallIds.includes(c.id)}
                          onChange={e => {
                            if (e.target.checked) setSelectedCallIds([...selectedCallIds, c.id]);
                            else setSelectedCallIds(selectedCallIds.filter(x => x !== c.id));
                          }}
                        />
                        {c.dateTime} — {c.targetName} ({c.phone})
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {includeFields.testimonies && (search.testimonies || []).length > 0 && (
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Выберите свидетельства:</span>
                  <div style={{ maxHeight: 90, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 4, padding: 6, marginTop: 4 }}>
                    {(search.testimonies || []).map(t => (
                      <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, cursor: 'pointer', padding: '2px 0' }}>
                        <input
                          type="checkbox"
                          checked={selectedTestimonyIds.includes(t.id)}
                          onChange={e => {
                            if (e.target.checked) setSelectedTestimonyIds([...selectedTestimonyIds, t.id]);
                            else setSelectedTestimonyIds(selectedTestimonyIds.filter(x => x !== t.id));
                          }}
                        />
                        {t.dateTime} — {t.fio} ({t.address || t.coords})
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setIsModalOpen(false)}>Отмена</button>
              <button className="primary" onClick={handleGenerateReport} disabled={isTakingScreenshot}>
                {isTakingScreenshot ? 'Формирование...' : 'Сформировать отчёт'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
