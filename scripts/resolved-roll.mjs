// Resolve individual native terms before assembling a completed Roll.
// In Foundry 14 the enclosing Roll evaluator can rebuild its AST (including
// the D20Die), losing a replacement instance and its fulfillment method.
import {freshNative,NeedPhysicalDie} from "./physical-binding.mjs";
import {buildPhysicalRoll,isDisplayMethod} from "./roll-adapter.mjs";

const clone=value=>JSON.parse(JSON.stringify(value));
const generic=new WeakSet();
export const isCompatibilityRoll=roll=>generic.has(roll);
const dieTerm=t=>Array.isArray(t?.results)&&typeof t.roll==="function";
const mods=t=>t.modifiers??(t.modifier?[t.modifier]:[]);
const flags=r=>({result:r.result,active:r.active!==false,discarded:!!r.discarded,
  rerolled:!!r.rerolled,exploded:!!r.exploded,count:r.count??null,success:!!r.success,failure:!!r.failure});
const record=t=>({faces:t.faces,results:t.results.map(flags),total:t.total});
const equivalent=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function allowedValue(term,measured,result){
  let effective=measured;
  for(const mod of mods(term)){
    const m=/^(min|max)(\d+)$/i.exec(mod);
    if(m)effective=m[1].toLowerCase()==="min"?Math.max(effective,+m[2]):Math.min(effective,+m[2]);
  }
  return result===measured||result===effective;
}

async function resolveDie(source,next){
  if(!Number.isSafeInteger(source.faces)||source.faces<2||!Number.isSafeInteger(source.number)||source.number<0||
      source.number>200||source.results.length)throw Error("Unsupported native die shape");
  const sourceData=clone(source.toJSON());
  const die=new source.constructor({...sourceData,faces:source.faces,number:source.number,
    method:"digital",results:[],options:clone(source.options??sourceData.options??{})});
  const used=[];
  const read=()=>{
    const v=next(source.faces);
    if(v===undefined)throw new NeedPhysicalDie(source.faces);
    if(!Number.isSafeInteger(v)||v<1||v>source.faces)throw Error("Invalid measured die");
    if(used.length>=200)throw Error("Physical dice limit exceeded");
    used.push(v);return v;
  };
  if(!mods(source).length){
    for(let i=0;i<source.number;i++)die.results.push({result:read(),active:true});
  }else{
    // The native D20Die/BasicDie async loop (including rerolls and adv/dis)
    // calls this instance's roll(). No enclosing Roll or global RNG changed.
    die.roll=async function(){
      const result={result:read(),active:true};this.results.push(result);return result;
    };
    if(typeof die._evaluateAsync==="function")await die._evaluateAsync({});
    else if(typeof die.evaluate==="function")await die.evaluate({});
    else throw Error("Native modified die has no isolated evaluator");
  }
  die._evaluated=true;
  // Name the failed check. One shared message here previously hid that a
  // harmless method label, not the measured value, was being rejected.
  const got=die.results.map(r=>r.result);
  if(die.faces!==source.faces)throw Error("Native die changed from d"+source.faces+" to d"+die.faces);
  if(!isDisplayMethod(die.method))throw Error("Native die still awaits "+die.method+" fulfillment");
  if(got.length!==used.length)throw Error("Native die has "+got.length+" results for "+used.length+" measured dice");
  if(!got.every((v,i)=>allowedValue(source,used[i],v)))throw Error("Native die changed measured "+used.join(",")+" to "+got.join(","));
  if(!Number.isFinite(die.total))throw Error("Native die has no numeric total");
  return {die,used};
}

function checkRestored(roll,expected,total,primary){
  if(!roll?._evaluated||roll.total!==total)throw Error("Restored roll total or evaluation state differs");
  // The native d20 getter may specialize the underlying BasicDie.
  if(primary&&roll.d20?.faces!==20)throw Error("Restored native d20 is missing");
  const dice=roll.dice??[];
  if(dice.length!==expected.length||dice.some((d,i)=>!isDisplayMethod(d.method)||!equivalent(record(d),expected[i])))
    throw Error("Restored physical dice or native modifiers differ");
  return roll;
}

/** Use the actual captured native term JSON, not a guess at actor statistics.
 * Unsupported random expressions fail closed. A basic card is permitted only
 * after proving it has the same measured outcomes and native arithmetic. */
