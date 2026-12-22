"use client";

import Image from "next/image";
import { Check, ChevronRight, DoorOpen, EyeOff, LockKeyhole, PackageOpen, QrCode, ScanFace, ScanLine, Settings, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { gsap } from "gsap";
import { StatusBar } from "./PhoneScene";
import { ramp, useScrollScene } from "./useScrollScene";

function phase(p: number) {
  return p < .10 ? "start" : p < .295 ? "face" : p < .435 ? "matched" :
    p < .57 ? "login" : p < .748 ? "member" : p < .91 ? "scan" : "result";
}

function presentKiosk(stage: HTMLElement, p: number) {
  const set = (key: string, value: number) => stage.style.setProperty("--"+key, value.toFixed(4));
  const qr = ramp(p, .407, .47);
  set("zoom", 1 + .23 * ramp(p, 0, .3) - .17 * qr);
  set("ready", 1 - ramp(p, .05, .10));
  set("face", ramp(p, .10, .15) - ramp(p, .365, .435));
  set("camera", ramp(p, .085, .14));
  set("scan", ramp(p, .15, .28));
  set("face-done", ramp(p, .28, .31));
  set("qr", qr);
  // Keep the handset opaque over the kiosk even if scrolling stops mid-entry.
  set("mobile", ramp(p, .412, .49));
  set("member", ramp(p, .545, .59));
  set("tap", ramp(p, .68, .745));
  set("reader", ramp(p, .737, .771));
  set("read", ramp(p, .773, .89));
  set("done", ramp(p, .89, .93));
  const state = phase(p);
  if (stage.dataset.state !== state) stage.dataset.state = state;
}

function TerminalBar() {
  return <div className="mp-terminal-bar">
    <Image src="/mvpass.svg" width={120} height={20} alt="" unoptimized/>
    <span>출석 대기</span><Settings/>
  </div>;
}

function WelcomeScreen() {
  return <div className="mp-terminal">
    <TerminalBar/>
    <div className="mp-terminal-heading">출석 체크<small>오후 1:10</small></div>
    <div className="mp-terminal-checkin">
      <div><ScanFace/>얼굴인식</div>
      <div><QrCode/>QR 출석</div>
    </div>
    <div className="mp-terminal-tasks">
      <span><DoorOpen/>장소 대관</span>
      <span><UsersRound/>외부 방문</span>
      <span><PackageOpen/>물품 대여</span>
    </div>
    <div className="mp-terminal-foot">사용자 등록 <span/> 출석 관리</div>
  </div>;
}

// The sample code encodes only a caption. No live camera, account or API is used.
function SampleCode() {
  return <Image src="/product/checkin-example.svg" width={297} height={297} alt="" unoptimized/>;
}

function CheckInScreens() {
  return <>
    <div className="mp-terminal mp-recognize">
      <TerminalBar/>
      <div className="mp-terminal-heading">얼굴인식</div>
      <div className="mp-camera">
        <Image src="/product/check-in.webp" alt="" width={1536} height={1024} unoptimized/>
        <div className="mp-face-window"><i/></div>
      </div>
      <strong>카메라를 바라봐 주세요.</strong>
    </div>
    <Image className="mp-matched" src="/product/checked-in.webp" width={864} height={1336} alt="" loading="eager" unoptimized/>
    <div className="mp-terminal mp-code">
      <TerminalBar/>
      <div className="mp-terminal-heading">QR 출석</div>
      <div className="mp-code-reader">
        <ScanLine aria-hidden/>
        <div><SampleCode/><i/></div>
      </div>
      <strong>회원 QR 코드를 보여 주세요.</strong>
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
    inert={state==="start" || state==="face" || state==="matched"}>
    <div className="mp-phone-glass">
      <StatusBar/>
      <div className="mp-member-screen">
        <div className="mp-web-brand">
          <Image src="/mvpass.svg" width={104} height={16} alt="" unoptimized/>
          <span>한빛문화센터</span>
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
          <div><UsersRound/>외부 방문<ChevronRight/></div>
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

export function KioskScene({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Phase>("start");
  const active = useRef<Phase>("start");
  const manual = useRef<gsap.core.Tween | null>(null);
  const { scene, seek } = useScrollScene(presentKiosk, p => {
    const next = phase(p);
    if (active.current !== next) {
      active.current = next;
      setState(next);
    }
  });

  useEffect(() => {
    const stop = () => manual.current?.kill();
    window.addEventListener("wheel", stop, {passive:true});
    window.addEventListener("touchstart", stop, {passive:true});
    window.addEventListener("keydown", stop);
    return () => {
      stop();
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);

  function generate() {
    const cursor = {p:.737};
    manual.current?.kill();
    manual.current = gsap.to(cursor, {p:.965, duration:1.85, ease:"none",onUpdate:()=>seek(cursor.p)});
  }

  return <section ref={scene} className="mp-scene" id="start" aria-label="MovePass 출석과 신청 키오스크">
    <div className="mp-stage" data-pin>
      <div className="mp-photo">
        <div className="mp-plane">
          <picture>
            <source media="(max-aspect-ratio: 4/5), (max-width: 720px) and (orientation: portrait)" srcSet="/product/reception-tall.webp" width={940} height={1672}/>
            <Image className="mp-lobby" src="/product/reception.webp" alt="" width={1672} height={941}
              unoptimized loading="eager" fetchPriority="high" />
          </picture>
          <div className="mp-screen" role="img" aria-label={state==="matched" ? "이서윤님, 정기 회원, 오후 1:10:41 출석 완료" : "왼쪽 얼굴인식, 오른쪽 QR 출석과 하단의 장소 대관, 외부 방문, 물품 대여를 선택하는 키오스크 예시"}>
            <WelcomeScreen/>
            <CheckInScreens/>
          </div>
          <WebCheckIn state={state} login={()=>seek(.635)} generate={generate}/>
        </div>
      </div>
      <div className="mp-frame mp-copy">
        <div className="mp-opening">
          <h1>{children}</h1>
          <p>얼굴인식으로 출석하거나<br/>웹에서 만든 QR로 출석하세요.</p>
        </div>
        <div className="mp-result mp-by-face">
          <h2>카메라를 보면<br/>출석 완료.</h2>
          <p>등록한 얼굴을 확인하면 이름과 소속,<br/>출석 시간이 잠시 표시돼요.</p>
        </div>
        <div className="mp-result mp-by-qr">
          <h2>얼굴 등록 없이<br/>QR로 출석.</h2>
          <p>웹에 로그인해 QR 코드를 만들고<br/>키오스크에 보여 주세요.</p>
        </div>
      </div>
    </div>
    <div id="face-check-in" className="mp-anchor" aria-hidden="true"/>
    <div id="member-login" className="mp-anchor" aria-hidden="true"/>
    <div id="member-home" className="mp-anchor" aria-hidden="true"/>
    <div id="qr-check-in" className="mp-anchor" aria-hidden="true"/>
    <div id="check-in" className="mp-anchor" aria-hidden="true"/>
  </section>;
}
