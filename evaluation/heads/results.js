"use strict";

const distances = [500, 1000, 1500, 2000];
const summary = ([n, total]) => total ? `${n} / ${total}` : "—";
const summaryPct = ([n, total]) => total ? `${(100 * n / total).toFixed(1)}%` : "—";
const deviceLabel = () => engines[state.engine] + " · " + profile[state.size];
const timing = ms => (ms / 1000).toFixed(2) + "초";
const titles = {
  control: "기본 조건", glasses: "안경 착용", fringe: "앞머리 변경", smile: "미소",
  "roll-left": "왼쪽 기울임 18°", "roll-right": "오른쪽 기울임 18°",
  "yaw-left": "왼쪽 회전 45°", "yaw-right": "오른쪽 회전 45°",
  "side-light": "측면 조명", bright: "밝은 조명", dim: "어두운 조명", backlit: "역광",
};
const cameras = {
  hd: "HD", fhd: "FHD", upright: "FHD 세로", wide: "FHD 광각",
  five: "5 MP", fast: "FHD 60",
};

function table(id, columns, rows) {
  const compact = {
    "등록 일치": "일치",
    "미등록 오선택": "미등록 오선택",
    "보류 후 오선택": "보류 오선택",
    "대조 미완료": "미완료",
    "등록 완료": "등록 완료",
    "2 m 얼굴 폭": "2 m 폭",
  };
  const container = $(id);
  container.replaceChildren();
  const header = container.createTHead().insertRow();
  for (const column of columns) {
    const label = element("th", column);
    label.scope = "col";
    header.append(label);
  }
  const body = container.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach((value, i) => {
      const cell = element(i ? "td" : "th");
      if (!i) cell.scope = "row";
      else cell.dataset.label = compact[columns[i]] ?? columns[i];
      cell.append(value);
      tr.append(cell);
    });
  }
}

function counts(rows, group) {
  const cohort = rows.filter(row => row.category === group);
  const goal = group === "member" ? "correct" : "false_selection";
  return [cohort.filter(r => r.outcome === goal).length, cohort.length];
}

function breakdown() {
  const {rows} = series();
  $("analysis-context").textContent = `${deviceLabel()} 기준입니다. 셀을 누르면 해당 조건의 사례를 위에서 확인할 수 있습니다.`;
  for (const button of $("cohort").querySelectorAll("button")) {
    const group = button.dataset.value;
    const count = counts(rows, group);
    const number = button.querySelector("strong");
    number.replaceChildren(summaryPct(count), element("small", summary(count)));
  }
  const member = state.cohort === "member";
  const group = rows.filter(row => row.category === state.cohort);
  const matrix = distances.map(mm => [meters(mm), ...Object.entries(poses).map(([pose, name]) => {
    const choices = group.filter(row => row.mm === mm && row.pose === pose);
    const count = counts(choices, state.cohort);
    const button = element("button", summary(count));
    const ratio = count[1] ? Math.round(4 * count[0] / count[1]) : 0;
    button.className = `${member ? "green" : "orange"} intensity-${ratio}`;
    button.setAttribute("aria-label", `${summary(count)}, ${meters(mm)} ${name} ${member ? "일치" : "오선택"}. 사례 보기`);
    button.disabled = !count[1];
    button.addEventListener("click", () => {
      const sample = choices.find(row => row.id === state.id)
        || choices.find(row => row.outcome === (member ? "correct" : "false_selection"))
        || choices[0];
      state.id = sample.id;
      state.range = String(mm);
      state.pose = pose;
      mark("range", state.range);
      mark("pose", pose);
      displayCase();
      const selected = $("models").querySelector('[aria-pressed="true"]');
      selected?.focus({preventScroll: true});
      $("compare").scrollIntoView({block: "start"});
    });
    return button;
  })]);
  table("matrix", ["거리", ...Object.values(poses)], matrix);
  const missing = group.filter(row => row.outcome === "incomplete").length;
  const note = missing ? ` 특징을 추출하지 못한 ${missing}건도 전체에 포함했습니다.` : "";
  $("matrix-help").textContent = `${[...series()[state.cohort]].join("·")}의 ${member ? "일치" : "오선택"} 건수 / 전체 대조 횟수입니다.${note}`;
}