export async function resolveNativeTerms(captured,index,next){
  const original=captured.nativeTemplates?.[index]??freshNative(captured,index);
  if(original._evaluated)throw Error("Native template unexpectedly evaluated");
  // Trigger specialization before reading the terms.
  if(!captured.damage&&original.d20?.faces!==20)throw Error("No native d20");
  const raw=clone(original.toJSON());
  if(!Array.isArray(raw.terms)||!Array.isArray(original.terms)||raw.terms.length!==original.terms.length)
    throw Error("Native term serialization is unavailable");
  if(!captured.damage&&original.terms.filter(dieTerm).length!==1)
    throw Error("Check contains additional random dice; use the normal sheet roll");
  let total=0,sign=1,needValue=true,plain=true,additive=true;
  const dataTerms=[],expected=[],physical=[],expression=[];
  for(let i=0;i<original.terms.length;i++){
    const term=original.terms[i];
    if(typeof term.operator==="string"){
      if(!["+","-","*","/","%"].includes(term.operator)||(needValue&&(i!==0||!["+","-"].includes(term.operator))))
        throw Error("Unsupported native arithmetic");
      if(!["+","-"].includes(term.operator)){additive=false;plain=false;}
      expression.push(term.operator);
      sign=term.operator==="-"?-1:1;needValue=true;
      dataTerms.push(clone(term.toJSON()));continue;
    }
    if(!needValue)throw Error("Unexpected adjacent native terms");
    let number,stored;
    if(dieTerm(term)){
      const {die,used}=await resolveDie(term,next);
      stored=clone(die.toJSON());stored.evaluated=true;
      // The term's original options contain ability, target and damage
      // flavor, and the evaluated serialization contains selection flags.
      number=die.total;expected.push(record(die));
      physical.push(...used.map(value=>({faces:die.faces,value})));
      if(sign<0||mods(term).length||die.results.some(r=>r.active===false||r.discarded))plain=false;
    }else{
      if(term.isDeterministic===false)throw Error("Unsupported random native term");
      number=term.total??term.number;
      if(!Number.isFinite(number)&&term.isDeterministic===true){
        const copy=term.constructor.fromData?.(clone(term.toJSON()));
        if(!copy||typeof copy.evaluate!=="function"||copy.isDeterministic!==true)throw Error("Unsupported deterministic term");
        await copy.evaluate({});
        number=copy.total;stored=clone(copy.toJSON());
      }else stored=clone(term.toJSON());
      if(!Number.isFinite(number))throw Error("Unsupported deterministic native term");
      stored.evaluated=true;
    }
    if(!Number.isFinite(number))throw Error("Non-numeric native total");
    total+=sign*number;expression.push("("+number+")");needValue=false;dataTerms.push(stored);
  }
  if(!additive){
    const evaluate=globalThis.foundry?.dice?.Roll?.safeEval;
    if(typeof evaluate!=="function")throw Error("Core arithmetic evaluator unavailable");
    total=evaluate.call(globalThis.foundry.dice.Roll,expression.join(" "));
  }
  if(needValue||!Number.isFinite(total))throw Error("Invalid native arithmetic");
  const data={...raw,terms:dataTerms,total,evaluated:true};
  let nativeError;
  try{
    const restored=captured.RollClass.fromData(clone(data));
    if(restored.constructor!==captured.RollClass)throw Error("Native roll class changed");
    return checkRestored(restored,expected,total,!captured.damage);
  }catch(error){nativeError=error;}

  const Base=globalThis.foundry?.dice?.Roll;
  const classes=globalThis.foundry?.dice?.terms;
  if(!Base||!classes)throw nativeError;
  // Native subclass deserialization can fail even though core Roll works.
  // Preserve modifiers and inactive results when the core accepts the
  // exact serialized terms. Otherwise use the already-proven raw builder
  // for simple positive dice + a numeric modifier.
  try{
    const core={...clone(data),class:Base.name};
    for(const t of core.terms)if(Array.isArray(t.results))t.class=classes.Die.name;
    const restored=Base.fromData(core);
    checkRestored(restored,expected,total,false);
    generic.add(restored);
    return restored;
  }catch(error){
    if(!plain||!physical.length)throw new AggregateError([nativeError,error],"Native and compatibility roll restoration failed: "+nativeError.message+"; "+error.message);
    const flat=total-physical.reduce((sum,d)=>sum+d.value,0);
    let restored;
    try{
      restored=await buildPhysicalRoll(physical,{RollClass:Base,Die:classes.Die,OperatorTerm:classes.OperatorTerm,
        NumericTerm:classes.NumericTerm},{flat});
    }catch(fallbackError){
      throw new AggregateError([nativeError,error,fallbackError],"Native and compatibility card failed: "+nativeError.message+"; "+fallbackError.message);
    }
    if(restored.total!==total)throw Error("Compatibility card total differs from native total");
    generic.add(restored);
    return restored;
  }
}
