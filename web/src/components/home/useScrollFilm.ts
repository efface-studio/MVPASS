"use client";

import { cancelScroll, scheduleScroll } from "./scrollFrame";
import { useEffect, type RefObject } from "react";
import { ramp } from "./useScrollScene";

type Film = "desk" | "hardware" | "enroll";

export function useScrollFilm(host: RefObject<HTMLElement | null>, name: Film) {
  useEffect(()=>{
    const root=host.current;
    const movie=root?.querySelector("video");
    if(!root || !movie) return;
    const stage = root.querySelector<HTMLElement>("[data-take]");
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const portrait=matchMedia("(max-aspect-ratio:1/1)");
    let visible=false, target=0;
    let inset: number | undefined;
    function seek(){
      if (!movie || movie.seeking || movie.readyState<1 || !Number.isFinite(movie.duration)) return;
      // Seek once per encoded frame, including during slow touch drags.
      const fps=30;
      const time=Math.round((movie.duration*fps-1)*target)/fps;
      if (Math.abs(movie.currentTime-time)>.012) movie.currentTime=time;
    }
    const film = movie.closest(".mp-film");
    const read=()=>{
      if (!visible || reduce.matches) return;
      const rect=root.getBoundingClientRect();
      if (stage) {
        inset ??= parseFloat(getComputedStyle(stage).top) || 0;
        const travel = Math.max(1, rect.height - stage.offsetHeight);
        const progress = Math.max(0, Math.min(1, (inset - rect.top) / (travel * .96)));
        return () => {
          target = progress;
          if (name === "enroll") {
            stage.style.setProperty("--scan", String(target));
            const phase = target < .34 ? "landmarks" : target < .64 ? "depth" : target < .93 ? "angles" : "complete";
            if (stage.dataset.phase !== phase) stage.dataset.phase = phase;
          }
          seek();
        };
      }
      const distance=rect.height-(film?.clientHeight ?? innerHeight);
      const p=Math.max(0,Math.min(1,-rect.top/Math.max(1,distance)));
      return () => {
        const reveal=ramp(p,0,.18)*(1-ramp(p,.91,1));
        target=ramp(p,.145,.93);
        root.toggleAttribute("data-full",reveal > .89);
        root.style.setProperty("--open",reveal.toFixed(4));
        root.style.setProperty("--front",String(ramp(p,.13,.19)*(1-ramp(target,.32,.46))));
        root.style.setProperty("--back",String(ramp(target,.70,.80)*(1-ramp(p,.92,1))));
        root.style.setProperty("--sync",String(ramp(target,.42,.47)*(1-ramp(target,.58,.65))));
        root.style.setProperty("--aim",String(Math.sin(Math.PI*ramp(target,.31,.79))));
        seek();
      };
    };
    const schedule=()=>{ if (visible) scheduleScroll(read); };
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
        movie.preload = "auto";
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
      const poster = name !== "desk" ? `/product/${name}.webp` : portrait.matches ? "/product/portrait.webp" : "/product/desk.webp";
      if (visible && movie.getAttribute("poster") !== poster) movie.poster = poster;
      if (reduce.matches || !movie.canPlayType("video/mp4")) {
        stage?.setAttribute("data-still", "");
        release();
        if (!stage) {
          root.removeAttribute("style");
          root.removeAttribute("data-full");
        }
        return;
      }
      stage?.removeAttribute("data-still");
      const src = name !== "desk" ? `/product/${name}.mp4` : portrait.matches ? "/product/portrait-960.mp4" :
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
      if (visible) stage?.setAttribute("data-near", "");
      check();
    },{rootMargin:stage ? "230px 0px" : "650px 0px"});
    // On short screens let the top of the section scroll away before pinning.
    const measure = () => { inset=undefined; schedule(); };
    const size = new ResizeObserver(() => {
      if (stage) stage.style.setProperty("--take-height", stage.offsetHeight + "px");
      measure();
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
    window.addEventListener("resize",measure);
    return ()=>{
      observer.disconnect();
      size.disconnect();
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",measure);
      portrait.removeEventListener("change",check);
      reduce.removeEventListener("change",check);
      movie.removeEventListener("loadeddata",ready);
      movie.removeEventListener("loadedmetadata",schedule);
      movie.removeEventListener("seeked",seek);
      cancelScroll(read);
      release();
    };
  },[host, name]);
}
