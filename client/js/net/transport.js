import { EVENT_TYPES } from '../protocol/events.js';

const BACKOFF = [600, 1200, 2400, 4000, 5000];

export class Transport {
  constructor(api, handlers = {}) {
    this.api = api;
    this.handlers = handlers;
    this.running = false;
    this.paused = false;
    this.replaced = false;
    this.mode = 'sse';
    this.es = null;
    this.lastEventId = 0;
    this.lastMessageAt = 0;
    this.failures = 0;
    this.reconnectTimer = null;
    this.watchdog = null;
    this.polling = false;
    this.pollGeneration = 0;
    this.debugLines = [];
  }

  start(after = 0) {
    if (this.running) return;
    this.running = true;
    this.replaced = false;
    this.paused = false;
    this.lastEventId = Number(after) || 0;
    this.failures = 0;
    this.lastMessageAt = Date.now();
    this.log(`transport start after=${this.lastEventId}`);
    this.connect();
    this.watchdog = setInterval(() => this.checkWatchdog(), 5000);
  }

  stop() {
    this.running = false;
    this.pollGeneration += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.es) {
      try {
        this.es.close();
      } catch {
        /* ignore */
      }
      this.es = null;
    }
    this.setStatus('offline');
  }

  log(message) {
    const line = `${new Date().toLocaleTimeString('zh-CN', { hour12: false })}  ${message}`;
    this.debugLines.push(line);
    if (this.debugLines.length > 120) this.debugLines.shift();
    this.handlers.onLog?.(this.debugLines);
  }

  setStatus(state, detail = '') {
    this.handlers.onConnection?.({ state, mode: this.mode, detail });
  }

  async connect() {
    if (!this.running || this.replaced || this.paused) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.setStatus(this.lastEventId > 0 ? 'reconnecting' : 'connecting');

    if (typeof EventSource === 'undefined') {
      this.startPolling('EventSource 不可用');
      return;
    }

    let ticket;
    try {
      ticket = await this.api.streamTicket();
    } catch (error) {
      if (!this.running) return;
      this.log(`ticket failed: ${error.code || error.message}`);
      this.scheduleReconnect(error);
      return;
    }
    if (!this.running || this.paused) return;

    const url = `/api/events?ticket=${encodeURIComponent(ticket)}&after=${encodeURIComponent(this.lastEventId)}`;
    const es = new EventSource(url);
    this.es = es;
    this.mode = 'sse';

    es.onopen = () => {
      if (this.es !== es) return;
      this.failures = 0;
      this.lastMessageAt = Date.now();
      this.log('sse open');
      this.setStatus('online');
    };

    for (const type of EVENT_TYPES) {
      es.addEventListener(type, (event) => {
        if (this.es !== es) return;
        this.handleSseEvent(type, event);
      });
    }

    es.onerror = () => {
      if (this.es !== es) return;
      this.log('sse error');
      try {
        es.close();
      } catch {
        /* ignore */
      }
      this.es = null;
      if (this.replaced) return;
      this.scheduleReconnect();
    };
  }

  handleSseEvent(type, event) {
    if (event.lastEventId) {
      const id = Number(event.lastEventId);
      if (Number.isFinite(id)) this.lastEventId = id;
    }
    this.lastMessageAt = Date.now();
    let data = {};
    try {
      data = event.data ? JSON.parse(event.data) : {};
    } catch {
      this.log(`bad event json ${type}`);
      return;
    }
    this.log(`sse <- ${type}${event.lastEventId ? ` #${event.lastEventId}` : ''}`);
    if (type === 'session.replaced') {
      this.replaced = true;
      this.stop();
      this.handlers.onFatal?.({ reason: 'replaced' });
      return;
    }
    if (type === 'hb' || type === 'ready') {
      this.handlers.onServerTime?.(data.serverNow);
      return;
    }
    try {
      this.handlers.onEvent?.(type, data, this.lastEventId);
    } catch (error) {
      console.error('[transport] event handler', type, error);
    }
  }

  scheduleReconnect(error = null) {
    if (!this.running || this.replaced || this.paused) return;
    this.failures += 1;
    if (error?.status === 401) {
      this.handlers.onFatal?.({ reason: 'unauthorized' });
      return;
    }
    this.log(`reconnect #${this.failures}`);
    this.setStatus('reconnecting', error?.message || '');

    if (this.failures >= 2 && this.mode !== 'poll') {
      this.startPolling('SSE 连续失败');
      return;
    }
    const delay = BACKOFF[Math.min(BACKOFF.length - 1, this.failures - 1)];
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  startPolling(reason = '') {
    if (!this.running || this.replaced) return;
    if (this.polling) return;
    this.log(`switch to long-poll: ${reason}`);
    if (this.es) {
      try {
        this.es.close();
      } catch {
        /* ignore */
      }
      this.es = null;
    }
    this.mode = 'poll';
    this.polling = true;
    const generation = ++this.pollGeneration;
    this.setStatus('online', 'poll');
    this.pollLoop(generation);
  }

  async pollLoop(generation) {
    while (this.running && !this.replaced && generation === this.pollGeneration) {
      if (this.paused) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      try {
        const payload = await this.api.poll(this.lastEventId);
        this.lastMessageAt = Date.now();
        if (payload.resync) {
          this.log('poll resync');
          if (Number.isFinite(payload.lastEventId)) this.lastEventId = payload.lastEventId;
          this.handlers.onResync?.(payload.state);
          this.setStatus('online', 'poll');
          continue;
        }
        const events = Array.isArray(payload.events) ? payload.events : [];
        if (Number.isFinite(payload.lastEventId)) this.lastEventId = payload.lastEventId;
        for (const event of events) {
          if (Number.isFinite(event.id)) this.lastEventId = event.id;
          this.log(`poll <- ${event.type}${event.id ? ` #${event.id}` : ''}`);
          if (event.type === 'session.replaced') {
            this.replaced = true;
            this.stop();
            this.handlers.onFatal?.({ reason: 'replaced' });
            return;
          }
          if (event.type === 'hb' || event.type === 'ready') continue;
          try {
            this.handlers.onEvent?.(event.type, event.data, this.lastEventId);
          } catch (error) {
            console.error('[transport] poll handler', event.type, error);
          }
        }
        if (events.length === 0) {
          this.setStatus('online', 'poll');
        }
      } catch (error) {
        if (!this.running) return;
        if (error.status === 401) {
          this.handlers.onFatal?.({ reason: 'unauthorized' });
          return;
        }
        this.log(`poll error: ${error.code || error.message}`);
        this.setStatus('reconnecting', 'poll');
        await new Promise((resolve) => setTimeout(resolve, 1400));
      }
    }
  }

  checkWatchdog() {
    if (!this.running || this.replaced || this.paused) return;
    const silent = Date.now() - this.lastMessageAt;
    if (this.mode === 'sse' && silent > 25_000) {
      this.log(`watchdog silent ${silent}ms`);
      if (this.es) {
        try {
          this.es.close();
        } catch {
          /* ignore */
        }
        this.es = null;
      }
      this.scheduleReconnect();
    } else if (this.mode === 'poll' && silent > 50_000) {
      this.log(`poll watchdog silent ${silent}ms`);
      this.setStatus('reconnecting', 'poll');
    }
  }

  simulateDrop(durationMs = 5000) {
    if (!this.running || this.replaced) return;
    this.paused = true;
    this.log('simulated drop');
    if (this.es) {
      try {
        this.es.close();
      } catch {
        /* ignore */
      }
      this.es = null;
    }
    this.setStatus('reconnecting', 'manual');
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (!this.running || this.replaced) return;
      this.paused = false;
      this.failures = 0;
      this.log('simulated restore');
      if (this.mode === 'poll') {
        this.polling = false;
        this.startPolling('manual');
      } else {
        this.connect();
      }
    }, durationMs);
  }

  forceReconnect() {
    if (!this.running || this.replaced) return;
    this.paused = false;
    this.failures = 0;
    this.log('force reconnect');
    if (this.es) {
      try {
        this.es.close();
      } catch {
        /* ignore */
      }
      this.es = null;
    }
    if (this.mode === 'poll') {
      this.polling = false;
      this.startPolling('manual');
    } else {
      this.connect();
    }
  }
}
