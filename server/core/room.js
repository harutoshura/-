import { CHAT_HISTORY_LIMIT, getTimeControl } from '../../shared/constants.js';

export class Room {
  constructor({ id, name, kind, timeControlId }) {
    this.id = id;
    this.name = name;
    this.kind = kind; // 'private' | 'match' | 'practice'
    this.timeControlId = timeControlId;
    this.seats = { black: null, white: null };
    this.game = null;
    this.status = 'waiting'; // waiting | playing | ended
    this.chat = [];
    this.chatSeq = 0;
    this.createdAt = Date.now();
    this.lastActivity = Date.now();
  }

  get timeControl() {
    return getTimeControl(this.timeControlId);
  }

  seatOfSession(sessionId) {
    if (this.seats.black?.sessionId === sessionId) return 'black';
    if (this.seats.white?.sessionId === sessionId) return 'white';
    return null;
  }

  humanSessionIds() {
    return [this.seats.black, this.seats.white].filter((seat) => seat && !seat.isBot && seat.sessionId).map((seat) => seat.sessionId);
  }

  isWaiting() {
    return this.status === 'waiting' && !this.game;
  }

  isListed() {
    return this.kind === 'private';
  }

  addChat(entry) {
    const message = {
      id: `c${++this.chatSeq}`,
      at: Date.now(),
      role: entry.role || 'system',
      color: entry.color || null,
      nickname: entry.nickname || '系统',
      text: String(entry.text ?? ''),
    };
    this.chat.push(message);
    if (this.chat.length > CHAT_HISTORY_LIMIT) this.chat.splice(0, this.chat.length - CHAT_HISTORY_LIMIT);
    this.lastActivity = Date.now();
    return message;
  }

  seatSnapshot(seat, app) {
    if (!seat) return null;
    return {
      nickname: seat.nickname,
      isBot: Boolean(seat.isBot),
      online: seat.isBot ? true : app.isSessionOnline(seat.sessionId),
      difficulty: seat.difficulty || null,
    };
  }

  snapshot(app, viewerId = null) {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      status: this.status,
      timeControl: this.timeControl,
      players: {
        black: this.seatSnapshot(this.seats.black, app),
        white: this.seatSnapshot(this.seats.white, app),
      },
      myColor: viewerId ? this.seatOfSession(viewerId) : null,
      gameId: this.game?.id || null,
      spectatorCount: this.game?.spectators.size || 0,
      chat: this.chat.slice(),
      createdAt: this.createdAt,
    };
  }

  listSnapshot(app) {
    return {
      id: this.id,
      name: this.name,
      host: this.seats.black ? { nickname: this.seats.black.nickname } : null,
      guest: this.seats.white ? { nickname: this.seats.white.nickname } : null,
      timeControl: this.timeControl,
      status: this.status,
      spectatorCount: this.game?.spectators.size || 0,
      createdAt: this.createdAt,
    };
  }
}
