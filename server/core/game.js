import {
  BLACK,
  COLOR_NAME,
  NEGOTIATION_TIMEOUT_MS,
  RESULT_REASON,
  WHITE,
  getDifficulty,
  getTimeControl,
  otherColor,
} from '../../shared/constants.js';
import {
  analyzePlacement,
  boardFromMoves,
  boardFull,
  createBoard,
  inBounds,
  serializeBoard,
} from '../../shared/rules.js';
import { AppError } from '../errors.js';
import { chooseMove } from './ai.js';
import { GameClock } from './clock.js';

function colorName(color) {
  return COLOR_NAME[color] || null;
}

function colorNumber(name) {
  return name === 'black' ? BLACK : name === 'white' ? WHITE : 0;
}

export class Game {
  constructor(app, { id, room, black, white, timeControl, isPractice = false, now = Date.now() }) {
    this.app = app;
    this.id = id;
    this.room = room;
    this.roomId = room.id;
    this.players = { black, white };
    this.timeControl = typeof timeControl === 'string' ? getTimeControl(timeControl) : timeControl;
    this.isPractice = Boolean(isPractice);

    this.board = createBoard();
    this.moves = [];
    this.seq = 0;
    this.turn = 'black';
    this.status = 'playing';
    this.startedAt = now;
    this.endedAt = null;
    this.result = null;
    this.winLine = null;
    this.lastMove = null;
    this.record = null;

    this.clock = new GameClock(this.timeControl, now);
    this.negotiation = null;
    this.negotiationTimer = null;
    this.aiTimer = null;
    this.lastClockEmit = now;
    this.spectators = new Set();

    this.ai = {
      black: { enabled: Boolean(black.isBot), difficulty: black.difficulty || 'normal' },
      white: { enabled: Boolean(white.isBot), difficulty: white.difficulty || 'normal' },
    };
  }

  seatOf(color) {
    return color === 'black' ? this.players.black : this.players.white;
  }

  seatOfSession(sessionId) {
    if (this.players.black?.sessionId === sessionId) return 'black';
    if (this.players.white?.sessionId === sessionId) return 'white';
    return null;
  }

  colorNumberOfSession(sessionId) {
    const color = this.seatOfSession(sessionId);
    return color ? colorNumber(color) : 0;
  }

  opponentColorName(colorNameValue) {
    return colorNameValue === 'black' ? 'white' : 'black';
  }

  playerSeatSnapshot(seat) {
    if (!seat) return null;
    return {
      nickname: seat.nickname,
      isBot: Boolean(seat.isBot),
      online: seat.isBot ? true : this.app.isSessionOnline(seat.sessionId),
      difficulty: seat.difficulty || null,
    };
  }

  snapshot(viewerSessionId = null, now = Date.now()) {
    return {
      id: this.id,
      roomId: this.roomId,
      status: this.status,
      board: serializeBoard(this.board),
      seq: this.seq,
      turn: this.turn,
      myColor: this.seatOfSession(viewerSessionId),
      players: {
        black: this.playerSeatSnapshot(this.players.black),
        white: this.playerSeatSnapshot(this.players.white),
      },
      clocks: this.clock.snapshot(now),
      moves: this.moves.slice(),
      lastMove: this.lastMove,
      winLine: this.winLine,
      result: this.result,
      negotiation: this.negotiation
        ? {
            kind: this.negotiation.kind,
            fromColor: COLOR_NAME[this.negotiation.fromColor],
            toColor: COLOR_NAME[this.negotiation.toColor],
            fromNickname: this.negotiation.fromNickname,
            toNickname: this.negotiation.toNickname,
            expiresAt: this.negotiation.expiresAt,
          }
        : null,
      ai: {
        black: { ...this.ai.black },
        white: { ...this.ai.white },
      },
      spectatorCount: this.spectators.size,
      record: this.record,
      isPractice: this.isPractice,
      timeControl: this.timeControl,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      serverNow: now,
    };
  }

