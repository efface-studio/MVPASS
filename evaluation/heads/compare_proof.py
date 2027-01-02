"""Human-readable counts and full order fingerprints; no embedded machine paths."""

from compare_plan import PLATFORMS
from observations import check

ENGINES = {
    "ap": "Apple · Mac",
    "an": "Android 에뮬레이터",
    "iphone-replay": "iPhone 17 Pro 합성 재생",
}
STUDIES = {
    "core": "기본 6종",
    "third": "3차",
    "fourth": "4차",
    "fifth": "5차",
    "scale": "등록 인원 변화",
}
HASHES = {
    "input_order_sha256": "촬영 자료 순서",
    "frame_order_sha256": "프레임 처리 순서",
    "registration_order_sha256": "등록 시도 순서",
    "registrations_sha256": "등록 결과 정렬",
    "rosters_sha256": "명단 정렬",
    "decision_order_sha256": "대조 순서",
    "verdicts_sha256": "선택 결과 정렬",
}


def named(row):
    name = row["version"]
    if row["engine"] == "iphone-replay":
        for order, label in (
            ("baseline-first", "기존 먼저"),
            ("candidate-first", "후보 먼저"),
        ):
            if name.endswith("-" + order):
                return (
                    ENGINES[row["engine"]]
                    + " / "
                    + name.removesuffix("-" + order)
                    + " · "
                    + label
                )
    role = {
        "baseline-first": "기존 먼저",
        "candidate-first": "후보 먼저",
        "original": "기존",
    }.get(row["version"], row["version"])
    return ENGINES[row["engine"]] + " / " + role


def blocked(rows):
    total = sum(r["total"] for r in rows)
    if not total:
        return "미검증"
    return f"{sum(r['blocked'] for r in rows):,} / {total:,}"


def passed(values):
    observed = [int(v) for v in values if v is not None]
    if not observed:
        return "미검증"
    unavailable = len(values) - len(observed)
    return f"{sum(observed)} / {len(observed)}" + (
        f" (미검증 {unavailable})" if unavailable else ""
    )


def overview(rows):
    yield "## 후보별 판정"
    yield ""
    yield "기준 충족 칸은 카메라와 집단별로 본인 일치 또는 명시적 거부가 95% 이상인 경우다. 다른 열은 명단마다 대조한 전체 횟수 중 오선택 건수를 표시한다. 실제 운영 시의 오인증 확률로 해석할 수 없다."
    yield ""
    yield "| 시험 | 기준 충족 칸 | 정적 오선택 | 순서 변경 오선택 | 혼합 입력 승인 | 연속 인증 오선택 |"
    yield "| --- | ---: | ---: | ---: | ---: | ---: |"
    for c in rows["versions"]:
        if c["version"] == "locked":
            continue

        def select(table, key=(c["engine"], c["version"])):
            return [
                r for r in rows.get(table, []) if (r["engine"], r["version"]) == key
            ]

        targets = [r["after_meets_95"] for r in select("cells")] + [
            r["meets_95"] for r in select("fresh_cells")
        ]
        scores = [
            blocked(select(t))
            for t in ("security", "repeat_summary", "mixed_summary", "motion")
        ]
        yield "| " + " | ".join([named(c), passed(targets), *scores]) + " |"
    yield ""
    yield "최초 입력의 주 명단만 기준 충족 칸에 포함한다. 카메라·명단별 추가 집단은 `scope_detail.csv`, 거리별 동적 미달은 `motion_distances.csv`에서 확인한다. 각 후보의 시험 범위가 달라 분모가 다를 수 있다."
    yield ""
    yield "혼합 입력은 같은 촬영 조건의 다른 방문 기록으로 세 관측 중 하나를 바꾼 검사다. 단독·앞사람 교체·등거리 장면을 분리한다. 후보가 누구든 한 명을 선택하면 배포할 수 없다."
    for r in rows.get("repeat_mixed_summary", []):
        yield ""
        yield (
            f"{named(r)}의 {STUDIES[r['study']]} 혼합 관측을 다른 카메라 순서로 별도 재검사했다. "
            f"{r['total']:,}건 중 오선택은 {r['blocked']:,}건이다. 최초 실행과 비교해 "
            f"판정이 달라진 경우는 직접 대조 {r['changed_direct']:,}건, 후보 {r['changed_candidate']:,}건이다."
        )
    yield ""
    yield "연속 인증의 분모에는 같은 영상의 명단별 반복, 표본 부족과 미완료가 포함된다. 오선택 0건만으로 등록·인증이 정상 동작한다고 판단할 수 없다. 연속 등록과 인증의 성공·미완료 내역은 `motion.csv`에 있다."
    yield ""


