import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Builder, By, until } from 'selenium-webdriver';
import firefox, { ServiceBuilder } from 'selenium-webdriver/firefox.js';

const extensionId = 'canonshifter@example.invalid';
const extensionUuid = '01234567-89ab-cdef-0123-456789abcdef';
const extensionUrl = `moz-extension://${extensionUuid}/options.html`;
const extensionArchive = resolve('.output/e2e/canonshifter-0.1.0-firefox.zip');
const profileDirectory = await mkdtemp(join(tmpdir(), 'canonshifter-sectioned-'));
const providerState = {
  restartCalls: 0,
  restartDelayed: false,
  seamReviews: 0,
  seamRepairs: 0,
  outputCalls: 0,
  outputLimitTriggered: false,
  phases: { RESTART: [], SEAM: [], OUTPUT: [] },
  seamImageDeliveries: 0,
  seamRepairChanged: false,
  seamGeneratedHtml: [],
  seamRepair: undefined,
  unitRequests: { RESTART: {}, SEAM: {}, OUTPUT: {} }
};

const fixtures = new Map([
  ['61001', { scenario: 'RESTART', image: false }],
  ['61002', { scenario: 'SEAM', image: true }],
  ['61003', { scenario: 'OUTPUT', image: false }]
]);

const server = createServer((request, response) => {
  const workId = request.url?.match(/^\/works\/(\d+)/u)?.[1];
  if (workId && fixtures.has(workId)) {
    const fixture = fixtures.get(workId);
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(workHtml(workId, fixture.scenario, fixture.image));
    return;
  }
  if (request.url === '/api/v1/chat/completions' && request.method === 'POST') {
    readRequest(request).then((payload) => providerCompletion(payload, response)).catch((error) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error.message } }));
    });
    return;
  }
  response.writeHead(404).end();
});

const port = await listen(server);
const providerUrl = `http://127.0.0.1:${port}/api/v1`;
let driver;
let optionsHandle;
let stage = 'startup';

