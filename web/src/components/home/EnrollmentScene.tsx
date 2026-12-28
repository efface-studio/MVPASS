"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { Info, X } from "lucide-react";
import { useScrollFilm } from "./useScrollFilm";

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("모의 얼굴 일치율 측정 방법", "How we measured simulated matches", "模拟人脸匹配率的测量方法", "模擬顔照合の一致率の測定方法");
  const scene = useRef<HTMLElement>(null);
  useScrollFilm(scene, "enroll");
  const method = useRef<HTMLDialogElement>(null);
  return <section className="mp-enrollment" id="kiosk" aria-labelledby="kiosk-title" ref={scene} data-track>
    <div className="mp-register" data-take>
      <div className="mp-frame mp-kiosk grid items-center">
        <div className="mp-enroll-film" aria-hidden="true">
          <video muted playsInline preload="none"/>
          <div className="mp-scan-caption">
            <span>{t("눈·코·입 위치 확인","Locating facial landmarks","定位五官","目・鼻・口の位置を確認")}</span>
            <span>{t("얼굴 깊이 확인","Checking facial depth","检测面部深度","顔の奥行きを確認")}</span>
            <span>{t("여러 각도에서 특징 추출","Capturing multiple angles","提取多角度特征","複数の角度から特徴を抽出")}</span>
            <span>{t("얼굴 등록 완료","Face enrolled","面部注册完成","顔登録完了")}</span>
          </div>
        </div>
        <div className="mp-in-person">
          <h2 id="kiosk-title">{lang==="ko" ? <>처음 한 번만 <br/>등록해 두세요.</> : t("", "Enroll once.", "仅需注册一次。", "初回だけ顔を登録。")}</h2>
          <p>{t("고개를 천천히 돌려 주세요. 눈·코·입의 위치를 여러 각도에서 확인해 얼굴 특징을 추출해요.", "Turn slowly as the device maps your eyes, nose and mouth from different angles.", "缓慢转动头部，设备会从多个角度定位眼、鼻和嘴，提取面部特征。", "ゆっくり顔を動かすと、さまざまな角度から目・鼻・口の位置を確認して顔の特徴を抽出します。")}</p>
          <p>{t("깊이 센서를 지원하는 기기에서는 얼굴의 입체감도 확인해요.", "Devices with a supported depth sensor also check facial depth.", "支持深度传感器的设备还会检测面部的立体结构。", "対応する深度センサーを搭載した端末では、顔の奥行きも確認します。")}</p>
          <div className="mp-match-rate">
            <span>{t("모의 얼굴 일치율", "Simulated face match rate", "模拟人脸匹配率", "模擬顔照合の一致率")} <strong>99.8%</strong></span>
            <button type="button" aria-label={methodTitle} aria-haspopup="dialog"
              onClick={() => method.current?.showModal()}><Info size={17} aria-hidden/></button>
            <small>{t("합성 깊이 사용 · 2초 내 419/420회 일치", "Synthetic depth · 419/420 matches within 2 seconds", "合成深度数据 · 420 次中有 419 次在 2 秒内匹配", "合成深度データを使用・420回中419回が2秒以内に一致")}</small>
          </div>
          <a href="#privacy">{t("얼굴 정보는 어디에 보관하나요?", "Where is facial data stored?", "人脸信息保存在哪里？", "顔情報の保存先は？")}</a>
        </div>
      </div>
    </div>
    <dialog ref={method} className="mp-match-rate-method" aria-labelledby="mp-method-heading">
      <header>
        <h3 id="mp-method-heading">{methodTitle}</h3>
        <button type="button" aria-label={t("닫기", "Close", "关闭", "閉じる")} onClick={() => method.current?.close()}><X size={21}/></button>
      </header>
      <p>{t(
        "같은 얼굴의 크기와 위치를 바꾸고 좌우로 반전한 영상에 합성 깊이 정보를 더해 Mac에서 시험했어요. 420회 중 419회가 영상 시작 후 2초 안에 등록된 얼굴과 일치했어요.",
        "On a Mac, we varied the size, position and orientation of the same face in video with synthetic depth. It matched the enrolled face within 2 seconds of playback in 419 of 420 trials.",
        "在 Mac 上，我们对同一张脸改变大小、位置并左右翻转，生成带合成深度数据的视频。420 次测试中有 419 次在播放开始后 2 秒内与已注册的人脸匹配。",
        "同じ顔の大きさや位置、左右反転の有無を変え、合成した深度データを加えた映像を Mac でテストしました。420回中419回、再生開始から2秒以内に登録した顔と一致しました。"
      )}</p>
      <p>{t(
        "실제 이용자의 인증 성공률과 다른 사람을 잘못 인증할 확률은 이 시험으로 알 수 없어요.",
        "This test does not measure real-world authentication success or false acceptance of other people.",
        "本测试无法衡量真实用户的验证成功率或将他人错误识别为本人的概率。",
        "このテストでは、実際の利用者の認証成功率や他人を誤って本人と判定する確率は分かりません。"
      )}</p>
    </dialog>
  </section>;
}
