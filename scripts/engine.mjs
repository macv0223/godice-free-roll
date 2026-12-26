// Independent capture engine. No Foundry globals: all side effects are injected.
export const SUPPORTED_FACES = Object.freeze([4, 6, 8, 10, 12, 20, 100]);
export const VISIBILITIES = Object.freeze(["public", "gm", "blind", "self"]);

export function normalizeDie(event) {
  const die = event?.die;
  if (!die || die.shell == null || die.value == null) return null;
  const shell = String(die.shell).trim().toLowerCase();
  if (!/^d?\d+$/.test(shell)) return null;
  const faces = Number(shell.replace(/^d/, ""));
  const v = die.value;
  if (typeof v !== "number" && (typeof v !== "string" || !/^\d+$/.test(v.trim()))) return null;
  const value = Number(v);
  if (!SUPPORTED_FACES.includes(faces) || !Number.isInteger(value) || value < 1 || value > faces) return null;
  return Object.freeze({
    id: die.id == null ? null : String(die.id),
    faces,
    value
  });
}

export function normalizeVisibility(mode) {
  const aliases = {publicroll: "public", gmroll: "gm", blindroll: "blind", selfroll: "self"};
  const resolved = aliases[mode] ?? mode;
  return VISIBILITIES.includes(resolved) ? resolved : "self";
}

export function groupDice(dice) {
  const groups = new Map();
  for (const {faces, value} of dice) {
    if (!SUPPORTED_FACES.includes(faces) || !Number.isInteger(value) || value < 1 || value > faces) {
      throw new Error("Invalid physical die result");
    }
    if (!groups.has(faces)) groups.set(faces, []);
    groups.get(faces).push(value);
  }
  return [...groups].map(([faces, values]) => ({faces, values}));
}

export function contextKey(context) {
  return JSON.stringify([context.mode, context.speaker?.scene ?? null,
    context.speaker?.actor ?? null, context.speaker?.token ?? null,
    context.speaker?.alias ?? null, context.tokenKey ?? null,
    context.choice?.id ?? null, context.choice?.ability ?? null, context.advantage ?? null]);
}

/** Debounces finished rolls, suppresses repeated transmissions, and yields to requested rolls.
 * No roll is ever produced from an invalid payload or reconnection event.
 */
export class FreeRollEngine {
  constructor({eligible, nativePending, context, delay, publish, notify = () => {},
    now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
    changed = () => {}}) {
    Object.assign(this, {eligible, nativePending, context, delay, publish, notify, now, setTimer, clearTimer, changed});
    this.pending = [];
    this.batchContext = null;
    this.timer = null;
    this.lastEnd = new Map();
    this.rolling = new Map();
    this.rollContexts = new Map();
    this.generation = 0;
    this.chain = Promise.resolve();
  }

  get count() { return this.pending.length; }

  start(event) {
    const id = event?.die?.id;
    if (id != null) {
      const key = String(id), now = this.now();
      if (!this.rolling.has(key) || now-this.rolling.get(key)>30000) {
        this.rollContexts.set(key, {key:contextKey(this.context()), generation:this.generation});
        if (this.rollContexts.size > 128) this.rollContexts.delete(this.rollContexts.keys().next().value);
      }
      this.rolling.set(key, now);
      if (this.rolling.size > 128) this.rolling.delete(this.rolling.keys().next().value);
    }
    // If the user's next throw starts while a batch is waiting, extend the idle
    // window only when the die is distinct. A repeated throw starts a new batch.
    if (id != null && this.pending.some(d => d.id === String(id))) {
      this.flush();
    }
  }

  end(event) {
    const id = event?.die?.id == null ? null : String(event.die.id);
    const beganContext = id === null ? null : this.rollContexts.get(id);
    if (id !== null) this.rollContexts.delete(id);
    if (!this.eligible()) { if(id !== null) this.rolling.delete(id); return false; }
    // The official GoDice resolver receives the same event. Never make a bonus roll.
    if (this.nativePending()) {
      if (id !== null) this.rolling.delete(id);
      this.cancel("Discarded queued free dice because Foundry is resolving a requested roll.");
      return false;
    }
    const die = normalizeDie(event);
    if (!die) {
      this.notify("Unsupported or invalid GoDice result ignored. Check the shell in the mobile app.", "warn");
      return false;
    }

    const clock = this.now();
    if (die.id !== null) {
      const last = this.lastEnd.get(die.id);
      const began = this.rolling.get(die.id);
      const freshStart = began != null && (!last || began >= last.at);
      this.rolling.delete(die.id);
      if (!freshStart && last && clock - last.at < 1000 &&
          last.value === die.value && last.faces === die.faces) return false;
      this.lastEnd.set(die.id, {at:clock, value:die.value, faces:die.faces});
      if (this.lastEnd.size > 128) this.lastEnd.delete(this.lastEnd.keys().next().value);
    }

    const ctx = this.context();
    if (beganContext && (beganContext.key!==contextKey(ctx) || beganContext.generation!==this.generation)) {
      this.notify("Physical die ignored because the token, action, or roll state changed while it was rolling.","warn");
      return false;
    }
    if (this.batchContext && contextKey(ctx) !== contextKey(this.batchContext)) {
      // Do not publish an old public batch after a privacy/speaker change.
      this.cancel("Discarded queued dice after the roll visibility or speaker changed.");
    }
    // Without a start event, a repeated physical die still must be a new throw.
    if (die.id !== null && this.pending.some(d => d.id === die.id)) this.flush();
    if (!this.batchContext) this.batchContext = ctx;
    this.pending.push(die);
    this.changed();
    const wait = Math.max(0, Math.min(2500, Number(this.delay()) || 0));
    if (this.pending.length >= 50 || wait === 0) this.flush();
    else {
      this.clear();
      this.timer = this.setTimer(() => this.flush(), wait);
    }
    return true;
  }

  clear() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  cancel(reason = null) {
    const count = this.pending.length;
    this.generation++;
    this.clear();
    this.pending = [];
    this.batchContext = null;
    this.changed();
    if (count && reason) this.notify(reason, "warn");
  }

  flush() {
    this.clear();
    if (!this.pending.length) return this.chain;
    const dice = this.pending.splice(0);
    const context = this.batchContext;
    this.batchContext = null;
    const generation = this.generation;
    this.changed();

    const valid = () => generation === this.generation && this.eligible() &&
      !this.nativePending() && contextKey(context) === contextKey(this.context());
    this.chain = this.chain.then(async () => {
      if (!valid()) {
        this.notify("Free roll discarded because the connection, visibility, speaker, or roll state changed.", "warn");
        return;
      }
      await this.publish(dice, context, valid);
      this.lastError=null;
    }).catch(error => {
      console.error("[GoDice Free Roll] Unable to publish physical roll", error);
      const stage=error?.stage??"Physical roll";
      const detail=String(error?.message??error).replace(/\s+/g," ").slice(0,160);
      this.lastError={stage,detail};
      this.notify(stage+" failed: "+detail+". No replacement roll posted.", "error");
    });
    return this.chain;
  }
}
