"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { Info, X } from "lucide-react";
import { useScrollFilm } from "./useScrollFilm";

// Android C4a, single-subject scale replay. Keep undecided trials in both denominators.
const member = {correct: 4010, total: 4032};
const outsider = {correct: 21225, total: 21240};
const correct = member.correct + outsider.correct;
const trials = member.total + outsider.total;
const percent = ({correct, total}: typeof member) => (100 * correct / total).toFixed(2) + "%";
const success = percent({correct, total: trials});
const count = (value: number) => value.toLocaleString("en-US");

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("얼굴 대조 테스트 결과", "Face comparison test results", "人脸比对测试结果", "顔照合テストの結果");
  const scope = t(
    "보급형 갤럭시 태블릿을 가정한 3D 합성 얼굴 대조",
    "3D face simulation for an entry-level Galaxy tablet",
    "模拟入门级 Galaxy 平板电脑的 3D 合成人脸比对",
    "エントリー向けGalaxyタブレットを想定した3D合成顔の照合"
  );
  const runs = count(trials);
  const rateLabel = t("성공률", "success rate", "成功率", "成功率");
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
            <span>{t(`${runs}건 테스트 결과`, `${runs} tests`, `${runs} 次测试`, `${runs}件のテスト結果`)}</span>{" "}
            <span className="mp-rate-value">
              <strong>{success}</strong> {rateLabel}
              <button type="button" aria-label={methodTitle} aria-haspopup="dialog"
                onClick={() => method.current?.showModal()}><Info size={17} aria-hidden/></button>
            </span>
            <small>{scope}<br/>{t(
              "본인 일치와 명단 밖 얼굴 거부를 합산한 결과",
              "Includes both correct matches and correct rejections",
              "合并统计正确匹配和正确拒绝",
              "本人の一致と名簿外の正しい拒否を合算"
            )}</small>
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
        "보급형 갤럭시 태블릿을 가정해 Android 에뮬레이터에서 시험했어요. 본인을 맞히거나 명단에 없는 얼굴을 거부하면 성공으로 셌어요.",
        "We simulated an entry-level Galaxy tablet on an Android emulator. A correct match or a correct rejection of someone outside the list counted as a success.",
        "我们在 Android 模拟器中模拟了入门级 Galaxy 平板电脑的使用条件。正确匹配本人或正确拒绝名单外的人脸均计为成功。",
        "エントリー向けGalaxyタブレットを想定し、Androidエミュレータでテストしました。本人の一致と名簿にない顔の正しい拒否を成功としています。"
      )}</p>
      <dl className="mp-rate-counts">
        <div><dt>{t("본인 일치", "Correct matches", "本人匹配正确", "本人と一致")}</dt>
          <dd>{count(member.correct)} / {count(member.total)} <span>{percent(member)}</span></dd></div>
        <div><dt>{t("명단 밖 얼굴 거부", "Correct rejections", "正确拒绝名单外人脸", "名簿外の顔を拒否")}</dt>
          <dd>{count(outsider.correct)} / {count(outsider.total)} <span>{percent(outsider)}</span></dd></div>
        <div><dt>{t("전체 성공", "Total correct", "成功总数", "成功合計")}</dt>
          <dd>{count(correct)} / {runs} <strong>{success}</strong></dd></div>
      </dl>
      <p>{t(
        "판단을 보류한 37건은 성공에서 제외했어요. 이 시험에서 다른 사람을 선택한 경우는 0건이었어요.",
        "All 37 undecided results counted as failures. This test had no incorrect identity selections.",
        "37 次未能判断均计为失败。本次测试中误选他人为 0 次。",
        "判定を保留した37件は失敗に含めました。このテストで別人を選んだ例は0件でした。"
      )}</p>
      <p>{t(
        "3D 합성 얼굴 18개를 일반·안경·역광·저조도 조건에서 한 명씩 대조했어요. HD·FHD·FHD 광각으로 1.1m 거리를 재현한 216개 장면을 117개 명단 구성과 각각 비교했어요.",
        "We tested 18 synthetic 3D faces, one at a time, under standard, glasses, backlit and low-light conditions. Each of 216 scenes at 1.1 m across HD, FHD and wide-angle FHD was compared with 117 list configurations.",
        "18 张 3D 合成人脸分别在常规、佩戴眼镜、逆光和弱光下单人测试。模拟距离为 1.1 米，采用 HD、FHD 和 FHD 广角，共 216 个场景，每个场景与 117 种名单组合进行比对。",
        "3D合成顔18人分を通常・眼鏡・逆光・暗所の条件で1人ずつ照合しました。距離1.1mでHD・FHD・広角FHDを再現した216の場面を、それぞれ117通りの名簿と比較しました。"
      )}</p>
      <p className="mp-rate-limit">{t(
        "개발 버전의 단일 인물 대조 결과예요. 실제 갤럭시 태블릿에서의 얼굴 등록, 여러 사람이 겹치는 상황, 위변조 검사와 출석 인증은 측정 범위에 포함되지 않아요.",
        "This is a single-person comparison test of a development build. It excludes physical device testing, enrollment, overlapping faces, spoof detection and attendance verification.",
        "这是开发版本的单人比对结果，不包括真机测试、人脸注册、多人重叠、防伪检测和考勤认证。",
        "開発版での単独人物の照合結果です。実機での測定、顔登録、複数人の重なり、なりすまし検知、出席認証は対象外です。"
      )}</p>
    </dialog>
  </section>;
}
