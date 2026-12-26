import test from "node:test";
import assert from "node:assert/strict";
import {buildOptions} from "../scripts/linked-selection.mjs";
import {captureNative,damageParameters,publishLinked} from "../scripts/linked-roll.mjs";
import {damagePlan,evaluateDamagePhysical,DamageSession} from "../scripts/damage-roll.mjs";

class Die {
  constructor(data){Object.assign(this,data);this.results??=[];this.minValue??=1;}
  toJSON(){return {faces:this.faces,number:this.number,method:this.method,modifier:this.modifier,results:this.results,minValue:this.minValue}}
  async roll(){throw Error("Digital fallback forbidden in test")}
  async evaluate(){
    for(let i=0;i<this.number;i++)await this.roll();
    if(this.modifier==="r1")for(const r of [...this.results])if(r.result===1){r.active=false;await this.roll()}
    if(this.modifier==="min2")for(const r of this.results)r.result=Math.max(2,r.result);
    return this.results.filter(r=>r.active!==false).reduce((sum,r)=>sum+r.result,0);
  }
}
class NumericTerm {
  constructor(value){this.number=value;this.isDeterministic=true;}
}
class DamageRoll {
  constructor(data){
    this.data=data;this.options={type:data.type,isCritical:data.critical};this.formula=data.formula;
    this.terms=data.dice.map(d=>new Die({...d,method:"godice",results:[]}));
    this.terms.push(new NumericTerm(data.bonus??0));this._evaluated=false;
  }
  static fromData(data){return new DamageRoll(data)}
  toJSON(){return this.data}
  get dice(){return this.terms.filter(t=>t instanceof Die)}
  async evaluate(options){
    assert.equal(options.allowInteractive,false);
    this.total=0;
    for(const t of this.terms)this.total+=t instanceof Die?await t.evaluate():t.number;
    this._evaluated=true;
  }
  static async toMessage(rolls,data,{rollMode}){
    return {...data,rolls,whisper:rollMode==="blind"?["GM"]:[],blind:rollMode==="blind"};
  }
}
const part=(dice,bonus,type="slashing",critical=false)=>({dice,bonus,type,critical,
  formula:dice.map(d=>d.number+"d"+d.faces).join(" + ")+(bonus?" + "+bonus:"")});
