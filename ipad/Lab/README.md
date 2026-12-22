# FacePass Lab 단독 출석 단말

빌드 0.3.1은 iPhone과 TrueDepth가 있는 iPad에서 동의한 사용자의 등록과 로컬 출석을 검증한다. 번들 ID는 `studio.efface.facepass.lab`이다. 서버 연결, 예약 차감, 출입 승인, 도어 제어는 포함하지 않는다. 운영 앱과 키체인, 명단, 승인 정책을 공유하지 않는다.

## 사용 순서

1. 첫 설정은 기기 소유자가 [Apple 로컬 인증](https://support.apple.com/en-lamr/102381)을 거쳐 진행한다. 관리자 키는 무작위 숫자 6자리이며 한 번만 표시한다. 이미 발급된 단말은 재발급할 필요가 없다. 사용자 등록과 명단 관리는 매번 키를 입력해야 한다. 5회 실패하면 기기 소유자의 재발급이 필요하다. 키체인에는 기기 잠금 암호 조건의 검증 정보만 저장한다. 기기의 Face ID는 여러 사용자의 출석 신원이 될 수 없다.
2. **사용자 등록**에서 이름·소속을 입력한다. 사용자가 직접 일반 개인정보와 생체정보의 처리에 따로 동의한다. 이 기기에서 출석 확인을 목적으로 동의 시점부터 최대 5년을 한국 달력으로 계산한다. 이전 7일 계약은 자동 연장하지 않는다. 사용자가 원하는 경우에만 관리 화면에서 새 동의를 받는다.
3. 전면 카메라를 허용하고 정면 → 한쪽 → 반대쪽을 바라본다. 눈·코의 상대 위치와 Vision 회전 각도를 함께 사용한다. 단계별 진행률은 연속 유효 프레임과 유지 시간으로 계산한다. 두 사람이 보이면 초기화한다. 정면 연속 촬영은 기기 검증용 보조 경로다. 같은 이름과 소속의 중복, 일관성 없는 특징값, 이미 일치한 얼굴 등록은 거부한다.
4. **출석하기**를 누르고 카메라 정면을 바라본다. 동기화된 깊이 데이터가 있는 세 프레임에서 같은 사용자 한 명만 일치할 때 출석한다. 담당자 키가 필요 없다. 등록자가 없거나 후보가 모호하면 기록하지 않는다. 한국 시간 기준 하루 한 번만 기록하고 저장 성공 후 5초간 이름과 소속을 표시한다. 담당자가 직접 기록한 경우와 얼굴인식 출석은 명단의 이력에서 구별한다.
5. **출석 관리**에서 사용자와 이력을 조회하고, 사용자가 동의를 철회하거나 목적이 끝난 경우 삭제한다. 삭제 시 보관한 사용자 정보, 개인별 템플릿 키, 파일과 출석 기록을 같이 제거한다. 만료 처리는 앱이 실행 중이거나 재실행할 때 이루어진다. 삭제 시점과 만료 시점이 다를 수 있어 기한 전후의 단말 점검이 필요하다.

## 저장과 검증 범위

사진과 깊이 지도를 파일로 저장하거나 전송하지 않는다. 명단은 기기 전용 키로 AES-GCM 암호화하고, 별도 특징 파일은 사용자별 임의 키로 한 번 더 암호화한다. 파일 보호를 사용하고 백업에서 제외한다. 동의 버전, 동의 시각과 기한을 기록한다. 백그라운드 전환 시 명단과 촬영 세션의 메모리 참조를 해제한다. 메모리나 플래시의 물리적 소거 및 신뢰할 수 있는 시각 증명까지 보장하지 않는다. 이 단말의 제거·분실 시 로컬 기록은 복원할 수 없다.

[Apple의 동기화된 깊이 출력](https://developer.apple.com/documentation/avfoundation/streaming-depth-data-from-the-truedepth-camera)을 이용한다. 코와 양 볼 영역의 역깊이 차이를 국소 잡음과 비교해 평평한 인쇄물과 화면을 걸러내는 개발용 검사다. 깊이 누락, 다중 얼굴, 관측 단절 시 승인하지 않는다. 3차원 마스크, 변형 사진 등 실제 공격에 대한 성능은 미검증이다.

[OpenCV Zoo의 SFace 예시](https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/sface.py)의 1대1 코사인 기준 0.363을 개발용 하한으로 사용한다. 매 프레임에서 등록한 세 특징 중 두 개 이상이 기준을 통과하고 다른 사람의 통과 특징이 없으며 세 프레임 모두 같은 사람이어야 한다. 이 결합 규칙과 실제 INT8 가중치의 1대다 오인식률은 미검증이다. 상용 설정에 이 수치를 전달하지 않는다.

## 기기에서 다시 빌드하기

프로젝트 루트에서 Python 3.12 이상으로 다음을 실행한다. 스크립트는 모델·런타임을 내려받아 SHA-256을 검증하고 Git에서 제외한 로컬 폴더에만 설치한다. 앱이 구동될 때 외부 다운로드는 없다.

```sh
python3 ipad/Lab/prepare.py
open ipad/FacePassLab.xcodeproj
```

Xcode에서 개발 팀과 기기를 선택하고 FacePassLab 스킴으로 실행한다. 개발 모드와 유효한 프로비저닝이 필요하다. 이 앱을 현장 용도로 배포하지 않는다. 두 앱의 모델과 승인 경계를 유지한다.

## 모델과 한계

- [OpenCV Zoo SFace](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/README.md)의 MobileFaceNet 계열 INT8 가중치를 사용했다. 크기는 9,896,933바이트이고 입력은 RGB 1×3×112×112 실수 0~255, 출력은 1×128이다. [OpenCV 얼굴 정렬 기준점](https://github.com/opencv/opencv/blob/4.x/modules/objdetect/src/face_recognize.cpp)과 Apple Vision의 5개 점을 이용한다. [ONNX Runtime](https://www.nuget.org/packages/Microsoft.ML.OnnxRuntime/1.31.1) CPU 세션은 앱 내에서만 실행된다.
- 모델 폴더에 Apache 2.0이 표시되어 있으며 배포물에 해당 라이선스와 런타임 고지 파일을 넣는다. [학습 데이터 및 상용 배포 관련 미확정 사항](https://github.com/opencv/opencv_zoo/issues/313) 탓에 운영 모델로 채택하지 않았다. 가중치와 라이브러리 바이너리를 저장소에 포함하지 않는다.
- 조명·선명도·각도 조건은 개발용이다. 실제 사용자를 통한 검증과 처리 근거 검토 전 급여, 시설 출입, 유료 서비스 과금에 쓰지 않는다.
- 합성 흐름 시험은 다음과 같이 카메라 없이 실행한다.

```sh
swiftc -O ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialFlow,TrialRoster,LocalOperator,TrialAttendance}.swift ipad/LabTests/main.swift -o /tmp/facepass-lab-test
/tmp/facepass-lab-test
```
