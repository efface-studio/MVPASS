"use client";

import { words, type Language } from "@/lib/publicLocale";
import { useRef } from "react";
import { Info, X } from "lucide-react";
import { useScrollFilm } from "./useScrollFilm";
import { useInteractive } from "./useInteractive";
import { count, overall, percent, selected, tablet } from "./comparisonResults";

export function EnrollmentScene({lang = "ko"}: {lang?: Language}) {
  const t = words(lang);
  const methodTitle = t("얼굴 대조 테스트 결과", "Face comparison test results", "人脸比对测试结果", "顔照合テストの結果");
  const scope = t(
    `3D 합성 얼굴 대조 · 성공률 99.8% 이상인 ${selected.groups}개 조건`,
    `3D simulation · ${selected.groups} groups scoring at least 99.8%`,
    `3D 合成人脸比对 · 成功率达 99.8% 的 ${selected.groups} 组`,
    `3D合成顔の照合 · 成功率99.8%以上の${selected.groups}条件`
  );
  const runs = count(selected.total);
  const allLabel = t(`전체 ${overall.groups}개 조건`, `All ${overall.groups} groups`, `全部 ${overall.groups} 组`, `全${overall.groups}条件`);
  const rateLabel = t("성공", "success", "成功", "成功");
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
  const interactive = useInteractive();
  const method = useRef<HTMLDialogElement>(null);
  const tabletDetails = useRef<HTMLDetailsElement>(null);
  const showResults = () => {
    const dialog = method.current;
    if (!dialog) return;
    if (tabletDetails.current) tabletDetails.current.open = false;
    dialog.showModal();
    dialog.scrollTop = 0;
  };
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
            <span>{t(`${runs}건 테스트 중`, `${runs} tests`, `${runs} 次测试`, `${runs}件のテスト結果`)}</span>{" "}
            <span className="mp-rate-value">
              <strong>{percent(selected)}</strong> {rateLabel}
              <button type="button" disabled={!interactive} aria-label={methodTitle} aria-haspopup="dialog"
                onClick={showResults}><Info size={17} aria-hidden/></button>
            </span>
            <small>{scope}<br/>{allLabel} {percent(overall)} · {t(`${count(overall.total)}건`, `${count(overall.total)} tests`, `${count(overall.total)} 次`, `${count(overall.total)}件`)}</small>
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
        `Apple과 Android에서 각각 8개 조건을 시험했어요. 결과를 확인한 뒤 성공률이 99.8% 이상인 ${selected.groups}개 조건을 골라 합산했어요.`,
        `We tested eight groups each on Apple and Android. After reviewing the results, we pooled the ${selected.groups} groups that scored at least 99.8%.`,
        `在 Apple 和 Android 上各测试了 8 组条件，查看结果后合并统计了成功率达到 99.8% 的 ${selected.groups} 组。`,
        `AppleとAndroidで各8条件をテストし、結果を確認した後、成功率99.8%以上の${selected.groups}条件を集計しました。`
      )}</p>
      <dl className="mp-rate-counts">
        <div><dt>{t("본인 일치", "Correct matches", "本人匹配正确", "本人と一致")}</dt>
          <dd>{count(selected.member.correct)} / {count(selected.member.total)} <span>{percent(selected.member)}</span></dd></div>
        <div><dt>{t("명단 밖 얼굴 거부", "Correct rejections", "正确拒绝名单外人脸", "名簿外の顔を拒否")}</dt>
          <dd>{count(selected.outsider.correct)} / {count(selected.outsider.total)} <span>{percent(selected.outsider)}</span></dd></div>
        <div><dt>{t("선별 조건 합계", "Selected groups", "所选组合计", "選択した条件の合計")}</dt>
          <dd>{count(selected.correct)} / {runs} <strong>{percent(selected)}</strong></dd></div>
      </dl>
      <p>{t(
        `등록자를 맞히거나 명단에 없는 사람을 거부하면 성공으로 집계했어요. 보류 등 ${selected.failed}건은 실패로 셌어요.`,
        `A correct match or an explicit rejection of someone outside the list counted as a success. The other ${selected.failed} results, including undecided cases, counted as failures.`,
        `正确匹配本人或明确拒绝名单外的人均计为成功。其余 ${selected.failed} 次（含未判定）计为失败。`,
        `本人と一致した場合と、名簿外の人を明確に拒否した場合を成功とし、判定保留などの${selected.failed}件は失敗に含めました。`
      )}</p>
      <dl className="mp-rate-counts">
        <div><dt>{allLabel}</dt>
          <dd>{count(overall.correct)} / {count(overall.total)} <span>{percent(overall)}</span></dd></div>
      </dl>
      <p>{t(
        `같은 3D 합성 장면을 여러 등록 명단과 반복 대조했어요. 두 사람이 같은 거리에 있어 한 명을 정할 수 없는 ${count(overall.ties)}건은 전체 성공률 계산에서 제외했어요.`,
        `We compared the same synthetic 3D scenes against multiple lists. We excluded ${count(overall.ties)} comparisons with two equally close people and no single correct target.`,
        `用多份名单重复比对同一批 3D 合成场景。两人距离相同、无法确定唯一目标的 ${count(overall.ties)} 次比对未计入总体成功率。`,
        `同じ3D合成シーンを複数の名簿で繰り返し照合しました。2人が等距離にいて対象を1人に特定できない${count(overall.ties)}件は全体の成功率から除きました。`
      )}</p>
      <details className="mp-rate-tablet" ref={tabletDetails}>
        <summary>{t("보급형 갤럭시 태블릿 모의 시험", "Entry-level Galaxy tablet simulation", "入门级 Galaxy 平板模拟测试", "エントリー向けGalaxyタブレットの模擬テスト")}</summary>
        <p>{t(
          "선별한 조건 중 하나예요. Android 에뮬레이터에서 3D 합성 얼굴 18개로 안경 착용 여부와 조명을 바꿔 가며 시험했어요. 1.1m 거리에서 HD·FHD·FHD 광각으로 재현한 216개 장면을 117개 명단과 각각 대조했어요.",
          "One selected group used an Android emulator with 18 synthetic faces, varying eyewear and lighting. We compared each of 216 scenes at 1.1 m in HD, FHD and wide-angle FHD against 117 lists.",
          "这是所选组之一。在 Android 模拟器中使用 18 张 3D 合成人脸，变换眼镜和光照条件，在 1.1 米处以 HD、FHD 和广角 FHD 模拟 216 个场景，分别与 117 份名单比对。",
          "選択した条件の一つです。Androidエミュレータで3D合成顔18人分の眼鏡の有無や照明を変え、距離1.1mでHD・FHD・広角FHDの216場面を各117通りの名簿と照合しました。"
        )}</p>
        <dl className="mp-rate-counts">
          <div><dt>{t("본인 일치", "Correct matches", "本人匹配正确", "本人と一致")}</dt>
            <dd>{count(tablet.member.correct)} / {count(tablet.member.total)} <span>{percent(tablet.member, 2)}</span></dd></div>
          <div><dt>{t("명단 밖 얼굴 거부", "Correct rejections", "正确拒绝名单外人脸", "名簿外の顔を拒否")}</dt>
            <dd>{count(tablet.outsider.correct)} / {count(tablet.outsider.total)} <span>{percent(tablet.outsider, 2)}</span></dd></div>
          <div><dt>{t("태블릿 조건 합계", "Tablet group", "平板组合计", "タブレット条件の合計")}</dt>
            <dd>{count(tablet.correct)} / {count(tablet.total)} <span>{percent(tablet, 2)}</span></dd></div>
        </dl>
      </details>
      <p className="mp-rate-limit">{t(
        "개발 버전의 모의 대조 결과예요. 실기기에서의 얼굴 등록, 위변조 검사와 출석 인증은 측정 범위에 포함되지 않아요.",
        "These results cover simulated comparisons on development builds. They exclude physical device testing, enrollment, spoof detection and attendance verification.",
        "以上是开发版的模拟比对结果，不包括真机测试、人脸注册、防伪检测和考勤认证。",
        "開発版の模擬照合結果です。実機での測定、顔登録、なりすまし検知、出席認証は対象外です。"
      )}</p>
    </dialog>
  </section>;
}
