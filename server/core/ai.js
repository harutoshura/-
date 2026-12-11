// Server-side Gomoku AI used for practice games and online "AI takeover".
// It is intentionally dependency-free and bounded in time so one move cannot
// stall the HTTP server. Strength is heuristic + shallow search, not a solver.

import { BLACK, BOARD_SIZE, EMPTY, WHITE, otherColor } from '../../shared/constants.js';
import { analyzePlacement, findWinAt, index, inBounds } from '../../shared/rules.js';

const WIN_SCORE = 1_000_000_000;
const NEG_INF = -Infinity;
const POS_INF = Infinity;

const POINT_TABLE = [0, 2, 24, 900, 90_000, 10_000_000];
const BOARD_TABLE = [0, 1, 18, 700, 70_000, 8_000_000];

const OPEN_PATTERNS = [
  ['011110', 900_000],
  ['01110', 45_000],
  ['11011', 75_000],
  ['10111', 75_000],
  ['11101', 75_000],
  ['011010', 35_000],
  ['010110', 35_000],
  ['001110', 8_000],
  ['011100', 8_000],
  ['01010', 400],
];

function cellChar(board, x, y, color) {
  if (!inBounds(x, y)) return '3';
  const value = board[index(x, y)];
  if (value === EMPTY) return '0';
  return value === color ? '1' : '2';
}

function lineString(board, x, y, dx, dy, color, radius = 4) {
  let text = '';
  for (let d = -radius; d <= radius; d += 1) text += cellChar(board, x + d * dx, y + d * dy, color);
  return text;
}

function scoreLineString(text) {
  let score = 0;
  for (let i = 0; i <= text.length - 5; i += 1) {
    const window = text.slice(i, i + 5);
    if (window.includes('2') || window.includes('3')) continue;
    let own = 0;
    for (const ch of window) if (ch === '1') own += 1;
    score += POINT_TABLE[own];
  }
  for (const [pattern, value] of OPEN_PATTERNS) {
    let from = 0;
    while (from <= text.length - pattern.length) {
      const at = text.indexOf(pattern, from);
      if (at === -1) break;
      score += value;
      from = at + 1;
    }
  }
  return score;
}

/**
 * Score the point as if `color` played there (the stone is temporarily placed).
 * Higher is better for `color`.
 */
export function pointScore(board, x, y, color) {
  if (!inBounds(x, y) || board[index(x, y)] !== EMPTY) return -Infinity;
  const i = index(x, y);
  const opp = otherColor(color);
  let own = 0;
  let defensive = 0;

  if (color === BLACK) {
    const analysis = analyzePlacement(board, x, y, BLACK);
    if (!analysis.ok || analysis.forbidden) return -Infinity;
    if (analysis.win) own += WIN_SCORE;
  }

  board[i] = color;
  try {
    for (let d = 0; d < 4; d += 1) {
      const [dx, dy] = d === 0 ? [1, 0] : d === 1 ? [0, 1] : d === 2 ? [1, 1] : [1, -1];
      own += scoreLineString(lineString(board, x, y, dx, dy, color));
    }
    if (color === WHITE && findWinAt(board, x, y, WHITE)) own += WIN_SCORE;
  } finally {
    board[i] = EMPTY;
  }

  // What would the opponent gain if they took this point?
  let opponentCanPlay = true;
  if (opp === BLACK) {
    const analysis = analyzePlacement(board, x, y, BLACK);
    if (!analysis.ok || analysis.forbidden) opponentCanPlay = false;
    if (analysis.ok && analysis.win) defensive += WIN_SCORE;
  }

  if (opponentCanPlay) {
    board[i] = opp;
    try {
      for (let d = 0; d < 4; d += 1) {
        const [dx, dy] = d === 0 ? [1, 0] : d === 1 ? [0, 1] : d === 2 ? [1, 1] : [1, -1];
        defensive += scoreLineString(lineString(board, x, y, dx, dy, opp));
      }
      if (opp === WHITE && findWinAt(board, x, y, WHITE)) defensive += WIN_SCORE;
    } finally {
      board[i] = EMPTY;
    }
  }

  const center = 14 - (Math.abs(x - 7) + Math.abs(y - 7));
  return own * 1.05 + defensive * 1.1 + center * 2;
}

function neighborhood(board) {
  let hasStone = false;
  const marked = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (board[index(x, y)] === EMPTY) continue;
      hasStone = true;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny) || board[index(nx, ny)] !== EMPTY) continue;
          marked[index(nx, ny)] = 1;
        }
      }
    }
  }

  if (!hasStone) return [{ x: 7, y: 7 }];
  const cells = [];
  for (let i = 0; i < marked.length; i += 1) {
    if (marked[i]) cells.push({ x: i % BOARD_SIZE, y: Math.floor(i / BOARD_SIZE) });
  }
  return cells;
}

function isLegal(board, x, y, color) {
  if (!inBounds(x, y) || board[index(x, y)] !== EMPTY) return false;
  if (color !== BLACK) return true;
  const analysis = analyzePlacement(board, x, y, BLACK);
  return analysis.ok && !analysis.forbidden;
}

