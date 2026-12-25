"use client";

import { useEffect, useRef } from "react";
import { words, type Language } from "@/lib/publicLocale";
import { ramp } from "./useScrollScene";

export function DeskFilm({lang}: {lang:Language}) {
  const t=words(lang);
  const host=useRef<HTMLElement>(null);
  useEffect(()=>{
    const root=host.current;
    const movie=root?.querySelector("video");
    if(!root || !movie) return;
    const reduce=matchMedia("(prefers-reduced-motion: reduce)");
    const portrait=matchMedia("(max-aspect-ratio:1/1)");
    let raf=0, visible=false, target=0;
    function seek(){
      if (!movie || movie.seeking || movie.readyState<1 || !Number.isFinite(movie.duration)) return;
      const time=(movie.duration-1/30)*target;
      if (Math.abs(movie.currentTime-time)>.012) movie.currentTime=time;
    }
    const draw=()=>{
      raf=0;
      if (!visible || reduce.matches) return;
      const rect=root.getBoundingClientRect();
      const distance=rect.height-(movie.closest(".mp-film")?.clientHeight ?? innerHeight);
      const p=Math.max(0,Math.min(1,-rect.top/Math.max(1,distance)));
      const reveal=ramp(p,0,.18)*(1-ramp(p,.91,1));
      target=ramp(p,.145,.93);
      root.style.setProperty("--open",reveal.toFixed(4));
      root.style.setProperty("--front",String(ramp(p,.13,.19)*(1-ramp(target,.32,.46))));
      root.style.setProperty("--back",String(ramp(target,.70,.80)*(1-ramp(p,.92,1))));
      root.style.setProperty("--sync",String(ramp(target,.42,.47)*(1-ramp(target,.58,.65))));
      root.style.setProperty("--aim",String(Math.sin(Math.PI*ramp(target,.31,.79))));
      seek();
    };
    const schedule=()=>{ if (!raf && visible) raf=requestAnimationFrame(draw); };
    // Static edge responses can lack byte ranges. A local URL gives the decoder
    // random access in both directions after a single request for the chosen cut.
    let active = "", url = "";
    let request: AbortController | undefined;
    const release = () => {
      request?.abort();
      if (url) {
        movie.removeAttribute("src");
        movie.load();
        URL.revokeObjectURL(url);
      }
      url = active = "";
    };
    const load = async (src: string, signal: AbortSignal) => {
      try {
        const response = await fetch(src, { signal });
        if (!response.ok) throw new Error("Film unavailable");
        const data = await response.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(data);
        movie.src = url;
        movie.load();
      } catch {
        // Keep the poster and let a subsequent visit retry the download.
        if (!signal.aborted) active = "";
      }
    };
    const check=()=>{
      const poster = portrait.matches ? "/product/portrait.webp" : "/product/desk.webp";
      if ((visible || reduce.matches) && movie.getAttribute("poster") !== poster) movie.poster = poster;
      if (reduce.matches) {
        release();
        root.removeAttribute("style");
        return;
      }
      const src = portrait.matches ? "/product/portrait-960.mp4" :
        innerWidth<=960 ? "/product/desk-960.mp4" : "/product/desk-1920.mp4";
      if (visible && active !== src) {
        release();
        active = src;
        request = new AbortController();
        void load(src, request.signal);
      }
      schedule();
    };
    const observer=new IntersectionObserver(entries=>{
      visible=entries.some(entry=>entry.isIntersecting);
      check();
    },{rootMargin:"650px 0px"});
    observer.observe(root);
    movie.addEventListener("loadedmetadata",schedule);
    movie.addEventListener("seeked",seek);
    portrait.addEventListener("change",check);
    reduce.addEventListener("change",check);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",schedule);
    return ()=>{
      observer.disconnect();
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",schedule);
      portrait.removeEventListener("change",check);
      reduce.removeEventListener("change",check);
      movie.removeEventListener("loadedmetadata",schedule);
      movie.removeEventListener("seeked",seek);
      cancelAnimationFrame(raf);
      release();
    };
  },[]);
  return <section id="desk" ref={host} className="mp-desk" aria-labelledby="desk-title">
    <div>
      <h2 id="desk-title">{t("키오스크에서 관리자 화면까지","From kiosk to dashboard","从终端到管理页面","端末から管理画面へ")}</h2>
      <div className="mp-film">
        <video muted playsInline preload="auto" aria-hidden="true"/>
        <div className="mp-frame">
          <div><span>{t("현장 키오스크","Kiosk","自助终端","キオスク")}</span>
            <h3>{t("로비에서 출석하면","Check in at the door","在大厅签到","ロビーで受付")}</h3>
            <p>{t("얼굴인식, QR, 회원 로그인 중 편한 방법을 고르세요.","Use your face, a QR code or your member ID.","可选择人脸识别、二维码或会员账号。","顔認証、QR、会員ログインから選べます。")}</p></div>
          <div className="mp-sync-caption">
            <span>{t("예시 기록","Sample record","示例记录","記録例")}</span>
            <h3>{t("홍길동 · 13:10:41","Hong · 13:10:41","洪吉童 · 13:10:41","洪吉童 · 13:10:41")}</h3>
            <p>{t("1층 로비에서 확인한 출석이 관리자 화면에 반영돼요.","The lobby check-in appears in the attendance log.","大厅签到同步至管理页面。","ロビーでの受付が管理画面に反映されます。")}</p>
          </div>
          <div><span>{t("이페이스 · 관리자 화면 예시","efface · Admin example","efface · 管理示例","efface · 管理画面例")}</span>
            <h3>{t("기록은 한곳에","One shared record","统一管理记录","記録をひとつに")}</h3>
            <p>{t("방금 출석한 홍길동님의 이름과 시각이 관리자의 기록 맨 위에 표시돼요.","Hong’s name and check-in time appear at the top of the attendance log.","洪吉童的姓名和签到时间显示在列表顶部。","洪吉童さんの名前と時刻が記録の先頭に表示されます。")}</p></div>
        </div>
      </div>
    </div>
  </section>;
}
