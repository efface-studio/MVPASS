"use client";

import { useEffect, type RefObject } from "react";
import { ramp } from "./useScrollScene";

type Film = "desk" | "paperwork" | "hardware" | "optics" | "enroll";

export function useScrollFilm(host: RefObject<HTMLElement | null>, name: Film) {
  useEffect(()=>{
    const root=host.current;
    const movie=root?.querySelector("video");
    if(!root || !movie) return;
    const stage = root.querySelector<HTMLElement>("[data-take]");
    const bars = stage?.querySelectorAll<HTMLElement>(".mp-months i");
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const portrait=matchMedia("(max-aspect-ratio:1/1)");
    let raf=0, visible=false, target=0;
    function seek(){
      if (!movie || movie.seeking || movie.readyState<1 || !Number.isFinite(movie.duration)) return;
      const time=(movie.duration-1/30)*target;
      if (Math.abs(movie.currentTime-time)>.012) movie.currentTime=time;
    }
    const draw=()=>{
      raf=0;
      if (!visible || reduce.matches) return;
      const rect=root.getBoundingClientRect();
      if (stage) {
        const inset = parseFloat(getComputedStyle(stage).top) || 0;
        const travel = Math.max(1, rect.height - stage.offsetHeight);
        target = Math.max(0, Math.min(1, (inset - rect.top) / (travel * .96)));
        if (name === "paperwork") {
          stage.style.setProperty("--lift", String(ramp(target,.23,.63)));
          bars?.forEach((bar,index)=>{
            // Finish all twelve bars before the report starts rising at .23.
            const start = index * .005;
            bar.style.transform = "scaleY(" + (.12 + .88 * ramp(target,start,start+.14)) + ")";
          });
          target = ramp(target,.48,.97);
        } else if (name === "hardware") {
          stage.style.setProperty("--pull", String(ramp(target,.14,.48)));
        }
        if (name === "enroll") {
          stage.style.setProperty("--front", String(ramp(target, 0, .28)));
          stage.style.setProperty("--left", String(ramp(target, .28, .47)));
          stage.style.setProperty("--right", String(ramp(target, .5, .79)));
        }
        seek();
        return;
      }
      const distance=rect.height-(movie.closest(".mp-film")?.clientHeight ?? innerHeight);
      const p=Math.max(0,Math.min(1,-rect.top/Math.max(1,distance)));
      const reveal=ramp(p,0,.18)*(1-ramp(p,.91,1));
      target=ramp(p,.145,.93);
      root.style.setProperty("--open",reveal.toFixed(4));
      root.style.setProperty("--front",String(ramp(p,.13,.19)*(1-ramp(target,.32,.46))));
      root.style.setProperty("--back",String(ramp(target,.70,.80)*(1-ramp(p,.92,1))));
      root.style.setProperty("--sync",String(ramp(target,.42,.47)*(1-ramp(target,.58,.65))));
      root.style.setProperty("--aim",String(Math.sin(Math.PI*ramp(target,.31,.79))));
      seek();
    };
    const schedule=()=>{ if (!raf && visible) raf=requestAnimationFrame(draw); };
    // Static edge responses can lack byte ranges. A local URL gives the decoder
    // random access in both directions after a single request for the chosen cut.
    let active = "", url = "";
    let request: AbortController | undefined;
    const ready = () => {
      stage?.setAttribute("data-loaded", "");
      schedule();
    };
    const release = () => {
      stage?.removeAttribute("data-loaded");
      request?.abort();
      if (url) {
        movie.removeAttribute("src");
        movie.load();
        URL.revokeObjectURL(url);
      }
      url = active = "";
    };
    const load = async (src: string, signal: AbortSignal) => {
      try {
        const response = await fetch(src, { signal });
        if (!response.ok) throw new Error("Film unavailable");
        const data = await response.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(data);
        movie.src = url;
        movie.load();
      } catch {
        // Keep the poster and let a subsequent visit retry the download.
        if (!signal.aborted) {
          active = "";
          stage?.setAttribute("data-still", "");
        }
      }
    };
    const check=()=>{
      const cut = name === "hardware" && portrait.matches ? "hardware-mobile" : name;
      const poster = name !== "desk" ? `/product/${cut}.webp` : portrait.matches ? "/product/portrait.webp" : "/product/desk.webp";
      if ((visible || reduce.matches) && movie.getAttribute("poster") !== poster) movie.poster = poster;
      if (reduce.matches || !movie.canPlayType("video/mp4")) {
        stage?.setAttribute("data-still", "");
        release();
        if (!stage) root.removeAttribute("style");
        return;
      }
      stage?.removeAttribute("data-still");
      const src = name !== "desk" ? `/product/${cut}.mp4` : portrait.matches ? "/product/portrait-960.mp4" :
        innerWidth<=960 ? "/product/desk-960.mp4" : "/product/desk-1920.mp4";
      if (visible && active !== src) {
        release();
        active = src;
        request = new AbortController();
        void load(src, request.signal);
      }
      schedule();
    };
    const observer=new IntersectionObserver(entries=>{
      visible=entries.some(entry=>entry.isIntersecting);
      check();
    },{rootMargin:stage ? "230px 0px" : "650px 0px"});
    // On short screens let the top of the section scroll away before pinning.
    const size = new ResizeObserver(() => {
      if (stage) stage.style.setProperty("--take-height", stage.offsetHeight + "px");
      schedule();
    });
    if (stage) size.observe(stage);
    size.observe(root);
    observer.observe(root);
    movie.addEventListener("loadeddata",ready);
    movie.addEventListener("loadedmetadata",schedule);
    movie.addEventListener("seeked",seek);
    portrait.addEventListener("change",check);
    reduce.addEventListener("change",check);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",schedule);
    return ()=>{
      observer.disconnect();
      size.disconnect();
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",schedule);
      portrait.removeEventListener("change",check);
      reduce.removeEventListener("change",check);
      movie.removeEventListener("loadeddata",ready);
      movie.removeEventListener("loadedmetadata",schedule);
      movie.removeEventListener("seeked",seek);
      cancelAnimationFrame(raf);
      release();
    };
  },[host, name]);
}
