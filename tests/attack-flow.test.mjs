import test from "node:test";
import assert from "node:assert/strict";
import {d20Plan,checkPrompt,attackOutcome,damageChoice} from "../scripts/attack-flow.mjs";

const plan=(number,modifiers)=>d20Plan({nativeTemplates:[{d20:{number,modifiers}}]});
test("d20 plan reads dnd5e 6 and 5.x advantage syntax",()=>{
  assert.deepEqual(plan(1,[]),{dice:1,mode:"normal"});
  assert.deepEqual(plan(1,["r1=1","adv"]),{dice:2,mode:"advantage"});
  assert.deepEqual(plan(1,["dis"]),{dice:2,mode:"disadvantage"});
  assert.deepEqual(plan(1,["adv2"]),{dice:3,mode:"advantage"});
  assert.deepEqual(plan(2,["kl"]),{dice:2,mode:"disadvantage"});
  assert.match(checkPrompt({dice:2,mode:"disadvantage"}),/Disadvantage · roll 2 d20s, lowest/);
  assert.match(checkPrompt({dice:2,mode:"disadvantage"},1),/1 of 2 received — roll 1 more d20$/);
  assert.match(checkPrompt({dice:1,mode:"normal"},1),/Reroll/);
});
test("critical and fumble use the kept natural die and the attack's own threshold",()=>{
  const r=(results,options={})=>({options,d20:{options:{},results}});
  assert.deepEqual(attackOutcome(r([{result:20}])),{critical:true,fumble:false});
  assert.deepEqual(attackOutcome(r([{result:19}],{criticalSuccess:19})),{critical:true,fumble:false});
  assert.deepEqual(attackOutcome(r([{result:20,active:false,discarded:true},{result:1}])),{critical:false,fumble:true});
  assert.deepEqual(attackOutcome({options:{},dice:[{options:{},results:[{result:19}]}]},{template:{options:{criticalSuccess:19}}}),{critical:true,fumble:false});
});
test("damage choice honours weapon mode and critical, never another item",()=>{
  const o=["damage:a:x","damage:a:x:crit","damage:a:x:mode:twoHanded","damage:a:x:mode:twoHanded:crit","damage:b:x"].map(id=>({id}));
  const attack={method:"rollAttack",itemId:"a",activityId:"x"},id=(m,c)=>damageChoice(o,attack,{mode:m,critical:c})?.id;
  assert.equal(id(undefined,false),"damage:a:x");assert.equal(id("twoHanded",true),"damage:a:x:mode:twoHanded:crit");
  assert.equal(id("thrown",true),"damage:a:x:crit");
  assert.equal(damageChoice(o,{...attack,itemId:"none"}),null);assert.equal(damageChoice(o,{...attack,method:"rollSkill"}),null);
});

