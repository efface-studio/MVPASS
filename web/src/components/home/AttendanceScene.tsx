"use client";

import Image from "next/image";
import { ChevronRight, Scan, Smartphone } from "lucide-react";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";
import { TerminalBar } from "./TerminalBar";
import { useInteractive } from "./useInteractive";
import { StatusBar } from "./PhoneScene";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

const timing = sceneSteps(.28, .435, .57, .748, .91);
const phases = ["face", "matched", "login", "member", "scan", "result"] as const;
const links = [["face-check-in",.167],["face-result",.35],["member-login",.51],["member-home",.64],["qr-check-in",.834]] as const;

function phase(p: number) {
  return phases[timing.index(p)] ?? "face";
}

function presentKiosk(stage: HTMLElement, p: number) {
  const set = (key: string, value: number) => {
    const prop = "--" + key, next = value.toFixed(4);
    if (stage.style.getPropertyValue(prop) !== next) stage.style.setProperty(prop, next);
  };
  // Only physical movement follows the scroll position. Screens switch as
  // complete frames so pausing or reversing never superimposes two documents.
  set("scan", ramp(p, .027, .252));
  set("tap", ramp(p, .68, .746));
  set("present", ramp(p, .767, .81));
  set("read", ramp(p, .813, .902));
  const reading = p >= .81 && p < .91;
  if (stage.hasAttribute("data-reading") !== reading) stage.toggleAttribute("data-reading", reading);
  const state = phase(p);
  if (stage.dataset.state !== state) stage.dataset.state = state;
}

// The sample code encodes only a caption. No live camera, account or API is used.
function SampleCode() {
  return <Image src="/product/checkin-example.svg" width={297} height={297} alt="" unoptimized/>;
}

function CheckInScreens() {
  return <>
    <div className="mp-terminal mp-recognize">
      <TerminalBar/>
      <div className="mp-terminal-heading">출석 체크</div>
      <div className="mp-camera">
        <Image src="/product/check-in.webp" alt="" width={1536} height={1024} sizes="(max-width: 800px) 100vw, 790px"/>
        <div className="mp-face-window"><i/></div>
      </div>
      <strong>카메라를 바라봐 주세요.</strong>
    </div>
    <Image className="mp-matched" src="/product/checked-in.webp?v=174" width={1188} height={1838} alt="" unoptimized/>
    <div className="mp-terminal mp-code">
      <TerminalBar/>
      <div className="mp-terminal-heading">QR 출석</div>
      <div className="mp-code-reader">
        <Scan aria-hidden/><Smartphone aria-hidden/>
        <div><SampleCode/><i/></div>
      </div>
      <strong><span>회원 QR을 카메라에 보여 주세요.</span><span>QR 코드를 확인하고 있어요.</span></strong>
      <Image className="mp-kiosk-complete" src="/product/qr-checked.webp?v=174" width={1188} height={1838} alt="박지훈님, 정기 회원, 13:12:00 출석 완료" unoptimized/>
    </div>
  </>;
}

type Phase = ReturnType<typeof phase>;

function WebCheckIn({state,login,generate}: {state:Phase;login:()=>void;generate:()=>void}) {
  return <div className="mp-phone mp-web-demo" role="group" aria-label="iPhone 회원 웹 체험"
    inert={state==="face" || state==="matched"}>
    <div className="mp-phone-glass">
      <StatusBar/>
      <div className="mp-member-screen">
        <div className="mp-web-login" inert={state!=="login"}>
          <Image src="/product/member-login.webp?v=206" width={780} height={1466} alt="청소년센터 회원 로그인과 아이디 찾기, 비밀번호 재설정, 회원가입" unoptimized/>
          <button type="button" aria-label="회원 로그인 시연" onClick={login}/>
        </div>
        <div className="mp-member-home" inert={state!=="member"}>
          <Image src="/product/member-home.webp?v=206" width={780} height={1466} alt="장소 대관, 행사 신청, 물품 대여와 동아리를 이용할 수 있는 회원 웹" unoptimized/>
          <button type="button" aria-label="QR 생성" onClick={generate}/>
        </div>
        <div className="mp-web-scan" inert={state!=="scan"}>
          <Image src="/product/member-qr.webp?v=206" width={780} height={1466} alt="키오스크에 보여 줄 회원 QR 코드 예시" unoptimized/>
        </div>
        <div className="mp-done" inert={state!=="result"}>
          <Image src="/product/member-result.webp?v=206" width={780} height={1466} alt="회원 웹에서 13시 12분 출석 완료 확인" unoptimized/>
        </div>
      </div>
    </div>
  </div>;
}