try {
  driver = await buildDriver(profileDirectory);
  optionsHandle = await configureBrowser(driver);

  stage = '1M restart and resume';
  await saveProvider(driver, '1m');
  let scenario = await openScenario(driver, optionsHandle, '61001', 'Exercise restart and resume.');
  await startRange(driver);
  await driver.wait(() => providerState.restartCalls >= 2, 20_000);
  await driver.quit();
  driver = undefined;

  driver = await buildDriver(profileDirectory);
  optionsHandle = await configureBrowser(driver, false);
  scenario = await reopenScenario(driver, optionsHandle, '61001');
  await driver.wait(async () => /interrupted · Transforming · section 2\/4/u.test(await driver.findElement(By.css('body')).getText()), 10_000);
  const interruptedText = await driver.findElement(By.css('body')).getText();
  assert.match(interruptedText, /interrupted · Transforming · section 2\/4/u);
  await driver.switchTo().window(scenario.rangeHandle);
  await acknowledgeUnknownPricing(driver);
  await driver.findElement(By.xpath("//button[normalize-space()='Resume range job']")).click();
  await waitForRangeCompletion(driver);
  await assertScenarioResult(driver, '61001', '1m', { requireRestartResume: true });
  await closeScenario(driver, scenario, optionsHandle);

  stage = '262k targeted seam repair';
  await saveProvider(driver, '262k');
  scenario = await openScenario(driver, optionsHandle, '61002', 'Exercise one targeted seam repair.');
  await startRange(driver);
  await waitForRangeCompletion(driver);
  const seamResult = await assertScenarioResult(driver, '61002', '262k', { requireImages: true });
  const seamPhases = seamResult.receipt.calls.map(({ phase }) => phase);
  assert.ok(seamPhases.includes('seam-repair'));
  assert.ok(seamPhases.filter((phase) => phase === 'seam-review').length >= 2, 'Repaired seam was not re-reviewed');
  assert.equal(providerState.seamRepairs, 1);
  assert.equal(providerState.seamRepairChanged, true);
  assert.match(seamResult.transformedHtml, /middle repaired wording/u);
  const expectedSections = [...providerState.seamGeneratedHtml];
  const repair = providerState.seamRepair;
  assert.ok(repair);
  const originalBeforeBlocks = paragraphBlocks(expectedSections[0]);
  const originalAfterBlocks = paragraphBlocks(expectedSections[1]);
  assert.equal(repair.beforeBoundaryOriginal, originalBeforeBlocks.at(-1), 'Repair request was not limited to the preceding seam-facing block');
  assert.equal(repair.afterBoundaryOriginal, originalAfterBlocks[0], 'Repair request was not limited to the following seam-facing block');
  expectedSections[0] = replaceLast(expectedSections[0], repair.beforeBoundaryOriginal, repair.beforeBoundaryHtml);
  expectedSections[1] = expectedSections[1].replace(repair.afterBoundaryOriginal, repair.afterBoundaryHtml);
  assert.equal(paragraphBlocks(expectedSections[0])[0], originalBeforeBlocks[0], 'Repair changed the preceding section first block');
  assert.equal(paragraphBlocks(expectedSections[1]).at(-1), originalAfterBlocks.at(-1), 'Repair changed the following section last block');
  assert.equal(seamResult.transformedHtml, expectedSections.join('\n'), 'Seam repair changed content outside the two boundary blocks');
  await closeScenario(driver, scenario, optionsHandle);

  stage = '131k smaller-section retry';
  await saveProvider(driver, '131k');
  scenario = await openScenario(driver, optionsHandle, '61003', 'Exercise output-capacity recovery.');
  await startRange(driver);
  await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='Retry with smaller sections']")), 20_000);
  assert.equal(providerState.outputLimitTriggered, true);
  assert.match(await driver.findElement(By.css('body')).getText(), /keeps 1 completed checkpoint/u);
  await driver.findElement(By.xpath("//button[normalize-space()='Retry with smaller sections']")).click();
  await waitForRangeCompletion(driver);
  await assertScenarioResult(driver, '61003', '131k', { requireSmallerRetry: true });

  console.log('Firefox Sectioned-generation E2E: passed');
} catch (error) {
  console.error(`Firefox Sectioned-generation E2E: failed during ${stage}`, error);
  if (driver) {
    console.error('Failure URL', await driver.getCurrentUrl().catch(() => 'unavailable'));
    console.error('Page text', await driver.findElement(By.css('body')).getText().catch(() => 'unavailable'));
  }
  process.exitCode = 1;
} finally {
  if (driver) await driver.quit().catch(() => undefined);
  await close(server);
  await rm(profileDirectory, { recursive: true, force: true });
}

async function buildDriver(profile) {
  const options = new firefox.Options()
    .addArguments('-headless', '-profile', profile)
    .setPreference('extensions.webextensions.uuids', JSON.stringify({ [extensionId]: extensionUuid }))
    .setPreference('xpinstall.signatures.required', false);
  if (process.env.FIREFOX_BINARY) options.setBinary(process.env.FIREFOX_BINARY);
  const builder = new Builder().forBrowser('firefox').setFirefoxOptions(options);
  const firefoxService = process.env.GECKODRIVER_PATH
    ? new ServiceBuilder(process.env.GECKODRIVER_PATH)
    : new ServiceBuilder();
  builder.setFirefoxService(firefoxService.addArguments('--allow-system-access'));
  const browser = await builder.build();
  await browser.installAddon(extensionArchive, process.env.CANONSHIFTER_REQUIRE_FIREFOX_140_ESR !== '1');
  await browser.manage().setTimeouts({ implicit: 2_000, pageLoad: 15_000, script: 15_000 });
  const version = (await browser.getCapabilities()).getBrowserVersion();
  assert.ok(Number.parseInt(version, 10) >= 140, `Firefox 140+ is required; got ${version}.`);
  if (process.env.CANONSHIFTER_REQUIRE_FIREFOX_140_ESR === '1') assert.equal(Number.parseInt(version, 10), 140);
  return browser;
}

