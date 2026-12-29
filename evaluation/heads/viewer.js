"use strict";

const $ = (id) => document.getElementById(id);
const state = {
  engine: "ap", size: "fhd", range: "1000", pose: "front",
  id: "E", preview: "orbit", cohort: "member", record: "650",
};
const poses = {front: "정면", left: "좌 30°", right: "우 30°", up: "위 15°", down: "아래 15°"};
const profile = {hd: "HD", fhd: "FHD"};
const category = {member: "등록 완료", not_in_gallery: "등록 보류", unseen: "미등록"};
const engines = {ap: "Apple", an: "Android"};
const reasons = {ok: "추출", closer: "얼굴 크기", landmarks: "특징점", none: "미검출", crowd: "여러 얼굴", changed: "얼굴 변경"};
const experiment = () => reportData[state.engine];
const series = () => experiment().cases[state.size];
const current = () => series().rows.find(row =>
  row.id === state.id && row.mm === Number(state.range) && row.pose === state.pose);
const meters = value => `${Number(value) / 1000} m`;
const image = (label, angle = 0) => `assets/turn/${label}/${angle}.webp`;
const frame = row => `assets/inputs/${row.input}`;

function element(tag, content, cls) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (cls) node.className = cls;
  return node;
}

function mark(id, value) {
  $(id).querySelectorAll("button").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.value === value)));
}

function choose(id, update, key = id) {
  const group = $(id);
  mark(id, state[key]);
  group.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    state[key] = button.dataset.value;
    mark(id, state[key]);
    update(event);
  });
}

function avatar(id) {
  const img = element("img");
  img.alt = "";
  img.src = image(id);
  img.draggable = false;
  return img;
}

function models() {
  const groups = $("models");
  const remembered = document.activeElement?.dataset.value;
  const focused = groups.contains(document.activeElement);
  groups.replaceChildren();
  for (const [type, label] of Object.entries(category)) {
    const set = element("div", undefined, "set");
    set.append(element("h3", label));
    for (const id of series()[type]) {
      const button = element("button");
      button.dataset.value = id;
      button.setAttribute("aria-label", `${label} 모델 ${id}`);
      button.append(avatar(id), element("span", id));
      set.append(button);
    }
    groups.append(set);
  }
  mark("models", state.id);
  if (focused) groups.querySelector(`button[data-value="${remembered}"]`)?.focus();
}

function scorebar(score) {
  // The bar shares a fixed centre line for positive and negative cosine values.
  const ns = "http://www.w3.org/2000/svg";
  const bar = document.createElementNS(ns, "svg");
  bar.setAttribute("viewBox", "-100 0 200 6");
  bar.setAttribute("preserveAspectRatio", "none");
  bar.setAttribute("aria-hidden", "true");
  function rect(x, width, cls) {
    const part = document.createElementNS(ns, "rect");
    for (const [name, val] of Object.entries({x, width, height: 6, rx: 1, class: cls})) {
      part.setAttribute(name, val);
    }
    bar.append(part);
  }
  rect(-100, 200, "track");
  rect(0, 0.8, "zero");
  if (Number.isFinite(score)) rect(Math.min(0, score * 100), Math.abs(score) * 100, "fill");
  return bar;
}

function scores(row) {
  const area = $("scores");
  area.replaceChildren();
  const head = element("div", undefined, "key");
  head.append(element("span", "등록 모델"), element("span", "유사도  −1 ~ 1"));
  area.append(head);
  for (const id of series().member) {
    const score = row.scores[id];
    const candidate = element("div", undefined, "candidate");
    candidate.append(avatar(id), element("b", id));
    const selected = row.winner === id;
    if (selected) candidate.classList.add(row.outcome === "correct" ? "correct" : "wrong");
    candidate.append(element("span", selected ? "선택" : "", "selected"), scorebar(score),
      element("span", score === undefined ? "—" : score.toFixed(3), "measure"));
    area.append(candidate);
  }
}

function finding(row) {
  const id = row.id;
  const messages = {
    correct: [`등록 모델 ${id}와 일치`, "세 프레임에서 같은 모델을 올바르게 선택했습니다."],
    wrong_identity: [`${id} 대신 ${row.winner} 선택`, "명단에 있는 본인과 다른 모델을 선택했습니다."],
    false_selection: [`${id}를 ${row.winner}로 잘못 선택`,
      row.category === "unseen" ? "등록을 시도하지 않은 모델을 명단 속 얼굴로 오인했습니다." :
        "등록이 보류된 모델을 명단 속 다른 얼굴로 오인했습니다."],
    incomplete: ["대조에 필요한 프레임 부족",
      `세 장 중 ${row.valid.filter(Boolean).length}장에서만 얼굴 특징을 추출했습니다.`],
    unknown: ["일치하는 모델 없음", "등록된 얼굴과 충분히 비슷한 후보가 없었습니다."],
    ambiguous: ["선택 보류", "한 명으로 판단할 만큼 후보 사이의 차이가 뚜렷하지 않았습니다."],
    changed: ["선택 보류", "세 프레임에서 일관된 얼굴 특징을 확보하지 못했습니다."],
    empty: ["명단 없음", "대조 가능한 등록 모델이 없습니다."],
  };
  const [title, note] = messages[row.outcome];
  const error = ["wrong_identity", "false_selection"].includes(row.outcome);
  $("decision").textContent = title;
  $("decision").className = error ? "wrong" : row.outcome === "correct" ? "correct" : "";
  $("reason").textContent = note;
  const widths = row.width.filter(value => value > 0).sort((a, b) => a-b);
  const count = widths.length;
  const median = count ? (widths[Math.floor(count/2)] + widths[Math.floor((count-1)/2)]) / 2 : null;
  $("pixels").textContent = `얼굴 폭 중앙값  ${median ? median + " px" : "측정 불가"}`;
}

