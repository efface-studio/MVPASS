"use client";

import Image from "next/image";
import { ArrowRight, Expand, X } from "lucide-react";
import { useRef, useState } from "react";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

const kioskPreview = "(max-width: 600px) 79vw, (max-width: 800px) 450px, (max-width: 1100px) 38vw, 480px";

const services = [
  {
    key: "room", name: "장소 대관",
    title: <>원하는 공간을 <br/>미리 예약하세요.</>,
    body: <>장소와 이용 시간, 인원을 선택해 신청하세요.<br/>원하는 날이 찼다면 다음 가능 시간을 찾아보세요.</>,
    form: "세미나실 A의 이용 인원과 시간을 확인하고 이름과 이용 목적을 입력하는 대관 신청서",
    receipt: "세미나실 A의 이용 시간과 인원이 기록된 대관 완료 내역",
    admin: "대관을 승인한 세미나실과 이용 인원, 사용 시작 버튼",
    done: "사용 완료",
  },
  {
    key: "visitor", name: "행사 신청",
    title: <>참가자 명단과 <br/>응답을 한눈에.</>,
    body: <>행사에 맞춰 필요한 질문을 정하세요.<br/>신청이 들어오면 명단과 응답을 모아 볼 수 있어요.</>,
    form: "청소년센터 로봇 만들기 체험 참가자의 이름과 관심 분야를 받는 행사 신청서",
    receipt: "청소년 로봇 만들기 체험 참가 신청 완료와 행사 일시",
    admin: "로봇 만들기 체험 참가자의 관심 분야와 제작 경험 응답 집계",
    done: "신청 완료",
  },
  {
    key: "item", name: "물품 대여",
    title: <>필요한 수량만큼 <br/>빌리고 반납하세요.</>,
    body: <>빌릴 물품과 수량, 이용 기간을 선택하세요.<br/>담당자는 수령 대기와 반납 지연을 바로 확인해요.</>,
    form: "무선 마이크 수량과 대여 시간, 수령 및 반납 장소를 확인하고 대여 목적을 적는 신청서",
    receipt: "무선 마이크 2개의 이용 기간과 반납 장소가 표시된 완료 내역",
    admin: "대여한 무선 마이크 수량과 대여 중 상태, 반납 처리 버튼",
    done: "반납 완료",
  },
] as const;

// Form and confirmation for each service.
const timing = sceneSteps(...services.flatMap((_, i) =>
  [i / services.length, (i + .58) / services.length]).slice(1));

function present(stage: HTMLElement, p: number) {
  stage.style.setProperty("--arrival", ramp(p, -.55, .03).toFixed(4));
}

export function ApplicationScene() {
  const [step, setStep] = useState(0);
  const [zoom, setZoom] = useState<"admin"|"kiosk">();
  const last = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const index = Math.floor(step / 2);
  const completed = step % 2 === 1;
  const item = services[index] ?? services[0];

  const previewLabel = item.key === "visitor" ? (completed ? "행사 신청 완료" : "행사 신청서") : item.name + (completed ? " 처리 결과" : " 신청서");

  function expand(target: "admin"|"kiosk") {
    setZoom(target);
    dialog.current?.showModal();
  }

  function change(next: number) {
    if (last.current === next || dialog.current?.open) return;
    last.current = next;
    setStep(next);
  }

  const { scene, seek } = useScrollScene(present, p => change(timing.index(p)), timing);

  function select(i: number, done = false) {
    change(i * 2 + Number(done));
    seek((i + (done ? .8 : .18)) / services.length);
  }

  return <section ref={scene} className="mp-applications" id="applications" aria-label="장소 대관·행사 신청·물품 대여">
    <div className="mp-application-stage" data-pin>
      <div className="mp-frame mp-requests">
        <div className="mp-request-text">
          <div className="mp-request-kinds" role="group" aria-label="신청 종류 선택">
            {services.map(({key, name}, i) => <button type="button" key={key} aria-pressed={index === i}
              aria-controls="request-preview" onClick={() => select(i)}>{name}</button>)}
          </div>
          <div className="mp-request-content" key={item.key}>
            <h2>{item.title}</h2>
            <p>{item.body}</p>
          </div>
          <div className="mp-request-actions">
            <button type="button" onClick={() => select(index, !completed)} aria-controls="request-preview">
              {completed ? "신청서 보기" : item.done + " 화면 보기"}<ArrowRight size={17} aria-hidden/>
            </button>
            <button type="button" aria-haspopup="dialog" onClick={() => expand("admin")}>
              관리자 화면 보기<Expand size={15} aria-hidden/>
            </button>
          </div>
        </div>
        <div id="request-preview" className="mp-request-kiosk" data-kind={item.key} data-finished={completed}>
          <button type="button" aria-label={previewLabel+" 크게 보기"} className="mp-request-display"
            aria-haspopup="dialog" onClick={() => expand("kiosk")}>
            <span className="mp-request-glass">
              {services.map(({key,form,receipt},i) => <span key={key} className="mp-request-pages" aria-hidden={index !== i}>
                <Image src={"/product/apply-"+key+".webp?v=174"} alt={form} aria-hidden={completed} width={1488} height={2168} sizes={kioskPreview}/>
                <Image src={"/product/receipt-"+key+".webp?v=174"} alt={receipt} aria-hidden={!completed} width={1488} height={2168} sizes={kioskPreview}/>
              </span>)}
            </span>
          </button>
          <span className="mp-request-base" aria-hidden/>
        </div>
      </div>
    </div>
    <dialog className={"mp-zoom"+(zoom==="kiosk"?" mp-request-zoom":"")} ref={dialog}
      aria-labelledby="request-zoom-title" onClose={()=>setZoom(undefined)}>
      <header>
        <h3 id="request-zoom-title">{zoom==="admin" ? item.name+" 관리자 화면" : previewLabel}</h3>
        <button type="button" aria-label="닫기" onClick={() => dialog.current?.close()}><X/></button>
      </header>
      <div tabIndex={0} role="region" aria-label="신청 화면 확대">
        {zoom==="admin" && <Image src={"/product/admin-"+item.key+".webp?v=174"} alt={item.admin} width={1995} height={1275} unoptimized/>}
        {zoom==="kiosk" && <Image src={"/product/"+(completed?"receipt":"apply")+"-"+item.key+".webp?v=174"}
          alt={completed ? item.receipt : item.form} width={1488} height={2168} unoptimized/>}
      </div>
    </dialog>
  </section>;
}