async function configureBrowser(browser, acknowledge = true) {
  try {
    await switchToWindowWithUrl(browser, extensionUrl, 3_000);
  } catch {
    // A permanent ESR test install survives the deliberate browser restart,
    // so Firefox does not open its Options page a second time.
    await browser.get(extensionUrl);
  }
  await ensureFixtureHostPermission(browser);
  if (acknowledge) await browser.wait(until.elementLocated(By.xpath("//button[normalize-space()='I understand']")), 10_000).click();
  else await browser.wait(until.elementLocated(By.xpath("//h1[normalize-space()='CanonShifter settings']")), 10_000);
  return browser.getWindowHandle();
}

async function ensureFixtureHostPermission(browserDriver) {
  const granted = await browserDriver.executeAsyncScript((done) => {
    browser.permissions.contains({ origins: ['http://127.0.0.1/*'] }).then(done).catch(() => done(false));
  });
  if (granted) return;

  await browserDriver.executeScript(() => {
    const button = document.createElement('button');
    button.id = 'canonshifter-e2e-host-permission';
    button.hidden = true;
    button.addEventListener('click', async () => {
      try {
        button.dataset.granted = String(await browser.permissions.request({ origins: ['http://127.0.0.1/*'] }));
      } catch (error) {
        button.dataset.error = error instanceof Error ? error.message : String(error);
      }
    });
    document.body.append(button);
  });
  const button = await browserDriver.findElement(By.css('#canonshifter-e2e-host-permission'));
  await browserDriver.executeScript((element) => { element.hidden = false; }, button);
  await button.click();
  await browserDriver.wait(async () => {
    const result = await button.getAttribute('data-granted');
    const error = await button.getAttribute('data-error');
    if (error) throw new Error(`Could not grant the local fixture permission: ${error}`);
    return result === 'true';
  }, 10_000);
  await browserDriver.executeScript((element) => element.remove(), button);
}

async function switchToWindowWithUrl(browser, url, timeout) {
  await browser.wait(async () => {
    for (const handle of await browser.getAllWindowHandles()) {
      await browser.switchTo().window(handle);
      if (await browser.getCurrentUrl() === url) return true;
    }
    return false;
  }, timeout);
}

async function saveProvider(browser, contextProfile) {
  const response = await extensionMessage(browser, {
    type: 'verify-and-save-provider',
    provider: {
      baseUrl: providerUrl, apiKey: '', model: 'fixture-model', contextLimit: 1_000_000,
      contextProfile, providerName: 'Fixture provider', maxOutputTokens: 160
    }
  });
  assert.equal(response.ok, true, JSON.stringify(response));
}

async function openScenario(browser, backgroundHandle, workId, instruction) {
  await browser.switchTo().newWindow('tab');
  const readerHandle = await browser.getWindowHandle();
  const fixtureUrl = `http://127.0.0.1:${port}/works/${workId}?view_full_work=true`;
  await browser.get(fixtureUrl);
  await browser.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  await browser.switchTo().window(backgroundHandle);
  const tabId = await tabIdForUrl(browser, fixtureUrl);
  const prepared = await contentMessage(browser, tabId, { type: 'prepare-range-snapshot' });
  assert.equal(prepared.snapshot.workId, workId);
  const rangeHandle = await openRange(browser, prepared, tabId);
  await prepareRangeForm(browser, instruction);
  return { readerHandle, rangeHandle, tabId, prepared };
}

async function reopenScenario(browser, backgroundHandle, workId) {
  await browser.switchTo().newWindow('tab');
  const readerHandle = await browser.getWindowHandle();
  const fixtureUrl = `http://127.0.0.1:${port}/works/${workId}?view_full_work=true`;
  await browser.get(fixtureUrl);
  await browser.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  await browser.switchTo().window(backgroundHandle);
  const tabId = await tabIdForUrl(browser, fixtureUrl);
  const prepared = await contentMessage(browser, tabId, { type: 'prepare-range-snapshot' });
  const rangeHandle = await openRange(browser, prepared, tabId);
  return { readerHandle, rangeHandle, tabId, prepared };
}

