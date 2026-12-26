import test from "node:test";
import assert from "node:assert/strict";
import {evaluatePhysical} from "../scripts/linked-roll.mjs";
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
test("documented provider survives AST re-instantiation and native advantage",async()=>{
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
test("native provider retries a runtime that strips pre-cast results",async()=>{
  globalThis.CONFIG=registry();
  try {
    const c=check([die(20),{operator:"+"},{number:4}],{ignorePrecast:true});
    const {roll}=await evaluatePhysical(c,[13]);assert.equal(roll.total,17);assert.equal(roll.d20.method,"digital");
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
});
test("serialized additive fallback preserves native class and exact physical result even when core strips both bindings",async()=>{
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
test("damage provider handles AST loss without changing mixed-dice order",async()=>{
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
    await assert.rejects(evaluatePhysical(check([die(20,1,["adv"]),{operator:"+"},{number:4}],
      {ignorePrecast:true,ignoreProvider:true}),[8,15]),e=>e.stage==="Bind physical d20");
    assert.deepEqual(Object.keys(CONFIG.Dice.fulfillment.methods),["digital"]);
  }finally{delete globalThis.CONFIG;}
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
