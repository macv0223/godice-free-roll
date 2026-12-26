// Pure helpers: how many d20s a check needs, and which damage follows an attack.
export const ADVANTAGE_CHOICES=Object.freeze(["auto","normal","advantage","disadvantage"]);

/** Read the native d20 rather than guessing from the sheet. dnd5e 6 uses
 * adv/dis modifiers with one base die; 5.x uses 2d20kh / 2d20kl. */
export function d20Plan(captured){
  const die=captured?.nativeTemplates?.[0]?.d20;
  if(!die)return null;
  let dice=Number.isSafeInteger(die.number)?die.number:1,mode="normal";
  for(const m of die.modifiers??[]){
    const x=/^(adv|dis)(\d*)$/i.exec(m);
    if(x){mode=x[1].toLowerCase()==="adv"?"advantage":"disadvantage";dice*=Number(x[2]||1)+1;}
    else if(/^kh/i.test(m)&&dice>1)mode="advantage";
    else if(/^kl/i.test(m)&&dice>1)mode="disadvantage";
  }
  return {dice,mode};
}
export function checkPrompt(plan,received=0){
  const total=plan?.dice??1,left=total-received;
  if(total>1&&left>0){
    const name=plan.mode==="advantage"?"Advantage":plan.mode==="disadvantage"?"Disadvantage":"Multiple dice";
    const keeps=plan.mode==="advantage"?", highest counts":plan.mode==="disadvantage"?", lowest counts":"";
    return received?name+" · "+received+" of "+total+" received — roll "+left+" more d20"+(left>1?"s":"")
      :name+" · roll "+total+" d20s"+keeps;
  }
  return received?"Reroll · roll another d20":"Roll 1 d20";
}

/** The kept natural d20 decides critical and fumble, never the total. */
export function attackOutcome(roll,captured){
  const die=roll?.d20??roll?.dice?.[0];
  const kept=(die?.results??[]).filter(r=>r.active!==false&&!r.discarded);
  if(kept.length!==1)return {critical:false,fumble:false};
  const options={...captured?.template?.options,...roll.options,...die.options};
  const limit=(value,fallback)=>Number.isFinite(value)?value:fallback;
  const value=kept[0].result;
  return {critical:value>=limit(options.criticalSuccess,20),fumble:value<=limit(options.criticalFailure,1)};
}

/** Prefer the exact weapon mode used by the attack, then its normal damage. */
export function damageChoice(options,attack,{mode,critical=false}={}){
  if(attack?.method!=="rollAttack")return null;
  const base="damage:"+attack.itemId+":"+attack.activityId,find=id=>options.find(o=>o.id===id);
  const ids=(mode?[base+":mode:"+mode,base]:[base]);
  if(critical)for(const id of ids){const hit=find(id+":crit");if(hit)return hit;}
  for(const id of ids){const hit=find(id);if(hit)return hit;}
  return null;
}
