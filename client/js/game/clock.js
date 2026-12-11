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
  }

  sync(clocks, timeControl = null) {
    if (!clocks || !clocks.black || !clocks.white) return;
    this.data = {
      turn: clocks.turn,
      black: { ...clocks.black },
      white: { ...clocks.white },
      serverNow: Number(clocks.serverNow) || Date.now(),
    };
    this.offset = this.data.serverNow - Date.now();
    this.syncedWall = Date.now();
    if (timeControl?.periodMs) this.periodMs = timeControl.periodMs;
  }

  reset() {
    this.data = null;
    this.offset = 0;
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  isActive(colorName) {
    return Boolean(this.data && this.data.turn === colorName);
  }

  view(colorName, now = Date.now()) {
    if (!this.data) return null;
    const base = this.data[colorName];
    if (!base) return null;
    if (this.data.turn !== colorName) return { ...base };

    const elapsed = Math.max(0, now + this.offset - this.data.serverNow);
    if (base.expired) return { ...base, expired: true };

    if (base.inByoyomi || base.mainLeft <= 0) {
      const periodsLost = Math.floor(elapsed / this.periodMs);
      const periodsLeft = base.periodsLeft - periodsLost;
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

    const byoElapsed = -mainLeft;
    const periodsLost = Math.floor(byoElapsed / this.periodMs);
    const periodsLeft = base.periodsLeft - periodsLost;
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
