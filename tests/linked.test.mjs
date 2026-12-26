import test from "node:test";
import assert from "node:assert/strict";
import {buildOptions,eligibleToken,TokenSelection,RAW} from "../scripts/linked-selection.mjs";
import {captureNative,evaluatePhysical,publishLinked,LinkedSession} from "../scripts/linked-roll.mjs";
import {FreeRollEngine} from "../scripts/engine.mjs";

const config={abilities:{str:{label:"Strength"},dex:{label:"Dexterity"},int:{label:"Intelligence"},wis:{label:"Wisdom"}},
  skills:{ath:{label:"Athletics",ability:"str"},ste:{label:"Stealth",ability:"dex"},prc:{label:"Perception",ability:"wis"}}};
const actor={type:"character",isOwner:true,system:{skills:{ath:{ability:"int"},ste:{},prc:{ability:"invalid"}},
  abilities:{str:{},dex:{},int:{},wis:{}}},rollSkill(){},rollAbilityCheck(){},rollSavingThrow(){},
  items:new Map([["sword",{id:"sword",name:"Longsword",system:{activities:new Map([
    ["hit",{id:"hit",type:"attack",name:"Slash",rollAttack(){}}],
    ["heal",{id:"heal",type:"heal",name:"Heal"}]
  ])}}]])};
