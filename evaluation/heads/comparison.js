"use strict";

(() => {
  const data = window.comparisonData;
  if (!data?.candidates?.length) return;
  const id = key => document.getElementById(key);
  const el = (tag, content, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.append(content);
    return node;
  };
  const engines = { ap: "Apple · Mac", an: "Android", "iphone-replay": "iPhone 17 Pro" };
  const orders = { "baseline-first": "기존 먼저", "candidate-first": "후보 먼저" };
  const cameras = {
    hd: "HD", fhd: "FHD", upright: "세로 FHD", wide: "광각 FHD", five: "5 MP", fast: "FHD 60fps",
  };
  const groups = { member: "본인 일치", unseen: "미등록 거부", held: "보류자 거부", novel: "신규 거부" };
  const samples = { core: "기본 6조건", holdout: "1차 방문", blind: "2차 방문" };
  const studies = { ...samples, third: "3차 새 명단", fourth: "4차 새 명단", fifth: "5차 신규 인물", scale: "인원별 추가 검사", extended: "확장 명단", stress: "조명·다인", bands: "거리 변화" };
  const poses = {
    front: "정면", right: "오른쪽", left: "왼쪽", up: "위", down: "아래", entry: "입구",
    spectacles: "안경", window: "옆빛", backlit: "역광", distant: "원거리",
    control: "정면 기준", glasses: "안경", backlight: "역광", dim: "약광", turn: "먼 거리·회전",
  };
  const motion = {
    "ap-rgb": "RGB · FHD", "an-motion": "RGB · FHD", "ap-short": "RGB · HD", "an-short": "RGB · HD",
    "ap-mesh": "합성 깊이", "ap-absent": "깊이 누락", "ap-plane": "평면 깊이", "ap-laps": "연장 동작",
    "ap-solo": "단독 등록", "ap-pairs": "단독 명단별 대조",
  };
  const n = x => x.toLocaleString("ko-KR");
  const percent = (x, y) => (100 * x / y).toFixed(1).replace(/\.0$/, "") + "%";
  const ratio = (x, y) => y ? n(x) + " / " + n(y) : "—";
  const paired = (x, key) => ratio(x["before_" + key], x.before_total) + " → " + ratio(x["after_" + key], x.after_total);
  const sum = (list, key) => list.reduce((x, item) => x + item[key], 0);

  function buttons(groupId, items, selected, change) {
    const group = id(groupId);
    group.replaceChildren();
    Object.entries(items).forEach(([key, label]) => {
      const button = el("button", label);
      button.type = "button";
      button.dataset.value = key;
      button.setAttribute("aria-pressed", String(key === selected));
      button.addEventListener("click", () => {
        if (key === selected) return;
        change(key);
        group.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      group.append(button);
    });
  }

  function table(title, headings, rows) {
    const wrapper = el("div", null, "scroll");
    const out = el("table");
    out.append(el("caption", title));
    const head = out.createTHead().insertRow();
    for (const text of headings) {
      const cell = el("th", text);
      cell.scope = "col";
      head.append(cell);
    }
    const body = out.createTBody();
    for (const row of rows) {
      const line = body.insertRow();
      row.forEach((content, col) => {
        const cell = el(col === 0 ? "th" : "td", content);
        if (col === 0) cell.scope = "row";
        cell.dataset.name = headings[col];
        line.append(cell);
      });
    }
    wrapper.append(out);
    return wrapper;
  }

  function summary(section) {
    const s = section.summary;
    const main = el("div", null, "totals");
    for (const row of section.cohorts) {
      const cell = el("div");
      cell.append(el("b", groups[row.cohort] + " · " + row.subjects.split("").join("·")));
      const before = el("span", percent(row.before_correct, row.before_total));
      const after = el("strong", percent(row.after_correct, row.after_total));
      cell.append(before, el("span", "→"), after, el("small", paired(row, "correct")));
      main.append(cell);
    }
    id("overview").replaceChildren(main);
    id("threshold").textContent = "95% 이상 " + section.passed + " / " + section.matrix.length + "칸";
    const stats = [
      ["특징 추출", ratio(s.before_extracted, s.before_frames), ratio(s.after_extracted, s.after_frames)],
      ["위변조 점수 기록", ratio(s.before_pad_scores, s.before_frames), ratio(s.after_pad_scores, s.after_frames)],
      ...["mean", "p95"].map((key, index) => [index ? "프레임 P95" : "프레임 평균", ...["before", "after"].map(side =>
        s[side + "_frame_ms_" + key].toFixed(2) + " ms")]),
    ];
    id("frames").replaceChildren(table("같은 방문의 분석 프레임", ["기록", "기존", "후보"], stats));
  }

  function details(cell) {
    const panel = id("detail");
    const title = el("h4", cameras[cell.camera] + " · " + groups[cell.cohort] + " (" + cell.subjects.split("").join("·") + ")");
    title.id = "celltitle";
    const cases = [["정답", "correct"], ["오선택", "wrong_identity"], ["본인 거부", "rejected_member"],
      ["모호", "ambiguous"], ["불일치", "changed"], ["표본 부족", "incomplete"]];
    const stats = el("dl");
    for (const [name, key] of cases) {
      const pair = el("div");
      pair.append(el("dt", name), el("dd", cell["before_" + key] + " → " + cell["after_" + key]));
      stats.append(pair);
    }
    panel.replaceChildren(title, stats, el("p", "전체 " + cell.after_total + "회 중 새로 맞힌 방문 " +
      cell.gained + "회 · 새로 틀린 방문 " + cell.lost + "회 · 두 번 모두 실패 " + cell.still_wrong + "회"));
  }

  function matrix(section) {
    const initial = section.matrix.reduce((x, y) => y.after_rate < x.after_rate ? y : x);
    const rows = [];
    for (const [camera, label] of Object.entries(cameras)) {
      const row = [label];
      for (const group of section.cohorts) {
        const x = section.matrix.find(item => item.camera === camera && item.cohort === group.cohort);
        const a = percent(x.before_correct, x.before_total);
        const b = percent(x.after_correct, x.after_total);
        const btn = el("button", null, x.after_meets_95 ? "ok" : "low");
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(x === initial));
        btn.setAttribute("aria-controls", "detail");
        const status = x.after_meets_95 ? "기준 충족" : "기준 미달";
        btn.setAttribute("aria-label", [label, groups[group.cohort], "기존 " + a, "후보 " + b, status].join(", "));
        btn.append(el("span", a + " → "), el("b", b), el("small", ratio(x.after_correct, x.after_total) + (x.after_meets_95 ? "" : " 미달")));
        btn.addEventListener("click", () => {
          id("rates").querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
          btn.setAttribute("aria-pressed", "true");
          details(x);
          if (window.matchMedia("(max-width: 740px)").matches) {
            id("sheet").prepend(id("detail"));
            id("sheet").showModal();
          }
        });
        row.push(btn);
      }
      rows.push(row);
    }
    id("rates").replaceChildren(table("기존 대비 후보 정답률과 후보 정답 수",
      ["입력", ...section.cohorts.map(x => groups[x.cohort])], rows));
    details(initial);
  }
  function diagnostics(section) {
    const region = id("conditions");
    const axes = section.study === "core" ? [["자세", section.scenes], ["거리", section.distances]]
      : [["장면", section.scenes]];
    region.replaceChildren();
    for (const [label, items] of axes) {
      region.append(table(label + "별 전체 방문", [label, "기존 정답", "후보 정답", "오선택", "보류·부족"],
        items.map(x => [
          label === "거리" ? n(x.label / 1000) + "m" : poses[x.label],
          ratio(x.before_correct, x.before_total), ratio(x.after_correct, x.after_total),
          x.after_wrong_identity, x.after_ambiguous + x.after_changed + x.after_incomplete,
        ])));
    }
  }

  function rosterScores(current, target, fields = Object.keys(groups)) {
    const main = [];
    for (const [camera, name] of Object.entries(cameras)) {
      const cells = current.filter(x => x.camera === camera);
      const scores = fields.map(key => {
        const x = cells.find(item => item.cohort === key);
        if (x.meets_95 == null) return "미검증";
        const label = [percent(x.hits, x.total), "(" + ratio(x.hits, x.total) + ")"].join(" ");
        return el("b", label, x.meets_95 ? "" : "bad");
      });
      main.push([name, el("span",cells[0].roster,"roster-names"), ...scores]);
    }
    const passed = current.filter(x => x.meets_95).length;
    const counted = current.filter(x => x.meets_95 != null).length;
    target.append(table("카메라별 기준 충족 " + ratio(passed, counted) + "칸" +
      (current.length === counted ? "" : " · 미검증 " + (current.length - counted) + "칸"),
      ["입력", "명단", ...fields.map(k => {
        if (current[0].study === "fifth" && (k === "unseen" || k === "novel")) {
          return k === "unseen" ? "미등록 1조 거부" : "미등록 2조 거부";
        }
        return groups[k];
      })], main));
  }
  function memberCheck({ engine, version, study }, names, target, details) {
    const results = data.galleryMembers
      .filter(x => x.engine === engine && x.version === version && x.study === study)
      .sort((a, b) => a.correct / a.comparisons - b.correct / b.comparisons ||
        b.unmatched_visits - a.unmatched_visits);
    if (!results.length) return;
    const first = results[0];
    if (first.correct * 100 < first.comparisons * 95) {
      const text = el("p", null, "member-note");
      text.append(el("strong", "가장 낮은 본인 일치 · " + first.subject + " · " + names[first.scene]));
      const status = first.primary_visits ? "주 명단에서 본인으로 평가한 촬영은 " +
        n(first.primary_visits) + "건이에요." : "이 인물은 주 명단에 없어 위의 본인 일치율에 포함되지 않아요.";
      text.append(" " + status + " 같은 조건의 촬영 " + n(first.visits) + "건을 이 인물이 등록된 명단들과 대조해 " +
        n(first.comparisons) + "번 중 " + n(first.correct) + "번 본인을 찾았어요.");
      target.append(text);
    }
    const info = el("details", null, "member-coverage");
    info.append(el("summary", "인물별로 본인을 찾지 못한 장면 확인"));
    info.append(el("p", "등록된 사람마다 어떤 명단에서도 본인을 찾지 못한 촬영 수와 명단별 대조 수를 구분했어요. 같은 촬영이 여러 명단에서 실패해도 촬영은 한 번만 세요."));
    const misses = results.filter(x => x.correct !== x.comparisons);
    if (misses.length) {
      info.append(table("본인을 한 번 이상 찾지 못한 인물과 장면",
        ["인물 · 장면", "주 명단 포함", "전부 실패한 촬영", "본인 일치", "본인 거부", "보류", "미완료", "오선택"],
        misses.map(x => [x.subject + " · " + names[x.scene], ratio(x.primary_visits, x.visits),
          ratio(x.unmatched_visits, x.visits), ratio(x.correct, x.comparisons),
          n(x.rejected), n(x.held), n(x.incomplete), n(x.wrong)])));
    } else {
      info.append(el("p", "등록된 명단의 모든 방문에서 본인을 찾았어요."));
    }
    details.append(info);
  }

  function newGalleries(current, target) {
    rosterScores(current, target);
    const extra = el("details");
    extra.append(el("summary", "얼굴 크기와 장면에 따른 차이"));
    const rows = data.visibility.filter(x => x.version === current[0].version &&
      x.engine === current[0].engine && x.study === current[0].study);
    const names = {
      near: "가까이", far: "멀리", reading: "안경", sidelight: "측광",
      offset: "가까이·측광", eyewear: "안경", dusk: "약광·회전", above: "원거리·상하 기울기",
      counter: "근거리", doorway: "기울임", lenses: "안경", corridor: "2m",
    };
    for (const metric of ["projection", "scene"]) {
      const filtered = rows.filter(x => x.axis === metric);
      const isSize = metric === "projection";
      const lower = x => x.group.startsWith("<") ? 0 : parseInt(x.group.replace(/^≥/, ""), 10);
      if (isSize) filtered.sort((a, b) => lower(a) - lower(b));
      extra.append(table(isSize ? "얼굴 투영 폭별 판정" : "촬영 장면별 판정",
        [isSize ? "폭 (px)" : "장면", "특징 추출", "본인 일치", "명단 외 거부", "모호·불일치", "미완료", "오선택"],
        filtered.map(x => [isSize ? x.group : (names[x.group] || x.group), ratio(x.extracted, x.visits * 3),
          ratio(x.correct, x.members), ratio(x.explicit_unknown, x.nonmembers), n(x.ambiguous), n(x.incomplete), n(x.blocked)])));
    }
    extra.append(el("p", "같은 방문의 세 프레임에서 투영 폭의 중앙값을 썼어요. 카메라와 자세가 달라질 때 실제 검출기가 측정한 폭과 다를 수 있어요. 사람이 검출되지 않은 방문도 포함했어요."));
    const cases = document.createDocumentFragment();
    memberCheck(current[0], names, target, cases);
    target.append(extra, cases);
    const { engine, version, study } = current[0];
    const attempts = data.galleryScenes.filter(x => x.engine === engine && x.version === version && x.study === study);
    const coverage = el("details", null, "scene-coverage");
    coverage.append(el("summary", "다른 등록 명단에서도 같은 사람을 확인했나요?"));
    coverage.append(el("p", "주 명단을 포함해 같은 방문을 순차·단독·역순·최대 명단과 대조했어요. 명단과 등록 기기가 바뀔 때마다 다시 세므로 방문자 수와 달라요."));
    const scenes = Array.from(new Set(attempts.map(x => x.scene)));
    const columns = ["장면", "본인 일치", "본인 거부", "본인 보류·미완료", "명단 외 거부", "오선택"];
    const row = (scene, items) => {
      const total = key => sum(items, key);
      return [names[scene] || scene, ratio(total("correct"), total("members")), n(total("member_rejected")),
        n(total("member_ambiguous") + total("member_changed") + total("member_incomplete")),
        ratio(total("explicit_unknown"), total("nonmembers")), n(total("blocked"))];
    };
    for (const [label, subset] of [
      ["모든 명단", attempts], ["다른 카메라로 등록한 명단만", attempts.filter(x => x.scope === "cross")],
    ]) {
      coverage.append(table(label, columns, scenes.map(scene => row(scene, subset.filter(x => x.scene === scene)))));
    }
    coverage.append(el("p", "본인 거부는 명단에 있는 사람을 미등록자로 판단한 경우예요. 오선택은 명단 밖 사람이 승인되거나 본인을 다른 이름으로 선택한 경우예요."));
    target.append(coverage);
  }

  function repeatBreakdown(matches, target) {
    const result = data.repeats.find(matches);
    if (!result) return;
    const part = el("details");
    part.open = true;
    part.append(el("summary", "동일한 입력을 한 번 더 실행한 결과"));
    part.append(el("p", "같은 후보와 합성 사진으로 재현성을 확인했어요. 첫 실행과 두 번째 실행의 방문 수는 합치지 않았어요."));
    part.append(table("두 번째 실행 · 전체 명단", ["대조 수", "본인 일치", "명단 외 거부", "보류·부족", "오선택"],
      [[n(result.total), ratio(result.correct, result.members), ratio(result.explicit_unknown, result.nonmembers),
        n(result.ambiguous + result.incomplete + result.changed + result.empty),
        el("b", n(result.blocked), result.blocked ? "bad" : "")]]));
    if (result.study === "core") {
      const selected = data.repeatCore.filter(matches).map(x => ({
        camera: x.camera, cohort: x.cohort, roster: "AC",
        hits: x.after_correct, total: x.after_total, meets_95: x.after_meets_95,
      }));
      rosterScores(selected, part, ["member", "unseen", "held"]);
    } else if (result.study !== "scale") {
      rosterScores(data.repeatCells.filter(matches), part);
    }
    part.append(el("p", "두 실행에서 공통으로 확인한 대조 " + n(result.paired_queries) + "건 중 점수가 달라진 경우는 " +
      n(result.changed_scores) + "건이에요. 명단 추가·누락까지 포함해 판정이나 명단이 바뀐 대조는 " +
      n(result.changed_decisions) + "건, 처리 시간을 제외한 분석 기록이 달라진 프레임은 " +
      ratio(result.changed_frames, result.frames) + "장이에요."));
    target.append(part);
  }

  function orderDetails({engine, version}, study, target) {
    const certificates = data.orders.filter(x => x.engine === engine && x.study === study &&
      (x.version === "original" || x.version === version));
    if (!certificates.length) return;
    const audit = el("details", null, "orders");
    audit.append(el("summary", "입력 순서와 명단 지문 확인"));
    for (const key of new Set(certificates.map(x => x.camera_order))) {
      const rows = certificates.filter(x => x.camera_order === key);
      audit.append(el("p", key.split(",").map(k => cameras[k]).join(" → ")));
      const label = x => x.version === "original" ? "기존" : x.direct ? "직접 대조" : "후보";
      const brief = hash => el("code", hash.slice(0, 12));
      audit.append(table(rows[0].repeat ? "순서 변경 재검사" : "첫 실행",
        ["방식", "입력", "등록 순서", "명단", "판정"],
        rows.map(x => [label(x), brief(x.input_order_sha256), brief(x.registration_order_sha256),
          brief(x.rosters_sha256), brief(x.verdicts_sha256)])));
    }
    audit.append(el("p", "입력과 등록 순서는 재생 순서의 영향을 받아요. 명단과 판정은 정렬해 비교했어요. 이 화면에는 SHA-256의 앞 12자리를 표시해요. 전체 값은 결과 압축 파일의 orders.csv에 있어요."));
    target.append(audit);
  }

  function coreRepeat(candidate, study) {
    const target = id("core-repeat");
    target.replaceChildren();
    const matches = x => x.engine === candidate.engine && x.version === candidate.version && x.study === "core";
    target.hidden = study !== "core" || !data.repeats.some(matches);
    if (target.hidden) return;
    repeatBreakdown(matches, target);
    orderDetails(candidate, "core", target);
  }

  function renderFresh(candidate, sample) {
    const { engine, version } = candidate;
    const all = data.fresh.filter(x => x.engine === engine && x.version === version);
    id("fresh").hidden = !all.length;
    if (!all.length) return { missed: 0, absent: 0 };
    const choices = Object.fromEntries(all.map(x => [x.study, studies[x.study]]));
    const study = sample || Object.keys(choices).at(-1);
    buttons("roster-study", choices, study, key => renderFresh(candidate, key));
    const independent = candidate.independent.includes(study);
    id("roster-status").textContent = studies[study] + (independent ?
      " · 후보를 고정한 후 처음 확인한 자료예요." : " · 이전 검증에 쓴 자료를 다시 확인했어요.");
    const current = all.filter(x => x.study === study);
    const target = id("rosters");
    target.replaceChildren();
    if (study==="fifth") {
      const prior = data.identitySplit.filter(x=>x.set==="previous");
      const novel = data.identitySplit.filter(x=>x.set==="fifth");
      const nearest = field => Math.min(...novel.map(x=>x[field])).toFixed(2);
      target.append(el("p", "새 가상 인물 " + n(novel.length) + "명을 썼어요. N501~N506은 등록을 시도했고, N507·N508과 N509·N510은 처음 방문한 미등록 두 집단이에요."));
      target.append(el("p", "이전 " + n(prior.length) + "명과 새 인물 간에 얼굴 메시와 피부 재질 지문이 겹치지 않았어요. 앞면의 공통 정점 간 RMS 거리 최솟값은 이전 인물과 " +
        nearest("min_previous_rms_mm") + "mm, 새 인물 사이 " + nearest("min_fifth_rms_mm") + "mm예요. 실제 촬영한 사람의 차이를 측정한 값은 아니에요."));
    }
    newGalleries(current, target);
    repeatBreakdown(x => x.engine === engine && x.version === version && x.study === study, target);
    const source = el("details");
    source.append(el("summary", "기존 방식이 등록한 명단과 결과"));
    newGalleries(data.fresh.filter(x => x.engine === engine && x.study === study && x.version === "original"), source);
    target.append(source);
    orderDetails(candidate, study, target);
    const optics = el("details");
    optics.append(el("summary", "판정 전 입력 화질 검사"));
    optics.append(table("카메라별 방문 프레임의 기하와 밝기",
      ["입력", "화면 안", "93px 미만", "폭 범위 (px)", "최소 눈 간격", "최소 명암 차", "밝기 포화 최대"],
      data.optics.filter(x => x.study === study).map(x => [cameras[x.camera], ratio(x.inside, x.probes), n(x.under_93),
        x.min_face_px.toFixed(1) + "–" + x.max_face_px.toFixed(1), x.min_eyes_px.toFixed(1) + "px",
        x.min_contrast.toFixed(1), percent(x.max_clipped, 1)])));
    optics.append(el("p", "합성 모델의 얼굴 앞쪽 피부가 모두 화면 안에 있는지 확인했어요. 얼굴 중심부 밝기의 95백분위와 5백분위 차이, 0~2 또는 253~255인 픽셀 비중도 계산했어요. 이 수치만으로 개인을 구별할 수 있다고 단정할 수 없어요."));
    const overlap = data.overlap.filter(x => x.study === study);
    optics.append(el("p", "다른 얼굴을 같은 조건·시점에 촬영한 " + n(sum(overlap, "between_pairs")) +
      "쌍 중 " + n(sum(overlap, "within_noise")) +
      "쌍은 밝기 차이가 같은 방문에서 관측한 변화의 95백분위 이내였어요. " +
      "두 영상에서 얼굴 중앙의 밝기가 얼마나 비슷한지 알 수 있어요. 인증 성공률은 별도로 측정해야 해요."));
    target.append(optics);
    return { missed: all.filter(x => x.meets_95 === 0).length, absent: all.filter(x => x.meets_95 == null).length };
  }

  function growth(engine, version) {
    const current = row => row.engine === engine && row.version === version;
    const sizes = data.scale.filter(current);
    const area = id("sizes");
    const second = id("gallery-repeat");
    const first = id("gallery-review");
    first.replaceChildren();
    second.replaceChildren();
    area.hidden = sizes.length === 0;
    if (!sizes.length) return;
    const labels = { seq: "순차 등록", rev: "역순 등록", pool: "진단용 정순", back: "진단용 역순", single: "한 명씩 등록" };
    const count = x => x.min_count === x.max_count ? x.min_count : x.min_count + "–" + x.max_count;
    function tables(output, rows, reciprocal) {
      for (const [method, label] of Object.entries(labels)) {
        const set = rows.filter(x => x.method === method);
        const t = table(label + " · 등록 시도 인원과 실제 대조 인원", ["시도", "명단", "본인 일치", "명단 외 거부", "본인 거절", "보류·부족", "오선택"],
          set.map(x => [x.attempts + "명", count(x) + "명", ratio(x.correct, x.members), ratio(x.explicit_unknown, x.nonmembers),
            n(x.member_rejected), n(x.ambiguous + x.changed + x.incomplete + x.empty), el("b", n(x.blocked), x.blocked ? "bad" : "")]));
        if (method === "seq" || method === "single") {
          output.append(t);
        } else {
          const d = el("details");
          d.append(el("summary", label + " 결과 보기"), t);
          output.append(d);
        }
      }
      output.append(table("D와 O의 단독 명단 교차 대조", ["방문 → 등록", "명시적 거부", "보류·부족", "오선택"],
        reciprocal.map(x => [x.visitor + " → " + x.reference, ratio(x.explicit_unknown, x.total),
          n(x.ambiguous + x.changed + x.incomplete), el("b", n(x.blocked), x.blocked ? "bad" : "")])));
    }
    repeatBreakdown(x => current(x) && x.study === "scale", second);
    const scopes = { all: "모든 조합", same: "같은 카메라", cross: "다른 카메라" };
    const detail = el("details", null, "repeat-sizes");
    if (data.repeatScale.some(current)) second.append(detail);
    function display(scope) {
      buttons("scope-select", scopes, scope, display);
      const match = x => current(x) && x.scope === scope;
      first.replaceChildren();
      tables(first, sizes.filter(match), data.mutual.filter(match));
      if (detail.isConnected) {
        detail.replaceChildren(el("summary", "재검사 · " + scopes[scope] + "의 인원별 결과"));
        tables(detail, data.repeatScale.filter(match), data.repeatMutual.filter(match));
      }
    }
    display("all");
    orderDetails({engine, version}, "scale", second);
  }

  function rosterTargets(parent, rows, sources, headings, scores) {
    const details = el("details", null, "target-rosters");
    const filters = el("div", null, "tabs");
    const device = el("div", null, "switch");
    const output = el("div");
    const methods = { sequence: "순차", reverse: "역순", seq: "순차", rev: "역순", max: "최대 명단",
      single: "단독", pool: "진단 정순", back: "진단 역순" };
    const order = Object.keys(methods);
    const sourceOrder = new Intl.Collator("en", {numeric: true});
    filters.id = "target-study";
    device.id = "target-camera";
    for (const [group, label] of [[filters, "개발 묶음"], [device, "등록 카메라"]]) {
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
    }
    const label = x => {
      const parts = x.source.split("-");
      const count = ["seq", "rev", "pool", "back"].includes(x.method) ? " " + parts[1] + "명 시도" : "";
      return methods[x.method] + count + " · " + Number(parts.at(-1)) / 1000 + "m";
    };
    function select(study) {
      buttons(filters.id, Object.fromEntries(rows.map(x => [x.study, studies[x.study]])), study, select);
      const galleries = sources.filter(x => x.study === study);
      const profile = x => x.source.split("-").at(-2);
      const choices = Object.fromEntries(Object.entries(cameras).filter(([id]) => galleries.some(x => profile(x) === id)));
      function show(camera) {
        buttons(device.id, choices, camera, show);
        const current = galleries.filter(x => profile(x) === camera).sort((a, b) =>
          order.indexOf(a.method) - order.indexOf(b.method) || sourceOrder.compare(a.source, b.source));
        output.replaceChildren(table(studies[study] + " · " + cameras[camera] + " 기준 명단",
          ["등록 방식", "명단", ...headings, "동률", "오선택"], current.map(x =>
            [label(x), el("span", x.roster ? [...x.roster].join("·") : "없음", "roster-names"),
              ...scores(x), n(x.ties), n(x.blocked)])));
      }
      show(Object.keys(choices)[0]);
    }
    details.append(el("summary", "묶음과 등록 카메라별로 명단 확인하기"), filters,
      el("p", "명단을 만든 카메라를 선택하세요. 방문은 다른 카메라에서 촬영한 경우까지 포함해요. 진단 명단에는 함께 등록할 수 없던 사람도 들어 있어요."),
      device, output);
    details.addEventListener("toggle", () => {
      if (details.open && !output.childElementCount) select(rows[0].study);
    });
    parent.append(details);
  }

  function developmentTargets({ engine, version }) {
    const rows = data.developmentTargets.filter(x => x.engine === engine && x.version === version);
    const target = id("target-body");
    target.replaceChildren();
    id("dev-target").hidden = !rows.length;
    id("target-jump").hidden = !rows.length;
    if (!rows.length) return;
    const score = (hits, total, met) => {
      if (!total) return "미검증";
      const value = (100 * hits / total).toFixed(3).replace(/\.?0+$/, "");
      const label = el("span", value + "% · " + (met ? "충족" : "미달"), met ? "score" : "score bad");
      label.append(el("small", ratio(hits, total)));
      return label;
    };
    const scores = x => [score(x.hits, x.eligible, x.met_total), score(x.correct, x.members, x.met_member),
      score(x.explicit_unknown, x.nonmembers, x.met_outside)];
    const headings = ["전체", "본인 일치", "명단 밖 거부"];
    const totals = data.developmentSubsets.filter(x => x.engine === engine);
    const all = totals.find(x => x.subset === "all");
    const name = engines[engine] + (engine === "ap" ? " 4C" : " 4D");
    const overall = data.developmentSubsets.find(x => x.engine === "combined" && x.subset === "all");
    if (overall && overall.eligible) {
      const rate = (100 * overall.hits / overall.eligible).toFixed(2);
      target.append(el("p", "두 플랫폼 합계는 " + rate + "% (" + ratio(overall.hits, overall.eligible) +
        ")이고, 거리 동률 " + n(overall.ties) + "건은 따로 확인했어요.", "target-total"));
    }
    target.append(table(name + " · 첫 판독", ["개발 묶음", ...headings, "동률", "오선택"],
      [...rows.map(x => [studies[x.study], ...scores(x), n(x.ties), n(x.blocked)]),
        ["전체 합계", ...scores(all), n(all.ties), n(all.blocked)]]));
    target.append(el("p", "충족 표시는 반올림 전 99.8% 이상일 때만 나와요. 앞사람이 둘인 거리 동률에서 이름을 선택하면 오선택으로 집계해요. 해당 사례는 " +
      n(all.tie_selection) + "건이에요. 명단별 기록은 전체 CSV 묶음의 target_rosters.csv에서도 볼 수 있어요."));
    const selected = el("details");
    selected.append(el("summary", "목표를 달성한 묶음만 고르면 어떻게 달라지나요?"));
    selected.append(el("p", "성적을 확인한 뒤 조건에 맞는 묶음만 골라 합치면 선택 편향이 생겨요. 선별한 값으로 전체 성능이나 실제 인증률을 설명할 수 없어요."));
    const conditions = { all: "선별 전", met_total: "전체 99.8% 이상", met_both: "둘 다 99.8% 이상" };
    for (const key of [engine, "combined"]) {
      const subset = data.developmentSubsets.filter(x => x.engine === key);
      if (subset.length) {
        selected.append(table(key === engine ? name : "Apple 4C와 Android 4D 합산",
          ["선별 조건", "묶음", ...headings, "동률", "오선택"], subset.map(x =>
            [conditions[x.subset], ratio(x.included, x.available), ...scores(x), n(x.ties), n(x.blocked)])));
      }
    }
    target.append(selected);
    const sources = data.developmentRosters.filter(x => x.engine === engine && x.version === version);
    if (sources.length) rosterTargets(target, rows, sources, headings, scores);
  }

  function security(current, target) {
    const dots = current.map(x => [
      studies[x.study], n(x.total), n(x.nonmembers), n(x.false_selection), n(x.wrong_identity), n(x.tie_selection),
      el("b", n(x.blocked), x.blocked ? "bad" : ""),
    ]);
    target.append(table("모든 보조 명단을 포함한 대조 건수", ["검사", "전체", "명단 외", "명단 외 선택", "본인 혼동", "동률 선택", "차단 합계"], dots));
    const selected = x => x.engine === current[0].engine && x.version === current[0].version;
    const risks = data.risk.filter(x => selected(x) && x.selections);
    for (const x of risks) {
      const pair = data.confusions.find(c => selected(c) && c.study === x.study);
      const frequent = (pair.subject || "동률") + " → " + pair.selected;
      const note = el("p");
      note.append(el("strong", studies[x.study] + " · " + n(x.selections) + "건", "bad"),
        "은 서로 다른 방문 " + n(x.unique_visits) + "회와 명단 " + n(x.sources) + "개에서 발생했어요. " +
        (x.identity_pairs > 1 ? "가장 잦은 혼동은 " : "잘못 선택한 조합은 ") +
        frequent + " (" + n(pair.selections) + "건)이에요.");
      target.append(note);
    }
    const rest = el("details");
    rest.append(el("summary", "정답과 판정 보류 내역"));
    rest.append(table("전체 명단의 정답, 판정 보류와 누락", ["검사", "본인 일치", "명단 외 거부", "본인 거부", "모호·불일치", "표본 부족", "동률 보류"],
      current.map(x => [studies[x.study], ratio(x.correct, x.members), ratio(x.explicit_unknown, x.nonmembers),
      n(x.member_rejected), n(x.ambiguous + x.changed), n(x.incomplete), n(x.tie_unselected)])));
    target.append(rest);
  }

  const sceneLabels = {
    ...poses, fringe: "앞머리 가림", smile: "미소", "roll-left": "왼쪽 기울임", "roll-right": "오른쪽 기울임",
    "yaw-left": "왼쪽 45°", "yaw-right": "오른쪽 45°", "side-light": "측광", bright: "밝은 빛",
    "pair-left": "2명 · 좌", "pair-right": "2명 · 우", "group-left": "3명 · 좌", "group-right": "3명 · 우",
    "tie-left": "동률 · 좌", "tie-right": "동률 · 우",
  };
  function sensitivity(current, target) {
    if (!current.length) {
      target.append(el("p", "이 후보로 추가 장면을 재생한 기록은 없어요."));
      return;
    }
    const number = (x, y, ok) => el("span", ratio(x, y), ok === 0 ? "bad" : "");
    const label = x => {
      if (x.axis === "scene") return sceneLabels[x.group];
      if (x.axis === "distance") return Number(x.group) / 1000 + "m";
      return x.group === "missing" ? "미측정" : x.group + "px";
    };
    for (const [axis, name] of Object.entries({scene: "회전·환경·다인", width: "검출한 얼굴 폭", distance: "카메라와의 거리"})) {
      const rows = current.filter(x => x.axis === axis);
      if (!rows.length) {
        target.append(el("p", name + " · 미검증"));
        continue;
      }
      target.append(table(name, ["조건", "방문", "본인 일치", "명단 외 거부", "미완료", "오선택"],
        rows.map(x => [label(x), n(x.total), number(x.correct, x.members, x.member_target),
          number(x.explicit_unknown, x.nonmembers, x.rejection_target),
          n(x.incomplete), el("b", n(x.blocked), x.blocked ? "bad" : "")])));
      if (axis === "scene") {
        const tie = rows.filter(x => x.ties);
        const crowd = rows.filter(x => x.nearest || x.other_position || x.missing_position);
        target.append(el("p", "앞사람이 한 명인 다인 촬영에서 가장 가까운 얼굴을 " +
          ratio(sum(crowd, "nearest"), sum(crowd, "frames")) + "장 선택했어요. 가장 가까운 사람이 두 명인 " +
          n(sum(tie, "ties")) + "회에서는 이름을 " + n(sum(tie, "tie_selection")) + "번 선택했어요."));
      }
      const failures = rows.filter(x => x.extracted < x.frames);
      if (failures.length) {
        const phase = el("details");
        phase.append(el("summary", name + " · 특징을 얻지 못한 프레임"));
        phase.append(table("카메라가 기록한 중단 단계", ["조건", "실패 / 전체", "미검출", "특징점", "거리", "다인", "기타"],
          failures.map(x => [label(x), ratio(x.frames - x.extracted, x.frames),
            n(x.no_face), n(x.landmarks), n(x.closer), n(x.crowd), n(x.other_phase)])));
        target.append(phase);
      }
    }
  }

  function hardCases({engine,version}) {
    const all = data.scenes.filter(x => x.engine === engine);
    const target = id("hard-cases");
    id("conditions-review").hidden = !all.length;
    target.replaceChildren();
    if (!all.length) return;
    const rows = all.filter(x => x.version === version);
    sensitivity(rows, target);
    const before = el("details");
    before.append(el("summary", "기존 방식의 추가 검사"));
    sensitivity(all.filter(x => x.version === "original"), before);
    target.append(before);
  }

  function coverage(current) {
    const rows = data.coverage.filter(current);
    const target = id("coverage-review");
    target.replaceChildren();
    id("coverage").hidden = !rows.length;
    if (!rows.length) return "";
    const labels = {
      sequence: "순차", reverse: "역순", max: "최대", single: "단독",
      seq: "인원별 순차", rev: "인원별 역순", pool: "임의 조합", back: "임의 역순",
    };
    function targetCell(x, group) {
      const met = x[group + "_met"];
      const missed = x[group + "_missed"];
      return el("span", ratio(met, met + missed), missed ? "bad" : "");
    }
    for (const study of new Set(rows.map(x => x.study))) {
      const selected = rows.filter(x => x.study === study);
      target.append(table(studies[study], ["명단", "본인 충족", "거부 충족", "미검증", "보류·부족", "오선택"],
        selected.map(x => [
          labels[x.method] + (x.repeat ? " 재검사" : ""), targetCell(x, "member"), targetCell(x, "rejection"),
          n(x.member_absent + x.rejection_absent), n(x.changed + x.ambiguous + x.incomplete + x.empty),
          el("b", n(x.blocked), x.blocked ? "bad" : ""),
        ])));
    }
    const missed = sum(rows, "member_missed") + sum(rows, "rejection_missed");
    const absent = sum(rows, "member_absent") + sum(rows, "rejection_absent");
    return (missed ? " 명단별 추가 점검에서 " + n(missed) + "개 집단이 미달했어요." : "") +
      (absent ? " 추가 점검 " + n(absent) + "개 집단은 대상이 없어 미검증이에요." : "");
  }

  function deviceStats(c) {
    const target = id("phone-data");
    target.replaceChildren();
    id("phone").hidden = c.engine !== "iphone-replay";
    if (id("phone").hidden) return;
    const active = x => x.version === c.version;
    const proof = data.phoneProof.find(x => active(x) && x.side === "after");
    const times = data.phoneTiming.filter(active);
    const ms = value => value.toFixed(1) + "ms";
    const rows = ["all", ...Object.keys(cameras)].map(camera => {
      const samples = times.filter(x => x.camera === camera);
      const a = samples.find(x => x.side === "before");
      const b = samples.find(x => x.side === "after");
      return [cameras[camera] || "전체", n(b.visits), ms(a.mean_ms), ms(b.mean_ms), ms(a.p95_ms), ms(b.p95_ms)];
    });
    const label = [c.series, orders[c.order]].filter(Boolean).join(" · ");
    target.append(table(label + " · 3프레임 처리 시간 합계",
      ["입력","방문","기존 평균","후보 평균","기존 P95","후보 P95"], rows));
    const missed = data.phoneExceptions.filter(active);
    const visits = new Set(missed.map(x => x.visit));
    if (visits.size) {
      const first = missed[0];
      const detail = visits.size === 1 ? " " + cameras[first.camera] + " " + n(first.mm / 1000) +
        "m, 합성 인물 " + first.subject + "의 " + poses[first.condition] + " 장면이에요." : "";
      target.append(el("p", "추가 명단까지 포함하면 방문 " + n(visits.size) + "회에서 " +
        n(missed.length) + "건의 대조가 본인 일치나 명시적 거부로 끝나지 않았어요. 그중 " +
        n(missed.filter(x => x.outcome === "ambiguous").length) + "건은 판정이 모호했어요." + detail));
    }
    const extra = el("details");
    extra.append(el("summary", "같은 빌드의 재현성 확인"));
    const runs = data.phoneProof.filter(x => x.side === "after" && x.build === proof.build);
    const status = runs.length < 2 ? "두 번째 재생은 미검증이에요." :
      runs.every(x => x.verdicts_sha256 === proof.verdicts_sha256 && x.rosters_sha256 === proof.rosters_sha256 &&
        x.scored_sha256 === proof.scored_sha256) ?
        "같은 빌드에서 다시 실행해도 명단과 전체 방문 판정, 기록된 점수가 같았어요." :
        "같은 빌드의 두 실행에서 명단, 판정 또는 점수가 달라졌어요.";
    extra.append(el("p", status + " 실행별 방문 수를 합산하지 않았어요."));
    extra.append(table("실행별 후보 판정", ["실행", "카메라 순서", "명단", "전체 판정"], runs.map(x => [
      orders[x.pass_order], x.camera_order.split(",").map(k => cameras[k]).join(" → "),
      el("code", x.rosters_sha256.slice(0, 12)), el("code", x.verdicts_sha256.slice(0, 12)),
    ])));
    extra.append(el("p", "판정 소스 " + proof.judge.slice(0, 12) + " · 계측 소스 " +
      (proof.runner?.slice(0, 12) || "미기재") + " · 내장 빌드 지문 " + proof.build.slice(0, 12) +
      ". 전체 지문은 재현 기록에서 확인할 수 있어요."));
    target.append(extra);
  }

  function firstSweep(current) {
    const rows = data.light.filter(current);
    const target = id("first-sweep");
    id("enrollment").hidden = !rows.length;
    target.replaceChildren();
    if (!rows.length) return {risk: 0, note: ""};
    const scenes = { original: "기본", dim: "약광", bright: "밝게", sidelight: "측광", backlit: "역광" };
    const normal = rows.filter(x => !x.control);
    const controls = rows.filter(x => x.control);
    const attempts = sum(normal, "attempts");
    const successes = sum(normal, "registered");
    const met = sum(normal, "meets_95");
    const sorted = normal.slice().sort((a, b) => a.mm - b.mm || a.hz - b.hz);
    const labels = x => n(x.mm / 1000) + "m · " + x.hz + "Hz";
    const times = x => x.registered ? (x.p95_ms / 1000).toFixed(2) + "초" : "—";
    const finish = successes && normal.every(x => !x.registered || x.p95_ms <= 5000)
      ? "가 5초 안에 끝났어요." : "가 완료됐어요.";
    target.append(el("p", n(attempts) + "회 중 " + n(successes) + "회(" + percent(successes, attempts) +
      ")" + finish + " 95% 이상 등록된 조건은 " + n(normal.length) + "개 중 " + n(met) + "개예요.", "verdict"));
    const details = [];
    const matrix = sorted.filter(x => x.scenario === "light-original").map(x => {
      const values = Object.entries(scenes).map(([key, name]) => {
        const item = sorted.find(a => a.mm === x.mm && a.hz === x.hz && a.scenario === "light-" + key);
        details.push([labels(x), name, times(item), n(item.unfinished), n(item.progress_drop_attempts), n(item.progress_zero_attempts)]);
        return el("b", ratio(item.registered, item.attempts), item.meets_95 ? "" : "bad");
      });
      return [labels(x), ...values];
    });
    target.append(table("거리와 조명에 따른 등록 완료", ["거리 · 관측 빈도", ...Object.values(scenes)], matrix));
    const failures = data.lacking.filter(x => current(x) && x.scenario.startsWith("light-"));
    const poses = {front: "정면", left: "왼쪽", right: "오른쪽", up: "위", down: "아래", multiple: "여러 방향"};
    const why = Object.entries(poses).map(([key, label]) =>
      [label, failures.filter(x => x.lacking === key).length]).filter(([, count]) => count);
    if (why.length) target.append(el("p", "미완료 " + n(failures.length) + "회에서 표본이 부족했던 방향은 " +
      why.map(([label, count]) => label + " " + n(count) + "회").join(", ") + "였어요."));
    const extra = el("details");
    extra.append(el("summary", "등록 시간과 진행률 초기화 확인"));
    extra.append(table("각 조건에서 등록에 가장 오래 걸린 시도",
      ["거리 · 관측 빈도", "조명", "최장 시간", "미완료", "진행률 감소", "초기화"], details));
    extra.append(el("p", "완료된 시도만 집계한 영상 경과 시간이에요. 15Hz와 30Hz는 같은 장면을 다른 빈도로 읽었어요. 실제 카메라 측정은 남아 있어요. 등록 보완본 " + rows[0].supplement.slice(0, 12)));
    const risk = sum(controls, "registered");
    extra.append(el("p", "평면·깊이 누락·RGB 재생 " + n(sum(controls, "attempts")) +
      "회 중 등록은 " + n(risk) + "회예요. 이 결과로 사진이나 재생 영상의 차단율을 알 수 없어요."));
    target.append(extra);
    return {risk, note: risk ? " 대조 입력에서 등록된 사례가 " + n(risk) + "건 있어요." : ""};
  }

  function nextSweep(current) {
    const rows = data.continuation.filter(current);
    const target = id("extra-sweep");
    target.replaceChildren();
    target.hidden = !rows.length;
    if (!rows.length) return {risk: 0, note: ""};
    const normal = rows.filter(x => !x.control);
    const controls = rows.filter(x => x.control);
    const saved = normal.filter(x => x.added).map(x => x.end_ms);
    const seconds = ms => (ms / 1000).toFixed(2) + "초";
    const extra = saved.length ? " " + seconds(Math.min(...saved)) + "~" + seconds(Math.max(...saved)) +
      "에 " + saved.length + "회가 더 끝났어요." : "";
    target.append(el("h3", "같은 자리에서 한 바퀴 더 돌리면"));
    target.append(el("p", "원거리 " + n(normal.length) + "회 중 5초 안에 끝난 건 " +
      n(sum(normal, "within_5s")) + "회예요." + extra + " 10.2초까지 이어 갔을 때 총 " +
      n(sum(normal, "registered")) + "회가 완료됐어요.", "verdict"));
    const lines = [];
    for (const mm of [1500, 2000]) for (const hz of [15, 30]) {
      const group = normal.filter(x => x.mm === mm && x.hz === hz);
      const times = group.filter(x => x.registered).map(x => x.end_ms).sort((a, b) => a - b);
      const p95 = times.length ? seconds(times[Math.ceil(0.95 * times.length) - 1]) : "—";
      lines.push([n(mm / 1000) + "m · " + hz + "Hz", ratio(sum(group, "within_5s"), group.length),
        n(sum(group, "added")), ratio(times.length, group.length), n(sum(group, "unfinished")), p95]);
    }
    target.append(table("빈 명단 · 원거리 등록에서 연장한 영상",
      ["거리 · 관측 빈도", "5초 이내", "추가 완료", "총 완료", "미완료", "완료 P95"], lines));
    const late = normal.filter(x => x.registered && !x.front_continuous);
    const lighting = {"light-dim": "약광", "light-backlit": "역광", "light-bright": "밝게",
      "light-original": "기본", "light-sidelight": "측광"};
    const offsets = late.map(x => n(x.mm / 1000) + "m " + x.hz + "Hz " + lighting[x.scenario]);
    target.append(el("p", "1.5m와 2m에서 촬영을 마치고 정면 표본 간격까지 충족한 경우는 " +
      n(sum(normal, "front_continuous")) + "회예요." + (late.length ? " " + offsets.join(", ") +
        "에서 정면 관측이 끊겼어요." : "") + " 빈 명단에서 촬영을 마친 뒤 중복 검사는 별도 실험으로 진행했어요. P95는 완료된 시도의 영상 경과 시간이에요.", "timing"));
    const failed = normal.filter(x => x.unfinished);
    if (failed.length) {
      const directions = {front: "정면", left: "왼쪽", right: "오른쪽", up: "위", down: "아래"};
      const missing = failed.map(x => n(x.mm/1000) + "m · " + x.hz + "Hz " +
        x.lacking.split(",").map(key => directions[key]).join("·"));
      target.append(el("p", "끝까지 표본이 부족했던 조건은 " + missing.join(", ") + "이에요."));
    }
    const risk = sum(controls, "unsafe");
    return {risk, note: risk ? " 연장한 대조 입력에서 등록된 사례가 " + n(risk) + "건이에요." : ""};
  }

  function captureOrder(current) {
    const rows = data.sequence.filter(current);
    const target = id("capture-comparison");
    target.replaceChildren();
    id("capture-order").hidden = !rows.length;
    if (!rows.length) return {risk: 0, note: ""};
    const select = role => rows.filter(x => x.role === role);
    const other = select("other");
    const samePerson = [...select("repeat"), ...select("alternate")];
    target.append(el("p", "다른 사람의 추가 가능 횟수는 " + n(sum(other, "before_new")) + "회에서 " +
      n(sum(other, "eligible_new")) + "회로 바뀌었어요. 같은 사람의 재등록은 " +
      n(sum(samePerson, "attempts")) + "회 중 " + n(sum(samePerson, "duplicate_blocked")) +
      "회 차단했어요.", "verdict"));
    const groups = {other: "다른 사람", solo: "첫 등록", ascending: "8명 정순", descending: "8명 역순",
      repeat: "동일인 · 같은 영상", alternate: "동일인 · 다른 거리"};
    target.append(table("8명 · 0.65~2m · 가상 명단에서의 중복 확인",
      ["등록 조건", "확인 항목", "촬영 중 판정", "촬영 후 판정", "후속 미완료"], Object.entries(groups).map(([role, name]) => {
        const group = select(role);
        const total = sum(group, "attempts");
        const duplicate = role === "repeat" || role === "alternate";
        return [name, duplicate ? "중복 차단" : "추가 가능",
          ratio(sum(group, duplicate ? "before_duplicate" : "before_new"), total),
          ratio(sum(group, duplicate ? "duplicate_blocked" : "eligible_new"), total), n(sum(group, "unfinished"))];
      })));
    const controls = rows.filter(x => x.role.startsWith("negative-"));
    const details = el("details");
    details.append(el("summary", "촬영 순서와 진행률 차이 보기"));
    const attempts = data.changes.filter(x => current(x) && x.original !== "registered");
    const poses = {front: "정면", left: "왼쪽", right: "오른쪽", up: "위", down: "아래",
      "different-length": "길이 차이", none: "차이 없음", other: "기타"};
    const marks = Object.entries(poses).map(([pose, name]) =>
      [name, attempts.filter(x => x.first_divergence === pose).reduce((k, x) => k + Number(x.attempts), 0)])
      .filter(([, value]) => value).map(([name, value]) => name + " " + n(value) + "회");
    details.append(el("p", "기존 방식에서 다른 사람을 추가하지 못한 경우 중 유사하다는 판정은 " +
      n(sum(other, "before_similar")) + "회, 수집 미완료는 " + n(sum(other, "before_unfinished")) + "회였어요." +
      (marks.length ? " 두 방식의 촬영 과정이 처음 달라진 지점은 " + marks.join(", ") + "예요." : "")));
    details.append(el("p", "후속 실험 " + n(sum(rows, "attempts")) + "회 중 진행률이 내려간 시도는 " +
      n(sum(rows, "dropped")) + "회, 0으로 초기화된 시도는 " + n(sum(rows, "reset")) +
      "회예요. 평면·깊이 누락·고정 RGB 재생 " + n(sum(controls, "attempts")) + "회 중 " +
      n(sum(controls, "unfinished")) + "회가 미완료예요. 위변조 차단 성공으로 세지 않았어요."));
    details.append(el("p", "추가 실험 " + rows[0].revision.slice(0, 12) + " · registration_sequence.csv"));
    target.append(details);
    const risk = sum(rows, "unsafe");
    return {risk, note: risk ? " 중복 처리 오류나 조기 판정, 대조 입력 통과가 " + n(risk) + "건 있어요." : ""};
  }

  function admissionReview(current) {
    const rows = data.admission.filter(current);
    const target = id("joint-review");
    id("admission").hidden = !rows.length;
    target.replaceChildren();
    if (!rows.length) return {risk: 0, note: ""};
    const arms = { front: "정면 보완", base: "다각도", pool: "강제 조합" };
    const methods = { review: "동시 승인", region: "다중 근거 진단", direct: "기존 직접 대조" };
    const headline = rows.find(x => x.arm === "front" && x.method === "review");
    const member = ratio(headline.correct, headline.members);
    const outside = ratio(headline.external_rejected, headline.external);
    const byMethod = name => rows.filter(x => x.method === name);
    const unverified = sum(byMethod("direct"), "wrong");
    const unsafe = sum(byMethod("review"), "wrong") + sum(byMethod("region"), "wrong") +
                   sum(byMethod("review"), "duplicate_wrong");
    const note = " 여덟 명의 정면 보완 명단에서 동시 승인 본인 일치 " + member +
      "건, 외부인 명시적 거부 " + outside + "건이에요. 별도 직접 대조에서 오선택 " +
      n(unverified) + "건을 확인했어요.";
    target.append(el("p", "정면 보완 명단에서 두 방식이 모두 승인한 본인 방문은 " + member +
      "건이에요. 외부인 중 명시적 거부는 " + outside + "건, 보류는 " + n(headline.external_pending) + "건이에요.", "verdict"));
    target.append(el("p", "동시 승인은 기존 전체 명단 대조와 다중 근거 진단이 모두 일치해야 해요. 다중 근거 진단만 통과한 수치는 승인 실적에 넣지 않았어요."));
    function cases(arm, root) {
      const group = rows.filter(x => x.arm === arm);
      root.append(table(arms[arm] + " · 같은 방문을 세 방식으로 대조",
        ["방식", "본인 일치", "본인 보류", "외부인 거부", "외부인 보류", "등록 보류자 거부", "오선택"],
        group.map(r => [methods[r.method], ratio(r.correct, r.members), n(r.member_pending),
          ratio(r.external_rejected, r.external), n(r.external_pending), ratio(r.held_rejected, r.held),
          el("b", n(r.wrong), r.wrong ? "bad" : "")])));
    }
    cases("front", target);
    target.append(el("p", "기존 직접 대조에서 본인에게 여러 후보가 동시에 높은 점수를 받은 경우는 " +
      n(headline.several_majorities) + "건, 일부 장면의 최고점만 높아 일관성이 부족했던 경우는 " +
      n(headline.unconfirmed_peak) + "건이에요."));
    const extra = el("details");
    extra.append(el("summary", "거리별 중복 확인과 다른 명단 비교"));
    extra.append(table("정면 보완은 다각도 등록에 정면 세 장을 더해 비교했어요.",
      ["명단", "명단 포함", "같은 영상 중복 확인", "다른 거리 중복 확인", "타인 오인", "보류"],
      byMethod("review").map(r => [arms[r.arm], ratio(r.admitted, r.attempted), ratio(r.same_correct, r.same),
        ratio(r.alternate_correct, r.alternate), n(r.duplicate_wrong), n(r.duplicate_pending)])));
    extra.append(el("p", "강제 조합은 단독 등록에 성공한 인물을 한데 모은 실험이에요. 실제 순차 등록에서 보류된 사람도 들어갈 수 있어요."));
    cases("base", extra);
    cases("pool", extra);
    extra.append(el("p", "등록 보류자는 명단에 추가하지 못한 인물, 외부인은 등록을 시도한 적이 없는 인물이에요. 미등록 상태의 명시적 거부와 보류를 분리했어요."));
    target.append(extra);
    return {risk: unsafe, note};
  }

  function changingTrack(current) {
    const rows = data.mixed.filter(current);
    id("mixed").hidden = !rows.length;
    const target = id("track-review");
    target.replaceChildren();
    if (!rows.length) return 0;
    const stress = {single: "추가 조건 · 단독", foreground: "앞사람 교체", tie: "같은 거리의 두 사람"};
    const label = x => x.study === "stress" ? stress[x.scene] : studies[x.study] +
      ("changed_candidate" in x ? " 재검사" : "");
    target.append(table("사람이 바뀌었는데도 이름을 선택한 횟수",
      ["검사", "혼합 입력", "명단 대조", "직접 대조", "후보", "새 오류"],
      rows.map(x => [label(x), n(x.tracks), n(x.total), n(x.direct_selected),
        el("b", n(x.blocked), x.blocked ? "bad" : ""), n(x.introduced)])));
    target.append(table("후보의 미선택 사유",
      ["검사", "관측 불일치", "모호", "명시적 거부", "표본 부족", "명단 없음"],
      rows.map(x => [label(x), n(x.changed), n(x.ambiguous), n(x.unknown), n(x.incomplete), n(x.empty)])));
    if (rows.some(x => x.scene === "tie")) {
      target.append(el("p", "두 사람이 같은 거리에 서 있으면 앞사람을 특정할 수 없어요. 이때 판정을 멈춘 경우도 미등록자를 거부한 횟수에서 제외했어요."));
    }
    for (const x of rows.filter(r => "changed_candidate" in r)) {
      target.append(el("p", studies[x.study] + " 혼합 관측을 카메라 역순으로 다시 실행했어요. " + n(x.total) +
        "건 중 첫 실행과 대조 결과가 달라진 경우는 직접 대조 " + n(x.changed_direct) +
        "건, 후보 " + n(x.changed_candidate) + "건이에요. 두 실행을 별개 방문으로 세지 않았어요."));
    }
    return sum(rows, "blocked");
  }

  function decisionReview(engine, version) {
    const controls = data.direct.filter(x => x.engine === engine && x.version === version);
    id("decisions").hidden = !controls.length;
    const target = id("decision-review");
    target.replaceChildren();
    if (!controls.length) return;
    const label = x => studies[x.study] + (x.repeat ? " 재검사" : "");
    const trend = (x, k) => n(x["direct_" + k]) + " → " + n(x["candidate_" + k]);
    target.append(table("직접 대조 → 후보 판정", ["검사", "대조", "본인 일치", "명단 외 거부", "오선택"],
      controls.map(x => [label(x), n(x.direct_total), trend(x, "correct"), trend(x, "explicit_unknown"),
        el("b", trend(x, "blocked"), x.candidate_blocked ? "bad" : "")])));
    target.append(table("기존 오선택의 변화와 새로 생긴 오류",
      ["검사", "본인 회복", "명시 거부", "판정 보류", "새 오선택", "본인 일치 손실"],
      controls.map(x => [label(x), n(x.to_correct), n(x.to_rejection), n(x.to_hold),
        el("b", n(x.introduced), x.introduced ? "bad" : ""), n(x.member_loss)])));
    target.append(el("p", "본인 회복·명시 거부·판정 보류는 직접 대조에서 틀렸던 건의 변화예요. 판정 보류는 정답에서 제외했어요. 오른쪽 두 열은 추가 검사에서 새로 잘못 선택된 건과 본인 일치를 잃은 건으로, 일부 사례가 양쪽에 포함될 수 있어요."));
  }

  function distanceReview(rows, target) {
    const same = x => x.engine === rows[0].engine && x.version === rows[0].version;
    const enrollment = data.dynamicEnrollment.filter(same);
    const distances = data.dynamicDistance.filter(same);
    const galleries = data.dynamicGalleries.filter(same);
    if (!enrollment.length && !distances.length) return;
    const part = el("details", null, "distance-review");
    const seconds = ms => ms == null ? "—" : (ms / 1000).toFixed(2) + "초";
    const sourceNames = { reference: "정적 기준", capture: "순차", paired: "단독" };
    const precise = (hits, count, met) => el("span", ratio(hits, count), met === 0 ? "bad" : "");
    const below = distances.reduce((sum, row) => sum +
      Number(row.member_target === 0) + Number(row.rejection_target === 0), 0);
    part.append(el("summary", "거리별 등록과 인증 결과" + (below ? " · 95% 미달 " + n(below) + "개 집단" : "")));
    part.append(el("p", "같은 영상을 여러 명단에 재생한 결과를 분리했어요. 입력 시간은 합성 영상 시작부터 마지막으로 사용한 프레임까지의 길이예요. 실제 기기 처리 속도는 별도 측정이 필요해요."));
    for (const row of rows) {
      const byStudy = x => x.study === row.study;
      const attempts = enrollment.filter(byStudy);
      const visits = distances.filter(byStudy);
      const source = galleries.filter(byStudy);
      const section = el("details");
      section.append(el("summary", motion[row.study]));
      if (attempts.length) {
        section.append(table("등록 시도", ["거리", "완료", "중복 안내", "유사", "미완료", "기타", "완료 입력 P95"],
          attempts.map(x => [x.enrollment_mm / 1000 + "m", ratio(x.registered, x.attempts),
            n(x.already_enrolled), n(x.similar), n(x.unfinished), n(x.inconsistent + x.presentation),
            seconds(x.success_p95_input_ms)])));
      }
      if (visits.length) {
        if (source.some(x => x.gallery_type === "reference")) {
          section.append(el("p", "정적 기준은 미리 만든 비교용 명단이에요. 이 영상에서 새 등록이 하나도 완료되지 않아도 비교용 명단으로 인증을 시도해요."));
        }
        const refs = table("명단과 등록 거리에 따른 거부", ["구성", "거리", "명단", "본인 일치", "미등록 거부", "타 후보 거부", "오선택"],
          source.map(x => [sourceNames[x.gallery_type], x.enrollment_mm / 1000 + "m", n(x.sources),
            ratio(x.correct, x.members), precise(x.unseen_refused, x.unseen, x.unseen_target),
            precise(x.not_in_gallery_refused, x.not_in_gallery, x.not_in_gallery_target),
            el("b", n(x.blocked), x.blocked ? "bad" : "")]));
        refs.classList.add("by-gallery");
        section.append(refs, el("p", "미등록은 등록에 참여하지 않은 E·F·K·L이에요. 타 후보는 등록 대상 중 해당 명단에 없는 사람이에요."));
        const results = table("인증 시도", ["거리", "영상", "대조", "본인 일치", "명단 외 거부", "기타 보류", "미완료", "오선택"],
          visits.map(x => [x.mm / 1000 + "m", n(x.recordings), n(x.total),
            precise(x.correct, x.members, x.member_target), precise(x.explicit_unknown, x.nonmembers, x.rejection_target),
            n(x.ambiguous + x.changed + x.presentation), n(x.unfinished), el("b", n(x.blocked), x.blocked ? "bad" : "")]));
        results.classList.add("by-distance");
        section.append(results);
        section.append(table("감지와 올바른 판정까지의 영상 길이", ["거리", "검출된 대조", "본인 평균", "본인 P95", "거부 평균", "거부 P95"],
          visits.map(x => [x.mm / 1000 + "m", ratio(x.trials_with_detection, x.total),
            seconds(x.correct_mean_input_ms), seconds(x.correct_p95_input_ms),
            seconds(x.refused_mean_input_ms), seconds(x.refused_p95_input_ms)])));
      }
      part.append(section);
    }
    target.append(part);
  }

  function sessions(rows, target) {
    if (!rows.length) {
      target.append(el("p", "이 후보로 연속 등록·인증을 재생한 기록이 없어요. 아래에서 기존 방식의 결과를 볼 수 있어요."));
      return;
    }
    target.append(table("합성 영상에 따른 등록과 인증", ["입력", "등록 완료", "5초 내 등록", "본인 일치", "명단 외 거부", "인증 미완료", "차단 합계"],
      rows.map(x => [
        motion[x.study], ratio(x.registered, x.enrollment), ratio(x.within_5s, x.enrollment),
        ratio(x.correct, x.members), ratio(x.explicit_unknown, x.nonmembers), ratio(x.unfinished, x.total),
        x.total ? el("b", n(x.blocked), x.blocked ? "bad" : "") : "—",
      ])));
    distanceReview(rows, target);
  }

  function audit(heading, render, list, version, original = "original") {
    const target = id(heading);
    const candidate = list.filter(x => x.version === version);
    const baseline = list.filter(x => x.version === original);
    target.replaceChildren();
    render(candidate, target);
    const expandable = el("details");
    expandable.append(el("summary", "기존 방식의 기록"));
    render(baseline, expandable);
    target.append(expandable);
    return sum(candidate, "blocked");
  }

  function motionBreakdown(engine, version) {
    const target = id("dynamic");
    const filters = { shared: "공통", added: "추가", lost: "제외", roster_changed: "구성 변경" };
    const rows = data.motionPanels.filter(x => x.engine === engine && x.version === version);
    if (rows.length) {
      const part = el("details");
      part.open = true;
      part.append(el("summary", "같은 영상·명단으로 비교"));
      part.append(el("p", "방문 영상과 등록 명단이 모두 같은 경우만 공통으로 표시해요. 새로 등록한 사람이나 구성이 바뀐 명단은 따로 확인하세요."));
      part.append(table("명단 구성별 동적 대조", ["검사", "명단", "방식", "방문", "본인 일치", "명단 외 거부", "미완료", "차단 합계"],
        rows.map(x => [
          motion[x.study], filters[x.scope] + " " + x.sources, x.side === "before" ? "기존" : "후보",
          n(x.total), ratio(x.correct, x.members), ratio(x.explicit_unknown, x.nonmembers), n(x.unfinished),
          el("b", n(x.blocked), x.blocked ? "bad" : ""),
        ])));
      target.append(part);
    }
    const control = data.dynamic.filter(x => x.engine === engine && x.version === "locked");
    if (control.length) {
      const part = el("details");
      part.append(el("summary", "기존 등록 절차를 고정한 별도 실험"));
      part.append(el("p", "기존에 등록한 명단을 그대로 유지하고 인증 단계에서만 보조 판정을 적용한 결과예요. 후보의 집계와 구분했어요."));
      sessions(control, part);
      target.append(part);
    }
  }

  function trialNote(candidate, trial) {
    const stage = trial.study;
    const name = {
      ap: "Mac에서 실행한 Apple 코드", an: "Android 에뮬레이터",
      "iphone-replay": "iPhone 17 Pro에서 합성 이미지 재생",
    }[candidate.engine];
    let role = "기존 6개 카메라 설정의 개발 자료";
    if (stage === "holdout") role = candidate.independent.includes(stage) ? "처음 본 1차 검증 자료" : "이미 사용한 1차 자료 재검사";
    if (stage === "blind") role = candidate.independent.includes(stage) ? "처음 본 2차 검증 자료" : "이미 사용한 2차 자료 재검사";
    if (!candidate.panels.some(p => p.study === "core")) role += " · 기본 6조건 미검증";
    return [name, role, "방문 " + n(trial.summary.after_total) + "회", "0.65m 등록"].join(" · ");
  }

  let engine = data.candidates[0].engine;
  let version, sample = "core";
  function update() {
    const candidates = data.candidates.filter(c => c.engine === engine);
    const c = candidates.find(c => c.version === version) || candidates.at(-1);
    version = c.version;
    const versions = Object.fromEntries(candidates.map(x => [x.version, x.order ?
      [x.series, orders[x.order]].filter(Boolean).join(" · ") :
      x.version === "v4" ? "후보 " + (x.engine === "ap" ? "4C" : "4D") :
      "후보 " + x.version.slice(1) + (x.panels.some(p => p.study === "core") ? "" : " (부분)")]));
    const choices = Object.fromEntries(data.candidates.map(x => [x.engine, engines[x.engine]]));
    const available = Object.fromEntries(c.panels.map(x => [x.study, samples[x.study]]));
    buttons("platform", choices, engine, value => { engine = value; version = undefined; update(); });
    const isPhone = engine === "iphone-replay";
    id("candidate").setAttribute("aria-label", isPhone ? "휴대전화 재생 순서" : "시험 후보");
    buttons("candidate", versions, version, value => { version = value; update(); });
    const trial = c.panels.find(x => x.study === sample) || c.panels[0];
    sample = trial.study;
    buttons("sample", available, sample, value => { sample = value; update(); });
    id("scope").textContent = trialNote(c, trial);
    const build = [engines[engine], versions[version], "정적 " + c.commit.slice(0, 12)];
    if (c.motionCommit) build.push("동적 " + c.motionCommit.slice(0, 12));
    if (c.scaleCommit) build.push("인원별 " + c.scaleCommit.slice(0, 12));
    id("build").textContent = build.join(" · ");
    summary(trial);
    matrix(trial);
    diagnostics(trial);
    coreRepeat(c, sample);
    deviceStats(c);
    developmentTargets(c);
    const platform = x => x.engine === engine;
    const still = audit("safety", security, data.safety.filter(platform), version, c.baseline);
    hardCases(c);
    const coverageNote = coverage(x => platform(x) && x.version === version);
    const mixed = changingTrack(x => platform(x) && x.version === version);
    const gallery = admissionReview(x => platform(x) && x.version === version);
    const sweep = firstSweep(x => platform(x) && x.version === version);
    const longer = nextSweep(x => platform(x) && x.version === version);
    const deferred = captureOrder(x => platform(x) && x.version === version);
    decisionReview(engine, version);
    const dynamic = isPhone ? 0 : audit("dynamic", sessions, data.dynamic.filter(platform), version);
    if (isPhone) {
      id("dynamic").replaceChildren(el("p", "이 휴대전화에서는 저장된 합성 입력으로 판정만 실행했어요. 전면 카메라 촬영과 실제 방문자의 움직임, 깊이, 연속 인증은 미검증이에요."));
    } else {
      motionBreakdown(engine, version);
    }
    const fresh = renderFresh(c);
    growth(engine, version);
    const missed = c.panels.reduce((acc, p) => acc + p.matrix.length - p.passed, fresh.missed);
    const repeats = data.repeats.filter(x => platform(x) && x.version === version);
    const repeated = sum(repeats, "blocked");
    id("release").textContent = still + dynamic + repeated + mixed + gallery.risk + sweep.risk + longer.risk + deferred.risk ? "배포 불가" : "배포 보류";
    const ranMotion = data.dynamic.some(x => platform(x) && x.version === version && x.total > 0);
    const risk = "전체 명단에서 오선택 " + n(still) + "건" +
      (ranMotion ? ", 연속 인증에서 " + n(dynamic) + "건을 확인했어요." : " · 연속 인증은 미검증이에요.");
    const repeatNote = repeats.length ? " 동일 입력 재검사에서 오선택 " + n(repeated) + "건이에요." : "";
    const mixedNote = id("mixed").hidden ? "" : " 사람 교체 시험에서 " + n(mixed) + "건을 선택했어요.";
    id("reason").textContent = risk + gallery.note + sweep.note + longer.note + deferred.note + repeatNote + mixedNote + (missed ? " 주 명단에서 " + missed + "칸이 95% 미만이에요." :
      " 실제 카메라 검증이 필요해요.") + (fresh.absent ? " 새 명단 " + fresh.absent + "칸은 미검증이에요." : "") + coverageNote;
  }
  id("dismiss").addEventListener("click", () => id("sheet").close());
  id("sheet").addEventListener("close", () => {
    if (!id("sheet").open) id("inline-detail").append(id("detail"));
  });
  update();
  id("results").hidden = false;
  id("unavailable").hidden = true;
})();
