import test from "node:test";
import assert from "node:assert/strict";
import {evaluatePhysical,publishLinked} from "../scripts/linked-roll.mjs";
import {isCompatibilityRoll} from "../scripts/resolved-roll.mjs";
import {evaluateDamagePhysical} from "../scripts/damage-roll.mjs";
import {reconcilePanel,chatAnchor} from "../scripts/panel-placement.mjs";

// Model the actual failure reported on Foundry 14: evaluation re-instantiates
// RollTerms, stripping injected own methods and changing object identity.
class NativeDie {
  constructor(data){Object.assign(this,structuredClone(data));this.results??=[];this.options??={};this.modifiers??=[];this.minValue=1;}
  toJSON(){return {faces:this.faces,number:this.number,method:this.method,modifiers:this.modifiers,options:this.options,results:this.results};}
  async roll(){
    const handler=globalThis.CONFIG?.Dice?.fulfillment?.methods?.[this.method]?.handler;
    const value=handler?await handler(this):1; // digital fallback is intentionally NOT the physical result
    const r={result:value,active:true};this.results.push(r);return r;
  }
  async _evaluateAsync(){
    if(this.modifiers.some(m=>!["adv","dis","r1=1","min10"].includes(m)))throw Error("Unsupported modifier");
    const target=this.number+(this.modifiers.includes("adv")||this.modifiers.includes("dis")?1:0);
    while(this.results.length<target)await this.roll();
    if(this.modifiers.includes("r1=1"))for(const r of [...this.results])if(r.result===1){r.active=false;r.rerolled=true;await this.roll();}
    if(this.modifiers.includes("adv")||this.modifiers.includes("dis")){
      const current=this.results.filter(r=>r.active);
      const chosen=current.reduce((best,r)=>this.modifiers.includes("adv")?(best.result>=r.result?best:r):(best.result<=r.result?best:r));
      for(const r of current)if(r!==chosen){r.active=false;r.discarded=true;}
    }
    if(this.modifiers.includes("min10"))for(const r of this.results)r.result=Math.max(r.result,10);
  }
  get total(){return this.results.filter(r=>r.active!==false).reduce((s,r)=>s+r.result,0);}
}
class OperatorTerm {constructor(operator){this.operator=operator;}toJSON(){return {operator:this.operator};}}
class NumericTerm {constructor(number){this.number=number;this.isDeterministic=true;}toJSON(){return {number:this.number};}}
class RuntimeRoll {
  constructor(data){
    this.options=data.options??{};this.formula=data.formula??"1d20 + 5";this._evaluated=data.evaluated??false;this.total=data.total;
    this.terms=data.terms.map(t=>t.faces?new NativeDie(t):t.operator?new OperatorTerm(t.operator):new NumericTerm(t.number));
  }
  get d20(){return this.terms[0]}
  set d20(d){this.terms[0]=d}
  get dice(){return this.terms.filter(t=>t instanceof NativeDie)}
  static fromData(data){return new this(data)}
  clone(){return this.constructor.fromData({...this.toJSON(),evaluated:false,total:null})}
  toJSON(){return {options:this.options,formula:this.formula,evaluated:this._evaluated,total:this.total,terms:this.terms.map(t=>t.toJSON())}}
  async evaluate({minimize=false}={}){
    assert.fail("The native enclosing evaluator must never be called on a serializable template");
    // Foundry recreates die instances from their serialized data.
    this.terms=this.terms.map(t=>t instanceof NativeDie?new NativeDie(t.toJSON()):t);
    if(this.options.ignorePrecast)for(const d of this.dice)d.results=[];
    if(this.options.ignoreProvider)for(const d of this.dice)d.method="digital";
    for(const d of this.dice){
      const target=d.number+(d.modifiers.includes("adv")?1:0);
      while(d.results.length<target) {
        if(minimize)d.results.push({result:1,active:true});else await d.roll();
      }
      if(d.modifiers.includes("adv")){
        const max=Math.max(...d.results.map(r=>r.result));let used=false;
        for(const r of d.results){if(r.result===max&&!used){used=true;continue;}r.active=false;r.discarded=true;}
      }
    }
    let sign=1;this.total=0;
    for(const t of this.terms){
      if(t instanceof OperatorTerm){sign=t.operator==="-"?-1:1;continue;}
      this.total+=sign*(t instanceof NativeDie?t.total:t.number);
    }
    this._evaluated=true;return this;
  }
}
const die=(faces,number=1,modifiers=[])=>({faces,number,method:"godice",modifiers,results:[]});
const template=(terms,options={},formula="native formula")=>({terms,options,formula});
const check=(terms,options)=>({RollClass:RuntimeRoll,template:template(terms,options),message:{}});
const damage=(templates)=>({damage:true,RollClass:RuntimeRoll,templates,message:{}});
const phys=(faces,value)=>({faces,value});
const registry=()=>({Dice:{fulfillment:{methods:{digital:{label:"Digital"}}}}});
test("Foundry re-instantiates the d20 and pre-cast result still posts exact chosen value",async()=>{
  const c=check([die(20),{operator:"+"},{number:5}]);
  const {roll}=await evaluatePhysical(c,[14]);
  assert.equal(roll.total,19);assert.equal(roll.d20.results[0].result,14);assert.equal(roll.d20.method,"digital");
});
test("detached native term evaluates advantage without invoking the enclosing evaluator",async()=>{
  globalThis.CONFIG=registry();
  try {
    const c=check([die(20,1,["adv"]),{operator:"+"},{number:3}]);
    assert.equal((await evaluatePhysical(c,[4])).pending,true);
    const {roll}=await evaluatePhysical(c,[4,17]);
    assert.equal(roll.total,20);assert.deepEqual(roll.d20.results.map(r=>r.result),[4,17]);
    assert.equal(roll.d20.results[0].discarded,true);assert.equal(roll.d20.method,"digital");
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
});
test("detached term bypasses runtime that strips pre-cast results",async()=>{
  globalThis.CONFIG=registry();
  try {
    const c=check([die(20),{operator:"+"},{number:4}],{ignorePrecast:true});
    const {roll}=await evaluatePhysical(c,[13]);assert.equal(roll.total,17);assert.equal(roll.d20.method,"digital");
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
});
test("completed roll serialization avoids core evaluator that strips both bindings",async()=>{
  globalThis.CONFIG=registry();
  try {
    const c=check([die(20),{operator:"+"},{number:6}],{ignorePrecast:true,ignoreProvider:true});
    const {roll}=await evaluatePhysical(c,[16]);assert.ok(roll instanceof RuntimeRoll);
    assert.equal(roll.total,22);assert.equal(roll.d20.results[0].result,16);assert.equal(roll.d20.method,"digital");
  }finally{delete globalThis.CONFIG;}
});
test("damage AST reconstruction retains weapon modifier and mixed damage types",async()=>{
  const c=damage([template([die(8),{operator:"+"},{number:5}],{type:"slashing"}),
    template([die(6,2)],{type:"fire"})]);
  const {rolls}=await evaluateDamagePhysical(c,[phys(6,3),phys(8,7),phys(6,5)]);
  assert.deepEqual(rolls.map(r=>[r.options.type,r.total]),[["slashing",12],["fire",8]]);
});
test("detached damage terms avoid AST loss and preserve mixed-dice order",async()=>{
  globalThis.CONFIG=registry();
  try{
    const c=damage([template([die(8),{operator:"+"},{number:2}],{type:"piercing",ignorePrecast:true}),
      template([die(6,2)],{type:"fire",ignorePrecast:true})]);
    const {rolls}=await evaluateDamagePhysical(c,[phys(6,4),phys(6,5),phys(8,7)]);
    assert.deepEqual(rolls.map(r=>r.total),[9,9]);
    assert.deepEqual(rolls.flatMap(r=>r.dice.map(d=>d.method)),["digital","digital"]);
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
});
test("no fallback substitutes random rolls for unsupported modifier",async()=>{
  globalThis.CONFIG=registry();
  try{
    await assert.rejects(evaluatePhysical(check([die(20,1,["unsupported"]),{operator:"+"},{number:4}],
      {ignorePrecast:true,ignoreProvider:true}),[8]),e=>e.stage==="Resolve native d20");
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
});

test("detached native terms preserve disadvantage, reliable talent and real rerolls",async()=>{
  const d20=mod=>check([die(20,1,mod),{operator:"-"},{number:2}]);
  const dis=await evaluatePhysical(d20(["dis"]),[17,6]);assert.equal(dis.roll.total,4);
  assert.equal(dis.roll.d20.results[0].discarded,true);
  const min=await evaluatePhysical(d20(["min10"]),[3]);assert.equal(min.roll.total,8);
  assert.equal(min.roll.d20.results[0].result,10);
  assert.equal((await evaluatePhysical(d20(["r1=1"]),[1])).pending,true);
  const reroll=await evaluatePhysical(d20(["r1=1"]),[1,18]);assert.equal(reroll.roll.total,16);
  assert.equal(reroll.roll.d20.results[0].rerolled,true);
});
test("extra random terms cannot generate unmeasured linked dice",async()=>{
  const c=check([die(20),{operator:"+"},die(4)]);
  await assert.rejects(evaluatePhysical(c,[8]),/additional random dice/);
});
test("modified damage term uses native reroll and next same-faced damage receives remaining die",async()=>{
  const c=damage([template([die(6,1,["r1=1"]),{operator:"+"},{number:3}],{type:"slashing"}),
    template([die(6)],{type:"fire"})]);
  assert.deepEqual(await evaluateDamagePhysical(c,[phys(6,1),phys(6,5)]),{pending:true,needed:{6:1}});
  const {rolls}=await evaluateDamagePhysical(c,[phys(6,1),phys(6,5),phys(6,4)]);
  assert.deepEqual(rolls.map(r=>r.total),[8,4]);assert.equal(rolls[0].dice[0].results[0].active,false);
});
test("native deserialization failure falls back to equivalent base card and keeps privacy",async()=>{
  class BrokenNative extends RuntimeRoll {
    static fromData(data){if(data.evaluated)throw Error("Native class rejects evaluated terms");return new this(data);}
  }
  const c={...check([die(20),{operator:"+"},{number:6}],{ability:"int"}),RollClass:BrokenNative,message:{flavor:"Nature",type:"skill"}};
  globalThis.foundry={dice:{Roll:RuntimeRoll,terms:{Die:NativeDie,OperatorTerm,NumericTerm}}};
  try{
    const {roll}=await evaluatePhysical(c,[15]);
    assert.ok(isCompatibilityRoll(roll));assert.equal(roll.total,21);
    assert.equal(roll.dice[0].results[0].result,15);
    const posts=[];
    await publishLinked(c,roll,{speaker:{alias:"Mage"},mode:"self"},()=>true,
      {create:async(data,options)=>posts.push({data,options})},{user:{id:"me"}});
    assert.equal(posts.length,1);assert.equal(posts[0].data.type,"base");
    assert.match(posts[0].data.flavor,/Nature.*compatibility/);
    assert.deepEqual(posts[0].data.whisper,["me"]);assert.equal(posts[0].data.rolls[0].total,21);
    assert.equal(posts[0].data.flags["dice-so-nice"].interactive,false);
  }finally{delete globalThis.foundry;}
});

test("raw-roll construction is the final exact fallback, including negative modifiers",async()=>{
  class BrokenNative extends RuntimeRoll {
    static fromData(data){if(data.evaluated)throw Error("Native class rejects evaluated terms");return new this(data);}
  }
  class CoreDie {constructor(data){Object.assign(this,data);}}
  class CoreOp {constructor(data){Object.assign(this,data);}}
  class CoreNumber {constructor(data){Object.assign(this,data);}}
  class CoreRoll {
    constructor(terms){this.terms=terms;this.total=null;}
    static fromData(){throw Error("Core does not restore native serialization");}
    static fromTerms(terms){return new this(terms);}
    get dice(){return this.terms.filter(t=>t instanceof CoreDie);}
    async evaluate(){
      this.total=0;let sign=1;
      for(const t of this.terms){
        if(t instanceof CoreOp){sign=t.operator==="-"?-1:1;continue;}
        this.total+=sign*(t instanceof CoreDie?t.results.reduce((s,r)=>s+r.result,0):t.number);
      }
      this._evaluated=true;return this;
    }
  }
  globalThis.foundry={dice:{Roll:CoreRoll,terms:{Die:CoreDie,OperatorTerm:CoreOp,NumericTerm:CoreNumber}}};
  try{
    for(const [operator,expected] of [["+",19],["-",9]]){
      const c={...check([die(20),{operator},{number:5}]),RollClass:BrokenNative};
      const {roll}=await evaluatePhysical(c,[14]);
      assert.equal(roll.total,expected);assert.equal(roll.dice[0].results[0].result,14);
      assert.ok(isCompatibilityRoll(roll));
    }
  }finally{delete globalThis.foundry;}
});
test("a failed native prepare-only message can use a compatibility card, with no duplicate create",async()=>{
  class PrepareFails extends RuntimeRoll {
    static async toMessage(_rolls,_data,options){assert.equal(options.create,false);throw Error("Native card rejects format");}
  }
  const c={...check([die(20),{operator:"+"},{number:4}]),RollClass:PrepareFails,message:{flavor:"Nature",type:"skill"}};
  const {roll}=await evaluatePhysical(c,[12]);
  let count=0;
  await publishLinked(c,roll,{speaker:{alias:"Mage"},mode:"public"},()=>true,
    {create:async(data)=>{count++;assert.equal(data.type,"base");assert.equal(data.rolls[0].total,16);}});
  assert.equal(count,1);
});

// Minimal DOM that models the two Foundry chat containers and reparenting.
function dom(){
  const doc={nodes:[],querySelectorAll(s){return this.nodes.filter(n=>n.isConnected&&(s===".gfr-panel"?n.panel:n.input));}};
  const node=(props={})=>{
    const n={ownerDocument:doc,children:[],parentElement:null,isConnected:true,visible:true,...props,
      closest(selector){if(selector.includes("hidden"))return this.visible?null:this;return this.inSidebar?this:null;},
      getClientRects(){return this.visible?[{}]:[];},
      contains(el){return el===this||this.children.some(c=>c.contains(el));},
      insertBefore(el,anchor){el.remove();const index=this.children.indexOf(anchor);this.children.splice(index<0?this.children.length:index,0,el);el.parentElement=this;el.isConnected=true;},
      remove(){if(this.parentElement){this.parentElement.children=this.parentElement.children.filter(c=>c!==this);this.parentElement=null;}this.isConnected=false;}
    };
    Object.defineProperty(n,"nextElementSibling",{get(){const p=this.parentElement;return p?.children[p.children.indexOf(this)+1]??null;}});
    doc.nodes.push(n);return n;
  };
  return {doc,node};
}
test("one persistent panel moves from floating chat to sidebar and back, removes orphans",()=>{
  const {doc,node}=dom(),floating=node(),sidebar=node(),i1=node({input:true}),i2=node({input:true,inSidebar:true});
  floating.insertBefore(i1,null);sidebar.insertBefore(i2,null);i2.visible=false;
  const create=()=>node({panel:true});
  let panel=reconcilePanel(doc,null,create,true,sidebar);
  assert.equal(panel.parentElement,floating);
  const stray=create();floating.insertBefore(stray,i1);i2.visible=true;
  assert.equal(chatAnchor(doc,sidebar),i2);
  const original=panel;panel=reconcilePanel(doc,panel,create,true,sidebar);
  assert.equal(panel,original);assert.equal(panel.parentElement,sidebar);assert.equal(stray.isConnected,false);
  assert.equal(doc.querySelectorAll(".gfr-panel").length,1);
  i2.visible=false;panel=reconcilePanel(doc,panel,create,true,sidebar);
  assert.equal(panel.parentElement,floating);assert.equal(doc.querySelectorAll(".gfr-panel").length,1);
  panel=reconcilePanel(doc,panel,create,false,sidebar);assert.equal(panel.isConnected,false);
});
