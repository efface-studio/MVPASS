"use strict";

const assert = require("node:assert/strict");
const { readFileSync, statSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const fromWeb = createRequire(join(__dirname, "../../web/package.json"));
const { chromium, webkit } = fromWeb("@playwright/test");
const folder = resolve(process.argv[2]);
const url = pathToFileURL(join(folder, "index.html")).href;

async function inspect(browser, width) {
  const page = await browser.newPage({ offline: true, viewport: { width, height: 850 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("request", request => {
    if (!request.url().startsWith("file:")) errors.push(request.url());
  });
  const press = (name, value) => page.locator("#" + name + " [data-value='" + value + "']").click();
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.locator("#results").isVisible());
  assert.ok(await page.locator("#unavailable").isHidden());

  for (const target of await page.locator("[src],[href]").evaluateAll(elements =>
    elements.map(node => node.getAttribute("src") || node.getAttribute("href")))) {
    if (!target || target.startsWith("#")) continue;
    assert.ok(statSync(join(folder, target.split("#")[0])).size, target);
  }
  const data = await page.evaluate(() => window.comparisonData);
  const proof = readFileSync(join(folder,"verification.md"),"utf8");
  assert.ok(proof.includes("미검증") && !/\/Users\/|\/private\/|file:\/\//.test(proof));
  const history = readFileSync(join(folder,"development.md"),"utf8");
  assert.ok(history.includes("개발 중간본") && !/\/Users\/|\/private\/|file:\/\//.test(history));
  if (await page.locator('a[href="registration-research.md"][download]').count()) {
    const research = readFileSync(join(folder, "registration-research.md"), "utf8");
    assert.ok(["합성 입력", "미검증", "Android", "Apple"].every(term => research.includes(term)));
    assert.ok(!/\/Users\/|\/private\/|file:\/\//.test(research));
  } else {
    assert.ok(await page.locator("#interim").count(), "missing follow-up study");
  }
  if (await page.locator("#interim").count()) {
    const panel = page.locator("#interim");
    const copy = await panel.textContent();
    for (const phrase of ["개발 중간 결과", "배포 승인에 사용 불가", "실제 사람과 카메라", "미검증"]) {
      assert.ok(copy.includes(phrase));
    }
    const rows = await panel.locator("table").first().locator("tbody tr").all();
    assert.equal(rows.length, 2);
    let outside = 0;
    for (const row of rows) {
      const [n, selected, rejected, held, missing] = (await row.locator("td").allTextContents()).map(x => Number(x.replaceAll(",", "")));
      assert.equal(n,selected + rejected + held + missing);
      outside += selected;
    }
    assert.equal((await page.locator("#interim-title .bad").textContent()).replaceAll(",", ""), outside + "건");
    await panel.locator("summary").click();
    assert.equal(await panel.locator("details tbody tr").count(), 10);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await panel.locator("summary").click();
  }
  for (const run of data.orders) {
    for (const [key, hash] of Object.entries(run)) {
      if (key.endsWith("_sha256")) assert.ok(proof.includes(hash));
    }
  }
  for (const {engine, version, panels, independent = []} of data.candidates) {
    await press("platform", engine);
    await press("candidate", version);
    const candidate = x => x.engine === engine && x.version === version;
    const phone = engine === "iphone-replay" && !!data.phoneProof;
    assert.equal(await page.locator("#phone").isVisible(), phone);
    if (phone) {
      const evidence = data.phoneProof.filter(candidate);
      const times = data.phoneTiming.filter(candidate);
      assert.equal(evidence.length, 2);
      assert.equal(times.length, 14);
      for (const run of evidence) {
        for (const [key, hash] of Object.entries(run)) {
          if (key.endsWith("_sha256") || key === "build" || key === "judge" || (key === "runner" && hash)) {
            assert.ok(proof.includes(hash));
          }
        }
      }
      const elapsed = times.find(t => t.side === "after" && t.camera === "all");
      const first = page.locator("#phone-data table").first().locator("tbody tr");
      assert.equal(await first.count(), 7);
      const cells = await first.first().locator("td").allTextContents();
      assert.equal(cells[0], String(elapsed.visits));
      assert.equal(cells[2], elapsed.mean_ms.toFixed(1) + "ms");
      assert.equal(cells[4], elapsed.p95_ms.toFixed(1) + "ms");
      const events = data.phoneExceptions.filter(candidate);
      const active = data.safety.find(candidate);
      assert.equal(events.length, active.total - active.correct - active.explicit_unknown);
      const only = new Set(events.map(x => x.visit));
      if (events.length) {
        const note = await page.locator("#phone-data > p").textContent();
        assert.ok(note.includes("방문 " + only.size.toLocaleString("ko-KR") + "회"));
        assert.ok(note.includes(events.length.toLocaleString("ko-KR") + "건의 대조"));
      }
      assert.equal(await page.locator("#phone-data details tbody tr").count(),
        data.phoneProof.filter(x => x.side === "after" && x.build === evidence[0].build).length);
    }
    const admissions = (data.admission || []).filter(candidate);
    const firstSweeps = (data.light || []).filter(candidate);
    assert.equal(await page.locator("#enrollment").isVisible(), !!firstSweeps.length);
    if (firstSweeps.length) {
      assert.equal(firstSweeps.length, 48);
      const valid = firstSweeps.filter(x => !x.control);
      assert.equal(valid.length, 30);
      const totals = key => valid.reduce((t, x) => t + x[key], 0);
      const text = await page.locator("#first-sweep .verdict").textContent();
      assert.ok(text.includes(totals("attempts") + "회 중 " + totals("registered") + "회"));
      assert.ok(text.includes("30개 중 " + totals("meets_95") + "개"));
      const tables = page.locator("#first-sweep table");
      assert.equal(await tables.first().locator("tbody tr").count(), 6);
      assert.equal(await tables.last().locator("tbody tr").count(), 30);
    }
    const extra = (data.continuation || []).filter(candidate);
    assert.equal(await page.locator("#extra-sweep").isVisible(), !!extra.length);
    if (extra.length) {
      const normal = extra.filter(x => !x.control);
      assert.equal(normal.length, 160);
      assert.equal(extra.length - normal.length, 96);
      const text = await page.locator("#extra-sweep .verdict").textContent();
      const count = k => normal.filter(row => row[k]).length;
      assert.ok(text.includes("5초 안에 끝난 건 " + count("within_5s") + "회"));
      assert.ok(text.includes("총 " + count("registered") + "회"));
      const timing = await page.locator("#extra-sweep .timing").textContent();
      assert.ok(timing.includes("충족한 경우는 " + count("front_continuous") + "회"));
      assert.equal(await page.locator("#extra-sweep tbody tr").count(), 4);
    }
    const sequence = (data.sequence || []).filter(candidate);
    assert.equal(await page.locator("#capture-order").isVisible(), !!sequence.length);
    if (sequence.length) {
      assert.equal(sequence.length, 36);
      const other = sequence.filter(r => r.role === "other");
      const value = field => other.reduce((s, row) => s + row[field], 0);
      const cells = page.locator("#capture-comparison tbody tr").first().locator("td");
      assert.equal(await cells.nth(1).textContent(), value("before_new") + " / " + value("attempts"));
      assert.equal(await cells.nth(2).textContent(), value("eligible_new") + " / " + value("attempts"));
      const info = page.locator("#capture-comparison details");
      await info.locator("summary").click();
      assert.ok((await info.textContent()).includes("위변조 차단 성공으로 세지 않았어요."));
      await info.locator("summary").click();
    }
    const blocked = [...data.safety, ...data.dynamic, ...data.repeats, ...data.mixed].some(x =>
      candidate(x) && x.blocked) || admissions.some(x => x.method !== "direct" && (x.wrong || x.duplicate_wrong)) ||
      firstSweeps.some(x => x.control && x.registered) || sequence.some(x => x.unsafe) || extra.some(x => x.unsafe);
    assert.equal(await page.locator("#release").textContent(), blocked ? "배포 불가" : "배포 보류");
    const sets = data.developmentTargets.filter(candidate);
    const targets = page.locator("#dev-target");
    assert.equal(await targets.isVisible(), !!sets.length);
    assert.equal(await page.locator("#target-jump").isVisible(), !!sets.length);
    if (sets.length) {
      assert.equal(sets.length, 8);
      assert.ok(sets.every(x => !independent.includes(x.study) && !["fourth", "fifth"].includes(x.study)));
      const rows = targets.locator("table").first().locator("tbody tr");
      assert.equal(await rows.count(), sets.length + 1);
      const displayed = await rows.evaluateAll(items => items.map(
        item => Array.from(item.querySelectorAll(".score"), score => score.textContent)));
      for (let i = 0; i < sets.length; i++) {
        const x = sets[i];
        assert.equal(x.total, x.eligible + x.ties);
        const values = [[x.hits, x.eligible], [x.correct, x.members], [x.explicit_unknown, x.nonmembers]];
        for (const [j, [hits, total]] of values.entries()) {
          assert.ok(displayed[i][j].includes(hits * 500 >= total * 499 ? "충족" : "미달"));
        }
      }
      const selection = targets.locator("details").first();
      await selection.locator("summary").click();
      assert.ok((await selection.textContent()).includes("선택 편향"));
      for (const x of data.developmentSubsets.filter(x => [engine, "combined"].includes(x.engine))) {
        const eligible = data.developmentTargets.filter(r => r.engine === x.engine || x.engine === "combined");
        const selected = eligible.filter(r => x.subset === "all" || r[x.subset]);
        assert.equal(x.included, selected.length);
        assert.equal(x.eligible, selected.reduce((n, row) => n + row.eligible, 0));
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await selection.locator("summary").click();
      const sourcePanel = targets.locator(".target-rosters");
      const sources = data.developmentRosters.filter(candidate);
      assert.equal(sources.length, sets.reduce((n, x) => n + x.rosters, 0));
      await sourcePanel.locator("summary").click();
      await sourcePanel.locator("table").waitFor({ state: "visible" });
      for (const x of sets) {
        await press("target-study", x.study);
        const records = sources.filter(r => r.study === x.study);
        assert.equal(x.rosters, records.length);
        for (const field of ["correct", "members", "nonmembers", "explicit_unknown", "ties", "blocked"]) {
          assert.equal(x[field], records.reduce((n, row) => n + row[field], 0));
        }
        const cameras = await sourcePanel.locator("#target-camera button").evaluateAll(
          items => items.map(item => item.dataset.value));
        const camera = cameras.at(-1);
        await press("target-camera", camera);
        const selected = records.filter(r => r.source.split("-").at(-2) === camera);
        assert.ok(selected.length);
        assert.equal(await sourcePanel.locator("tbody tr").count(), selected.length);
        if (x.study === "scale") {
          const labels = await sourcePanel.locator("tbody th").allTextContents();
          assert.deepEqual(labels.slice(0, 6).map(s => s.split("명")[0]), [1, 2, 3, 6, 10, 15].map(n => "순차 " + n));
        }
      }
      assert.ok(!(await sourcePanel.textContent()).includes("undefined"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await sourcePanel.locator("summary").click();
    }
    assert.equal(await page.locator("#admission").isVisible(), !!admissions.length);
    if (admissions.length) {
      assert.equal(admissions.length, 9);
      const first = page.locator("#joint-review table").first().locator("tbody tr").first();
      assert.equal(await first.locator("th").textContent(), "동시 승인");
      const ref = admissions.find(x => x.arm === "front" && x.method === "review");
      assert.equal(await first.locator("td").first().textContent(), ref.correct + " / " + ref.members);
      for (const x of admissions) {
        assert.equal(x.correct + x.missed + x.member_pending + x.member_wrong, x.members);
        assert.equal(x.external_rejected + x.external_pending + x.external_wrong, x.external);
        assert.equal(x.held_rejected + x.held_pending + x.held_wrong, x.held);
      }
    }
    const distances = data.dynamicDistance.filter(candidate);
    const gallery = data.dynamicGalleries.filter(candidate);
    assert.equal(await page.locator("#dynamic > .distance-review .by-gallery tbody tr").count(), gallery.length);
    const distanceRows = page.locator("#dynamic > .distance-review .by-distance tbody tr");
    assert.equal(await distanceRows.count(), distances.length);
    for (const motion of data.dynamic.filter(candidate)) {
      const samples = distances.filter(x => x.study === motion.study);
      const groups = gallery.filter(x => x.study === motion.study);
      for (const k of ["correct", "total", "explicit_unknown", "blocked", "unfinished"]) {
        assert.equal(samples.reduce((sum, row) => sum + row[k],0),motion[k]);
        assert.equal(groups.reduce((sum, row) => sum + row[k],0),motion[k]);
      }
    }
    const rosters = data.fresh.filter(candidate);
    assert.equal(await page.locator("#fresh").isVisible(), !!rosters.length);
    for (const study of new Set(rosters.map(x => x.study))) {
      const fresh = rosters.filter(x => x.study === study);
      await press("roster-study", study);
      const status = await page.locator("#roster-status").textContent();
      assert.equal(status.includes("처음"), independent.includes(study));
      assert.equal(fresh.length, 24);
      const primary = page.locator("#rosters > .scroll").first();
      assert.equal(await primary.locator("tbody tr").count(), 6);
      assert.equal(await primary.locator(".bad").count(), fresh.filter(x => x.meets_95 === 0).length);
      const coverage = page.locator("#rosters > .scene-coverage");
      assert.equal(await coverage.locator("table").count(), 2);
      const gallery = data.galleryScenes.filter(x => candidate(x) && x.study === study);
      const combined = gallery.reduce((n, row) => n + row.total, 0);
      const members = data.galleryMembers.filter(x => candidate(x) && x.study === study);
      const misses = members.filter(x => x.correct < x.comparisons);
      const person = page.locator("#rosters > .member-coverage");
      assert.equal(await person.locator("tbody tr").count(), misses.length);
      assert.equal(members.reduce((n, r) => n + r.comparisons, 0), gallery.reduce((n, r) => n + r.members, 0));
      const lowest = Math.min(...members.map(x => x.correct / x.comparisons));
      const warning = page.locator("#rosters > .member-note");
      assert.equal(await warning.isVisible(), lowest < 0.95);
      if (lowest < 0.95) {
        const message = await warning.textContent();
        assert.ok(members.some(x => x.correct / x.comparisons === lowest && message.includes(x.subject)));
        await person.locator("summary").click();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await person.locator("summary").click();
      }
      assert.equal(gallery.filter(x => x.scope === "primary").reduce((n, r) => n + r.total, 0), 240);
      assert.equal(combined, data.safety.find(x => candidate(x) && x.study === study).total);
      for (const row of gallery) {
        const losses = row.member_rejected + row.member_ambiguous + row.member_changed +
          row.member_incomplete + row.wrong_identity;
        assert.equal(row.members, row.correct + losses);
      }
      if (study === "fourth") {
        const first = page.locator("#rosters > details").first();
        const rows = await first.locator("table").last().locator("tbody th[scope='row']").allTextContents();
        assert.deepEqual(rows.sort(), ["가까이·측광", "안경", "약광·회전", "원거리·상하 기울기"].sort());
      }
      if (study === "fifth") {
        const split = data.identitySplit;
        const previous = split.filter(x => x.set === "previous");
        const freshPeople = split.filter(x => x.set === "fifth");
        assert.equal(previous.length,22);
        assert.equal(freshPeople.length,10);
        const labels = await primary.locator(".roster-names").allTextContents();
        assert.equal(labels.length,6);
        assert.ok(labels.every(names => names === "-" || names.split("·").every(name => /^N50[1-6]$/.test(name))));
        const content = await page.locator("#rosters").textContent();
        for (const field of ["skin_mesh_sha256","skin_rgba_sha256"]) {
          const seen = new Set(previous.map(x => x[field]));
          for (const x of freshPeople) {
            assert.ok(!seen.has(x[field]));
            seen.add(x[field]);
          }
        }
        for (const field of ["min_previous_rms_mm","min_fifth_rms_mm"]) {
          const nearest = Math.min(...freshPeople.map(x => x[field]));
          assert.ok(nearest > 0 && content.includes(nearest.toFixed(2) + "mm"));
        }
        assert.ok(content.includes("미등록 1조 거부") && content.includes("미등록 2조 거부"));
      }
      assert.equal(await page.locator("#rosters > details:last-child tbody tr").count(), 6);
      const hashes = data.orders.filter(x => x.engine === engine && x.study === study &&
        (x.version === "original" || x.version === version));
      const codes = page.locator("#rosters > .orders code");
      assert.equal(await codes.count(),hashes.length*4);
      if (hashes.length) {
        const short = await codes.allTextContents();
        for (const x of hashes)
          for (const key of ["input_order", "registration_order", "rosters", "verdicts"])
            assert.ok(short.includes(x[key + "_sha256"].slice(0,12)));
      }
      const repeats = data.repeats.filter(x => candidate(x) && x.study === study);
      const retry = page.locator("#rosters > details").filter({hasText:"한 번 더 실행"});
      assert.equal(await retry.count(), repeats.length);
      if (repeats.length) {
        assert.equal(await retry.locator("table").last().locator("tbody tr").count(), 6);
        assert.equal(await retry.locator("table").first().locator("td").last().textContent(),
          repeats[0].blocked.toLocaleString("ko-KR"));
      }
      for (const row of data.visibility.filter(x => candidate(x) && x.study === study)) {
        assert.equal(row.members + row.nonmembers, row.visits);
      }
    }
    const alerts = page.locator("#safety > p");
    const scenes = data.scenes.filter(candidate);
    assert.equal(await page.locator("#hard-cases > .scroll tbody tr").count(), scenes.length);
    for (const row of scenes) {
      assert.equal(row.frames, row.total * 3);
      assert.equal(row.frames, row.extracted + row.no_face + row.landmarks + row.closer + row.crowd + row.other_phase);
    }
    const mixed = data.mixed.filter(candidate);
    assert.equal(await page.locator("#mixed").isVisible(), !!mixed.length);
    assert.equal(await page.locator("#track-review tbody tr").count(), mixed.length*2);
    for (const x of mixed) {
      assert.equal(x.blocked, x.direct_selected - x.prevented + x.introduced);
      assert.equal(x.total, x.blocked + x.changed + x.unknown + x.ambiguous + x.incomplete + x.empty);
      if ("changed_candidate" in x) {
        const first = mixed.find(y => y.study === x.study && !("changed_candidate" in y));
        assert.equal(x.total, first.total);
        for (const k of ["changed_candidate", "changed_direct"]) {
          assert.ok(Number.isInteger(x[k]) && x[k] >= 0 && x[k] <= x.total);
        }
        assert.ok((await page.locator("#track-review").textContent()).includes("역순으로 다시 실행"));
      }
    }
    const crowd = mixed.filter(x => x.study === "stress");
    if (crowd.length) {
      assert.deepEqual(crowd.map(x => x.scene).sort(), ["foreground", "single", "tie"]);
      const text = await page.locator("#track-review").textContent();
      for (const label of ["단독", "앞사람 교체", "같은 거리의 두 사람"]) assert.ok(text.includes(label));
    }
    const coverage = data.coverage.filter(candidate);
    assert.equal(await page.locator("#coverage").isVisible(), !!coverage.length);
    assert.equal(await page.locator("#coverage-review tr td:last-child").count(), coverage.length);
    for (const row of [...data.safety.filter(candidate),...data.repeats.filter(candidate)]) {
      const methods = coverage.filter(x => x.study === row.study && x.repeat === Number("changed_scores" in row));
      if (!methods.length && engine === "iphone-replay") continue;
      for (const k of ["total", "members", "nonmembers", "blocked"])
        assert.equal(methods.reduce((sum, x) => sum + x[k], 0),row[k]);
    }
    const direct = data.direct.filter(candidate);
    assert.equal(await page.locator("#decisions").isVisible(), !!direct.length);
    if (direct.length) {
      const details = page.locator("#decision-review table");
      assert.equal(await details.count(), 2);
      const both = await details.first().locator("tbody td:last-child").allTextContents();
      assert.deepEqual(both, direct.map(x => x.direct_blocked.toLocaleString("ko-KR") + " → " +
        x.candidate_blocked.toLocaleString("ko-KR")));
      assert.equal(await details.last().locator("tbody tr").count(), direct.length);
      for (const x of direct) {
        assert.equal(x.direct_total, x.candidate_total);
        assert.equal(x.to_hold + x.to_correct + x.to_rejection, x.stopped);
      }
    }
    const sizes = data.scale.filter(candidate);
    assert.equal(await page.locator("#sizes").isVisible(), !!sizes.length);
    if (sizes.length) {
      const scaleHashes = data.orders.filter(x => candidate(x) && x.study === "scale");
      assert.equal(await page.locator("#gallery-repeat .orders code").count(), scaleHashes.length*4);
      const retest = data.repeats.filter(x => candidate(x) && x.study === "scale");
      assert.equal(await page.locator("#gallery-repeat .repeat-sizes").count(), retest.length);
      for (const scope of ["same", "cross", "all"]) {
        await press("scope-select", scope);
        const seq = page.locator("#gallery-review table").first();
        assert.equal(await seq.locator("tbody tr").count(), 6);
        const matched = sizes.filter(x => x.scope === scope && x.method === "seq");
        const selected = await seq.locator("tbody td:last-child").allTextContents();
        assert.deepEqual(selected, matched.map(x => x.blocked.toLocaleString("ko-KR")));
        if (retest.length) {
          const repeated = data.repeatScale.filter(x => candidate(x) && x.scope === scope);
          const retry = page.locator("#gallery-repeat .repeat-sizes table").first();
          const chosen = await retry.locator("tbody td:last-child").allTextContents();
          assert.deepEqual(chosen, repeated.filter(x => x.method === "seq").map(x => x.blocked.toLocaleString("ko-KR")));
          if (scope === "all") {
            for (const k of ["total", "members", "nonmembers", "blocked"])
              assert.equal(repeated.reduce((s, x) => s + x[k], 0), retest[0][k]);
          }
        }
      }
    }
    const incidents = data.risk.filter(x => candidate(x) && x.selections);
    assert.equal(await alerts.count(), incidents.length);
    for (const [i, risk] of incidents.entries()) {
      const text = await alerts.nth(i).textContent();
      assert.ok(text.includes("방문 " + risk.unique_visits.toLocaleString("ko-KR") + "회"));
      assert.ok(text.includes("명단 " + risk.sources.toLocaleString("ko-KR") + "개"));
    }
    for (const trial of panels) {
      await press("sample", trial.study);
      assert.equal((await page.locator("#scope").textContent()).includes("처음"), independent.includes(trial.study));
      const cells = page.locator("#rates button");
      assert.equal(await page.locator("#rates tbody tr").count(), 6);
      assert.equal(await cells.count(), trial.study === "core" ? 18 : 24);
      const rerun = (data.repeatCore || []).filter(candidate);
      const visible = trial.study === "core" && !!rerun.length;
      assert.equal(await page.locator("#core-repeat").isVisible(), visible);
      if (visible) {
        assert.equal(rerun.length,18);
        const repeated = page.locator("#core-repeat details").first();
        const counts = await repeated.locator("table").nth(1).locator("tbody tr td b").allTextContents();
        assert.equal(counts.length,18);
        rerun.forEach((row,index) => assert.ok(counts[index].includes(row.after_correct + " / " + row.after_total)));
        assert.equal(await page.locator("#core-repeat .orders code").count(), 16);
      }
      assert.equal(await page.locator("#threshold").textContent(),
        "95% 이상 " + trial.passed + " / " + trial.matrix.length + "칸");
      const text = await page.locator("#rates button small").allTextContents();
      trial.matrix.forEach((x, i) => assert.equal(
        text[i], x.after_correct + " / " + x.after_total + (x.after_meets_95 ? "" : " 미달")
      ));
      await cells.last().focus();
      await page.keyboard.press("Enter");
      if (width <= 740) {
        const sheet = page.locator("#sheet");
        await sheet.waitFor({state:"visible"});
        await page.keyboard.press("Escape");
        await sheet.waitFor({state:"hidden"});
        await cells.first().click();
        await page.locator("#dismiss").click();
        await sheet.waitFor({state:"hidden"});
      }
      assert.equal(await page.locator("#rates [aria-pressed=true]").count(), 1);
      await page.locator("#inline-detail #detail").waitFor({state:"visible"});
      await page.evaluate(() => document.querySelectorAll("details").forEach(x => {x.open = true;}));
      const overflow = await page.evaluate(() =>
        document.documentElement.scrollWidth > innerWidth ||
        Array.from(document.querySelectorAll("div.scroll")).some(n => n.scrollWidth > n.clientWidth)
      );
      assert.ok(!(await page.locator("body").innerText()).match(/undefined|NaN|Infinity/));
      assert.ok(!overflow, "overflow at " + width + "px on " + trial.study);
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function main() {
  const name = process.argv[3] || "chromium";
  const engine = {chromium, webkit}[name];
  assert.ok(engine, "use chromium or webkit");
  const browser = await engine.launch({executablePath: process.argv[4]});
  try {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await inspect(browser, width);
      console.log(name, width, "OK");
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
