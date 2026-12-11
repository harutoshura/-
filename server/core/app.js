import {
  CHAT_MAX_LENGTH,
  DEFAULT_TIME_CONTROL,
  HEARTBEAT_MS,
  PRESENCE_TIMEOUT_MS,
  RECONNECT_GRACE_MS,
  RESULT_REASON,
  getDifficulty,
  getTimeControl,
} from '../../shared/constants.js';
import {
  MAX_CHAT_PER_10S,
  MAX_COMMANDS_PER_10S,
  MIN_CHAT_GAP_MS,
  NICKNAME_MAX,
  POLL_WAIT_MS,
  PRESENCE_CHECK_MS,
  ROOM_IDLE_CLEANUP_MS,
  ROOM_NAME_MAX,
  SERVER_VERSION,
  SESSION_CLEANUP_MS,
  SSE_RETRY_MS,
  STARTED_AT,
  STREAM_TICKET_TTL_MS,
  TICK_MS,
} from '../config.js';
import { AppError } from '../errors.js';
import { Room } from './room.js';
import { Game } from './game.js';
import { Session, randomId, randomToken, writeSse } from './session.js';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function cleanText(value, maxLength) {
  return Array.from(
    String(value ?? '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim(),
  )
    .slice(0, maxLength)
    .join('');
}

function randomRoomId() {
  let id = '';
  for (let i = 0; i < 6; i += 1) id += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  return id;
}

export class App {
  constructor() {
    this.sessions = new Map();
    this.tokens = new Map();
    this.rooms = new Map();
    this.games = new Map();
    this.records = new Map();
    this.tickets = new Map();
    this.queue = [];
    this.startedAt = STARTED_AT;
    this.timers = [];
    this.lobbyTimer = null;
    this.lobbyDirty = false;
    this.heartbeatSeq = 0;
  }

  start() {
    this.timers.push(setInterval(() => this.tick(), TICK_MS));
    this.timers.push(setInterval(() => this.presenceTick(), PRESENCE_CHECK_MS));
    this.timers.push(setInterval(() => this.heartbeatTick(), HEARTBEAT_MS));
    this.timers.push(setInterval(() => this.cleanupTick(), 60_000));
    for (const timer of this.timers) timer.unref?.();
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    if (this.lobbyTimer) clearTimeout(this.lobbyTimer);
    this.lobbyTimer = null;
    for (const session of this.sessions.values()) {
      if (session.graceTimer) clearTimeout(session.graceTimer);
      session.graceTimer = null;
      if (session.stream) {
        try {
          session.stream.end();
        } catch {
          /* ignore */
        }
        session.stream = null;
      }
    }
    for (const game of this.games.values()) game.destroy();
  }

  // ---------------------------------------------------------------------
  // sessions & auth
  // ---------------------------------------------------------------------

  createSession({ nickname, clientVersion }) {
    let safeNickname = cleanText(nickname, NICKNAME_MAX);
    if (!safeNickname) safeNickname = `棋友${Math.floor(1000 + Math.random() * 9000)}`;
    const session = new Session({ nickname: safeNickname, clientVersion });
    session.online = true;
    session.lastSeen = Date.now();
    session.onStreamBroken = () => {
      session.lastSeen = Date.now();
    };
    this.sessions.set(session.id, session);
    this.tokens.set(session.token, session.id);
    return session;
  }

  authenticate(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;
    const sessionId = this.tokens.get(token);
    if (!sessionId) return null;
    const session = this.sessions.get(sessionId);
    if (!session) {
      this.tokens.delete(token);
      return null;
    }
    this.touch(session);
    return session;
  }

  touch(session) {
    session.lastSeen = Date.now();
    if (!session.online) {
      session.online = true;
      session.offlineAt = null;
      if (session.graceTimer) clearTimeout(session.graceTimer);
      session.graceTimer = null;
      session.graceEndsAt = null;
      this.onSessionOnline(session);
    }
  }

  isSessionOnline(sessionId) {
    const session = this.sessions.get(sessionId);
    return Boolean(session && session.online);
  }

  issueTicket(session) {
    const now = Date.now();
    for (const [ticket, entry] of this.tickets) {
      if (entry.expiresAt <= now) this.tickets.delete(ticket);
    }
    const ticket = randomToken(18);
    this.tickets.set(ticket, { sessionId: session.id, expiresAt: now + STREAM_TICKET_TTL_MS });
    return { ticket, expiresAt: now + STREAM_TICKET_TTL_MS };
  }

  sessionByTicket(ticket) {
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.tickets.delete(ticket);
      return null;
    }
    const session = this.sessions.get(entry.sessionId);
    if (!session) {
      this.tickets.delete(ticket);
      return null;
    }
    this.touch(session);
    return session;
  }

  // ---------------------------------------------------------------------
  // snapshots
  // ---------------------------------------------------------------------

  serverInfo() {
    return {
      version: SERVER_VERSION,
      now: Date.now(),
      heartbeatMs: HEARTBEAT_MS,
      reconnectGraceMs: RECONNECT_GRACE_MS,
      startedAt: this.startedAt,
    };
  }

  lobbySnapshot() {
    const rooms = [];
    for (const room of this.rooms.values()) {
      if (room.isListed() && room.isWaiting()) rooms.push(room.listSnapshot(this));
    }
    rooms.sort((a, b) => b.createdAt - a.createdAt);

    const games = [];
    for (const game of this.games.values()) {
      if (game.status !== 'playing' || game.isPractice) continue;
      games.push({
        id: game.id,
        roomId: game.roomId,
        players: {
          black: game.playerSeatSnapshot(game.players.black),
          white: game.playerSeatSnapshot(game.players.white),
        },
        seq: game.seq,
        timeControl: game.timeControl,
        spectatorCount: game.spectators.size,
        startedAt: game.startedAt,
      });
    }
    games.sort((a, b) => b.startedAt - a.startedAt);

    return {
      server: this.serverInfo(),
      online: Array.from(this.sessions.values()).filter((session) => session.online).length,
      queued: this.queue.length,
      queue: this.queue.length,
      rooms,
      games,
    };
  }

  roomSnapshot(room, viewerId) {
    return room ? room.snapshot(this, viewerId) : null;
  }

  gameSnapshot(game, viewerId, now = Date.now()) {
    return game ? game.snapshot(viewerId, now) : null;
  }

  queueState(session) {
    const position = session.queue ? this.queue.indexOf(session.id) + 1 : 0;
    return {
      queued: Boolean(session.queue),
      position,
      size: this.queue.length,
      timeControlId: session.queue?.timeControlId || null,
    };
  }

  sessionState(session) {
    const room = session.roomId ? this.rooms.get(session.roomId) : null;
    const game = session.gameId ? this.games.get(session.gameId) : null;
    const spectating = session.spectatingGameId ? this.games.get(session.spectatingGameId) : null;
    return {
      session: {
        id: session.id,
        nickname: session.nickname,
        level: session.level,
        online: session.online,
      },
      eventId: session.eventId,
      server: this.serverInfo(),
      lobby: this.lobbySnapshot(),
      queue: this.queueState(session),
      room: this.roomSnapshot(room, session.id),
      game: this.gameSnapshot(game, session.id),
      spectating: this.gameSnapshot(spectating, session.id),
    };
  }

  // ---------------------------------------------------------------------
  // event delivery
  // ---------------------------------------------------------------------

  emit(session, type, data) {
    if (!session) return;
    session.pushEvent(type, data);
    this.flushWaiters(session);
  }

  emitToColor(game, colorName, type, data) {
    const seat = game.seatOf(colorName);
    if (!seat || seat.isBot || !seat.sessionId) return;
    this.emit(this.sessions.get(seat.sessionId), type, data);
  }

  emitGame(game, type, data) {
    const sessionIds = new Set();
    if (game.players.black.sessionId) sessionIds.add(game.players.black.sessionId);
    if (game.players.white.sessionId) sessionIds.add(game.players.white.sessionId);
    for (const id of game.spectators) sessionIds.add(id);
    for (const id of sessionIds) this.emit(this.sessions.get(id), type, data);
  }

  emitGameSnapshot(game, type = 'game.state') {
    const now = Date.now();
    const sessionIds = new Set();
    if (game.players.black.sessionId) sessionIds.add(game.players.black.sessionId);
    if (game.players.white.sessionId) sessionIds.add(game.players.white.sessionId);
    for (const id of game.spectators) sessionIds.add(id);
    for (const id of sessionIds) {
      const session = this.sessions.get(id);
      if (!session) continue;
      this.emit(session, type, {
        game: game.snapshot(session.id, now),
        room: this.roomSnapshot(game.room, session.id),
      });
    }
  }

  emitSpectators(game, type, factory) {
    for (const id of game.spectators) {
      const session = this.sessions.get(id);
      if (session) this.emit(session, type, factory(session));
    }
  }

  emitRoomState(room) {
    if (!room) return;
    for (const id of room.humanSessionIds()) {
      const session = this.sessions.get(id);
      if (session) this.emit(session, 'room.state', { room: room.snapshot(this, id) });
    }
  }

  emitQueueState(session) {
    if (session) this.emit(session, 'queue.state', this.queueState(session));
  }

  broadcastLobby() {
    this.lobbyDirty = true;
    if (this.lobbyTimer) return;
    this.lobbyTimer = setTimeout(() => {
      this.lobbyTimer = null;
      if (!this.lobbyDirty) return;
      this.lobbyDirty = false;
      const lobby = this.lobbySnapshot();
      for (const session of this.sessions.values()) {
        this.emit(session, 'lobby.state', lobby);
      }
    }, 30);
    this.lobbyTimer.unref?.();
  }

  broadcastPresence(game, colorName) {
    const seat = game.seatOf(colorName);
    if (!seat) return;
    this.emitGame(game, 'presence.state', {
      color: colorName,
      nickname: seat.nickname,
      isBot: Boolean(seat.isBot),
      online: seat.isBot ? true : this.isSessionOnline(seat.sessionId),
      graceEndsAt: seat.isBot ? null : this.sessions.get(seat.sessionId)?.graceEndsAt || null,
    });
  }

  systemChat(room, text, role = 'system') {
    if (!room) return;
    const message = room.addChat({ role, nickname: role === 'system' ? '系统' : '系统', text });
    this.broadcastChat(room, message);
  }

  broadcastChat(room, message) {
    if (!room) return;
    const ids = new Set(room.humanSessionIds());
    if (room.game) for (const id of room.game.spectators) ids.add(id);
    for (const id of ids) this.emit(this.sessions.get(id), 'chat.message', { message });
  }

  // ---------------------------------------------------------------------
  // SSE / long poll
  // ---------------------------------------------------------------------

  attachSse(req, res, session, after) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    res.flushHeaders?.();
    req.socket?.setNoDelay?.(true);
    session.setStream(res);
    this.touch(session);

    res.write(`retry: ${SSE_RETRY_MS}\n\n`);

    if (!Number.isFinite(after)) {
      this.sendSessionState(session);
    } else {
      const events = session.eventsAfter(after);
      if (events === null) {
        this.sendSessionState(session);
      } else {
        for (const event of events) {
          try {
            writeSse(res, event);
          } catch {
            break;
          }
        }
      }
    }

    try {
      writeSse(res, { id: null, type: 'ready', data: { eventId: session.eventId, serverNow: Date.now() } });
    } catch {
      /* connection already gone */
    }

    const close = () => {
      session.clearStream(res);
      session.lastSeen = Date.now();
    };
    req.on('close', close);
    res.on('close', close);
    res.on('error', close);
  }

  sendSessionState(session) {
    this.emit(session, 'session.state', this.sessionState(session));
  }

  poll(session, after) {
    this.touch(session);
    const events = session.eventsAfter(after);
    if (events === null) {
      return Promise.resolve({
        resync: true,
        state: this.sessionState(session),
        serverNow: Date.now(),
        lastEventId: session.eventId,
      });
    }
    if (events.length > 0) {
      return Promise.resolve({ events, lastEventId: session.eventId, serverNow: Date.now() });
    }

    return new Promise((resolve) => {
      const waiter = { after, resolve, timer: null };
      waiter.timer = setTimeout(() => {
        session.waiters.delete(waiter);
        resolve({ events: [], lastEventId: session.eventId, serverNow: Date.now() });
      }, POLL_WAIT_MS);
      waiter.timer.unref?.();
      session.waiters.add(waiter);
    });
  }

  flushWaiters(session) {
    if (session.waiters.size === 0) return;
    for (const waiter of Array.from(session.waiters)) {
      const events = session.eventsAfter(waiter.after);
      if (events === null) {
        session.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve({
          resync: true,
          state: this.sessionState(session),
          serverNow: Date.now(),
          lastEventId: session.eventId,
        });
        continue;
      }
      if (events.length > 0) {
        session.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve({ events, lastEventId: session.eventId, serverNow: Date.now() });
      }
    }
  }

  // ---------------------------------------------------------------------
  // presence / reconnect
  // ---------------------------------------------------------------------

  onSessionOnline(session) {
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      const color = game?.seatOfSession(session.id);
      if (game && color) {
        this.broadcastPresence(game, color);
        if (game.status === 'playing') this.systemChat(game.room, `${session.nickname} 已重新连接`, 'system');
      }
    }
    this.broadcastLobby();
  }

  onSessionOffline(session) {
    this.removeFromQueue(session);
    if (session.spectatingGameId) {
      const game = this.games.get(session.spectatingGameId);
      if (game) game.removeSpectator(session.id);
      session.spectatingGameId = null;
    }

    if (session.roomId) {
      const room = this.rooms.get(session.roomId);
      if (room && room.isWaiting()) this.closeRoom(room, '房主已离线');
    }

    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && game.status === 'playing') {
        const color = game.seatOfSession(session.id);
        if (color) {
          this.startGrace(session);
          this.broadcastPresence(game, color);
          this.systemChat(game.room, `${session.nickname} 掉线了，等待重连（${Math.round(RECONNECT_GRACE_MS / 1000)} 秒）`, 'system');
        }
      }
    }
    this.broadcastLobby();
  }

  startGrace(session) {
    if (session.graceEndsAt) return;
    session.graceEndsAt = Date.now() + RECONNECT_GRACE_MS;
    session.graceTimer = setTimeout(() => {
      session.graceTimer = null;
      this.finalizeDisconnect(session);
    }, RECONNECT_GRACE_MS);
    session.graceTimer.unref?.();
  }

  finalizeDisconnect(session) {
    if (session.online) return;
    session.graceEndsAt = null;

    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && game.status === 'playing') {
        const color = game.seatOfSession(session.id);
        if (color) {
          const otherColor = color === 'black' ? 'white' : 'black';
          const otherSeat = game.seatOf(otherColor);
          const otherOnline = otherSeat.isBot || this.isSessionOnline(otherSeat.sessionId);
          if (otherOnline) {
            game.endGame(
              {
                winner: otherColor === 'black' ? 1 : 2,
                reason: RESULT_REASON.DISCONNECT,
              },
              Date.now(),
            );
            this.systemChat(game.room, `${session.nickname} 未能重连，对局结束`, 'system');
          } else {
            game.endGame({ winner: null, reason: RESULT_REASON.ABORTED }, Date.now());
          }
        }
      }
    }

    if (session.roomId) {
      const room = this.rooms.get(session.roomId);
      if (room && room.isWaiting()) {
        this.closeRoom(room, '房主已离开');
      }
    }
    this.broadcastLobby();
  }

  presenceTick() {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      if (session.stream) {
        session.online = true;
        session.lastSeen = now;
        continue;
      }
      if (session.online && now - session.lastSeen > PRESENCE_TIMEOUT_MS) {
        session.online = false;
        session.offlineAt = now;
        this.onSessionOffline(session);
      }
    }
  }

  heartbeatTick() {
    const now = Date.now();
    this.heartbeatSeq += 1;
    for (const session of this.sessions.values()) {
      if (!session.stream) continue;
      const ok = session.writeHeartbeat(now);
      if (!ok) {
        session.lastSeen = now;
        continue;
      }
    }
  }

  cleanupTick() {
    const now = Date.now();
    for (const session of Array.from(this.sessions.values())) {
      if (session.online) continue;
      if (session.gameId || session.roomId || session.spectatingGameId) continue;
      if (now - session.lastSeen > SESSION_CLEANUP_MS) {
        this.sessions.delete(session.id);
        this.tokens.delete(session.token);
      }
    }
    for (const room of Array.from(this.rooms.values())) {
      if (room.status === 'playing') continue;
      if (now - room.lastActivity > ROOM_IDLE_CLEANUP_MS) this.closeRoom(room, null);
    }
    for (const [id, game] of Array.from(this.games.entries())) {
      if (game.status === 'playing') continue;
      if (now - game.endedAt > ROOM_IDLE_CLEANUP_MS) this.games.delete(id);
    }
  }

  removeFromQueue(session) {
    if (!session.queue) return;
    session.queue = null;
    this.queue = this.queue.filter((id) => id !== session.id);
    this.emitQueueState(session);
    this.broadcastLobby();
  }

  // ---------------------------------------------------------------------
  // rooms / games lifecycle
  // ---------------------------------------------------------------------

  createRoom({ name, kind = 'private', timeControlId = DEFAULT_TIME_CONTROL }) {
    const tc = getTimeControl(timeControlId);
    let id = randomRoomId();
    while (this.rooms.has(id)) id = randomRoomId();
    const room = new Room({
      id,
      name: cleanText(name, ROOM_NAME_MAX) || '未命名房间',
      kind,
      timeControlId: tc.id,
    });
    this.rooms.set(id, room);
    return room;
  }

  closeRoom(room, reason = null) {
    if (!room) return;
    if (room.game && room.game.status === 'playing') return;
    for (const id of room.humanSessionIds()) {
      const session = this.sessions.get(id);
      if (session) {
        session.roomId = null;
        session.gameId = null;
        if (reason) this.emit(session, 'room.closed', { reason });
      }
    }
    if (room.game) {
      for (const id of room.game.spectators) {
        const session = this.sessions.get(id);
        if (session) session.spectatingGameId = null;
      }
      room.game.destroy();
      this.games.delete(room.game.id);
    }
    this.rooms.delete(room.id);
    this.broadcastLobby();
  }

  startGame(room, { black, white, isPractice = false }) {
    const game = new Game(this, {
      id: randomId(10),
      room,
      black,
      white,
      timeControl: room.timeControlId,
      isPractice,
    });
    room.game = game;
    room.status = 'playing';
    room.lastActivity = Date.now();
    this.games.set(game.id, game);

    for (const seat of [black, white]) {
      if (seat.isBot || !seat.sessionId) continue;
      const session = this.sessions.get(seat.sessionId);
      if (!session) continue;
      session.roomId = room.id;
      session.gameId = game.id;
      session.spectatingGameId = null;
      session.queue = null;
    }
    this.queue = this.queue.filter((id) => {
      const session = this.sessions.get(id);
      return session?.queue && !session.gameId;
    });

    this.emitGameSnapshot(game, 'game.start');
    this.broadcastLobby();
    game.scheduleAI();
    return game;
  }

  onGameEnd(game, now) {
    this.records.set(game.id, game.record);
    game.room.status = 'ended';
    game.room.lastActivity = now;
    const sessionIds = new Set();
    if (game.players.black.sessionId) sessionIds.add(game.players.black.sessionId);
    if (game.players.white.sessionId) sessionIds.add(game.players.white.sessionId);
    for (const id of game.spectators) sessionIds.add(id);
    for (const id of sessionIds) {
      const session = this.sessions.get(id);
      if (!session) continue;
      this.emit(session, 'game.end', {
        game: game.snapshot(session.id, now),
        room: this.roomSnapshot(game.room, session.id),
        record: game.record,
      });
    }
    for (const seat of [game.players.black, game.players.white]) {
      if (seat.isBot || !seat.sessionId) continue;
      const session = this.sessions.get(seat.sessionId);
      if (session?.graceTimer) {
        clearTimeout(session.graceTimer);
        session.graceTimer = null;
        session.graceEndsAt = null;
      }
    }
    this.broadcastLobby();
  }

  rematch(game, now = Date.now()) {
    const room = game.room;
    if (!room || game.status !== 'ended') throw new AppError('INVALID_REQUEST', 400);
    if (!room.seats.black || !room.seats.white) throw new AppError('PEER_OFFLINE', 409);
    const oldBlack = game.players.black;
    const oldWhite = game.players.white;
    const black = oldWhite;
    const white = oldBlack;
    const spectators = new Set(game.spectators);
    game.destroy();
    this.games.delete(game.id);

    const next = new Game(this, {
      id: randomId(10),
      room,
      black,
      white,
      timeControl: room.timeControlId,
      isPractice: room.kind === 'practice',
    });
    next.spectators = spectators;
    room.game = next;
    room.seats = { black, white };
    room.status = 'playing';
    room.lastActivity = now;
    this.games.set(next.id, next);

    for (const seat of [black, white]) {
      if (seat.isBot || !seat.sessionId) continue;
      const session = this.sessions.get(seat.sessionId);
      if (!session) continue;
      session.gameId = next.id;
      session.roomId = room.id;
    }
    for (const id of spectators) {
      const session = this.sessions.get(id);
      if (session) session.spectatingGameId = next.id;
    }

    this.systemChat(room, '新的一局开始，黑白互换', 'system');
    this.emitGameSnapshot(next, 'game.start');
    this.broadcastLobby();
    next.scheduleAI();
    return next;
  }

  matchQueue() {
    const byControl = new Map();
    for (const id of this.queue) {
      const session = this.sessions.get(id);
      if (!session || !session.queue || session.gameId || session.roomId || !session.online) continue;
      const tc = session.queue.timeControlId;
      if (!byControl.has(tc)) byControl.set(tc, []);
      byControl.get(tc).push(session);
    }

    let matched = false;
    for (const [tc, sessions] of byControl) {
      while (sessions.length >= 2) {
        const first = sessions.shift();
        const second = sessions.shift();
        first.queue = null;
        second.queue = null;
        this.queue = this.queue.filter((id) => id !== first.id && id !== second.id);
        const room = this.createRoom({ name: '快速对局', kind: 'match', timeControlId: tc });
        const blackIsFirst = Math.random() < 0.5;
        const blackSeat = this.makeSeat(blackIsFirst ? first : second);
        const whiteSeat = this.makeSeat(blackIsFirst ? second : first);
        room.seats.black = blackSeat;
        room.seats.white = whiteSeat;
        this.startGame(room, { black: blackSeat, white: whiteSeat });
        this.emitQueueState(first);
        this.emitQueueState(second);
        matched = true;
      }
    }
    if (matched) this.broadcastLobby();
    return matched;
  }

  makeSeat(session, extra = {}) {
    return {
      sessionId: session.id,
      nickname: session.nickname,
      isBot: false,
      difficulty: null,
      ...extra,
    };
  }

  makeBotSeat(difficulty) {
    const meta = getDifficulty(difficulty);
    return {
      sessionId: null,
      nickname: `AI·${meta.label}`,
      isBot: true,
      difficulty: meta.id,
    };
  }

  // ---------------------------------------------------------------------
  // commands
  // ---------------------------------------------------------------------

  checkCommandRate(session) {
    const now = Date.now();
    session.cmdTimes = session.cmdTimes.filter((ts) => now - ts < 10_000);
    if (session.cmdTimes.length >= MAX_COMMANDS_PER_10S) throw new AppError('RATE_LIMITED', 429);
    session.cmdTimes.push(now);
  }

  checkChatRate(session) {
    const now = Date.now();
    session.chatTimes = session.chatTimes.filter((ts) => now - ts < 10_000);
    if (session.chatTimes.length >= MAX_CHAT_PER_10S) throw new AppError('RATE_LIMITED', 429);
    const last = session.chatTimes[session.chatTimes.length - 1] || 0;
    if (now - last < MIN_CHAT_GAP_MS) throw new AppError('RATE_LIMITED', 429);
    session.chatTimes.push(now);
  }

  handleCommand(session, type, data = {}) {
    this.checkCommandRate(session);
    const now = Date.now();

    switch (type) {
      case 'queue.join': {
        if (session.gameId || session.roomId) throw new AppError('INVALID_REQUEST', 409, '请先离开当前对局/房间');
        if (session.spectatingGameId) this.leaveSpectate(session);
        if (session.queue) throw new AppError('QUEUE_ALREADY', 409);
        const requested = data.timeControlId || DEFAULT_TIME_CONTROL;
        const tc = getTimeControl(requested);
        session.queue = { timeControlId: tc.id, joinedAt: now };
        this.queue.push(session.id);
        this.emitQueueState(session);
        const matched = this.matchQueue();
        this.broadcastLobby();
        return { queued: Boolean(session.queue), matched };
      }

      case 'queue.leave': {
        if (!session.queue) throw new AppError('NOT_IN_QUEUE', 400);
        this.removeFromQueue(session);
        return { queued: false };
      }

      case 'room.create': {
        if (session.gameId || session.roomId) throw new AppError('INVALID_REQUEST', 409, '请先离开当前对局/房间');
        if (session.spectatingGameId) this.leaveSpectate(session);
        if (session.queue) throw new AppError('QUEUE_ALREADY', 409, '请先取消匹配');
        const room = this.createRoom({
          name: data.name,
          kind: 'private',
          timeControlId: data.timeControlId || DEFAULT_TIME_CONTROL,
        });
        room.seats.black = this.makeSeat(session);
        session.roomId = room.id;
        this.emitRoomState(room);
        this.broadcastLobby();
        return { room: room.snapshot(this, session.id) };
      }

      case 'room.join': {
        if (session.gameId || session.roomId) throw new AppError('INVALID_REQUEST', 409, '你已经在房间中');
        if (session.spectatingGameId) this.leaveSpectate(session);
        if (session.queue) throw new AppError('QUEUE_ALREADY', 409, '请先取消匹配');
        const room = this.rooms.get(String(data.roomId || '').toUpperCase());
        if (!room) throw new AppError('ROOM_NOT_FOUND', 404);
        if (room.status !== 'waiting') throw new AppError('ROOM_STARTED', 409);
        if (room.seats.white) throw new AppError('ROOM_FULL', 409);
        const hostId = room.seats.black?.sessionId;
        if (!hostId || !this.isSessionOnline(hostId)) throw new AppError('ROOM_GONE', 409);
        const seat = this.makeSeat(session);
        room.seats.white = seat;
        session.roomId = room.id;
        this.startGame(room, { black: room.seats.black, white: seat });
        return { roomId: room.id, gameId: room.game.id };
      }

      case 'room.leave': {
        if (!session.roomId) throw new AppError('ROOM_NOT_FOUND', 404);
        const room = this.rooms.get(session.roomId);
        if (!room) {
          session.roomId = null;
          return { left: true };
        }
        if (room.status === 'playing' && room.game?.status === 'playing') {
          throw new AppError('GAME_IN_PROGRESS', 409);
        }
        if (room.status === 'ended') {
          const color = room.seatOfSession(session.id);
          if (color) room.seats[color] = null;
          session.roomId = null;
          session.gameId = null;
          this.emit(session, 'room.state', { room: null });
          this.emit(session, 'session.state', this.sessionState(session));
          if (!room.seats.black && !room.seats.white) this.closeRoom(room);
          else this.emitRoomState(room);
          this.broadcastLobby();
          return { left: true };
        }
        const wasHost = room.seats.black?.sessionId === session.id;
        session.roomId = null;
        session.gameId = null;
        if (wasHost || room.isWaiting()) {
          this.closeRoom(room, '房间已关闭');
        } else {
          room.seats.white = null;
          this.emitRoomState(room);
        }
        this.emit(session, 'room.state', { room: null });
        this.broadcastLobby();
        return { left: true };
      }

      case 'room.list': {
        const rooms = [];
        for (const room of this.rooms.values()) if (room.isListed() && room.isWaiting()) rooms.push(room.listSnapshot(this));
        return { rooms };
      }

      case 'practice.start': {
        if (session.gameId || session.roomId) throw new AppError('INVALID_REQUEST', 409, '请先离开当前对局/房间');
        if (session.spectatingGameId) this.leaveSpectate(session);
        if (session.queue) throw new AppError('QUEUE_ALREADY', 409, '请先取消匹配');
        const color = data.color === 'white' ? 'white' : 'black';
        const difficulty = getDifficulty(data.difficulty).id;
        const room = this.createRoom({
          name: '人机练习',
          kind: 'practice',
          timeControlId: data.timeControlId || DEFAULT_TIME_CONTROL,
        });
        const human = this.makeSeat(session);
        const bot = this.makeBotSeat(difficulty);
        room.seats.black = color === 'black' ? human : bot;
        room.seats.white = color === 'white' ? human : bot;
        session.roomId = room.id;
        const game = this.startGame(room, { black: room.seats.black, white: room.seats.white, isPractice: true });
        return { room: room.snapshot(this, session.id), game: game.snapshot(session.id, now) };
      }

      case 'spectate.list': {
        const games = [];
        for (const game of this.games.values()) {
          if (game.status !== 'playing' || game.isPractice) continue;
          games.push({
            id: game.id,
            roomId: game.roomId,
            players: {
              black: game.playerSeatSnapshot(game.players.black),
              white: game.playerSeatSnapshot(game.players.white),
            },
            seq: game.seq,
            timeControl: game.timeControl,
            spectatorCount: game.spectators.size,
            startedAt: game.startedAt,
          });
        }
        games.sort((a, b) => b.startedAt - a.startedAt);
        return { games };
      }

      case 'spectate.join': {
        if (session.gameId) throw new AppError('INVALID_REQUEST', 409, '对局中不能旁观');
        if (session.roomId) throw new AppError('INVALID_REQUEST', 409, '请在房间中等待或先退出房间');
        if (session.queue) throw new AppError('INVALID_REQUEST', 409, '请先取消匹配');
        const game = this.games.get(String(data.gameId || ''));
        if (!game || game.status !== 'playing') throw new AppError('SPECTATE_NOT_FOUND', 404);
        if (session.spectatingGameId === game.id) throw new AppError('ALREADY_SPECTATING', 409);
        if (session.spectatingGameId) this.leaveSpectate(session);
        session.spectatingGameId = game.id;
        game.addSpectator(session.id);
        this.emit(session, 'spectate.state', {
          game: game.snapshot(session.id, now),
          room: this.roomSnapshot(game.room, session.id),
        });
        this.broadcastLobby();
        return { gameId: game.id };
      }

      case 'spectate.leave': {
        if (!session.spectatingGameId) throw new AppError('SPECTATE_NOT_FOUND', 404);
        this.leaveSpectate(session);
        return { left: true };
      }

      case 'game.move': {
        const game = this.activeGame(session);
        game.playMove(session.id, data.x, data.y, now);
        return { seq: game.seq, turn: game.turn };
      }

      case 'game.resign': {
        const game = this.activeGame(session);
        game.resign(session.id, now);
        return { resigned: true };
      }

      case 'game.assist': {
        const game = this.activeGame(session);
        return game.setAI(session.id, Boolean(data.enabled), data.difficulty, now);
      }

      case 'negotiate.request': {
        const game = this.gameForSession(session);
        return game.requestNegotiation(session.id, data.kind, now);
      }

      case 'negotiate.reply': {
        const game = this.gameForSession(session);
        game.replyNegotiation(session.id, data.kind, Boolean(data.accept), now);
        return { replied: true };
      }

      case 'negotiate.cancel': {
        const game = this.gameForSession(session);
        game.cancelNegotiation(session.id, data.kind, now);
        return { cancelled: true };
      }

      case 'chat.send': {
        const room = this.roomForSession(session);
        if (!room) throw new AppError('NOT_IN_GAME', 409, '不在房间或对局中');
        this.checkChatRate(session);
        const rawText = cleanText(data.text, 1000);
        if (!rawText) throw new AppError('CHAT_EMPTY', 400);
        if (Array.from(rawText).length > CHAT_MAX_LENGTH) throw new AppError('CHAT_TOO_LONG', 400);
        const text = Array.from(rawText).slice(0, CHAT_MAX_LENGTH).join('');
        const color = room.seatOfSession(session.id);
        const role = color ? 'player' : 'spectator';
        const message = room.addChat({
          role,
          color,
          nickname: session.nickname,
          text,
        });
        this.broadcastChat(room, message);
        return { message };
      }

      case 'session.sync': {
        return this.sessionState(session);
      }

      case 'player.rename': {
        const nickname = cleanText(data.nickname, NICKNAME_MAX);
        if (!nickname) throw new AppError('INVALID_REQUEST', 400, '昵称不能为空');
        session.nickname = nickname;
        const room = session.roomId ? this.rooms.get(session.roomId) : null;
        if (room) {
          for (const color of ['black', 'white']) {
            const seat = room.seats[color];
            if (seat && seat.sessionId === session.id) seat.nickname = nickname;
          }
          this.emitRoomState(room);
          if (room.game) this.emitGameSnapshot(room.game, 'game.state');
        }
        this.emit(session, 'session.state', this.sessionState(session));
        this.broadcastLobby();
        return { nickname };
      }

      default:
        throw new AppError('INVALID_REQUEST', 400, `未知指令: ${type}`);
    }
  }

  activeGame(session) {
    const game = this.gameForSession(session);
    if (game.status !== 'playing') throw new AppError('GAME_OVER', 409);
    return game;
  }

  gameForSession(session) {
    const game = session.gameId ? this.games.get(session.gameId) : null;
    if (!game) throw new AppError('NOT_IN_GAME', 409);
    return game;
  }

  roomForSession(session) {
    if (session.roomId) {
      const room = this.rooms.get(session.roomId);
      if (room) return room;
    }
    if (session.spectatingGameId) {
      const game = this.games.get(session.spectatingGameId);
      if (game) return game.room;
    }
    return null;
  }

  leaveSpectate(session) {
    if (!session.spectatingGameId) return;
    const game = this.games.get(session.spectatingGameId);
    if (game) game.removeSpectator(session.id);
    session.spectatingGameId = null;
    this.emit(session, 'spectate.left', {});
    this.broadcastLobby();
  }

  // ---------------------------------------------------------------------
  // timers
  // ---------------------------------------------------------------------

  tick() {
    const now = Date.now();
    for (const game of this.games.values()) game.tick(now);
  }
}
