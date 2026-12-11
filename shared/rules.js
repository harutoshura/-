// Shared Gomoku / Renju rules.
// Used by the browser for forbidden-point hints and by the Node server as the
// authoritative referee, so both sides can never disagree about a move.

import { BLACK, BOARD_CELLS, BOARD_SIZE, DIRECTIONS, EMPTY, WHITE } from './constants.js';

export function index(x, y) {
  return y * BOARD_SIZE + x;
}

export function coord(i) {
  return { x: i % BOARD_SIZE, y: Math.floor(i / BOARD_SIZE) };
}

export function inBounds(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < BOARD_SIZE && y < BOARD_SIZE;
}

export function createBoard() {
  return new Uint8Array(BOARD_CELLS);
}

export function cloneBoard(board) {
  return Uint8Array.from(board);
}

export function serializeBoard(board) {
  return Array.from(board);
}

export function deserializeBoard(values) {
  const board = createBoard();
  if (Array.isArray(values) && values.length === BOARD_CELLS) {
    for (let i = 0; i < BOARD_CELLS; i += 1) board[i] = values[i] === BLACK || values[i] === WHITE ? values[i] : EMPTY;
  }
  return board;
}

export function getCell(board, x, y) {
  return inBounds(x, y) ? board[index(x, y)] : -1;
}

export function setCell(board, x, y, color) {
  if (inBounds(x, y)) board[index(x, y)] = color;
}

export function boardFull(board) {
  for (let i = 0; i < BOARD_CELLS; i += 1) if (board[i] === EMPTY) return false;
  return true;
}

export function boardFromMoves(moves) {
  const board = createBoard();
  for (const move of moves || []) {
    if (!move) continue;
    const color = move.color === 'black' ? BLACK : move.color === 'white' ? WHITE : move.color;
    if ((color === BLACK || color === WHITE) && inBounds(move.x, move.y)) board[index(move.x, move.y)] = color;
  }
  return board;
}

/**
 * Contiguous run of `color` through (x, y) in one direction.
 */
export function countLine(board, x, y, dx, dy, color) {
  let sx = x;
  let sy = y;
  while (inBounds(sx - dx, sy - dy) && board[index(sx - dx, sy - dy)] === color) {
    sx -= dx;
    sy -= dy;
  }
  const cells = [];
  let cx = sx;
  let cy = sy;
  while (inBounds(cx, cy) && board[index(cx, cy)] === color) {
    cells.push({ x: cx, y: cy });
    cx += dx;
    cy += dy;
  }
  return { count: cells.length, cells };
}

function exactFiveLine(board, x, y, dx, dy, color, requiredIdx) {
  const line = countLine(board, x, y, dx, dy, color);
  if (line.count !== 5) return null;
  if (requiredIdx && requiredIdx.size > 0) {
    const seen = new Set(line.cells.map((c) => index(c.x, c.y)));
    for (const required of requiredIdx) if (!seen.has(required)) return null;
  }
  return line.cells;
}

/**
 * Empty points on the line through (mx,my) that would complete an exact five
 * containing every coordinate in `requiredIdx`.
 */
function collectWinningPoints(board, mx, my, color, dx, dy, requiredIdx, range = 4) {
  const points = [];
  for (let d = -range; d <= range; d += 1) {
    if (d === 0) continue;
    const qx = mx + d * dx;
    const qy = my + d * dy;
    if (!inBounds(qx, qy)) continue;
    const qi = index(qx, qy);
    if (board[qi] !== EMPTY) continue;
    board[qi] = color;
    const line = exactFiveLine(board, qx, qy, dx, dy, color, requiredIdx);
    board[qi] = EMPTY;
    if (line) points.push({ x: qx, y: qy });
  }
  return points;
}

/**
 * True when the direction through the just-played stone (mx,my) contains a
 * "three": one legal-looking move p would turn it into an open four (two ways
 * to make five). The resulting four must contain both the new stone and p, so
 * stale threes elsewhere on the same line are not counted.
 */
function directionHasOpenThree(board, mx, my, color, dx, dy) {
  const moveIdx = index(mx, my);
  const alreadyFour = collectWinningPoints(board, mx, my, color, dx, dy, new Set([moveIdx]));
  if (alreadyFour.length > 0) return false;

  for (let d = -4; d <= 4; d += 1) {
    if (d === 0) continue;
    const px = mx + d * dx;
    const py = my + d * dy;
    if (!inBounds(px, py)) continue;
    const pi = index(px, py);
    if (board[pi] !== EMPTY) continue;

    board[pi] = color;
    const required = new Set([moveIdx, pi]);
    const completions = collectWinningPoints(board, mx, my, color, dx, dy, required);
    board[pi] = EMPTY;

    // An open four has two distinct winning points.
    if (completions.length >= 2) return true;
  }
  return false;
}

