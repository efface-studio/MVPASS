"use client";

import Image from "next/image";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef } from "react";

function ramp(progress: number, begin: number, end: number) {
  const x = Math.max(0, Math.min(1, (progress - begin) / (end - begin)));
  return x * x * (3 - 2 * x);
}

export function KioskScene() {
  const scene = useRef<HTMLElement>(null);
  const start = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = scene.current;
    const stage = start.current;
    if (!root || !stage) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previous = -1;
    let distance = 0;
    const paint = () => {
      frame = 0;
      // Read before writing. Neither the camera move nor the screen swap changes layout.
      const p = motion.matches || !distance ? 0 :
        Math.max(0, Math.min(1, -root.getBoundingClientRect().top / distance));
      if (p === previous) return;
      previous = p;
      const zoom = ramp(p, 0, 0.91);
      const exit = ramp(p, 0.08, 0.40);
      const enter = ramp(p, 0.39, 0.77);
      stage.style.setProperty("--zoom", (1 + 0.24 * zoom).toFixed(4));
      stage.style.setProperty("--ready", String(1 - exit));
      stage.style.setProperty("--lift", (-42 * exit).toFixed(1) + "px");
      stage.style.setProperty("--arrive", String(enter));
      stage.style.setProperty("--rise", (32 * (1 - enter)).toFixed(1) + "px");
      stage.style.setProperty("--done", String(ramp(p, 0.54, 0.72)));
      stage.dataset.state = p > 0.41 ? "result" : "start";
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const measure = () => {
      distance = Math.max(0, root.offsetHeight - stage.offsetHeight);
      schedule();
    };
    const size = new ResizeObserver(measure);
    size.observe(root);
    size.observe(stage);
    measure();
    motion.addEventListener("change", measure);
    window.addEventListener("scroll", schedule, {passive:true});
    window.addEventListener("pageshow", measure);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("pageshow", measure);
      motion.removeEventListener("change", measure);
      size.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return <section ref={scene} className="mp-scene" id="start" aria-label="MovePass 얼굴인식 키오스크">
    <div className="mp-stage" ref={start}>
      <div className="mp-photo">
        <div className="mp-plane">
          <picture>
            <source media="(max-aspect-ratio: 4/5), (max-width: 720px) and (orientation: portrait)" srcSet="/product/reception-tall.webp" width={940} height={1672}/>
            <Image className="mp-lobby" src="/product/reception.webp" alt="" width={1672} height={941}
              unoptimized loading="eager" fetchPriority="high" />
          </picture>
          <div className="mp-screen" role="img" aria-label="키오스크에서 출석하기를 누르면 얼굴 확인 후 이름과 소속, 출석 시간이 표시됩니다.">
            <Image src="/product/ready.webp" width={864} height={1336} alt="" loading="eager" unoptimized/>
            <Image className="mp-done" src="/product/checked-in.webp" width={864} height={1336} alt="" loading="eager" unoptimized/>
          </div>
        </div>
      </div>
      <div className="mp-frame mp-copy">
        <div className="mp-opening">
          <h1>출석도, 예약 확인도<br/>얼굴 하나로.</h1>
          <p>카드나 휴대폰을 꺼낼 필요 없어요.<br/>무브패스에 등록한 얼굴이면 충분해요.</p>
          <a className="mp-cta" href="#check-in">출석 과정 보기<ArrowDown size={19} aria-hidden="true"/></a>
        </div>
        <div className="mp-result">
          <h2>출석하기를 누르고<br/>카메라를 보세요.</h2>
          <p>등록한 얼굴을 확인하면<br/>이름과 소속, 출석 시간이 잠시 표시돼요.</p>
        </div>
      </div>
    </div>
    <div id="check-in" className="mp-anchor" aria-hidden="true"/>
  </section>;
}
