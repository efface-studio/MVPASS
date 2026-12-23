"use client";

import Image from "next/image";
import { useLayoutEffect, useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ramp } from "./useScrollScene";

// The camera follows the real section boundaries, including the shorter
// Windows scroll distance and changes to the height of mobile browser bars.
const shots = [
  { id: "overview", x: 3, zoom: 1.10 },
  { id: "tablets", x: 8, zoom: 1.21 },
  { id: "applications", x: -3, zoom: 1.085 },
  { id: "console", x: 5, zoom: 1.12 },
  { id: "attendance", x: -4, zoom: 1.11 },
  { id: "kiosk", x: 7, zoom: 1.18 },
];

export function ReceptionTrack() {
  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const set = room.current;
    const image = set?.querySelector("img");
    if (!set || !image) return;
    gsap.registerPlugin(ScrollTrigger);
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const stops: { y:number; x:number; zoom:number }[] = [];
      const paint = (self: ScrollTrigger) => {
        if (!stops.length) return;
        const y = self.progress * (self.end - self.start);
        const next = stops.findIndex(stop => stop.y > y);
        const b = stops[next] ?? stops[stops.length - 1]!;
        const a = stops[next - 1] ?? b;
        const t = a === b ? 1 : ramp(y, a.y, b.y);
        const zoom = a.zoom + (b.zoom - a.zoom) * t;
        const x = a.x + (b.x - a.x) * t;
        image.style.transform = `translate3d(${x.toFixed(3)}%,0,0) scale(${zoom.toFixed(4)})`;
        set.style.opacity = (1 - ramp(self.progress, .991, 1)).toFixed(4);
      };
      ScrollTrigger.create({
        trigger: set,
        start: () => {
          const origin = document.getElementById("start")!.getBoundingClientRect().top + scrollY;
          stops.length = 0;
          stops.push({ y: 0, x: 0, zoom: 1.06 });
          for (const shot of shots) {
            const section = document.getElementById(shot.id)!;
            const top = section.getBoundingClientRect().top + scrollY - origin;
            const pin = section.querySelector<HTMLElement>("[data-pin]")!;
            const start = top - parseFloat(getComputedStyle(section).scrollMarginTop);
            const end = top + section.offsetHeight - pin.offsetHeight -
              parseFloat(getComputedStyle(pin).top) + parseFloat(getComputedStyle(section).marginBottom);
            stops.push({ y: start, x: shot.x, zoom: shot.zoom },
              { y: Math.max(start, end), x: shot.x * .85, zoom: shot.zoom + .035 });
          }
          return origin;
        },
        end: () => "+=" + (stops[stops.length - 1]!.y + window.innerHeight),
        onUpdate: paint, onRefresh: paint,
      });
      return () => {
        image.style.removeProperty("transform");
        set.style.removeProperty("opacity");
      };
    });
    return () => media.revert();
  }, []);
  return <div className="mp-scene-track" aria-hidden="true">
    <div ref={room} className="mp-foyer">
      <Image src="/product/foyer.webp" alt="" width={1672} height={941} fetchPriority="low" unoptimized/>
    </div>
  </div>;
}
