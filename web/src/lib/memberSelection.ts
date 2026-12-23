import type { Asset, AssetKind } from "./applications";

// A navigation hint only. The signed-in member catalogue decides what is available.
export type MemberSelection = {site:string; id:string; kind:AssetKind; until:number};
const lifetime = 10 * 60 * 1000;
const key = (slug:string) => "mvpass.member."+slug+".selection";

export function selectForLogin(site?:string, asset?:Asset):MemberSelection|undefined {
  if(site && asset) return {site,id:asset.id,kind:asset.kind,until:Date.now()+lifetime};
}

function identifier(value:unknown):value is string {
  return typeof value==="string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

export function currentSelection(value:unknown):MemberSelection|undefined {
  if(!value || typeof value!=="object" || !("site" in value) || !("id" in value) ||
    !("kind" in value) || !("until" in value))return;
  const {site,id,kind,until}=value;
  const now=Date.now();
  if(identifier(site) && identifier(id) && (kind==="room"||kind==="item") &&
     typeof until==="number" && Number.isSafeInteger(until) && now<until && until<=now+lifetime){
    return {site,id,kind,until};
  }
}

// Keep password sign-ins in memory. Only an external provider leaves this page.
// Store neither the public site's key nor any member, credentials or form data.
export function saveBeforeRedirect(slug:string, choice?:MemberSelection){
  try{
    const value=currentSelection(choice);
    if(value)sessionStorage.setItem(key(slug),JSON.stringify(value));
    else sessionStorage.removeItem(key(slug));
  }catch{/* Storage may be disabled. Login still works. */}
}

export function takeAfterRedirect(slug:string, returning:boolean){
  try{
    const raw=sessionStorage.getItem(key(slug));
    sessionStorage.removeItem(key(slug));
    if(returning && raw && raw.length<=256)return currentSelection(JSON.parse(raw));
  }catch{/* Discard invalid or unavailable state. */}
}
