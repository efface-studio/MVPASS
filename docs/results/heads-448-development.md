# 4차 독립 시험 전 개발 중 발견한 오선택

Android 개발 후보 4C는 3차 자료에서 오선택이 없었지만 등록 인원과 등록 순서를 바꾸자 72건이 나와 **배포 불가**로 판정했다. Apple 개발 후보 4B는 공개 자료에서 이름을 잘못 선택한 경우가 없었지만, 일부 조건은 관측을 마치지 못해 본인 일치나 명시적 거부가 95%에 못 미쳤다.

이 문서의 4A·4B·4C는 플랫폼별 개발 중간본이다. 모두 이미 공개한 합성 자료로 측정했다. 4차·5차 미사용 자료의 결과는 별도로 기록한다. 같은 방문을 다른 명단에 반복 대조하므로 아래 분모는 독립적인 사람 수가 아니다. 실사용자 오인증률과 기기의 실제 촬영 성능은 미검증이다.

## Android 4C에서 안경 쓴 두 인물이 뒤바뀐 경우

| 대조 자료 | 명단을 바꿔 대조한 총횟수 | 직접 대조 오선택 | 후보 오선택 | 본인 일치 | 명단 외 명시적 거부 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 공개한 3차 장면 | 25,920 | 5,951 | 0 | 4,222 / 4,320 | 21,600 / 21,600 |
| 1·2·3·6·10·15명 등록 시도 | 25,272 | 6,332 | 72 | 3,998 / 4,032 | 21,153 / 21,240 |

- 1.1m 안경 장면의 방문 4개에서만 발생했다. D가 O로 선택된 60건은 HD·FHD·광각 세 방문에서, O가 D로 선택된 12건은 광각 한 방문에서 나왔다. 72건 모두 방문자가 해당 명단에 없었다.
- 등록 절차에서 수락한 사람만 모은 명단은 정순 6건, 역순 30건이었다. 단독 명단에 6건이 더 있었다.
- 단독 등록에 성공한 인물을 실험용으로 합친 명단에서는 정순 5건과 역순 25건이 나왔다. 시도 규모가 15명이어도 순차 등록에서 15명이 모두 수락됐다는 뜻은 아니다.
- 규모 실험에서 명단 외 방문 21,240건 중 72건이 오선택, 15건은 명시적 거부에 이르지 못했다. 3차의 한 관측 교체 실험은 116,640건 중 기존 11,704건이 이름을 선택했고 후보는 전부 관측 불일치로 보류했다. 이 보류는 명단 외 거부율에 넣지 않았다.

## Apple에서 관측 도중 인물이 바뀐 경우

같은 조명·거리·시점의 방문 세 관측 중 하나를 다른 사람의 관측으로 교체했다. 단독 등록된 본인의 명단만 골라 4A 원자료와 4B 결과를 촬영 조건, 인물 쌍, 교체 시점, 등록 카메라와 거리까지 맞춰 대조했다.

| 개발 자료 | 동일 조건 대조 | 4A에서 이름 선택 | 4B에서 이름 선택 | 4B 관측 불일치 보류 |
| --- | ---: | ---: | ---: | ---: |
| 공개한 3차 | 7,776 | 106 | 0 | 7,776 |
| 등록 인원 변화 | 9,180 | 222 | 0 | 9,180 |

4A 원자료 중 같은 인물로 대체한 대조군은 각각 본인 282/288건, 180/180건이었다. 이 정상 대조군은 위 분모에서 제외했다. 추가 난도에서 앞사람이 바뀐 15,840건은 4B가 모두 보류했다. 같은 거리에 두 사람이 선 7,920건은 관측 미완료였다. 후자는 입력 자체가 충분하지 않아 사람을 구별했다고 판단할 수 없다.

## Apple 4B의 정적 관측과 연속 등록

카메라 6종, 1~3차, 규모, 추가 난도, 확장 명단, 거리 변화 자료를 모두 대조했다. 동일 관측의 직접 대조는 54,671건, 후보는 0건을 잘못 선택했다.

| 지표 | 최종 관측 수 | 해석 |
| --- | ---: | --- |
| 정적 대조 | 217,464 | 단독·순차·역순·조합 명단 포함 |
| 명단에 있는 사람의 일치 | 35,589 / 36,840 | 추가 난도에서 2,358 / 3,296 |
| 명단에 없는 사람의 명시적 거부 | 175,842 / 179,568 | 추가 난도에서 20,459 / 24,160 |
| 같은 거리에 선 두 사람 | 1,056 | 정답 인물이 없어 위 두 성공률의 분모에서 제외 |

합성 깊이 입력으로 다섯 방향을 연속 촬영한 단독 등록은 16회 모두 완료했다. 각 명단에 방문 영상을 대조했을 때 본인 64건이 모두 일치했다. 타인은 704건 중 627건을 명시적으로 거부했고 77건은 모호해 보류했다. 2m에서도 본인 16건이 모두 일치했다. 타인은 176건 중 152건을 명시적으로 거부했고 24건은 모호했다.

