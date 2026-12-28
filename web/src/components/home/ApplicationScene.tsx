"use client";

import Image from "next/image";
import { ArrowRight, Check, Expand, Home, Settings, X } from "lucide-react";
import { useRef, useState } from "react";
import { ramp, useScrollScene } from "./useScrollScene";
import { words, type Language } from "@/lib/publicLocale";

import { Wordmark } from "../Wordmark";

function servicesFor(lang:Language) {
  const t = words(lang);
  return [
  {
    key: "room", details: ["세미나실 A", "이용 인원 12명"], name: t("장소 대관", "Rooms", "场地预约", "施設予約"),
    title: lang==="ko" ? <>원하는 공간을 <br/>미리 예약하세요.</> : t("" , "Book a space in advance.", "提前预订场地。", "スペースを事前予約。"),
    body: lang==="ko" ? <>장소와 이용 시간, 인원을 선택해 신청하세요.<br/>원하는 날이 찼다면 다음 가능 시간을 찾아보세요.</> : t("" , "Choose a room, time and group size. If it’s booked, find the next available time.", "选择场地、时段和人数，若已满可查找下一个可用时段。", "場所と時間、人数を選択。満室でも次の空き時間を探せます。"),
    form: "세미나실 A의 이용 인원과 시간을 확인하고 이름과 이용 목적을 입력하는 대관 신청서",
    receipt: "세미나실 A의 이용 시간과 인원이 기록된 대관 완료 내역",
    admin: "대관을 승인한 세미나실과 이용 인원, 사용 시작 버튼",
    done: "사용 완료",
  },
  {
    key: "visitor", details: ["청소년 로봇 만들기 체험", "창작실로 와 주세요."], name: t("행사 신청", "Events", "活动报名", "イベント"),
    title: lang==="ko" ? <>참가자 명단과 <br/>응답을 한눈에.</> : t("" , "All your responses in one place.", "查看名单和回答。", "参加者と回答を一覧に。"),
    body: lang==="ko" ? <>행사에 맞춰 필요한 질문을 정하세요.<br/>신청이 들어오면 명단과 응답을 모아 볼 수 있어요.</> : t("" , "Set your own event questions, then view the participant list and answers together.", "按活动设置问题，集中查看参加者名单及回答。", "イベント別に質問を設定し、参加者の名簿と回答をまとめて確認できます。"),
    form: "청소년센터 로봇 만들기 체험 참가자의 이름과 관심 분야를 받는 행사 신청서",
    receipt: "청소년 로봇 만들기 체험 참가 신청 완료와 행사 일시",
    admin: "로봇 만들기 체험 참가자의 관심 분야와 제작 경험 응답 집계",
    done: "신청 완료",
  },
  {
    key: "item", details: ["무선 마이크 2개", "수령·반납은 1층 안내데스크에서 해 주세요."], name: t("물품 대여", "Equipment", "物品借用", "備品貸出"),
    title: lang==="ko" ? <>필요한 수량만큼 <br/>빌리고 반납하세요.</> : t("" , "Track equipment loans.", "轻松借还物品。", "備品の貸出と返却を管理。"),
    body: lang==="ko" ? <>빌릴 물품과 수량, 이용 기간을 선택하세요.<br/>담당자는 수령 대기와 반납 지연을 바로 확인해요.</> : t("" , "Select items, quantities and dates. Staff can see pending pickups and overdue returns.", "选择物品、数量和借用时间。工作人员可查看待领取和逾期物品。", "品目、数量、期間を選択。受取待ちや返却遅れも確認できます。"),
    form: "무선 마이크 수량과 대여 시간, 수령 및 반납 장소를 확인하고 대여 목적을 적는 신청서",
    receipt: "무선 마이크 2개의 이용 기간과 반납 장소가 표시된 완료 내역",
    admin: "대여한 무선 마이크 수량과 대여 중 상태, 반납 처리 버튼",
    done: "반납 완료",
  },
] as const;

}

function Receipt({item}: {item: ReturnType<typeof servicesFor>[number]}) {
  return <span className="mp-receipt" role="img" aria-label={item.receipt}>
    <span className="mp-receipt-bar"><Wordmark width={120} alt=""/><span>온라인</span><Settings/></span>
    <span className="mp-receipt-summary">
      <Check strokeWidth={3}/>
      <strong>{item.done}</strong>
      <b>{item.details[0]}</b>
      <span>12월 23일 13:00 ~ 14:30</span>
      <span>{item.details[1]}</span>
    </span>
    <span className="mp-receipt-home"><Home/>처음으로</span>
  </span>;
}

