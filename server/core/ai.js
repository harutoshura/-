// Server-side Gomoku AI for practice games and online AI takeover.
//
// Strength strategy:
//   1. immediate win
//   2. block opponent immediate win
//   3. create an open four / double-four (unanswerable)
//   4. block opponent's open-four-creating move (i.e. an existing open three)
//   5. alpha-beta search with a pattern-based evaluation
//
// All moves are still validated by the authoritative game engine. This module
// never keeps a move that is forbidden for Black.

import { BLACK, BOARD_SIZE, EMPTY, WHITE, otherColor } from '../../shared/constants.js';
import { analyzePlacement, findWinAt, index, inBounds } from '../../shared/rules.js';

const DIRECTIONS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const WIN_SCORE = 1_000_000_000_000;
const NEG_INF = -Infinity;
const POS_INF = Infinity;

// Higher = more dangerous. Values are intentionally far below WIN_SCORE.
const PATTERN_SCORES = [
  ['11111', 100_000_000],
  ['011110', 12_000_000],
  ['011112', 1_200_000],
  ['211110', 1_200_000],
  ['11110', 900_000],
  ['01111', 900_000],
  ['11011', 900_000],
  ['10111', 900_000],
  ['11101', 900_000],
  ['01110', 120_000],
  ['011010', 90_000],
  ['010110', 90_000],
  ['001110', 18_000],
  ['011100', 18_000],
  ['001100', 2_000],
  ['011000', 2_000],
  ['000110', 2_000],
  ['01010', 1_000],
];

const LINES = buildLines();

function normalizeColor(color) {
  if (color === BLACK || color === 'black') return BLACK;
  if (color === WHITE || color === 'white') return WHITE;
  return EMPTY;
}

function buildLines() {
  const lines = [];
  for (const [dx, dy] of DIRECTIONS) {
    for (let y = 0; y < BOARD_SIZE; y += 1) {
      for (let x = 0; x < BOARD_SIZE; x += 1) {
        if (inBounds(x - dx, y - dy)) continue;
        const cells = [];
        let cx = x;
        let cy = y;
        while (inBounds(cx, cy)) {
          cells.push(index(cx, cy));
          cx += dx;
          cy += dy;
        }
        if (cells.length >= 5) lines.push(cells);
      }
    }
  }
  return lines;
}

function lineText(board, line, color) {
  let text = '';
  for (const i of line) {
    const value = board[i];
    text += value === EMPTY ? '0' : value === color ? '1' : '2';
  }
  return text;
}

