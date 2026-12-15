// Design review in a phone-sized Chromium: import a STEP file of a hooked snap
// arm, open Review, choose ABS and FDM, and check that the over-strained arm
// is listed with the shortest passing length. Saves docs/screens/review.png.
// Usage: npm run build && npx vite preview --port 4173 &  then  node tests/e2e/review.cjs
// Needs the `playwright` package and a Chromium it can launch.
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");

const URL = process.env.APP_URL || "http://localhost:4173/";
const SHOT = path.join(__dirname, "..", "..", "docs", "screens", "review.png");

// Arm: root 8 mm below the hook crest, 8 wide, 1.5 thick, hook 1.2 high with a 30 degree lead and a square return.
const ARM = { L: 8, b: 8, t: 1.5, H: 1.2, leadDeg: 30 };

async function hookedArmStep() {
  const req = createRequire(path.join(process.cwd(), "package.json"));
  const oc = await (await import("replicad-opencascadejs")).default({ locateFile: () => req.resolve("replicad-opencascadejs/wasm") });
  const rep = await import("replicad");
  rep.setOC(oc);
  const base = rep.drawRectangle(30, 20).sketchOnPlane("XY").extrude(5);
  const run = ARM.H / Math.tan((ARM.leadDeg * Math.PI) / 180);
  const crest = 5 + ARM.L;
  // YZ plane: sketch x is world Y, sketch y is world Z; extruded along +X, then centred on the base.
  const onYZ = (pts) => {
    const d = rep.draw(pts[0]);
    for (const p of pts.slice(1)) d.lineTo(p);
    return d.close().sketchOnPlane("YZ").extrude(ARM.b).translate(-ARM.b / 2, 0, 0);
  };
  const arm = onYZ([[0, 4.9], [ARM.t, 4.9], [ARM.t, crest + run], [0, crest + run]]);
  const hook = onYZ([[ARM.t - 0.1, crest + run], [ARM.t, crest + run], [ARM.t + ARM.H, crest], [ARM.t, crest], [ARM.t - 0.1, crest]]);
  return Buffer.from(await base.fuse(arm).fuse(hook).blobSTEP().arrayBuffer());
}

