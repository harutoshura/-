import test from 'node:test';
import assert from 'node:assert/strict';

import { BLACK, WHITE, EMPTY } from '../shared/constants.js';
import {
  analyzePlacement,
  boardFromMoves,
  createBoard,
  findWinAt,
  forbiddenPoints,
  hasAnyLegalMove,
  inBounds,
  index,
} from '../shared/rules.js';

function put(board, color, points) {
  for (const [x, y] of points) board[index(x, y)] = color;
  return board;
}

function place(board, color, x, y) {
  board[index(x, y)] = color;
}

test('black wins with exactly five horizontally', () => {
  const board = createBoard();
  put(board, BLACK, [[3, 7], [4, 7], [5, 7], [6, 7]]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.ok, true);
  assert.equal(result.win, true);
  assert.equal(result.reason, 'five');
  assert.equal(result.winLine.length, 5);
});

test('white wins with five or more in every direction', () => {
  const board = createBoard();
  put(board, WHITE, [[3, 3], [4, 4], [5, 5], [6, 6]]);
  const result = analyzePlacement(board, 7, 7, WHITE);
  assert.equal(result.win, true);
  assert.equal(result.winLine.length, 5);

  const overline = createBoard();
  put(overline, WHITE, [[2, 7], [3, 7], [4, 7], [5, 7], [6, 7]]);
  const six = analyzePlacement(overline, 7, 7, WHITE);
  assert.equal(six.win, true);
  assert.equal(six.winLine.length, 6);
});

test('black overline is a forbidden overline', () => {
  const board = createBoard();
  put(board, BLACK, [[2, 7], [3, 7], [4, 7], [5, 7], [6, 7]]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, false);
  assert.equal(result.forbidden, 'overline');
  assert.deepEqual(result.forbiddenTypes, ['overline']);
});

test('black double four is forbidden', () => {
  const board = createBoard();
  put(board, BLACK, [[4, 7], [5, 7], [6, 7], [7, 4], [7, 5], [7, 6]]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, false);
  assert.equal(result.forbidden, 'double_four');
  assert.ok(result.fourCount >= 2);
});

test('black double three is forbidden', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 7], [6, 7], [7, 5], [7, 6]]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, false);
  assert.equal(result.forbidden, 'double_three');
  assert.ok(result.threeCount >= 2);
});

test('a stale open three on the same line does not count as a new three', () => {
  const board = createBoard();
  // Horizontal open three far away from the move, vertical open three created now.
  put(board, BLACK, [[1, 7], [2, 7], [3, 7], [7, 5], [7, 6]]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, false);
  assert.equal(result.forbidden, null);
});

test('five takes precedence over double four shapes', () => {
  const board = createBoard();
  // Diagonal five, plus horizontal and vertical fours after (7,7).
  put(board, BLACK, [
    [3, 3], [4, 4], [5, 5], [6, 6],
    [4, 7], [5, 7], [6, 7],
    [7, 4], [7, 5], [7, 6],
  ]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, true);
  assert.equal(result.reason, 'five');
  assert.equal(result.forbidden, undefined);
});

test('five takes precedence even when another line is an overline', () => {
  const board = createBoard();
  // Horizontal exact five through (7,7); vertical overline 2..8 through (7,7).
  put(board, BLACK, [
    [3, 7], [4, 7], [5, 7], [6, 7],
    [7, 2], [7, 3], [7, 4], [7, 5], [7, 6], [7, 8],
  ]);
  const result = analyzePlacement(board, 7, 7, BLACK);
  assert.equal(result.win, true);
  assert.equal(result.winLine.length, 5);
});

test('out of bounds and occupied cells are rejected', () => {
  const board = createBoard();
  place(board, WHITE, 0, 0);
  assert.deepEqual(analyzePlacement(board, -1, 0, BLACK), { ok: false, error: 'out_of_board' });
  assert.deepEqual(analyzePlacement(board, 15, 0, BLACK), { ok: false, error: 'out_of_board' });
  assert.deepEqual(analyzePlacement(board, 0, 0, BLACK), { ok: false, error: 'occupied' });
});

test('findWinAt respects exact five for black and 5+ for white', () => {
  const board = createBoard();
  put(board, BLACK, [[2, 7], [3, 7], [4, 7], [5, 7], [6, 7], [7, 7]]);
  assert.equal(findWinAt(board, 5, 7, BLACK), null);
  assert.ok(findWinAt(board, 5, 7, WHITE) === null);

  const white = createBoard();
  put(white, WHITE, [[2, 7], [3, 7], [4, 7], [5, 7], [6, 7], [7, 7]]);
  assert.equal(findWinAt(white, 5, 7, WHITE).length, 6);
});

test('forbiddenPoints finds the double-three intersection', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 7], [6, 7], [7, 5], [7, 6]]);
  const points = forbiddenPoints(board);
  const center = points.find((p) => p.x === 7 && p.y === 7);
  assert.ok(center);
  assert.equal(center.type, 'double_three');
});

test('forbiddenPoints does not flag a legal developing move', () => {
  const board = createBoard();
  put(board, BLACK, [[1, 7], [2, 7], [3, 7], [7, 5], [7, 6]]);
  const points = forbiddenPoints(board);
  assert.equal(points.some((p) => p.x === 7 && p.y === 7), false);
});

test('hasAnyLegalMove works with forbidden-rich boards', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 7], [6, 7], [7, 5], [7, 6]]);
  assert.equal(hasAnyLegalMove(board, BLACK), true);
  assert.equal(hasAnyLegalMove(board, WHITE), true);
});

test('boardFromMoves reconstructs numeric and string colors', () => {
  const board = boardFromMoves([
    { x: 7, y: 7, color: 'black' },
    { x: 8, y: 8, color: 'white' },
    { x: 1, y: 1, color: BLACK },
  ]);
  assert.equal(board[index(7, 7)], BLACK);
  assert.equal(board[index(8, 8)], WHITE);
  assert.equal(board[index(1, 1)], BLACK);
  assert.equal(board[index(0, 0)], EMPTY);
});

test('inBounds handles integers only', () => {
  assert.equal(inBounds(0, 0), true);
  assert.equal(inBounds(14, 14), true);
  assert.equal(inBounds(15, 14), false);
  assert.equal(inBounds(1.5, 2), false);
});