def source_reference(row):
    engine, version, study = row["engine"], row["version"], row["study"]
    prefix = PLATFORMS[engine]
    if version == "original":
        check(not row["direct"] and not row["repeat"], "invalid original proof")
        name = f"{engine}-{study}-before.tsv"
        return f"{prefix}/{name}", f"original/{name}"
    name = f"{engine}-{study}" + ("-direct" if row["direct"] else "") + ".tsv"
    directory = ("" if version == "v1" else version + "/") + (
        "repeat/" if row["repeat"] else ""
    )
    return f"{prefix}/{directory}{name}", f"{version}/" + (
        "repeat/" if row["repeat"] else ""
    ) + name


def proofs(rows, digests):
    for r in rows.get("orders", []):
        path, source = source_reference(r)
        role = (
            "직접 대조"
            if r["direct"]
            else "기존 방식"
            if r["version"] == "original"
            else "후보"
        )
        step = "순서 변경" if r["repeat"] else "최초"
        yield f"### {STUDIES[r['study']]} · {named(r)} · {step} · {role}"
        yield ""
        yield f"카메라 순서는 `{r['camera_order']}`이다. 원본의 시험 자료 기준 경로는 `{path}`이다."
        yield ""
        yield "| 비교 항목 | SHA-256 |"
        yield "| --- | --- |"
        yield f"| 원본 로그 | `{digests[source]}` |"
        for field, label in HASHES.items():
            yield f"| {label} | `{r[field]}` |"
        yield ""


def phone_notes(rows, digests):
    yield "## iPhone 17 Pro 실기기 합성 재생"
    yield ""
    yield "동일한 720회 방문을 실행본마다 따로 대조했다. 시간은 방문별 3프레임 처리 시간의 합을 먼저 구한 뒤 계산했다. 카메라가 영상을 얻는 시간과 사용자의 동작, 명단 검색 및 서버 처리를 포함한 전체 인증 시간은 미검증이다. 판정 코드와 기기 계측 소스는 Git 커밋 기준, 내장 지문은 기기 실행 기록 기준이다."
    yield ""
    yield "| 실행 | 방식 | 주 명단 정답 | 추가 명단 포함 본인 일치 | 외부인 명시 거부 | 오선택 | 평균 | P95 |"
    yield "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |"
    for r in rows["phone_order"]:
        original = r["side"] == "before"
        key = r["version"]
        slot = key + "-original" if original else key
        (stats,) = (
            x
            for x in rows["phone_timing"]
            if x["version"] == key and x["side"] == r["side"] and x["camera"] == "all"
        )
        (result,) = (
            x
            for x in rows["security"]
            if x["version"] == slot and x["engine"] == r["engine"]
        )
        cells = [
            x
            for x in rows["cells"]
            if x["engine"] == r["engine"] and x["version"] == key
        ]
        score = sum(x[r["side"] + "_correct"] for x in cells)
        method = "기존" if original else "후보"
        yield (
            f"| {named(r)} | {method} | {score}/{stats['visits']} | {result['correct']:,}/{result['members']:,} | "
            f"{result['explicit_unknown']:,}/{result['nonmembers']:,} | {result['blocked']:,}/{result['total']:,} | "
            f"{stats['mean_ms']:.1f}ms | {stats['p95_ms']:.1f}ms |"
        )
    yield ""
    yield "명단이 여러 개면 같은 방문을 여러 번 대조한다. 위 표에서 주 명단과 추가 명단의 분모를 더하지 않는다. 기기 재생 조건별 시간은 `phone_timing.csv`, 처리 순서와 지문은 `phone_order.csv`에서 확인한다."
    yield ""
    for r in rows["phone_order"]:
        method = "기존" if r["side"] == "before" else "후보"
        path = f"{r['engine']}/{r['version']}/{r['side']}.tsv"
        source = (
            "기기 기록과 일치"
            if r["order_source"] == "declared"
            else "로그의 처리 순서에서 확인"
        )
        yield f"### {named(r)} · {method}"
        yield ""
        yield f"재생 순서 `{r['camera_order']}` ({source}). 판정 소스 `{r['judge']}`, 계측 소스 `{r['runner'] or '미기재'}`."
        yield ""
        yield "| 비교 항목 | SHA-256 |"
        yield "| --- | --- |"
        yield f"| 내장 빌드 지문 | `{r['build']}` |"
        yield f"| 점수 포함 Q행 전체 정렬 | `{r['scored_sha256']}` |"
        yield f"| `{path}` | `{digests[path]}` |"
        for field, label in HASHES.items():
            yield f"| {label} | `{r[field]}` |"
        yield ""