const options=buildOptions(actor,config);
const ctx={mode:"public",speaker:{actor:"actor",token:"token"},tokenKey:"Scene.A.Token.B",choice:options[0]};
test("skill menu uses actor's reassigned ability and config fallback",()=>{
  const ath=options.find(x=>x.id==="skill:ath"),ste=options.find(x=>x.id==="skill:ste");
  assert.equal(ath.name,"Athletics (Intelligence)");
  assert.deepEqual(ath.params,{skill:"ath",ability:"int"});
  assert.equal(ste.ability,"dex"); assert.equal(options.some(x=>x.id==="skill:prc"),false);
});
test("menu links checks, saves and true item attack activities",()=>{
  assert.equal(options.find(x=>x.id==="save:wis").method,"rollSavingThrow");
  assert.equal(options.find(x=>x.id==="check:str").method,"rollAbilityCheck");
  assert.equal(options.find(x=>x.id==="attack:sword:hit").name,"Longsword — Slash");
  assert.equal(options.filter(x=>x.group==="Attacks").length,1);
});
test("single owned PC/NPC only; unsupported system leaves raw available",()=>{
  const token={document:{uuid:"Scene.A.Token.B"},actor};
  assert.equal(eligibleToken([token],"dnd5e","6.1.0"),token);
  assert.equal(eligibleToken([token],"dnd5e","5.3.0"),token);
  assert.equal(eligibleToken([token,token],"dnd5e","6.1.0"),null);
  assert.equal(eligibleToken([token],"pf2e","6.1.0"),null);
  assert.equal(eligibleToken([{...token,actor:{...actor,type:"npc",isOwner:false}}],"dnd5e","6.1.0"),null);
});
test("reset mode forgets current choice when switching tokens",()=>{
  const s=new TokenSelection();
  s.sync("A",options,"reset");s.choose("skill:ath");s.sync("B",options,"reset");
  assert.equal(s.selected,RAW);s.sync("A",options,"reset");assert.equal(s.selected,RAW);
});
test("remember mode restores a distinct selection per token, even with same actor",()=>{
  const s=new TokenSelection();
  s.sync("A",options,"remember");s.choose("skill:ath");s.sync("B",options,"remember");s.choose("save:wis");
  s.sync("A",options,"remember");assert.equal(s.selected,"skill:ath");
  s.sync(null,[],"remember");assert.equal(s.selected,RAW);
  s.sync("B",options,"remember");assert.equal(s.selected,"save:wis");
  const restored=new TokenSelection(s.memory);restored.sync("A",options,"remember");assert.equal(restored.selected,"skill:ath");
});
test("deleted attack falls back to raw; skill reassignment invalidates old context",()=>{
  const s=new TokenSelection();s.sync("A",options,"remember");s.choose("attack:sword:hit");
  assert.equal(s.sync("A",options.filter(x=>x.group!=="Attacks"),"remember"),true);assert.equal(s.selected,RAW);
  s.sync("A",options,"remember");s.choose("skill:ath");
  assert.equal(s.sync("A",options.map(x=>x.id==="skill:ath"?{...x,ability:"str"}:x),"remember"),true);
});
class Die {
  constructor(data){Object.assign(this,data)}
  toJSON(){return {faces:this.faces,method:this.method,results:this.results}}
  async roll(){throw Error("Random d20 not allowed in linked test")}
}
class D20Roll {
  constructor(data){this.opts=data.opts;this.d20=new Die({faces:20,method:"godice",results:[]});this.options={ability:"int"};this._evaluated=false}
  toJSON(){return {opts:this.opts}}
  static fromData(data){return new D20Roll(data)}
  async evaluate(){
    const d=this.d20;
    await d.roll();
    if (this.opts.reroll && d.results[0].result===1) {d.results[0].active=false;await d.roll();}
    if (this.opts.adv || this.opts.dis) {
      await d.roll();
      const kept=(d.results[0].result>=d.results[1].result)===!!this.opts.adv?0:1;
      d.results[1-kept].active=false;d.results[1-kept].discarded=true;
    }
    this.total=d.results.filter(r=>r.active).reduce((a,r)=>a+r.result,0)+this.opts.bonus;
    this._evaluated=true;
  }
  static async toMessage(rolls,data,{rollMode}){return {...data,rolls,whisper:rollMode==="blind"?["GM"]:[],blind:rollMode==="blind"}}
}
const template=opts=>({RollClass:D20Roll,template:{opts},message:{flavor:"Athletics",system:{skill:"ath"}}});
test("native physical d20 uses native numeric modifiers, no replacement die",async()=>{
  const {roll}=await evaluatePhysical(template({bonus:7}),[14]);
  assert.equal(roll.total,21);assert.equal(roll.d20.method,"digital");assert.equal(roll.d20.results[0].result,14);
});
test("native advantage waits for second physical die and preserves both",async()=>{
  const t=template({bonus:3,adv:true});
  assert.equal((await evaluatePhysical(t,[4])).pending,true);
  const {roll}=await evaluatePhysical(t,[4,17]);
  assert.equal(roll.total,20);assert.deepEqual(roll.d20.results.map(x=>x.result),[4,17]);
  assert.equal(roll.d20.results[0].discarded,true);
});
test("disadvantage chooses lower physical result; reroll requires another physical throw",async()=>{
  let r=await evaluatePhysical(template({bonus:2,dis:true}),[18,5]);assert.equal(r.roll.total,7);
  const t=template({bonus:2,reroll:true});
  assert.equal((await evaluatePhysical(t,[1])).pending,true);
  r=await evaluatePhysical(t,[1,9]);assert.equal(r.roll.total,11);
});
test("invalid or extra physical results are rejected",async()=>{
  await assert.rejects(evaluatePhysical(template({bonus:0}),[21]));
  await assert.rejects(evaluatePhysical(template({bonus:0}),[1,2]));
});
test("capture isolates native hook and cancels actual native evaluation",async()=>{
  let handler,removed=false,cancelled=false,unrelated=false;
  const subject={async rollSkill(c,d,m){
    assert.equal(c.ability,"int");assert.equal(c.evaluate,false);assert.equal(d.configure,false);assert.equal(m.create,false);
    unrelated=handler([new D20Roll({opts:{bonus:8}})],{hookNames:["skill"],subject:{}},d,m)===undefined;
    cancelled=handler([new D20Roll({opts:{bonus:6}})],{...c,subject:this},d,{data:{flavor:"Athletics"}})===false;
  }};
  const Hooks={on(_h,fn){handler=fn;return 1},off(){removed=true}};
  const cap=await captureNative(subject,options.find(x=>x.id==="skill:ath"),Hooks);
  assert.equal(cap.template.opts.bonus,6);assert.ok(cancelled&&unrelated&&removed);
});
test("linked chat carries native card, DSN flag and blind privacy",async()=>{
  const t=template({bonus:3});const {roll}=await evaluatePhysical(t,[10]);const messages=[];
  await publishLinked(t,roll,{...ctx,mode:"blind"},()=>true,{create:async (data,opts)=>messages.push({data,opts})},{user:{id:"player"},users:[{id:"GM",isGM:true},{id:"player",isGM:false}]});
  assert.equal(messages[0].data.blind,true);assert.deepEqual(messages[0].data.whisper,["GM"]);
  assert.equal(messages[0].data.system.skill,"ath");assert.equal(messages[0].data.flags["dice-so-nice"].interactive,false);
  await publishLinked(t,roll,ctx,()=>false,{create:async()=>assert.fail("posted stale roll")});
});
test("session waits for all d20s; switching token cancels incomplete check",async()=>{
  let posted=[];
  const linked=new LinkedSession({capture:async()=>template({bonus:4,adv:true}),evaluate:evaluatePhysical,
    publish:async(_cap,roll,c)=>posted.push({roll,c})});
  await linked.accept([{faces:20,value:2}],ctx,()=>true);assert.equal(linked.pending,true);
  const newCtx={...ctx,tokenKey:"B"};await linked.accept([{faces:20,value:12}],newCtx,()=>true);
  assert.equal(posted.length,0);assert.equal(linked.count,1);
  await linked.accept([{faces:20,value:18}],newCtx,()=>true);
  assert.equal(posted[0].roll.total,22);assert.equal(posted[0].c.tokenKey,"B");assert.equal(linked.count,0);
});
test("roll started before selection switch cannot post to the new token",async()=>{
  let active=ctx;let posts=0;
  const engine=new FreeRollEngine({eligible:()=>true,nativePending:()=>false,context:()=>active,delay:()=>0,publish:async()=>posts++});
  engine.start({die:{id:"1"}});active={...ctx,tokenKey:"B"};engine.end({die:{id:"1",shell:"D20",value:12}});
  await engine.chain;assert.equal(posts,0);
});
test("wrong dice message names the dice still needed",async()=>{
  const {DamageSession}=await import("../scripts/damage-roll.mjs");
  const said=[],linked=new LinkedSession({capture:async()=>assert.fail(),notify:m=>said.push(m)});
  await linked.accept([{faces:6,value:2}],ctx,()=>true);
  const damage=new DamageSession({capture:async()=>assert.fail(),notify:m=>said.push(m)});
  damage.prime=async()=>damage.session={dice:[],at:Date.now(),plan:{total:2},needed:{8:2}};
  await damage.accept([{faces:6,value:2}],ctx,()=>true);
  assert.deepEqual(said,["d20","2d8"].map(d=>"You rolled the wrong dice, check and try again. Use "+d+"."));
});
