"use client";

import { words, type Language } from "@/lib/publicLocale";
import Image from "next/image";
import { Check, ChevronRight, Scan, Smartphone } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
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

function FacePreview({lang, matched}: {lang:Language; matched:boolean}) {
  const t = words(lang);
  return <div className="mp-recognize">
    <div className="mp-camera">
      <Image src="/product/check-in.webp" alt="" width={1536} height={1024} unoptimized/>
      <svg className="mp-face-window" viewBox="0 0 180 210" fill="none" aria-hidden>
        <path d="M35 2H19Q2 2 2 19V35 M145 2H161Q178 2 178 19V35 M2 175V191Q2 208 19 208H35 M145 208H161Q178 208 178 191V175" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"/>
      </svg>
    </div>
    <div className="mp-camera-caption" aria-live="polite">
      {matched ? <div className="mp-matched">
        <Check aria-hidden strokeWidth={3}/>
        <strong>{t("이서윤님, 출석 완료", "Seoyun Lee checked in", "李瑞允已签到", "イ・ソユンさん、出席完了")}</strong>
        <span>{t("정기 회원","Member","正式会员","定期会員")} · 13:10:41</span>
      </div> : <span>{t("얼굴 확인 중", "Checking your face", "正在核验人脸", "顔を確認中")}</span>}
    </div>
  </div>;
}

