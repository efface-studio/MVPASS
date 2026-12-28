import { words, type Language } from "../lib/publicLocale";

export type Context = "page" | "tenant" | "signIn" | "member";

type Notice = {
  title: string;
  detail: string;
  retry?: boolean;
};

export function notice(status: number, context: Context, lang: Language): Notice {
  const t = words(lang);
  if (context === "tenant") return {
    title: "기관을 찾을 수 없어요",
    detail: "기관 주소가 바뀌었거나 지금은 사용할 수 없어요. 안내받은 주소의 앞부분을 다시 입력해 주세요.",
  };
  if (context === "signIn") return {
    title: t("로그인을 다시 시작해 주세요", "Please sign in again", "请重新登录", "もう一度ログインしてください"),
    detail: t("로그인 요청을 확인할 수 없어요. 이용하는 기관의 회원 페이지에서 다시 로그인해 주세요.",
      "This sign-in link is no longer valid. Start again on your organization’s member page.",
      "此登录请求已失效。请从所在机构的会员页面重新登录。", "ログイン情報を確認できません。ご利用の施設の会員ページからやり直してください。"),
  };
  if (context === "member") return {
    title: "화면을 불러오지 못했어요",
    detail: "연결을 확인하고 다시 불러와 주세요. 신청서를 제출했다면 신청 내역을 먼저 확인해 주세요.",
    retry: true,
  };
  switch (status) {
    case 401:
      return {
        title: t("로그인이 필요해요", "Please sign in", "请先登录", "ログインが必要です"),
        detail: t("로그인 시간이 지났거나 아직 로그인하지 않았어요. 홈에서 다시 로그인해 주세요.",
          "Sign in from the home page to continue.", "请返回首页登录后再试。", "ホームからログインして、もう一度お試しください。"),
      };
    case 403: case 451:
      return {
        title: t("접근할 수 없는 페이지예요", "Access is restricted", "无法访问此页面", "このページにはアクセスできません"),
        detail: t("이 페이지를 열 권한이 없어요. 이용 중인 계정을 확인하거나 담당자에게 문의해 주세요.",
          "Check your account or ask your administrator for access.", "请检查当前账号或联系管理员。", "ご利用のアカウントを確認するか、管理者にお問い合わせください。"),
      };
    case 404:
      return {
        title: t("페이지를 찾을 수 없어요", "Page not found", "找不到此页面", "ページが見つかりません"),
        detail: t("입력한 주소가 정확한지 확인해 주세요. 페이지가 이동했거나 삭제됐을 수 있어요.",
          "Check the address. This page may have moved or been removed.",
          "请检查网址是否正确。页面可能已移动或删除。", "アドレスをご確認ください。ページが移動または削除された可能性があります。"),
      };
    case 405: case 406: case 415: case 501: case 505:
      return {
        title: t("지원하지 않는 요청이에요", "Unsupported request", "不支持此请求", "この操作には対応していません"),
        detail: t("이 방식으로는 페이지를 열 수 없어요. 홈에서 원하는 메뉴를 다시 선택해 주세요.",
          "Return home and open the page from the menu.", "请返回首页，从菜单中重新选择。", "ホームに戻り、メニューからもう一度お選びください。"),
      };
    case 408: case 504:
      return {
        title: t("응답이 늦어지고 있어요", "The request timed out", "请求超时", "応答に時間がかかっています"),
        detail: t("연결에 시간이 오래 걸려요. 인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.",
          "Check your connection and try again in a moment.", "请检查网络连接，稍后再试。", "通信環境を確認し、少し待ってからお試しください。"),
        retry: true,
      };
    case 409: case 412: case 428:
      return {
        title: t("내용이 변경됐어요", "This information has changed", "内容已更改", "情報が更新されました"),
        detail: t("다른 곳에서 먼저 수정한 내용이 있어요. 새로고침한 뒤 최신 내용을 확인해 주세요.",
          "Refresh the page to see the latest version.", "请刷新页面查看最新内容。", "ページを再読み込みして最新の内容をご確認ください。"),
        retry: true,
      };
    case 410:
      return {
        title: t("사용이 끝난 링크예요", "This link has expired", "链接已失效", "リンクの有効期限が切れました"),
        detail: t("페이지가 삭제됐거나 링크의 유효기간이 지났어요. 전달받은 주소가 최신인지 확인해 주세요.",
          "This page is no longer available. Ask for a new link.", "此页面已不可用，请获取新链接。", "このページは利用できません。新しいリンクをご確認ください。"),
      };
    case 413: case 414: case 431:
      return {
        title: t("요청이 너무 커요", "Request too large", "超出请求大小限制", "リクエストが大きすぎます"),
        detail: t("주소가 너무 길거나 데이터가 허용 범위를 넘었어요. 입력한 내용을 줄여 다시 시도해 주세요.",
          "Shorten the address or reduce the size of your request.", "请缩短网址或减小数据量后再试。", "アドレスを短くするか、データ量を減らしてお試しください。"),
      };
    case 429:
      return {
        title: t("잠시만 기다려 주세요", "Too many requests", "请求过于频繁", "しばらくお待ちください"),
        detail: t("짧은 시간에 요청이 많이 들어왔어요. 잠시 후 다시 시도해 주세요.",
          "Please wait a little before trying again.", "请稍后再试。", "リクエストが集中しています。時間をおいてお試しください。"),
        retry: true,
      };
    case 502: case 503: case 521: case 522: case 523: case 524: case 530:
      return {
        title: t("지금은 연결이 어려워요", "Temporarily unavailable", "服务暂时不可用", "一時的に接続できません"),
        detail: t("서비스에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.",
          "We can’t reach the service right now. Please try again shortly.", "暂时无法连接到服务，请稍后再试。", "サービスに接続できません。少し待ってからお試しください。"),
        retry: true,
      };
    default:
      if (status >= 500) return {
        title: t("일시적인 오류가 생겼어요", "Something went wrong", "服务出现异常", "エラーが発生しました"),
        detail: t("화면을 불러오는 중에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.",
          "We couldn’t load the page. Please try again in a moment.", "页面加载失败，请稍后再试。", "ページを読み込めませんでした。少し待ってからお試しください。"),
        retry: true,
      };
      return {
        title: t("요청을 확인해 주세요", "Invalid request", "请求无效", "リクエストをご確認ください"),
        detail: t("주소나 입력한 정보가 올바르지 않아요. 빠진 부분이 없는지 확인해 주세요.",
          "Check that the link is complete and your information is correct.", "请检查链接是否完整，填写的信息是否正确。", "アドレスや入力した情報に誤りがないかご確認ください。"),
      };
  }
}
