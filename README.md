# MVPASS

기관별 회원과 출석, 대관, 행사 참가, 물품 대여를 관리합니다. 기관마다 웹 주소와 이용할 기능이 다릅니다. 서버와 모바일 앱의 기존 프로젝트명은 FacePass입니다.

## 기관과 키오스크 연결

1. [서비스 운영자](https://admin.mvpass.kr/)가 기관 주소, 등급과 사용 기능을 정합니다. 기관 로고와 강조색도 서비스 운영자가 설정합니다.
2. 기관 관리자는 `https://기관주소.mvpass.kr/admin`에서 사업장을 확인합니다. 회원이 `https://기관주소.mvpass.kr/`에서 가입할 수 있도록 하려면 **사용자 → 회원 웹 관리 → 회원 웹 설정**에서 가입 신청을 켜세요.
3. 기관 관리자의 **키오스크 → 앱 다운로드**에서 설치 링크를 발급합니다. 설치 후에는 **단말 등록**에서 발급한 일회용 연결 정보로 해당 사업장에 연결합니다.
4. 승인된 회원의 접속과 이용 권한을 확인한 뒤 [회원 아이디로 출석](docs/terminal-login.md)하거나 회원 웹에서 생성한 QR 코드를 키오스크에 보여 줍니다.

| 운영체제 | 설치 전 확인할 사항 |
| --- | --- |
| Android | Android 10 이상, 64비트와 하드웨어 기반 키 저장소가 필요합니다. |
| iPhone·iPad | iOS·iPadOS 16 이상과 Secure Enclave가 필요합니다. 설치할 기기를 미리 등록하고 해당 기관용으로 서명한 앱을 준비합니다. |
| [Windows](docs/windows-kiosk.md) | Windows 10 버전 2004 이상 x64에서 온라인 회원 로그인, QR 출석과 현장 접수를 지원합니다. 얼굴인식은 지원하지 않습니다. |

설치 파일 준비와 회수는 [앱 배포 문서](docs/install.md)를 참고하세요. 얼굴인식은 [단말과 모델 검토](docs/01-feasibility.md)에 따른 상용 모델 사용 권한과 호환 기기 검증이 필요합니다.

## 운영 자료

- [기관 도입 가이드](https://mvpass.kr/guide)와 [가격 안내](https://mvpass.kr/pricing)
- [현장 입퇴장과 행사 대기](docs/frontdesk.md)
- [장소 대관과 물품 대여 규칙](docs/resource-policies.md)
- [Mac·OrbStack 운영, 백업과 복구](ops/mvpass/README.md)
