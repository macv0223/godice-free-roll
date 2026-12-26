import {FreeRollEngine, normalizeVisibility} from "./engine.mjs";
import {buildPhysicalRoll} from "./roll-adapter.mjs";
import {TabLease} from "./lease.mjs";

const ID = "godice-free-roll";
const PREFIX = "[GoDice Free Roll]";
let engine, lease, interval;
let lastNotice = new Map();
const panels = new Set();

const get = key => game.settings.get(ID,key);
const set = (key,value) => game.settings.set(ID,key,value);
const GoDice = () => game.modules.get("godice");
const conn = () => GoDice()?.api?.connection;
const Chat = () => foundry.documents.ChatMessage;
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
function visibility() {
  const preference = get("visibility");
  if (preference !== "follow") return normalizeVisibility(preference);
  try { return normalizeVisibility(game.settings.get("core","messageMode")); }
  catch { return "self"; } // Never guess public visibility.
}
function speaker() {
  return get("speaker") === "user"
    ? {alias:game.user.name}
    : Chat().getSpeaker();
}
function context() {
  const {scene, actor, token, alias} = speaker() ?? {};
  return {mode:visibility(), speaker:{scene,actor,token,alias}};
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
  if (engine?.count) engine.cancel();
  updatePanels();
}

async function post(dice, ctx, valid) {
  const roll = await buildPhysicalRoll(dice,{RollClass:BaseRoll(),
    Die:foundry.dice.terms.Die, OperatorTerm:foundry.dice.terms.OperatorTerm});
  if (!valid()) {
    notice("Physical roll discarded after roll state changed.", "warn");
    return;
  }
  await roll.toMessage({
    speaker:ctx.speaker,
    flavor:"GoDice — Physical Roll",
    flags:{
      [ID]:{physical:true, source:"godice"},
      "dice-so-nice":{interactive:false}
    }
  }, {messageMode:ctx.mode});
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
    <div data-gfr="status" class="gfr-status" role="status" aria-live="polite"></div>`;
  el.querySelector('[data-gfr="toggle"]').addEventListener("click",toggle);
  el.querySelector('[data-gfr="visibility"]').addEventListener("change",e => {void set("visibility",e.currentTarget.value).catch(console.error);});
  el.querySelector('[data-gfr="grouping"]').addEventListener("change",e => {void set("groupMs",Number(e.currentTarget.value)).catch(console.error);});
  el.querySelector('[data-gfr="clear"]').addEventListener("click",clearBatch);
  // Avoid interacting with Foundry's chat form when changing our settings.
  el.addEventListener("keydown",e => { if (e.key === "Enter") e.stopPropagation(); });
  return el;
}

function mount(root = document) {
  if (!root?.querySelectorAll || !game.ready) return;
  for (const input of root.querySelectorAll("#chat-message, #chat-form textarea")) {
    const parent = input.parentElement;
    if (!parent) continue;
    let panel = [...parent.children].find(el => el.classList.contains("gfr-panel"));
    if (!get("showPanel")) {
      panel?.remove();
      continue;
    }
    if (!panel) {
      panel = createPanel(input.ownerDocument);
      parent.insertBefore(panel,input);
    }
    panels.add(panel);
  }
  updatePanels();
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
    button.querySelector("span").textContent = active ? "Free roll ON" : "Free roll OFF";
    const modeSelect = panel.querySelector('[data-gfr="visibility"]');
    const groupSelect = panel.querySelector('[data-gfr="grouping"]');
    modeSelect.value = get("visibility");
    groupSelect.value = String(get("groupMs"));
    panel.querySelector('[data-gfr="clear"]').hidden = !count;
    const modeLabel = visibility().toUpperCase();
    const msg = label + (active ? " · " + modeLabel : "") + (count ? " · Queued " + count : "") + dsn;
    const statusElement = panel.querySelector('[data-gfr="status"]');
    if (statusElement.textContent !== msg) statusElement.textContent = msg;
  }
}
function preferencesChanged() {
  engine?.cancel("Discarded queued dice after free-roll preferences changed.");
  syncLease();
  mount();
}
function register() {
  const common = {scope:"client", config:true, onChange:preferencesChanged};
  game.settings.register(ID,"enabled",{...common,type:Boolean,default:false,
    name:"Free rolling",hint:"Automatically post finished physical GoDice rolls. Remembers this browser preference."});
  game.settings.register(ID,"visibility",{...common,type:String,default:"follow",
    name:"Physical roll visibility",hint:"Follow the chat visibility mode, or explicitly choose a mode for physical free rolls.",
    choices:{follow:"Follow Foundry chat",public:"Public",gm:"GM only",blind:"Blind GM",self:"Self only"}});
  game.settings.register(ID,"groupMs",{...common,type:Number,default:0,
    name:"Group physical dice",hint:"Combine different dice that finish within the selected quiet interval. Each die is independent by default.",
    choices:{0:"Off — immediate",500:"0.5 seconds",1000:"1 second",1500:"1.5 seconds",2500:"2.5 seconds"}});
  game.settings.register(ID,"speaker",{...common,type:String,default:"selected",
    name:"Roll speaker",hint:"Use current token/character speaker, or your user name.",
    choices:{selected:"Current Foundry speaker",user:"My user name"}});
  game.settings.register(ID,"showPanel",{...common,type:Boolean,default:true,
    name:"Chat control bar",hint:"Show the free-roll toggle, visibility, grouping, and connection status above chat input."});
  game.settings.register(ID,"allowPlayers",{scope:"world",config:true,type:Boolean,default:true,
    name:"Allow player free rolling",hint:"Permit non-GM clients to enable their own physical free rolls. This is a client cooperation control, not an anti-cheat mechanism.",
    onChange:preferencesChanged});
}
Hooks.once("init",register);
Hooks.once("ready",() => {
  lease = new TabLease(navigator.locks,updatePanels);
  engine = new FreeRollEngine({eligible,nativePending,context,delay:()=>get("groupMs"),publish:post,notify:notice,changed:updatePanels});
  Hooks.on("godice-roll-started",event => engine.start(event));
  Hooks.on("godice-roll-ended",event => engine.end(event));
  Hooks.on("godice-die-updated",() => {syncLease();updatePanels();});
  Hooks.on("godice-die-disconnected",() => {
    if (!connected()) engine.cancel();
    updatePanels();
  });
  Hooks.on("clientSettingChanged",() => {updatePanels();});
  Hooks.on("renderChatLog",() => mount());
  Hooks.on("renderChatInput",(_app,elements) => {
    for (const el of Object.values(elements ?? {})) mount(el?.ownerDocument ?? document);
  });
  Hooks.on("changeSidebarTab",() => mount());
  interval = setInterval(() => {
    if (!connected() && engine.count) engine.cancel();
    if (nativePending() && engine.count) engine.cancel("Discarded queued free dice because a requested roll started.");
    syncLease();
    mount();
  },1200);
  window.addEventListener("pagehide",() => {
    engine.cancel();
    lease.stop();
    clearInterval(interval);
  },{once:true});
  syncLease();
  mount();
  // Expose minimal, read-only diagnostics and explicit controls for macro users.
  game.modules.get(ID).api = Object.freeze({
    status:() => ({state:status()[0], label:status()[1], connected:connected(),
      enabled:requested(), dice:conn()?.connectedDice?.size ?? 0, queued:engine.count,
      visibility:visibility(), activeTab:Boolean(lease?.held), nativePending:nativePending()}),
    enable:()=>set("enabled",true),
    disable:()=>set("enabled",false),
    toggle,
    discard:clearBatch
  });
  console.info(PREFIX,"Ready; enable free rolling in Module Settings or the chat controls.");
});