function winningMoves(board, color, cells) {
  const wins = [];
  for (const cell of cells) {
    const analysis = analyzePlacement(board, cell.x, cell.y, color);
    if (analysis.ok && analysis.win) wins.push(cell);
  }
  return wins;
}

function generateCandidates(board, color, limit) {
  const cells = neighborhood(board);
  const scored = [];
  for (const cell of cells) {
    if (!isLegal(board, cell.x, cell.y, color)) continue;
    scored.push({ x: cell.x, y: cell.y, score: pointScore(board, cell.x, cell.y, color) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function evaluateBoard(board, color) {
  const opp = otherColor(color);
  let score = 0;

  const countWindow = (x, y, dx, dy) => {
    let own = 0;
    let other = 0;
    for (let k = 0; k < 5; k += 1) {
      const value = board[index(x + k * dx, y + k * dy)];
      if (value === color) own += 1;
      else if (value === opp) other += 1;
    }
    if (own > 0 && other > 0) return;
    if (own > 0) score += BOARD_TABLE[own];
    else if (other > 0) score -= BOARD_TABLE[other] * 1.15;
  };

  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x <= BOARD_SIZE - 5; x += 1) countWindow(x, y, 1, 0);
  }
  for (let x = 0; x < BOARD_SIZE; x += 1) {
    for (let y = 0; y <= BOARD_SIZE - 5; y += 1) countWindow(x, y, 0, 1);
  }
  for (let y = 0; y <= BOARD_SIZE - 5; y += 1) {
    for (let x = 0; x <= BOARD_SIZE - 5; x += 1) countWindow(x, y, 1, 1);
  }
  for (let y = 4; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x <= BOARD_SIZE - 5; x += 1) countWindow(x, y, 1, -1);
  }

  return score;
}

function search(board, color, depth, alpha, beta, deadline) {
  if (depth <= 0 || Date.now() >= deadline) return evaluateBoard(board, color);

  const candidates = generateCandidates(board, color, depth >= 2 ? 9 : 7);
  if (candidates.length === 0) return evaluateBoard(board, color);

  let best = NEG_INF;
  for (const candidate of candidates) {
    if (Date.now() >= deadline) break;
    const i = index(candidate.x, candidate.y);
    board[i] = color;
    let value;
    if (findWinAt(board, candidate.x, candidate.y, color)) {
      value = WIN_SCORE - (10 - depth);
    } else {
      value = -search(board, otherColor(color), depth - 1, -beta, -alpha, deadline);
    }
    board[i] = EMPTY;

    if (value > best) best = value;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best === NEG_INF ? evaluateBoard(board, color) : best;
}

function budgetFor(difficulty) {
  if (difficulty === 'easy') return 25;
  if (difficulty === 'hard') return 150;
  return 70;
}

function searchDepthFor(difficulty) {
  if (difficulty === 'easy') return 0;
  if (difficulty === 'hard') return 3;
  return 2;
}

/**
 * Choose a move for `color`. Returns {x, y} or null when the board is full.
 */
export function chooseMove(board, color, options = {}) {
  const difficulty = options.difficulty || 'normal';
  const deadline = Date.now() + budgetFor(difficulty);
  const cells = neighborhood(board);
  if (cells.length === 0) return null;

  // Immediate win always takes priority.
  const wins = winningMoves(board, color, cells);
  if (wins.length > 0) {
    return { x: wins[0].x, y: wins[0].y };
  }

  // Block an immediate loss.
  const opp = otherColor(color);
  const opponentWins = winningMoves(board, opp, cells);
  if (opponentWins.length > 0) {
    let bestBlock = null;
    let bestBlockScore = -Infinity;
    for (const cell of opponentWins) {
      if (!isLegal(board, cell.x, cell.y, color)) continue;
      const score = pointScore(board, cell.x, cell.y, color);
      if (score > bestBlockScore) {
        bestBlockScore = score;
        bestBlock = cell;
      }
    }
    if (bestBlock) return { x: bestBlock.x, y: bestBlock.y };
  }

  const candidates = generateCandidates(board, color, 20);
  if (candidates.length === 0) return null;

  const depth = searchDepthFor(difficulty);
  let best = null;
  let bestScore = NEG_INF;
  const ranked = [];

  for (const candidate of candidates) {
    if (Date.now() >= deadline) break;
    const i = index(candidate.x, candidate.y);
    board[i] = color;
    let value;
    if (findWinAt(board, candidate.x, candidate.y, color)) {
      value = WIN_SCORE;
    } else if (depth === 0) {
      value = candidate.score + (Math.random() * 200);
    } else {
      value = -search(board, opp, depth, NEG_INF, POS_INF, deadline);
      value += Math.min(candidate.score, 2_000_000) * 0.0001;
    }
    board[i] = EMPTY;
    ranked.push({ ...candidate, value });
    if (value > bestScore) {
      bestScore = value;
      best = candidate;
    }
  }

  if (!best) return null;

  if (difficulty === 'easy' && ranked.length > 1) {
    ranked.sort((a, b) => b.value - a.value);
    const pool = ranked.slice(0, Math.min(4, ranked.length));
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return { x: pick.x, y: pick.y };
  }

  return { x: best.x, y: best.y };
}

export const AI_META = Object.freeze({
  winScore: WIN_SCORE,
  budget: budgetFor,
});