function compareCameras() {
  const data = experiment();
  const gallery = [...data.camera[0].roster].join("·");
  $("camera-context").textContent = `${engines[state.engine]} 경로에서 모델 A~F로 따로 시험했습니다. 0.65 m에서 정순으로 등록된 ${gallery}의 일치와 미등록 E·F의 오선택을 비교합니다.`;
  const rows = data.camera.map(row => {
    const name = element("span", cameras[row.id]);
    name.append(element("small", `${row.pixels.join(" × ")} · ${row.fps} fps · ${row.fov}°`));
    return [name, `${row.width ?? "—"} px`, summary([row.detected, row.total]),
      summary([row.extracted, row.total]), summary(row.member), summary(row.unseen)];
  });
  table("camera-table", ["입력 조건", "2 m 얼굴 폭", "얼굴 검출", "특징 추출", "등록 일치", "미등록 오선택"], rows);
  table("stress", ["조건", "등록 일치", "미등록 오선택", "보류 후 오선택"],
    Object.entries(data.stress).map(([name, row]) =>
      [titles[name] ?? name, summary(row.member), summary(row.unseen), summary(row.held)]));
}

function registration() {
  const data = experiment();
  const apple = state.engine === "ap";
  const clips = [["HD 일반 카메라", data.rgb.hd], ["FHD 일반 카메라", data.rgb.fhd]];
  if (apple) clips.push(["FHD 합성 깊이", reportData.control.mesh],
    ["FHD 평면 깊이", reportData.control.plane], ["FHD 깊이 누락", reportData.control.absent]);
  const rows = clips.map(([name, r]) => [name, summary(r.registration),
    summary(r.member), summary(r.unseen), summary(r.unfinished)]);
  table("rgb", [`${engines[state.engine]} 영상 조건`, "등록 완료", "등록 일치", "미등록 오선택", "대조 미완료"], rows);
  const shared = "한 바퀴 도는 5.4초 영상으로 등록을 시도했습니다. 대조에는 별도로 만든 세 모델 명단과 1.5초 접근 영상을 썼습니다.";
  $("rgb-note").textContent = apple ? shared + ` 합성 깊이 조건에서 신규 등록 ${reportData.control.mesh.conflict}건을 기존 등록으로 잘못 분류했습니다.` : shared;
  $("pairs").hidden = !apple;
}

function pairedScans() {
  const dataset = reportData.pairs;
  const attempts = dataset.attempts;
  const completed = attempts.filter(row => row.status === "registered").length;
  $("pair-context").textContent = `실제 TrueDepth 기기는 사용하지 않았습니다. 모델 ${dataset.subjects}개를 빈 명단에 하나씩 등록했습니다. 최대 10.2초 동안 두 바퀴를 허용한 ${attempts.length}회 중 ${completed}회가 완료됐고, 이 중 ${dataset.within5}회가 5초 안에 끝났습니다.`;
  const rows = attempts.filter(row => row.mm === Number(state.record)).map(row => {
    const name = element("span", undefined, "model-name");
    name.append(avatar(row.id), "모델 " + row.id);
    const result = row.status === "registered" ? timing(row.elapsed) : "미완료";
    const scans = row.scans.map(s => {
      const verdict = s.status === "correct" ? timing(s.elapsed)
        : s.status === "unfinished" ? "미완료" : "불일치";
      return element("span", verdict, s.status === "correct" ? "correct" : "muted");
    });
    return [name, result, ...(scans.length ? scans : distances.map(() => "—"))];
  });
  table("enrollment", ["모델", "등록 시간", ...distances.map(meters)], rows);
  $("time-note").textContent = `시간은 입력 영상 시작부터 판정까지의 영상 시각입니다. 등록한 서로 다른 모델 ${dataset.registered}개를 대상으로 두 등록 거리의 기록을 모두 합치면 본인 일치는 ${summary(dataset.member)}회, 미등록 오선택은 ${summary(dataset.unseen)}회였습니다. 대시는 등록이 끝나지 않아 대조를 진행하지 않은 경우입니다.`;
}

function synchronize() {
  mark("size", state.size);
  mark("summary-size", state.size);
  models();
  displayCase();
  breakdown();
}

function render() {
  synchronize();
  compareCameras();
  registration();
  pairedScans();
}

interact();
choose("engine", render);
choose("size", synchronize);
choose("summary-size", synchronize, "size");
choose("models", event => {
  displayCase();
  // On a phone the selector is below the portrait. Reveal the changed view
  // after a tap without moving keyboard focus away from the thumbnail row.
  if (event.detail && $("view").getBoundingClientRect().top < 0) {
    $("view").scrollIntoView({block: "start"});
  }
}, "id");
choose("range", displayCase);
choose("pose", displayCase);
choose("preview", preview);
choose("cohort", breakdown);
choose("record", pairedScans);
render();
