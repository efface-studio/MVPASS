// The UI lives on the glass. All labels, selection states and touch feedback
// use the product captures, with only demonstration data in the editable fields.
import { ease, label, rect, tick } from "/studio/desk/displays.mjs";
const ink = "#151f30",
  blue = "#1c50dd",
  green = "#137c54",
  slate = "#536173";
function text(c, value, x, y, size, weight = 630, fill = ink) {
  label(c, value, x, y, size, weight, fill, "center");
}
function touch(c, x, y, t, color = blue) {
  if (t < 0 || t > 0.58) return;
  const p = ease(0, 0.58, t);
  c.save();
  c.globalAlpha = (1 - p) * 0.7;
  c.lineWidth = 2.25;
  c.strokeStyle = color;
  c.beginPath();
  c.arc(x, y, 7 + p * 33, 0, Math.PI * 2);
  c.stroke();
  c.globalAlpha *= 0.4;
  c.fillStyle = color;
  c.fill();
  c.restore();
}
function header(c, logo) {
  c.drawImage(logo, 25, 19, 82, 23);
  rect(c, 302, 26, 6, 6, 3, green);
  label(c, "온라인", 316, 34, 13, 550, slate);
}
function result(c, y, t, copy) {
  const pop = ease(0, 0.37, t);
  const title = ease(0.16, 0.49, t);
  c.save();
  tick(c, 202.5, y, 31 * pop, ease(0.2, 0.55, t));
  c.globalAlpha *= title;
  text(c, copy[0], 202.5, y + 76 + 10 * (1 - title), 24, 740);
  text(c, copy[1], 202.5, y + 112 + 10 * (1 - title), 17, 620, slate);
  text(c, copy[2], 202.5, y + 143 + 10 * (1 - title), 14, 490, slate);
  c.restore();
}

// The camera sees a second device present its member QR. The example comes
// from the same captured member web as the rest of the homepage.
export function phone(c, t, images) {
  const verified = ease(3, 3.38, t);
  c.save();
  c.translate(0, 73);
  header(c, images.logo);
  if (verified < 1) {
    c.save();
    c.globalAlpha = 1 - verified;
    label(c, "QR 출석", 25, 110, 29, 740);
    const move = ease(0.37, 1.99, t);
    const read = ease(1.26, 2.64, t);
    const ok = t > 2.49;
    c.save();
    rect(c, 22, 149, 361, 366, 18, "#24282c");
    c.clip();
    c.drawImage(images.lobby, 0, 115, 405, 420);
    rect(c, 0, 120, 405, 420, 0, "#09182556");
    c.save();
    c.translate(201 - 46 * (1 - move), 333 + 369 * (1 - move));
    c.rotate(-0.19 + 0.17 * move);
    rect(c, -145, -215, 290, 520, 36, "#191e25", "#696f73", 3);
    rect(c, -139, -210, 278, 509, 31, "#fff");
    c.drawImage(images.qr, 95, 385, 590, 590, -115, -115, 230, 230);
    text(c, "회원 QR", 0, -129, 16, 720);
    text(c, "남은 시간 " + (t < 2 ? "57" : "56") + "초", 0, 146, 14, 610, blue);
    c.restore();
    c.translate(202.5, 330);
    c.lineWidth = 5;
    c.lineCap = "round";
    c.strokeStyle = ok ? "#29d786" : "white";
    for (let n = 0; n < 4; n++) {
      c.beginPath();
      c.moveTo(-127, -85);
      c.arcTo(-127, -127, -85, -127, 15);
      c.lineTo(-85, -127);
      c.stroke();
      c.rotate(Math.PI / 2);
    }
    if (read > 0 && read < 1) {
      const line = read * 230 - 115;
      const g = c.createLinearGradient(0, line - 28, 0, line);
      g.addColorStop(0, "#23fbaa00");
      g.addColorStop(1, "#23fbaa66");
      rect(c, -116, line - 28, 232, 28, 0, g);
      rect(c, -116, line, 232, 2, 1, "#14eb98");
    }
    c.restore();
    text(c, ok ? "QR 확인 완료" : "회원 QR 코드를 보여 주세요.", 202.5, 568, 20, 680, ok ? green : ink);
    c.restore();
  }
  if (verified > 0) {
    c.save();
    c.globalAlpha = verified;
    result(c, 273, t - 3.08, ["출석 완료", "홍길동 님", "오후 1시 10분"]);
    rect(c, 23, 658, 359, 59, 14, blue);
    text(c, "다음 사람 출석", 202.5, 695, 18, 670, "white");
    c.restore();
  }
  c.restore();
  // Physical camera cutout and system edge insets of the phone.
  rect(c, 142, 12, 121, 36, 18, "#060606");
  text(c, "1:10", 74, 39, 16, 660);
  for (let i = 0; i < 4; i++) rect(c, 303 + i * 4, 37 - (i + 1) * 3, 3, (i + 1) * 3, 1, ink);
  rect(c, 330, 26, 24, 11, 3, null, ink, 1.2);
  rect(c, 332, 28, 19, 7, 1.5, ink);
  rect(c, 353, 29, 3, 5, 1, ink);
  rect(c, 131, 834, 143, 5, 3, "#111");
}

