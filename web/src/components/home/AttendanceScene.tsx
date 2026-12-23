"use client";

import Image from "next/image";
import { Wordmark } from "../Wordmark";
import { Check, ChevronRight, DoorOpen, EyeOff, LockKeyhole, PackageOpen, QrCode, Scan, Smartphone, UsersRound } from "lucide-react";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";
import { gsap } from "gsap";
import { TerminalBar } from "./TerminalBar";
import { StatusBar } from "./PhoneScene";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

const timing = sceneSteps(.28, .435, .57, .748, .91);
const phases = ["face", "matched", "login", "member", "scan", "result"] as const;
const links = [["face-check-in",.167],["member-login",.51],["member-home",.64],["qr-check-in",.834]] as const;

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

function CheckInScreens({state}: {state:Phase}) {
  return <>
    <div className="mp-terminal mp-recognize">
      <TerminalBar/>
      <div className="mp-terminal-heading">얼굴인식</div>
      <div className="mp-camera">
        <Image src="/product/check-in.webp" alt="" width={1536} height={1024} sizes="(max-width: 800px) 100vw, 790px"/>
        <div className="mp-face-window"><i/></div>
      </div>
      <strong>카메라를 바라봐 주세요.</strong>
    </div>
    <Image className="mp-matched" src="/product/checked-in.webp?v=52v" width={864} height={1336} alt="" unoptimized/>
    <div className="mp-terminal mp-code">
      <TerminalBar status={state === "result" ? "출석 완료" : "출석 대기"}/>
      <div className="mp-terminal-heading">QR 출석</div>
      <div className="mp-code-reader">
        <Scan aria-hidden/><Smartphone aria-hidden/>
        <div><SampleCode/><i/></div>
      </div>
      <strong><span>회원 QR 코드를 보여 주세요.</span><span>QR 코드를 확인하고 있어요.</span></strong>
      <div className="mp-kiosk-complete">
        <Check strokeWidth={2.5}/>
        <strong>출석 완료</strong>
        <b>환영합니다, 박지훈님</b>
        <small>정기 회원 · 오후 1:12</small>
      </div>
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
        <div className="mp-web-brand">
          <Wordmark width={104} alt=""/>
          <span>청소년센터</span>
        </div>
        <div className="mp-web-login" inert={state!=="login"}>
          <strong>회원 로그인</strong>
          <span>아이디</span><div>member01</div>
          <span>비밀번호</span><div>••••••••••<EyeOff/></div>
          <button type="button" aria-label="회원 로그인 시연" onClick={login}>로그인</button>
          <small>아이디 찾기　 |　 회원가입</small>
        </div>
        <div className="mp-member-home" inert={state!=="member"}>
          <strong>박지훈님,<br/>안녕하세요.</strong>
          <div><DoorOpen/>장소 대관<ChevronRight/></div>
          <div><UsersRound/>행사 신청<ChevronRight/></div>
          <div><PackageOpen/>물품 대여<ChevronRight/></div>
          <button type="button" aria-label="QR 코드 생성" onClick={generate}><QrCode/>QR 코드 생성</button>
        </div>
        <div className="mp-web-scan" inert={state!=="scan"}>
          <strong>출석용 QR 코드</strong>
          <span>키오스크에 보여 주세요.</span>
          <SampleCode/>
          <small>남은 시간　00:59</small>
        </div>
        <div className="mp-done" inert={state!=="result"}>
          <Check strokeWidth={2.5}/>
          <strong>출석 완료</strong>
          <span>박지훈님 · 정기 회원</span>
          <span>12월 22일 오후 1:12</span>
        </div>
        <div className="mp-web-address" aria-hidden="true"><LockKeyhole/>MovePass</div>
      </div>
    </div>
  </div>;
}

export function AttendanceScene() {
  const [state, setState] = useState<Phase>("face");
  const active = useRef<Phase>("face");
  const position = useRef(0);
  const manual = useRef<gsap.core.Timeline | null>(null);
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
    manual.current?.kill();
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
    const stop = () => manual.current?.kill();
    // With motion off there is no scroll timeline to select the linked frame.
    const linked = () => {
      stop();
      if (motion.matches) openStaticFrame();
    };
    linked();
    motion.addEventListener("change", linked);
    window.addEventListener("hashchange", linked);
    window.addEventListener("wheel", stop, {passive:true});
    window.addEventListener("touchstart", stop, {passive:true});
    window.addEventListener("keydown", stop);
    return () => {
      stop();
      motion.removeEventListener("change", linked);
      window.removeEventListener("hashchange", linked);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);

  function generate() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return go(.83);
    const cursor = {p:position.current};
    manual.current?.kill();
    manual.current = gsap.timeline({onUpdate:()=>seek(cursor.p)})
      .to(cursor, {p:.749, duration:.48, ease:"power1.out"})
      .to(cursor, {p:.965, duration:3.2, ease:"none"});
  }

  return <section ref={scene} className="mp-attendance" id="attendance" aria-label="출석 방법">
    <div className="mp-attendance-stage" data-pin>
      <div className="mp-frame mp-requests">
        <div className="mp-request-text">
          <div className="mp-request-kinds" role="group" aria-label="출석 방법 선택">
            <button type="button" aria-pressed={!qr} onClick={() => go(.16)}>얼굴인식</button>
            <button type="button" aria-pressed={qr} onClick={() => go(.51)}>QR 출석</button>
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
            {state==="face" && <button type="button" onClick={()=>go(.35)}>출석 결과 보기<ChevronRight size={17} aria-hidden/></button>}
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
              <div className="mp-request-glass"><CheckInScreens state={state}/></div>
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
