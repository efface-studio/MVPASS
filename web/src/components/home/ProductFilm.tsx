"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import { ramp, useScrollScene } from "./useScrollScene";

const shots = ["lens", "body", "scan", "complete"] as const;
const portraitQuery = "(max-aspect-ratio: 1/1)";
const fps = 30;

function prefersStills() {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  return connection?.saveData || connection?.effectiveType?.includes("2g");
}

// Never queue decodes for frames we've already scrolled past.
function seekFrame(video: HTMLVideoElement, fraction: number) {
  if (video.readyState < 1 || video.seeking || video.error || !Number.isFinite(video.duration)) return;
  const frame = Math.round(fraction * (Math.round(video.duration * fps) - 1));
  const delta = Math.abs(video.currentTime * fps - frame);
  if (delta > fps * .2) delete video.dataset.ready;
  if (delta >= .5) video.currentTime = frame / fps;
}

export function ProductFilm() {
  const player = useRef<HTMLVideoElement>(null);
  const target = useRef(0);
  const { scene } = useScrollScene((stage, p) => {
    const open = ramp(p, .04, .234);
    const frame = Math.min(1, Math.max(0, (p - .126) / .78));
    const finish = ramp(p, .825, .966);
    stage.style.setProperty("--open", open.toFixed(4));
    stage.style.setProperty("--end", finish.toFixed(4));
    const state = open < .09 ? "title" : finish > .85 ? "record" : "film";
    const shot = frame < .31 ? "lens" : frame < .575 ? "body" : frame < .737 ? "scan" : "complete";
    stage.toggleAttribute("data-open", open === 1);
    if (stage.dataset.state !== state) stage.dataset.state = state;
    if (stage.dataset.shot !== shot) stage.dataset.shot = shot;
    target.current = frame;
    if (player.current) seekFrame(player.current, frame);
  });

  useEffect(() => {
    const root = scene.current;
    const video = player.current;
    if (!root || !video || prefersStills() || !video.canPlayType("video/mp4")) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const portrait = matchMedia(portraitQuery);
    let near = false;
    const configure = () => {
      const source = portrait.matches ? "/product/showcase-portrait.mp4" : "/product/showcase.mp4";
      const active = near && !reduce.matches;
      if (active && video.getAttribute("src") === source) return;
      delete video.dataset.ready;
      if (active) {
        video.src = source;
        video.load();
      } else if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    };
    const flush = () => {
      seekFrame(video, target.current);
      if (!video.seeking && video.readyState >= 2 && !video.error) video.dataset.ready = "";
    };
    const fallback = () => { delete video.dataset.ready; };
    const observer = new IntersectionObserver(([entry]) => {
      near = entry?.isIntersecting ?? false;
      // Keep the current source on reverse scroll to avoid a second download.
      if (near) configure();
    }, {rootMargin: "100% 0px"});
    observer.observe(root);
    video.addEventListener("loadeddata", flush);
    video.addEventListener("seeked", flush);
    video.addEventListener("error", fallback);
    reduce.addEventListener("change", configure);
    portrait.addEventListener("change", configure);
    return () => {
      observer.disconnect();
      video.removeEventListener("loadeddata", flush);
      video.removeEventListener("seeked", flush);
      video.removeEventListener("error", fallback);
      reduce.removeEventListener("change", configure);
      portrait.removeEventListener("change", configure);
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    };
  }, [scene]);

  return <section id="film" className="mp-film" ref={scene} aria-labelledby="film-title">
    <div className="mp-film-stage" data-pin>
      <div className="mp-sequence">
        <h2 id="film-title"><span>시선이</span>{" "}<span>닿으면</span></h2>
        <div className="mp-film-mask" aria-hidden="true">
          {shots.map(shot => <picture key={shot} className={"mp-shot-" + shot}>
            <source media={portraitQuery} srcSet={"/product/film-" + shot + "-portrait.webp"}/>
            <Image src={"/product/film-" + shot + ".webp"} alt="" width={1360} height={729} unoptimized />
          </picture>)}
          <video ref={player} muted playsInline preload="none" disablePictureInPicture/>
        </div>
        <div className="mp-frame mp-film-copy">
          <p>출석 기록이 <br/>관리자 화면에.</p>
        </div>
      </div>
    </div>
  </section>;
}
