import { invoke } from '@tauri-apps/api/core';
import { SearchItem } from '../types';

const STORAGE_KEY = 'liza_searches_local_fallback_v1';

export async function fetchAllSearches(): Promise<SearchItem[]> {
  try {
    const records = await invoke<any[]>('load_searches_from_db');
    if (records && records.length > 0) {
      return records.map(r => JSON.parse(r.payload));
    }
  } catch (err) {
    console.warn('Tauri DB load error, using localStorage fallback:', err);
  }

  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return [];
}

// Очередь дебаунса для исключения лагов при печати текста
let saveTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingSaveItem: SearchItem | null = null;

async function executeSave(item: SearchItem): Promise<void> {
  const payload = JSON.stringify(item);
  try {
    await invoke('save_search_to_db', {
      record: {
        id: item.id,
        name: item.name,
        status: item.status,
        updated_at: item.updated_at,
        payload
      }
    });
  } catch (err) {
    console.warn('Tauri DB save error, writing to localStorage fallback:', err);
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list: SearchItem[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex(s => s.id === item.id);
    if (idx >= 0) {
      list[idx] = item;
    } else {
      list.unshift(item);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch (e) {
    console.warn('LocalStorage save error:', e);
  }
}

export async function persistSearch(item: SearchItem, immediate = false): Promise<void> {
  pendingSaveItem = item;

  if (immediate) {
    if (saveTimeout) {
      clearTimeout(saveTimeout);
      saveTimeout = null;
    }
    await executeSave(item);
    pendingSaveItem = null;
    return;
  }

  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }

  saveTimeout = setTimeout(() => {
    if (pendingSaveItem) {
      executeSave(pendingSaveItem);
      pendingSaveItem = null;
    }
    saveTimeout = null;
  }, 600);
}

// Гарантированный сброс буфера перед выходом
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (pendingSaveItem) {
      executeSave(pendingSaveItem);
      pendingSaveItem = null;
    }
  });
}

export async function removeSearch(id: string): Promise<void> {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  pendingSaveItem = null;

  try {
    await invoke('delete_search_from_db', { id });
  } catch (err) {
    console.warn('Tauri DB delete error:', err);
  }

  const list = (await fetchAllSearches()).filter(s => s.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}