test("whole module: checks, attack to damage and back",async()=>{
  const listeners=new Map(),settings=new Map(),defs=new Map(),messages=[],notes=[],closers=new Map();let n=0;
  const on=(h,fn,once)=>{const id=++n;listeners.set(h,[...(listeners.get(h)??[]),{id,fn,once}]);return id;};
  const call=(h,...a)=>{let ok=true;for(const l of [...(listeners.get(h)??[])]){if(l.fn(...a)===false)ok=false;if(l.once)Hooks.off(h,l.id);}return ok;};
  globalThis.Hooks={on:(h,f)=>on(h,f),once:(h,f)=>on(h,f,true),off:(h,id)=>listeners.set(h,listeners.get(h).filter(l=>l.id!==id))};
  const settle=()=>new Promise(r=>setTimeout(r,15));
  class Die{#m;constructor(d){Object.assign(this,{number:1,modifiers:[],results:[],options:{}},structuredClone({...d,method:undefined}));this.method=d.method;this._evaluated=this.results.length>0;}
    get method(){return this.#m;}set method(v){if(!this.#m&&v in CONFIG.Dice.fulfillment.methods)this.#m=v;}
    get total(){return this._evaluated?this.results.filter(r=>r.active!==false).reduce((s,r)=>s+r.result,0):undefined;}
    async roll(){assert.fail("random die");}
    async _evaluateAsync(){while(this.results.length<2)await this.roll();const f=this.modifiers.includes("adv")?Math.max:Math.min,k=f(...this.results.map(r=>r.result));
      let kept=false;for(const r of this.results){if(!kept&&r.result===k){kept=true;continue;}r.active=false;r.discarded=true;}}
    toJSON(){const {faces,number,modifiers,results,options}=this;return {faces,number,modifiers,results,options};}}
  class Roll{static RESOLVERS=new Map();static get defaultImplementation(){return this;}
    constructor(d){this.options=structuredClone(d.options??{});this.formula=d.formula;this._evaluated=!!d.evaluated;this.total=d.total;
      this.terms=d.terms.map(t=>t.faces?new Die(t):t.operator?{operator:t.operator,isDeterministic:true,toJSON:()=>({operator:t.operator})}:{number:t.number,isDeterministic:true,toJSON:()=>({number:t.number})});}
    get dice(){return this.terms.filter(t=>t instanceof Die);}get d20(){return this.terms[0]?.faces===20?this.terms[0]:undefined;}
    static fromData(d){return new this(d);}toJSON(){return {options:this.options,formula:this.formula,evaluated:this._evaluated,total:this.total,terms:this.terms.map(t=>t.toJSON())};}
    static async toMessage(rolls,data){return {...data,rolls};}}
  const native=(subject,c,d,m,build)=>{for(const h of c.hookNames)call("dnd5e.preRoll"+h[0].toUpperCase()+h.slice(1),c,d,m);
    assert.equal(call("dnd5e.postRollConfiguration",build(c),{...c,subject},d,m),false);};
  const d20=(c,bonus)=>{const o=c.rolls[0].options,mode=o.advantage&&!o.disadvantage?["adv"]:o.disadvantage&&!o.advantage?["dis"]:[];
    return [new Roll({options:o,formula:"1d20",terms:[{faces:20,modifiers:mode},{operator:"+"},{number:bonus}]})];};
  const activity={id:"hit",type:"attack",name:"",damage:{parts:[{}]},
    async rollAttack(c,d,m){native(this,{...c,rolls:[{options:{attackMode:"twoHanded",ability:"str",criticalSuccess:19}}]},d,m,c=>d20(c,7));m.data={flavor:"attack"};},
    async rollDamage(c,d,m){native(this,c,d,m,()=>[new Roll({options:{isCritical:c.isCritical,mode:c.attackMode},formula:c.isCritical?"2d10 + 4":"1d10 + 4",
      terms:[{faces:10,number:c.isCritical?2:1},{operator:"+"},{number:4}]})]);}};
  const actor={type:"character",isOwner:true,uuid:"Actor.A",system:{skills:{ste:{ability:"dex"}},abilities:{dex:{}}},
    async rollSkill(c,d,m){native(this,{...c,rolls:[{options:{disadvantage:true}}]},d,m,c=>d20(c,5));},
    items:new Map([["sword",{id:"sword",name:"Longsword",type:"weapon",system:{attackModes:[{value:"oneHanded",label:"One"},{value:"twoHanded",label:"Two"}],activities:new Map([["hit",activity]])}}]])};
  const users=[{id:"me",isGM:false},{id:"gm",isGM:true}];
  globalThis.CONFIG={DND5E:{abilities:{dex:"Dexterity"},skills:{ste:{label:"Stealth",ability:"dex"}}},Dice:{fulfillment:{methods:{mersenne:{interactive:false},godice:{interactive:true}}}}};
  globalThis.game={ready:true,user:users[0],users,world:{id:"w"},system:{id:"dnd5e",version:"6.1.2"},i18n:{localize:s=>s},
    settings:{register:(a,k,d)=>{defs.set(a+"."+k,d);settings.set(a+"."+k,d.default);},get:(a,k)=>settings.get(a+"."+k),set:async(a,k,v)=>{settings.set(a+"."+k,v);defs.get(a+"."+k)?.onChange?.(v);}},
    modules:new Map([["godice",{active:true,api:{connection:{isConnected:true,connectedDice:new Map()}}}],["dice-so-nice",{active:true}],["godice-free-roll",{active:true}]])};
  settings.set("godice.websocketurl","ws://x");settings.set("core.messageMode","public");
  globalThis.foundry={dice:{Roll,terms:{Die}},documents:{ChatMessage:{getSpeaker:()=>({alias:"Hero"}),create:async d=>messages.push(d)}}};
  const note=s=>notes.push(s);globalThis.ui={notifications:{info:note,warn:note,error:s=>assert.fail(s)}};
  globalThis.document={querySelectorAll:()=>[]};globalThis.window={addEventListener:(k,f)=>closers.set(k,f)};
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{request:async(a,b,cb)=>cb({})}}});
  globalThis.canvas={tokens:{controlled:[{name:"Hero",actor,document:{uuid:"T"}}]}};
  await import("../scripts/main.mjs");call("init");call("ready");
  const api=game.modules.get("godice-free-roll").api;await api.enable();await settle();call("controlToken");
  let die=0;const throwDie=async(faces,value)=>{const id="d"+ ++die;call("godice-roll-started",{die:{id}});call("godice-roll-ended",{die:{id,shell:"D"+faces,value}});await settle();};
  try{
    // Sheet disadvantage: announced up front, explained after the first die.
    api.selectAction("skill:ste");await settle();assert.equal(api.status().checkDice,2);
    await throwDie(20,17);assert.equal(messages.length,0);assert.match(notes.at(-1),/Disadvantage · 1 of 2 received/);
    await throwDie(20,6);assert.equal(messages.length,1);assert.equal(messages[0].rolls[0].total,11);
    // Normal override: one throw, one result, every time.
    assert.equal(api.setAdvantage("normal"),true);await settle();assert.equal(api.status().checkDice,1);
    await throwDie(20,12);await throwDie(20,3);assert.deepEqual(messages.slice(1).map(m=>m.rolls[0].total),[17,8]);
    // Hit -> matching damage mode -> back to the attack; override was reset.
    const attack="attack:sword:hit";api.selectAction(attack);await settle();assert.equal(api.status().advantage,"auto");
    await throwDie(20,12);assert.equal(messages.at(-1).rolls[0].total,19);
    assert.equal(api.status().action,"damage:sword:hit:mode:twoHanded");assert.match(notes.at(-1),/Longsword · 1d10 \+ 4.*Roll 1d10/);
    await throwDie(10,8);assert.equal(messages.at(-1).rolls[0].total,12);assert.equal(messages.at(-1).rolls[0].options.mode,"twoHanded");
    assert.equal(api.status().action,attack);assert.equal(api.status().awaitingDamage,false);
    // Expanded crit range (19) -> critical damage.
    await throwDie(20,19);assert.equal(api.status().action,"damage:sword:hit:mode:twoHanded:crit");assert.match(notes.at(-1),/Critical hit!/);
    await throwDie(10,3);assert.equal(api.status().action,"damage:sword:hit:mode:twoHanded:crit");await throwDie(10,9);
    assert.equal(messages.at(-1).rolls[0].total,16);assert.equal(api.status().action,attack);
    // Natural 1 stays on the attack; a miss can be skipped.
    await throwDie(20,1);assert.equal(api.status().action,attack);assert.match(notes.at(-1),/Natural 1/);
    await throwDie(20,4);assert.equal(api.status().awaitingDamage,true);api.skipDamage();assert.equal(api.status().action,attack);
    // Blind player rolls do not leak a critical.
    await api.setVisibility("blind");const before=notes.length;await throwDie(20,20);
    assert.equal(api.status().action,"damage:sword:hit:mode:twoHanded");assert.equal(notes.slice(before).some(s=>/Critical|Natural/.test(s)),false);
    api.skipDamage();await api.setVisibility("public");
    // Manually chosen damage is left alone, and the setting disables the flow.
    api.selectAction("damage:sword:hit");await settle();await throwDie(10,5);assert.equal(api.status().action,"damage:sword:hit");
    await game.settings.set("godice-free-roll","attackFlow",false);api.selectAction(attack);await settle();await throwDie(20,15);
    assert.equal(api.status().action,attack);
    // The temporary damage step is never the remembered selection.
    assert.equal(settings.get("godice-free-roll.tokenSelections").T,attack);
    assert.equal([...listeners].filter(([h,l])=>/preRoll|postRoll/.test(h)&&l.length).length,0);
  }finally{closers.get("pagehide")();}
});
