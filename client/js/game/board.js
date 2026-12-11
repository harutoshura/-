import { BLACK, BOARD_SIZE, EMPTY, WHITE } from '/shared/constants.js';
import { boardFromMoves, deserializeBoard, forbiddenPoints, index } from '/shared/rules.js';

export function oppositeColor(color) {
  return color === 'black' ? 'white' : color === 'white' ? 'black' : null;
}

export class Board {
  constructor() {
    this.reset();
  }

  reset() {
    this.grid = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
    this.moves = [];
    this.seq = 0;
    this.turn = 'black';
    this.myColor = null;
    this.status = 'playing';
    this.lastMove = null;
    this.winLine = null;
    this.result = null;
    this.forbidden = new Map();
    this.showForbidden = true;
    this.record = null;
    this.spectator = false;
  }

  applySnapshot(game, { showForbidden = true, spectator = false } = {}) {
    if (!game) {
      this.reset();
      return;
    }
    this.grid = deserializeBoard(game.board);
    this.moves = Array.isArray(game.moves) ? game.moves.slice() : [];
    this.seq = game.seq || this.moves.length;
    this.turn = game.turn || 'black';
    this.myColor = game.myColor || null;
    this.status = game.status || 'playing';
    this.lastMove = game.lastMove || (this.moves.length ? { ...this.moves[this.moves.length - 1] } : null);
    this.winLine = game.winLine || null;
    this.result = game.result || null;
    this.record = game.record || null;
    this.showForbidden = showForbidden;
    this.spectator = spectator;
    this.computeForbidden();
  }

  applyMove(move, turn) {
    if (!move || !Number.isInteger(move.x) || !Number.isInteger(move.y)) return false;
    if (move.n && move.n <= this.seq) return false;
    const colorNumber = move.color === 'black' ? BLACK : move.color === 'white' ? WHITE : EMPTY;
    if (colorNumber === EMPTY) return false;
    this.grid[index(move.x, move.y)] = colorNumber;
    this.moves.push(move);
    this.seq = move.n || this.moves.length;
    this.lastMove = { ...move };
    if (turn) this.turn = turn;
    this.computeForbidden();
    return true;
  }

  setFromMoves(moves, cursor, { winLine = null, myColor = null, spectator = true } = {}) {
    const shown = Array.isArray(moves) ? moves.slice(0, Math.max(0, cursor)) : [];
    this.grid = boardFromMoves(shown);
    this.moves = shown;
    this.seq = shown.length;
    this.lastMove = shown.length ? { ...shown[shown.length - 1] } : null;
    this.turn = shown.length % 2 === 0 ? 'black' : 'white';
    this.myColor = myColor;
    this.status = 'replay';
    this.result = null;
    this.winLine = cursor >= (moves?.length || 0) ? winLine : null;
    this.spectator = spectator;
    this.computeForbidden();
  }

  computeForbidden() {
    this.forbidden = new Map();
    if (!this.showForbidden) return;
    if (this.status !== 'playing' && this.status !== 'replay') return;
    if (this.myColor !== 'black' || this.turn !== 'black') return;
    const points = forbiddenPoints(this.grid);
    for (const point of points) this.forbidden.set(index(point.x, point.y), point.type);
  }

  forbiddenAt(x, y) {
    return this.forbidden.get(index(x, y)) || null;
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) return -1;
    return this.grid[index(x, y)];
  }

  isEmpty(x, y) {
    return this.get(x, y) === EMPTY;
  }

  isGameOver() {
    return this.status !== 'playing';
  }

  canPlay(x, y) {
    if (this.status !== 'playing') return false;
    if (!this.myColor || this.spectator) return false;
    if (this.turn !== this.myColor) return false;
    if (!this.isEmpty(x, y)) return false;
    return true;
  }

  moveAt(n) {
    return this.moves.find((move) => move.n === n) || null;
  }
}
