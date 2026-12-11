import test from 'node:test';
import assert from 'node:assert/strict';

import { GameClock } from '../server/core/clock.js';

const TC = { id: 'test', label: '测试', mainMs: 1000, periods: 2, periodMs: 500 };

test('main time decreases only for the active player', () => {
  const clock = new GameClock(TC, 0);
  const black = clock.view('black', 400);
  const white = clock.view('white', 400);
  assert.equal(black.mainLeft, 600);
  assert.equal(black.inByoyomi, false);
  assert.equal(white.mainLeft, 1000);
  assert.equal(clock.snapshot(400).serverNow, 400);
});

test('main time expiry transitions into byoyomi periods', () => {
  const clock = new GameClock(TC, 0);
  const view = clock.view('black', 1300); // 300ms into byoyomi
  assert.equal(view.mainLeft, 0);
  assert.equal(view.inByoyomi, true);
  assert.equal(view.periodsLeft, 2);
  assert.equal(view.periodRemaining, 200);
  assert.equal(view.expired, false);
});

test('byoyomi periods are consumed every periodMs', () => {
  const clock = new GameClock(TC, 0);
  const atBoundary = clock.view('black', 1600); // 600ms into byoyomi
  assert.equal(atBoundary.periodsLeft, 1);
  assert.equal(atBoundary.periodRemaining, 400);
  const last = clock.view('black', 2100);
  assert.equal(last.periodsLeft, 0);
  assert.equal(last.expired, true);
});

test('commit persists elapsed time and starts a fresh view', () => {
  const clock = new GameClock(TC, 0);
  const committed = clock.commit(400);
  assert.equal(committed.mainLeft, 600);
  assert.equal(clock.black.mainLeft, 600);
  assert.equal(clock.black.turnStartedAt, null);
  assert.equal(clock.view('black', 1000).mainLeft, 600);
});

test('clock switches turn and the opponent starts spending time', () => {
  const clock = new GameClock(TC, 0);
  clock.commit(400);
  clock.switchTurn(400);
  assert.equal(clock.turn, 'white');
  assert.equal(clock.view('black', 900).mainLeft, 600);
  assert.equal(clock.view('white', 900).mainLeft, 500);
});

test('expiry is detected while the clock is running', () => {
  const clock = new GameClock(TC, 0);
  assert.equal(clock.isExpired(1999), false);
  assert.equal(clock.isExpired(2000), true);
  clock.stop(2000);
  assert.equal(clock.isExpired(9999), false);
});

test('move exactly at the main-time boundary starts byoyomi without losing a period', () => {
  const clock = new GameClock(TC, 0);
  const view = clock.commit(1000);
  assert.equal(view.mainLeft, 0);
  assert.equal(view.periodsLeft, 2);
  assert.equal(view.expired, false);
  clock.switchTurn(1000);
  assert.equal(clock.turn, 'white');
});

test('a move after all periods are gone is expired', () => {
  const clock = new GameClock(TC, 0);
  const view = clock.commit(2100);
  assert.equal(view.expired, true);
  assert.equal(view.periodsLeft, 0);
});
