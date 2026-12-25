"use client";

import { words, type Language } from "@/lib/publicLocale";
import Image from "next/image";
import { useRef } from "react";
import { ArrowLeft, ArrowRight, Check, Info, X } from "lucide-react";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

// Same curved surface and projection as ipad/Lab/IdleFace.swift.
// This illustration never accesses the visitor’s camera.
function drawGuide(canvas: HTMLCanvasElement, yaw: number, smile: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  function project(x: number, y: number, z: number): [number, number] {
    const k = 310 / (360 - z * cos + x * sin);
    return [(x * cos + z * sin) * k, y * k];
  }
  ctx.setTransform(3, 0, 0, 3, 300, 300);
  ctx.clearRect(-100, -100, 200, 200);
  ctx.lineCap = "round";
  ctx.strokeStyle = smile === 1 ? "#00794e" : "#1747d5";
  ctx.beginPath();
  for (const x of [-1,1]) for (const y of [-1,1]) {
    ctx.moveTo(x*43, y*81);
    ctx.lineTo(x*56, y*81);
    ctx.bezierCurveTo(x*73, y*81, x*81, y*73, x*81, y*56);
    ctx.lineTo(x*81, y*43);
  }
  ctx.lineWidth = 6.4;
  ctx.stroke();
  ctx.fillStyle = "#528cff";
  for (let row=-7; row<=7; row++) for (let col=-7; col<=7; col++) {
    const u = col/8, v = row/8;
    const r = u*u + v*v;
    if (r > 0.99 || r <= 0.42) continue;
    ctx.beginPath();
    ctx.arc(...project(66*u, 74*v, 62*Math.sqrt(1-r)), 1.75-0.6*r, 0, 2*Math.PI);
    ctx.globalAlpha = 0.25+0.42*(1-r);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (const x of [-26, 26]) {
    ctx.moveTo(...project(x,-21,54));
    ctx.lineTo(...project(x,-9,54));
  }
  ctx.lineWidth = 7.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(...project(1,-12,60));
  ctx.bezierCurveTo(...project(2,7,70), ...project(5,9,70), ...project(-4,9,67));
  const width = 20 + 4*smile;
  ctx.moveTo(...project(-width,26-2*smile,49));
  ctx.bezierCurveTo(...project(-11,36+4*smile,54), ...project(11,36+4*smile,54), ...project(width,26-2*smile,49));
  ctx.lineWidth = 4.8;
  ctx.stroke();
}

const steps = [
  { label: "정면", start: .25, end: .4 },
  { label: "왼쪽", start: .49, end: .62 },
  { label: "오른쪽", start: .74, end: .87 },
] as const;

const timing = sceneSteps(.18, ...steps.map(step => step.end));
const poses = ["photo", "front", "left", "right", "done"] as const;

function enroll(stage: HTMLElement, p: number) {
  const show = ramp(p, .07, .26);
  stage.style.setProperty("--reveal", ramp(p, -.59, .03).toFixed(4));
  stage.style.setProperty("--guide", show.toFixed(4));
  const state = poses[timing.index(p)] ?? "photo";
  if (stage.dataset.state !== state) stage.dataset.state = state;
  const canvas = stage.querySelector("canvas");
  if (!canvas) return;
  const left = ramp(p,.39,.51) - ramp(p,.6,.68);
  const right = ramp(p,.68,.76) - ramp(p,.87,.97);
  const yaw = .47 * (right-left), smile = ramp(p,.88,.97);
  const pose = yaw.toFixed(3) + "/" + smile.toFixed(3);
  if (show && canvas.dataset.pose !== pose) {
    drawGuide(canvas, yaw, smile);
    canvas.dataset.pose = pose;
  }
  const meters = stage.querySelectorAll<HTMLElement>(".mp-meter");
  steps.forEach(({start,end}, i) => {
    const meter = meters[i];
    const amount = Math.round(100 * ramp(p,start,end));
    const percent = meter?.querySelector("b");
    if (meter && percent && percent.textContent !== amount+"%") {
      percent.textContent = amount+"%";
      meter.style.setProperty("--amount", String(amount/100));
      meter.classList.toggle("complete", amount === 100);
    }
  });
}

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("얼굴 특징 추출률 측정 방법","How we measured extraction","特征提取率的测量方法","特徴抽出率の測定方法");
  const { scene } = useScrollScene(enroll, "enrollment");
  const method = useRef<HTMLDialogElement>(null);
  return <section className="mp-enrollment" id="kiosk" aria-labelledby="kiosk-title" ref={scene}>
    <div className="mp-register" data-pin>
      <div className="mp-frame mp-kiosk grid items-center">
        <div className="mp-portrait">
          <Image src="/product/check-in.webp" alt="키오스크 카메라를 바라보는 이용자" width={1536} height={1024} sizes="(max-width: 800px) 100vw, 790px"/>
          <div className="mp-guide" aria-hidden="true">
            <div className="mp-face">
              <ArrowLeft/><canvas width="600" height="600"/><ArrowRight/>
            </div>
            <div className="mp-meters">
              {steps.map(({label},i) => <div className="mp-meter" key={label}>
                {[t(label,"Front","正面","正面"),t(label,"Left","左侧","左"),t(label,"Right","右侧","右")][i]}
                <span><b>0%</b><Check size={18}/></span>
              </div>)}
            </div>
          </div>
        </div>
        <div className="mp-in-person">
          <h2 id="kiosk-title">{lang==="ko" ? <>처음 한 번만<br/>등록해 두세요.</> : t("", "Enroll once.", "仅需注册一次。", "初回だけ顔を登録。")}</h2>
          <p>{lang==="ko" ? <>안내에 따라 정면과 양옆을 차례로 보여 주세요.<br className="mp-break"/> 다음 방문부터는 얼굴인식으로 출석할 수 있어요.</> : t("", "Follow the prompts to face forward and turn to each side. Use face check-in on your next visit.", "按提示展示正面及两侧，下次即可刷脸签到。", "案内に沿って正面と左右を向きます。次回から顔認証でチェックインできます。")}</p>
          <div className="mp-extraction">
            <span>{t("얼굴 특징 추출률","Feature extraction rate","人脸特征提取率","顔特徴抽出率")} <strong>98.3%</strong></span>
            <button type="button" aria-label={methodTitle} aria-haspopup="dialog"
              onClick={() => method.current?.showModal()}><Info size={17} aria-hidden/></button>
            <small>{t("내부 테스트 결과 · 얼굴 폭 132px 기준 (177/180회)", "Internal test · 132 px face width (177/180)", "内部测试 · 人脸宽度 132px（177/180 次）", "社内テスト・顔幅132px（177/180回）")}</small>
          </div>
          <a href="#privacy">{t("얼굴 정보는 어디에 보관하나요?", "Where is facial data stored?", "人脸信息保存在哪里？", "顔情報の保存先は？")}</a>
        </div>
      </div>
    </div>
    <dialog ref={method} className="mp-extraction-method" aria-labelledby="mp-method-heading">
      <header>
        <h3 id="mp-method-heading">{methodTitle}</h3>
        <button type="button" aria-label={t("닫기", "Close", "关闭", "閉じる")} onClick={() => method.current?.close()}><X size={21}/></button>
      </header>
      <p>{t("Mac에서 예시 사진 한 장과 좌우 반전본의 얼굴 폭을 132px로 맞추고, 위치를 바꿔 가며 각각 90회씩 처리했어요. 총 180회 중 177회 얼굴 특징을 추출했어요.", "On a Mac we tested one sample photo and its mirror image at 132 px face width, at 90 positions each. Features were extracted in 177 of 180 trials.", "在 Mac 上使用一张示例照片及其镜像，脸宽 132px，各测试 90 个位置。180 次中有 177 次成功提取特征。", "Mac で写真1枚と左右反転した画像を顔幅132pxにし、各90か所で試したところ、180回中177回で特徴量を抽出できました。")}</p>
      <p>{t("이 수치는 특징 추출 단계만 측정한 결과예요. 실제 사용자의 등록이나 본인 인증 성공률은 이번 시험에서 측정하지 않았어요.", "This test measured feature extraction only. It did not measure real-world enrollment or authentication success.", "仅测量特征提取，未测量实际注册或身份验证成功率。", "測定対象は特徴抽出のみです。実際の登録や本人認証の成功率は測定していません。")}</p>
    </dialog>
  </section>;
}