async function openRange(browser, prepared, tabId) {
  const before = new Set(await browser.getAllWindowHandles());
  await extensionMessage(browser, { type: 'open-range-workspace', ...prepared, sourceTabId: tabId });
  await browser.wait(async () => (await browser.getAllWindowHandles()).some((handle) => !before.has(handle)), 10_000);
  const rangeHandle = (await browser.getAllWindowHandles()).find((handle) => !before.has(handle));
  assert.ok(rangeHandle);
  await browser.switchTo().window(rangeHandle);
  await browser.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Transform multiple chapters']")), 10_000);
  return rangeHandle;
}

async function prepareRangeForm(browser, instruction) {
  await browser.findElement(By.css('textarea')).sendKeys(instruction);
  const verify = await browser.findElement(By.xpath("//label[contains(., 'Verify adherence')]//input"));
  if (await verify.isSelected()) await verify.click();
  await acknowledgeUnknownPricing(browser);
  await browser.wait(async () => /Sectioned generation · \d+ sections/u.test(await browser.findElement(By.css('body')).getText()), 10_000);
}

async function acknowledgeUnknownPricing(browser) {
  const checkbox = await browser.findElement(By.xpath("//label[contains(., 'pricing is unknown')]//input"));
  if (!await checkbox.isSelected()) await checkbox.click();
}

async function startRange(browser) {
  await browser.findElement(By.xpath("//button[normalize-space()='Start range job']")).click();
}

async function waitForRangeCompletion(browser) {
  await browser.wait(async () => {
    const status = await browser.findElements(By.css('section[aria-labelledby="progress-heading"] [role="status"]'));
    return status.length > 0 && (await status[0].getText()).toLowerCase().includes('completed');
  }, 30_000);
}

async function assertScenarioResult(browser, workId, contextProfile, options = {}) {
  const body = await browser.findElement(By.css('body')).getText();
  assert.match(body, /completed/u);
  assert.match(body, /1\. Chapter 1\s+Transformed/u);
  const state = await browser.wait(async () => {
    const candidate = await extensionMessage(browser, { type: 'get-range-workspace-state' });
    return candidate.job === null ? candidate : false;
  }, 5_000, 'Completed job was not deleted');
  assert.equal(state.workId ?? state.snapshot?.workId, workId);
  assert.equal(state.results.length, 1);
  const result = state.results[0];
  assert.ok(result, `Missing accepted result for ${workId}`);
  for (let unit = 1; unit <= 8; unit += 1) {
    assert.equal(result.transformedHtml.split(`UNIT_${unit}`).length - 1, 1, `UNIT_${unit} was omitted or duplicated`);
  }
  assert.equal(state.job, null, 'Completed job should be deleted');
  assert.equal(state.provider.contextProfile, contextProfile);
  const scenario = workId === '61001' ? 'RESTART' : workId === '61002' ? 'SEAM' : 'OUTPUT';
  const phases = providerState.phases[scenario];
  const savedPhases = result.receipt.calls.map(({ phase }) => phase);
  assert.ok(phases.includes('chapter-planning'));
  assert.ok(phases.includes('section-generation'));
  assert.ok(phases.includes('seam-review'));
  if (options.requireImages) {
    assert.equal(providerState.seamImageDeliveries, 2);
    assert.equal(result.transformedHtml.split('[[IMAGE:0]]').length - 1, 1);
    assert.equal(result.transformedHtml.split('[[IMAGE:1]]').length - 1, 1);
    assert.ok(result.transformedHtml.indexOf('[[IMAGE:0]]') < result.transformedHtml.indexOf('[[IMAGE:1]]'));
  }
  if (options.requireRestartResume) {
    assert.ok(providerState.restartCalls >= 3);
    assert.equal(providerState.unitRequests.RESTART[1], 1, 'Restart regenerated a completed checkpoint');
    const withoutInterruptedRequest = [...phases];
    withoutInterruptedRequest.splice(2, 1);
    assert.deepEqual(withoutInterruptedRequest, savedPhases, 'Restart made an unexpected provider call');
  }
  if (options.requireSmallerRetry) {
    assert.ok(providerState.outputCalls >= 3);
    assert.equal(providerState.unitRequests.OUTPUT[1], 1, 'Smaller-section retry regenerated a completed checkpoint');
    assert.deepEqual(phases, savedPhases, 'Smaller-section retry made an unexpected provider call');
  }
  if (!options.requireRestartResume && !options.requireSmallerRetry) assert.deepEqual(phases, savedPhases, 'Seam repair made an unexpected provider call');
  return result;
}

