export const CLIENT_VERSION = '1.3.1';
export const SUPPORTED_LEVEL = 'L3';

export const STORAGE = Object.freeze({
  token: 'gomoku.token',
  nickname: 'gomoku.nickname',
  settings: 'gomoku.settings',
  lastRecord: 'gomoku.lastRecord',
  lastRoom: 'gomoku.lastRoom',
});

export const DEFAULT_SETTINGS = Object.freeze({
  skin: 'wood',
  sound: true,
  volume: 0.55,
  coords: true,
  moveNumbers: false,
  animations: true,
  forbiddenHints: true,
  debug: false,
});

export const SKIN_OPTIONS = Object.freeze([
  { id: 'wood', label: '檀木' },
  { id: 'paper', label: '素白' },
  { id: 'ink', label: '墨玉' },
]);

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE.settings);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if (!SKIN_OPTIONS.some((skin) => skin.id === merged.skin)) merged.skin = DEFAULT_SETTINGS.skin;
    merged.volume = Math.min(1, Math.max(0, Number(merged.volume) || 0));
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE.settings, JSON.stringify(settings));
  } catch {
    /* storage may be disabled */
  }
}

export function loadNickname() {
  try {
    const value = localStorage.getItem(STORAGE.nickname) || '';
    return value.trim().slice(0, 24);
  } catch {
    return '';
  }
}

export function saveNickname(nickname) {
  try {
    localStorage.setItem(STORAGE.nickname, nickname);
  } catch {
    /* ignore */
  }
}

export function getToken() {
  try {
    return sessionStorage.getItem(STORAGE.token) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    sessionStorage.setItem(STORAGE.token, token);
  } catch {
    /* ignore */
  }
}

export function clearToken() {
  try {
    sessionStorage.removeItem(STORAGE.token);
  } catch {
    /* ignore */
  }
}

export function loadLastRecord() {
  try {
    const raw = localStorage.getItem(STORAGE.lastRecord);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.moves) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLastRecord(record) {
  try {
    localStorage.setItem(STORAGE.lastRecord, JSON.stringify(record));
  } catch {
    /* ignore */
  }
}