def enrollment_notes(items):
    yield "## 합성 깊이 보완 후 1회 등록 시험"
    yield ""
    yield "같은 여덟 인물에 조명 다섯 조건을 적용했다. 30Hz는 15Hz와 시점을 공유한다. P95는 각 조명에서 등록된 8명 이하를 대상으로 하므로 그 그룹의 최대 영상 경과 시간과 같다. 실제 처리 지연을 측정한 값은 아니다."
    yield ""
    yield "| 시험 | 등록 보완 | 거리 | 관측 빈도 | 완료 | 95% 충족 조건 | 진행률 초기화 | 가장 오래 걸린 완료 |"
    yield "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |"
    groups = sorted({(named(r), r["supplement"], r["mm"], r["hz"]) for r in items})
    for key in groups:
        data = [
            r
            for r in items
            if not r["control"] and (named(r), r["supplement"], r["mm"], r["hz"]) == key
        ]
        who, version, mm, rate = key
        max_ms = max((r["p95_ms"] for r in data if r["registered"]), default=None)
        longest = f"{max_ms / 1000:.3f}초" if max_ms else "해당 없음"
        yield (
            f"| {who} | `{version[:8]}` | {mm / 1000:g}m | {rate}Hz | "
            f"{sum(r['registered'] for r in data)} / {sum(r['attempts'] for r in data)} | "
            f"{sum(r['meets_95'] for r in data)} / {len(data)} | "
            f"{sum(r['progress_zero_attempts'] for r in data)} | {longest} |"
        )
    yield ""
    yield "거리·노출 전체 결과는 `enrollment_light.csv`, 미완료 표본은 `enrollment_unfinished.csv`에 있다. 평면·깊이 누락·RGB 재생은 등록 완료율에 포함하지 않는다. 해당 재생 결과로 위변조 차단율을 추정할 수 없다."
    yield ""


def continuation_notes(items):
    yield "## 같은 등록 세션에서 고개를 한 번 더 돌린 결과"
    yield ""
    yield "기존 빈 명단 등록에서 원거리 영상만 연장했다. 같은 시도의 5초 내 완료와 총 10.2초 안에 끝난 경우를 나눴다. 연장 결과는 첫 동작의 분모에 더하지 않는다. P95는 완료된 시도의 영상 경과 시간이다. 정면 간격은 촬영 완료 중 정면 세 표본의 시각 요건까지 충족한 수다. 후속 중복 검사는 별도 실험이다."
    yield ""
    yield "| 시험 | 연장 생성기 | 거리 | 관측 빈도 | 5초 안에 완료 | 두 번째 회전에서 추가 | 총 완료 | 정면 간격 충족 | 미완료 | P95 |"
    yield "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
    cases = [r for r in items if not r["control"]]

    def group(r):
        return named(r), r["revision"], r["mm"], r["hz"]

    for key in sorted({group(x) for x in cases}):
        batch = [x for x in cases if group(x) == key]
        times = sorted(x["end_ms"] for x in batch if x["registered"])
        person, revision, mm, hz = key
        p95 = (
            f"{times[(95 * len(times) - 1) // 100] / 1000:.3f}초" if times else "미완료"
        )
        yield (
            f"| {person} | `{revision[:8]}` | {mm / 1000:g}m | {hz}Hz | "
            f"{sum(r['within_5s'] for r in batch)} / {len(batch)} | {sum(r['added'] for r in batch)} | "
            f"{len(times)} / {len(batch)} | {sum(r['front_continuous'] for r in batch)} / {len(batch)} | "
            f"{sum(r['unfinished'] for r in batch)} | {p95} |"
        )
    yield ""
    negative = [x for x in items if x["control"]]
    yield (
        f"평면·깊이 누락·RGB 재생 {len(negative)}회 중 등록된 횟수는 {sum(x['unsafe'] for x in negative)}회다. "
        "고정 RGB 영상의 무작위 지시는 달라질 수 있다. 원거리 영상의 완료 여부와 부족한 방향은 `registration_continuation.csv`에서 확인할 수 있다."
    )
    yield ""


