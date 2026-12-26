import {PhysicalBinding,freshNative,atStage,NeedPhysicalDie,serializedAdditiveRoll} from "./physical-binding.mjs";
import {resolveNativeTerms,isCompatibilityRoll} from "./resolved-roll.mjs";
import {postVisible} from "./chat-visibility.mjs";
import {contextKey} from "./engine.mjs";
const clone = value => JSON.parse(JSON.stringify(value));
let sequence = 0;

// Intercept only our own native configuration. Cancel before system evaluation,
// message creation, and attack ammunition/item expenditure.
/** Use the selected activity's native defaults; carry the last linked attack
 * configuration across the attack -> damage transition without modifying items. */
export function damageParameters(actor, item, activity, choice, lastAttack) {
  const params={...choice.params};
  if (activity.type!=="attack") return params;
  const last=lastAttack??{
    ability:item.getFlag?.("dnd5e",`last.${activity.id}.ability`),
    attackMode:item.getFlag?.("dnd5e",`last.${activity.id}.attackMode`),
    ammunition:item.getFlag?.("dnd5e",`last.${activity.id}.ammunition`)
  };
  const abilities=activity._getAbilityOptions?.()??[];
  const ability=abilities.find(a=>a.value===last.ability)?.value??abilities[0]?.value??activity.ability;
  if (ability!=null) params.ability=ability;
  const modes=item.system?.attackModes??[];
  params.attackMode=modes.find(m=>m.value===params.attackMode)?.value
    ??modes.find(m=>m.value===last.attackMode)?.value??modes[0]?.value;
  const ammoOptions=item.system?.ammunitionOptions??[];
  const ammo=last.ammunition===undefined?ammoOptions.find(a=>a.value)?.value:last.ammunition;
  if (ammo && ammoOptions.some(a=>a.value===ammo)) {
    const ammunition=actor.items.get(ammo);
    if (ammunition) params.ammunition=ammunition;
  }
  return params;
}

export async function captureNative(actor, choice, Hooks, systemVersion = "6.1.0", lastAttack=null, advantage="auto") {
  let subject = actor;
  const isDamage=choice.method==="rollDamage";
  let params=choice.params;
  if (choice.method === "rollAttack" || isDamage) {
    const item = actor.items.get(choice.itemId);
    subject = item?.system?.activities?.get(choice.activityId);
    if (isDamage && subject) params=damageParameters(actor,item,subject,choice,lastAttack);
  }
  if (typeof subject?.[choice.method] !== "function") throw new Error("Selected action is missing");
  const marker = "gfrLinked" + (++sequence);
  let captured, captureError;
  // dnd5e calls this uniquely named hook before it settles the advantage mode,
  // so an explicit choice replaces the sheet's mode for this request only.
  const override=!isDamage&&["normal","advantage","disadvantage"].includes(advantage);
  const preHook="dnd5e.preRoll"+marker[0].toUpperCase()+marker.slice(1);
  const pre=override?Hooks.on(preHook,config=>{
    const mode={advantage:advantage==="advantage",disadvantage:advantage==="disadvantage"};
    Object.assign(config,mode);
    for(const roll of config.rolls??[])roll.options={...roll.options,...mode};
  }):null;
  const h = Hooks.on("dnd5e.postRollConfiguration", (rolls, config, _dialog, message) => {
    if (!config?.hookNames?.includes(marker)) return;
    // Always cancel our uniquely marked request, even if serializing its
    // config fails. Never leave a partially intercepted attack to run.
    try {
      if(config.subject!==subject&&(!subject?.uuid||config.subject?.uuid!==subject.uuid))
        throw Error("Native roll subject did not match the selected actor/activity");
      if (isDamage && rolls.length && rolls.every(roll=>roll.constructor===rolls[0].constructor&&Array.isArray(roll.terms)
        && Boolean(roll.options?.isCritical)===Boolean(params.isCritical))) {
        const rawMessage=clone(message.data??{});
        const data=globalThis.foundry?.utils?.expandObject?.(rawMessage)??rawMessage;
        if(config.applicationOptions){data.system??={};data.system.applicationOptions=clone(config.applicationOptions);}
        captured={RollClass:rolls[0].constructor,templates:rolls.map(roll=>clone(roll.toJSON())),
          nativeTemplates:[...rolls],message:data,damage:true,critical:!!params.isCritical,legacy:systemVersion.startsWith("5.")};
      } else if (!isDamage && rolls.length === 1 && rolls[0]?.d20?.faces === 20) {
        captured={RollClass:rolls[0].constructor,template:clone(rolls[0].toJSON()),nativeTemplates:[rolls[0]],
          message:globalThis.foundry?.utils?.expandObject?.(clone(message.data??{}))??clone(message.data??{}),legacy:systemVersion.startsWith("5."),attack:choice.method==="rollAttack"};
      } else throw Error("System returned an unsupported roll configuration");
    }catch(error){captureError=error;}
    return false;
  });
  try {
    await subject[choice.method]({...params, hookNames:[marker], evaluate:false},
      {configure:false}, {create:false});
  } catch(error) { throw atStage("Prepare native roll",error); }
  finally { Hooks.off("dnd5e.postRollConfiguration",h);if(override)Hooks.off(preHook,pre); }
  if (!captured) throw atStage("Prepare native roll",captureError??new Error("Native configuration hook was not received"));
  return captured;
}

