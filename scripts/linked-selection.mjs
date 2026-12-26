// Token-specific choices are derived from the live actor; no fixed skill/stat table.
export const RAW = "raw";
const values = collection => collection?.values ? [...collection.values()] : Object.values(collection ?? {});
const display = (entry, fallback, localize) => localize(typeof entry === "string" ? entry : entry?.label ?? fallback);
export function buildOptions(actor, config, localize = s => s) {
  if (!actor || !config || !["character","npc"].includes(actor.type)) return [];
  const abilities = config.abilities ?? {};
  const label = id => display(abilities[id], id?.toUpperCase() ?? "?", localize);
  const options = [];
  const add = (id, group, name, method, params, ability, itemId, activityId) =>
    options.push({id, group, name, method, params, ability, itemId, activityId});
  if (typeof actor.rollSkill === "function") {
    for (const [skill, data] of Object.entries(actor.system?.skills ?? {})) {
      if (!config.skills?.[skill]) continue;
      const ability = data?.ability ?? config.skills[skill]?.ability;
      // An unknown configured ability is an unsupported check, not a guessed stat.
      if (!actor.system?.abilities?.[ability] || !abilities[ability]) continue;
      add("skill:"+skill, "Skill checks", display(config.skills[skill],skill,localize)+" ("+label(ability)+")",
        "rollSkill", {skill,ability}, ability);
    }
  }
  for (const [ability] of Object.entries(actor.system?.abilities ?? {})) {
    if (!abilities[ability]) continue;
    if (typeof actor.rollAbilityCheck === "function")
      add("check:"+ability, "Ability checks", label(ability)+" check", "rollAbilityCheck", {ability}, ability);
    if (typeof actor.rollSavingThrow === "function")
      add("save:"+ability, "Saving throws", label(ability)+" save", "rollSavingThrow", {ability}, ability);
  }
  for (const item of values(actor.items)) {
    for (const act of values(item.system?.activities)) {
      const name = item.name+(act.name && act.name !== item.name ? " — "+act.name : "");
      const attack = act.type === "attack" && typeof act.rollAttack === "function";
      if (attack) add("attack:"+item.id+":"+act.id, "Attacks", name, "rollAttack", {}, null, item.id, act.id);
      // ActivityMixin exposes rollDamage on unrelated activities too. Only
      // actual damage-bearing activities belong in this menu, not healing.
      const parts = values(act.damage?.parts);
      if (typeof act.rollDamage !== "function" || !["attack","damage","save","check"].includes(act.type)
        || (!parts.length && !(attack && item.system?.properties?.has?.("amm")))) continue;
      const base = "damage:"+item.id+":"+act.id;
      const critical = attack || act.damage?.critical?.allow === true;
      const addDamage = (suffix,group,title,params) => {
        add(base+suffix,group,name+" — "+title,"rollDamage",{...params,isCritical:false},null,item.id,act.id);
        if (critical) add(base+suffix+":crit",group,name+" — Critical "+title.toLowerCase(),
          "rollDamage",{...params,isCritical:true},null,item.id,act.id);
      };
      addDamage("","Damage rolls","Damage",{});
      // Explicit weapon modes let users choose a versatile or offhand formula
      // rather than relying on the last/default attack configuration.
      const modes = values(item.system?.attackModes).filter(mode=>typeof mode?.value==="string");
      if (attack && modes.length>1) for (const mode of modes) {
        addDamage(":mode:"+mode.value,"Damage rolls","Damage ("+display(mode,mode.value,localize)+")",{attackMode:mode.value});
      }
      // Native scaling is expressed as steps above the spell's base level.
      // Cantrips keep their native character-level scaling (no slot options).
      const level=item.system?.level;
      if (item.type==="spell" && Number.isInteger(level) && level>=1 && level<9
        && parts.some(p=>["whole","half"].includes(p.scaling?.mode) && (p.scaling.number||p.scaling.formula))) {
        for (let cast=level+1;cast<=9;cast++) addDamage(":level:"+cast,"Upcast spell damage",
          "Damage (level "+cast+")",{scaling:cast-level});
      }
    }
  }
  const groups = ["Skill checks","Ability checks","Saving throws","Attacks","Damage rolls","Upcast spell damage"];
  return options.sort((a,b)=>groups.indexOf(a.group)-groups.indexOf(b.group)||a.name.localeCompare(b.name));
}
export function eligibleToken(tokens, systemId, systemVersion) {
  if (systemId !== "dnd5e" || !/^(5\.[3-9](?:\.|$)|6\.)/.test(String(systemVersion)) || tokens?.length !== 1) return null;
  const token = tokens[0], actor = token?.actor;
  return token?.document?.uuid && actor?.isOwner && ["character","npc"].includes(actor.type) ? token : null;
}

export class TokenSelection {
  constructor(memory = {}) {
    this.memory = {...memory};
    this.key = null;
    this.options = [];
    this.selected = RAW;
    this.signature = "";
  }
  get choice() { return this.options.find(o=>o.id===this.selected) ?? null; }
  sync(key, options, behavior, force = false) {
    const old = JSON.stringify([this.key,this.selected,this.choice?.ability]);
    this.options = options;
    if (key !== this.key || force) {
      this.key = key;
      this.selected = key && behavior === "remember" ? (this.memory[key] ?? RAW) : RAW;
    }
    if (!key || !this.choice) this.selected = RAW;
    this.signature = JSON.stringify(options);
    return old !== JSON.stringify([this.key,this.selected,this.choice?.ability]);
  }
  choose(id, remember = true) {
    if (id !== RAW && !this.options.some(o=>o.id===id)) return false;
    if (this.selected === id) return false;
    this.selected = id;
    if (this.key && remember) {
      delete this.memory[this.key];
      this.memory[this.key] = id;
      // Bound storage in long-running worlds.
      while (Object.keys(this.memory).length > 200) delete this.memory[Object.keys(this.memory)[0]];
    }
    return true;
  }
}
