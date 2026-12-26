// Native Foundry v14 fulfillment. A temporary private method is bound to this
// evaluation only. Other actors' rolls, core settings and GoDice's provider
// are never changed. Evaluated terms are restored to digital-display form
// before the message is built so Dice So Nice can animate actual values.
import {isDisplayMethod} from "./roll-adapter.mjs";
const clone = value=>JSON.parse(JSON.stringify(value));
let sequence=0;
export class NeedPhysicalDie extends Error {
  constructor(faces){super("Another physical d"+faces+" is required");this.faces=faces;}
}
export function atStage(stage,error){
  if(error?.stage)return error;
  const e=new Error(error?.message??String(error),{cause:error});e.stage=stage;return e;
}
export function freshNative(captured,index=0){
  const source=captured.nativeTemplates?.[index];
  const data=captured.damage?captured.templates[index]:captured.template;
  let last;
  try{
    const r=captured.RollClass.fromData(clone(data));
    if(r && !r._evaluated && (r.constructor===captured.RollClass || !source))return r;
    last=new Error("Deserialized native roll was already evaluated or lost its class");
  }catch(e){last=e;}
  try{
    const r=source?.clone?.();
    if(r&&r!==source&&!r._evaluated&&r.constructor===captured.RollClass)return r;
  }catch(e){last=e;}
  throw atStage("Restore native roll",last??new Error("Could not restore native roll"));
}
function modsOf(term){return term.modifiers??(term.modifier?[term.modifier]:[]);}
function exactResult(term,measured,actual){
  if(actual===measured)return true;
  let clamped=measured;
  for(const mod of modsOf(term)){
    const m=/^(min|max)(\d+)$/i.exec(mod);
    if(!m)continue;
    clamped=m[1].toLowerCase()==="min"?Math.max(clamped,Number(m[2])):Math.min(clamped,Number(m[2]));
  }
  return actual===clamped;
}
// Unregistered "digital" reads back as undefined from Foundry's accessor. The
// temporary registered method must still match exactly.
const methodKept=(actual,wanted)=>wanted==="digital"?isDisplayMethod(actual):actual===wanted;
function snapshot(roll){return {total:roll.total,dice:(roll.dice??[]).map(d=>({
  faces:d.faces,results:(d.results??[]).map(r=>({result:r.result,active:r.active,discarded:r.discarded,
    rerolled:r.rerolled,exploded:r.exploded,count:r.count,success:r.success,failure:r.failure}))
}))};}
export class PhysicalBinding {
  constructor({precast=true,registry=globalThis.CONFIG?.Dice?.fulfillment?.methods,forceInstance=false}={}){
    this.precast=precast;this.registry=forceInstance?null:registry;this.bindings=new Map();this.missing=null;
    this.method="gfrPhysical"+(++sequence);
    this.registered=false;
  }
  register(){
    if(!this.registry||this.registered)return;
    const self=this;
    this.registry[this.method]={label:"GoDice physical result (temporary)",interactive:false,
      handler(term){
        const b=self.bindings.get(term.options?.gfrPhysicalBinding);
        if(!b||term.faces!==b.faces)throw Error("Unexpected physical fulfillment term");
        return self.read(b);
      }};
    this.registered=true;
  }
  read(binding){
    const value=binding.next(binding.faces);
    if(value===undefined){this.missing=binding.faces;throw new NeedPhysicalDie(binding.faces);}
    if(!Number.isSafeInteger(value)||value<1||value>binding.faces)throw Error("Invalid physical die value");
    binding.used.push(value);return value;
  }
  bind(source,next){
    const id=this.method+":"+this.bindings.size;
    const binding={id,faces:source.faces,source,next,used:[],method:"digital"};
    this.bindings.set(id,binding);
    // For simple terms, pre-cast the exact measured result. This is the same
    // supported path as the working raw rolls and survives term reconstruction.
    const n=source.number??1;
    const pre=this.precast&&Number.isSafeInteger(n)&&n>=0&&!modsOf(source).length;
    const results=[];
    if(pre){for(let i=0;i<n;i++)results.push({result:this.read(binding),active:true});}
    else if(this.registry){this.register();binding.method=this.method;}
    const data=clone(source.toJSON());
    const die=new source.constructor({...data,method:binding.method,results,
      options:{...(data.options??source.options??{}),gfrPhysicalBinding:id}});
    if(die.faces!==source.faces||!methodKept(die.method,binding.method))throw Error("Physical die method or denomination was changed");
    // Old runtimes and tests can use a per-instance provider. Pre-cast
    // terms must never request random values; retry with live fulfillment.
    if(binding.method==="digital"){
      const self=this;
      die.roll=async function(){
        if(pre)throw Error("Foundry tried to re-roll a pre-cast physical die");
        const result={result:self.read(binding),active:true};
        this.results.push(result);return result;
      };
    }
    return {die,binding};
  }
  verify(actual,binding){
    if(!actual||actual.faces!==binding.faces||!methodKept(actual.method,binding.method)||
      actual.results?.length!==binding.used.length||!actual.results.every((r,i)=>exactResult(binding.source,binding.used[i],r.result)))
      throw Error("Foundry did not retain the measured physical dice");
  }
  display(roll,captured){
    if(!Number.isFinite(roll.total))throw Error("Native roll has no numeric total");
    if(!this.registered)return roll;
    const previous=JSON.stringify(snapshot(roll));
    const data=clone(roll.toJSON());
    let rewritten=0;
    const walk=value=>{
      if(!value||typeof value!=="object")return;
      if(value.method===this.method){value.method="digital";rewritten++;}
      if(value.options?.gfrPhysicalBinding?.startsWith?.(this.method+":"))delete value.options.gfrPhysicalBinding;
      for(const child of Object.values(value))walk(child);
    };
    walk(data);
    // Rolls containing only pre-cast dice need no rewrite, e.g. fixed damage.
    if(!rewritten){
      if((roll.dice??[]).some(d=>d.method===this.method))throw Error("Cannot serialize the physical fulfillment method");
      return roll;
    }
    const result=captured.RollClass.fromData(data);
    if(result.constructor!==roll.constructor||JSON.stringify(snapshot(result))!==previous||
      (result.dice??[]).some(d=>d.method===this.method))
      throw Error("Physical roll display conversion changed the evaluated result");
    return result;
  }
  close(){if(this.registered)delete this.registry[this.method];}
}

