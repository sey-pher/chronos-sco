"use strict";
const assert = require("node:assert/strict");
const sorted = ids => [...ids].sort();

function verifyLot(actual, expected) {
  function normalized(lot) {
    assert.match(lot.expiresAt, /(?:Z|[+-]\d\d:\d\d)$/);
    return { ...lot, expiresAt: new Date(lot.expiresAt).toISOString() };
  }
  assert.deepEqual(normalized(actual), normalized(expected));
}

async function verifyToday(page) {
  assert.equal(await page.title(), "Chronos SCO");
  await page.locator("#panel-content").waitFor();
  assert.equal(await page.locator("h1#today").innerText(), "Today at LOC-WARE-001");
}

function verifyAnswer(answer, data, plan) {
  assert.ok(answer.includes(plan.policy), "Reply should identify the selected policy");
  const lines = answer.split("\n").filter(s => s.startsWith("• "));
  const received = lines.map(line => {
    const matches = Object.entries(data.order_labels).filter(([, label]) =>
      line.startsWith("• " + label.customer + " · " + label.date + " · "));
    const unique = matches.filter(([id]) => plan.deferred.includes(id));
    const exact = unique.length === 1 ? unique : unique.filter(([id]) => line.includes(id));
    assert.equal(exact.length, 1, "Each displayed order must be identifiable");
    if (plan.ready === 60) assert.ok(line.includes("missing 2 × PART001"));
    return exact[0][0];
  });
  assert.deepEqual(sorted(received), sorted(plan.deferred));
}

async function verifyRescue(page, base) {
  await page.goto(base + "/dashboard");
  await verifyToday(page);
  const url = base + "/rescue-preview?case=critical";
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === url),
    page.locator(".attention .primary").click()
  ]);
  assert.equal(response.status(), 200);
  const data = await response.json();
  const { ids, ready_by_policy: readyByPolicy } = data.order_map;
  assert.equal(ids.length, 83);
  assert.equal(new Set(ids).size, 83);
  assert.deepEqual(ids.slice(0, 25), data.protected_ids);
  assert.deepEqual(data.plans.map(p => p.ready), [53, 56, 60]);
  assert.equal(data.best_observed.policy, data.plans[2].policy);
  const read = id => page.locator("#" + id).innerText();
  await page.locator("#after").filter({hasText:"60 / 83"}).waitFor();
  const rows = await page.locator("#matrix tbody tr").evaluateAll(rs =>
    rs.map(r => [...r.cells].map(c => c.textContent)));
  assert.deepEqual(rows.map(row => row[0].split(" · ").at(-1)), ids);
  let baseline;
  for (const [i, plan] of data.plans.entries()) {
    const ready = new Set(readyByPolicy[plan.policy]);
    assert.equal(ready.size, plan.ready);
    assert.ok(data.protected_ids.every(id => ready.has(id)));
    assert.equal(plan.units_overallocated, 0);
    for (const [status, members] of [["Ready", ready], ["Deferred", plan.deferred]]) {
      const shown = ids.filter((id,j) => rows[j][i+1] === status);
      assert.deepEqual(sorted(shown), sorted(members));
    }
    const original = new Set([...ready].filter(id => !plan.added.includes(id)).concat(plan.deferred));
    assert.equal(original.size, 65);
    baseline ??= original;
    assert.deepEqual(original, baseline);
  }
  for (const [i, lost, question] of [
    [0,15,"Which orders are deferred under the selected option?"],
    [2,5,"And now which ones?"]
  ]) {
    const plan = data.plans[i];
    await page.locator("#choices input").nth(i).check();
    assert.equal(await read("after"), plan.ready + " / 83");
    assert.equal(await read("urgent"), "25 / 25");
    assert.equal(await read("over"), "0");
    assert.equal(await read("lost"), String(lost));
    assert.equal(plan.deferred.length, lost);
    if (!i) await page.locator("#desk-launch").click();
    await page.fill("#desk-question", question);
    await page.press("#desk-question", "Enter");
    await page.waitForFunction(q =>
      document.querySelector(".desk-turn:last-child .desk-question")?.textContent === q &&
      document.querySelector("#desk-panel form")?.getAttribute("aria-busy") === "false", question);
    const turn = page.locator(".desk-turn").last();
    verifyAnswer(await turn.locator(".desk-reply").innerText(), data, plan);
    assert.equal(await turn.locator("a").first().evaluate(a => a.href), url);
  }
  const last = data.plans[2];
  assert.deepEqual(sorted(last.shortages.map(x => x.order)), sorted(last.deferred));
  last.shortages.forEach(x => assert.deepEqual(x.items, {PART001:2}));
  await page.locator("#desk-panel").getByRole("button", {name:"Close", exact:true}).click();
  await page.locator("input[name=scenario-preview][value=severe]").check();
  await page.click("#run");
  await page.locator("#decision").filter({hasText:"Do not approve this plan"}).waitFor();
  assert.equal(await read("urgent"), "10 / 25");
  return {ready:data.plans.map(p => p.ready), deferred:last.deferred, severe:await read("decision")};
}
module.exports = {verifyRescue, verifyToday, verifyLot, verifyAnswer};
