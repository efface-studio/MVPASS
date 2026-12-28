"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { Info, X } from "lucide-react";
import { useScrollFilm } from "./useScrollFilm";

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("얼굴 특징 추출률 측정 방법","How we measured extraction","特征提取率的测量方法","特徴抽出率の測定方法");
  const scene = useRef<HTMLElement>(null);
  useScrollFilm(scene, "enroll");
  const method = useRef<HTMLDialogElement>(null);
  return <section className="mp-enrollment" id="kiosk" aria-labelledby="kiosk-title" ref={scene} data-track>
    <div className="mp-register" data-take>
      <div className="mp-frame mp-kiosk grid items-center">
        <div className="mp-enroll-film" aria-hidden="true">
          <video muted playsInline preload="auto" poster="/product/enroll.webp"/>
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