/** Last-resort compatibility path for ordinary additive native rolls. Obtain
 * the core's actual evaluated serialization schema using a minimized scratch
 * roll, then replace each die result and recalculate the arithmetic exactly.
 * Nothing is posted until the native class and every result have been checked.
 * Unsupported modifier/complex formulas fail closed rather than guess.
 */
export async function serializedAdditiveRoll(captured,index,next){
  const roll=freshNative(captured,index);
  const dice=roll.terms.filter(t=>Array.isArray(t.results)&&typeof t.roll==="function");
  if(dice.some(d=>modsOf(d).length||!Number.isSafeInteger(d.number)||d.number<0||!Number.isSafeInteger(d.faces)))
    throw Error("Serialized fallback requires unmodified ordinary dice");
  if(!captured.damage&&(dice.length!==1||dice[0].faces!==20))throw Error("Serialized fallback requires the sole primary d20");
  const expected=[];
  for(const die of dice){
    const results=[];
    for(let j=0;j<die.number;j++){
      const v=next(die.faces);
      if(v===undefined)throw Error("Missing physical d"+die.faces);
      if(!Number.isSafeInteger(v)||v<1||v>die.faces)throw Error("Invalid physical die result");
      results.push(v);
    }
    expected.push({faces:die.faces,results});
  }
  await roll.evaluate({allowInteractive:false,minimize:true});
  const data=clone(roll.toJSON());
  if(!Array.isArray(data.terms)||data.terms.length!==roll.terms.length||!Number.isFinite(roll.total))
    throw Error("Unsupported native serialization layout");
  let sign=1,old=0,total=0,di=0,needValue=true;
  for(let i=0;i<roll.terms.length;i++){
    const term=roll.terms[i],stored=data.terms[i];
    if(term.constructor?.name==="OperatorTerm"||typeof term.operator==="string"){
      if(!["+","-"].includes(term.operator))throw Error("Non-additive damage formula");
      if(needValue&&i!==0)throw Error("Unexpected adjacent operators");
      sign=term.operator==="-"?-1:1;needValue=true;continue;
    }
    if(!needValue)throw Error("Unrecognized formula structure");
    let original,replacement;
    if(Array.isArray(term.results)&&typeof term.roll==="function"){
      const e=expected[di++];
      if(!e||e.faces!==term.faces||e.results.length!==term.results.length||!Array.isArray(stored?.results))
        throw Error("Serialized dice layout changed");
      original=term.total??term.results.reduce((sum,r)=>sum+r.result,0);
      replacement=e.results.reduce((sum,v)=>sum+v,0);
      stored.results=e.results.map(result=>({result,active:true}));
      stored.method="digital";
    }else if(typeof term.number==="number"&&Number.isFinite(term.number)&&term.isDeterministic!==false){
      original=replacement=term.number;
    }else throw Error("Unknown deterministic term in native formula");
    if(!Number.isFinite(original)||!Number.isFinite(replacement))throw Error("Non-numeric native roll term");
    old+=sign*original;total+=sign*replacement;needValue=false;
  }
  if(needValue||di!==expected.length||old!==roll.total)throw Error("Native roll arithmetic is not a simple additive formula");
  data.total=total;
  const fixed=captured.RollClass.fromData(data);
  if(fixed.constructor!==captured.RollClass||fixed.total!==total||(fixed.dice??[]).length!==expected.length)
    throw Error("Rebuilt native roll changed the total");
  for(let i=0;i<expected.length;i++){
    const e=expected[i],d=fixed.dice[i];
    if(!isDisplayMethod(d.method)||d.faces!==e.faces||d.results.length!==e.results.length||
      !d.results.every((r,j)=>r.active!==false&&!r.discarded&&r.result===e.results[j]))
      throw Error("Rebuilt native roll changed the physical results");
  }
  return fixed;
}
