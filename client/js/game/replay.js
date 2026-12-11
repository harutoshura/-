import { RESULT_REASON_LABEL } from '/shared/constants.js';
import { toSgfCoord } from '/shared/rules.js';
import { Board } from '../game/board.js';
import { downloadText } from '../ui/dom.js';

export class ReplayController {
  constructor({ boardView, onUpdate }) {
    this.boardView = boardView;
    this.onUpdate = onUpdate;
    this.record = null;
    this.cursor = 0;
    this.playing = false;
    this.timer = null;
    this.speed = 800;
    this.board = new Board();
  }

  load(record) {
    this.stop();
    this.record = record;
    this.cursor = 0;
    this.setCursor(0);
  }

  get total() {
    return this.record?.moves?.length || 0;
  }

  setCursor(value) {
    if (!this.record) return;
    const total = this.total;
    this.cursor = Math.max(0, Math.min(total, Number(value) || 0));
    this.board.setFromMoves(this.record.moves, this.cursor, {
      winLine: this.record.winLine,
      myColor: null,
      spectator: true,
    });
    this.boardView.setData({
      grid: this.board.grid,
      moves: this.board.moves,
      lastMove: this.board.lastMove,
      winLine: this.board.winLine,
      forbidden: this.board.forbidden,
      myColor: null,
      turn: this.board.turn,
      status: 'replay',
      spectator: true,
    });
    this.notify();
  }

  notify() {
    this.onUpdate?.({
      record: this.record,
      cursor: this.cursor,
      total: this.total,
      playing: this.playing,
      speed: this.speed,
    });
  }

  next() {
    if (this.cursor >= this.total) {
      this.stop();
      return;
    }
    this.setCursor(this.cursor + 1);
    if (this.cursor >= this.total) this.stop();
  }

  prev() {
    this.stop();
    this.setCursor(this.cursor - 1);
  }

  first() {
    this.stop();
    this.setCursor(0);
  }

  last() {
    this.stop();
    this.setCursor(this.total);
  }

  jump(value) {
    this.stop();
    this.setCursor(value);
  }

  togglePlay() {
    if (this.playing) this.stop();
    else this.play();
  }

  play() {
    if (!this.record || this.total === 0) return;
    if (this.cursor >= this.total) this.setCursor(0);
    this.playing = true;
    this.notify();
    this.timer = setInterval(() => this.next(), this.speed);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.playing) {
      this.playing = false;
      this.notify();
    }
  }

  setSpeed(ms) {
    this.speed = Math.max(100, Number(ms) || 800);
    if (this.playing) {
      clearInterval(this.timer);
      this.timer = setInterval(() => this.next(), this.speed);
    }
    this.notify();
  }

  resultText() {
    const result = this.record?.result;
    if (!result) return '—';
    if (result.status === 'draw') return `和棋 · ${RESULT_REASON_LABEL[result.reason] || result.reason}`;
    if (result.status === 'abort') return `中止 · ${RESULT_REASON_LABEL[result.reason] || result.reason}`;
    return `${result.winner === 'black' ? '黑胜' : '白胜'} · ${RESULT_REASON_LABEL[result.reason] || result.reason}`;
  }

  exportJson() {
    if (!this.record) return;
    const name = `gomoku-${this.record.gameId || 'record'}.json`;
    downloadText(name, JSON.stringify(this.record, null, 2), 'application/json;charset=utf-8');
  }

  exportSgf() {
    if (!this.record) return;
    const record = this.record;
    const black = record.players?.black?.nickname || '黑方';
    const white = record.players?.white?.nickname || '白方';
    const winner = record.result?.winner;
    const result = record.result?.status === 'draw' ? '0' : winner === 'black' ? 'B+' : winner === 'white' ? 'W+' : '?';
    let sgf = `(;GM[4]FF[4]SZ[15]CA[UTF-8]AP[GomokuL3:1.3.0]PB[${escapeSgf(black)}]PW[${escapeSgf(white)}]RE[${result}]`;
    for (const move of record.moves || []) {
      sgf += `;${move.color === 'black' ? 'B' : 'W'}[${toSgfCoord(move.x, move.y)}]`;
    }
    sgf += ')';
    downloadText(`gomoku-${record.gameId || 'record'}.sgf`, sgf, 'application/x-go-sgf;charset=utf-8');
  }
}

function escapeSgf(value) {
  return String(value).replace(/[\\\]]/g, (char) => `\\${char}`);
}
