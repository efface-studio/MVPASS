"use client";

import Image from "next/image";
import { Check, DoorOpen, PackageOpen, QrCode, ScanFace, Settings, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { ramp, useScrollScene } from "./useScrollScene";

function presentKiosk(stage: HTMLElement, p: number) {
  const set = (key: string, value: number) => stage.style.setProperty("--"+key, value.toFixed(4));
  const qr = ramp(p, .48, .55);
  set("zoom", 1 + .25 * ramp(p, 0, .33) - .16 * qr);
  set("ready", 1 - ramp(p, .055, .14));
  set("face", ramp(p, .14, .22) - ramp(p, .445, .51));
  set("camera", ramp(p, .1, .17));
  set("scan", ramp(p, .165, .325));
  set("face-done", ramp(p, .33, .37));
  set("qr", qr);
  set("mobile", ramp(p, .49, .595));
  set("reader", ramp(p, .645, .695));
  set("read", ramp(p, .695, .83));
  set("done", ramp(p, .84, .89));
  const state = p < .14 ? "start" : p < .34 ? "face" : p < .51 ? "matched" :
    p < .67 ? "login" : p < .865 ? "scan" : "result";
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
      <SampleCode/>
      <strong>휴대폰으로 QR을 스캔하세요.</strong>
    </div>
  </>;
}

function WebCheckIn() {
  return <div className="mp-web-demo" aria-hidden="true">
    <div className="mp-web-glass">
      <Image src="/mvpass.svg" width={104} height={16} alt="" unoptimized/>
      <div className="mp-web-login">
        <strong>회원 로그인</strong>
        <span>아이디</span><div>member01</div>
        <span>비밀번호</span><div>••••••••••</div>
        <b>로그인</b>
      </div>
      <div className="mp-web-scan">
        <strong>QR 출석</strong>
        <div><SampleCode/><i/></div>
        <span>QR을 화면에 맞춰 주세요.</span>
      </div>
      <div className="mp-done">
        <Check strokeWidth={2.5}/>
        <strong>출석 완료</strong>
        <span>박지훈님 · 정기 회원</span>
        <span>12월 22일 오후 1:12</span>
      </div>
    </div>
  </div>;
}

export function KioskScene({ children }: { children: ReactNode }) {
  const { scene } = useScrollScene(presentKiosk);

  return <section ref={scene} className="mp-scene" id="start" aria-label="MovePass 출석과 신청 키오스크">
    <div className="mp-stage" data-pin>
      <div className="mp-photo">
        <div className="mp-plane">
          <picture>
            <source media="(max-aspect-ratio: 4/5), (max-width: 720px) and (orientation: portrait)" srcSet="/product/reception-tall.webp" width={940} height={1672}/>
            <Image className="mp-lobby" src="/product/reception.webp" alt="" width={1672} height={941}
              unoptimized loading="eager" fetchPriority="high" />
          </picture>
          <div className="mp-screen" role="img" aria-label="왼쪽 얼굴인식, 오른쪽 QR 출석과 하단의 장소 대관, 외부 방문, 물품 대여를 선택하는 키오스크 예시">
            <WelcomeScreen/>
            <CheckInScreens/>
          </div>
          <WebCheckIn/>
        </div>
      </div>
      <div className="mp-frame mp-copy">
        <div className="mp-opening">
          <h1>{children}</h1>
          <p>얼굴인식으로 출석하거나<br/>웹에 로그인해 QR을 스캔하세요.</p>
        </div>
        <div className="mp-result mp-by-face">
          <h2>카메라를 보면<br/>출석 완료.</h2>
          <p>등록한 얼굴을 확인하면 이름과 소속,<br/>출석 시간이 잠시 표시돼요.</p>
        </div>
        <div className="mp-result mp-by-qr">
          <h2>얼굴 등록 없이<br/>QR로 출석.</h2>
          <p>휴대폰으로 웹에 로그인하고<br/>키오스크의 QR을 스캔하세요.</p>
        </div>
      </div>
    </div>
    <div id="face-check-in" className="mp-anchor" aria-hidden="true"/>
    <div id="qr-check-in" className="mp-anchor" aria-hidden="true"/>
    <div id="check-in" className="mp-anchor" aria-hidden="true"/>
  </section>;
}
