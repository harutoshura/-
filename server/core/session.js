import crypto from 'node:crypto';

import { EVENT_RING_LIMIT } from '../../shared/constants.js';

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomId(bytes = 9) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export class Session {
  constructor({ nickname, clientVersion = '1.3.1' }) {
    this.id = randomId(9);
    this.token = randomToken(24);
    this.nickname = nickname;
    this.clientVersion = clientVersion;
    this.level = 'L3';
    this.createdAt = Date.now();
    this.lastSeen = Date.now();
    this.online = false;

    this.stream = null;
    this.streamClosed = false;
    this.eventId = 0;
    this.events = [];
    this.waiters = new Set();

    this.roomId = null;
    this.gameId = null;
    this.spectatingGameId = null;
    this.queue = null;

    this.offlineAt = null;
    this.graceEndsAt = null;
    this.graceTimer = null;
    this.lastCleanupAt = Date.now();

    this.cmdTimes = [];
    this.chatTimes = [];

    this.onStreamBroken = null;
  }

  get firstEventId() {
    return this.events.length > 0 ? this.events[0].id : this.eventId + 1;
  }

  pushEvent(type, data) {
    const event = { id: this.eventId + 1, type, data, ts: Date.now() };
    this.eventId = event.id;
    this.events.push(event);
    if (this.events.length > EVENT_RING_LIMIT) {
      this.events.splice(0, this.events.length - EVENT_RING_LIMIT);
    }
    if (this.stream) {
      try {
        writeSse(this.stream, event);
      } catch {
        const broken = this.stream;
        this.stream = null;
        this.streamClosed = true;
        if (broken) {
          try {
            broken.end();
          } catch {
            /* ignore */
          }
        }
        this.onStreamBroken?.(this);
      }
    }
    return event;
  }

  eventsAfter(after) {
    if (!Number.isFinite(after) || after < 0) return null;
    if (after < this.firstEventId - 1) return null;
    if (after >= this.eventId) return [];
    return this.events.filter((event) => event.id > after);
  }

  setStream(res) {
    if (this.stream && this.stream !== res) {
      try {
        writeSse(this.stream, { type: 'session.replaced', data: {}, id: null });
      } catch {
        /* old stream may already be gone */
      }
      try {
        this.stream.end();
      } catch {
        /* ignore */
      }
    }
    this.stream = res;
    this.streamClosed = false;
  }

  clearStream(res = null) {
    if (res && this.stream !== res) return false;
    this.stream = null;
    this.streamClosed = true;
    return true;
  }

  writeSseEvent(type, data, id = null) {
    if (!this.stream) return false;
    try {
      writeSse(this.stream, { type, data, id });
      return true;
    } catch {
      this.stream = null;
      this.streamClosed = true;
      this.onStreamBroken?.(this);
      return false;
    }
  }

  writeHeartbeat(now) {
    return this.writeSseEvent('hb', { serverNow: now }, null);
  }
}

export function writeSse(res, event) {
  let payload = '';
  if (event.id !== null && event.id !== undefined) payload += `id: ${event.id}\n`;
  payload += `event: ${event.type}\n`;
  payload += `data: ${JSON.stringify(event.data ?? {})}\n\n`;
  res.write(payload);
}
