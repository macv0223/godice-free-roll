import {FreeRollEngine, contextKey} from "./engine.mjs";
import {PREFERENCES,resolveVisibility,publishRaw} from "./chat-visibility.mjs";
import {buildPhysicalRoll} from "./roll-adapter.mjs";
import {TokenSelection, eligibleToken, buildOptions, RAW} from "./linked-selection.mjs";
import {LinkedSession, captureNative, evaluatePhysical, publishLinked} from "./linked-roll.mjs";
import {reconcilePanel} from "./panel-placement.mjs";
import {DamageSession} from "./damage-roll.mjs";
import {TabLease} from "./lease.mjs";

const ID = "godice-free-roll";
const PREFIX = "[GoDice Free Roll]";
let engine, lease, interval, selection, linked, damage;
let pendingVisibility=null, visibilityWrites=Promise.resolve();
const lastAttacks = new Map();
let lastNotice = new Map();
let chatPanel=null, panelObserver=null, panelFrame=null;
const panels = new Set();

const get = key => game.settings.get(ID,key);
const set = (key,value) => game.settings.set(ID,key,value);
const GoDice = () => game.modules.get("godice");
const conn = () => GoDice()?.api?.connection;
const Chat = () => globalThis.CONFIG?.ChatMessage?.documentClass ?? foundry.documents.ChatMessage;
const BaseRoll = () => foundry.dice.Roll;

function notice(message, type = "info") {
  const time = Date.now();
  if ((lastNotice.get(message) ?? 0) > time - 2500) return;
  lastNotice.set(message,time);
  if (lastNotice.size > 50) lastNotice.delete(lastNotice.keys().next().value);
  ui.notifications?.[type]?.(message);
}

