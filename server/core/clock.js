// Main time + byoyomi clock. Time only moves for the player whose turn it is;
// the server calls commit() when a move is played, and tick() to detect expiry.

export class PlayerClock {
  constructor({ mainMs, periods, periodMs }) {
    this.initialMainMs = mainMs;
    this.periodMs = periodMs;
    this.maxPeriods = periods;

    this.mainLeft = mainMs;
    this.periodsLeft = periods;

    this.turnStartedAt = null;
    this.turnMainAtStart = mainMs;
    this.turnPeriodsAtStart = periods;
  }

  beginTurn(now) {
    this.turnStartedAt = now;
    this.turnMainAtStart = this.mainLeft;
    this.turnPeriodsAtStart = this.periodsLeft;
  }

  /**
   * Compute the visible clock. `active` means it is this player's turn.
   */
  view(active, now) {
    if (!active || this.turnStartedAt === null) {
      return {
        mainLeft: this.mainLeft,
        periodsLeft: this.periodsLeft,
        periodRemaining: 0,
        inByoyomi: this.mainLeft <= 0,
        expired: false,
      };
    }

    const elapsed = Math.max(0, now - this.turnStartedAt);
    const mainAtStart = this.turnMainAtStart;
    const periodsAtStart = this.turnPeriodsAtStart;

    if (mainAtStart > 0) {
      if (elapsed < mainAtStart) {
        return {
          mainLeft: mainAtStart - elapsed,
          periodsLeft: periodsAtStart,
          periodRemaining: this.periodMs,
          inByoyomi: false,
          expired: false,
        };
      }

      const byoElapsed = elapsed - mainAtStart;
      const periodsLost = Math.floor(byoElapsed / this.periodMs);
      const periodsLeft = periodsAtStart - periodsLost;
      if (periodsLeft <= 0) {
        return { mainLeft: 0, periodsLeft: 0, periodRemaining: 0, inByoyomi: true, expired: true };
      }
      return {
        mainLeft: 0,
        periodsLeft,
        periodRemaining: this.periodMs - (byoElapsed % this.periodMs),
        inByoyomi: true,
        expired: false,
      };
    }

    const periodsLost = Math.floor(elapsed / this.periodMs);
    const periodsLeft = periodsAtStart - periodsLost;
    if (periodsLeft <= 0) {
      return { mainLeft: 0, periodsLeft: 0, periodRemaining: 0, inByoyomi: true, expired: true };
    }
    return {
      mainLeft: 0,
      periodsLeft,
      periodRemaining: this.periodMs - (elapsed % this.periodMs),
      inByoyomi: true,
      expired: false,
    };
  }

  /**
   * Persist the time spent on the current turn. Returns the committed view.
   */
  commit(now) {
    const visible = this.view(true, now);
    this.mainLeft = visible.mainLeft;
    this.periodsLeft = visible.periodsLeft;
    this.turnStartedAt = null;
    this.turnMainAtStart = this.mainLeft;
    this.turnPeriodsAtStart = this.periodsLeft;
    return visible;
  }

  isExpired(now) {
    return this.view(true, now).expired;
  }
}

export class GameClock {
  constructor(timeControl, now = Date.now()) {
    this.timeControl = { ...timeControl };
    this.black = new PlayerClock(timeControl);
    this.white = new PlayerClock(timeControl);
    this.turn = 'black';
    this.startedAt = now;
    this.endedAt = null;
    this.black.beginTurn(now);
  }

  clockFor(color) {
    return color === 'black' ? this.black : this.white;
  }

  activeClock() {
    return this.clockFor(this.turn);
  }

  switchTurn(now) {
    this.turn = this.turn === 'black' ? 'white' : 'black';
    this.activeClock().beginTurn(now);
  }

  view(color, now) {
    const active = this.turn === color && this.endedAt === null;
    return this.clockFor(color).view(active, now);
  }

  snapshot(now = Date.now()) {
    return {
      turn: this.turn,
      black: this.black.view(this.turn === 'black' && this.endedAt === null, now),
      white: this.white.view(this.turn === 'white' && this.endedAt === null, now),
      serverNow: now,
    };
  }

  commit(now) {
    const view = this.activeClock().commit(now);
    return view;
  }

  isExpired(now) {
    if (this.endedAt !== null) return false;
    return this.activeClock().isExpired(now);
  }

  stop(now = Date.now()) {
    this.endedAt = now;
  }
}