(async () => {
  const step = await hookedArmStep();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 14"], defaultBrowserType: undefined, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  // No server key in the preview build: the status call must not break the deterministic review.
  await page.route("**/api/status", (r) => r.fulfill({ json: { configured: false, passcode: false } }));

  await page.goto(URL);
  await page.waitForSelector(".tree .pill");
  await page.locator(".tools .pill").click();
  await page.locator('input[data-testid="import-file"]').setInputFiles({ name: "arm.step", mimeType: "model/step", buffer: step });
  await page.waitForFunction(() => !document.querySelector(".spinner.small"));
  await page.locator(".tree .pill").click();
  await page.waitForFunction(() => /\d+ × \d+ × \d+/.test(document.querySelector(".tree .panel-foot")?.textContent ?? ""), null, { timeout: 60_000 });
  await page.locator(".tree .pill").click(); // fold the tree again

  // --- Open Review, choose ABS and FDM ---------------------------------------------------
  await page.locator(".tools .pill").click();
  await page.locator(".tools .tool", { hasText: /^Review$/ }).click();
  const sheet = page.locator(".review");
  await sheet.waitFor();
  await sheet.locator('select[aria-label="Material"]').selectOption("abs");
  await sheet.locator('select[aria-label="Process"]').selectOption("fdm");
  await sheet.locator('input[aria-label="What is this part for?"]').fill("Latch on an enclosure lid");
  await sheet.locator('input[aria-label="What is this part for?"]').blur();
  await page.waitForSelector('.finding[data-severity="error"]', { timeout: 30_000 });

  // A printing process offers the build direction and no mould pull; moulding is the other way round.
  assert.equal(await sheet.locator('select[aria-label="Print build"]').inputValue(), "+Z");
  assert.equal(await sheet.locator('select[aria-label="Mould pull"]').count(), 0);
  await sheet.locator('select[aria-label="Process"]').selectOption("im");
  await sheet.locator('select[aria-label="Mould pull"]').waitFor();
  assert.equal(await sheet.locator('select[aria-label="Print build"]').count(), 0);
  await sheet.locator('select[aria-label="Mould pull"]').selectOption("-X");
  await sheet.locator("details.measured summary").click();
  await page.waitForFunction(() => /mould pull -X/.test(document.querySelector("details.measured")?.textContent ?? ""));
  await sheet.locator("details.measured summary").click();
  await sheet.locator('select[aria-label="Process"]').selectOption("fdm");
  await sheet.locator('select[aria-label="Print build"]').waitFor();
  await page.waitForSelector('.finding[data-severity="error"]', { timeout: 30_000 });

  // The arm has a square return face, so it is a permanent catch: single-use strain limit of ABS
  // (1.8 %), shortest length sqrt(t*y / (2/3 * 0.018)) = sqrt(1.5 * 1.2 / 0.012) = 12.25 mm.
  // (A releasable hook would use the repeated-use limit and give 15.67 mm.) The measured geometry
  // gives 12.247 mm and a lower bound is printed rounded up, so the text reads "12.3 mm".
  const err = page.locator('.finding[data-severity="error"]').first();
  assert.match(await err.textContent(), /over-strained/i);
  const summary = await page.locator('[data-testid="review-summary"]').textContent();
  assert.match(summary, /1 error/);
  assert.match(summary, /1 snap arm/);

  // Choices are saved on the part, and remembered as the default for the next one.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(`napkin.file.${JSON.parse(localStorage.getItem("napkin.current"))}`)));
  assert.equal(saved.material, "abs");
  assert.equal(saved.process, "fdm");
  assert.equal(saved.useCase, "Latch on an enclosure lid");
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("napkin.review.last"))), { material: "abs", process: "fdm" });

  // --- Expand it: fix, values, rule and source; tapping also marks it in the 3D view --------
  await err.locator(".finding-head").click();
  await err.locator(".finding-more").waitFor();
  const more = await err.locator(".finding-more").textContent();
  assert.match(more, /Fix/);
  assert.match(more, /Lengthen to >= 12\.3 mm/, "expected the shortest passing length, rounded up from 12.247 mm");
  assert.doesNotMatch(await err.locator(".values div", { hasText: "Strain ratio" }).textContent(), /mm|%/, "ratios carry no unit");
  assert.match(more, /snap\./, "the rule id is shown");
  assert.match(more, /Source:/);
  assert.ok(await err.evaluate((el) => el.classList.contains("focused")), "the tapped finding is the focused one");
  assert.ok((await err.locator(".values div").count()) >= 3, "values listed");

  // "What was measured" is collapsed until opened, and lists the arm with its dimensions.
  assert.equal(await sheet.locator("details.measured").evaluate((d) => d.open), false);
  await sheet.locator("details.measured summary").click();
  const measured = await sheet.locator("details.measured").textContent();
  assert.match(measured, /Snap arm/);
  assert.match(measured, /root t 1\.5/);
  assert.match(measured, /hook 1\.2/);
  assert.match(measured, /return 90°/);
  await sheet.locator("details.measured summary").click(); // fold it again for the picture

  // Without a server key the button is there but disabled, and says why.
  assert.equal(await sheet.locator("button", { hasText: "Ask Claude" }).isDisabled(), true);
  assert.match(await sheet.textContent(), /not connected/);

  // Scroll the summary to the top of the sheet so the picture shows it with the expanded finding.
  await page.locator('[data-testid="review-summary"]').evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(600); // the camera settles above the sheet
  await page.screenshot({ path: SHOT });

  // Closing the sheet clears the marker and gives the chat box back.
  await sheet.locator('button[aria-label="Close review"]').click();
  await page.waitForSelector(".composer", { state: "visible" });
  assert.equal(await page.locator(".review").count(), 0);

  // --- Ask Claude, against a scripted server: one tool round, then a short answer ----------
  await page.unroute("**/api/status");
  await page.route("**/api/status", (r) => r.fulfill({ json: { configured: true, passcode: false } }));
  const bodies = [];
  const message = (content, stop) => ({ id: "m", type: "message", role: "assistant", model: "x", content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  const finding = { severity: "warn", featureId: null, title: "Layer lines run across the hook root", detail: "FDM layers print flat, so the hook root is loaded across the layers.", values: {}, fix: "Print the part on its side so layers run along the arm.", ruleId: null, source: null };
  const turns = [
    message([{ type: "tool_use", id: "t1", name: "get_features", input: {} }, { type: "tool_use", id: "t2", name: "report_findings", input: { findings: [finding] } }], "tool_use"),
    message([{ type: "text", text: "The arm is too short for ABS and printing it upright makes it weaker. Fix the length first." }], "end_turn"),
  ];
  await page.route("**/api/chat", (r) => {
    const body = r.request().postDataJSON();
    bodies.push(body);
    const m = turns[bodies.length - 1];
    r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ type: "message", message: m })}\n\n` });
  });
  await page.locator(".tools .pill").click();
  await page.locator(".tools .tool", { hasText: /^Review$/ }).click();
  await sheet.locator('[data-testid="review-summary"]').waitFor();
  const ask = sheet.locator("button", { hasText: "Ask Claude" });
  await page.waitForFunction(() => ![...document.querySelectorAll("button")].find((b) => b.textContent.includes("Ask Claude"))?.disabled);
  await ask.click();
  await sheet.locator(".finding.claude").waitFor();
  assert.match(await sheet.locator(".finding.claude").textContent(), /Layer lines run across the hook root/);
  assert.match(await sheet.locator(".claude-note").textContent(), /too short for ABS/);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].mode, "review");
  const first = JSON.stringify(bodies[0].messages);
  assert.match(first, /Latch on an enclosure lid/);
  assert.match(first, /snap\./);
  assert.match(first, /cantilever/);
  // The tool results went back to Claude: get_features returned the measurements, report_findings accepted one.
  const results = bodies[1].messages.at(-1).content;
  assert.match(results[0].content, /thicknessRoot/);
  assert.match(results[1].content, /"accepted":1/);
  await sheet.locator(".claude-note").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT.replace("review.png", "review-claude.png") });
  await sheet.locator('button[aria-label="Close review"]').click();

  assert.deepEqual(problems, [], "page reported errors");
  console.log("review passed");
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