const turn = reportData.turn;
const yaw = $("yaw");
yaw.min = -turn.end;
yaw.max = turn.end;
yaw.step = turn.step;
let dragged = null;
let poseKey;
let windowKey;
const cache = new Map();
function project(key) {
  poseKey = key;
  yaw.value = typeof key === "number" ? key : 0;
  $("angle").textContent = key === "up" || key === "down" ? poses[key] : key + "°";
  yaw.setAttribute("aria-valuetext", $("angle").textContent);
  $("model").src = image(state.id, key);
  $("model").alt = `합성 모델 ${state.id}, ${$("angle").textContent} 미리보기`;
}
function reset() {
  project(({left: -30, right: 30, front: 0, up: "up", down: "down"})[state.pose]);
}
function preview() {
  const orbit = state.preview === "orbit";
  $("view").classList.toggle("input", !orbit);
  $("orbit").hidden = !orbit;
  $("frame-note").hidden = orbit;
  $("model-id").textContent = "모델 " + state.id;
  $("model-file").href = orbit ? `models/${state.id}.glb` : frame(current());
  $("file-label").textContent = orbit ? "GLB" : "JPG";
  if (orbit) {
    reset();
  } else {
    $("model").src = frame(current());
    $("model").alt = `${profile[state.size]} 합성 영상의 두 번째 프레임, 모델 ${state.id}, ${poses[state.pose]}, ${meters(state.range)}`;
  }
}
function warm() {
  // Keep just the nearest views. Decoding every angle at once is expensive on tablets.
  const angle = Number(yaw.value);
  const key = state.id + angle;
  if (windowKey === key || state.preview !== "orbit") return;
  windowKey = key;
  const adjacent = new Set();
  for (const offset of [-2, -1, 1, 2]) {
    const next = angle + offset * turn.step;
    if (Math.abs(next) <= turn.end) adjacent.add(image(state.id, next));
  }
  for (const path of cache.keys()) {
    if (!adjacent.has(path)) cache.delete(path);
  }
  for (const path of adjacent) {
    if (cache.has(path)) continue;
    const img = new Image();
    img.decoding = "async";
    img.src = path;
    cache.set(path, img);
  }
}
function interact() {
  const view = $("view");
  function step(delta) {
    const labels = Object.keys(category).map(key => series()[key]).join("");
    const index = (labels.indexOf(state.id) + delta + labels.length) % labels.length;
    state.id = labels[index];
    displayCase();
  }
  $("previous").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  yaw.addEventListener("input", () => {
    project(Number(yaw.value));
    warm();
  });
  yaw.addEventListener("focus", warm);
  $("reset").addEventListener("click", reset);
  view.addEventListener("pointerenter", warm);
  view.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || state.preview !== "orbit" || e.target.closest("a,button")) return;
    warm();
    dragged = {pointer: e.pointerId, x: e.clientX, yaw: Number(yaw.value)};
    view.setPointerCapture(e.pointerId);
    view.classList.add("grabbing");
  });
  view.addEventListener("pointermove", e => {
    if (dragged?.pointer !== e.pointerId) return;
    const value = dragged.yaw + (e.clientX - dragged.x) * 170 / view.clientWidth;
    const deg = Math.max(-turn.end, Math.min(turn.end, Math.round(value / turn.step) * turn.step));
    if (deg !== poseKey) {
      project(deg);
      warm();
    }
  });
  view.addEventListener("lostpointercapture", () => {
    dragged = null;
    view.classList.remove("grabbing");
  });
  $("detail").addEventListener("click", () => {
    const row = current();
    $("frame-context").textContent = `${engines[state.engine]} · ${profile[state.size]} · 모델 ${row.id} · ${meters(row.mm)} · ${poses[row.pose]}`;
    $("original").src = frame(row);
    $("original").alt = "합성 입력의 두 번째 프레임";
    table("frame-table", ["시점", "얼굴 폭", "특징 추출", "처리 시간"],
      row.phase.map((p, i) => [`${i * 100} ms`, row.width[i] ? row.width[i] + " px" : "—",
        row.valid[i] ? "성공" : reasons[p] ?? p, row.time[i].toFixed(2) + " ms"]));
    $("dialog").showModal();
  });
  $("close").addEventListener("click", () => $("dialog").close());
}

function displayCase() {
  const row = current();
  $("environment").textContent = state.engine === "ap" ? "macOS에서 실행한 Apple 코드" : "Android 에뮬레이터";
  const labels = series();
  $("ordering").textContent = `등록 거리 0.65 m. 후보 8개를 역순으로 등록해 ${[...labels.member].join("·")}와 대조했습니다. 정순에서는 ${[...labels.forward].join("·")}가 등록됐습니다. 여기서는 정지 영상 세 장으로 얼굴을 비교했고, 생체 확인은 아래의 영상 등록 시험에서 따로 다뤘습니다.`;
  mark("models", state.id);
  preview();
  finding(row);
  scores(row);
}