/** Keep the configured native rules, but fulfill the primary d20 with the
 * observed physical result. A pre-cast path handles basic checks; Foundry's
 * documented non-interactive provider survives AST reconstruction and
 * handles advantage/rerolls. Never accept a replacement random result.
 */
async function evaluateD20(captured,values,options) {
  const provider=new PhysicalBinding(options);
  let consumed=0;
  try {
    const roll=freshNative(captured);
    const original=roll.d20;
    if(!original||original.faces!==20||original.results?.length)throw Error("Invalid native d20 template");
    const {die,binding}=provider.bind(original,()=>values[consumed++]);
    roll.d20=die;
    await roll.evaluate({allowInteractive:false});
    if(provider.missing!==null)throw Error("System swallowed a missing physical result");
    if(consumed!==values.length)throw Error("Native roll did not use all physical results");
    provider.verify(roll.d20,binding);
    return {roll:provider.display(roll,captured)};
  }catch(error){
    if(provider.missing!==null&&error instanceof NeedPhysicalDie)return {pending:true};
    throw error;
  }finally{provider.close();}
}
export async function evaluatePhysical(captured,values) {
  if (!values.length||values.some(v=>!Number.isSafeInteger(v)||v<1||v>20))throw atStage("Bind physical d20",Error("Invalid physical d20"));
  // Production Foundry captures a serialized term list. Resolve the terms
  // outside the enclosing roll evaluator; do not retry a random native roll.
  if(Array.isArray(captured.template?.terms)){
    let used=0;
    try{
      const roll=await resolveNativeTerms(captured,0,()=>values[used++]);
      if(used!==values.length)throw Error("Unused physical d20 result");
      return {roll};
    }catch(error){
      if(error instanceof NeedPhysicalDie)return {pending:true};
      throw atStage("Resolve native d20",error);
    }
  }
  const errors=[];
  for(const attempt of [{precast:true},{precast:false},{precast:false,forceInstance:true}]){
    try{return await evaluateD20(captured,values,attempt);}
    catch(error){errors.push(error);}
  }
  try{
    let used=0;
    const roll=await serializedAdditiveRoll(captured,0,()=>values[used++]);
    if(used!==values.length)throw Error("Unused physical d20 result");
    return {roll};
  }catch(error){errors.push(error);}
  throw atStage("Bind physical d20",new AggregateError(errors,errors.map(e=>e.message).join(" | ")||"Physical d20 conversion failed"));
}

