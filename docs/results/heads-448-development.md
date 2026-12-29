# 4차 독립 시험 전 개발 중 발견한 오선택

Android 개발 후보 4C는 3차 자료에서 오선택이 없었지만 등록 인원과 등록 순서를 바꾸자 72건이 나와 **배포 불가**로 판정했다. Apple 개발 후보 4B는 공개 자료에서 이름을 잘못 선택한 경우가 없었지만, 일부 조건은 관측을 마치지 못해 본인 일치나 명시적 거부가 95%에 못 미쳤다.

앞부분에는 Apple 4A·4B와 Android 4A·4C 개발 중간본의 결과를 담았다. 뒤에서는 후보를 최종 동결한 Apple 4C와 Android 4D의 검산 결과를 구분했다. 모두 이미 공개한 합성 자료로 측정했다. 4차·5차 미사용 자료의 결과는 별도로 기록한다. 같은 방문을 다른 명단에 반복 대조하므로 아래 분모는 독립적인 사람 수가 아니다. 실사용자 오인증률과 기기의 실제 촬영 성능은 미검증이다.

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

## 네 번째 독립 시험 직전에 동결한 후보

아래 수치는 앞의 개발 중간본과 구별한다. Apple과 Android에서 같은 8개 개발 묶음으로 재검사했다. 순차 등록, 역순, 단독, 최대 명단과 별도 조합을 모두 합친 대조 수다. 같은 방문을 명단별로 반복하므로 독립 방문자 수로 해석하지 않는다. 두 후보 모두 합성 입력에서의 추가 시험용이다. 실제 방문자의 얼굴 인증과 위변조 차단은 미검증이다.

| 후보 | 본인 일치 | 명단 외 명시 거부 | 거리 동률 | 오선택 / 전체 | 혼합 트랙 오선택 / 전체 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Apple 4C | 35,630 / 36,840 | 175,842 / 179,568 | 1,056 | 0 / 217,464 | 0 / 2,151,720 |
| Android 4D | 35,418 / 36,648 | 175,411 / 179,760 | 1,056 | 0 / 217,464 | 0 / 116,640 |

혼합 트랙은 세 프레임 중 한 장만 다른 사람으로 바꾼 별도 진단이다. Apple은 여덟 개발 묶음, Android는 같은 세 번째 촬영 묶음을 검사했다. 여기에 포함된 보류와 미완료는 올바른 거부에 넣지 않는다. 시도마다 등록자와 명단 외 방문자를 나눠 보면 95% 목표를 충족하지 못한 조건이 남아 있다. 오선택 0건은 다음 검증을 진행할 조건이다. 배포 승인에 필요한 실기기·실사용자 검증은 남아 있다.

Apple 합성 깊이 영상에서 단독 등록은 16/16회, 본인 일치는 64/64회였다. 명단 외 방문 704회 중 명시 거부는 627회, 모호한 판정은 77회다. Android의 실제 연속 인증 경로는 이 자료로 평가하지 않았다.

### 2m 합성 깊이의 초기 위험 확인

원래 4C의 첫 800ms에 얼굴 깊이를 관찰한 보조 시험이다. 약한 근거로 바뀐 시점과 누적 결과를 구분했다. 앞의 합성 입력에서 이름을 잘못 선택하지 않았더라도 센서와 실물 제시 공격 시험이 필요하다.

- 15Hz 전체 520프레임 중 원시 깊이가 평면으로 분류된 49건에서 공간 보정 후 약한 근거로 49건이 바뀌었다. 이 중 누적 판단이 입체인 경우는 34건이었다.
- 30Hz 전체 1,000프레임 중 원시 깊이가 평면으로 분류된 78건에서 공간 보정 후 약한 근거로 78건이 바뀌었다. 이 중 누적 판단이 입체인 경우는 54건이었다.

15Hz 관측은 30Hz에 포함되므로 더하지 않는다. 이 값은 사람을 승인한 횟수나 실측 위변조 차단율이 아니다. `apple/v4/admission/signal/transitions.csv`의 SHA-256은 `bb357df022f39ef8668a3f288cf6c39800ebd91fa8aa707879967169da51888e`이다.

