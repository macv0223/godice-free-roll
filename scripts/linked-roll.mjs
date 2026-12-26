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

export async function captureNative(actor, choice, Hooks, systemVersion = "6.1.0", lastAttack=null) {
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
  let captured;
  const h = Hooks.on("dnd5e.postRollConfiguration", (rolls, config, _dialog, message) => {
    if (!config?.hookNames?.includes(marker) || config.subject !== subject) return;
    if (isDamage && rolls.length && rolls.every(roll=>roll.constructor===rolls[0].constructor&&Array.isArray(roll.terms)
      && Boolean(roll.options?.isCritical)===Boolean(params.isCritical))) {
      const rawMessage=clone(message.data??{});
      const data=globalThis.foundry?.utils?.expandObject?.(rawMessage)??rawMessage;
      if (config.applicationOptions) {
        data.system??={};data.system.applicationOptions=clone(config.applicationOptions);
      }
      captured={RollClass:rolls[0].constructor,templates:rolls.map(roll=>clone(roll.toJSON())),
        message:data,damage:true,critical:!!params.isCritical,legacy:systemVersion.startsWith("5.")};
    } else if (!isDamage && rolls.length === 1 && rolls[0]?.d20?.faces === 20) {
      captured = {RollClass:rolls[0].constructor, template:clone(rolls[0].toJSON()),
        message:clone(message.data ?? {}), legacy:systemVersion.startsWith("5."), attack:choice.method === "rollAttack"};
    }
    return false;
  });
  try {
    await subject[choice.method]({...params, hookNames:[marker], evaluate:false},
      {configure:false}, {create:false});
  } finally { Hooks.off("dnd5e.postRollConfiguration",h); }
  if (!captured) throw new Error("Native roll configuration was cancelled or not supported");
  return captured;
}

class NeedPhysical extends Error {}
/** Replace only the native primary d20's entropy source. All system-native
 * advantage, reroll, keep/discard, minimum, proficiency and bonus rules remain. */
export async function evaluatePhysical(captured, values) {
  if (!values.length || values.some(v=>!Number.isInteger(v)||v<1||v>20))
    throw new Error("Invalid physical d20");
  const roll = captured.RollClass.fromData(clone(captured.template));
  const original = roll.d20;
  if (!original || original.faces !== 20 || roll._evaluated || original.results?.length)
    throw new Error("Invalid native d20 template");
  const dieData = clone(original.toJSON());
  const die = new original.constructor({...dieData, method:"digital", results:[]});
  roll.d20 = die;
  let consumed = 0;
  let needsMore = false;
  // Do not modify prototypes or globally intercept another user's roll.
  die.roll = async function () {
    if (consumed >= values.length) { needsMore = true; throw new NeedPhysical(); }
    const result = {result:values[consumed++], active:true};
    this.results.push(result);
    return result;
  };
  try {
    await roll.evaluate({allowInteractive:false});
  } catch (error) {
    if (needsMore && consumed === values.length) return {pending:true};
    throw error;
  }
  // Fail closed if system changes bypass the physical entropy source.
  if (needsMore) return {pending:true};
  if (roll.d20 !== die || consumed !== values.length || die.results.length !== consumed ||
      die.method !== "digital" || !Number.isFinite(roll.total))
    throw new Error("Native evaluation did not preserve physical dice");
  return {roll};
}

export async function publishLinked(captured, roll, ctx, valid, Chat) {
  const data = clone(captured.message);
  data.speaker = ctx.speaker;
  data.flavor = (data.flavor || (captured.damage?"Damage roll":"Ability or attack roll")) + (captured.critical?" — Critical":"") + " — GoDice";
  data.flags ??= {};
  data.flags["godice-free-roll"] = {physical:true, source:"godice", linked:true};
  data.flags["dice-so-nice"] = {...data.flags["dice-so-nice"],interactive:false};
  if (captured.attack) {
    data.system ??= {};
    for (const [key, value] of Object.entries({
      ability:roll.options.ability, ammunition:roll.options.ammunition,
      mastery:roll.options.mastery, mode:roll.options.attackMode
    })) if (value) data.system[key] = value;
  }
  // A native system chat card (not a hand-built generic total).
  const legacyModes = {public:"publicroll",gm:"gmroll",blind:"blindroll",self:"selfroll"};
  const rolls=Array.isArray(roll)?roll:[roll];
  const message = await captured.RollClass.toMessage(rolls,data,{
    create:false,rollMode:captured.legacy?legacyModes[ctx.mode]:ctx.mode});
  // Never publish a restricted roll if the native message builder dropped its recipients.
  if (ctx.mode !== "public" && !message.whisper?.length) throw new Error("Restricted roll has no recipients");
  if (ctx.mode === "blind" && message.blind !== true) throw new Error("Blind roll lost its visibility");
  if (!valid()) return false;
  await Chat.create(message,{messageMode:ctx.mode});
  return true;
}

export class LinkedSession {
  constructor({capture,evaluate,publish,notify=()=>{},changed=()=>{},now=Date.now}) {
    Object.assign(this,{capture,evaluate,publish,notify,changed,now});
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
