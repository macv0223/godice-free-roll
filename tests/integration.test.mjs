import test from "node:test";
import assert from "node:assert/strict";

test("Foundry/GoDice/DSN integration with mocked v14 runtime", async () => {
  const listeners = new Map(), settings = new Map(), defs = new Map(), messages = [], windowEvents = new Map();
  const call = (hook,...args) => {
    let allowed=true;
    for (const listener of listeners.get(hook) ?? []) {
      if(listener.fn(...args)===false)allowed=false;
      if (listener.once) listeners.set(hook,listeners.get(hook).filter(l=>l!==listener));
    }
    return allowed;
  };
  const on=(hook,fn,once=false)=> {
    if (!listeners.has(hook)) listeners.set(hook,[]);
    listeners.get(hook).push({fn,once});
    return listeners.get(hook).length;
  };
  const flush=()=>new Promise(r=>setTimeout(r,10));
  class Die {constructor(data){Object.assign(this,data);}}
  class OperatorTerm {constructor(data){Object.assign(this,data);}}
  class Roll {
    static RESOLVERS = new Map();
    static get defaultImplementation(){return this;}
    constructor(terms){this.terms=terms;this.total=null;}
    get dice(){return this.terms.filter(t=>t.results);}
    static fromTerms(terms){return new Roll(terms);}
    async evaluate(options){
      assert.equal(options.allowInteractive,false);
      this.total=this.dice.flatMap(d=>d.results).reduce((n,r)=>n+r.result,0);
      return this;
    }
    async toMessage(data,options){if(options.create===false)return {...data,rolls:[this]};messages.push({roll:this,data,options});}
  }
  const connection={isConnected:true,connectedDice:new Map([["die",{shell:"D20"}]])};
  globalThis.Hooks={once:(h,fn)=>on(h,fn,true),on:(h,fn)=>on(h,fn),off:(h,id)=>listeners.set(h,listeners.get(h).filter((_,i)=>i!==id-1))};
  globalThis.game={
    ready:true, user:{id:"user",isGM:true,name:"GM"}, world:{id:"test"}, users:[{id:"user",isGM:true},{id:"player",isGM:false}],
    settings:{
      register:(n,k,d)=>{defs.set(n+"."+k,d);settings.set(n+"."+k,d.default);},
      get:(n,k)=>settings.get(n+"."+k),
      set:async (n,k,v)=>{settings.set(n+"."+k,v);defs.get(n+"."+k)?.onChange?.(v);return v;}
    },
    modules:new Map([["godice",{active:true,api:{connection}}],["dice-so-nice",{active:true}],["godice-free-roll",{active:true}]])
  };
  settings.set("godice.websocketurl","ws://192.168.1.5:8596");
  settings.set("core.messageMode","public");
  globalThis.foundry={dice:{Roll,terms:{Die,OperatorTerm}},documents:{ChatMessage:{getSpeaker:()=>({alias:"GM",actor:"A"}),create:async (data,options)=>messages.push({data,options,roll:data.rolls?.[0]})}}};
  globalThis.ui={notifications:{info(){},warn(){},error(){}}};
  globalThis.document={querySelectorAll:()=>[]};
  globalThis.window={addEventListener:(name,fn)=>windowEvents.set(name,fn)};
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{request:async(name,options,callback)=>callback({name})}}});
  await import("../scripts/main.mjs");
  call("init");call("ready");
  const api=game.modules.get("godice-free-roll").api;
  try {
    assert.equal(api.status().enabled,false);
    await api.enable();await flush();
    assert.equal(api.status().activeTab,true);
    call("godice-roll-started",{die:{id:"A",shell:"D20"}});
    call("godice-roll-ended",{die:{id:"A",shell:"D20",value:19}});
    await flush();
    assert.equal(messages.length,1);
    assert.equal(messages[0].roll.total,19);
    assert.equal(messages[0].roll.dice[0].method,"digital");
    assert.equal(messages[0].options.messageMode,"public");
    assert.equal(messages[0].data.flags["dice-so-nice"].interactive,false);
    assert.equal(messages[0].data.flags["godice-free-roll"].physical,true);
    // A native active roll takes precedence.
    Roll.RESOLVERS.set("native",{});
    call("godice-roll-ended",{die:{id:"B",shell:"D6",value:6}});
    await flush();
    assert.equal(messages.length,1);
    Roll.RESOLVERS.clear();
    settings.set("core.messageMode","blind");
    call("godice-roll-ended",{die:{id:"C",shell:"D20",value:5}});
    await flush();
    assert.equal(messages.length,2);
    assert.equal(messages[1].options.messageMode,"blind");
    assert.equal(messages[1].roll.total,5);
    // Explicit GM mode overrides chat mode.
    await game.settings.set("godice-free-roll","visibility","gm");
    call("godice-roll-ended",{die:{id:"D",shell:"D6",value:2}});
    await flush();
    assert.equal(messages[2].options.messageMode,"gm");
    // A disconnect and disabling must stop capture.
    connection.isConnected=false;
    call("godice-roll-ended",{die:{id:"E",shell:"D6",value:5}});
    await flush();assert.equal(messages.length,3);
    connection.isConnected=true;
    await api.disable();await flush();
    call("godice-roll-ended",{die:{id:"F",shell:"D6",value:3}});
    await flush();assert.equal(messages.length,3);

    // End-to-end linked damage: token -> dropdown/API -> GoDice events ->
    // native damage template and typed chat card.
    game.system={id:"dnd5e",version:"6.1.0"};game.i18n={localize:s=>s};
    globalThis.CONFIG={DND5E:{}};
    class PhysicalTestDie {
      constructor(data){Object.assign(this,data);this.minValue=1;this.results??=[];}
      toJSON(){return {faces:this.faces,number:this.number,method:this.method,results:this.results};}
      async roll(){assert.fail("Unexpected random roll");}
    }
    class DamageRoll {
      constructor(data){this.data=data;this.options={type:"fire",isCritical:false};this.formula="2d6 + 3";this.terms=[
        new PhysicalTestDie({faces:6,number:2,method:"godice",results:[]}),{isDeterministic:true,number:3}];}
      toJSON(){return this.data;}
      static fromData(data){return new DamageRoll(data);}
      get dice(){return this.terms.filter(t=>t instanceof PhysicalTestDie);}
      async evaluate(options){assert.equal(options.allowInteractive,false);for(let i=0;i<2;i++)await this.dice[0].roll();this.total=this.dice[0].results.reduce((n,r)=>n+r.result,3);}
      static async toMessage(rolls,data,{rollMode}){return {...data,rolls,whisper:rollMode==="gm"?["GM"]:[],blind:false};}
    }
    const activity={id:"burn",name:"Burn",type:"damage",damage:{parts:[{}]},async rollDamage(c,d,m){
      assert.equal(c.evaluate,false);assert.equal(call("dnd5e.postRollConfiguration",[new DamageRoll({})],
        {...c,subject:this},d,{data:{flavor:"Burn",type:"damage",system:{activity:"burn"}}}),false);
    }};
    const actor={type:"npc",isOwner:true,uuid:"Actor.A",system:{},items:new Map([["spell",{id:"spell",name:"Fire Bolt",type:"spell",system:{activities:new Map([["burn",activity]])}}]])};
    const token={name:"Mage",actor,document:{uuid:"Scene.S.Token.A"}};
    globalThis.canvas={tokens:{controlled:[token]}};
    await api.enable();await flush();call("controlToken");
    assert.ok(api.availableActions().some(a=>a.id==="damage:spell:burn"));
    assert.equal(api.selectAction("damage:spell:burn"),true);await flush();
    assert.match(api.status().damagePrompt,/2d6/);
    call("godice-roll-ended",{die:{id:"d6a",shell:"D6",value:5}});
    await flush();assert.equal(messages.length,3);assert.equal(api.status().damageDice,1);
    call("godice-roll-ended",{die:{id:"d6b",shell:"D6",value:4}});
    await flush();assert.equal(messages.length,4);assert.equal(messages[3].data.type,"damage");
    assert.equal(messages[3].data.rolls[0].total,12);assert.equal(messages[3].data.rolls[0].dice[0].method,"digital");
    assert.equal(messages[3].data.flags["dice-so-nice"].interactive,false);
    assert.equal(messages[3].options.messageMode,"gm");
    assert.deepEqual(messages[3].data.whisper,["user"]);
    assert.equal(api.selectAction("raw"),true);
    settings.set("core.messageMode","blind");
    for (const [pref,mode,whisper,blind] of [
      ["public","public",[],false],["gm","gm",["user"],false],
      ["blind","blind",["user"],true],["self","self",["user"],false],
      ["follow","blind",["user"],true]
    ]) {
      assert.equal(await api.setVisibility(pref),true);
      assert.equal(api.status().visibilityPreference,pref);
      assert.equal(api.status().visibility,mode);
      const before=messages.length;
      call("godice-roll-ended",{die:{id:"visibility-"+pref,shell:"D20",value:13}});
      await flush();
      assert.equal(messages.length,before+1);
      const message=messages.at(-1);
      assert.equal(message.options.messageMode,mode);
      assert.deepEqual(message.data.whisper,whisper);
      assert.equal(message.data.blind,blind);
      assert.equal(message.roll.total,13);
    }
    await Promise.all([api.setVisibility("gm"),api.setVisibility("self"),api.setVisibility("public")]);
    assert.equal(api.status().visibility,"public");
    assert.equal(game.settings.get("godice-free-roll","visibility"),"public");
  } finally {windowEvents.get("pagehide")();}
});
