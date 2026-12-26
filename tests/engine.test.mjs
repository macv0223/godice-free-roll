import test from "node:test";
import assert from "node:assert/strict";
import {FreeRollEngine, normalizeDie, normalizeVisibility, groupDice} from "../scripts/engine.mjs";
import {buildPhysicalRoll} from "../scripts/roll-adapter.mjs";
import {TabLease} from "../scripts/lease.mjs";

const event = (id, shell, value) => ({event:"die_roll_ended",die:{id,shell,value}});
function fixture(delay=0) {
  let enabled=true, pending=false, mode="public", time=10000, timers=new Map(), i=0;
  const published=[], notices=[];
  const engine=new FreeRollEngine({
    eligible:()=>enabled,nativePending:()=>pending,context:()=>({mode,speaker:{alias:"GM"}}),
    delay:()=>delay,publish:async (dice,ctx,valid)=>{if(valid()) published.push({dice,ctx});},
    notify:m=>notices.push(m),now:()=>time,setTimer:fn=>{timers.set(++i,fn);return i;},
    clearTimer:id=>timers.delete(id)
  });
  return {engine,published,notices,disable:()=>{enabled=false;},native:()=>{pending=true;},
    mode:m=>{mode=m;},advance:ms=>{time+=ms;},
    tick:async()=>{for(const fn of [...timers.values()])fn();await engine.chain;}};
}

test("normalizes supported die payload and validates range",()=>{
  assert.deepEqual(normalizeDie(event("a","D20",17)),{id:"a",faces:20,value:17});
  assert.deepEqual(normalizeDie(event("b"," d6 ","4")),{id:"b",faces:6,value:4});
  for (const invalid of [event("a","d20",21),event("a","d6",0),event("a","d6",null),event("a","d6",true),event("a","d7",1),event("a","d20",2.5),event("a","d100","00"),{},null]) assert.equal(normalizeDie(invalid),null);
});
test("privacy normalization is fail-closed",()=>{
  assert.equal(normalizeVisibility("blindroll"),"blind");
  assert.equal(normalizeVisibility("gm"),"gm");
  assert.equal(normalizeVisibility("ic"),"self");
  assert.equal(normalizeVisibility(undefined),"self");
});
test("raw physical die posts immediately, preserving value",async()=>{
  const f=fixture();
  f.engine.start(event("a","d20",19));
  assert.equal(f.engine.end(event("a","d20",19)),true);
  await f.engine.chain;
  assert.equal(f.published.length,1);
  assert.equal(f.published[0].dice[0].value,19);
});
test("duplicate end events suppressed, new started identical throw accepted",async()=>{
  const f=fixture();
  assert.equal(f.engine.end(event("a","d6",4)),true);
  assert.equal(f.engine.end(event("a","d6",4)),false);
  f.advance(10);
  f.engine.start(event("a","d6",4));
  assert.equal(f.engine.end(event("a","d6",4)),true);
  await f.engine.chain;
  assert.equal(f.published.length,2);
});
test("grouped mixed dice combine and preserve individual faces",async()=>{
  const f=fixture(500);
  f.engine.end(event("a","d20",7));
  f.engine.end(event("b","d6",4));
  f.engine.end(event("c","d6",2));
  assert.equal(f.engine.count,3);
  await f.tick();
  assert.equal(f.published.length,1);
  assert.deepEqual(groupDice(f.published[0].dice),[{faces:20,values:[7]},{faces:6,values:[4,2]}]);
});
test("repeated throw of same die begins a new batch",async()=>{
  const f=fixture(500);
  f.engine.end(event("a","d6",2));
  f.advance(400);
  f.engine.start(event("a","d6",2));
  f.engine.end(event("a","d6",5));
  await f.tick();
  assert.deepEqual(f.published.map(p=>p.dice[0].value),[2,5]);
});
test("native resolver wins without duplicate publication",async()=>{
  const f=fixture();
  f.native();
  assert.equal(f.engine.end(event("a","d20",18)),false);
  await f.engine.chain;
  assert.equal(f.published.length,0);
});
test("native resolver starting during a group cancels queued dice",async()=>{
  const f=fixture(500);
  f.engine.end(event("a","d6",2));f.native();await f.tick();
  assert.equal(f.published.length,0);
});
test("mode change before group flush never posts previous visibility",async()=>{
  const f=fixture(500);
  f.engine.end(event("a","d20",13));f.mode("blind");await f.tick();
  assert.equal(f.published.length,0);
  f.engine.end(event("b","d20",17));await f.tick();
  assert.equal(f.published[0].ctx.mode,"blind");
});
test("module disable before queued immediate post drops result",async()=>{
  const f=fixture();
  f.engine.end(event("a","d6",2));f.disable();await f.engine.chain;
  assert.equal(f.published.length,0);
});
test("discard cancels pending group and asynchronous chain",async()=>{
  const f=fixture(500);
  f.engine.end(event("a","d6",2));f.engine.cancel();await f.tick();
  assert.equal(f.published.length,0);
  assert.equal(f.engine.count,0);
});
test("invalid roll does not post",async()=>{
  const f=fixture();
  assert.equal(f.engine.end(event("a","d8",9)),false);
  await f.engine.chain;
  assert.equal(f.published.length,0);
  assert.equal(f.notices.length,1);
});

