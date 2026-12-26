import test from "node:test";
import assert from "node:assert/strict";
import {evaluatePhysical} from "../scripts/linked-roll.mjs";
import {isCompatibilityRoll} from "../scripts/resolved-roll.mjs";
import {evaluateDamagePhysical} from "../scripts/damage-roll.mjs";
import {isDisplayMethod} from "../scripts/roll-adapter.mjs";

// Regression for "Isolated native die did not retain the measured results".
// Foundry's DiceTerm#method ignores any key missing from
// CONFIG.Dice.fulfillment.methods, and "digital" is not registered. Mocks that
// store method as a plain property cannot reproduce the live failure.
const methods={mersenne:{interactive:false},manual:{interactive:true},godice:{interactive:true}};
class StrictDie {
  #method;
  constructor({number=1,faces=6,method,modifiers=[],results=[],options={}}){
    Object.assign(this,{number,faces,modifiers,results,options});this.method=method;this._evaluated=results.length>0;
  }
  get method(){return this.#method;}
  set method(m){if(this.#method||!(m in CONFIG.Dice.fulfillment.methods))return;this.#method=m;}
  get total(){return this._evaluated?this.results.filter(r=>r.active!==false).reduce((s,r)=>s+r.result,0):undefined;}
  async roll(){assert.fail("random die requested");}
  async _evaluateAsync(){
    while(this.results.length<2)await this.roll();
    const best=Math.max(...this.results.map(r=>r.result));let kept=false;
    for(const r of this.results){if(!kept&&r.result===best){kept=true;continue;}r.active=false;r.discarded=true;}
  }
  toJSON(){const {number,faces,modifiers,results,options,method}=this;return {number,faces,modifiers,results,options,method};}
}
class StrictRoll {
  constructor(d){this.options=d.options??{};this._evaluated=!!d.evaluated;this.total=d.total;
    this.terms=d.terms.map(t=>t.faces?new StrictDie(structuredClone(t)):t.operator?{operator:t.operator,isDeterministic:true,toJSON:()=>({operator:t.operator})}
      :{number:t.number,isDeterministic:true,toJSON:()=>({number:t.number})});}
  static fromData(d){return new this(d);}
  get dice(){return this.terms.filter(t=>t instanceof StrictDie);}
  get d20(){return this.terms[0];}
  toJSON(){return {options:this.options,evaluated:this._evaluated,total:this.total,terms:this.terms.map(t=>t.toJSON())};}
}
const withConfig=fn=>async()=>{globalThis.CONFIG={Dice:{fulfillment:{methods}}};try{await fn();}finally{delete globalThis.CONFIG;}};
const d=(faces,modifiers=[],number=1)=>({faces,number,modifiers,results:[]});
const check=terms=>({RollClass:StrictRoll,template:{terms},message:{}});

test("mock drops the unregistered digital method exactly as live Foundry does",withConfig(()=>{
  assert.equal(new StrictDie({method:"digital"}).method,undefined);
  assert.equal(new StrictDie({method:"godice"}).method,"godice");
}));
test("physical d20 joins its modifier when Foundry drops the method",withConfig(async()=>{
  const {roll}=await evaluatePhysical(check([d(20),{operator:"+"},{number:5}]),[14]);
  assert.equal(roll.total,19);assert.equal(roll.d20.results[0].result,14);assert.equal(isCompatibilityRoll(roll),false);
}));
test("advantage keeps both physical dice when Foundry drops the method",withConfig(async()=>{
  const {roll}=await evaluatePhysical(check([d(20,["adv"]),{operator:"-"},{number:1}]),[4,17]);
  assert.equal(roll.total,16);assert.deepEqual(roll.d20.results.map(r=>r.result),[4,17]);
}));
test("physical damage joins its modifier when Foundry drops the method",withConfig(async()=>{
  const {rolls}=await evaluateDamagePhysical({damage:true,RollClass:StrictRoll,message:{},
    templates:[{terms:[d(6,[],2),{operator:"+"},{number:3}]}]},[{faces:6,value:4},{faces:6,value:5}]);
  assert.deepEqual(rolls.map(r=>r.total),[12]);
}));
test("a die still waiting on manual or GoDice input is not a finished die",withConfig(()=>{
  for(const m of [undefined,null,"digital","mersenne"])assert.equal(isDisplayMethod(m),true);
  for(const m of ["manual","godice","unknown"])assert.equal(isDisplayMethod(m),false);
}));
test("a changed die value is still refused, and the error names it",withConfig(async()=>{
  class Tampering extends StrictDie{async _evaluateAsync(){await this.roll();this.results[0].result=20;}}
  const c=check([d(20,["x"]),{operator:"+"},{number:5}]);
  const native=new StrictRoll(c.template);native.terms[0]=new Tampering(d(20,["x"]));
  await assert.rejects(evaluatePhysical({...c,nativeTemplates:[native]},[3]),/changed measured 3 to 20/);
}));