### 같은 실행 파일에서 카메라 순서만 바꾼 검사

| 후보 | 카메라 순서 | 등록 순서 SHA-256 | 명단 정렬 SHA-256 | 결정 정렬 SHA-256 |
| --- | --- | --- | --- | --- |
| Apple 4C · core | `fast,fhd,five,hd,upright,wide` | `095232da5988b24de05e5486c7a923015c946e1ab16204b234fd1547b4154095` | `c295856ab2c624187a24d0cd761b6b39d51f0a07ee7db58006f84fdfb1a341e1` | `8696ee68b11cdb76c0016b597a9b37549db692a5dac95ab76532b749ab8b6189` |
| Apple 4C · core | `wide,upright,hd,five,fhd,fast` | `a8005500a935eb7c6ffaed4f7c25bca35b9243b42348b0710ac68693799ca63d` | `c295856ab2c624187a24d0cd761b6b39d51f0a07ee7db58006f84fdfb1a341e1` | `8696ee68b11cdb76c0016b597a9b37549db692a5dac95ab76532b749ab8b6189` |
| Apple 4C · scale | `fhd,hd,wide` | `7f704b25681c310244080b098d6e7378a3661599e107c814007b1ddc1d452fd9` | `2c8706b480345674c6d0d02fc5a08c56e73214c16f06b6006c46c973ea4a61d8` | `c0588fccaa58708097bcc64171d8de4ae320788a88a830760b5e499684840174` |
| Apple 4C · scale | `wide,hd,fhd` | `76254092bd29429ab065bd38deb75d4d8f6923dcb28dbe6b1ffb3c3042d8b7cd` | `2c8706b480345674c6d0d02fc5a08c56e73214c16f06b6006c46c973ea4a61d8` | `c0588fccaa58708097bcc64171d8de4ae320788a88a830760b5e499684840174` |
| Android 4D · scale | `hd,fhd,wide` | `6056b9a2a7ae22dad0028e7bf5caabadf610393f93b8c33196a7969d94ad0cca` | `9f5b049df4abcaaac46ee7bc5f8f7e9d6925b51df44ee5fd162da04fa9eb1696` | `1ea658740a7f55da43012596643ab783d73b60716ddf5253ce22c65aab2a0487` |
| Android 4D · scale | `wide,fhd,hd` | `db4e3706a8da9304728a5ebef9a0aa754b3d396ed48e8f97bff265a1906b6cc2` | `9f5b049df4abcaaac46ee7bc5f8f7e9d6925b51df44ee5fd162da04fa9eb1696` | `1ea658740a7f55da43012596643ab783d73b60716ddf5253ce22c65aab2a0487` |

- Apple 4C core 역순 재실행은 전체 60,480건에서 오선택 0건, 명단 변화 0건, 결정 변화 0건, 점수 변화 0건이다.
- Apple 4C scale 역순 재실행은 전체 25,272건에서 오선택 0건, 명단 변화 0건, 결정 변화 0건, 점수 변화 0건이다.
- Apple 4C core 혼합 역순 재실행은 151,200건에서 오선택 0건, 최초 대비 후보 결정 변화 0건이다.
- Apple 4C scale 혼합 역순 재실행은 429,624건에서 오선택 0건, 최초 대비 후보 결정 변화 0건이다.
- Android 4D scale 역순 재실행은 전체 25,272건에서 오선택 0건, 명단 변화 0건, 결정 변화 0건, 점수 변화 0건이다.

### 동결 시점의 버전과 원본

