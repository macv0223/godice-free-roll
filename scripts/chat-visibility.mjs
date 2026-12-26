import {normalizeVisibility,VISIBILITIES} from "./engine.mjs";
import {atStage} from "./physical-binding.mjs";

export const PREFERENCES=Object.freeze(["follow",...VISIBILITIES]);

export function resolveVisibility(preference,readCore){
  if(preference!=="follow")return normalizeVisibility(preference);
  try{return normalizeVisibility(readCore());}
  catch{return "self";}
}

function collectionValues(collection){
  if(!collection)return null;
  if(Array.isArray(collection))return collection;
  if(Array.isArray(collection.contents))return collection.contents;
  if(typeof collection.values==="function")return [...collection.values()];
  return null;
}
function userIds(entries){
  return [...new Set((entries??[]).map(u=>typeof u==="string"?u:u?.id).filter(id=>typeof id==="string"&&id))];
}

/** Every physical chat message uses a single final recipient policy. We first
 * ask Foundry v14 to apply its documented message mode, then explicitly set
 * and validate the recipient data; current chat input mode cannot leak into
 * an overriding module selection.
 */
export function applyVisibility(message,mode,Chat,runtime=globalThis.game){
  mode=normalizeVisibility(mode);
  const clean={...message,whisper:[],blind:false};
  let prepared=clean;
  // Some system implementations return a new object, others mutate input.
  // The explicit recipient policy below is authoritative either way.
  if(typeof Chat?.applyMode==="function"){
    try{prepared=Chat.applyMode(clean,mode)??clean;}
    catch(error){console.warn("[GoDice Free Roll] Core visibility helper failed; applying explicit recipients",error);}
  }
  let whisper=[];
  if(mode==="self"){
    const userId=runtime?.user?.id;
    if(typeof userId!=="string"||!userId)throw atStage("Set roll visibility",Error("Cannot resolve the current user for a self-only roll"));
    whisper=[userId];
  }else if(mode==="gm"||mode==="blind"){
    // GM helper is the same API used by Foundry's own chat messages. Fall
    // back to the world's explicitly known GM accounts if not available.
    let gms=null;
    try{
      const result=Chat?.getWhisperRecipients?.("GM");
      if(result)gms=collectionValues(result);
    }catch{}
    const users=collectionValues(runtime?.users);
    if(gms===null||!userIds(gms).length)gms=users?.filter(u=>u?.isGM)??null;
    whisper=userIds(gms);
    if(!whisper.length)throw atStage("Set roll visibility",Error("No GM recipients available; restricted roll was not posted"));
    // Do not permit a helper or third-party override to designate a known
    // non-GM recipient on a restricted roll.
    if(users){
      const allowed=new Set(userIds(users.filter(u=>u?.isGM)));
      if(whisper.some(id=>!allowed.has(id)))throw atStage("Set roll visibility",Error("GM recipient list contains a non-GM user"));
    }
  }
  return {...prepared,whisper,blind:mode==="blind"};
}

/** Prepare-only builders must never create the message. Apply privacy once
 * just before the one actual creation; do not retry an uncertain create.
 */
export async function postVisible(message,mode,valid,Chat,runtime=globalThis.game){
  const canonical=normalizeVisibility(mode);
  const data=applyVisibility(message,canonical,Chat,runtime);
  if(!valid())return false;
  try{await Chat.create(data,{messageMode:canonical});}
  catch(error){throw atStage("Post chat card",error);}
  return true;
}

export async function publishRaw(roll,data,ctx,valid,Chat,runtime=globalThis.game){
  let message;
  try{
    message=await roll.toMessage(data,{create:false,messageMode:ctx.mode});
    if(!message||typeof message!=="object")throw Error("Roll builder did not return prepared chat data");
  }catch(error){
    // Preparation failed before posting. The document class accepts evaluated
    // Roll instances, as used by the native D&D5e message implementation.
    message={...data,rolls:[roll]};
  }
  return postVisible(message,ctx.mode,valid,Chat,runtime);
}
