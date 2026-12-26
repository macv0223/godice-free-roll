import test from "node:test";
import assert from "node:assert/strict";
import {resolveVisibility,applyVisibility,postVisible,publishRaw} from "../scripts/chat-visibility.mjs";
import {publishLinked} from "../scripts/linked-roll.mjs";

const runtime={user:{id:"player"},users:[{id:"gm1",isGM:true},{id:"gm2",isGM:true},{id:"player",isGM:false}]};
const modes=[
  ["public",[],false],["gm",["gm1","gm2"],false],
  ["blind",["gm1","gm2"],true],["self",["player"],false]
];

test("each explicit mode ignores conflicting core chat mode; Follow chat tracks it",()=>{
  for(const [mode] of modes){
    assert.equal(resolveVisibility(mode,()=>{throw Error("must not read core");}),mode);
    assert.equal(resolveVisibility("follow",()=>mode),mode);
    assert.equal(resolveVisibility("follow",()=>mode+"roll"),mode);
  }
  assert.equal(resolveVisibility("follow",()=>{throw Error("unavailable");}),"self");
  assert.equal(resolveVisibility("follow",()=>"ic"),"self");
  assert.equal(resolveVisibility("invalid",()=>"public"),"self");
});

test("explicit recipient policy overrides conflicting builder and helper privacy",()=>{
  const Chat={applyMode(data){return {...data,whisper:["wrong"],blind:true};},getWhisperRecipients(){return runtime.users.filter(u=>u.isGM);}};
  for(const [mode,whisper,blind] of modes){
    const original={flavor:"preserve",whisper:["old"],blind:true};
    const result=applyVisibility(original,mode,Chat,runtime);
    assert.deepEqual(result,{flavor:"preserve",whisper,blind});
    assert.deepEqual(original.whisper,["old"]);
  }
});

test("recipient resolution fails closed for missing or non-GM recipients",async()=>{
  let posts=0;
  const noGM={user:{id:"player"},users:[{id:"player",isGM:false}]};
  const Chat={create(){posts++;}};
  for(const mode of ["gm","blind"]){
    await assert.rejects(postVisible({},mode,()=>true,Chat,noGM),/No GM recipients/);
    await assert.rejects(postVisible({},mode,()=>true,{...Chat,getWhisperRecipients:()=>[{id:"player"}]},runtime),/non-GM/);
  }
  await assert.rejects(postVisible({},"self",()=>true,Chat,{}),/current user/);
  assert.equal(posts,0);
});

test("stale context cannot publish a prepared message",async()=>{
  assert.equal(await postVisible({},"public",()=>false,{create(){assert.fail("stale create");}},runtime),false);
});

test("raw and linked roll builders use prepare-only; all modes post once with preserved dice",async()=>{
  for(const [mode,whisper,blind] of modes){
    const posts=[];
    const measured={total:17,dice:[{results:[{result:13}]}],options:{}};
    const Chat={create(data,opts){posts.push({data,opts});}};
    const ctx={mode,speaker:{alias:"Player"}};
    const roll={...measured,async toMessage(data,opts){assert.equal(opts.create,false);return {...data,rolls:[this],whisper:["old"],blind:true};}};
    await publishRaw(roll,{flavor:"raw"},ctx,()=>true,Chat,runtime);
    for(const damage of [false,true]){
      const template={damage,message:{type:damage?"damage":"roll",system:{test:"preserved"}},
        RollClass:{async toMessage(rolls,data,opts){assert.equal(opts.create,false);return {...data,rolls,whisper:["old"],blind:true};}}};
      await publishLinked(template,measured,ctx,()=>true,Chat,runtime);
    }
    assert.equal(posts.length,3);
    for(const {data,opts} of posts){
      assert.deepEqual(data.whisper,whisper);
      assert.equal(data.blind,blind);
      assert.equal(opts.messageMode,mode);
      assert.equal(data.rolls[0].dice[0].results[0].result,13);
      assert.equal(data.rolls[0].total,17);
    }
    assert.equal(posts[1].data.system.test,"preserved");
    assert.equal(posts[2].data.type,"damage");
  }
});

test("raw prepare failure retains exact evaluated roll; failed chat create never retries",async()=>{
  const roll={total:7,async toMessage(){throw Error("prepare failed");}};
  let posts=0;
  await assert.rejects(publishRaw(roll,{flavor:"raw"},{mode:"self"},()=>true,{
    async create(data){posts++;assert.equal(data.rolls[0],roll);assert.deepEqual(data.whisper,["player"]);throw Error("server unavailable");}
  },runtime),/server unavailable/);
  assert.equal(posts,1);
});