function allowed() { return game.user.isGM || get("allowPlayers"); }
function requested() { return Boolean(get("enabled") && allowed()); }
function connected() { return Boolean(GoDice()?.active && conn()?.isConnected); }
function eligible() { return requested() && connected() && Boolean(lease?.held); }
function nativePending() {
  // Both the generic core and a system's default Roll implementation can own a resolver.
  const base = BaseRoll();
  return Boolean(base.RESOLVERS?.size || base.defaultImplementation?.RESOLVERS?.size);
}
function visibilityPreference(){return pendingVisibility?.value??get("visibility");}
function visibility(){return resolveVisibility(visibilityPreference(),()=>game.settings.get("core","messageMode"));}
function chooseVisibility(value) {
  if(!PREFERENCES.includes(value))return Promise.resolve(false);
  if(value===visibilityPreference())return Promise.resolve(true);
  const previous=visibility();
  const write={value};pendingVisibility=write;
  // Switch immediately and cancel buffered results from the previous privacy
  // context. Persist changes in order so rapid dropdown selections are safe.
  if(previous!==visibility())discard("Discarded queued dice after roll visibility changed.");
  updatePanels();primeDamage();
  const commit=visibilityWrites.catch(()=>{}).then(()=>set("visibility",value));
  visibilityWrites=commit;
  return commit.then(()=>true,error=>{
    console.error(PREFIX,"Could not save visibility preference",error);
    notice("Could not save physical roll visibility.","error");return false;
  }).finally(()=>{
    if(pendingVisibility!==write)return;
    const before=visibility();pendingVisibility=null;
    if(before!==visibility())discard("Discarded queued dice after visibility preference changed.");
    updatePanels();primeDamage();
  });
}
function speaker() {
  return get("speaker") === "user"
    ? {alias:game.user.name}
    : Chat().getSpeaker();
}
function selectedToken() {
  return eligibleToken(globalThis.canvas?.tokens?.controlled,game.system?.id,game.system?.version);
}
function syncSelection(force = false) {
  if (!selection) return;
  const token = selectedToken();
  const options = buildOptions(token?.actor,globalThis.CONFIG?.DND5E,s=>game.i18n.localize(s));
  if (selection.sync(token?.document.uuid ?? null,options,get("tokenBehavior"),force)) {
    engine?.cancel("Discarded queued dice after token or action changed.");
    linked?.cancel("Discarded unfinished check after token or action changed.");
    damage?.cancel("Discarded unfinished damage after token or action changed.");
  }
}
function discard(reason) {
  engine?.cancel(reason);
  linked?.cancel(reason);
  damage?.cancel(reason);
}
function context() {
  const token = selectedToken();
  const choice = token?.document.uuid === selection?.key ? selection.choice : null;
  const selectedSpeaker = choice ? Chat().getSpeaker({token:token.document,actor:token.actor}) : speaker();
  const {scene, actor, token:tokenId, alias} = selectedSpeaker ?? {};
  return {mode:visibility(), speaker:{scene,actor,token:tokenId,alias},
    tokenKey:token?.document.uuid ?? null, choice};
}
function attackKey(ctx) {return JSON.stringify([ctx.tokenKey,ctx.choice?.itemId,ctx.choice?.activityId]);}
function prepareLinked(ctx) {
  const token=selectedToken();
  if (!token || token.document.uuid!==ctx.tokenKey) throw new Error("Token selection changed");
  const remembered=ctx.choice?.method==="rollDamage"?lastAttacks.get(attackKey(ctx)):null;
  return captureNative(token.actor,ctx.choice,Hooks,game.system.version,remembered);
}
function primeDamage() {
  if (!damage || !eligible() || nativePending() || selection?.choice?.method!=="rollDamage") return;
  const ctx=context(),key=contextKey(ctx);
  if (ctx.choice?.method!=="rollDamage")return;
  void damage.prime(ctx,()=>eligible()&&!nativePending()&&contextKey(context())===key);
}
function chooseAction(id) {
  syncSelection();
  if (!selection.choose(id)) return false;
  discard("Discarded queued dice after the selected check changed.");
  void set("tokenSelections",selection.memory).catch(console.error);
  updatePanels();
  primeDamage();
  return true;
}
function endpoint() {
  try { return String(game.settings.get("godice","websocketurl") ?? "").trim(); }
  catch { return ""; }
}
function lockName() {
  // No external network access; this only names an in-browser tab lock.
  const url = endpoint().replace(/\/+$/,"").toLowerCase();
  return url ? ID + ":" + game.world.id + ":" + url : null;
}
function syncLease() {
  if (!lease) return;
  lease.update(requested() && connected() ? lockName() : null);
}
function status() {
  if (!allowed()) return ["disabled", "GM has disabled player free rolling"];
  if (!requested()) return ["off", "Free rolling off"];
  if (!GoDice()?.active) return ["error", "GoDice module inactive"];
  if (!connected()) return ["waiting", "Waiting for GoDice connection"];
  if (lease?.error) return ["error", "Browser capture lock unavailable"];
  if (!lease?.held) return ["waiting", "Waiting for capture access (check other Foundry tabs)"];
  if (nativePending()) return ["waiting", "Requested roll in progress; GoDice handles it"];
  return ["on", "Connected · " + (conn()?.connectedDice?.size ?? "?") + " dice"];
}
async function toggle() {
  if (!allowed()) return notice("The GM has disabled player free rolling.", "warn");
  try { await set("enabled",!get("enabled")); }
  catch (e) { console.error(PREFIX,e); notice("Could not update free-roll preference.", "error"); }
}
function clearBatch() {
  discard();
  updatePanels();
}

async function post(dice, ctx, valid) {
  if (ctx.choice?.method==="rollDamage") return damage.accept(dice,ctx,valid);
  if (ctx.choice) return linked.accept(dice,ctx,valid);
  const roll = await buildPhysicalRoll(dice,{RollClass:BaseRoll(),
    Die:foundry.dice.terms.Die, OperatorTerm:foundry.dice.terms.OperatorTerm});
  if (!valid()) {
    notice("Physical roll discarded after roll state changed.", "warn");
    return;
  }
  await publishRaw(roll,{
    speaker:ctx.speaker,
    flavor:"GoDice — Physical Roll",
    flags:{
      [ID]:{physical:true, source:"godice"},
      "dice-so-nice":{interactive:false}
    }
  },ctx,valid,Chat());
}