export function AttendanceScene() {
  const [state, setState] = useState<Phase>("face");
  const interactive = useInteractive();
  const active = useRef<Phase>("face");
  const position = useRef(0);
  const manual = useRef(0);
  const qr = state !== "face" && state !== "matched";
  function update(p: number) {
    position.current = p;
    const next = phase(p);
    if (active.current !== next) {
      active.current = next;
      setState(next);
    }
  }
  const { scene, seek } = useScrollScene(presentKiosk, update, timing);
  function go(p: number) {
    cancelAnimationFrame(manual.current);
    const stage = scene.current?.querySelector<HTMLElement>("[data-pin]");
    if (stage && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      presentKiosk(stage, p);
      update(p);
    } else {
      seek(p);
    }
  }

  const openStaticFrame = useEffectEvent(() => {
    if (location.hash === "#attendance") return go(0);
    const target = links.find(([id]) => location.hash === "#" + id);
    if (target) go(target[1]);
  });

  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => cancelAnimationFrame(manual.current);
    const navigation = "navigation" in window && window.navigation instanceof EventTarget ? window.navigation : null;
    let traversing = false;
    const navigate = (event:Event) => {
      traversing = "navigationType" in event && event.navigationType === "traverse";
    };
    const linked = (event?:Event) => {
      stop();
      if (motion.matches) return openStaticFrame();
      // Preserve the browser's reading position on back/forward and on load.
      if (!(event instanceof HashChangeEvent) || traversing || event.newURL !== location.href) return;
      const anchor = document.getElementById(location.hash.slice(1));
      if (!anchor?.classList.contains("mp-auth-anchor")) return;
      // A previous smooth scroll may finish after the fragment jump, especially
      // on rotation. Reconcile once, unless the visitor has already moved on.
      manual.current = requestAnimationFrame(() => {
        if (location.href === event.newURL && Math.abs(anchor.getBoundingClientRect().top) > 2)
          anchor.scrollIntoView({behavior:"instant"});
      });
    };
    linked();
    motion.addEventListener("change", linked);
    navigation?.addEventListener("navigate", navigate);
    window.addEventListener("hashchange", linked);
    window.addEventListener("wheel", stop, {passive:true});
    window.addEventListener("touchstart", stop, {passive:true});
    window.addEventListener("keydown", stop);
    return () => {
      stop();
      motion.removeEventListener("change", linked);
      navigation?.removeEventListener("navigate", navigate);
      window.removeEventListener("hashchange", linked);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);

  function generate() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return go(.83);
    cancelAnimationFrame(manual.current);
    const from=position.current;
    const start=performance.now();
    const step=(now:number)=>{
      const elapsed=Math.max(0,now-start);
      const t=Math.min(1,elapsed/480);
      const value=elapsed<480
        ?from+(.749-from)*(1-(1-t)**2)
        :.749+.216*Math.min(1,(elapsed-480)/3200);
      seek(value);
      if(elapsed<3680)manual.current=requestAnimationFrame(step);
    };
    manual.current=requestAnimationFrame(step);
  }

  return <section ref={scene} className="mp-attendance" id="attendance" aria-label="출석 방법">
    <div className="mp-attendance-stage" data-pin>
      <div className="mp-frame mp-requests">
        <div className="mp-request-text">
          <div className="mp-request-kinds" role="group" aria-label="출석 방법 선택">
            {/* Fragment navigation also works while the script is still loading. */}
            {interactive ? <>
              <button type="button" aria-pressed={!qr} onClick={() => go(.16)}>얼굴인식</button>
              <button type="button" aria-pressed={qr} onClick={() => go(.51)}>QR 출석</button>
            </> : <>
              <a href="#face-check-in" aria-current="location">얼굴인식</a>
              <a href="#member-login">QR 출석</a>
            </>}
          </div>
          <div className="mp-request-content" key={String(qr)}>
            {qr ? <>
              <h2>얼굴 등록 없이 <br/>QR로 출석하세요.</h2>
              <p>휴대폰으로 웹에 로그인해 QR 코드를 만들고<br className="mp-break"/> 키오스크에 보여 주세요.</p>
            </> : <>
              <h2>카메라를 보면 <br/>출석 완료.</h2>
              <p>등록한 얼굴을 확인하면 이름과 소속,<br/>출석 시간이 잠시 표시돼요.</p>
            </>}
          </div>
          <div className="mp-request-actions">
            {state==="face" && (interactive
              ? <button type="button" onClick={()=>go(.35)}>출석 결과 보기<ChevronRight size={17} aria-hidden/></button>
              : <a href="#face-result">출석 결과 보기<ChevronRight size={17} aria-hidden/></a>)}
            {state==="matched" && <button type="button" onClick={()=>go(.51)}>QR 출석 보기<ChevronRight size={17} aria-hidden/></button>}
            {state==="login" && <button type="button" onClick={()=>go(.64)}>로그인 후 화면 보기<ChevronRight size={17} aria-hidden/></button>}
            {state==="member" && <button type="button" onClick={generate}>QR 생성 시연<ChevronRight size={17} aria-hidden/></button>}
            {state==="scan" && <button type="button" onClick={()=>go(.97)}>출석 결과 보기<ChevronRight size={17} aria-hidden/></button>}
            {state==="result" && <button type="button" onClick={()=>go(.51)}>다시 보기<ChevronRight size={17} aria-hidden/></button>}
          </div>
        </div>
        <div className="mp-auth-preview" data-method={qr ? "qr" : "face"} data-screen={state}>
          <div className="mp-request-kiosk" role="img"
            aria-label={qr ? "키오스크가 회원 QR을 읽고 출석을 확인합니다." : "이서윤님, 정기 회원, 오후 1:10:41 출석 완료"}>
            <div className="mp-request-display">
              <div className="mp-request-glass"><CheckInScreens/></div>
            </div>
            <span className="mp-request-base" aria-hidden/>
          </div>
          <WebCheckIn state={state} login={()=>go(.635)} generate={generate}/>
        </div>
      </div>
    </div>
    {links.map(([id, time]) => <div key={id} id={id} className="mp-auth-anchor" aria-hidden="true"
      style={{"--time": time, "--mobile-time": timing.position(time)} as CSSProperties}/>)}
  </section>;
}
