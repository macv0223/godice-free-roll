import {SUPPORTED_FACES, contextKey} from "./engine.mjs";
const clone = value => JSON.parse(JSON.stringify(value));
const MAX_DICE = 200;
const allowedFace = n => SUPPORTED_FACES.includes(n);
const dieTerm = term => Array.isArray(term?.results) && typeof term.roll === "function";
const formatNeeds = counts => Object.entries(counts).filter(([,n])=>n>0).map(([faces,n])=>n+"d"+faces).join(" + ");
function materialize(captured) {
  if (!captured.damage || !captured.templates?.length) throw new Error("No native damage formula");
  return captured.templates.map(data=>captured.RollClass.fromData(clone(data)));
}

/** Inspect the native formulas, including their critical scaling and damage types.
 * Fail closed for any random expression which cannot be safely bound to a physical die.
 * Standard flat dice formulas, multiple damage components and deterministic
 * arithmetic remain native D&D5e rolls (not re-parsed by this companion).
 */
export function damagePlan(captured) {
  const rolls=materialize(captured), required={}, parts=[];
  let total=0;
  for (const roll of rolls) {
    if (roll._evaluated) throw new Error("Damage template is already evaluated");
    for (const term of roll.terms) {
      if (dieTerm(term)) {
        const {faces,number}=term;
        if (!allowedFace(faces)||!Number.isSafeInteger(number)||number<0||term.results.length||
            (term.minValue!=null&&term.minValue!==1))
          throw new Error("Unsupported die in damage formula");
        required[faces]=(required[faces]??0)+number;
        total+=number;
      } else if (term.isDeterministic!==true && !["NumericTerm","OperatorTerm"].includes(term.constructor?.name)) {
        throw new Error("Unsupported complex damage term");
      }
    }
    parts.push({formula:roll.formula,type:roll.options?.type??null});
  }
  if (total>MAX_DICE) throw new Error("Too many damage dice");
  return {required,parts,formula:parts.map(p=>p.formula+(p.type?" "+p.type:"")).join(" · "),total};
}
function remaining(required,dice) {
  const counts={...required};
  for (const die of dice) counts[die.faces]=(counts[die.faces]??0)-1;
  return Object.fromEntries(Object.entries(counts).filter(([,n])=>n>0));
}
class NeedDamageDie extends Error {}

/** Attempt evaluation of all native, independently typed DamageRolls.
 * Physical dice may arrive in any denomination order. Same-denomination
 * results are consumed in native part/term order, then reroll order.
 * No random fallback is permitted for any damage die, including bonus dice.
 */
export async function evaluateDamagePhysical(captured, dice, plan=damagePlan(captured)) {
  if (!dice.length||dice.length>MAX_DICE||dice.some(d=>!allowedFace(d.faces)||!Number.isSafeInteger(d.value)||d.value<1||d.value>d.faces))
    throw new Error("Invalid physical damage dice");
  const needed=remaining(plan.required,dice);
  if (Object.keys(needed).length) return {pending:true,needed};
  const queues=new Map();
  for (const die of dice) {
    if (!plan.required[die.faces]) throw new Error("Wrong denomination in damage formula");
    const queue=queues.get(die.faces)??[];
    queue.push(die.value);queues.set(die.faces,queue);
  }
  const rolls=materialize(captured);
  const injected=new Map();
  let missing=null,consumed=0;
  // Install per-instance providers only. No global monkey patch.
  for (const roll of rolls) {
    const tracked=[];
    for (let i=0;i<roll.terms.length;i++) {
      const source=roll.terms[i];
      if (!dieTerm(source)) continue;
      const die=new source.constructor({...clone(source.toJSON()),method:"digital",results:[]});
      if (die.faces!==source.faces||die.number!==source.number||die.method!=="digital") throw new Error("Damage die construction changed formula");
      roll.terms[i]=die;
      const used=[];
      tracked.push({die,used});
      die.roll=async function() {
        const queue=queues.get(this.faces);
        if (!queue?.length) { missing=this.faces; throw new NeedDamageDie(); }
        const measured=queue.shift();used.push(measured);consumed++;
        const result={result:measured,active:true};this.results.push(result);return result;
      };
    }
    injected.set(roll,tracked);
  }
  try {
    for (const roll of rolls) await roll.evaluate({allowInteractive:false});
  } catch (err) {
    if (missing!==null&&err instanceof NeedDamageDie) return {pending:true,needed:{[missing]:1}};
    // Do not interpret unrelated evaluation failure as a request for another die.
    throw err;
  }
  if (missing!==null) throw new Error("Damage evaluator swallowed missing physical die");
  if (consumed!==dice.length || [...queues.values()].some(q=>q.length)) throw new Error("Unused physical damage result");
  for (const roll of rolls) {
    const tracked=injected.get(roll), actual=roll.dice??[];
    if (!Number.isFinite(roll.total) || actual.length!==tracked.length || tracked.some(({die,used})=>
      !actual.includes(die)||die.method!=="digital"||die.results.length!==used.length))
      throw new Error("Native damage calculation did not preserve physical dice");
  }
  return {rolls};
}

