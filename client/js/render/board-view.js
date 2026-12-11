import { BLACK, BOARD_SIZE, EMPTY, WHITE } from '/shared/constants.js';
import { coordLabel, index as cellIndex } from '/shared/rules.js';
import { getBoardSkin } from './skins.js';

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

export class BoardView {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPoint = options.onPoint || null;
    this.getSkin = options.getSkin || (() => 'wood');
    this.getPrefs = options.getPrefs || (() => ({}));
    this.interactive = options.interactive !== false;

    this.size = 0;
    this.dpr = 1;
    this.cell = 0;
    this.margin = 0;
    this.hover = null;
    this.anim = null;
    this.raf = null;
    this.grain = [];
    this.palette = getBoardSkin(this.getSkin());

    this.data = {
      grid: new Uint8Array(BOARD_SIZE * BOARD_SIZE),
      moves: [],
      lastMove: null,
      winLine: null,
      forbidden: new Map(),
      myColor: null,
      turn: 'black',
      status: 'playing',
      spectator: false,
    };

    this.handleResize = this.handleResize.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerLeave = this.handlePointerLeave.bind(this);
    this.handleClick = this.handleClick.bind(this);

    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(canvas);
    window.addEventListener('resize', this.handleResize);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerleave', this.handlePointerLeave);
    canvas.addEventListener('click', this.handleClick);
    this.handleResize();
  }

  setPalette() {
    this.palette = getBoardSkin(this.getSkin());
    this.makeGrain();
  }

  setInteractive(value) {
    this.interactive = Boolean(value);
    this.canvas.style.cursor = this.interactive ? 'crosshair' : 'default';
    if (!this.interactive) this.hover = null;
    this.requestDraw();
  }

  setData(data) {
    this.data = { ...this.data, ...data };
    this.requestDraw();
  }

  animateMove(x, y, color) {
    if (!this.getPrefs().animations) return;
    this.anim = { x, y, color, start: performance.now() };
    this.requestDraw();
  }

  handleResize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const size = Math.max(240, Math.min(rect.width, rect.height));
    if (size === this.size && dpr === this.dpr) return;
    this.size = size;
    this.dpr = dpr;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.margin = size * 0.078;
    this.cell = (size - this.margin * 2) / (BOARD_SIZE - 1);
    this.makeGrain();
    this.requestDraw();
  }

  makeGrain() {
    const count = 26;
    this.grain = [];
    for (let i = 0; i < count; i += 1) {
      this.grain.push({
        y: (i / count) * this.size + Math.sin(i * 2.7) * this.cell * 0.3,
        alpha: 0.035 + (i % 5) * 0.008,
        width: 0.5 + (i % 3) * 0.4,
        wave: Math.sin(i * 1.9) * this.cell * 0.08,
      });
    }
  }

  gridToPixel(x, y) {
    return { x: this.margin + x * this.cell, y: this.margin + y * this.cell };
  }

  pixelToGrid(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width) return null;
    const px = ((clientX - rect.left) / rect.width) * this.size;
    const py = ((clientY - rect.top) / rect.height) * this.size;
    const x = Math.round((px - this.margin) / this.cell);
    const y = Math.round((py - this.margin) / this.cell);
    if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) return null;
    const center = this.gridToPixel(x, y);
    if (Math.hypot(px - center.x, py - center.y) > this.cell * 0.56) return null;
    return { x, y };
  }

  handlePointerMove(event) {
    if (!this.interactive) return;
    const point = this.pixelToGrid(event.clientX, event.clientY);
    if (!point) {
      if (this.hover) {
        this.hover = null;
        this.requestDraw();
      }
      return;
    }
    if (!this.hover || this.hover.x !== point.x || this.hover.y !== point.y) {
      this.hover = point;
      this.requestDraw();
    }
  }

  handlePointerLeave() {
    if (!this.hover) return;
    this.hover = null;
    this.requestDraw();
  }

  handleClick(event) {
    if (!this.interactive) return;
    const point = this.pixelToGrid(event.clientX, event.clientY);
    if (point) this.onPoint?.(point.x, point.y);
  }

  requestDraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.draw();
    });
  }

  draw() {
    const ctx = this.ctx;
    if (!this.size) return;
    const { grid, moves, lastMove, winLine, forbidden, myColor, turn, status } = this.data;
    const palette = this.palette;
    const cell = this.cell;
    const margin = this.margin;
    const radius = cell * 0.43;
    const prefs = this.getPrefs();

    ctx.clearRect(0, 0, this.size, this.size);

    const bg = ctx.createLinearGradient(0, 0, this.size, this.size);
    bg.addColorStop(0, palette.bgTop);
    bg.addColorStop(1, palette.bgBottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.size, this.size);

    ctx.save();
    ctx.strokeStyle = palette.grain;
    for (const line of this.grain) {
      ctx.globalAlpha = line.alpha;
      ctx.lineWidth = line.width;
      ctx.beginPath();
      ctx.moveTo(0, line.y);
      ctx.bezierCurveTo(this.size * 0.3, line.y + line.wave, this.size * 0.7, line.y - line.wave, this.size, line.y);
      ctx.stroke();
    }
    ctx.restore();

    const vignette = ctx.createRadialGradient(this.size * 0.5, this.size * 0.42, cell, this.size * 0.5, this.size * 0.5, this.size * 0.75);
    vignette.addColorStop(0, 'rgba(255,255,255,0.04)');
    vignette.addColorStop(1, 'rgba(20,10,2,0.18)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, this.size, this.size);

    // Grid
    ctx.strokeStyle = palette.grid;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 1;
    for (let i = 0; i < BOARD_SIZE; i += 1) {
      const p = margin + i * cell;
      ctx.beginPath();
      ctx.moveTo(margin, p);
      ctx.lineTo(this.size - margin, p);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p, margin);
      ctx.lineTo(p, this.size - margin);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = palette.gridStrong;
    ctx.lineWidth = 2;
    ctx.strokeRect(margin, margin, this.size - margin * 2, this.size - margin * 2);

    // Coordinates
    if (prefs.coords) {
      ctx.fillStyle = palette.coord;
      ctx.globalAlpha = 0.8;
      ctx.font = `${Math.max(9, cell * 0.28)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < BOARD_SIZE; i += 1) {
        const letter = String.fromCharCode(65 + i);
        const p = margin + i * cell;
        ctx.fillText(letter, p, margin * 0.5);
        ctx.fillText(letter, p, this.size - margin * 0.5);
        const number = String(BOARD_SIZE - i);
        ctx.fillText(number, margin * 0.48, p);
        ctx.fillText(number, this.size - margin * 0.48, p);
      }
      ctx.globalAlpha = 1;
    }

    // Star points
    ctx.fillStyle = palette.star;
    for (const [x, y] of [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]]) {
      const p = this.gridToPixel(x, y);
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(2, cell * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }

    const moveMap = new Map();
    for (const move of moves || []) moveMap.set(cellIndex(move.x, move.y), move);

    // Stones
    for (let y = 0; y < BOARD_SIZE; y += 1) {
      for (let x = 0; x < BOARD_SIZE; x += 1) {
        const value = grid[cellIndex(x, y)];
        if (value !== BLACK && value !== WHITE) continue;
        const p = this.gridToPixel(x, y);
        const color = value === BLACK ? 'black' : 'white';
        let scale = 1;
        if (this.anim && this.anim.x === x && this.anim.y === y) {
          const t = Math.min(1, (performance.now() - this.anim.start) / 190);
          scale = 0.55 + 0.45 * easeOutCubic(t);
          if (t >= 1) this.anim = null;
          else this.requestDraw();
        }
        const move = moveMap.get(cellIndex(x, y));
        this.drawStone(p.x, p.y, color, {
          scale,
          number: prefs.moveNumbers && move ? move.n : null,
          radius,
        });
      }
    }

    // Last move marker
    if (lastMove && !winLine?.[0]) {
      const p = this.gridToPixel(lastMove.x, lastMove.y);
      ctx.save();
      ctx.strokeStyle = palette.lastMove;
      ctx.fillStyle = palette.lastMove;
      ctx.lineWidth = Math.max(1.5, cell * 0.055);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1.5, cell * 0.055), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Win line
    if (winLine && winLine.length > 1) {
      const first = this.gridToPixel(winLine[0].x, winLine[0].y);
      const last = this.gridToPixel(winLine[winLine.length - 1].x, winLine[winLine.length - 1].y);
      ctx.save();
      ctx.strokeStyle = palette.win;
      ctx.lineWidth = Math.max(2, cell * 0.09);
      ctx.lineCap = 'round';
      ctx.shadowColor = palette.winGlow;
      ctx.shadowBlur = cell * 0.5;
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
      for (const point of winLine) {
        const p = this.gridToPixel(point.x, point.y);
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * 0.95, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Forbidden points (black's turn only)
    if (prefs.forbiddenHints && myColor === 'black' && turn === 'black' && status === 'playing' && forbidden?.size) {
      for (const [idx, type] of forbidden) {
        const x = idx % BOARD_SIZE;
        const y = Math.floor(idx / BOARD_SIZE);
        const p = this.gridToPixel(x, y);
        const hovered = this.hover && this.hover.x === x && this.hover.y === y;
        ctx.save();
        ctx.strokeStyle = palette.forbidden;
        ctx.fillStyle = palette.forbidden;
        ctx.globalAlpha = hovered ? 1 : 0.65;
        ctx.lineWidth = Math.max(1.4, cell * 0.045);
        ctx.beginPath();
        ctx.moveTo(p.x - cell * 0.15, p.y - cell * 0.15);
        ctx.lineTo(p.x + cell * 0.15, p.y + cell * 0.15);
        ctx.moveTo(p.x + cell * 0.15, p.y - cell * 0.15);
        ctx.lineTo(p.x - cell * 0.15, p.y + cell * 0.15);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * 0.9, 0, Math.PI * 2);
        ctx.globalAlpha = hovered ? 0.35 : 0.16;
        ctx.stroke();
        ctx.restore();
        if (hovered) {
          this.drawLabel(p.x, p.y - radius * 1.5, forbiddenLabel(type), palette);
        }
      }
    }

    // Hover preview
    if (this.interactive && this.hover && status === 'playing') {
      const { x, y } = this.hover;
      if (grid[cellIndex(x, y)] === EMPTY) {
        const p = this.gridToPixel(x, y);
        const forbiddenType = forbidden?.get(cellIndex(x, y));
        const color = myColor || turn;
        if (forbiddenType) {
          ctx.save();
          ctx.strokeStyle = palette.forbidden;
          ctx.lineWidth = Math.max(2, cell * 0.06);
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius * 0.9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(p.x - cell * 0.18, p.y - cell * 0.18);
          ctx.lineTo(p.x + cell * 0.18, p.y + cell * 0.18);
          ctx.moveTo(p.x + cell * 0.18, p.y - cell * 0.18);
          ctx.lineTo(p.x - cell * 0.18, p.y + cell * 0.18);
          ctx.stroke();
          ctx.restore();
          this.drawLabel(p.x, p.y - radius * 1.6, forbiddenLabel(forbiddenType), palette);
        } else {
          const hoverColor = color === 'black' ? 'black' : 'white';
          this.drawStone(p.x, p.y, hoverColor, { alpha: 0.5, radius });
        }
      }
    }
  }

  drawStone(x, y, color, { alpha = 1, scale = 1, number = null, radius = this.cell * 0.43 } = {}) {
    const ctx = this.ctx;
    const r = radius * scale;
    const palette = this.palette;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = palette.stoneShadow;
    ctx.shadowBlur = this.cell * 0.18;
    ctx.shadowOffsetY = this.cell * 0.08;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color === 'black' ? palette.black[1] : palette.white[1];
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    const gradient = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
    if (color === 'black') {
      gradient.addColorStop(0, palette.black[0]);
      gradient.addColorStop(0.55, palette.black[1]);
      gradient.addColorStop(1, '#050403');
    } else {
      gradient.addColorStop(0, palette.white[0]);
      gradient.addColorStop(0.55, palette.white[1]);
      gradient.addColorStop(1, palette.white[2]);
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.lineWidth = Math.max(0.7, r * 0.045);
    ctx.strokeStyle = color === 'black' ? 'rgba(255,255,255,0.08)' : 'rgba(70,45,18,0.28)';
    ctx.stroke();

    if (number !== null && number !== undefined) {
      ctx.fillStyle = color === 'black' ? '#e9dcc7' : '#4a3823';
      ctx.font = `600 ${Math.max(9, r * 0.72)}px "Cascadia Mono", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(number), x, y + r * 0.02);
    }
    ctx.restore();
  }

  drawLabel(x, y, text, palette) {
    const ctx = this.ctx;
    const padding = this.cell * 0.18;
    ctx.save();
    ctx.font = `600 ${Math.max(9, this.cell * 0.26)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    const width = ctx.measureText(text).width + padding * 2;
    const height = this.cell * 0.5;
    const left = Math.min(Math.max(x - width / 2, 4), this.size - width - 4);
    const top = Math.min(Math.max(y - height / 2, 4), this.size - height - 4);
    ctx.fillStyle = palette.labelBg;
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.roundRect(left, top, width, height, height / 2);
    ctx.fill();
    ctx.fillStyle = palette.labelText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + width / 2, top + height / 2 + 0.5);
    ctx.restore();
  }

  destroy() {
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('click', this.handleClick);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }
}

function forbiddenLabel(type) {
  if (type === 'overline') return '长连禁手';
  if (type === 'double_four') return '四四禁手';
  if (type === 'double_three') return '三三禁手';
  return '禁手';
}