function createPanel(doc) {
  const el = doc.createElement("section");
  el.className = "gfr-panel";
  el.setAttribute("aria-label","GoDice Free Roll controls");
  // DOM comes from our own fixed strings, never from a die payload.
  el.innerHTML = `
    <div class="gfr-top">
      <button type="button" data-gfr="toggle" class="gfr-toggle"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i> <span>Free roll</span></button>
      <select data-gfr="visibility" title="Visibility of physical rolls" aria-label="Visibility of physical rolls">
        <option value="follow">Follow chat</option>
        <option value="public">Public</option>
        <option value="gm">GM only</option>
        <option value="blind">Blind GM</option>
        <option value="self">Self only</option>
      </select>
      <select data-gfr="grouping" title="Combine dice settling within the selected interval" aria-label="Physical dice grouping">
        <option value="0">Each die</option>
        <option value="500">Group 0.5s</option>
        <option value="1000">Group 1s</option>
        <option value="1500">Group 1.5s</option>
        <option value="2500">Group 2.5s</option>
      </select>
      <button type="button" data-gfr="clear" class="gfr-clear" title="Discard queued physical dice" aria-label="Discard queued physical dice" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </div>
    <div class="gfr-action-row">
      <label data-gfr="actor" >Roll for selected token</label>
      <select data-gfr="action" aria-label="Physical roll check, attack or damage"></select>
    </div>
    <div data-gfr="damage" class="gfr-damage" role="status" aria-live="polite" hidden></div>
    <div data-gfr="status" class="gfr-status" role="status" aria-live="polite"></div>`;
  el.querySelector('[data-gfr="toggle"]').addEventListener("click",toggle);
  el.querySelector('[data-gfr="visibility"]').addEventListener("change",e => {e.stopPropagation();void chooseVisibility(e.currentTarget.value);});
  el.querySelector('[data-gfr="grouping"]').addEventListener("change",e => {e.stopPropagation();void set("groupMs",Number(e.currentTarget.value)).catch(console.error);});
  el.querySelector('[data-gfr="clear"]').addEventListener("click",clearBatch);
  el.querySelector('[data-gfr="action"]').addEventListener("change",e => {e.stopPropagation();chooseAction(e.currentTarget.value);});
  // Avoid interacting with Foundry's chat form when changing our settings.
  el.addEventListener("keydown",e => { if (e.key === "Enter") e.stopPropagation(); });
  return el;
}