function scoreText(text) {
  let score = 0;
  for (const [pattern, value] of PATTERN_SCORES) {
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

function lineString(board, x, y, dx, dy, color, radius = 4) {
  let text = '';
  for (let d = -radius; d <= radius; d += 1) {
    const nx = x + d * dx;
    const ny = y + d * dy;
    if (!inBounds(nx, ny)) {
      text += '3';
      continue;
    }
    const value = board[index(nx, ny)];
    text += value === EMPTY ? '0' : value === color ? '1' : '2';
  }
  return text;
}

function isLegal(board, x, y, color) {
  if (!inBounds(x, y) || board[index(x, y)] !== EMPTY) return false;
  if (color !== BLACK) return true;
  const analysis = analyzePlacement(board, x, y, BLACK);
  return analysis.ok && !analysis.forbidden;
}

/**
 * Empty points q on the lines through a just-played stone p that would make an
 * exact five containing p. The board must already contain the stone at p.
 */
function countWinningPointsThrough(board, px, py, color) {
  const seen = new Set();
  const perDir = [0, 0, 0, 0];
  let total = 0;

  for (let d = 0; d < DIRECTIONS.length; d += 1) {
    const [dx, dy] = DIRECTIONS[d];
    for (let offset = -4; offset <= 4; offset += 1) {
      if (offset === 0) continue;
      const qx = px + offset * dx;
      const qy = py + offset * dy;
      if (!inBounds(qx, qy)) continue;
      const qi = index(qx, qy);
      if (board[qi] !== EMPTY) continue;

      board[qi] = color;
      const line = findWinAt(board, qx, qy, color);
      board[qi] = EMPTY;

      if (!line || !line.some((cell) => cell.x === px && cell.y === py)) continue;
      if (seen.has(qi)) continue;
      seen.add(qi);
      perDir[d] += 1;
      total += 1;
    }
  }

  return { total, perDir };
}

/**
 * What a hypothetical move at (x,y) would create for `color`.
 * `openFour` means at least two winning replies (a real open four or a
 * double-four), which is effectively a forced win.
 */
function moveThreat(board, x, y, color) {
  if (!inBounds(x, y) || board[index(x, y)] !== EMPTY) return null;
  const analysis = analyzePlacement(board, x, y, color);
  if (!analysis.ok || analysis.forbidden) return null;
  if (analysis.win) return { win: true, four: true, openFour: false, total: 0, perDir: [0, 0, 0, 0] };

  const i = index(x, y);
  board[i] = color;
  try {
    const points = countWinningPointsThrough(board, x, y, color);
    return {
      win: false,
      four: points.total > 0,
      openFour: points.total >= 2,
      total: points.total,
      perDir: points.perDir,
    };
  } finally {
    board[i] = EMPTY;
  }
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

function scanThreats(board, color, cells, deadline = Infinity) {
  const wins = [];
  const openFours = [];
  const fours = [];
  for (const cell of cells) {
    if (Date.now() >= deadline) break;
    const threat = moveThreat(board, cell.x, cell.y, color);
    if (!threat) continue;
    if (threat.win) wins.push(cell);
    else if (threat.openFour) openFours.push(cell);
    else if (threat.four) fours.push(cell);
  }
  return { wins, openFours, fours };
}

/**
 * Point score used for candidate ordering and shallow evaluation.
 */
export function pointScore(board, x, y, color) {
  color = normalizeColor(color);
  if (!color || !inBounds(x, y) || board[index(x, y)] !== EMPTY) return NEG_INF;
  const i = index(x, y);
  const analysis = analyzePlacement(board, x, y, color);
  if (!analysis.ok || analysis.forbidden) return NEG_INF;

  let own = analysis.win ? WIN_SCORE : 0;
  board[i] = color;
  try {
    for (const [dx, dy] of DIRECTIONS) own += scoreText(lineString(board, x, y, dx, dy, color));
  } finally {
    board[i] = EMPTY;
  }

  const opp = otherColor(color);
  let defense = 0;
  let opponentCanPlay = true;
  if (opp === BLACK) {
    const opponentAnalysis = analyzePlacement(board, x, y, BLACK);
    if (!opponentAnalysis.ok || opponentAnalysis.forbidden) opponentCanPlay = false;
    else if (opponentAnalysis.win) defense += WIN_SCORE;
  }

  if (opponentCanPlay) {
    board[i] = opp;
    try {
      for (const [dx, dy] of DIRECTIONS) defense += scoreText(lineString(board, x, y, dx, dy, opp));
      if (findWinAt(board, x, y, opp)) defense += WIN_SCORE;
    } finally {
      board[i] = EMPTY;
    }
  }

  const center = 14 - (Math.abs(x - 7) + Math.abs(y - 7));
  return own * 1.05 + defense * 1.15 + center * 2;
}

function evaluateBoard(board, color) {
  const opp = otherColor(color);
  let score = 0;
  for (const line of LINES) {
    score += scoreText(lineText(board, line, color));
    score -= scoreText(lineText(board, line, opp)) * 1.15;
  }
  return score;
}

function generateCandidates(board, color, limit, deadline = Infinity) {
  const cells = neighborhood(board);
  const scored = [];
  for (const cell of cells) {
    if (Date.now() >= deadline) break;
    const score = pointScore(board, cell.x, cell.y, color);
    if (score === NEG_INF) continue;
    scored.push({ x: cell.x, y: cell.y, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function pickBestPoint(board, color, points, deadline = Infinity) {
  let best = null;
  let bestScore = NEG_INF;
  for (const point of points) {
    if (Date.now() >= deadline) break;
    const score = pointScore(board, point.x, point.y, color);
    if (score > bestScore) {
      bestScore = score;
      best = point;
    }
  }
  return best;
}

function fallbackLegalMove(board, color, cells) {
  for (const cell of cells) {
    if (isLegal(board, cell.x, cell.y, color)) return { x: cell.x, y: cell.y };
  }
  return null;
}

/**
 * Block a threat. If there are several candidate blocks, prefer the one that
 * leaves the fewest opponent follow-up threats.
 */
function chooseBlock(board, color, points, opponent, deadline = Infinity) {
  let best = null;
  let bestScore = NEG_INF;
  const multiple = points.length > 1;

  for (const point of points) {
    if (Date.now() >= deadline) break;
    if (!isLegal(board, point.x, point.y, color)) continue;
    const i = index(point.x, point.y);

    let remaining = 0;
    if (multiple) {
      board[i] = color;
      const after = scanThreats(board, opponent, neighborhood(board), deadline);
      remaining = after.wins.length * 2 + after.openFours.length;
      board[i] = EMPTY;
    }

    const score = -remaining * 1_000_000_000 + pointScore(board, point.x, point.y, color);
    if (score > bestScore) {
      bestScore = score;
      best = point;
    }
  }

  return best;
}

function search(board, color, depth, alpha, beta, deadline) {
  if (depth <= 0 || Date.now() >= deadline) return evaluateBoard(board, color);

  const candidates = generateCandidates(board, color, depth >= 3 ? 9 : 7, deadline);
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
  if (difficulty === 'easy') return 40;
  if (difficulty === 'hard') return 260;
  return 140;
}

function depthFor(difficulty) {
  if (difficulty === 'easy') return 0;
  if (difficulty === 'hard') return 3;
  return 2;
}

/**
 * Choose a move for `color`. Returns {x, y} or null when the board is full.
 */
export function chooseMove(board, color, options = {}) {
  const colorNumber = normalizeColor(color);
  if (!colorNumber) return null;
  return chooseMoveInternal(board, colorNumber, options);
}

function chooseMoveInternal(board, color, options = {}) {
  const difficulty = options.difficulty || 'normal';
  const deadline = Date.now() + (options.timeBudgetMs || budgetFor(difficulty));
  const cells = neighborhood(board);
  if (cells.length === 0) return null;

  const aiThreats = scanThreats(board, color, cells, deadline);
  if (aiThreats.wins.length > 0) {
    return pickBestPoint(board, color, aiThreats.wins, deadline) || aiThreats.wins[0];
  }

  const opp = otherColor(color);
  const opponentThreats = scanThreats(board, opp, cells, deadline);
  if (opponentThreats.wins.length > 0) {
    return chooseBlock(board, color, opponentThreats.wins, opp, deadline) || fallbackLegalMove(board, color, cells);
  }

  if (aiThreats.openFours.length > 0) {
    return pickBestPoint(board, color, aiThreats.openFours, deadline) || fallbackLegalMove(board, color, cells);
  }

  if (opponentThreats.openFours.length > 0) {
    const block = chooseBlock(board, color, opponentThreats.openFours, opp, deadline);
    if (block) return block;
  }

  const candidates = generateCandidates(board, color, 24, deadline);
  if (candidates.length === 0) return fallbackLegalMove(board, color, cells);

  const depth = depthFor(difficulty);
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

  if (!best) return fallbackLegalMove(board, color, cells);

  if (difficulty === 'easy' && ranked.length > 1) {
    ranked.sort((a, b) => b.value - a.value);
    const pool = ranked.slice(0, Math.min(3, ranked.length));
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return { x: pick.x, y: pick.y };
  }

  return { x: best.x, y: best.y };
}

export const AI_META = Object.freeze({
  winScore: WIN_SCORE,
  budget: budgetFor,
  depth: depthFor,
});