class MockDie {constructor(data){Object.assign(this,data);}}
class MockOp {constructor(data){Object.assign(this,data);}}
class MockRoll {
  static RESOLVERS = new Map();
  static get defaultImplementation(){return this;}
  constructor(formula=""){this.formula=formula;this.total=null;this.terms=[];}
  get dice(){return this.terms.filter(t=>Array.isArray(t.results));}
  static fromTerms(terms){const r=new this();r.terms=terms;return r;}
  async evaluate(options){
    assert.equal(options.allowInteractive,false);
    if(!this.terms.length) this.terms=this.formula.split(" + ").map(f=>{
      const [number,faces]=f.split("d").map(Number);
      return new MockDie({number,faces,method:"digital",results:Array.from({length:number},()=>({result:1,active:true}))});
    });
    this.total=this.dice.flatMap(d=>d.results).reduce((n,r)=>n+r.result,0);
    return this;
  }
  toJSON(){return {terms:this.terms,total:this.total,formula:this.formula,evaluated:true};}
  static fromData(data){const r=new this(data.formula);r.terms=data.terms;r.total=data.total;return r;}
}
const dependencies=RollClass=>({RollClass,Die:MockDie,OperatorTerm:MockOp});
const dice=[{faces:6,value:2},{faces:20,value:17},{faces:6,value:5}];
test("adapter preserves all physical faces, values and display method",async()=>{
  const r=await buildPhysicalRoll(dice,dependencies(MockRoll));
  assert.equal(r.total,24);
  assert.deepEqual(r.dice.map(d=>[d.faces,d.method,d.results.map(x=>x.result)]),[[6,"digital",[2,5]],[20,"digital",[17]]]);
});
test("adapter safely falls back if pre-cast results are overwritten",async()=>{
  class OverwriteRoll extends MockRoll {
    static fromTerms(terms){for (const t of terms) if(t.results) t.results.forEach(r=>r.result=1);return super.fromTerms(terms);}
  }
  const r=await buildPhysicalRoll(dice,dependencies(OverwriteRoll));
  assert.equal(r.total,24);
  assert.deepEqual(r.dice.map(d=>d.results.map(x=>x.result)),[[2,5],[17]]);
});
test("adapter fails closed if both construction paths alter results",async()=>{
  class BrokenRoll extends MockRoll {
    static fromTerms(){throw new Error("unsupported");}
    static fromData(data){const r=super.fromData(data);r.total=1;return r;}
  }
  await assert.rejects(()=>buildPhysicalRoll(dice,dependencies(BrokenRoll)),/exact physical dice/);
});
function lockFixture(){
  let occupied=false;
  const client={request:async (_name,_options,callback)=>{
    if(occupied)return callback(null);
    occupied=true;
    try{await callback({name:"test"});}finally{occupied=false;}
  }};
  return client;
}
const micro=()=>new Promise(r=>setTimeout(r,0));
test("two browser tabs cannot both own a capture lease",async()=>{
  const manager=lockFixture(),a=new TabLease(manager),b=new TabLease(manager);
  a.update("same");b.update("same");
  await micro();
  assert.equal(a.held,true);assert.equal(b.held,false);
  a.stop();await micro();b.update("same");await micro();
  assert.equal(b.held,true);b.stop();
});
test("no Web Locks fails closed",()=>{
  const l=new TabLease(undefined);l.update("same");
  assert.equal(l.error,true);assert.equal(l.held,false);
});
test("lock rejection fails closed",async()=>{
  const l=new TabLease({request:()=>{throw Error("unsupported");}});l.update("same");await micro();
  assert.equal(l.error,true);assert.equal(l.held,false);
});