  toRecord(now = this.endedAt || Date.now()) {
    return {
      gameId: this.id,
      roomId: this.roomId,
      isPractice: this.isPractice,
      timeControl: this.timeControl,
      players: {
        black: { nickname: this.players.black.nickname, isBot: Boolean(this.players.black.isBot) },
        white: { nickname: this.players.white.nickname, isBot: Boolean(this.players.white.isBot) },
      },
      moves: this.moves.slice(),
      result: this.result,
      winLine: this.winLine,
      seq: this.seq,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      finalClocks: this.clock.snapshot(now),
    };
  }

  emit(type, data) {
    this.app.emitGame(this, type, data);
  }

  emitSnapshot(type = 'game.state') {
    this.app.emitGameSnapshot(this, type);
  }

  clearAITimer() {
    if (this.aiTimer) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  }

  clearNegotiationTimer() {
    if (this.negotiationTimer) {
      clearTimeout(this.negotiationTimer);
      this.negotiationTimer = null;
    }
  }

  playMove(sessionId, x, y, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    this.applyMove(color, x, y, now);
  }

  applyMove(colorNameValue, x, y, now = Date.now()) {
    if (this.status !== 'playing') throw new AppError('GAME_OVER', 409);
    if (this.turn !== colorNameValue) throw new AppError('NOT_YOUR_TURN', 409);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBounds(x, y)) throw new AppError('OUT_OF_BOARD', 400);

    if (this.clock.isExpired(now)) {
      this.finishTimeout(now);
      throw new AppError('GAME_OVER', 409, '本回合已经超时');
    }

    const color = colorNumber(colorNameValue);
    const analysis = analyzePlacement(this.board, x, y, color);
    if (!analysis.ok) {
      throw new AppError(analysis.error === 'occupied' ? 'CELL_OCCUPIED' : 'OUT_OF_BOARD', 400);
    }

    const move = this.placeStone(colorNameValue, x, y, now, analysis);

    if (move.expired) {
      this.endGame({ winner: otherColor(color), reason: RESULT_REASON.TIMEOUT }, now);
      return;
    }

    if (analysis.win) {
      this.winLine = analysis.winLine;
      this.emitMove(move, now, { winning: true });
      this.endGame({ winner: color, reason: RESULT_REASON.FIVE, winLine: analysis.winLine }, now);
      return;
    }

    if (analysis.forbidden) {
      this.emitMove(move, now, { forbidden: analysis.forbidden, forbiddenTypes: analysis.forbiddenTypes });
      this.endGame(
        {
          winner: otherColor(color),
          reason: RESULT_REASON.FORBIDDEN,
          forbiddenType: analysis.forbidden,
          violatorColor: color,
        },
        now,
      );
      return;
    }

    this.emitMove(move, now);
    if (boardFull(this.board)) {
      this.endGame({ winner: null, reason: RESULT_REASON.BOARD_FULL }, now);
      return;
    }

