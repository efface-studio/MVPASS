import type { Device } from "@/lib/types";

export type Command = "issue" | "revoke" | "block" | "resume" | "wipe" | "reissue" | "integrity" | "account" | "replace";
export const purposes: Record<Device["purpose"], string> = { attendance:"출석 체크",reservation:"예약 확인",access:"출입 통제" };
export const commands: Record<Command,string> = {account:"키오스크 계정 설정",replace:"기기 교체",issue:"관리자 키 발급",revoke:"관리자 키 회수",block:"사용 중지",resume:"사용 재개",wipe:"원격 데이터 폐기",reissue:"연결 정보 재발급",integrity:"무결성 승인"};

export const devicePlatforms: Record<Device["platform"],string> = {
  android:"Android", ipados:"iPadOS (iPad)", ios:"iOS (iPhone)", windows:"Windows",
};