def sequence_notes(items):
    yield "## 다섯 방향 촬영을 마친 뒤 중복을 검사하면"
    yield ""
    yield "동일한 8명의 합성 영상에서 촬영 중 중복 검사와 촬영 후 중복 검사를 비교했다. 새 사람은 가상 명단에 추가 가능한 횟수, 같은 사람은 중복 등록을 차단한 횟수다. 실제 회원 등록·출석을 수행하지 않았다."
    yield ""
    labels = {
        "solo": "첫 등록",
        "other": "이미 한 명이 있을 때 다른 사람",
        "ascending": "여덟 명 정순",
        "descending": "여덟 명 역순",
        "repeat": "같은 사람 · 같은 영상",
        "alternate": "같은 사람 · 다른 거리",
    }
    for key in sorted({(named(x), x["revision"]) for x in items}):
        subset = [x for x in items if (named(x), x["revision"]) == key]
        yield f"### {key[0]} · 추가 판독 `{key[1]}`"
        yield ""
        yield "| 경우 | 촬영 중 판정 | 촬영 후 판정 | 촬영 후 판정에서 미완료 |"
        yield "| --- | ---: | ---: | ---: |"
        for item, name in labels.items():
            group = [x for x in subset if x["role"] == item]
            total = sum(x["attempts"] for x in group)
            first = sum(x["before_new"] + x["before_duplicate"] for x in group)
            second = sum(x["eligible_new"] + x["duplicate_blocked"] for x in group)
            left = sum(x["unfinished"] for x in group)
            yield f"| {name} | {first} / {total} | {second} / {total} | {left} |"
        yield ""
        controls = [x for x in subset if x["role"].startswith("negative-")]
        yield (
            f"평면·깊이 누락·RGB 재생 {sum(x['attempts'] for x in controls)}회 중 "
            f"{sum(x['unfinished'] for x in controls)}회는 미완료로 명시적 거절에 포함하지 않았다. "
            f"촬영 후 판정 전체 {sum(x['attempts'] for x in subset)}회 중 진행률이 하락한 시도 "
            f"{sum(x['dropped'] for x in subset)}회, 0으로 초기화한 시도 {sum(x['reset'] for x in subset)}회, "
            f"잘못된 중복 처리·조기 판정·대조 입력 통과는 총 {sum(x['unsafe'] for x in subset)}회다."
        )
        yield ""
    yield "역할별 결과는 `registration_sequence.csv`, 촬영 과정에서 처음 차이가 난 방향은 `registration_change.csv`, 공통 입력과 판독 결과의 지문은 `registration_source.csv`에 있다."
    yield ""


def gallery_notes(items):
    names = {"front": "정면 보완", "base": "다각도", "pool": "강제 조합"}
    method = {
        "review": "두 방식 모두 동의",
        "region": "다중 근거 진단",
        "direct": "기존 직접 대조",
    }
    yield "## 여덟 인물의 연속 등록 진단"
    yield ""
    yield "정적 대조나 실기기 인증과 별도로 시행했다. 같은 인물의 4개 등록 거리와 두 가지 등록 순서가 포함된다. 앞선 등록에서 보류된 사람과 외부인을 분리한다. 강제 조합은 실제로 허용된 다인 명단으로 취급하지 않는다."
    yield ""
    yield "| 시험 | 명단 | 방식 | 본인 일치 | 외부인 명시 거부 | 등록 보류자 명시 거부 | 오선택 |"
    yield "| --- | --- | --- | ---: | ---: | ---: | ---: |"
    for r in items:
        held = f"{r['held_rejected']} / {r['held']}" if r["held"] else "해당 없음"
        yield (
            f"| {named(r)} | {names[r['arm']]} | {method[r['method']]} | "
            f"{r['correct']} / {r['members']} | {r['external_rejected']} / {r['external']} | "
            f"{held} | {r['wrong']} |"
        )
    yield ""
    yield "외부인 전원이 보류된 경우의 명시 거부율은 0%다. 다중 근거 진단의 일치 수를 동시 승인 건수로 해석할 수 없다. 등록·재등록·대조·판정 근거는 `gallery_*.csv`에 있다."
    yield ""


