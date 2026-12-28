"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { Info, X } from "lucide-react";
import { useScrollFilm } from "./useScrollFilm";

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("모의 얼굴 일치율 측정 방법", "How we measured simulated matches", "模拟人脸匹配率的测量方法", "模擬顔照合の一致率の測定方法");
  const overview = t("처음 한 번만\n등록해 두세요.", "Enroll once.", "仅需注册一次。", "初回だけ顔を登録。");
  const steps = [
    {
      id: "start",
      title: overview,
      text: t("본인 확인과 동의를 마친 뒤 키오스크에서 ‘카메라 시작’을 눌러 주세요.",
        "After you confirm your identity and give consent, tap “Start camera” on the kiosk.",
        "完成身份验证并同意使用人脸信息后，在自助终端上点击“启动相机”。",
        "本人確認と同意を済ませたら、端末で「カメラを起動」をタップします。"),
    },
    {
      id: "front",
      title: t("카메라를\n바라봐 주세요.", "Look at the camera.", "请看向摄像头。", "カメラを\nご覧ください。"),
      text: t("얼굴이 화면에 보이면 눈과 코, 입의 위치를 자동으로 찾아요.",
        "The camera locates your eyes, nose and mouth as soon as your face is in view.",
        "面部进入画面后，系统会自动定位眼睛、鼻子和嘴巴。", "顔が映ると、目・鼻・口の位置を自動で捉えます。"),
    },
    {
      id: "depth",
      title: t("얼굴의 깊이도\n확인해요.", "Checking facial depth.", "检测面部深度。", "顔の奥行きも\n確認します。"),
      text: t("깊이 센서를 지원하는 기기에서는 코와 양쪽 볼의 높이 차이로 얼굴의 입체감을 확인해요.",
        "On supported devices, a depth sensor measures the difference in depth between your nose and cheeks.",
        "在支持深度传感器的设备上，系统会测量鼻子与两颊之间的深度差。",
        "深度センサー対応の端末では、鼻と両頬の高さの差から顔の立体感を確認します。"),
    },
    {
      id: "turn",
      title: t("고개를 천천히\n돌려 주세요.", "Turn your head slowly.", "请缓慢转动头部。", "ゆっくり顔を\n動かしてください。"),
      text: t("정면과 양옆에서 보이는 얼굴 특징을 모아 등록해요.",
        "The kiosk captures facial features from the front and both sides.",
        "系统会采集并登记正面和左右两侧的面部特征。", "正面と左右から顔の特徴を捉えて登録します。"),
    },
    {
      id: "done",
      title: t("다음부터는\n얼굴로 출석해요.", "You’re all set.", "注册完成。", "登録が完了しました。"),
      text: t("‘얼굴 인증’을 누르고 카메라를 바라보면 출석이 기록돼요.",
        "Next time, tap “Face verification” and look at the camera to check in.",
        "下次点击“人脸认证”并看向摄像头，即可签到。", "次回からは「顔認証」をタップし、カメラを見ると出席を記録できます。"),
    },
    {
      id: "still",
      title: overview,
      text: t("고개를 천천히 돌리면 여러 각도에서 얼굴 특징을 추출해요. 깊이 센서가 있는 기기에서는 입체감도 확인해요.",
        "Turn slowly to capture your face from several angles. Supported devices also check facial depth.",
        "缓慢转动头部，设备会从多个角度提取面部特征。支持深度传感器的设备还会检测面部深度。",
        "ゆっくり顔を動かすと、さまざまな角度から顔の特徴を抽出します。対応する端末では奥行きも確認します。"),
    },
  ];
  const scene = useRef<HTMLElement>(null);
  useScrollFilm(scene, "enroll");
  const method = useRef<HTMLDialogElement>(null);
  return <section className="mp-enrollment" id="kiosk" aria-labelledby="kiosk-title" ref={scene} data-track>
    <div className="mp-register" data-take>
      <div className="mp-scan-light" aria-hidden="true"/>
      <div className="mp-frame mp-kiosk grid items-center">
        <div className="mp-enroll-film" aria-hidden="true">
          <video muted playsInline preload="none"/>
          <div className="mp-scan-caption">
            <span data-shot="approach">{t("얼굴 등록 준비","Ready to enroll","准备注册人脸","顔登録の準備")}</span>
            <span data-shot="tap">{t("‘카메라 시작’ 누르기","Tap “Start camera”","点击“启动相机”","「カメラを起動」をタップ")}</span>
            <span data-shot="lens">{t("카메라를 바라봐 주세요","Look at the camera","请看向摄像头","カメラをご覧ください")}</span>
            <span data-shot="landmarks">{t("눈·코·입 위치 확인","Locating facial landmarks","定位五官","目・鼻・口の位置を確認")}</span>
            <span data-shot="depth">{t("얼굴 깊이 확인","Checking facial depth","检测面部深度","顔の奥行きを確認")}</span>
            <span data-shot="angles">{t("여러 각도에서 특징 추출","Capturing multiple angles","提取多角度特征","複数の角度から特徴を抽出")}</span>
            <span data-shot="complete">{t("얼굴 등록 완료","Face enrolled","面部注册完成","顔登録完了")}</span>
            <div className="mp-scan-progress"><i/></div>
          </div>
        </div>
        <div className="mp-in-person">
          <h2 id="kiosk-title">
            {steps.map(({id,title}) => <span key={id} data-for-step={id}>{title}</span>)}
          </h2>
          <p>{steps.map(({id,text}) => <span key={id} data-for-step={id}>{text}</span>)}</p>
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
