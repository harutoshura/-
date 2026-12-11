export class Store {
  constructor(initialState) {
    this.state = initialState;
    this.listeners = new Set();
  }

  get() {
    return this.state;
  }

  set(patch) {
    if (typeof patch === 'function') {
      this.state = patch(this.state) || this.state;
    } else {
      this.state = { ...this.state, ...patch };
    }
    this.emit();
  }

  update(updater) {
    const next = updater(this.state);
    if (next && next !== this.state) this.state = next;
    this.emit();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (error) {
        console.error('[store]', error);
      }
    }
  }
}
