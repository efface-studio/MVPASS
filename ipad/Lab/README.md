# FacePass Lab

iOS·iPadOS에서 직접 얼굴을 등록하고 다시 카메라에 비춰 보는 개발용 체험 앱이다. 설치 파일 식별자는 `studio.efface.facepass.lab`이다. 운영 단말과 프로젝트, 실행 라이브러리, 서명 대상이 분리된다. 네트워크, 관리자 API, 권한 발급, 출입 기록, 도어 제어 코드는 포함하지 않는다.

1. 촬영에 동의한 본인만 화면에 들어오게 한다. **동의하고 얼굴 등록 시작**을 누르고 전면 카메라를 허용한다.
2. 정면 → 한쪽 → 반대쪽을 짧게 유지한다. 한쪽은 방향을 자유롭게 고르면 된다. 카메라는 자동으로 프레임을 선택한다. 한 번에 여러 사람이 보이면 현재 등록을 처음부터 다시 시작한다. 0.1.1부터 Vision 각도와 함께 정면 대비 눈·코의 상대적 이동을 본다. 각도 변화가 잘 잡히지 않으면 **정면만으로 체험**을 누른다. 현재 단계부터 정면을 세 번 연속 촬영해 등록과 재인식을 체험한다. 운영 단말의 다각도 등록 및 PAD 정책에는 영향을 주지 않는다.
3. 정면 → 옆모습 → 정면을 확인하면 현재 얼굴과 등록된 얼굴의 코사인 유사도, 가장 가까운 후보 번호와 검색 시간을 표시한다. 추가 등록은 최대 8명이다. **등록되지 않은 사람에게도 1위는 존재한다.** 결과를 본인 인증에 쓰면 안 된다.
4. 원하는 경우 **기기 소유자 Face ID 인증**으로 [Apple의 로컬 인증](https://support.apple.com/en-lamr/102381)을 별도로 시험한다. OS가 알려 주는 성공 여부만 사용한다. Apple의 템플릿과 FacePass의 사용자는 연결되지 않는다.
5. 사진을 파일이나 포토 라이브러리에 저장하지 않는다. 메모리의 등록 목록은 종료·백그라운드 전환·화면 녹화 감지·5분 경과 중 가장 이른 시점에 해제한다. 가비지·시스템 메모리의 물리적 소거까지 보장하지 않는다.

## 기기에서 다시 빌드하기

프로젝트 루트에서 Python 3.12 이상으로 다음을 실행한다. 스크립트는 모델·런타임을 내려받아 SHA-256을 검증하고 Git에서 제외한 로컬 폴더에만 설치한다. 앱이 구동될 때 외부 다운로드는 없다.

```sh
python3 ipad/Lab/prepare.py
open ipad/FacePassLab.xcodeproj
```

Xcode에서 개발 팀과 기기를 선택하고 FacePassLab 스킴으로 실행한다. 개발 모드와 유효한 프로비저닝이 필요하다. 이 앱을 현장 용도로 배포하지 않는다. 체험 기능을 운영용 Xcode 프로젝트에 추가하면 안 된다.

## 모델과 한계

- [OpenCV Zoo SFace](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/README.md)의 MobileFaceNet 계열 INT8 가중치를 사용했다. 크기는 9,896,933바이트이고 입력은 RGB 1×3×112×112 실수 0~255, 출력은 1×128이다. [OpenCV 얼굴 정렬 기준점](https://github.com/opencv/opencv/blob/4.x/modules/objdetect/src/face_recognize.cpp)과 Apple Vision의 5개 점을 이용한다. [ONNX Runtime](https://www.nuget.org/packages/Microsoft.ML.OnnxRuntime/1.31.1) CPU 세션은 앱 내에서만 실행된다.
- 모델 폴더에 Apache 2.0이 표시되어 있으며 배포물에 해당 라이선스와 런타임 고지 파일을 넣는다. [학습 데이터 및 상용 배포 관련 미확정 사항](https://github.com/opencv/opencv_zoo/issues/313) 탓에 운영 모델로 채택하지 않았다. 가중치와 라이브러리 바이너리를 저장소에 포함하지 않는다.
- 조명·선명도·각도는 촬영을 돕는 체험용 기준이다. 고개 움직임은 보안용 라이브니스가 아니다. PAD·임계값·실측 오인식률이 검증되지 않아 동일인 판정과 출입 승인을 제공하지 않는다.
- 합성 흐름 시험은 다음과 같이 카메라 없이 실행한다.

```sh
swiftc -O ipad/Sources/FacePassCore/Engine.swift ipad/Lab/TrialFlow.swift ipad/LabTests/main.swift -o /tmp/facepass-lab-test
/tmp/facepass-lab-test
```