여러 인물을 같은 명단에 순차 등록하는 실험에서는 16회 중 6회만 등록됐다. 6회는 미완료, 4회는 유사성으로 보류됐다. 가상 깊이는 TrueDepth 실측값과 구분한다.

## 결과 재확인

- Android 4C 소스는 `13982b28bfd5203c56749cf2781e0d2da7774dbc`, 계측 APK의 SHA-256은 `a929e44d822ff721fdbe7397d89c85f281b2eed3026d265398fd5cc020cc9a08`이다. 계측 APK 지문은 실행 담당자가 확인했다.
- Apple 4A 대조 소스는 `d825dda8a5e88996ff9f0064d0c45d4f21b40f84`이며 별도 혼합 계측 프로그램 `Mix.swift`를 사용했다. 4B는 `6b3bdfb9299e6800b9c16bcbd13ee67fae990be2`이다.
- 실험 루트 아래 `apple/mix`는 초기 8열 기록, `apple/c4b` 및 `android/dev/c4c`는 후속 기록이다. `-direct.tsv`는 동일 관측에 직접 대조를 적용한 대조군이다. 기준 버전의 별도 카메라 재생 기록과 다르다.
- `evaluation/heads`에서 `python early_mixed.py "$S/apple"`을 실행하면 혼합 관측의 대응과 판정 변화를 재현한다. `S`에는 원자료를 보관한 실험 루트를 지정한다. 아래 지문은 이 루트에 대한 상대 경로의 SHA-256이다.

<details>
<summary>측정 파일과 실행 파일 지문</summary>

