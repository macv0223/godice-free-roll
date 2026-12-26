import {groupDice} from "./engine.mjs";

/** Is this fulfillment method safe to display as an ordinary digital die?
 * Foundry's DiceTerm#method is an accessor that only stores keys registered in
 * CONFIG.Dice.fulfillment.methods. "digital" is not one of them, so assigning
 * it leaves the method undefined. Never require it to read back as "digital";
 * only reject methods that would still wait for a person or physical device.
 */
export function isDisplayMethod(method){
  if(method==null||method==="digital")return true;
  return globalThis.CONFIG?.Dice?.fulfillment?.methods?.[method]?.interactive===false;
}

// The result was obtained from physical hardware. Represent it using a digital
// display term so DSN animates it, and explicitly label its source in chat.
// Never post if the reconstructed roll differs from the measured outcome.
function validate(roll, groups, flat=0) {
  const total = groups.reduce((n, g) => n + g.values.reduce((s,v) => s+v, 0), 0);
  if (roll.total !== total + flat) return false;
  const expected = groups.flatMap(g => g.values.map(v => g.faces + ":" + v)).sort();
  const actual = (roll.dice ?? []).flatMap(d => {
    if (d.method && d.method !== "digital") return ["unexpected-method:" + d.method];
    return (d.results ?? []).filter(r => r.active !== false && !r.discarded)
      .map(r => d.faces + ":" + r.result);
  }).sort();
  return expected.length === actual.length && expected.every((v,i) => v === actual[i]);
}

/**
 * Uses v14's documented pre-cast dice terms. A serialization fallback handles
 * builds or systems that do not preserve pre-cast terms during evaluation.
 * The fallback creates only an invisible minimized template; it is never sent.
 */
export async function buildPhysicalRoll(dice, {RollClass, Die, OperatorTerm, NumericTerm}, {flat=0}={}) {
  if(!Number.isFinite(flat))throw Error("Invalid flat modifier");
  const groups = groupDice(dice);
  if (!groups.length) throw new Error("No physical results");
  let primaryError;
  try {
    const terms = [];
    for (const group of groups) {
      if (terms.length) terms.push(new OperatorTerm({operator:"+"}));
      terms.push(new Die({number:group.values.length, faces:group.faces, method:"digital",
        results:group.values.map(result => ({result, active:true}))}));
    }
    if(flat){
      terms.push(new OperatorTerm({operator:flat<0?"-":"+"}),new NumericTerm({number:Math.abs(flat)}));
    }
    const roll = RollClass.fromTerms(terms);
    if (roll.total == null) await roll.evaluate({allowInteractive:false});
    if (validate(roll, groups, flat)) return roll;
    primaryError = new Error("Pre-cast results were not preserved");
  } catch (err) { primaryError = err; }

  try {
    // Capture the real v14 serialization schema rather than guessing fields.
    const formula = groups.map(g => g.values.length + "d" + g.faces).join(" + ") + (flat? (flat<0?" - ":" + ")+Math.abs(flat):"");
    const template = new RollClass(formula);
    await template.evaluate({allowInteractive:false, minimize:true});
    const data = JSON.parse(JSON.stringify(template.toJSON()));
    const serializedDice = (data.terms ?? []).filter(t => Array.isArray(t.results));
    if (serializedDice.length !== groups.length) throw new Error("Unsupported serialized roll layout");
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i], term = serializedDice[i];
      if (Number(term.faces) !== g.faces || Number(term.number) !== g.values.length) {
        throw new Error("Serialized die mismatch");
      }
      term.method = "digital";
      term.results = g.values.map(result => ({result, active:true}));
    }
    data.total = groups.reduce((n,g) => n + g.values.reduce((s,v) => s+v,0),0)+flat;
    const roll = RollClass.fromData(data);
    if (!validate(roll, groups, flat)) throw new Error("Reconstructed roll failed verification");
    return roll;
  } catch (err) {
    throw new Error("Could not represent exact physical dice in Foundry", {cause: {primaryError, fallback:err}});
  }
}
