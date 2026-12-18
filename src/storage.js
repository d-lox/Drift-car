// Safe persistent storage helpers (localStorage with an in-memory fallback so
// the game still works in private mode or in headless tests).

const memory = new Map();

function backend() {
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = '__apexgp_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch {
    /* fall through to memory */
  }
  return null;
}

export function loadJSON(key, fallback) {
  const store = backend();
  try {
    const raw = store ? store.getItem(key) : memory.get(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function saveJSON(key, value) {
  const text = JSON.stringify(value);
  const store = backend();
  try {
    if (store) store.setItem(key, text);
    else memory.set(key, text);
    return true;
  } catch {
    memory.set(key, text);
    return false;
  }
}