```text
97e48c4da1c5555e821333c6990951ee30f6b87a2de728ac0d503d30c5cb3acd  android/dev/c4c/an-mixed-direct.tsv
ccb14460f0f486f75f81c12150f1947dda90be7059910cb6ec2fea94328126db  android/dev/c4c/an-mixed.tsv
f0abc5a31d1b55164429c9b4cc4fc44587ea4c49051af33a02e19ce4f9198602  android/dev/c4c/an-scale-direct.tsv
2aef67d70331966aeb9999835511cdef93fbf4b77a30db2a94c562a7f6562448  android/dev/c4c/an-scale.tsv
a301d44cc2707301ad4dba70d224cfa6c6b8945253e902bd74dabea84af0e11d  android/dev/c4c/an-third-direct.tsv
2c90e1b34af34f81484e8b32a65776a7fca1cc5d8c04406b08dacc6873a8fdd1  android/dev/c4c/an-third.tsv
9682f7cab22eb37a82b8aedfd46189876ef5aa4c0e48139d1825bf4812a0ba12  apple/bench/dcc4b
6e6a21e170e33e7688919c1f4c1934d41739916b2c1601df6035e09637066595  apple/bench/gcc4b
0480d9077fa49b4875fbc262656646009bcb00ad4f2ce4494ea12a0b26d7b311  apple/bench/mix4a
0b4c51e13b75d2fa6ef905e340d0a82003041f46590b86138bc9f107be1daa9f  apple/bench/mix4as
e14d08d946302209cd5c866cff13623be89703bd9879922f7f2301b46600aa2c  apple/bench/scc4b
15f6dd819426cb0764d47a0be16c74a98310b739287cddb8118c60eb00760037  apple/c4b/ap-absent.tsv
cc4579484555a0d386a6e2e4db17ca40f84b0a47e367605074ea11b27a0e9f57  apple/c4b/ap-bands-direct.tsv
be4fde8fd2cfef42867368fb6555ce6d466ce86143db79e1a9cb5a48852a752c  apple/c4b/ap-bands.tsv
aa1d5629585115e66a94183cc8ac55e049c3beffa468e38df2ce5b1becad845d  apple/c4b/ap-blind-direct.tsv
940879f2dc97e2058439559e4bdbad4e99666cbcf991f83b8763bd98f0e2ebb3  apple/c4b/ap-blind.tsv
3d695e403c8203d55ac3d8229324c069ecb6332f9f7c6f357e96cc17623e9c08  apple/c4b/ap-core-direct.tsv
4ddfbf5a67df3adc737559ce7a54b823961d592f9c4bb292db204996cb717516  apple/c4b/ap-core.tsv
1929e027693fba8f51e8e5b4cc07e97a6845674038b15cbebd7bd339048bafc9  apple/c4b/ap-extended-direct.tsv
dab1176bc558ec88751bec7a1e3671b31fa464a0ce29adcdc34b5f881a27c33f  apple/c4b/ap-extended.tsv
ad1e7d50313bae4228301db92f43030745f1c3f90c1a3098902a5d3e4797ef6e  apple/c4b/ap-holdout-direct.tsv
2b9184ae4794850913f68b942930d9563c8aad1ff03263c057f2187c66c28c1e  apple/c4b/ap-holdout.tsv
0ed0623714cc4983058da41111b59161d902a02c894ffe6a6b79eabf20d0f0e5  apple/c4b/ap-laps.tsv
a449ba52f46ba15ac78bd3d608a5dad081a2d5aca89eb5f9f6d1a0093b4539e5  apple/c4b/ap-mesh.tsv
88f4c851e01bf5dedc1f4b0ec7a034f722c4cc8b17d0c5b1eef5e5c006caf104  apple/c4b/ap-mixed-bands-direct.tsv
f2fcfd0064ea55e68d44551b5a1279153a0e8ae0593d04499d74dfeda983b22a  apple/c4b/ap-mixed-bands.tsv
513998215096852bbcaf8e1f4ccbadf4ba3a2f34f8b2767a1a32ea62dda1a121  apple/c4b/ap-mixed-blind-direct.tsv
3ea134b749bb8c231997479bfc1a62113b0c27fd05b4c7c8279cbb82a62fc600  apple/c4b/ap-mixed-blind.tsv
22949bdad27b0e4ee0712109dd8d67566a03629341efb294e7d4e5f1f957aedf  apple/c4b/ap-mixed-core-direct.tsv
913837f3858bab5c50f09b7ddcbd68368846c6b3c196b5f3bd891d0eb5fc0af6  apple/c4b/ap-mixed-core.tsv
56a6989be7c8ed51d30043b5271ac3fb2962066715158cc51e19c5660facba21  apple/c4b/ap-mixed-direct.tsv
1de7e6da5660dea29ff43a3f4c5c7fc974d24cce8cdac08f7fb4b426cd6db1fa  apple/c4b/ap-mixed-extended-direct.tsv
bfdfc5fbd5ab20ab2405e8e07043ed4eda8ede8c28cffe00beac2f7dac284347  apple/c4b/ap-mixed-extended.tsv
ba642420e32896e2bead4a99e0f090773748c4cd8ba89055ece8bb826d730ca7  apple/c4b/ap-mixed-holdout-direct.tsv
fa00dc6bebc130b937ebb411daf5198fbd6e1976ed2992d41ee8c4a8261251b3  apple/c4b/ap-mixed-holdout.tsv
8f018b96d93d3dc2e4588ba1a87503e919afbfdc84692294a79df844a58c00d3  apple/c4b/ap-mixed-scale-direct.tsv
28badd6c5cfe77af8bd6f203cb808c18a56b08f5ffa7e9108f2ea676dff8cbd9  apple/c4b/ap-mixed-scale.tsv
ca66e6986bb3b33bc0c6864d44955e49b543ff5a683ada4311becd713834b711  apple/c4b/ap-mixed-stress-direct.tsv
047c310414c2c4183e14948b8ddebc36c2f2a4c6deee2a28389f3381a130c474  apple/c4b/ap-mixed-stress.tsv
3dc628c474b6abdfb424d791fbcea1c02a61b61d4256ff84b6958e6b8884b1a2  apple/c4b/ap-mixed.tsv
e8b8121aff926f6cd812de5b25a0960dfff30b3172465043deb25559394089a5  apple/c4b/ap-pairs.tsv
4b212798fc4f2c594e4fa22df87facd555bfc266d237283b53bf0a8074fdfd86  apple/c4b/ap-plane.tsv
d8f318902ab95a7cce50fde99d2d6792382bc3a7cccef8f31b8964c4599a6ebe  apple/c4b/ap-rgb.tsv
9edab7787bff1188bb4fd4e224a92a15c3fa577311583668b5eb6503286db4aa  apple/c4b/ap-scale-direct.tsv
bd0e7a000ae2878202b0f92d754b21e0040fa6e1f3dffdd5ac20100218eeb44b  apple/c4b/ap-scale.tsv
433ca231cc21bbd90bed732c324c9ef4ca2d415ba8b1f7ef1e65b23b70dab5e4  apple/c4b/ap-short.tsv
256b1330b98f99286faccc92fa7182852c1806e913d4ac755417d8c0026e4531  apple/c4b/ap-solo.tsv
7e9fe55d73126177204488a723b172d0eb02c89d4719be90f1562401cc05fc47  apple/c4b/ap-stress-direct.tsv
e742c7f3fe1bc1a3dde21a2982bb2e1886ce60a2185adb009ca3df323a9d4dee  apple/c4b/ap-stress.tsv
46405e51c88fb333e81877356798983987c09935de4dd36a1fe6ba23d12c02cd  apple/c4b/ap-third-direct.tsv
0e2ad34e76d91901193c670a46c9001ee8b42422468554f5e42e63bfeec50c6e  apple/c4b/ap-third.tsv
31ad78a6c48aec63bc154ca38a1671c6ff58d1f9abaf7bdd50f8095a28c7981c  apple/mix/Mix.swift
73da1d5fae5407752ff87ac223c17ee19d81aa5554924f050cb90523d217e1d6  apple/mix/scale-4a.tsv
3b0854b0c1945c44f4ede5e769fbc903b6c4e152cd86721978b308b08d08a9cf  apple/mix/third-4a.tsv
```

</details>