/** An independent, per-client damage queue. Prime the exact native formulas as
 * soon as a damage action is chosen, and reuse them only for the active context.
 * The roll engine serializes incoming events. Preview and capture share one promise.
 */
export class DamageSession {
  constructor({capture,publish,notify=()=>{},changed=()=>{},now=Date.now}) {
    Object.assign(this,{capture,publish,notify,changed,now});
    this.session=null;
  }
  get count(){return this.session?.dice.length??0}
  get active(){return Boolean(this.session)}
  get prompt(){
    const s=this.session;
    if (!s) return "";
    if (s.error) return s.error;
    if (!s.plan) return "Preparing damage formula…";
    if (!s.plan.total) return "Fixed damage — use the regular sheet roll";
    const need=formatNeeds(s.needed??s.plan.required);
    return s.plan.formula+" · "+(need?"Roll "+need:"Resolving damage…")+(s.dice.length?" ("+s.dice.length+" received)":"");
  }
  cancel(reason){
    const had=this.count;
    this.session=null;
    if(had&&reason)this.notify(reason,"warn");
    this.changed();
  }
  expire(){
    if(this.session?.dice.length&&this.now()-this.session.at>45000)this.cancel("Physical damage expired; roll again.");
  }
  prime(ctx,valid){
    const key=contextKey(ctx);
    if(this.session?.key===key)return this.session.promise;
    if(this.session)this.cancel("Discarded unfinished damage because roll context changed.");
    if(!valid())return Promise.resolve(null);
    const s={key,dice:[],at:this.now(),needed:null,plan:null,error:null};
    this.session=s;
    this.changed();
    s.promise=(async()=>{
      try {
        const captured=await this.capture(ctx);
        if(this.session!==s||!valid()){if(this.session===s)this.cancel();return null;}
        const plan=damagePlan(captured);
        Object.assign(s,{captured,plan,needed:plan.required});
        this.changed();
        return s;
      } catch (error) {
        if(this.session!==s||!valid()){if(this.session===s)this.cancel();return null;}
        console.error("[GoDice Free Roll] Unable to prepare damage",error);
        s.error="Damage unavailable — use the regular sheet roll";
        this.notify("Could not prepare supported physical damage dice. Check the console or use the regular damage roll.","warn");
        this.changed();return s;
      }
    })();
    return s.promise;
  }
  async accept(dice,ctx,valid){
    this.expire();
    const s=await this.prime(ctx,valid);
    if(!s||this.session!==s||!valid()||s.error)return;
    if(!s.plan.total){this.notify("This damage is fixed; use the regular sheet roll.","warn");return;}
    const active=()=>this.session===s&&valid();
    for (const die of dice) {
      if(!active())return;
      if(!(s.needed?.[die.faces]>0)){
        this.notify("Unexpected d"+die.faces+" ignored. Still need "+formatNeeds(s.needed)+".","warn");continue;
      }
      s.dice.push(die);s.at=this.now();
      if(s.dice.length>MAX_DICE){this.cancel("Too many physical damage dice; roll again.");return;}
      // Avoid a replay until the initial required dice are present.
      s.needed={...s.needed,[die.faces]:s.needed[die.faces]-1};
      if(Object.values(s.needed).some(n=>n>0)){this.changed();continue;}
      try{
        const result=await evaluateDamagePhysical(s.captured,s.dice,s.plan);
        if(!active()){if(this.session===s)this.cancel();return;}
        if(result.pending){s.needed=result.needed;this.changed();continue;}
        await this.publish(s.captured,result.rolls,ctx,active);
        if(this.session===s)this.cancel();
        return;
      }catch(error){if(this.session===s)this.cancel();throw error;}
    }
  }
}
