import Image from "next/image";
import { Globe } from "lucide-react";

export const slogan = <span className="mp-slogan">두 손 가볍게. <span lang="en">Just show up.</span></span>;

export function SiteFooter({ home = "" }: { home?: string }) {
  return <footer className="mp-footer">
    <div className="mp-frame">
      <a className="mp-footer-brand" href={home + "#start"} aria-label="MovePass 홈으로">
        <Image src="/mvpass.svg" width={196} height={31} alt="MVPASS" unoptimized/>
      </a>
      {slogan}
      <address>
        <dl>
          <div><dt>상호</dt><dd>이페이스 (efface)</dd></div>
          <div><dt>대표자</dt><dd>서지완</dd></div>
          <div><dt>주소</dt><dd>서울특별시 구로구 디지털로32가길 96</dd></div>
          <div><dt>사업자등록번호</dt><dd>245-08-03396</dd></div>
          <div><dt>문의</dt><dd><a href="mailto:contact@efface.dev">contact@efface.dev</a></dd></div>
        </dl>
      </address>
      <small>Copyright © 이페이스 (efface). All rights reserved.</small>
      <div className="mp-footer-bottom">
        <div className="mp-footer-links">
          <a href={home + "#overview"}>서비스 소개</a>
          <a href={home + "#tablets"}>키오스크 권장 사양</a>
          <a href={home + "#applications"}>대관·행사·대여</a>
          <a href={home + "#console"}>관리자 기능</a>
          <a href={home + "#attendance"}>출석 방법</a>
          <a href={home + "#privacy"}>얼굴 정보 처리 안내</a>
          <a href="/guide">도입 가이드</a>
          <a href="/pricing">가격 안내</a>
          <a href={home + "#faq"}>자주 묻는 질문</a>
          <a href="/admin">관리자 로그인</a>
        </div>
        <div className="mp-footer-contact">
          <a href="mailto:contact@efface.dev?subject=MovePass%20제휴%20문의">제휴 문의</a>
          <span><Globe size={15} strokeWidth={1.65} aria-hidden="true"/>한국어</span>
        </div>
      </div>
    </div>
  </footer>;
}