function mount() {
  if (!globalThis.document?.querySelectorAll || !game.ready) return;
  const chat=ui.chat?.element;
  // Mount into the single live input, not every matching element.
  chatPanel=reconcilePanel(document,chatPanel,createPanel,get("showPanel"),chat?.[0]??chat);
  panels.clear();
  if(chatPanel?.isConnected)panels.add(chatPanel);
  updatePanels();
}
function scheduleMount() {
  if(panelFrame!==null)return;
  if(typeof globalThis.requestAnimationFrame!=="function"){mount();return;}
  panelFrame=requestAnimationFrame(()=>{panelFrame=null;mount();});
}
function updatePanels() {
  if (!game.ready) return;
  const [state,label] = status();
  const count = engine?.count ?? 0;
  const dsn = game.modules.get("dice-so-nice")?.active ? "" : " · Dice So Nice inactive";
  for (const panel of panels) {
    if (!panel.isConnected || !get("showPanel")) { panel.remove(); panels.delete(panel); continue; }
    panel.dataset.state = state;
    const button = panel.querySelector('[data-gfr="toggle"]');
    const active = requested();
    button.setAttribute("aria-pressed",String(active));
    button.disabled = !allowed();
    const toggleText=active?"Free roll ON":"Free roll OFF";
    if(button.querySelector("span").textContent!==toggleText)button.querySelector("span").textContent=toggleText;
    const modeSelect = panel.querySelector('[data-gfr="visibility"]');
    const groupSelect = panel.querySelector('[data-gfr="grouping"]');
    modeSelect.value = visibilityPreference();
    groupSelect.value = String(get("groupMs"));
    const action = panel.querySelector('[data-gfr="action"]');
    const token = selectedToken();
    const tokenLabel = panel.querySelector('[data-gfr="actor"]');
    const actorText=token ? token.name : game.system?.id !== "dnd5e" ? "Linked checks require D&D5e" : "Select one owned PC or NPC token";
    if(tokenLabel.textContent!==actorText)tokenLabel.textContent=actorText;
    const signature = selection?.signature ?? "";
    if (action.dataset.signature !== signature || !action.options.length) {
      const doc = action.ownerDocument;
      const raw = doc.createElement("option");
      raw.value = RAW;
      raw.textContent = "Raw physical roll";
      action.replaceChildren(raw);
      const groups = new Map();
      for (const choice of selection?.options ?? []) {
        if (!groups.has(choice.group)) {
          const group = doc.createElement("optgroup");
          group.label = choice.group;
          groups.set(choice.group,group);
          action.append(group);
        }
        const entry = doc.createElement("option");
        entry.value = choice.id;
        entry.textContent = choice.name;
        groups.get(choice.group).append(entry);
      }
      action.dataset.signature = signature;
    }
    action.value = selection?.selected ?? RAW;
    action.disabled = !allowed() || !token || !selection?.options.length;
    groupSelect.disabled = Boolean(selection?.choice);
    panel.querySelector('[data-gfr="clear"]').hidden = !count && !linked?.count && !damage?.count;
    const modeLabel = visibility().toUpperCase();
    const isDamage=selection?.choice?.method==="rollDamage";
    const damageElement=panel.querySelector('[data-gfr="damage"]');
    damageElement.hidden=!isDamage;
    const damageText=isDamage?(damage?.prompt||"Roll the selected damage dice"):"";
    if(damageElement.textContent!==damageText)damageElement.textContent=damageText;
    const prompt = isDamage ? "" : linked?.pending ? " · Roll another d20 (" + linked.count + " received)" :
      selection?.choice ? " · Roll a physical d20" : "";
    const msg = label + (active ? " · " + modeLabel : "") + (count ? " · Queued " + count : "") + prompt + dsn;
    const statusElement = panel.querySelector('[data-gfr="status"]');
    if (statusElement.textContent !== msg) statusElement.textContent = msg;
  }
}
function preferencesChanged() {
  discard("Discarded queued dice after free-roll preferences changed.");
  syncSelection();
  syncLease();
  mount();
  primeDamage();
}
function register() {
  const common = {scope:"client", config:true, onChange:preferencesChanged};
  game.settings.register(ID,"enabled",{...common,type:Boolean,default:false,
    name:"Free rolling",hint:"Automatically post finished physical GoDice rolls. Remembers this browser preference."});
  game.settings.register(ID,"visibility",{...common,type:String,default:"follow",
    name:"Physical roll visibility",hint:"Follow the chat visibility mode, or explicitly choose a mode for physical free rolls.",
    choices:{follow:"Follow Foundry chat",public:"Public",gm:"GM only",blind:"Blind GM",self:"Self only"},
    onChange:()=>{if(!pendingVisibility)preferencesChanged();}});
  game.settings.register(ID,"groupMs",{...common,type:Number,default:0,
    name:"Group physical dice",hint:"Combine different dice that finish within the selected quiet interval. Each die is independent by default.",
    choices:{0:"Off — immediate",500:"0.5 seconds",1000:"1 second",1500:"1.5 seconds",2500:"2.5 seconds"}});
  game.settings.register(ID,"tokenBehavior",{...common,type:String,default:"reset",
    name:"When changing tokens",hint:"Reset to a raw roll, or restore the last check, attack or damage for the selected token on this client.",
    choices:{reset:"Reset to raw physical roll",remember:"Remember each token's last selection"},
    onChange:()=>{ syncSelection(true); preferencesChanged(); }});
  game.settings.register(ID,"tokenSelections",{scope:"client",config:false,type:Object,default:{}});
  game.settings.register(ID,"speaker",{...common,type:String,default:"selected",
    name:"Roll speaker",hint:"Use current token/character speaker, or your user name.",
    choices:{selected:"Current Foundry speaker",user:"My user name"}});
  game.settings.register(ID,"showPanel",{...common,type:Boolean,default:true,
    name:"Chat control bar",hint:"Show the free-roll toggle, visibility, grouping, token check/attack/damage selector, and connection status above chat input."});
  game.settings.register(ID,"allowPlayers",{scope:"world",config:true,type:Boolean,default:true,
    name:"Allow player free rolling",hint:"Permit non-GM clients to enable their own physical free rolls. This is a client cooperation control, not an anti-cheat mechanism.",
    onChange:preferencesChanged});
}
Hooks.once("init",register);
Hooks.once("ready",() => {
  selection = new TokenSelection(get("tokenSelections"));
  linked = new LinkedSession({
    capture:prepareLinked,
    evaluate:evaluatePhysical,
    publish:async(captured,roll,ctx,valid)=>{
      const posted=await publishLinked(captured,roll,ctx,valid,Chat());
      if(posted&&captured.attack) {
        lastAttacks.set(attackKey(ctx),{ability:roll.options?.ability??captured.template?.options?.ability,attackMode:roll.options?.attackMode??captured.template?.options?.attackMode,ammunition:roll.options?.ammunition??captured.template?.options?.ammunition??""});
        if(lastAttacks.size>200)lastAttacks.delete(lastAttacks.keys().next().value);
      }
      return posted;
    },
    notify:notice,changed:updatePanels
  });
  damage=new DamageSession({capture:prepareLinked,
    publish:(captured,rolls,ctx,valid)=>publishLinked(captured,rolls,ctx,valid,Chat()),
    notify:notice,changed:updatePanels});
  lease = new TabLease(navigator.locks,updatePanels);
  engine = new FreeRollEngine({eligible,nativePending,context,delay:()=>selection.choice?0:get("groupMs"),publish:post,notify:notice,changed:updatePanels});
  syncSelection();
  Hooks.on("godice-roll-started",event => {syncSelection();engine.start(event);});
  Hooks.on("godice-roll-ended",event => {
    syncSelection();
    if (nativePending()) {linked.cancel("Discarded unfinished check because a requested roll started.");damage.cancel("Discarded unfinished damage because a requested roll started.");}
    engine.end(event);
  });
  Hooks.on("controlToken",()=>{syncSelection();updatePanels();primeDamage();});
  Hooks.on("canvasReady",()=>{syncSelection();updatePanels();primeDamage();});
  Hooks.on("targetToken",(user)=>{if(user?.id===game.user.id&&damage.active){discard("Target changed; roll damage again.");primeDamage();}});
  // Recalculate options when skills or available attacks change. Pending checks
  // must not retain modifiers from an actor that has since been edited.
  const actorChanged = doc => {
    const actor = doc?.documentName==="Actor" ? doc : doc?.actor ?? doc?.parent?.actor ?? doc?.parent;
    if (actor?.uuid && actor.uuid===selectedToken()?.actor?.uuid) {
      lastAttacks.clear();
      if (linked.count||damage.active) discard("Character changed; roll the check or damage again.");
    }
    syncSelection();updatePanels();primeDamage();
  };
  for (const hook of ["updateActor","createItem","updateItem","deleteItem","createActiveEffect","updateActiveEffect","deleteActiveEffect"])
    Hooks.on(hook,actorChanged);
  Hooks.on("updateToken",doc=>{if(doc?.uuid===selectedToken()?.document?.uuid&&damage.active){discard("Token changed; roll damage again.");primeDamage();}});
  Hooks.on("godice-die-updated",() => {syncLease();updatePanels();});
  Hooks.on("godice-die-disconnected",() => {
    if (!connected()) discard();
    updatePanels();
  });
  Hooks.on("clientSettingChanged",() => {updatePanels();});
  for(const hook of ["renderChatLog","renderChatInput","changeSidebarTab","collapseSidebar","expandSidebar","renderSidebar","closeChatLog"])
    Hooks.on(hook,scheduleMount);
  // The v14 chat input may be reparented without rendering. Reconcile promptly,
  // not only on the periodic status update. Ignore our own DOM updates.
  if(typeof globalThis.MutationObserver==="function"&&document.body) {
    panelObserver=new MutationObserver(records=>{
      if(records.some(r=>!chatPanel?.contains?.(r.target)))scheduleMount();
    });
    panelObserver.observe(document.body,{childList:true,subtree:true});
  }
  interval = setInterval(() => {
    if (!eligible() && (engine.count || linked.count || damage.active)) discard();
    if (nativePending() && (engine.count || linked.count || damage.active)) discard("Discarded queued free dice because a requested roll started.");
    syncSelection();
    linked.expire();
    damage.expire();
    syncLease();
    mount();
    primeDamage();
  },1200);
  window.addEventListener("pagehide",() => {
    discard();
    lease.stop();
    clearInterval(interval);
    panelObserver?.disconnect();
    if(panelFrame!==null&&typeof globalThis.cancelAnimationFrame==="function")cancelAnimationFrame(panelFrame);
    chatPanel?.remove();
  },{once:true});
  syncLease();
  mount();
  primeDamage();
  // Expose minimal, read-only diagnostics and explicit controls for macro users.
  game.modules.get(ID).api = Object.freeze({
    status:() => ({moduleVersion:game.modules.get(ID)?.version??"1.2.4",foundryVersion:game.version??null,systemVersion:game.system?.version??null,state:status()[0], label:status()[1], connected:connected(),
      enabled:requested(), dice:conn()?.connectedDice?.size ?? 0, queued:engine.count,
      visibility:visibility(), visibilityPreference:visibilityPreference(), action:selection.selected, token:selection.key, physicalD20s:linked.count, damageDice:damage.count, damagePrompt:damage.prompt, lastError:engine.lastError??null, activeTab:Boolean(lease?.held), nativePending:nativePending()}),
    enable:()=>set("enabled",true),
    disable:()=>set("enabled",false),
    toggle,
    setVisibility:chooseVisibility,
    availableActions:()=>selection.options.map(({id,name,group})=>({id,name,group})),
    selectAction:chooseAction,
    discard:clearBatch
  });
  console.info(PREFIX,"Ready; enable free rolling in Module Settings or the chat controls.");
});
