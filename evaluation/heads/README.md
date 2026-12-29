# 합성 3D 얼굴을 이용한 오프라인 카메라 시험

실회원, 운영 키오스크, 서버와 연결하지 않는다. 렌더링은 카메라의 투영과 모델의 동작을 반복해서 확인하는 용도다. 실기기에서 측정한 생체 인증률이나 위변조 방어 성능으로 해석하지 않는다.

## 공개 3D 자료 준비

Python 3.12 이상의 전용 가상환경에서 저장소 루트를 기준으로 실행한다.

```bash
python3 -m venv .local/heads-venv
source .local/heads-venv/bin/activate
python -m pip install --only-binary=:all: -r evaluation/heads/requirements.txt
python evaluation/heads/assets.py
```

- [MakeHuman hm08](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data)에서 기본 메시, 눈과 표정·형태 변형 자료를 읽는다.
- [MakeHuman System Assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)의 피부, 홍채, 눈썹, 속눈썹, 치아, 헤어 재질과 메시를 사용한다. [핵심 자료 이용 조건](https://static.makehumancommunity.org/about/license.html)은 CC0다.
- 다운로드한 두 파일은 최초 실행과 재실행 모두 SHA-256을 확인한다. 원본 및 렌더링 결과는 Git 추적에서 제외되는 `.local/heads`에만 둔다. 외부 패키지의 스크립트는 실행하지 않는다.
