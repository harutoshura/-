function pad(value) {
  return String(Math.max(0, value)).padStart(2, '0');
}

function formatMain(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${pad(minutes)}:${pad(seconds)}`;
}

export class ClientClock {
  constructor() {
    this.data = null;
    this.offset = 0;
    this.periodMs = 30_000;
    this.syncedWall = 0;
    this.running = true;
  }

  /**
   * @param clocks server clock snapshot
   * @param timeControl { periodMs }
   * @param options { now, running } — tests pass a fake wall clock; the game
   *        controller sets running=false for an ended game so the display freezes.
   */
  sync(clocks, timeControl = null, options = {}) {
    if (!clocks || !clocks.black || !clocks.white) return;
    const wallNow = options.now ?? Date.now();
    this.data = {
      turn: clocks.turn,
      black: { ...clocks.black },
      white: { ...clocks.white },
      serverNow: Number(clocks.serverNow) || wallNow,
    };
    this.offset = this.data.serverNow - wallNow;
    this.syncedWall = wallNow;
    this.running = options.running !== false;
    if (timeControl?.periodMs) this.periodMs = timeControl.periodMs;
  }

  reset() {
    this.data = null;
    this.offset = 0;
    this.running = true;
  }

  stop() {
    this.running = false;
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  isActive(colorName) {
    return Boolean(this.running && this.data && this.data.turn === colorName);
  }

  byoyomiView(base, elapsed, startRemaining = null) {
    // The server sends how much of the current period was already used.
    // Falling back to a full period is only for a snapshot that has no
    // usable periodRemaining (e.g. an old server or a boundary snapshot).
    const start = Number.isFinite(startRemaining) && startRemaining > 0
      ? startRemaining
      : this.periodMs;

    let periodsLeft = base.periodsLeft;
    let periodRemaining;

    if (elapsed < start) {
      periodRemaining = start - elapsed;
    } else {
      const beyond = elapsed - start;
      const periodsLost = 1 + Math.floor(beyond / this.periodMs);
      periodsLeft -= periodsLost;
      periodRemaining = this.periodMs - (beyond % this.periodMs);
    }

    if (periodsLeft <= 0) {
      return { mainLeft: 0, periodsLeft: 0, periodRemaining: 0, inByoyomi: true, expired: true };
    }
    return { mainLeft: 0, periodsLeft, periodRemaining, inByoyomi: true, expired: false };
  }

  view(colorName, now = Date.now()) {
    if (!this.data) return null;
    const base = this.data[colorName];
    if (!base) return null;

    // The game is over: do not keep interpolating a clock in the background.
    if (!this.running) {
      return {
        ...base,
        periodRemaining: base.periodRemaining || 0,
        expired: Boolean(base.expired) || (base.mainLeft <= 0 && base.periodsLeft <= 0),
      };
    }

    if (this.data.turn !== colorName) return { ...base };

    const elapsed = Math.max(0, now + this.offset - this.data.serverNow);
    if (base.expired) return { ...base, expired: true };

    if (base.inByoyomi || base.mainLeft <= 0) {
      // base.periodRemaining is measured at this.data.serverNow, not a full
      // period. This is the key to a smooth byoyomi countdown.
      return this.byoyomiView(base, elapsed, base.inByoyomi ? base.periodRemaining : 0);
    }

    const mainLeft = base.mainLeft - elapsed;
    if (mainLeft > 0) {
      return {
        mainLeft,
        periodsLeft: base.periodsLeft,
        periodRemaining: this.periodMs,
        inByoyomi: false,
        expired: false,
      };
    }

    // Main time ran out since the last sync; the first byoyomi period starts
    // at the moment main time reached zero.
    return this.byoyomiView(base, -mainLeft, this.periodMs);
  }

  display(colorName, now = Date.now()) {
    const view = this.view(colorName, now);
    if (!view) return { value: '--:--', detail: '等待同步', warning: false, expired: false };
    if (view.expired) {
      return { value: '00:00', detail: '超时', warning: true, expired: true };
    }
    if (view.inByoyomi || view.mainLeft <= 0) {
      const seconds = Math.max(0, Math.ceil(view.periodRemaining / 1000));
      return {
        value: `${seconds}s`,
        detail: `读秒 ${view.periodsLeft} 次 · 每手 ${Math.round(this.periodMs / 1000)}s`,
        warning: view.periodsLeft <= 1 || seconds <= 10,
        expired: false,
      };
    }
    return {
      value: formatMain(view.mainLeft),
      detail: view.periodsLeft > 0 ? `主时 · 读秒 ${view.periodsLeft} 次` : '主时',
      warning: view.mainLeft <= 30_000,
      expired: false,
    };
  }
}
