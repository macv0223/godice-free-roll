// Browser-local exclusive capture. If Web Locks is unavailable, fail closed;
// running the same physical socket in two tabs must not post duplicates.
export class TabLease {
  constructor(lockManager, changed = () => {}) {
    this.manager = lockManager;
    this.changed = changed;
    this.name = null;
    this.held = false;
    this.requesting = false;
    this.release = null;
    this.generation = 0;
    this.error = false;
  }

  update(name) {
    if (name !== this.name) {
      this.stop();
      this.name = name;
    }
    if (!name || this.held || this.requesting || this.error) return;
    if (!this.manager?.request) {
      this.error = true;
      this.changed();
      return;
    }
    this.requesting = true;
    const generation = this.generation;
    Promise.resolve().then(() => this.manager.request(name, {mode:"exclusive", ifAvailable:true}, lock => {
      if (generation !== this.generation) return;
      this.requesting = false;
      if (!lock) {
        this.changed();
        return;
      }
      return new Promise(resolve => {
        this.release = resolve;
        this.held = true;
        this.changed();
      });
    })).catch(error => {
      if (generation !== this.generation) return;
      this.requesting = false;
      this.error = true;
      console.warn("[GoDice Free Roll] Lock error", error);
      this.changed();
    });
  }

  stop() {
    this.generation++;
    this.release?.();
    this.release = null;
    this.name = null;
    this.held = false;
    this.requesting = false;
    this.error = false;
    this.changed();
  }
}
