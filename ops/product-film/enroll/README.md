# 키오스크 얼굴 등록 장면

[홈페이지의 얼굴 등록 구간](../../../web/src/components/home/EnrollmentScene.tsx)은 30fps 영상의 디코딩이 끝난 프레임을 기준으로 [설명과 진행률](../../../web/src/components/home/useScrollFilm.ts)을 바꾼다. 정방향과 역방향에 같은 구간을 쓴다.

| 프레임 | 장면 |
| --- | --- |
| 0~29 | 키오스크를 바라보는 방문자 |
| 30~69 | 손끝이 카메라 시작 버튼에 닿으면 버튼이 눌리고 표시등이 켜진다. |
| 70~149 | 렌즈로 다가가 원본 스캔의 첫 프레임으로 연결한다. |
| 150~330 | 눈·코·입 위치, 얼굴 깊이, 각도 변화를 보여 준다. |
| 331~420 | 로비의 화면에서 마지막 입체 모형이 완료 표시로 전환된다. 체크 표시가 그려질 때 설명도 바뀐다. |

[배경과 손 이미지](PROMPTS.md)는 연출용으로 생성했다. 카메라와 기기, 버튼을 누르는 동작, 화면의 글자와 완료 표시는 [오프라인 장면](scene.mjs)에서 렌더링한다. 원본 시연 영상인 `scan.mp4`를 큰 화면용 결과에 재인코딩 없이 넣는다. 얼굴 인증 성능을 측정하는 자료로 사용할 수 없다.

## 다시 만들기

[기기 연동 영상](../desk/README.md)과 같은 환경에서 저장소 루트를 기준으로 실행한다. Chrome, web에 설치한 Playwright, FFmpeg와 cwebp가 필요하다. Three.js는 작업용 디렉터리에만 설치한다.

```sh
work="$(mktemp -d)"
npm install --prefix "$work" --no-audit --no-fund --ignore-scripts three@0.188.0
export NODE_PATH="$work/node_modules"
bash ops/product-film/enroll/render.sh "$work/registration"
ls -lh "$work/registration/intro/encoded"
```

FFmpeg 명령이 다른 경로에 있으면 `FFMPEG` 환경 변수에 실행 파일 경로를 지정한다. 출력 위치는 매번 빈 디렉터리를 사용한다. 새 영상 2개와 도입 장면 포스터를 확인한 뒤 `web/public/product`에서 교체한다. 모션을 줄였거나 영상을 불러오지 못한 환경에서는 기존 특징점 포스터 `enroll.webp`와 전체 설명을 제공한다.
