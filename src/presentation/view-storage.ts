export function readView(store: 'localStorage' | 'sessionStorage', key: string) {
  try { return window[store].getItem(key); } catch { return null; }
}

export function saveView(store: 'localStorage' | 'sessionStorage', key: string, value: string | null) {
  try {
    if (value === null) window[store].removeItem(key);
    else window[store].setItem(key, value);
  } catch { /* Study data is independently persisted in IndexedDB. */ }
}
