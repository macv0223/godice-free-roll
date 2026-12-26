import {SUPPORTED_FACES, contextKey} from "./engine.mjs";
import {PhysicalBinding,freshNative,atStage,NeedPhysicalDie,serializedAdditiveRoll} from "./physical-binding.mjs";
import {resolveNativeTerms} from "./resolved-roll.mjs";
const MAX_DICE = 200;
const allowedFace = n => SUPPORTED_FACES.includes(n);
const dieTerm = term => Array.isArray(term?.results) && typeof term.roll === "function";
const formatNeeds = counts => Object.entries(counts).filter(([,n])=>n>0).map(([faces,n])=>n+"d"+faces).join(" + ");
function materialize(captured) {
  if (!captured.damage || !captured.templates?.length) throw new Error("No native damage formula");
  return captured.templates.map((_,index)=>freshNative(captured,index));
}

/** Inspect the native formulas, including their critical scaling and damage types.
 * Fail closed for any random expression which cannot be safely bound to a physical die.
 * Standard flat dice formulas, multiple damage components and deterministic
 * arithmetic remain native D&D5e rolls (not re-parsed by this companion).
 */
export function damagePlan(captured) {
  const rolls=captured.nativeTemplates??materialize(captured), required={}, parts=[];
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
/** Collect physical dice across denominations, retain native damage types
 * and validate outcomes even when Foundry rebuilds its AST terms.
 */
function makeQueues(dice,plan){
  const queues=new Map();
  for(const die of dice){
    if(!plan.required[die.faces])throw Error("Wrong denomination in damage formula");
    const queue=queues.get(die.faces)??[];queue.push(die.value);queues.set(die.faces,queue);
  }
  return queues;
}
async function evaluateDamageAttempt(captured,dice,plan,options){
  const queues=makeQueues(dice,plan),rolls=materialize(captured);
  // If any component can reroll, pre-casting a later same-faced term
  // would steal earlier physical outcomes. Bind all dice in evaluation order.
  const dynamic=rolls.some(r=>r.terms.some(t=>dieTerm(t)&&(t.modifiers?.length||t.modifier)));
  const provider=new PhysicalBinding({...options,precast:options.precast&&!dynamic});
  try{
    const tracked=new Map();
    for(const roll of rolls){
      const bindings=[];
      for(let i=0;i<roll.terms.length;i++){
        const source=roll.terms[i];
        if(!dieTerm(source))continue;
        const {die,binding}=provider.bind(source,faces=>queues.get(faces)?.shift());
        if(die.number!==source.number)throw Error("Damage dice count changed");
        roll.terms[i]=die;bindings.push(binding);
      }
      tracked.set(roll,bindings);
    }
    for(const roll of rolls)await roll.evaluate({allowInteractive:false});
    if(provider.missing!==null)throw Error("Damage evaluator swallowed missing physical die");
    if([...queues.values()].some(q=>q.length))throw Error("Unused physical damage result");
    for(const roll of rolls){
      const actual=roll.dice??[],bindings=tracked.get(roll);
      if(actual.length!==bindings.length)throw Error("Native damage dice layout changed");
      bindings.forEach((binding,i)=>provider.verify(actual[i],binding));
    }
    return {rolls:rolls.map(r=>provider.display(r,captured))};
  }catch(error){
    if(provider.missing!==null&&error instanceof NeedPhysicalDie)return {pending:true,needed:{[provider.missing]:1}};
    throw error;
  }finally{provider.close();}
}
export async function evaluateDamagePhysical(captured,dice,plan=damagePlan(captured)){
  if(!dice.length||dice.length>MAX_DICE||dice.some(d=>!allowedFace(d.faces)||!Number.isSafeInteger(d.value)||d.value<1||d.value>d.faces))
    throw atStage("Bind physical damage",Error("Invalid physical damage dice"));
  const needed=remaining(plan.required,dice);
  if(Object.keys(needed).length)return {pending:true,needed};
  if(captured.templates.every(t=>Array.isArray(t.terms))){
    const queues=makeQueues(dice,plan),rolls=[];
    try{
      for(let i=0;i<captured.templates.length;i++)
        rolls.push(await resolveNativeTerms(captured,i,faces=>queues.get(faces)?.shift()));
      if([...queues.values()].some(q=>q.length))throw Error("Unused physical damage results");
      return {rolls};
    }catch(error){
      if(error instanceof NeedPhysicalDie)return {pending:true,needed:{[error.faces]:1}};
      throw atStage("Resolve native damage",error);
    }
  }
  const errors=[];
  for(const attempt of [{precast:true},{precast:false},{precast:false,forceInstance:true}]){
    try{return await evaluateDamageAttempt(captured,dice,plan,attempt);}
    catch(error){errors.push(error);}
  }
  try{
    const queues=makeQueues(dice,plan),rolls=[];
    for(let i=0;i<captured.templates.length;i++)
      rolls.push(await serializedAdditiveRoll(captured,i,faces=>queues.get(faces)?.shift()));
    if([...queues.values()].some(q=>q.length))throw Error("Unused physical damage result");
    return {rolls};
  }catch(error){errors.push(error);}
  throw atStage("Bind physical damage",new AggregateError(errors,errors.map(e=>e.message).join(" | ")||"Physical damage conversion failed"));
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
        s.error=(error.stage??"Prepare damage")+": "+String(error.message??error).slice(0,140);
        this.notify(s.error+"; check the console.","warn");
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
