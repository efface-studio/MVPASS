"use client";

import Image from "next/image";
import { Expand, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { words, type Language } from "@/lib/publicLocale";

import { useScrollScene } from "./useScrollScene";

export function ConsoleTour({lang="ko"}:{lang?: Language}) {
  const t = words(lang);

  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState<number>();
  const screens = [
    [t("운영 현황","Overview","运营概况","運営状況"),
      t("오늘 몇 명이 왔는지, 어떤 일이 남았는지","See today’s numbers and pending tasks","查看今日签到与待办事项","今日の来館者と残りの業務"),
      t("이페이스 본점과 마포점의 출석 인원, 남은 예약, 연결된 키오스크를 한눈에 확인해요.","Check attendance, upcoming bookings and connected kiosks across both efface locations.","同时查看 efface 总店和麻浦店的签到、剩余预约与终端状态。","イフェイスの本店と麻浦店の出席、残りの予約、端末の接続状況を確認できます。")],
    [t("출석·이용 기록","Attendance log","签到记录","出席・利用記録"),
      t("어디서 어떻게 출석했는지 바로 확인해요.","See where and how people checked in.","快速了解签到地点和方式。","場所も認証方法もすぐ確認。"),
      t("오후 1시 10분, 홍길동님이 1층 로비에서 얼굴인식으로 출석했어요. 이름과 날짜로 지난 기록도 찾을 수 있어요.","Hong checked in by face at 1:10 pm in the lobby. Find past visits by name and date.","洪吉童于下午 1:10 在一楼大厅刷脸签到。您也可以按姓名和日期查找记录。","午後1時10分に洪吉童さんが1階ロビーで顔認証。名前や日付からも検索できます。")],
    [t("예약 관리","Bookings","预约管理","予約管理"),
      t("예약 시간과 승인 상태를 함께 살펴보세요.","Review times and approvals together.","同时查看预约时间和审批状态。","予約時間と承認状況を一覧で。"),
      t("세미나실 A에 6명 예약이 들어왔어요. 담당자가 장소와 인원을 확인하고 승인할 수 있어요.","A group of six requested Seminar Room A. Staff can check the details before approving.","有 6 人申请使用 A 研讨室。工作人员核对场地和人数后即可批准。","セミナー室Aに6名の申請。担当者が場所と人数を確認し、承認できます。")],
  ] as const;
  const {scene:root}=useScrollScene((stage,progress)=>{
    if (dialog.current?.open || !window.matchMedia("(max-width:850px)").matches) return;
    const section=stage.parentElement;
    const index=String(Math.min(screens.length-1, Math.floor(progress*screens.length)));
    if (section && section.dataset.index!==index) section.dataset.index=index;
  });

  useEffect(()=>{
    const section=root.current;
    if (!section) return;
    const cards=Array.from(section.querySelectorAll<HTMLElement>("article"));
    const mobile=window.matchMedia("(max-width:850px)");
    const observer=new IntersectionObserver(entries=>{
      if (mobile.matches) return;
      for (const e of entries) if (e.isIntersecting) {
        section.dataset.index=String(cards.indexOf(e.target as HTMLElement));
      }
    },{rootMargin:"-45% 0px -45%"});
    cards.forEach(card=>observer.observe(card));
    return ()=>observer.disconnect();
  },[root]);
  const expand=t("크게 보기","Zoom","放大","拡大");
  const sample=t("이페이스 · 예시 데이터","efface · Sample data","efface · 示例数据","efface · サンプルデータ");
  function open(i:number) {
    setZoom(i);
    dialog.current?.showModal();
  }
  return <section className="mp-console" ref={root} id="console" aria-labelledby="tour-title">
    <div className="mp-frame" data-pin data-demo>
      <header><span>MovePass Admin</span>
        <h2 id="tour-title">{t("여러 지점의 출석과 예약을","Every location,","多个分店的签到和预约","各拠点の出席と予約を")}<br/>{" "}{t("한 화면에서 관리하세요.","one dashboard.","一屏管理。","ひとつの画面で。")}</h2>
      </header>
      <div className="mp-console-story">
        <div>{screens.map(([label,title,body],i)=><article key={label}>
          <span>{label}</span><h3>{title}</h3><p>{body}</p>
          <button type="button" onClick={()=>open(i)} aria-label={label+" "+expand}>
            {expand}<Expand size={15} aria-hidden/>
          </button>
          <figure><Image width={1995} height={1275} src={"/product/efface-"+i+".webp"} alt={label} unoptimized/>
            <figcaption>{sample}</figcaption></figure>
        </article>)}</div>
        <div className="mp-console-demo" aria-hidden>
          {screens.map(([label],i)=><Image key={label} width={1995} height={1275}
            src={"/product/efface-"+i+".webp"} alt="" unoptimized/>)}
          <span>{sample}</span>
        </div>
      </div>
    </div>
    <dialog className="mp-zoom" ref={dialog} aria-labelledby="console-preview">
      <header><h3 id="console-preview">{screens[zoom??0]?.[0]} · {sample}</h3>
        <button type="button" aria-label={t("닫기","Close","关闭","閉じる")} onClick={()=>dialog.current?.close()}><X/></button></header>
      {zoom!==undefined && <div tabIndex={0} role="region" aria-label={expand}>
        <Image src={"/product/efface-"+zoom+".webp"} width={1995} height={1275} alt={screens[zoom]?.[0]??sample} unoptimized/>
      </div>}
    </dialog>
  </section>;
}