    this.scheduleAI();
  }

  placeStone(colorNameValue, x, y, now, analysis = null) {
    const color = colorNumber(colorNameValue);
    this.board[y * 15 + x] = color;
    this.seq += 1;
    this.lastMove = { x, y, color: colorNameValue };

    const active = this.clock.activeClock();
    const startedAt = active.turnStartedAt;
    const spentMs = startedAt === null ? 0 : Math.max(0, now - startedAt);
    const committed = this.clock.commit(now);

    let nextTurn = this.turn;
    if (!analysis || (!analysis.win && !analysis.forbidden)) {
      this.clock.switchTurn(now);
      this.turn = this.clock.turn;
      nextTurn = this.turn;
    }

    const move = {
      n: this.seq,
      color: colorNameValue,
      x,
      y,
      at: now,
      spentMs,
      clock: this.clock.snapshot(now),
      winning: Boolean(analysis?.win),
      forbidden: analysis?.forbidden || null,
      expired: Boolean(committed.expired),
    };
    this.moves.push(move);
    this.lastClockEmit = now;
    this.lastMove = { x, y, color: colorNameValue, n: move.n, turn: nextTurn };
    return move;
  }

  emitMove(move, now, extra = {}) {
    this.emit('game.move', {
      move,
      seq: this.seq,
      turn: this.turn,
      clocks: this.clock.snapshot(now),
      lastMove: this.lastMove,
      ...extra,
    });
  }

  endGame({ winner = null, reason, winLine = null, forbiddenType = null, violatorColor = null }, now = Date.now()) {
    if (this.status === 'ended') return;
    this.status = 'ended';
    this.endedAt = now;
    this.clock.stop(now);
    this.clearAITimer();
    this.clearNegotiationTimer();
    this.winLine = winLine || this.winLine;

    if (this.negotiation) {
      const kind = this.negotiation.kind;
      this.negotiation = null;
      this.emit('negotiate.closed', { kind, reason: 'game_over' });
    }

    const status = winner ? 'win' : reason === RESULT_REASON.DRAW_AGREED || reason === RESULT_REASON.BOARD_FULL ? 'draw' : 'abort';
    this.result = {
      status,
      winner: winner ? colorName(winner) : null,
      reason,
      forbiddenType: forbiddenType || null,
      violatorColor: violatorColor ? colorName(violatorColor) : null,
    };
    this.record = this.toRecord(now);
    this.app.onGameEnd(this, now);
  }

  finishTimeout(now) {
    const winner = colorNumber(this.turn) === BLACK ? WHITE : BLACK;
    this.endGame({ winner, reason: RESULT_REASON.TIMEOUT }, now);
  }

  tick(now = Date.now()) {
    if (this.status !== 'playing') return;
    if (this.negotiation && now >= this.negotiation.expiresAt) {
      this.expireNegotiation(this.negotiation.kind);
    }
    if (this.status !== 'playing') return;
    if (this.clock.isExpired(now)) {
      this.finishTimeout(now);
      return;
    }
    if (now - this.lastClockEmit >= 1000) {
      this.lastClockEmit = now;
      this.emit('game.clock', {
        clocks: this.clock.snapshot(now),
        turn: this.turn,
      });
    }
  }

  resign(sessionId, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    if (this.status !== 'playing') throw new AppError('GAME_OVER', 409);
    this.endGame({ winner: otherColor(colorNumber(color)), reason: RESULT_REASON.RESIGN }, now);
  }

  setAI(sessionId, enabled, difficulty, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    if (this.status !== 'playing') throw new AppError('GAME_OVER', 409);
    const seat = this.seatOf(color);
    if (seat.isBot) throw new AppError('INVALID_REQUEST', 400, 'AI 棋手不需要托管');
    const diff = getDifficulty(difficulty || this.ai[color].difficulty).id;

    this.ai[color] = { enabled: Boolean(enabled), difficulty: diff };
    this.clearAITimer();
    this.emit('game.ai', {
      color,
      enabled: Boolean(enabled),
      difficulty: diff,
      nickname: seat.nickname,
    });
    this.app.systemChat(this.room, enabled ? `${seat.nickname} 开启了 AI 托管` : `${seat.nickname} 收回了 AI 托管`, 'system');

    if (enabled) this.scheduleAI();
    else if (this.status === 'playing') this.emitSnapshot('game.state');
    return this.ai[color];
  }

  scheduleAI() {
    this.clearAITimer();
    if (this.status !== 'playing' || this.negotiation) return;
    const color = this.turn;
    const config = this.ai[color];
    if (!config?.enabled) return;

    const delay = 450 + Math.floor(Math.random() * 350);
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      if (this.status !== 'playing' || this.turn !== color || this.negotiation) return;
      if (!this.ai[color]?.enabled) return;

      let move = null;
      try {
        move = chooseMove(this.board, color, { difficulty: config.difficulty });
      } catch {
        move = null;
      }
      if (!move) {
        if (boardFull(this.board)) this.endGame({ winner: null, reason: RESULT_REASON.BOARD_FULL }, Date.now());
        else this.endGame({ winner: null, reason: RESULT_REASON.ABORTED }, Date.now());
        return;
      }

      const colorNum = colorNumber(color);
      let analysis = analyzePlacement(this.board, move.x, move.y, colorNum);
      if (!analysis.ok || analysis.forbidden) {
        const fallback = this.findFallbackMove(colorNum);
        if (!fallback) {
          this.endGame({ winner: null, reason: RESULT_REASON.ABORTED }, Date.now());
          return;
        }
        move = fallback;
        analysis = analyzePlacement(this.board, move.x, move.y, colorNum);
      }

      try {
        this.applyMove(color, move.x, move.y, Date.now());
      } catch {
        this.endGame({ winner: null, reason: RESULT_REASON.ABORTED }, Date.now());
      }
    }, delay);
  }

  findFallbackMove(colorNum) {
    for (let i = 0; i < 225; i += 1) {
      if (this.board[i] !== 0) continue;
      const x = i % 15;
      const y = Math.floor(i / 15);
      const analysis = analyzePlacement(this.board, x, y, colorNum);
      if (analysis.ok && !analysis.forbidden) return { x, y };
    }
    return null;
  }

  findUndoLength(colorNameValue) {
    if (this.status !== 'playing' || this.moves.length === 0) return null;
    for (let length = this.moves.length - 1; length >= 0; length -= 1) {
      const turn = length % 2 === 0 ? 'black' : 'white';
      if (turn === colorNameValue) return length;
    }
    return null;
  }

  requestNegotiation(sessionId, kind, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    if (!['undo', 'draw', 'rematch'].includes(kind)) throw new AppError('INVALID_REQUEST', 400);
    if (this.negotiation) throw new AppError('NEGOTIATION_PENDING', 409);

    if (kind === 'rematch') {
      if (this.status !== 'ended') throw new AppError('INVALID_REQUEST', 400, '对局尚未结束');
    } else if (this.status !== 'playing') {
      throw new AppError('GAME_OVER', 409);
    }

    if (kind === 'undo' && this.findUndoLength(color) === null) throw new AppError('NOTHING_TO_UNDO', 400);

    const other = this.opponentColorName(color);
    const opponent = this.seatOf(other);
    if (!opponent) throw new AppError('PEER_OFFLINE', 409);
    if (kind === 'rematch') {
      const roomOpponentSeat = this.room?.seats?.[other];
      if (!roomOpponentSeat) throw new AppError('PEER_OFFLINE', 409);
      if (!opponent.isBot && !this.app.isSessionOnline(opponent.sessionId)) throw new AppError('PEER_OFFLINE', 409);
    }

    const negotiation = {
      kind,
      fromColor: colorNumber(color),
      toColor: colorNumber(other),
      fromNickname: this.seatOf(color).nickname,
      toNickname: opponent.nickname,
      fromSessionId: sessionId,
      expiresAt: now + NEGOTIATION_TIMEOUT_MS,
    };
    this.negotiation = negotiation;
    this.clearAITimer();
    this.clearNegotiationTimer();
    this.negotiationTimer = setTimeout(() => this.expireNegotiation(kind), NEGOTIATION_TIMEOUT_MS + 20);
    this.negotiationTimer.unref?.();

    const payload = {
      kind,
      fromColor: color,
      toColor: other,
      fromNickname: negotiation.fromNickname,
      toNickname: negotiation.toNickname,
      expiresAt: negotiation.expiresAt,
    };
    this.app.emitToColor(this, color, 'negotiate.pending', payload);
    this.app.emitToColor(this, other, 'negotiate.incoming', payload);
    // Spectators only need the snapshot update.
    this.app.emitSpectators(this, 'game.state', (session) => ({ game: this.snapshot(session.id, now) }));

    if (opponent.isBot) {
      const timer = setTimeout(() => {
        if (this.negotiation === negotiation) this.resolveNegotiation(true, Date.now());
      }, 420);
      timer.unref?.();
    }

    return payload;
  }

  replyNegotiation(sessionId, kind, accept, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    if (!this.negotiation) throw new AppError('NO_PENDING_NEGOTIATION', 409);
    if (this.negotiation.kind !== kind) throw new AppError('INVALID_REQUEST', 400);
    if (this.negotiation.toColor !== colorNumber(color)) throw new AppError('INVALID_REQUEST', 400, '只有对手可以回应');
    this.resolveNegotiation(Boolean(accept), now);
  }

  resolveNegotiation(accept, now = Date.now()) {
    const negotiation = this.negotiation;
    if (!negotiation) return;
    this.negotiation = null;
    this.clearNegotiationTimer();

    const payload = {
      kind: negotiation.kind,
      accepted: Boolean(accept),
      fromColor: COLOR_NAME[negotiation.fromColor],
      toColor: COLOR_NAME[negotiation.toColor],
    };
    this.emit('negotiate.replied', payload);

    if (!accept) {
      this.emit('negotiate.closed', { kind: negotiation.kind, reason: 'rejected' });
      this.scheduleAI();
      return;
    }

    if (negotiation.kind === 'undo') {
      if (this.clock.isExpired(now)) {
        this.finishTimeout(now);
        return;
      }
      const length = this.findUndoLength(COLOR_NAME[negotiation.fromColor]);
      if (length === null) {
        this.emit('negotiate.closed', { kind: 'undo', reason: 'nothing_to_undo' });
        this.scheduleAI();
        return;
      }
      this.applyUndo(length, COLOR_NAME[negotiation.fromColor], now);
      this.emitSnapshot('game.state');
      this.emit('game.clock', { clocks: this.clock.snapshot(now), turn: this.turn });
      this.app.systemChat(this.room, `${negotiation.fromNickname} 的悔棋请求已同意`, 'system');
      this.scheduleAI();
      return;
    }

    if (negotiation.kind === 'draw') {
      this.endGame({ winner: null, reason: RESULT_REASON.DRAW_AGREED }, now);
      return;
    }

    if (negotiation.kind === 'rematch') {
      this.app.rematch(this, now);
    }
  }

  cancelNegotiation(sessionId, kind, now = Date.now()) {
    const color = this.seatOfSession(sessionId);
    if (!color) throw new AppError('NOT_IN_GAME', 409);
    if (!this.negotiation || this.negotiation.kind !== kind) throw new AppError('NO_PENDING_NEGOTIATION', 409);
    if (this.negotiation.fromSessionId !== sessionId) throw new AppError('INVALID_REQUEST', 400);
    this.negotiation = null;
    this.clearNegotiationTimer();
    this.emit('negotiate.closed', { kind, reason: 'cancelled' });
    this.scheduleAI();
  }

  expireNegotiation(kind) {
    if (!this.negotiation || this.negotiation.kind !== kind) return;
    this.negotiation = null;
    this.clearNegotiationTimer();
    this.emit('negotiate.closed', { kind, reason: 'timeout' });
    this.scheduleAI();
  }

  applyUndo(length, colorNameValue, now) {
    if (this.status !== 'playing') return;
    this.clock.commit(now);
    this.moves = this.moves.slice(0, length);
    this.board = boardFromMoves(this.moves);
    this.seq = length;
    this.lastMove = length > 0 ? { ...this.moves[length - 1], n: length } : null;
    this.turn = colorNameValue;
    this.clock.turn = colorNameValue;
    this.clock.clockFor(colorNameValue).beginTurn(now);
    this.winLine = null;
    this.result = null;
    this.record = null;
    this.lastClockEmit = 0;
  }

  addSpectator(sessionId) {
    this.spectators.add(sessionId);
    this.emit('spectate.count', { count: this.spectators.size });
  }

  removeSpectator(sessionId) {
    if (!this.spectators.delete(sessionId)) return false;
    this.emit('spectate.count', { count: this.spectators.size });
    return true;
  }

  destroy() {
    this.clearAITimer();
    this.clearNegotiationTimer();
    this.spectators.clear();
  }
}
