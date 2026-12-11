import { CLIENT_VERSION, clearToken, getToken, setToken } from '../config.js';

export class ApiError extends Error {
  constructor(code, message, status = 0) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

function newCmdId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export class Api {
  constructor() {
    this.token = getToken();
  }

  setToken(token) {
    this.token = token || '';
    setToken(this.token);
  }

  clearToken() {
    this.token = '';
    clearToken();
  }

  async request(path, { method = 'GET', body = null, auth = true, timeout = 15_000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const headers = {};
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;

    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        body: body === null ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      throw new ApiError('NETWORK', error.name === 'AbortError' ? '请求超时' : '网络连接失败');
    }
    clearTimeout(timer);

    let payload = {};
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }

    if (!response.ok || payload.ok === false) {
      const code = payload?.error?.code || `HTTP_${response.status}`;
      const message = payload?.error?.message || response.statusText || '请求失败';
      if (response.status === 401) this.clearToken();
      throw new ApiError(code, message, response.status);
    }
    return payload;
  }

  async hello(nickname) {
    const payload = await this.request('/api/hello', {
      method: 'POST',
      auth: false,
      body: { nickname, clientVersion: CLIENT_VERSION, supportedLevel: 'L3' },
    });
    if (payload.token) this.setToken(payload.token);
    return payload;
  }

  async resume() {
    if (!this.token) return null;
    try {
      const payload = await this.request('/api/session', { timeout: 10_000 });
      return payload.state || null;
    } catch (error) {
      if (error.status === 401) {
        this.clearToken();
        return null;
      }
      throw error;
    }
  }

  async ping() {
    return this.request('/api/ping', { method: 'POST', timeout: 10_000 });
  }

  async command(type, data = {}) {
    const payload = await this.request('/api/command', {
      method: 'POST',
      body: { cmdId: newCmdId(), type, data },
      timeout: 15_000,
    });
    return payload.result;
  }

  async streamTicket() {
    const payload = await this.request('/api/stream-ticket', { method: 'POST', timeout: 10_000 });
    return payload.ticket;
  }

  async poll(after) {
    return this.request(`/api/poll?after=${encodeURIComponent(after)}`, { timeout: 35_000 });
  }

  async record(gameId) {
    const payload = await this.request(`/api/record/${encodeURIComponent(gameId)}`, { timeout: 10_000 });
    return payload.record;
  }
}