export async function publishLinked(captured, roll, ctx, valid, Chat, runtime=globalThis.game) {
  const data = clone(captured.message);
  data.speaker = ctx.speaker;
  data.flavor = (data.flavor || (captured.damage?"Damage roll":"Ability or attack roll")) + (captured.critical?" — Critical":"") + " — GoDice";
  data.flags ??= {};
  data.flags["godice-free-roll"] = {physical:true, source:"godice", linked:true};
  data.flags["dice-so-nice"] = {...data.flags["dice-so-nice"],interactive:false};
  if (captured.attack && !isCompatibilityRoll(roll)) {
    data.system ??= {};
    for (const [key, value] of Object.entries({
      ability:roll.options.ability, ammunition:roll.options.ammunition,
      mastery:roll.options.mastery, mode:roll.options.attackMode
    })) if (value) data.system[key] = value;
  }
  // A native system chat card (not a hand-built generic total).
  const legacyModes = {public:"publicroll",gm:"gmroll",blind:"blindroll",self:"selfroll"};
  const rolls=Array.isArray(roll)?roll:[roll];
  const compatibility=()=>{
    // A generic card intentionally does not expose system-native attack or
    // damage automation when a subclass cannot be restored. Exact dice and
    // their resolved totals, speaker, privacy and DSN flags remain.
    const types=captured.damage?captured.templates.map(t=>t.options?.type).filter(Boolean):[];
    return postVisible({speaker:ctx.speaker,
      flavor:data.flavor+" (compatibility card)"+(types.length?" — "+types.join(" / "):""),
      type:"base",rolls,flags:{"godice-free-roll":{physical:true,source:"godice",linked:true,compatibility:true},
        "dice-so-nice":{interactive:false}}},ctx.mode,valid,Chat,runtime);
  };
  if(rolls.some(isCompatibilityRoll))return compatibility();
  let message;
  try {
    message=await captured.RollClass.toMessage(rolls,data,{create:false,rollMode:captured.legacy?legacyModes[ctx.mode]:ctx.mode});
    if(!message||typeof message!=="object")throw Error("Native roll builder returned no chat data");
  }catch(error){
    // Native preparation was create:false. A generic card is safe here,
    // but a failed actual create is never retried.
    console.warn("[GoDice Free Roll] Native card preparation failed; using compatibility card",error);
    return compatibility();
  }
  return postVisible(message,ctx.mode,valid,Chat,runtime);
}

export class LinkedSession {
  constructor({capture,evaluate,publish,notify=()=>{},changed=()=>{},waiting=()=>{},now=Date.now}) {
    Object.assign(this,{capture,evaluate,publish,notify,changed,waiting,now});
    this.session = null;
  }
  get count() { return this.session?.values.length ?? 0; }
  get pending() { return this.session?.waiting === true; }
  cancel(reason) {
    const had = this.count;
    this.session = null;
    if (had && reason) this.notify(reason,"warn");
    this.changed();
  }
  expire() {
    if (this.session && this.now()-this.session.at>45000) this.cancel("Physical check expired; roll again.");
  }
  async accept(dice,ctx,valid) {
    if (dice.length !== 1 || dice[0].faces !== 20) {
      this.notify("Linked checks and attacks require a d20. Select Raw physical roll for other dice.","warn");
      return;
    }
    this.expire();
    const key = contextKey(ctx);
    if (this.session?.key !== key) this.cancel();
    if (!valid()) return;
    if (!this.session) this.session = {key,values:[],at:this.now(),waiting:false};
    const current = this.session;
    const active = () => this.session===current && valid();
    current.values.push(dice[0].value);
    current.at = this.now();
    current.waiting = false;
    try {
      if (!current.captured) current.captured = await this.capture(ctx);
      if (!active()) return;
      const result = await this.evaluate(current.captured,current.values);
      if (!active()) return;
      if (result.pending) {
        if (current.values.length >= 10) throw new Error("Physical reroll limit exceeded");
        current.waiting = true;
        this.waiting?.(current.captured,current.values.length);
        this.changed();
        return;
      }
      await this.publish(current.captured,result.roll,ctx,active);
      if (this.session===current) this.cancel();
    } catch (error) {
      if (this.session===current) this.cancel();
      throw error;
    } finally {
      if (this.session===current && !active()) this.cancel();
    }
  }
}
