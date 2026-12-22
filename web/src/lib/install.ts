import type { Branding } from "./branding";

export const platforms = ["android", "ios", "windows"] as const;
export type Platform = typeof platforms[number];

export const kioskSystems = {
  android: "Android 10 이상 · 64비트",
  ios: "iOS·iPadOS 16 이상",
  windows: "Windows 10 버전 2004 이상 · x64",
} satisfies Record<Platform, string>;

export const installs = {
  android: {
    name: "Android",
    supported: kioskSystems.android + " · 하드웨어 지원 Keystore",
    unavailable: "서명된 Android 앱이 준비되면 링크를 발급할 수 있습니다.",
    note: "APK를 내려받은 뒤 이 기기에서 파일을 열어 설치하세요. 기관에서 설치를 제한하는 경우 담당자에게 문의하세요.",
  },
  ios: {
    name: "iOS·iPadOS",
    supported: kioskSystems.ios + " · Secure Enclave · 사전 등록 기기",
    unavailable: "이 기관에 등록된 기기용 Ad Hoc 서명 파일이 필요합니다. 기기 등록은 서비스 운영자에게 요청하세요.",
    note: "사전에 등록한 iPhone 또는 iPad의 Safari에서 여세요. 등록되지 않은 기기에는 설치할 수 없습니다.",
  },
  windows: {
    name: "Windows",
    supported: kioskSystems.windows,
    unavailable: "Windows 설치 파일이 준비되면 링크를 발급할 수 있습니다.",
    note: "기관의 설치 정책을 확인한 뒤 ZIP 압축을 풀고 MVPASS.exe를 실행하세요. QR 출석, 로그인, 현장 접수를 지원합니다.",
  },
} satisfies Record<Platform, { name:string; supported:string; unavailable:string; note:string }>;

export interface AppPackage {
  name:string;
  platform:Platform;
  version:string;
  build:number;
  sha256:string;
  certificate:string|null;
  size:number;
  valid_until:number|null;
}

export function packageSize(file: AppPackage) {
  return (file.size/1024/1024).toFixed(1)+" MB";
}

interface LinkInfo {
  id:string;
  platform:Platform;
  expires:number;
}

export interface IssuedLink extends LinkInfo {
  now:number;
  url:string;
  matrix:string[];
}

export interface DownloadCenter {
  now:number;
  packages:Record<Platform, AppPackage | null>;
  links:(LinkInfo & { created:number; issuer:string; downloads:number; site_name:string|null })[];
}

export interface DownloadPermit {
  organization:string;
  branding?:Branding;
  now:number;
  expires:number;
  package:AppPackage;
  download:string;
  manifest:string|null;
}