export function ApplicationScene({lang="ko"}: {lang?:Language}) {
  const t = words(lang);
  const services = servicesFor(lang);
  const [step, setStep] = useState(0);
  const [zoom, setZoom] = useState<"admin"|"kiosk">();
  const preview = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const index = Math.floor(step / 2);
  const completed = step % 2 === 1;
  const item = services[index] ?? services[0];

  const previewLabel = lang!=="ko" ? item.name + (completed ? t(""," · Result","结果","結果") : t(""," · Form","申请表","申請書")) : item.key === "visitor" ? (completed ? "행사 신청 완료" : "행사 신청서") : item.name + (completed ? " 처리 결과" : " 신청서");

  function expand(target: "admin"|"kiosk") {
    setZoom(target);
    dialog.current?.showModal();
  }

  function change(next: number) {
    if (last.current === next || dialog.current?.open) return;
    last.current = next;
    setStep(next);
  }

  const {scene,align} = useScrollScene((stage, progress) => {
    if (dialog.current?.open) return;
    const section = progress * services.length;
    const current = Math.min(services.length - 1, Math.floor(section));
    const p = section - current;
    change(2 * current + Number(p >= .68));
    // Shared touch path across the three captured forms. Their fields
    // differ slightly in height, but the consent and submit controls align.
    const submit = ramp(p, .29, .54);
    const press = (start:number) => ramp(p,start,start+.085) - ramp(p,start+.085,start+.16);
    preview.current?.style.setProperty("--move", String(submit));
    preview.current?.style.setProperty("--press", String(press(.15)+press(.54)));
    preview.current?.style.setProperty("--touch", String(ramp(p,.05,.14)-ramp(p,.635,.68)));
    stage.toggleAttribute("data-consent",p>=.235);
  });

  function select(i: number, done = false) {
    change(i * 2 + Number(done));
    align((i + (done ? .81 : .35)) / services.length);
  }

  return <section ref={scene} data-track className="mp-applications" id="applications" aria-label="장소 대관·행사 신청·물품 대여">
    <div className="mp-application-stage" data-pin data-demo>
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
              {completed ? t("신청서 보기","Show form","查看表单","申請書を見る") : t(item.done+" 화면 보기","Show result","查看结果","結果を見る")}<ArrowRight size={17} aria-hidden/>
            </button>
            <button type="button" aria-haspopup="dialog" onClick={() => expand("admin")}>
              {t("관리자 화면 보기","Admin view","管理画面","管理画面を見る")}<Expand size={15} aria-hidden/>
            </button>
          </div>
        </div>
        <div ref={preview} id="request-preview" className="mp-request-kiosk" data-kind={item.key} data-finished={completed}>
          <button type="button" aria-label={previewLabel+t(" 크게 보기"," · Zoom","放大","拡大")} className="mp-request-display"
            aria-haspopup="dialog" onClick={() => expand("kiosk")}>
            <span className="mp-request-glass">
              {services.map(({key,form},i) => <span key={key} className="mp-request-pages" aria-hidden={index !== i}>
                <Image src={"/product/apply-"+key+".webp?v=174"} alt={form} aria-hidden={completed} width={1488} height={2168} unoptimized/>
                <span className="mp-demo-switch" aria-hidden="true"/>
                <span className="mp-demo-touch" aria-hidden="true"/>
              </span>)}
              {completed && <Receipt item={item}/>}
            </span>
          </button>
          <span className="mp-request-base" aria-hidden/>
        </div>
      </div>
    </div>
    <dialog className={"mp-zoom"+(zoom==="kiosk"?" mp-request-zoom":"")} ref={dialog}
      aria-labelledby="request-zoom-title" onClose={()=>setZoom(undefined)}>
      <header>
        <h3 id="request-zoom-title">{zoom==="admin" ? item.name+t(" 관리자 화면"," · Admin","管理","管理画面") : previewLabel}</h3>
        <button type="button" aria-label={t("닫기","Close","关闭","閉じる")} onClick={() => dialog.current?.close()}><X/></button>
      </header>
      <div tabIndex={0} role="region" aria-label="신청 화면 확대">
        {zoom==="admin" && <Image src={"/product/admin-"+item.key+".webp?v=174"} alt={item.admin} width={1995} height={1275} unoptimized/>}
        {zoom==="kiosk" && (completed ? <Receipt item={item}/> :
          <Image src={"/product/apply-"+item.key+".webp?v=174"} alt={item.form} width={1488} height={2168} unoptimized/>)}
      </div>
    </dialog>
  </section>;
}