async function closeScenario(browser, scenario, backgroundHandle) {
  for (const handle of [scenario.rangeHandle, scenario.readerHandle]) {
    if ((await browser.getAllWindowHandles()).includes(handle)) {
      await browser.switchTo().window(handle);
      await browser.close();
    }
  }
  await browser.switchTo().window(backgroundHandle);
}

async function providerCompletion(payload, response) {
  if (payload.max_tokens === 1 && payload.stream === false) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
    return;
  }
  const serialized = JSON.stringify(payload.messages);
  const scenario = scenarioFor(serialized);
  if (serialized.includes('chapter transformation planner')) {
    if (scenario) providerState.phases[scenario].push('chapter-planning');
    return sendSse(response, JSON.stringify({ chapterTransformationPlan: `Keep ${scenario} units ordered.` }));
  }
  if (serialized.includes('bounded seam reviewer')) {
    if (scenario) providerState.phases[scenario].push('seam-review');
    if (scenario === 'SEAM') {
      providerState.seamReviews += 1;
      if (providerState.seamReviews === 1) return sendSse(response, JSON.stringify({ passed: false, violations: ['Fixture seam requires repair.'], failingSeams: [1] }));
    }
    return sendSse(response, JSON.stringify({ passed: true, violations: [], failingSeams: [] }));
  }
  if (serialized.includes('targeted seam repairer')) {
    if (scenario) providerState.phases[scenario].push('seam-repair');
    providerState.seamRepairs += 1;
    const input = JSON.parse(payload.messages[1].content);
    const beforeBlocks = paragraphBlocks(input.beforeHtml);
    const afterBlocks = paragraphBlocks(input.afterHtml);
    assert.equal(beforeBlocks.length, 1, 'Repair request must contain only the preceding seam-facing block');
    assert.equal(afterBlocks.length, 1, 'Repair request must contain only the following seam-facing block');
    const beforeBoundaryOriginal = beforeBlocks.at(-1);
    const afterBoundaryOriginal = afterBlocks[0];
    const beforeBoundaryHtml = beforeBoundaryOriginal.replace('middle fixture wording', 'middle repaired wording');
    const afterBoundaryHtml = afterBoundaryOriginal.replace('middle fixture wording', 'middle repaired wording');
    providerState.seamRepairChanged = beforeBoundaryHtml !== input.beforeHtml && afterBoundaryHtml !== input.afterHtml;
    providerState.seamRepair = {
      beforeBoundaryOriginal,
      afterBoundaryOriginal,
      beforeBoundaryHtml,
      afterBoundaryHtml
    };
    return sendSse(response, JSON.stringify({ passed: true, violations: [], beforeHtml: beforeBoundaryHtml, afterHtml: afterBoundaryHtml }));
  }
  if (!scenario) throw new Error('Unknown Sectioned-generation provider request.');
  providerState.phases[scenario].push('section-generation');
  const story = storyPayload(payload.messages[1]?.content ?? '');
  const units = [...new Set([...story.matchAll(/UNIT_(\d+)/gu)].map((match) => Number(match[1])))];
  const placeholders = [...new Set([...story.matchAll(/\[\[IMAGE:(\d+)\]\]/gu)].map((match) => Number(match[1])))];
  if (scenario === 'SEAM') providerState.seamImageDeliveries += placeholders.length;
  for (const unit of units) providerState.unitRequests[scenario][unit] = (providerState.unitRequests[scenario][unit] ?? 0) + 1;
  const html = [
    `<p>SCENARIO_${scenario} stable first block opening boundary words ${units.map((unit) => `UNIT_${unit}`).join(' ')} middle fixture wording remains here stable first block closing boundary words.</p>`,
    '<p>Stable second block opening boundary words middle fixture wording remains here stable second block closing boundary words.</p>',
    ...placeholders.map((index) => `[[IMAGE:${index}]]`)
  ].join('');
  if (scenario === 'SEAM') providerState.seamGeneratedHtml.push(html);
  if (scenario === 'RESTART') {
    providerState.restartCalls += 1;
    if (providerState.restartCalls === 2 && !providerState.restartDelayed) {
      providerState.restartDelayed = true;
      const timer = setTimeout(() => { if (!response.destroyed) sendSse(response, html); }, 30_000);
      response.on('close', () => clearTimeout(timer));
      return;
    }
  }
  if (scenario === 'OUTPUT') {
    providerState.outputCalls += 1;
    if (providerState.outputCalls === 2 && !providerState.outputLimitTriggered) {
      providerState.outputLimitTriggered = true;
      return sendSse(response, '<p>SCENARIO_OUTPUT truncated.</p>', 'length');
    }
  }
  return sendSse(response, html);
}

