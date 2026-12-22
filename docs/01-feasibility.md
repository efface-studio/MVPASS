# 단말과 모델 선정 보고서

2026-12-22 기술 검토. **상용 모델 미선정, 현장 사용 보류**. 빈 프로젝트에서 시작했다. 기기·체크포인트·학습 데이터 권리·별도 동의를 받은 평가 세트·실제 도어 제어기가 제공되지 않았다. 시험용 합성 벡터와 에뮬레이터 결과는 인증 근거로 사용할 수 없다.

## 검증 가능한 환경

| 구분 | 확인한 사항 | 확인할 사항 |
|---|---|---|
| 개발기 | Apple M2 Pro, RAM 16GB, arm64, Xcode 27.3, Swift 6.4.4 | 동일 프로세서 계열이라도 현장 단말의 열 제한은 다르다 |
| Android | JDK 17, Gradle 8.11.1, SDK·Build Tools 35, arm64 시스템 이미지 | ADB 실물 연결 없음. 전면 카메라, 보안 패치, 하드웨어 키, 키오스크 모드와 NPU 호환성 미검증 |
| iPadOS | Xcode의 iPad 시뮬레이터와 iOS SDK | 실물 iPad 연결 없음. 카메라 위치, Vision, Secure Enclave, App Attest와 감독 모드 미검증 |
| 서버·웹 | Docker의 PostgreSQL 16, Python, Node.js, Chromium과 WebKit 사용 가능 | 운영 호스팅·망·차단기 미검증 |

[Android 플러그인 호환표](https://developer.android.com/build/releases/agp-8-10-0-release-notes)에 맞춰 개발용 SDK를 선택했다. 세로 고정 설치를 기준으로 전면 RGB, 720p 이상 스트림 지원, 보안 부팅과 하드웨어 키, MDM 지원을 구매 후보 조건으로 둔다. 실제 촬영 거리와 설치 높이에서 키가 다른 사용자·휠체어 이용자를 포함해 눈과 입이 가리지 않는지 확인한다. 시야각은 출입 대기열과 인접 통로를 담지 않도록 좁힌다. 보조광과 역광 차폐를 먼저 시험한다. 인쇄물과 화면, 3D 마스크를 RGB에서 구분하지 못하면 IR·깊이 장치가 있는 단말로 재평가하고 해당 장비 조합을 승인 대상에서 제외한다.

## 비교 대상

| 단계 | 후보와 근거 | 선택 조건 |
|---|---|---|
| 검출 | [RetinaFace](https://arxiv.org/abs/1905.00641) 경량 백본은 5점 좌표를 출력한다. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector)는 키포인트 구성이 다르다. | 상업 이용 가능한 가중치와 동일 카메라 스트림을 확보한 뒤 검출 누락·다중 얼굴·정렬 잔차·P95를 비교한다. 입 중심만 있는 검출기의 좌우 입꼬리를 추정하지 않는다. |
| 기본 검출 경로 | Android는 [ML Kit 번들](https://developers.google.com/ml-kit/vision/face-detection/android), iPadOS는 [Vision](https://developer.apple.com/documentation/vision/vndetectfacelandmarksrequest) | 네트워크 없는 첫 실행에서 검출 가능한 구성을 우선한다. 회전·반전과 랜드마크 정의 차이를 플랫폼별로 재검증한다. 눈 뜸·추적 ID는 신원 판정에 쓰지 않는다. |
| 특징 추출 | [MobileFaceNets 원 논문](https://arxiv.org/abs/1804.07573)의 4.0 MB, LFW 99.55%는 논문 내 특정 모델 결과다. [ArcFace](https://arxiv.org/abs/1801.07698)는 학습 손실함수다. | MobileFaceNet + ArcFace와 더 큰 백본을 같은 대상·세션 분리로 비교한다. 초기 계약은 112×112 RGB와 128차원으로 한정한다. 입력 정규화 또는 차원이 다른 모델은 별도 호환성 검증이 필요하다. |
| 라이브니스 | 시간축을 가진 별도 PAD 모델. [NIST FATE PAD](https://pages.nist.gov/frvt/html/frvt_pad.html)에서 평가하는 공격 유형과 실제 현장 공격 재료를 구분한다. | 2D 인쇄, 디스플레이 재생, 3D 마스크, 입력 소스 변조를 각각 시험한다. PAD 미제공·오류·단일 프레임·추적 단절은 모두 승인 불가다. |
| 실행 | [Android LiteRT](https://ai.google.dev/edge/litert/android)와 [iOS LiteRT Swift](https://ai.google.dev/edge/litert/ios/quickstart)는 같은 TFLite 입력 형식을 지원한다. Android는 CPU Interpreter, iPadOS는 CPU CompiledModel을 사용한다. Swift 2.5.0 패키지의 기존 Interpreter는 Xcode 검증 시 TensorFlowLiteC.framework의 Info.plist가 누락돼 배포 후보에서 제외했다. | CPU를 비교 기준으로 사용한다. [NNAPI는 Android 15에서 deprecated](https://developer.android.com/ndk/guides/neuralnetworks/migration-guide)이다. NPU·Metal은 CompiledModel 호환성, 위임 실패 시 복구, 실제 전력과 판정 차이를 통과한 조합에서만 채택한다. |

### 권리와 검증의 경계

[InsightFace 공개 가중치](https://github.com/deepinsight/insightface/blob/master/python-package/docs/model_zoo.md)는 비상업 연구용으로 명시돼 있다. MIT 코드 사용 허가로 가중치 사용 권한을 대신할 수 없다. 공개 가중치를 다운로드하거나 앱과 함께 배포하지 않는다. 모델 공급자로부터 가중치 해시별 상용·재배포·오프라인 이용권, 훈련 자료 출처와 적법성, 업데이트·취약점 대응 범위 및 계약 만료 시 폐기 절차를 확인한다. Google ML Kit 등 SDK별 약관·진단 데이터 전송과 실제 네트워크 캡처도 검토한다.

1. 대상 장치 SKU·OS·카메라·검출기·전처리·특징 모델·PAD 버전·정밀도·갤러리 크기 조합을 고정한다. 새 조합에는 이전 임계값을 물려주지 않는다.
2. FP32, FP16 가중치, INT8 내부 양자화를 동일 입력으로 비교한다. 양자화용 대표 표본과 평가 표본을 분리한다. 외부 텐서 형식이 다르면 명시적 어댑터 및 검증이 필요하다.
3. 사진 저장을 피하고 현장에서 세션별 비식별 시험 번호, 성공·실패 및 소요 시간만 수집한다. 검증 자료 자체도 민감정보로 취급한다.
4. 수용 가능한 오인식·재시도 위험은 현장 책임자가 평가 전에 문서화한다. 보정 세트에서 기준을 정한 후 별도 사람과 시간대의 홀드아웃에서 검증한다. 마스크·가림은 별도 검증 전 대체 수단으로 안내한다.
5. 계약과 시험 보고서, 단말 무결성 증거를 검토한 담당자가 승인한 경우에만 모델을 배포한다. 검출 성공이나 서버 서명만으로 실제 문을 열지 않는다.
