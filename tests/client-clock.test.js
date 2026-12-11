import test from 'node:test';
import assert from 'node:assert/strict';

import { ClientClock } from '../client/js/game/clock.js';

const TC = { periodMs: 30_000 };
const SNAPSHOT = 100_000;

function snapshot(overrides = {}) {
  return {
    turn: 'black',
    serverNow: SNAPSHOT,
    black: {
      mainLeft: 60_000,
      periodsLeft: 2,
      periodRemaining: 0,
      inByoyomi: false,
      expired: false,
      ...overrides.black,
    },
    white: {
      mainLeft: 60_000,
      periodsLeft: 2,
      periodRemaining: 0,
      inByoyomi: false,
      expired: false,
      ...overrides.white,
    },
  };
}

function clockWith(overrides = {}, options = {}) {
  const clock = new ClientClock();
  clock.sync(snapshot(overrides), TC, { now: SNAPSHOT, ...options });
  return clock;
}

test('client clock counts down main time and freezes the non-active player', () => {
  const clock = clockWith();
  assert.equal(clock.view('black', 105_000).mainLeft, 55_000);
  assert.equal(clock.view('white', 105_000).mainLeft, 60_000);
});

test('byoyomi starts from the server periodRemaining instead of jumping to a full period', () => {
  const clock = clockWith({
    black: { mainLeft: 0, periodsLeft: 2, periodRemaining: 20_000, inByoyomi: true },
  });
  const afterFiveSeconds = clock.view('black', 105_000);
  assert.equal(afterFiveSeconds.periodRemaining, 15_000);
  assert.equal(afterFiveSeconds.periodsLeft, 2);
});

test('byoyomi consumes periods and expires correctly', () => {
  const clock = clockWith({
    black: { mainLeft: 0, periodsLeft: 2, periodRemaining: 20_000, inByoyomi: true },
  });
  const afterTwentyFiveSeconds = clock.view('black', 125_000);
  assert.equal(afterTwentyFiveSeconds.periodsLeft, 1);
  assert.equal(afterTwentyFiveSeconds.periodRemaining, 25_000);
  assert.equal(afterTwentyFiveSeconds.expired, false);

  const atFiftySeconds = clock.view('black', 150_000);
  assert.equal(atFiftySeconds.periodsLeft, 0);
  assert.equal(atFiftySeconds.expired, true);
});

test('main time transition enters the first byoyomi period with a full period', () => {
  const clock = clockWith({
    black: { mainLeft: 10_000, periodsLeft: 3, inByoyomi: false },
  });
  const intoByo = clock.view('black', 115_000);
  assert.equal(intoByo.mainLeft, 0);
  assert.equal(intoByo.inByoyomi, true);
  assert.equal(intoByo.periodsLeft, 3);
  assert.equal(intoByo.periodRemaining, 25_000);

  const afterThirtySeconds = clock.view('black', 140_000);
  assert.equal(afterThirtySeconds.periodsLeft, 2);
  assert.equal(afterThirtySeconds.periodRemaining, 30_000);
});

test('clock display freezes completely after the game ends', () => {
  const clock = clockWith(
    {
      black: { mainLeft: 40_000, periodsLeft: 2, periodRemaining: 0, inByoyomi: false },
    },
    { running: false },
  );
  const first = clock.view('black', 100_000);
  const muchLater = clock.view('black', 400_000);
  assert.equal(first.mainLeft, 40_000);
  assert.equal(muchLater.mainLeft, 40_000);
  assert.deepEqual(clock.display('black', 400_000).value, '00:40');
});

test('timeout end snapshot is frozen as 00:00 / 超时', () => {
  const clock = clockWith(
    {
      black: { mainLeft: 0, periodsLeft: 0, periodRemaining: 0, inByoyomi: true, expired: false },
    },
    { running: false },
  );
  const view = clock.view('black', 100_000);
  assert.equal(view.expired, true);
  const display = clock.display('black', 200_000);
  assert.equal(display.value, '00:00');
  assert.equal(display.detail, '超时');
});