- Apple 소스는 `4d441adb172eb0f85322061c7105af5cf25e9379`이다. 추가 진단을 제외한 정적 재생 실행 파일의 SHA-256은 `bb2e54164fe0b0e187a7209ff4e26d39b515d431e4f6451ffcb36e40724b5124`이다. 공개 3차 자료에서 추가 진단을 포함한 실행 파일과 프레임·판정·점수를 대조했다. 비공개 평가는 추가 진단을 제외한 실행 파일로 진행한다.
- Apple 개발용 정적 재생 실행 파일의 SHA-256은 `eecd27659f3fae9ee286e995b63c8fe81106a6dbec9c0364b9bee12db5444a19`, 인원별 실행 파일은 `d86bca836f3b10d58110ace5d6a545ced9e023941012dcd76939b884a6a28de4`, 동적 실행 파일은 `a7e6ec30ff736a7fecfacf1f54b7877c85bdb708d9a99db6e5930df3fe1e9c9d`이다.
- Android 소스는 `7e9041006af50b6c2f59f1f60604e1651fb5475a`, 계측 APK의 SHA-256은 `e5f6d83ccbcf066802a9bd7d31a9721898c96a48541b3643e24f12d78a713dd2`이다.
- 아래 파일 지문 목록은 해당 시점의 `apple/v4/`, `android/v4/`에서 증거로 채택한 첫 실행과 공개 전 역순 재실행을 포함한다. 직접 대조만 적용한 파일은 `-direct.tsv`로 표시한다. `repeat/`를 제외한 동적 세션과 정적·혼합 트랙을 구분해 보관했다. 이후 독립 평가나 추가 점검 결과를 이 지문 목록에 소급해 더하지 않는다.

- Apple 4C 파일 48개 지문 목록의 SHA-256은 `cf863a5ea39b6a419d235e34fe3c52cd54034d928f3a9d9fd6470f0655456c9e`이다.
- Android 4D 파일 20개 지문 목록의 SHA-256은 `2ad76968e7fe97414796546856ae27a996215f8f2d335bbe8cf113e1e51a0df8`이다.

각 플랫폼의 파일을 상대 경로순으로 정렬하고 SHA-256 소문자 64자리, 공백 두 칸, 상대 경로, LF 순서로 연결한 ASCII 텍스트를 해시했다.

<details>
<summary>동결 직전의 대조·혼합·영상 판독 파일</summary>