/**
 * Analyse placing `color` at (x,y) without keeping the stone on the board.
 *
 * Returns:
 *   { ok:false, error:'out_of_board'|'occupied' }
 *   { ok:true, win:true, winLine, reason:'five' }
 *   { ok:true, win:false, forbidden:null }
 *   { ok:true, win:false, forbidden:'overline'|'double_four'|'double_three',
 *     forbiddenTypes, fourCount, threeCount }
 *
 * Black: exactly five wins; overline / double-four / double-three are fouls.
 * White: five or more wins and has no forbidden shapes.
 */
export function analyzePlacement(board, x, y, color) {
  if (!inBounds(x, y)) return { ok: false, error: 'out_of_board' };
  const i = index(x, y);
  if (board[i] !== EMPTY) return { ok: false, error: 'occupied' };

  board[i] = color;
  try {
    if (color === WHITE) {
      for (const [dx, dy] of DIRECTIONS) {
        const line = countLine(board, x, y, dx, dy, WHITE);
        if (line.count >= 5) return { ok: true, win: true, winLine: line.cells, reason: 'five' };
      }
      return { ok: true, win: false, forbidden: null };
    }

    let fiveLine = null;
    let overline = false;
    for (const [dx, dy] of DIRECTIONS) {
      const line = countLine(board, x, y, dx, dy, BLACK);
      if (line.count === 5 && !fiveLine) fiveLine = line.cells;
      if (line.count > 5) overline = true;
    }

    // Five takes precedence over all forbidden shapes.
    if (fiveLine) return { ok: true, win: true, winLine: fiveLine, reason: 'five' };
    if (overline) {
      return {
        ok: true,
        win: false,
        forbidden: 'overline',
        forbiddenTypes: ['overline'],
        fourCount: 0,
        threeCount: 0,
      };
    }

    const moveIdx = index(x, y);
    const fourDirs = [];
    const threeDirs = [];

    for (const [dx, dy] of DIRECTIONS) {
      const points = collectWinningPoints(board, x, y, BLACK, dx, dy, new Set([moveIdx]));
      if (points.length > 0) fourDirs.push({ dx, dy, points });
    }

    for (const [dx, dy] of DIRECTIONS) {
      if (fourDirs.some((f) => f.dx === dx && f.dy === dy)) continue;
      if (directionHasOpenThree(board, x, y, BLACK, dx, dy)) threeDirs.push({ dx, dy });
    }

    const forbiddenTypes = [];
    if (fourDirs.length >= 2) forbiddenTypes.push('double_four');
    if (threeDirs.length >= 2) forbiddenTypes.push('double_three');

    if (forbiddenTypes.length > 0) {
      return {
        ok: true,
        win: false,
        forbidden: forbiddenTypes[0],
        forbiddenTypes,
        fourCount: fourDirs.length,
        threeCount: threeDirs.length,
      };
    }

    return {
      ok: true,
      win: false,
      forbidden: null,
      fourCount: fourDirs.length,
      threeCount: threeDirs.length,
    };
  } finally {
    board[i] = EMPTY;
  }
}

/**
 * Explicit win lookup for a stone that is already on the board.
 * Black only wins on exactly five; white wins on five or more.
 */
export function findWinAt(board, x, y, color) {
  if (!inBounds(x, y) || board[index(x, y)] !== color) return null;
  for (const [dx, dy] of DIRECTIONS) {
    const line = countLine(board, x, y, dx, dy, color);
    if (color === WHITE && line.count >= 5) return line.cells;
    if (color === BLACK && line.count === 5) return line.cells;
  }
  return null;
}

export function forbiddenPoints(board) {
  const result = [];
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (board[index(x, y)] !== EMPTY) continue;
      const analysis = analyzePlacement(board, x, y, BLACK);
      if (analysis.ok && analysis.forbidden) {
        result.push({ x, y, type: analysis.forbidden, types: analysis.forbiddenTypes });
      }
    }
  }
  return result;
}

export function hasAnyLegalMove(board, color) {
  for (let i = 0; i < BOARD_CELLS; i += 1) {
    if (board[i] !== EMPTY) continue;
    const { x, y } = coord(i);
    if (color === BLACK) {
      const analysis = analyzePlacement(board, x, y, BLACK);
      if (analysis.ok && !analysis.forbidden) return true;
    } else {
      return true;
    }
  }
  return false;
}

export function coordLabel(x, y) {
  return `${String.fromCharCode(65 + x)}${y + 1}`;
}

// SGF coordinates: column then row, both a..o.
export function toSgfCoord(x, y) {
  return `${String.fromCharCode(97 + x)}${String.fromCharCode(97 + y)}`;
}

export function fromSgfCoord(text) {
  if (typeof text !== 'string' || text.length !== 2) return null;
  const x = text.charCodeAt(0) - 97;
  const y = text.charCodeAt(1) - 97;
  return inBounds(x, y) ? { x, y } : null;
}
