"use client";

import { cancelScroll, scheduleScroll } from "./scrollFrame";
import { useEffect, type RefObject } from "react";
import { connectDeviceChapters, filmTravel, hardwareCover } from "./deviceChapters";
import { ramp } from "./useScrollScene";

type Film = "desk" | "hardware" | "enroll";

function allowLargerFilm() {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return !connection?.saveData && (!connection?.effectiveType || connection.effectiveType === "4g");
}

function filmFiles(name: Film, portrait: boolean, small: boolean, classic: boolean, quickSeek = false) {
  if (name === "hardware") return {
    poster: hardwareCover(portrait),
    still: hardwareCover(portrait),
    src: portrait ? "/product/hardware-small.mp4?v=321.2" :
      small ? "/product/hardware-compact.mp4?v=321.2" :
      quickSeek ? "/product/hardware-seek.mp4?v=376" : "/product/hardware.mp4?v=321.2",
  };
  if (name === "enroll") return {
    poster: "/product/enroll-open.webp?v=319.2",
    still: "/product/enroll.webp",
    src: small ? "/product/enroll-small.mp4?v=319.2" : "/product/enroll.mp4?v=319.2",
  };
  if (classic) return {
    poster: "/product/classic.webp?v=336",
    src: "/product/classic-1440.mp4?v=336",
  };
  return {
    poster: portrait ? "/product/portrait.webp?v=336" : "/product/desk.webp?v=336",
    src: portrait ? "/product/portrait-960.mp4?v=336" :
      small ? "/product/desk-960.mp4?v=336" : "/product/desk-1920.mp4?v=336",
  };
}

const fps = 30;
// First frame of each shot at 30 fps. The original scan starts at frame 150.
const enrollmentComplete = 366;
const enrollmentShots = [
  [0, "approach", "start"], [30, "tap", "start"], [70, "lens", "front"],
  [150, "landmarks", "front"], [211, "depth", "depth"],
  [265, "angles", "turn"], [enrollmentComplete, "complete", "done"],
] as const;

// Cue boundaries follow the edits of the 20 s desk film (all cuts use the same clock).
const lengthSeconds = 20;
const captions = [
  ["checkin", 0, 5.2],
  ["transfer", 5.2, 9.35],
  ["total", 9.35, 12.2],
  ["search", 12.2, 16.6],
  ["export", 16.6, lengthSeconds],
] as const;

function deskFrame(host: HTMLElement, progress: number, loaded: boolean) {
  const reveal = ramp(progress, 0, .1) * (1 - ramp(progress, .95, 1));
  // Keep constant travel per second, including the hand-off between the two screens.
  const position = Math.max(0, Math.min(1, (progress - .085) / .86));
  // A slow connection may still be showing the kiosk poster.
  const time = loaded ? position * lengthSeconds : 0;
  const [cue, start, end] = captions.find(([, , until]) => time <= until) ?? captions[0];
  const opacity = loaded ? ramp(time, start, start + .36) * (1 - ramp(time, end - .36, end)) : reveal;
  if (host.dataset.cue !== cue) host.dataset.cue = cue;
  host.toggleAttribute("data-full", reveal > .89);
  host.style.setProperty("--open", reveal.toFixed(4));
  host.style.setProperty("--caption", opacity.toFixed(3));
  host.style.setProperty("--together", (ramp(time, 4.7, 6.2) - ramp(time, 7.8, 9.3)).toFixed(3));
  const detail = ramp(time, 11.9, 13) - ramp(time, 19, 20);
  host.toggleAttribute("data-detail", detail > 0);
  host.style.setProperty("--detail", detail.toFixed(3));
  return position;
}

