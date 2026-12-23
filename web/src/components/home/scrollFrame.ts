// All scenes share the same measured document offsets, even during fast jumps.
// A frame reads layout for every scene first, then writes styles to active scenes.
interface Track {
  measure:(y:number)=>number|undefined;
  paint:(y:number)=>void;
  dispose:()=>void;
}

const tracks=new Set<Track>();
let observer:ResizeObserver|undefined;
let scheduled=0,dirty=true;
let width=0,height=0;

function layoutChanged(){
  return dirty||width!==window.innerWidth||height!==window.innerHeight;
}

// A fragment jump may have already landed while the resize frame was pending.
// A stale hash must not prevent restoring a user's later, manual position.
function atLinkedPosition(){
  if(!location.hash)return false;
  const anchor=document.getElementById(location.hash.slice(1));
  if(!anchor?.closest(".mp-site"))return false;
  const margin=parseFloat(getComputedStyle(anchor).scrollMarginTop);
  return Math.abs(anchor.getBoundingClientRect().top-margin)<=2;
}

function render(){
  scheduled=0;
  let y=window.scrollY;
  if(layoutChanged()){
    dirty=false;
    width=window.innerWidth;
    height=window.innerHeight;
    let target:number|undefined;
    for(const track of tracks)target=track.measure(y)??target;
    if(target!==undefined&&Math.abs(target-y)>1&&!atLinkedPosition()){
      window.scrollTo({top:target,behavior:"instant"});
      y=window.scrollY;
    }
  }
  for(const track of tracks)track.paint(y);
}
function schedule(){
  if(!scheduled)scheduled=requestAnimationFrame(render);
}
function refresh(){
  dirty=true;
  schedule();
}

export function seekFrame(offset:()=>number){
  if(scheduled)cancelAnimationFrame(scheduled);
  if(layoutChanged())render();
  window.scrollTo({top:offset(),behavior:"instant"});
  render();
}

function add(root:HTMLElement,track:Track){
  if(!tracks.size){
    observer=new ResizeObserver(refresh);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",refresh);
    window.addEventListener("pageshow",refresh);
    document.fonts.addEventListener("loadingdone",refresh);
  }
  tracks.add(track);
  observer?.observe(root);
  refresh();
  return ()=>{
    observer?.unobserve(root);
    tracks.delete(track);
    track.dispose();
    if(tracks.size)return;
    window.removeEventListener("scroll",schedule);
    window.removeEventListener("resize",refresh);
    window.removeEventListener("pageshow",refresh);
    document.fonts.removeEventListener("loadingdone",refresh);
    observer?.disconnect();
    observer=undefined;
    cancelAnimationFrame(scheduled);
    scheduled=0;
  };
}

export function scrollTrack(root:HTMLElement,setup:()=>Track){
  const motion=window.matchMedia("(prefers-reduced-motion: no-preference)");
  let remove:(()=>void)|undefined;
  const configure=()=>{
    remove?.();
    remove=motion.matches?add(root,setup()):undefined;
  };
  configure();
  motion.addEventListener("change",configure);
  return ()=>{
    motion.removeEventListener("change",configure);
    remove?.();
  };
}