function CodeScreen() {
  return (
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
  );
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

export function AttendanceScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const [state, setState] = useState<Phase>("face");
  const interactive = useInteractive();
  const active = useRef<Phase>("face");
  const position = useRef(0);
  const manual = useRef(0);
  const manualTop = useRef(0);
  function stopPlayback() {
    cancelAnimationFrame(manual.current);
    manual.current = 0;
  }
  const qr = state !== "face" && state !== "matched";
  function update(p: number) {
    position.current = p;
    const next = phase(p);
    if (active.current !== next) {
      active.current = next;
      setState(next);
    }
  }
  const {scene, align} = useScrollScene((stage, p) => {
    // Tapping the handset can cause the browser to scroll it into view.
    // Ignore that same-position event, but let a real scroll take over.
    if (manual.current && Math.abs(window.scrollY-manualTop.current) < 2) return;
    stopPlayback();
    presentKiosk(stage,p);
    update(p);
  });
  function seek(p:number) {
    const stage = scene.current?.querySelector<HTMLElement>("[data-pin]");
    if (stage) presentKiosk(stage,p);
    update(p);
  }
  function go(p:number) {
    stopPlayback();
    seek(p);
    align(p);
  }

  const openStaticFrame = useEffectEvent((fromLink: boolean) => {
    const target = links.find(([id]) => location.hash === "#" + id);
    if (target || location.hash === "#attendance") {
      // A fragment jump can interrupt a smooth scroll from another section.
      // Synchronize the pinned scene with the new link before the next frame.
      if (fromLink && target) go(target[1]);
      else {
        stopPlayback();
        seek(target?.[1] ?? 0);
      }
    }
  });
  useEffect(() => {
    openStaticFrame(false);
    const linked = () => openStaticFrame(true);
    window.addEventListener("hashchange", linked);
    return () => {
      window.removeEventListener("hashchange", linked);
      cancelAnimationFrame(manual.current);
    };
  }, []);

  function generate() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return go(.83);
    stopPlayback();
    align(.64);
    manualTop.current = window.scrollY;
    const from=position.current;
    const start=performance.now();
    const step=(now:number)=>{
      const elapsed=Math.max(0,now-start);
      const t=Math.min(1,elapsed/480);
      const value=elapsed<480
        ?from+(.749-from)*(1-(1-t)**2)
        :.749+.216*Math.min(1,(elapsed-480)/3200);
      seek(value);
      if(elapsed<3680) manual.current=requestAnimationFrame(step);
      else {
        manual.current = 0;
        align(.97);
      }
    };
    manual.current=requestAnimationFrame(step);
  }

  return <section ref={scene} data-track className="mp-attendance" id="attendance" aria-label={t("출석 방법", "Check-in", "签到方式", "チェックイン方法")}>
    <div className="mp-attendance-stage" data-pin data-demo>
      <div className="mp-frame mp-requests">
        <div className="mp-request-text">
          <div className="mp-request-kinds" role="group" aria-label={t("출석 방법 선택", "Choose check-in method", "选择签到方式", "チェックイン方法を選択")}>
            {/* Fragment navigation also works while the script is still loading. */}
            {interactive ? <>
              <button type="button" aria-pressed={!qr} onClick={() => go(.16)}>{t("얼굴인식", "Face", "人脸识别", "顔認証")}</button>
              <button type="button" aria-pressed={qr} onClick={() => go(.51)}>{t("QR 출석", "QR code", "扫码签到", "QRコード")}</button>
            </> : <>
              <a href="#face-check-in" aria-current="location">{t("얼굴인식", "Face", "人脸识别", "顔認証")}</a>
              <a href="#member-login">{t("QR 출석", "QR code", "扫码签到", "QRコード")}</a>
            </>}
          </div>
          <div className="mp-request-content" key={String(qr)}>
            {qr ? <>
              <h2>{lang==="ko" ? <>얼굴 등록 없이 <br/>QR로 출석하세요.</> : t("", "Check in with a QR code.", "无需录入人脸，扫码即可签到。", "顔登録なしでQRチェックイン。")}</h2>
              <p>{lang==="ko" ? <>휴대폰으로 웹에 로그인해 QR 코드를 만들고<br className="mp-break"/> 키오스크에 보여 주세요.</> : t("", "Sign in on your phone, generate a QR code and show it to the kiosk.", "用手机登录网站，生成二维码并向终端出示。", "スマホでログインし、QRコードを発行して端末にかざします。")}</p>
            </> : <>
              <h2>{lang==="ko" ? <>카메라를 보면 <br/>출석 완료.</> : t("", "Look at the camera to check in.", "看向摄像头即可签到。", "カメラを見るだけでチェックイン。")}</h2>
              <p>{lang==="ko" ? <>등록한 얼굴을 확인하면 이름과 소속,<br/>출석 시간이 잠시 표시돼요.</> : t("", "After a match, your name, group and check-in time briefly appear.", "识别成功后，短暂显示姓名、所属机构和签到时间。", "照合後に名前、所属、時刻が短く表示されます。")}</p>
            </>}
          </div>
          <div className="mp-request-actions">
            {state==="face" && (interactive
              ? <button type="button" onClick={()=>go(.35)}>{t("출석 결과 보기", "See confirmation", "查看签到结果", "結果を見る")}<ChevronRight size={17} aria-hidden/></button>
              : <a href="#face-result">{t("출석 결과 보기", "See confirmation", "查看签到结果", "結果を見る")}<ChevronRight size={17} aria-hidden/></a>)}
            {state==="matched" && <button type="button" onClick={()=>go(.51)}>{t("QR 출석 보기", "Try QR check-in", "查看扫码签到", "QRで試す")}<ChevronRight size={17} aria-hidden/></button>}
            {state==="login" && <button type="button" onClick={()=>go(.64)}>{t("로그인 후 화면 보기", "See the member page", "查看会员页面", "ログイン後の画面")}<ChevronRight size={17} aria-hidden/></button>}
            {state==="member" && <button type="button" onClick={generate}>{t("QR 생성 시연", "Generate a sample QR", "模拟生成二维码", "QR発行の例")}<ChevronRight size={17} aria-hidden/></button>}
            {state==="scan" && <button type="button" onClick={()=>go(.97)}>{t("출석 결과 보기", "See confirmation", "查看签到结果", "結果を見る")}<ChevronRight size={17} aria-hidden/></button>}
            {state==="result" && <button type="button" onClick={()=>go(.51)}>{t("다시 보기", "Replay", "重播", "もう一度見る")}<ChevronRight size={17} aria-hidden/></button>}
          </div>
        </div>
        <div className="mp-auth-preview" data-method={qr ? "qr" : "face"} data-screen={state}>
          <FacePreview lang={lang} matched={state==="matched"}/>
          <div className="mp-request-kiosk" role="img" aria-label={t("키오스크가 회원 QR을 읽고 출석을 확인합니다.", "The kiosk reads your QR code.", "终端扫描会员二维码。", "端末が会員QRコードを読み取ります。")}>
            <div className="mp-request-display">
              <div className="mp-request-glass"><CodeScreen/></div>
            </div>
            <span className="mp-request-base" aria-hidden/>
          </div>
          <WebCheckIn state={state} login={()=>go(.635)} generate={generate}/>
        </div>
      </div>
    </div>
    {links.map(([id,p]) => <div key={id} id={id} style={{top:"calc(var(--demo-travel, 0px) * "+p+" - var(--nav-h))"}} className="mp-auth-anchor" aria-hidden="true"/>)}
  </section>;
}