const d=(faces,number=1,modifier)=>({faces,number,modifier});
const cast=(...parts)=>({damage:true,RollClass:DamageRoll,templates:parts,message:{type:"damage",flavor:"Weapon",system:{activity:"attack"} }});
const ctx={mode:"public",speaker:{actor:"actor",token:"token"},tokenKey:"A",choice:{id:"damage:sword:activity",method:"rollDamage"}};
const tokenDie=(faces,value)=>({faces,value});
test("native formula includes weapon ability and magic flat bonuses",async()=>{
  const c=cast(part([d(8)],5));
  const p=damagePlan(c);
  assert.deepEqual(p.required,{8:1});assert.equal(p.formula,"1d8 + 5 slashing");
  const result=await evaluateDamagePhysical(c,[tokenDie(8,6)]);
  assert.equal(result.rolls[0].total,11);
  assert.equal(result.rolls[0].dice[0].method,"digital");
});
test("multiple physical dice wait for complete formula, no partial post",async()=>{
  const c=cast(part([d(6,3)],4,"fire"));
  const r=await evaluateDamagePhysical(c,[tokenDie(6,2),tokenDie(6,4)]);
  assert.deepEqual(r,{pending:true,needed:{6:1}});
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(6,2),tokenDie(6,4),tokenDie(6,6)]);
  assert.equal(rolls[0].total,16);
});
test("mixed denominations in any arrival order; native damage types stay separate",async()=>{
  const c=cast(part([d(8)],4,"slashing"),part([d(6,2)],0,"fire"));
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(6,3),tokenDie(8,7),tokenDie(6,5)]);
  assert.deepEqual(rolls.map(r=>[r.options.type,r.total]),[["slashing",11],["fire",8]]);
});
test("same-face dice are assigned in the native damage-part order",async()=>{
  const c=cast(part([d(6)],2,"slashing"),part([d(6)],0,"cold"));
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(6,1),tokenDie(6,5)]);
  assert.deepEqual(rolls.map(r=>r.total),[3,5]);
});
test("critical dice use the native doubled formula and single modifier",async()=>{
  const c=cast(part([d(8,2)],5,"piercing",true));
  assert.deepEqual(damagePlan(c).required,{8:2});
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(8,6),tokenDie(8,2)]);
  assert.equal(rolls[0].options.isCritical,true);assert.equal(rolls[0].total,13);
});
test("rerolls require an extra real die; native minimum adjusts the effective result",async()=>{
  const c=cast(part([d(6,1,"r1")],3));
  const p=await evaluateDamagePhysical(c,[tokenDie(6,1)]);
  assert.deepEqual(p,{pending:true,needed:{6:1}});
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(6,1),tokenDie(6,5)]);
  assert.equal(rolls[0].total,8);assert.equal(rolls[0].dice[0].results[0].active,false);
  const min=await evaluateDamagePhysical(cast(part([d(6,1,"min2")],0)),[tokenDie(6,1)]);
  assert.equal(min.rolls[0].total,2);
});
test("fixed component can be included with another part; purely fixed damage has no dice",async()=>{
  const c=cast(part([],3,"acid"),part([d(4)],2,"fire"));
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(4,2)]);
  assert.deepEqual(rolls.map(r=>r.total),[3,4]);assert.equal(damagePlan(cast(part([],5))).total,0);
});
test("unsupported random terms, wrong denominations and extra results are rejected",async()=>{
  assert.throws(()=>damagePlan(cast(part([d(3)],0))),/Unsupported die/);
  await assert.rejects(evaluateDamagePhysical(cast(part([d(6)],0)),[tokenDie(6,7)]));
  await assert.rejects(evaluateDamagePhysical(cast(part([d(6)],0)),[tokenDie(6,5),tokenDie(6,3)]));
  await assert.rejects(evaluateDamagePhysical(cast(part([d(6)],0)),[tokenDie(6,5),tokenDie(8,3)]));
  class Unbound extends DamageRoll {static fromData(data){const r=new Unbound(data);r.terms.push({isDeterministic:false});return r}}
  assert.throws(()=>damagePlan({...cast(part([d(6)],0)),RollClass:Unbound}),/Unsupported complex/);
});
test("dropdown includes damage, critical, weapon modes, save spell, upcast; excludes heals and nondamaging attacks",()=>{
  const attack={id:"attack",type:"attack",name:"Slash",rollAttack(){},rollDamage(){},damage:{parts:[{}]}};
  const weapon={id:"sword",name:"Sword",type:"weapon",system:{activities:[attack],
    attackModes:[{value:"one",label:"One handed"},{value:"two",label:"Two handed"}]}};
  const spell={id:"spell",name:"Fireball",type:"spell",system:{level:3,activities:[{
    id:"save",type:"save",name:"Fireball",rollDamage(){},damage:{parts:[{scaling:{mode:"whole",number:1}}]}
  }]}};
  const heal={id:"heal",name:"Heal",type:"spell",system:{activities:[{id:"heal",type:"heal",rollDamage(){},damage:{parts:[{}]}}]}};
  const actor={type:"npc",system:{},items:[weapon,spell,heal]};
  const o=buildOptions(actor,{});
  assert.equal(o.find(x=>x.id==="damage:sword:attack").params.isCritical,false);
  assert.equal(o.find(x=>x.id==="damage:sword:attack:crit").params.isCritical,true);
  assert.equal(o.find(x=>x.id==="damage:sword:attack:mode:two").params.attackMode,"two");
  assert.equal(o.find(x=>x.id==="damage:spell:save:level:5").params.scaling,2);
  assert.equal(o.some(x=>x.id==="damage:spell:save:crit"),false);
  assert.equal(o.some(x=>x.itemId==="heal"),false);
});
test("native damage parameters preserve selected attack ability, ammo and mode",()=>{
  const arrow={id:"arrow"}, actor={items:new Map([["arrow",arrow]])};
  const item={system:{attackModes:[{value:"one"},{value:"two"}],ammunitionOptions:[{value:"arrow"}]},
    getFlag:()=>undefined};
  const activity={id:"act",type:"attack",ability:"str",_getAbilityOptions:()=>[{value:"str"},{value:"dex"}]};
  const p=damageParameters(actor,item,activity,{params:{isCritical:true}},{ability:"dex",attackMode:"two",ammunition:"arrow"});
  assert.deepEqual(p,{isCritical:true,ability:"dex",attackMode:"two",ammunition:arrow});
  const explicit=damageParameters(actor,item,activity,{params:{attackMode:"one",isCritical:false}},
    {ability:"dex",attackMode:"two",ammunition:""});
  assert.equal(explicit.attackMode,"one");assert.equal("ammunition" in explicit,false);
});
test("damage capture uses isolated native hook and preserves typed configuration",async()=>{
  let listener,removed=false,cancelled=false;
  const activity={id:"act",type:"save",async rollDamage(config,dialog,message){
    assert.equal(config.scaling,2);assert.equal(config.evaluate,false);assert.equal(dialog.configure,false);
    assert.equal(message.create,false);
    cancelled=listener([new DamageRoll(part([d(6,4)],0,"fire"))],
      {...config,subject:this,applicationOptions:{bypass:true}},dialog,{data:{type:"damage",system:{onSave:"half"}}})===false;
  }};
  const actor={items:new Map([["spell",{system:{activities:new Map([["act",activity]])}}]])};
  const captured=await captureNative(actor,{method:"rollDamage",itemId:"spell",activityId:"act",params:{scaling:2}},
    {on(_h,fn){listener=fn;return 1},off(){removed=true}});
  assert.ok(cancelled&&removed&&captured.damage);
  assert.equal(captured.templates.length,1);assert.equal(captured.message.system.onSave,"half");
  assert.deepEqual(captured.message.system.applicationOptions,{bypass:true});
});
test("one typed native damage chat message, DSN and blind privacy maintained",async()=>{
  const c=cast(part([d(8)],4,"slashing"),part([d(6)],0,"fire"));
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(8,6),tokenDie(6,5)]);
  const messages=[];
  await publishLinked(c,rolls,{...ctx,mode:"blind"},()=>true,{create:async(data,opts)=>messages.push({data,opts})},{user:{id:"player"},users:[{id:"GM",isGM:true},{id:"player",isGM:false}]});
  assert.equal(messages.length,1);assert.equal(messages[0].data.type,"damage");
  assert.equal(messages[0].data.rolls.length,2);assert.equal(messages[0].data.blind,true);
  assert.equal(messages[0].data.flags["dice-so-nice"].interactive,false);
});
test("damage preview shares capture, tracks remaining dice, rejects wrong die, posts once",async()=>{
  let captures=0;const posted=[],warnings=[];
  const s=new DamageSession({capture:async()=>{captures++;return cast(part([d(8),d(6,2)],4));},
    publish:async(_c,r)=>posted.push(r),notify:m=>warnings.push(m)});
  await s.prime(ctx,()=>true);assert.match(s.prompt,/1d8.*2d6/);
  await s.accept([tokenDie(10,8)],ctx,()=>true);assert.equal(s.count,0);
  await s.accept([tokenDie(6,3)],ctx,()=>true);assert.match(s.prompt,/1d6.*1d8/);assert.equal(posted.length,0);
  await s.accept([tokenDie(8,7)],ctx,()=>true);await s.accept([tokenDie(6,4)],ctx,()=>true);
  assert.equal(captures,1);assert.equal(posted[0][0].total,18);assert.equal(s.count,0);assert.equal(warnings.length,1);
});
test("token switching, expiration, and stale async capture cannot publish old damage",async()=>{
  let now=0;const published=[];
  const s=new DamageSession({capture:async()=>cast(part([d(6,2)],0)),publish:async(_c,r)=>published.push(r),now:()=>now});
  await s.accept([tokenDie(6,2)],ctx,()=>true);assert.equal(s.count,1);
  const next={...ctx,tokenKey:"B"};await s.accept([tokenDie(6,4)],next,()=>true);
  assert.equal(published.length,0);assert.equal(s.count,1);now=50000;s.expire();assert.equal(s.count,0);
  let resolve;const delayed=new DamageSession({capture:()=>new Promise(r=>resolve=r),publish:async()=>assert.fail("stale roll")});
  const promise=delayed.accept([tokenDie(6,5)],ctx,()=>true);delayed.cancel();resolve(cast(part([d(6)],0)));
  await promise;assert.equal(delayed.count,0);
});

test("a rerolled first damage type does not steal or reorder same-faced later damage",async()=>{
  const c=cast(part([d(6,1,"r1")],0,"slashing"),part([d(6)],0,"fire"));
  assert.deepEqual(await evaluateDamagePhysical(c,[tokenDie(6,1),tokenDie(6,5)]),{pending:true,needed:{6:1}});
  const {rolls}=await evaluateDamagePhysical(c,[tokenDie(6,1),tokenDie(6,5),tokenDie(6,4)]);
  assert.deepEqual(rolls.map(r=>[r.options.type,r.total]),[["slashing",5],["fire",4]]);
});