def target_notes(rows):
    yield "## 개발 자료에서 99.8% 목표 확인"
    yield ""
    yield "첫 판독에서 본인과 명단 밖 방문자의 명시적 거부를 각각 집계했다. 거리 동률은 정답률에서 분리하되 오선택 점검에 포함한다. 모호·불일치·미완료는 분모에 남긴다. 같은 방문을 여러 명단에 대조한 결과로, 실사용자의 인증률은 미검증이다."
    yield ""
    yield "두 플랫폼에서 공개한 여덟 묶음만 집계했다. 4·5차 독립 시험 및 반복 재생은 뺐다. 성적을 확인한 뒤 99.8% 이상인 묶음만 선별하면 선택 편향이 발생한다. 전체 판단에는 선별 전 결과를 사용한다."
    yield ""
    yield "| 플랫폼 | 선별 기준 | 묶음 | 전체 정답 | 본인 일치 | 명단 외 명시 거부 | 동률 | 오선택 |"
    yield "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |"
    for r in rows:
        engine = {"ap": "Apple 4C", "an": "Android 4D", "combined": "두 플랫폼"}[
            r["engine"]
        ]
        label = {
            "all": "선별 전",
            "met_total": "전체 99.8% 이상",
            "met_both": "둘 다 99.8% 이상",
        }[r["subset"]]
        counts = [
            f"{r[a]:,}/{r[b]:,}" if r[b] else "미검증"
            for a, b in (
                ("included", "available"),
                ("hits", "eligible"),
                ("correct", "members"),
                ("explicit_unknown", "nonmembers"),
            )
        ]
        yield (
            "| "
            + " | ".join(
                [engine, label, *counts, f"{r['ties']:,}", f"{r['blocked']:,}"]
            )
            + " |"
        )
    yield ""
    yield "세부 자료는 `target_studies.csv`에서 묶음별로, `target_rosters.csv`에서 명단별로 확인할 수 있다. 정답 수에 500을 곱한 값이 분모에 499를 곱한 값 이상일 때만 통과다."
    yield ""


def document(rows, digests):
    lines = [
        "# 합성 얼굴 대조 결과와 재현 기록",
        "",
        "[비교 화면](index.html) · [검사별 표](evidence.zip) · [파일 지문](sha256.txt)",
        "",
        "실제 카메라로 촬영한 방문자의 인증률과 영상·사진 공격 차단 성능은 미검증이다. 표본 부족, 미완료, 모호한 결과, 관측 불일치를 성공으로 세지 않았다.",
        "",
        *overview(rows),
        "## 자료 구분",
        "",
        "시험 범위와 코드 버전은 `versions.csv`, 촬영 묶음과 판독 파일의 지문은 `fingerprints.csv`에 있다. 파일 경로는 시험 원본 보관 위치 기준이다. 사용자 장치 정보와 원본 얼굴 특징 벡터를 이 결과에 포함하지 않았다.",
        "",
        "최초 검증에 사용한 묶음만 `independent`로 표기한다. 공개된 뒤 반복한 촬영과 재검사는 독립 방문 수에 더하지 않았다. 등록이 보류된 사람과 처음 나타난 사람은 서로 다른 집단이다.",
        "",
    ]
    if rows.get("target_subsets"):
        lines.extend(target_notes(rows["target_subsets"]))
    if rows.get("phone_order"):
        lines.extend(phone_notes(rows, digests))
    if rows.get("enrollment_light"):
        lines.extend(enrollment_notes(rows["enrollment_light"]))
    if rows.get("registration_continuation"):
        lines.extend(continuation_notes(rows["registration_continuation"]))
    if rows.get("registration_sequence"):
        lines.extend(sequence_notes(rows["registration_sequence"]))
    if rows.get("gallery_summary"):
        lines.extend(gallery_notes(rows["gallery_summary"]))
    if rows.get("orders"):
        lines.extend(
            [
                "## 명단과 순서의 지문",
                "",
                "같은 시험에서 카메라 실행 순서를 바꾸면 순서 지문은 달라진다. 명단과 선택 결과는 정렬한 뒤 비교하므로 순서만 바뀌면 같은 값이 나온다. 원본 파일 내용은 처리 시간 때문에 달라질 수 있다.",
                "",
            ]
        )
        lines.extend(proofs(rows, digests))
    return "\n".join(lines)
