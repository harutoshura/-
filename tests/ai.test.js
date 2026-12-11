import test from 'node:test';
import assert from 'node:assert/strict';

import { BLACK, WHITE } from '../shared/constants.js';
import { analyzePlacement, createBoard, index } from '../shared/rules.js';
import { chooseMove } from '../server/core/ai.js';

function put(board, color, points) {
  for (const [x, y] of points) board[index(x, y)] = color;
  return board;
}

function moveIsLegal(board, color, move) {
  const analysis = analyzePlacement(board, move.x, move.y, color);
  return analysis.ok && !analysis.forbidden;
}

test('AI opens at the center on an empty board', () => {
  const board = createBoard();
  assert.deepEqual(chooseMove(board, BLACK, { difficulty: 'normal' }), { x: 7, y: 7 });
});

test('AI takes an immediate five', () => {
  const board = createBoard();
  put(board, BLACK, [[3, 7], [4, 7], [5, 7], [6, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  const analysis = analyzePlacement(board, move.x, move.y, BLACK);
  assert.equal(analysis.ok, true);
  assert.equal(analysis.win, true);
});

test('AI blocks the opponent immediate five', () => {
  const board = createBoard();
  put(board, WHITE, [[3, 7], [4, 7], [5, 7], [6, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 2 || move.x === 7, `expected block at 2 or 7, got ${move.x}`);
  assert.equal(moveIsLegal(board, BLACK, move), true);
});

test('AI never chooses a black forbidden point', () => {
  const board = createBoard();
  // Double-three intersection at (7,7).
  put(board, BLACK, [[5, 7], [6, 7], [7, 5], [7, 6]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.notDeepEqual(move, { x: 7, y: 7 });
  assert.equal(moveIsLegal(board, BLACK, move), true);
});

test('AI returns a legal move for white on a crowded board', () => {
  const board = createBoard();
  put(board, BLACK, [[7, 7], [8, 8], [6, 8], [9, 7], [5, 5]]);
  put(board, WHITE, [[7, 8], [8, 7], [6, 7], [9, 8], [5, 6]]);
  const move = chooseMove(board, WHITE, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(moveIsLegal(board, WHITE, move), true);
});

test('AI blocks an opponent open three instead of ignoring it', () => {
  const board = createBoard();
  put(board, WHITE, [[5, 7], [6, 7], [7, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 4 || move.x === 8, `expected block at 4 or 8, got ${move.x}`);
  assert.equal(moveIsLegal(board, BLACK, move), true);
});

test('AI blocks a broken open three', () => {
  const board = createBoard();
  put(board, WHITE, [[5, 7], [6, 7], [8, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.deepEqual(move, { x: 7, y: 7 });
});

test('AI as white blocks black open three', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 7], [6, 7], [7, 7], [1, 1]]);
  put(board, WHITE, [[7, 8], [8, 8]]);
  const move = chooseMove(board, WHITE, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 4 || move.x === 8, `expected block at 4 or 8, got ${move.x}`);
});

test('AI prefers making its own open four over blocking an open three', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 5], [6, 5], [7, 5]]);
  put(board, WHITE, [[5, 7], [6, 7], [7, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 5);
  assert.ok(move.x === 4 || move.x === 8, `expected open four at 4 or 8, got ${move.x}`);
});

test('AI creates its own open four when the opponent has no immediate threat', () => {
  const board = createBoard();
  put(board, BLACK, [[5, 7], [6, 7], [7, 7]]);
  put(board, WHITE, [[1, 1], [2, 2]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 4 || move.x === 8, `expected open four at 4 or 8, got ${move.x}`);
});

test('AI blocks an opponent four', () => {
  const board = createBoard();
  put(board, WHITE, [[5, 7], [6, 7], [7, 7], [8, 7]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 4 || move.x === 9, `expected block at 4 or 9, got ${move.x}`);
});

test('AI difficulty levels all return a legal move within a loose time budget', () => {
  const board = createBoard();
  put(board, BLACK, [[7, 7], [8, 8], [6, 8]]);
  put(board, WHITE, [[7, 8], [8, 7], [6, 7], [9, 9]]);
  for (const difficulty of ['easy', 'normal', 'hard']) {
    const started = Date.now();
    const move = chooseMove(board, BLACK, { difficulty });
    const elapsed = Date.now() - started;
    assert.ok(move, `${difficulty} should return a move`);
    assert.equal(moveIsLegal(board, BLACK, move), true);
    assert.ok(elapsed < 1500, `${difficulty} took ${elapsed}ms`);
  }
});

test('AI returns a legal fallback even with a tiny time budget', () => {
  const board = createBoard();
  put(board, BLACK, [[7, 7], [8, 8], [6, 8], [9, 7], [5, 5]]);
  put(board, WHITE, [[7, 8], [8, 7], [6, 7], [9, 8], [5, 6]]);
  const move = chooseMove(board, BLACK, { difficulty: 'hard', timeBudgetMs: 1 });
  assert.ok(move);
  assert.equal(moveIsLegal(board, BLACK, move), true);
});

test('AI accepts the string color names used by the game engine', () => {
  const board = createBoard();
  put(board, WHITE, [[5, 7], [6, 7], [7, 7]]);
  const move = chooseMove(board, 'black', { difficulty: 'normal' });
  assert.ok(move);
  assert.equal(move.y, 7);
  assert.ok(move.x === 4 || move.x === 8, `expected block at 4 or 8, got ${move.x}`);
});

test('AI prefers winning over blocking when both are available', () => {
  const board = createBoard();
  put(board, BLACK, [[3, 7], [4, 7], [5, 7], [6, 7]]);
  put(board, WHITE, [[3, 8], [4, 8], [5, 8], [6, 8]]);
  const move = chooseMove(board, BLACK, { difficulty: 'normal' });
  assert.ok(move);
  const analysis = analyzePlacement(board, move.x, move.y, BLACK);
  assert.equal(analysis.win, true);
});
