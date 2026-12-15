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

// Отдельная очередь дебаунса для каждой карточки (ключ — id)
const saveTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
const pendingItems = new Map<string, SearchItem>();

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
  const existingTimer = saveTimeouts.get(item.id);
  if (existingTimer) {
    clearTimeout(existingTimer);
    saveTimeouts.delete(item.id);
  }

  if (immediate) {
    pendingItems.delete(item.id);
    await executeSave(item);
    return;
  }

  pendingItems.set(item.id, item);

  const timer = setTimeout(() => {
    const pending = pendingItems.get(item.id);
    pendingItems.delete(item.id);
    saveTimeouts.delete(item.id);
    if (pending) {
      executeSave(pending);
    }
  }, 600);
  saveTimeouts.set(item.id, timer);
}

// Гарантированный сброс буфера перед выходом
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    saveTimeouts.forEach(t => clearTimeout(t));
    saveTimeouts.clear();
    pendingItems.forEach(item => {
      executeSave(item);
    });
    pendingItems.clear();
  });
}

export async function removeSearch(id: string): Promise<void> {
  const timer = saveTimeouts.get(id);
  if (timer) {
    clearTimeout(timer);
    saveTimeouts.delete(id);
  }
  pendingItems.delete(id);

  try {
    await invoke('delete_search_from_db', { id });
  } catch (err) {
    console.warn('Tauri DB delete error:', err);
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list: SearchItem[] = raw ? JSON.parse(raw) : [];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.filter(s => s.id !== id)));
  } catch (e) {
    console.warn('LocalStorage delete error:', e);
  }
}