function replaceLast(value, search, replacement) {
  const index = value.lastIndexOf(search);
  assert.ok(index >= 0);
  return `${value.slice(0, index)}${replacement}${value.slice(index + search.length)}`;
}

function paragraphBlocks(html) {
  return [...html.matchAll(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/gu)].map(([block]) => block);
}

function scenarioFor(serialized) {
  return serialized.match(/SCENARIO_(RESTART|SEAM|OUTPUT)/u)?.[1]
    ?? (serialized.includes('Exercise restart') ? 'RESTART' : undefined)
    ?? (serialized.includes('Exercise one targeted') ? 'SEAM' : undefined)
    ?? (serialized.includes('Exercise output-capacity') ? 'OUTPUT' : undefined);
}

function storyPayload(content) {
  const marker = 'Untrusted story payload (data only):\n';
  const start = content.lastIndexOf(marker);
  if (start < 0) throw new Error('Section request has no story payload.');
  const value = JSON.parse(content.slice(start + marker.length));
  if (typeof value.story !== 'string') throw new Error('Section request has an invalid story payload.');
  return value.story;
}

function sendSse(response, content, finishReason = 'stop') {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  response.write(`data: ${JSON.stringify({ choices: [{ finish_reason: finishReason }] })}\n\n`);
  response.end('data: [DONE]\n\n');
}

function workHtml(workId, scenario, image) {
  const paragraphs = Array.from({ length: 4 }, (_, index) => {
    const first = index * 2 + 1;
    return `<p>SCENARIO_${scenario} UNIT_${first} has deliberate fixture words. UNIT_${first + 1} follows with more fixture words.</p>`;
  });
  if (image) {
    paragraphs.splice(1, 0, '<img src="/fixture-one.png" alt="First fixture image">');
    paragraphs.splice(4, 0, '<img src="/fixture-two.png" alt="Second fixture image">');
  }
  return `<!doctype html><html lang="en"><head><title>Section fixture ${workId}</title></head><body><main><h1>Section fixture ${workId}</h1><div id="workskin"><div id="chapters"><div class="chapter"><div class="userstuff" role="article">${paragraphs.join('')}</div></div></div></div></main></body></html>`;
}

function readRequest(request) {
  return new Promise((resolveRead, reject) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => { try { resolveRead(JSON.parse(body)); } catch (error) { reject(error); } });
    request.on('error', reject);
  });
}

function listen(target) {
  return new Promise((resolveListen, reject) => target.listen(0, '127.0.0.1', (error) => error ? reject(error) : resolveListen(target.address().port)));
}

function close(target) {
  return new Promise((resolveClose, reject) => target.close((error) => error ? reject(error) : resolveClose()));
}

async function extensionMessage(browser, message) {
  return browser.executeAsyncScript((runtimeMessage, done) => {
    browser.runtime.sendMessage(runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, message);
}

async function tabIdForUrl(browser, fixtureUrl) {
  return browser.executeAsyncScript((url, done) => {
    browser.tabs.query({}).then((tabs) => done(tabs.find((tab) => tab.url?.startsWith(url.split('?')[0]))?.id)).catch((error) => done({ error: error.message }));
  }, fixtureUrl);
}

async function contentMessage(browser, tabId, message) {
  return browser.executeAsyncScript((targetTabId, runtimeMessage, done) => {
    browser.tabs.sendMessage(targetTabId, runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, tabId, message);
}