export function useScrollFilm(host: RefObject<HTMLElement | null>, name: Film) {
  useEffect(()=>{
    const root=host.current;
    const movie=root?.querySelector("video");
    if(!root || !movie) return;
    const stage = root.querySelector<HTMLElement>("[data-take]");
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const portrait=matchMedia("(max-aspect-ratio:1/1)");
    const small=matchMedia("(max-width:960px)");
    const classic=name==="desk"?matchMedia("(1/1 < aspect-ratio < 3/2)"):null;
    // Choose once per visit so changing bandwidth estimates never cause a second download.
    const quickSeek = name === "hardware" && !!root.closest('[data-os="windows"]') && allowLargerFilm();
    const hardware = stage && name === "hardware" ? connectDeviceChapters(root,stage,movie,portrait) : null;
    const light = stage?.querySelector<HTMLElement>(".mp-scan-light");
    const meter = stage?.querySelector<HTMLElement>(".mp-scan-progress i");
    let visible=false, target=0, loaded=false;
    let previous = -1;
    let scan = -1;
    function resetScan() {
      light?.style.removeProperty("opacity");
      meter?.style.removeProperty("transform");
      scan = -1;
    }
    let inset: number | undefined;
    function seek(){
      if (!visible || document.hidden || reduce.matches || !movie || movie.seeking || movie.readyState<1 || !Number.isFinite(movie.duration)) return;
      // Seek once per encoded frame, including during slow touch drags.
      const time=Math.round((movie.duration*fps-1)*target)/fps;
      if (Math.abs(movie.currentTime-time)>.012) {
        hardware?.beforeSeek(Math.round(time * fps));
        movie.currentTime=time;
      }
    }
    // Caption the frame the decoder actually reached, including on reverse seeks.
    const syncStage = () => {
      if (!stage || stage.hasAttribute("data-still")) return;
      const seconds = movie.currentTime;
      if (name === "enroll") {
        const index = Math.round(seconds * fps);
        const shot = enrollmentShots.findLast(([first]) => index >= first);
        if (shot && stage.dataset.phase !== shot[1]) {
          stage.dataset.phase = shot[1];
          stage.dataset.step = shot[2];
        }
        // Animate only the two affected layers. A variable inherited from the
        // whole stage invalidated every line of copy for every decoded frame.
        const progress = Math.min(1, index / enrollmentComplete);
        if (progress !== scan) {
          scan = progress;
          if (meter) meter.style.transform = "scaleX(" + progress + ")";
          if (light) light.style.opacity = String(Math.max(0, Math.min(.21, .21 - (progress - .18) * 1.1)));
        }
      } else {
        hardware?.sync(Math.round(seconds * fps));
      }
    };
    const seeked = () => {
      syncStage();
      seek();
    };
    const film = movie.closest(".mp-film");
    const read=()=>{
      if (!visible || document.hidden || reduce.matches || stage?.hasAttribute("data-still") || film?.hasAttribute("data-still")) return;
      const rect=root.getBoundingClientRect();
      if (stage) {
        inset ??= parseFloat(getComputedStyle(stage).top) || 0;
        const travel = Math.max(1, rect.height - stage.offsetHeight);
        const progress = Math.max(0, Math.min(1, (inset - rect.top) / (travel * filmTravel)));
        return () => {
          target = progress;
          seek();
        };
      }
      const distance=rect.height-(film?.clientHeight ?? innerHeight);
      const p=Math.max(0,Math.min(1,-rect.top/Math.max(1,distance)));
      return () => {
        if (p !== previous) {
          previous = p;
          target = deskFrame(root, p, loaded);
        }
        seek();
      };
    };
    const schedule=()=>{ if (visible) scheduleScroll(read); };
    // Static edge responses can lack byte ranges. A local URL gives the decoder
    // random access in both directions after a single request for the chosen cut.
    let active = "", url = "";
    let request: AbortController | undefined;
    const fallback = () => {
      hardware?.clear();
      stage?.setAttribute("data-still", "");
      if (stage) {
        delete stage.dataset.phase;
        delete stage.dataset.step;
        resetScan();
      }
      const still = hardware?.poster() ?? filmFiles(name, portrait.matches, small.matches, !!classic?.matches).still;
      if (visible && still && movie.getAttribute("poster") !== still) movie.poster = still;
      if (film) {
        film.setAttribute("data-still", "");
        for (const key of ["--open","--caption","--together","--detail"]) root.style.removeProperty(key);
        root.removeAttribute("data-full");
        root.removeAttribute("data-detail");
        delete root.dataset.cue;
      }
    };
    const ready = () => {
      previous = -1;
      loaded = true;
      stage?.setAttribute("data-loaded", "");
      syncStage();
      schedule();
    };
    const release = () => {
      hardware?.clear();
      previous = -1;
      loaded = false;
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
        // Do not collapse and re-pin the same section on every observer event after an error.
        if (!signal.aborted) fallback();
      }
    };
    const check=()=>{
      const { src, poster, still } = filmFiles(name, portrait.matches, small.matches, !!classic?.matches, quickSeek);
      const staticOnly = reduce.matches || !movie.canPlayType("video/mp4");
      const failed = active === src && stage?.hasAttribute("data-still");
      const cover = hardware?.poster() ?? ((staticOnly || failed) && still ? still : poster);
      if (visible && (!loaded || active !== src || staticOnly) && movie.getAttribute("poster") !== cover) movie.poster = cover;
      if (staticOnly) {
        fallback();
        release();
        return;
      }
      if (failed) return;
      stage?.removeAttribute("data-still");
      if (active !== src) film?.removeAttribute("data-still");
      if (visible && active !== src) {
        release();
        active = src;
        if (stage && name === "enroll") {
          stage.dataset.phase = "approach";
          stage.dataset.step = "start";
          resetScan();
        }
        request = new AbortController();
        void load(src, request.signal);
      }
      schedule();
    };
    // Start the larger desktop cut slightly earlier on the way down, still well below the hero.
    const margin = quickSeek && !small.matches && !portrait.matches ? "230px 0px 1500px" : "230px 0px";
    const observer=new IntersectionObserver(entries=>{
      visible=entries.some(entry=>entry.isIntersecting);
      if (visible) stage?.setAttribute("data-near", "");
      check();
    },{rootMargin:stage ? margin : "1250px 0px"});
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
    movie.addEventListener("error",fallback);
    movie.addEventListener("loadedmetadata",schedule);
    movie.addEventListener("seeked",seeked);
    portrait.addEventListener("change",check);
    small.addEventListener("change",check);
    classic?.addEventListener("change",check);
    reduce.addEventListener("change",check);
    document.addEventListener("visibilitychange",schedule);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",measure);
    return ()=>{
      hardware?.disconnect();
      observer.disconnect();
      size.disconnect();
      document.removeEventListener("visibilitychange",schedule);
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",measure);
      portrait.removeEventListener("change",check);
      small.removeEventListener("change",check);
      classic?.removeEventListener("change",check);
      reduce.removeEventListener("change",check);
      movie.removeEventListener("loadeddata",ready);
      movie.removeEventListener("error",fallback);
      movie.removeEventListener("loadedmetadata",schedule);
      movie.removeEventListener("seeked",seeked);
      cancelScroll(read);
      release();
    };
  },[host, name]);
}