export function lobbyKiosk(c, t, images) {
  const enter = ease(0.68, 1.06, t);
  const confirm = ease(3.39, 3.74, t);
  const cardY = 1 - ease(0.86, 1.25, t);
  const form = ease(1.64, 2, t);
  const pop = ease(3.22, 3.33, t) - ease(3.33, 3.49, t);
  header(c, images.logo);
  // Reserve the same header, service selection and footer through the tap.
  if (enter < 1) {
    c.save();
    c.globalAlpha = 1 - enter;
    c.drawImage(images.ready, 0, 0, 405, 630);
    rect(c, 22, 57, 184, 24, 0, "white");
    label(c, "이페이스", 28, 75, 12, 540, slate);
    touch(c, 279, 345, t - 0.42);
    c.restore();
  }
  if (enter === 0) return;
  if (form < 1) {
    c.save();
    c.globalAlpha = enter * (1 - form);
    c.translate(0, 21 * cardY);
    label(c, "행사 신청", 27, 113, 26, 745);
    c.save();
    rect(c, 27, 151, 351, 188, 16, "#fafafa");
    c.clip();
    c.drawImage(images.form, 1048, 300, 339, 213, 23, 144, 360, 203);
    c.restore();
    label(c, "청소년 로봇 만들기 체험", 27, 382, 24, 725);
    label(c, "12월 26일   오후 2시 ~ 4시", 27, 416, 17, 535, slate);
    rect(c, 27, 460, 351, 60, 15, blue);
    text(c, "참가 정보 입력", 202.5, 497, 19, 675, "white");
    touch(c, 264, 489, t - 1.42, "#fff");
    c.restore();
  }
  if (form > 0 && confirm < 1) {
    c.save();
    c.globalAlpha = form * (1 - confirm);
    c.translate(0, 19 * (1 - form));
    c.drawImage(images.form, 0, 0, 405, 590);
    rect(c, 33, 196, 251, 32, 0, "white");
    const name = ["", "홍", "홍길", "홍길동"][Math.floor(ease(1.91, 2.35, t) * 3)];
    label(c, name, 39, 215, 15, 570, ink);
    if (t < 2.47) rect(c, 41 + name.length * 13, 201, 1.5, 17, 1, blue);
    const accept = ease(2.55, 2.79, t);
    rect(c, 336, 333, 52, 26, 2, "white");
    rect(c, 344, 339, 35, 16, 10, accept > 0.5 ? blue : "#c6cbd3");
    rect(c, 346 + accept * 19, 341, 12, 12, 8, "white");
    touch(c, 361, 347, t - 2.56);
    rect(c, 23, 387, 359, 54, 5, "white");
    rect(c, 26 + 5 * pop, 394 + 2 * pop, 353 - 10 * pop, 41 - 4 * pop, 8, accept > 0.5 ? blue : "#d4dae1");
    text(c, "신청하기", 202.5, 419, 13, 635, accept > 0.5 ? "white" : slate);
    touch(c, 208, 414, t - 3.21, "white");
    c.restore();
  }
  if (confirm > 0) {
    c.save();
    c.globalAlpha = confirm;
    result(c, 231, t - 3.45, ["신청 확정", "청소년 로봇 만들기 체험", "12월 26일  오후 2시 · 창작실"]);
    rect(c, 26, 605, 353, 60, 13, blue);
    text(c, "처음으로", 202.5, 642, 18, 675, "white");
    c.restore();
  }
}
