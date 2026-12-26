import test from "node:test";
import assert from "node:assert/strict";

test("Foundry/GoDice/DSN integration with mocked v14 runtime", async () => {
  const listeners = new Map(), settings = new Map(), defs = new Map(), messages = [], windowEvents = new Map();
  const call = (hook,...args) => {
    for (const listener of listeners.get(hook) ?? []) {
      listener.fn(...args);
      if (listener.once) listeners.set(hook,listeners.get(hook).filter(l=>l!==listener));
    }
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
    async toMessage(data,options){messages.push({roll:this,data,options});}
  }
  const connection={isConnected:true,connectedDice:new Map([["die",{shell:"D20"}]])};
  globalThis.Hooks={once:(h,fn)=>on(h,fn,true),on:(h,fn)=>on(h,fn)};
  globalThis.game={
    ready:true, user:{id:"user",isGM:true,name:"GM"}, world:{id:"test"},
    settings:{
      register:(n,k,d)=>{defs.set(n+"."+k,d);settings.set(n+"."+k,d.default);},
      get:(n,k)=>settings.get(n+"."+k),
      set:async (n,k,v)=>{settings.set(n+"."+k,v);defs.get(n+"."+k)?.onChange?.(v);return v;}
    },
    modules:new Map([["godice",{active:true,api:{connection}}],["dice-so-nice",{active:true}],["godice-free-roll",{active:true}]])
  };
  settings.set("godice.websocketurl","ws://192.168.1.5:8596");
  settings.set("core.messageMode","public");
  globalThis.foundry={dice:{Roll,terms:{Die,OperatorTerm}},documents:{ChatMessage:{getSpeaker:()=>({alias:"GM",actor:"A"})}}};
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
  } finally {windowEvents.get("pagehide")();}
});