```text
be0293bd72d2b4564189e6f52bf36be21ba64498c1821de764930c543d41ce54  apple/v4/ap-absent.tsv
e01d44e00cea9b32a5459c7bc9f988b255f20baf424db9a9d652842c4b6a094b  apple/v4/ap-bands-direct.tsv
a6a68da14031449e1f09c7843a14dd35852684b82098205b8c4c1c72313c6183  apple/v4/ap-bands.tsv
502c0da670a2eef70bb6fc7fd28d9d660b91967c4814b04b1fe4414859ed97e7  apple/v4/ap-blind-direct.tsv
79343d990d11a21c783eb326a6519ed700fd007ed855355c383c9732e257760b  apple/v4/ap-blind.tsv
545a7ad8f653087dfe299a537b28c9a3cfa8dd495fa18daa29f6e0f184c8866c  apple/v4/ap-core-direct.tsv
361f2c79704e0e822d81fbed30467d69b03ef68c9da4868f44240a52d5f13c3b  apple/v4/ap-core.tsv
8f70991ca3740c7b3f8dd4382a7f098290f9699f564a88cfa37a28a597de16fb  apple/v4/ap-extended-direct.tsv
7a8b2129427889d8bffe813418a8f4518d95d72864eaa1733543883c7a712f23  apple/v4/ap-extended.tsv
bb92f3e59d59181c7e1d0db8233c5c8edcb44360e9ce89c15d9310f43f9fd040  apple/v4/ap-holdout-direct.tsv
8cd20e177a2f6d0c13e73e9d5c7f0c39ffcf2c692825fcba9ec4484122eb378e  apple/v4/ap-holdout.tsv
8a5abbed15158e06c9dc718f60ccb7f21551aeb4ec6d02bd5baf87e5b421a659  apple/v4/ap-laps.tsv
b96ec24be87ba207230b8b435da990f3e908e56564858e299057432cec6a5c14  apple/v4/ap-mesh.tsv
88f4c851e01bf5dedc1f4b0ec7a034f722c4cc8b17d0c5b1eef5e5c006caf104  apple/v4/ap-mixed-bands-direct.tsv
f2fcfd0064ea55e68d44551b5a1279153a0e8ae0593d04499d74dfeda983b22a  apple/v4/ap-mixed-bands.tsv
513998215096852bbcaf8e1f4ccbadf4ba3a2f34f8b2767a1a32ea62dda1a121  apple/v4/ap-mixed-blind-direct.tsv
3ea134b749bb8c231997479bfc1a62113b0c27fd05b4c7c8279cbb82a62fc600  apple/v4/ap-mixed-blind.tsv
22949bdad27b0e4ee0712109dd8d67566a03629341efb294e7d4e5f1f957aedf  apple/v4/ap-mixed-core-direct.tsv
913837f3858bab5c50f09b7ddcbd68368846c6b3c196b5f3bd891d0eb5fc0af6  apple/v4/ap-mixed-core.tsv
56a6989be7c8ed51d30043b5271ac3fb2962066715158cc51e19c5660facba21  apple/v4/ap-mixed-direct.tsv
1de7e6da5660dea29ff43a3f4c5c7fc974d24cce8cdac08f7fb4b426cd6db1fa  apple/v4/ap-mixed-extended-direct.tsv
bfdfc5fbd5ab20ab2405e8e07043ed4eda8ede8c28cffe00beac2f7dac284347  apple/v4/ap-mixed-extended.tsv
ba642420e32896e2bead4a99e0f090773748c4cd8ba89055ece8bb826d730ca7  apple/v4/ap-mixed-holdout-direct.tsv
fa00dc6bebc130b937ebb411daf5198fbd6e1976ed2992d41ee8c4a8261251b3  apple/v4/ap-mixed-holdout.tsv
8f018b96d93d3dc2e4588ba1a87503e919afbfdc84692294a79df844a58c00d3  apple/v4/ap-mixed-scale-direct.tsv
28badd6c5cfe77af8bd6f203cb808c18a56b08f5ffa7e9108f2ea676dff8cbd9  apple/v4/ap-mixed-scale.tsv
ca66e6986bb3b33bc0c6864d44955e49b543ff5a683ada4311becd713834b711  apple/v4/ap-mixed-stress-direct.tsv
047c310414c2c4183e14948b8ddebc36c2f2a4c6deee2a28389f3381a130c474  apple/v4/ap-mixed-stress.tsv
3dc628c474b6abdfb424d791fbcea1c02a61b61d4256ff84b6958e6b8884b1a2  apple/v4/ap-mixed.tsv
432d68bc1b9f093cbde192dfc61dd3d14aa6543f9913f88bc37f6727232aba4b  apple/v4/ap-pairs.tsv
8dc0f45a78f2fe09b0f6ff758523946748632c831a0c0d964ee61ab68df4331c  apple/v4/ap-plane.tsv
c8a9858d73e6f969e05ba88f44d641964d6752254a3913ae05670b7c1508bbc1  apple/v4/ap-rgb.tsv
24042d4a0ba45f3fd05b2dfb061baa777da803e048daa7609a189af840e1a5f7  apple/v4/ap-scale-direct.tsv
e4d90ca358ec82f03ef54fbd68b41b8d1663eb8c48f6fcc747ba1aeb8e0900b4  apple/v4/ap-scale.tsv
6a10d51550c966ce1fbf9f40067a4f0203e82acf4aa3685ebc63ee5297a9142f  apple/v4/ap-short.tsv
f697dc4761dbe25ce8358dec43f99cf4999c93b175c7136bf24174175038eb74  apple/v4/ap-solo.tsv
10ad8c11f6c4b77ffd1a5258bc5c983dedc834661cd99ce601ec64a0e0dd07f0  apple/v4/ap-stress-direct.tsv
a2c65401fca50405c38f5e8abd55f67e09227a1744c1ef6c97ba895d99b83f6b  apple/v4/ap-stress.tsv
879c1bd32d44fd055c1df61fc49193c235b3f23cb91a7579fcbed735560f80c8  apple/v4/ap-third-direct.tsv
572433b54c58cb9bb56d901e749ba86b162874ba68c2a5fd1d51e31a44ddfde2  apple/v4/ap-third.tsv
368bf48e918b80034b64bd054326ee543913af28b450c53c03e742c6decaefde  apple/v4/repeat/ap-core-direct.tsv
a35be310aa1b89f415c3ac42e09cb719f25fee2272b8b03b6592397adf851b65  apple/v4/repeat/ap-core.tsv
faa0397166a2a73fc9adb48e99584b825a0959bd1707a1e10a0d653345aec8db  apple/v4/repeat/ap-mixed-core-direct.tsv
d5fb6d3de3932b1454dc73f28140a92319af3b89e220237aa58fbd30b85c14a9  apple/v4/repeat/ap-mixed-core.tsv
21accd32165f5210c9b10ecf76c48799f3ac442988a65549fab52031038f9638  apple/v4/repeat/ap-mixed-scale-direct.tsv
efb655ea180872e28c3c2314621ded329fe4b187a34d2af46c8b747f6b83718f  apple/v4/repeat/ap-mixed-scale.tsv
6c31af20263702ad2367709683de6e1a4f87323a0b2db1e189242e38c8e8eba0  apple/v4/repeat/ap-scale-direct.tsv
866e48353eb72283a03e23602660b8daad2bccaefcb17eddb89d50b288591940  apple/v4/repeat/ap-scale.tsv
7649f31977de8b98d9f159e7b780ea28732f26f8911e056388c54d0be87d3857  android/v4/an-bands-direct.tsv
19656766354dd3ca32d28827bdfc38efbedd896e26cbd41c0be9b27a84e20f65  android/v4/an-bands.tsv
c106e57a0e13143a847384e52ec5f7ebd51f12a958d4a1fb0f5b9c433603181a  android/v4/an-blind-direct.tsv
874ad0c110c1520ffd6c9af52398e870d1fc8227dc7b357804d8b5b9ccf9f728  android/v4/an-blind.tsv
0cde93c84b4c8b74f1bc53be0b817b3aba40103c857d1ae1b2832dc9ea05f759  android/v4/an-core-direct.tsv
6cbe80a34debe4e24c5e084a229b26af459a7e786783e3ce729cd52d70a9ab04  android/v4/an-core.tsv
1537e68a1eae0b01288d7e359a10512b551912962afc3c35292e7dc3bc037d6e  android/v4/an-extended-direct.tsv
cdda175312afd0719078e7f41e205b4cc557844d2401b9199f9a070e0c98a010  android/v4/an-extended.tsv
d07f17a9ca0664d4a9c87cc853af42d3bf6b793d9d5f368c1bd4e390b967c61d  android/v4/an-holdout-direct.tsv
e040318e3c4dce08331cd9d47091de580c33d11483bd563a0f54fafb506915b5  android/v4/an-holdout.tsv
97e48c4da1c5555e821333c6990951ee30f6b87a2de728ac0d503d30c5cb3acd  android/v4/an-mixed-direct.tsv
ccb14460f0f486f75f81c12150f1947dda90be7059910cb6ec2fea94328126db  android/v4/an-mixed.tsv
70313c0456e2a1a141ea0f97676e45e424a6fd7c681fefa978a4e629ad1c080d  android/v4/an-scale-direct.tsv
b9539c5a2e2ebebd4a843beda9b760fcfb379fc950867c791aa9e9a9778d8bb3  android/v4/an-scale.tsv
814af0dd529dfe2121024578d9c5ccb1297a54abadc1d250bae64d561bce9d2d  android/v4/an-stress-direct.tsv
3421c11a45cad3c17cc8790e6cb15970dbfcbea345e4e8649f322f3b642607bc  android/v4/an-stress.tsv
0169891878d86ec96e39a36f55f39bc8989bbff46fcb8071a7a6fe544cce1a4a  android/v4/an-third-direct.tsv
d798c8f7e9fb48835f8b348274e17487dd6ab828ee462a0f70611547e90a2a83  android/v4/an-third.tsv
9180f37bbd8722b1866fccd4a431428f66b428a0819296d7bdea50bd40d57316  android/v4/repeat/an-scale-direct.tsv
8af628c44b7fe054e23631392da4e750c55172d7959378f687b4f926621f67be  android/v4/repeat/an-scale.tsv
```

</details>
