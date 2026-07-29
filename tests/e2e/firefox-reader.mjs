import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Builder, By, until } from 'selenium-webdriver';
import firefox, { ServiceBuilder } from 'selenium-webdriver/firefox.js';

const extensionId = 'canonshifter@example.invalid';
const extensionUuid = '01234567-89ab-cdef-0123-456789abcdef';
const extensionUrl = `moz-extension://${extensionUuid}/options.html`;
const popupUrl = `moz-extension://${extensionUuid}/popup.html`;
const extensionArchive = resolve(process.env.CANONSHIFTER_EXTENSION_ARCHIVE ?? '.output/e2e/canonshifter-0.1.0-firefox.zip');
const axeSource = await readFile('node_modules/axe-core/axe.min.js', 'utf8');
let multiWorkRemoved = false;

class Ao3InlineOnlyComplete extends Error {}

console.log('Firefox reader E2E: starting local fixture');
const server = createServer((request, response) => {
  if (request.url?.startsWith('/works/24680')) {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><head><title>Official-template fixture</title></head><body><main><h1>Official-template fixture</h1><div id="workskin"><div id="chapters"><div class="chapter"><div class="chapter preface group"><h2 class="title">Chapter One</h2></div><div class="userstuff module" role="article">
      <h3 class="landmark heading" id="work">Chapter Text</h3>
      <p>Morning light filled the room, and Jessica looked away.</p>
      <p>Nothing had changed, though everything felt different.</p>
    </div></div></div></div></main></body></html>`);
    return;
  }
  if (request.url?.startsWith('/works/54321')) {
    if (request.url.includes('removed=1')) multiWorkRemoved = true;
    response.writeHead(200, { 'content-type': 'text/html' });
    const secondChapter = multiWorkRemoved ? '' : '<div class="chapter" id="chapter-102"><h2 class="title"><a href="/works/54321/chapters/102">Two</a></h2><div class="userstuff" role="article"><p>Multi chapter two source.</p></div></div>';
    response.end(`<!doctype html><html lang="en"><head><title>Multi fixture</title></head><body><main><h1>Multi fixture</h1><dl class="work meta"><dt>Chapters:</dt><dd class="chapters">${multiWorkRemoved ? '1/2' : '2/2'}</dd></dl><div id="workskin"><div id="chapters"><div class="chapter" id="chapter-101"><h2 class="title"><a href="/works/54321/chapters/101">One</a></h2><div class="userstuff" role="article"><p>Multi chapter one source.</p></div></div>${secondChapter}</div></div></main></body></html>`);
    return;
  }
  if (request.url?.startsWith('/works/12345')) {
    const revised = request.url.includes('revision=2');
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><head><title>Fixture work</title></head><body><main><h1>Fixture work</h1><div id="workskin"><div id="chapters"><div class="chapter"><div class="preface"><div class="notes">Author note</div></div><div class="userstuff" role="article"><p>${revised ? 'Revised source sentence.' : 'Source sentence.'}</p><img src="/map.png" alt="Map"><p>Source ending.</p></div><div class="notes end">Ending note</div></div></div></div></main></body></html>`);
    return;
  }
  if (request.url === '/api/v1/chat/completions' && request.method === 'POST') {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const parsed = JSON.parse(body);
      const messages = JSON.stringify(parsed.messages);
      if (messages.includes('compact continuity brief')) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ continuityBrief: 'Ordered fixture facts.', styleProfile: 'Plain past-tense prose.' }) } }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (messages.includes('bounded adherence reviewer')) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ passed: true, violations: [], continuityLedger: '' }) } }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (messages.includes('Multi chapter')) {
        const chapter = messages.includes('Multi chapter two source.') ? 'two' : 'one';
        const branch = messages.includes('Create the first branch.')
          ? '<p>First child branch.</p>'
          : messages.includes('Create a sibling branch.')
            ? '<p>Sibling child branch.</p>'
            : '';
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: `<p>Multi chapter ${chapter} transformed.</p>${branch}` } }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (JSON.stringify(parsed.messages).includes('REFUSE_TEST')) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'Provider refused the request.' } }));
        return;
      }
      if (JSON.stringify(parsed.messages).includes('AUTH_TEST') || JSON.stringify(parsed.messages).includes('RATE_TEST')) {
        const status = JSON.stringify(parsed.messages).includes('AUTH_TEST') ? 401 : 429;
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: status === 401 ? 'Authentication failed.' : 'Rate limited.' } }));
        return;
      }
      if (messages.includes('Return only the replacement')) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const finishReason = messages.includes('INLINE_LENGTH_COMPLETE') ? 'length' : 'stop';
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<strong>Inline revised sentence.</strong>[[CANONSHIFTER_INLINE_COMPLETE]]' } }] })}\n\n`);
        setTimeout(() => response.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`), finishReason === 'length' ? 8_000 : 0);
        return;
      }
      const content = parsed.max_tokens === 1
        ? 'OK'
        : '<p onclick="steal()">Transformed sentence.</p><script>steal()</script><svg><script>steal()</script></svg>[[IMAGE:0]]<p>Transformed ending.</p>';
      if (parsed.stream) {
        const replacement = JSON.stringify(parsed.messages).includes('Replacement that will be cancelled.');
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: replacement ? '<p>Replacement partial.</p>' : '<p onclick="steal()">Transformed sentence.</p>' } }] })}\n\n`);
        setTimeout(() => {
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<script>steal()</script><svg><script>steal()</script></svg>[[IMAGE:0]]<p>Transformed ending.</p>' } }] })}\n\n`);
          response.end('data: [DONE]\n\n');
        }, 8_000);
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 12 } }));
    });
    return;
  }
  response.writeHead(404).end();
});

const port = await listen(server);
const fixtureUrl = `http://127.0.0.1:${port}/works/12345`;
const revisedFixtureUrl = `${fixtureUrl}?revision=2`;
const providerUrl = `http://127.0.0.1:${port}/api/v1`;
const options = new firefox.Options()
  .addArguments('-headless')
  .setPreference('extensions.webextensions.uuids', JSON.stringify({ [extensionId]: extensionUuid }))
  .setPreference('xpinstall.signatures.required', false);
if (process.env.FIREFOX_BINARY) options.setBinary(process.env.FIREFOX_BINARY);
let driver;
let stage = 'startup';
const keepAlive = setInterval(() => undefined, 1_000);

try {
  const builder = new Builder().forBrowser('firefox').setFirefoxOptions(options);
  const firefoxService = process.env.GECKODRIVER_PATH
    ? new ServiceBuilder(process.env.GECKODRIVER_PATH)
    : new ServiceBuilder();
  builder.setFirefoxService(firefoxService.addArguments('--allow-system-access'));
  driver = await builder.build();
  await driver.installAddon(extensionArchive, process.env.CANONSHIFTER_REQUIRE_FIREFOX_140_ESR !== '1');
  await driver.manage().setTimeouts({ implicit: 2_000, pageLoad: 10_000, script: 10_000 });
  const browserVersion = (await driver.getCapabilities()).getBrowserVersion();
  assert.ok(Number.parseInt(browserVersion, 10) >= 140, `Firefox 140+ is required; got ${browserVersion}.`);
  if (process.env.CANONSHIFTER_REQUIRE_FIREFOX_140_ESR === '1') {
    assert.equal(Number.parseInt(browserVersion, 10), 140, `The release gate requires Firefox 140 ESR; got ${browserVersion}.`);
  }
  console.log(`Firefox reader E2E: browser started (${browserVersion})`);
  await openInstalledOptions(driver);
  await ensureFixtureHostPermission(driver);
  await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='I understand']")), 10_000);
  await driver.wait(async () => {
    const buttons = await driver.findElements(By.xpath("//button[normalize-space()='I understand']"));
    if (!buttons.length) return true;
    await buttons[0].click();
    return false;
  }, 15_000);
  await driver.wait(until.elementLocated(By.css('[data-testid="settings-menu"]')), 10_000).click();
  const baseUrlInput = await driver.findElement(By.css('input[type="url"]'));
  await baseUrlInput.clear();
  await baseUrlInput.sendKeys(providerUrl);
  await driver.findElement(By.css('input[list="models"]')).sendKeys('fixture-model');
  await driver.findElement(By.css('[data-testid="save-provider"]')).click();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('[role="status"]')), 'Saved.'), 10_000);
  await driver.findElement(By.css('[data-testid="test-provider"]')).click();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('[role="status"]')), 'Connection works.'), 10_000);
  await assertAccessible(driver, 'options page');

  const presetInput = {
    name: 'E2E cleanup', instruction: 'Clean up the prose without changing the plot.',
    guardrails: { length: { aiChoice: false, minPercent: 90, maxPercent: 110 }, dialogue: 'verbatim', strict: true }
  };
  const createdPreset = await extensionMessage(driver, { type: 'create-user-preset', input: presetInput });
  assert.equal(createdPreset.name, 'E2E cleanup');
  const backup = await extensionMessage(driver, { type: 'export-backup' });
  assert.ok(backup.__arrayBuffer.length > 0);
  assert.deepEqual(await extensionMessage(driver, { type: 'inspect-backup', raw: backup }), { version: 7, transformations: 0, userPresets: 1 });
  await extensionMessage(driver, { type: 'delete-user-preset', id: createdPreset.id });
  assert.equal((await extensionMessage(driver, { type: 'list-user-presets' })).length, 0);
  await extensionMessage(driver, { type: 'restore-backup', raw: backup });
  assert.equal((await extensionMessage(driver, { type: 'list-user-presets' }))[0].name, 'E2E cleanup');
  const invalidBackup = JSON.stringify({
    version: 3, transformations: [], paused: false, notesHidden: false, onboarded: true,
    userPresets: [{ ...createdPreset, instruction: '{{text}}' }]
  });
  assert.match((await extensionMessage(driver, { type: 'restore-backup', raw: invalidBackup })).error, /Unsupported backup/u);
  assert.equal((await extensionMessage(driver, { type: 'list-user-presets' }))[0].name, 'E2E cleanup');

  const optionsHandle = await driver.getWindowHandle();
  const beforeLibrary = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, { type: 'open-preset-library', mode: 'create', input: { ...presetInput, name: 'E2E copied preset' } });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeLibrary.has(handle)), 10_000);
  const libraryHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeLibrary.has(handle));
  assert.ok(libraryHandle, 'Preset library did not open');
  await driver.switchTo().window(libraryHandle);
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Preset library']")), 10_000);
  assert.equal(await driver.findElement(By.css('[data-testid="preset-name"]')).getAttribute('value'), 'E2E copied preset');
  assert.equal(await driver.findElement(By.css('[data-testid="preset-instruction"]')).getAttribute('value'), presetInput.instruction);
  await assertAccessible(driver, 'Preset library');
  await driver.close();
  await driver.switchTo().window(optionsHandle);

  await driver.switchTo().newWindow('tab');
  const officialTemplateHandle = await driver.getWindowHandle();
  const officialTemplateUrl = `http://127.0.0.1:${port}/works/24680`;
  await driver.get(officialTemplateUrl);
  await driver.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  await driver.executeScript(() => {
    const paragraphs = document.querySelectorAll('#chapters [role="article"] p');
    const first = paragraphs[0]?.firstChild;
    const second = paragraphs[1]?.firstChild;
    if (!first || !second) throw new Error('AO3 official-template Inline fixture text is missing.');
    const range = document.createRange();
    range.setStart(first, first.textContent.indexOf('Jessica'));
    range.setEnd(second, second.textContent.indexOf('different') + 'different'.length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await driver.switchTo().window(optionsHandle);
  stage = 'AO3 official-template multi-block Source Inline selection';
  const officialTemplateTabId = await tabIdForUrl(driver, officialTemplateUrl);
  const sourceInline = await contentMessage(driver, officialTemplateTabId, { type: 'get-inline-selection' });
  assert.equal(sourceInline.status, 'eligible', JSON.stringify(sourceInline));
  assert.equal(sourceInline.target.selectedText.replace(/\s+/gu, ' ').trim(), 'Jessica looked away. Nothing had changed, though everything felt different');
  if (process.env.CANONSHIFTER_AO3_INLINE_ONLY === '1') {
    await driver.switchTo().window(officialTemplateHandle);
    await driver.executeScript(() => {
      const node = document.querySelector('#chapters [role="article"] p')?.firstChild;
      if (!node) throw new Error('AO3 Inline output-limit fixture text is missing.');
      const selected = 'Jessica looked away.';
      const start = node.textContent.indexOf(selected);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + selected.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await driver.switchTo().window(optionsHandle);
    const lengthTarget = await contentMessage(driver, officialTemplateTabId, { type: 'get-inline-selection' });
    assert.equal(lengthTarget.status, 'eligible', JSON.stringify(lengthTarget));
    assert.equal(lengthTarget.target.selectedText, 'Jessica looked away.');
    const inlinePopup = await openBackgroundPopup(driver, officialTemplateTabId);
    await driver.switchTo().window(inlinePopup);
    const inlineInstruction = await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
    await driver.wait(until.elementIsEnabled(inlineInstruction), 10_000);
    await inlineInstruction.sendKeys('INLINE_LENGTH_COMPLETE: Rewrite only the selected passage.');
    await driver.findElement(By.css('[data-testid="inline-editing-mode"]')).click();
    await driver.wait(until.elementTextContains(driver.findElement(By.css('[data-testid="inline-edit-controls"]')), 'Selected'), 10_000);
    await driver.findElement(By.css('[data-testid="generate"]')).click();

    await driver.switchTo().window(officialTemplateHandle);
    stage = 'AO3 complete Inline replacement reported with provider length finish';
    await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Inline revised sentence.'), 10_000);
    assert.doesNotMatch(await driver.findElement(By.css('#chapters .userstuff')).getText(), /CANONSHIFTER_INLINE_COMPLETE/u);
    await driver.wait(async () => (await indicatorText(driver)).includes('Transformed'), 20_000);
    const retainedText = await driver.findElement(By.css('#chapters .userstuff')).getText();
    assert.match(retainedText, /Inline revised sentence\./u);
    assert.doesNotMatch(retainedText, /Jessica looked away/u);
    assert.doesNotMatch(retainedText, /CANONSHIFTER_INLINE_COMPLETE/u);
    throw new Ao3InlineOnlyComplete();
  }
  await driver.switchTo().window(officialTemplateHandle);
  await driver.close();
  await driver.switchTo().window(optionsHandle);

  await driver.switchTo().newWindow('tab');
  const readerHandle = await driver.getWindowHandle();
  await driver.get(fixtureUrl);
  await driver.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  await assertAccessible(driver, 'reader page');

  await driver.switchTo().window(optionsHandle);
  const readerTabId = await tabIdForUrl(driver, fixtureUrl);
  const popupPrefillInstruction = 'Prefill this exact direction from the reader popup.';
  const prefillPopup = await openBackgroundPopup(driver, readerTabId);
  await driver.switchTo().window(prefillPopup);
  const prefillInstruction = await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
  await driver.wait(until.elementIsEnabled(prefillInstruction), 10_000);
  await prefillInstruction.sendKeys(popupPrefillInstruction);
  const beforePrefillLibrary = new Set(await driver.getAllWindowHandles());
  await driver.findElement(By.css('[data-testid="save-as-preset"]')).click();
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforePrefillLibrary.has(handle)), 10_000);
  const prefillLibrary = (await driver.getAllWindowHandles()).find((handle) => !beforePrefillLibrary.has(handle));
  assert.ok(prefillLibrary, 'Save as preset did not open the Preset library');
  await driver.switchTo().window(prefillLibrary);
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Preset library']")), 10_000);
  assert.equal(await driver.findElement(By.css('[data-testid="preset-name"]')).getAttribute('value'), '');
  assert.equal(await driver.findElement(By.css('[data-testid="preset-instruction"]')).getAttribute('value'), popupPrefillInstruction);
  await driver.findElement(By.css('[data-testid="preset-name"]')).sendKeys('Popup handoff');
  await driver.findElement(By.css('[data-testid="save-preset"]')).click();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('[role="status"]')), 'saved'), 10_000);
  await driver.close();
  await driver.switchTo().window(prefillPopup);
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  // Wait for the popup's on-unmount save before simulating a newer external
  // draft write from the Options/background context.
  await driver.wait(async () => {
    const draft = await extensionMessage(driver, { type: 'get-instruction-draft', tabId: readerTabId, workId: '12345' });
    return draft?.instruction === popupPrefillInstruction;
  }, 10_000);
  await driver.sleep(750);
  await extensionMessage(driver, { type: 'save-instruction-draft', tabId: readerTabId, workId: '12345', instruction: '' });

  await extensionMessage(driver, {
    type: 'save-instruction-draft', tabId: readerTabId, workId: '12345', instruction: 'Keep this copied draft.',
    guardrails: presetInput.guardrails,
    presetOrigin: { kind: 'user', id: createdPreset.id, name: createdPreset.name, revision: createdPreset.revision, instruction: createdPreset.instruction, guardrails: createdPreset.guardrails }
  });
  await extensionMessage(driver, { type: 'delete-user-preset', id: createdPreset.id });
  const deletedOriginPopup = await openBackgroundPopup(driver, readerTabId);
  await driver.switchTo().window(deletedOriginPopup);
  await driver.wait(async () => await driver.findElement(By.css('#instruction')).getAttribute('value') === 'Keep this copied draft.', 10_000);
  assert.equal(await driver.findElement(By.css('[data-testid="transformation-preset"]')).getAttribute('value'), '');
  assert.equal((await driver.findElements(By.css('[data-testid="update-preset"]'))).length, 0);
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'save-instruction-draft', tabId: readerTabId, workId: '12345', instruction: '' });
  await extensionMessage(driver, { type: 'restore-backup', raw: backup });

  const firstPopup = await openBackgroundPopup(driver, readerTabId);
  await driver.switchTo().window(firstPopup);
  const firstInstruction = await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
  await driver.wait(until.elementIsEnabled(firstInstruction), 10_000);
  await firstInstruction.sendKeys('Rewrite the story.');
  await driver.findElement(By.xpath("//button[normalize-space()='Generate']")).click();
  await driver.wait(until.elementLocated(By.xpath("//button[contains(normalize-space(), 'Cancel generation')]")), 10_000);
  await assertAccessible(driver, 'active toolbar popup');
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  const reopenedPopup = await openBackgroundPopup(driver, readerTabId);
  await driver.switchTo().window(reopenedPopup);
  await driver.wait(until.elementLocated(By.xpath("//button[contains(normalize-space(), 'Cancel generation')]")), 10_000);
  await driver.close();

  await driver.switchTo().window(readerHandle);
  stage = 'initial streamed partial';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);
  assert.equal((await driver.findElement(By.css('#chapters .userstuff')).getText()).includes('Transformed ending.'), false, 'Expected to observe partial streamed text before completion.');
  await assertAccessible(driver, 'active streaming reader');
  await driver.navigate().refresh();
  await driver.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  stage = 'stream completion after reload';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed ending.'), 10_000);
  await driver.wait(async () => {
    try { return await driver.findElement(By.css('#chapters .userstuff img')).getAttribute('alt') === 'Map'; }
    catch { return false; }
  }, 10_000);
  assert.equal((await driver.findElements(By.css('#chapters .userstuff script, #chapters .userstuff svg, #chapters .userstuff [onclick]'))).length, 0);
  assert.equal((await driver.findElement(By.css('#chapters .userstuff')).getText()).includes('steal()'), false);
  await assertAccessible(driver, 'completed transformed reader');

  await driver.navigate().refresh();
  stage = 'retained transformed reload';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  const replacement = await transformReader(driver, fixtureUrl, 'Replacement that will be cancelled.');
  assert.equal(replacement.ok, true, `Replacement failed to start: ${JSON.stringify(replacement)}`);
  await driver.sleep(100);
  const cancellationTabId = await tabIdForUrl(driver, fixtureUrl);
  await extensionMessage(driver, { type: 'cancel-transformation', tabId: cancellationTabId });
  await waitForGenerationStatus(driver, cancellationTabId, '12345', 'cancelled');
  await driver.switchTo().window(readerHandle);
  stage = 'cancelled replacement baseline';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed ending.'), 10_000);
  assert.equal((await driver.findElement(By.css('#chapters .userstuff')).getText()).includes('Replacement partial.'), false);

  await driver.switchTo().window(optionsHandle);
  const refused = await transformReader(driver, fixtureUrl, 'REFUSE_TEST');
  assert.equal(refused.ok, true, `Refusal fixture failed to start: ${JSON.stringify(refused)}`);
  await waitForGenerationStatus(driver, await tabIdForUrl(driver, fixtureUrl), '12345', 'failed');
  await driver.switchTo().window(readerHandle);
  await driver.wait(async () => (await indicatorText(driver)).includes('Provider refused the request.'), 10_000);
  await assertAccessible(driver, 'reader provider error');

  await driver.switchTo().window(optionsHandle);
  for (const [instruction, expected] of [['AUTH_TEST', 'Authentication failed.'], ['RATE_TEST', 'Rate limited.']]) {
    const failed = await transformReader(driver, fixtureUrl, instruction);
    assert.equal(failed.ok, true, `${instruction} fixture failed to start: ${JSON.stringify(failed)}`);
    await waitForGenerationStatus(driver, await tabIdForUrl(driver, fixtureUrl), '12345', 'failed');
    await driver.switchTo().window(readerHandle);
    await driver.wait(async () => (await indicatorText(driver)).includes(expected), 10_000);
    await driver.switchTo().window(optionsHandle);
  }

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'set-transformation-enabled', tabId: await tabIdForUrl(driver, fixtureUrl), workId: '12345', enabled: false });
  await driver.switchTo().window(readerHandle);
  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'set-transformation-enabled', tabId: await tabIdForUrl(driver, fixtureUrl), workId: '12345', enabled: true });
  await driver.switchTo().window(readerHandle);
  await driver.navigate().refresh();
  stage = 'reenabled transformation';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: await tabIdForUrl(driver, fixtureUrl),
    workId: '12345',
    presentation: 'Source'
  });
  await driver.switchTo().window(readerHandle);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);
  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: await tabIdForUrl(driver, fixtureUrl),
    workId: '12345',
    presentation: 'Transformed'
  });
  await driver.switchTo().window(readerHandle);
  stage = 'explicit transformed presentation';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'set-paused', paused: true });
  await driver.switchTo().window(readerHandle);
  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'set-paused', paused: false });
  await driver.switchTo().window(readerHandle);
  await driver.navigate().refresh();
  stage = 'global resume';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);

  await driver.switchTo().newWindow('tab');
  const multiReaderHandle = await driver.getWindowHandle();
  const multiFixtureUrl = `http://127.0.0.1:${port}/works/54321?view_full_work=true`;
  await driver.get(multiFixtureUrl);
  await driver.wait(until.elementsLocated(By.css('.canonshifter-chapter-status')), 10_000);
  await driver.switchTo().window(optionsHandle);
  const multiTabId = await tabIdForUrl(driver, multiFixtureUrl);
  const prepared = await contentMessage(driver, multiTabId, { type: 'prepare-range-snapshot' });
  assert.equal(prepared.snapshot.chapters.length, 2);
  const beforeRange = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, { type: 'open-range-workspace', ...prepared, sourceTabId: multiTabId });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeRange.has(handle)), 10_000);
  const rangeHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeRange.has(handle));
  assert.ok(rangeHandle, 'Range workspace did not open');
  await driver.switchTo().window(rangeHandle);
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Transform multiple chapters']")), 10_000);
  const rangeSelects = await driver.findElements(By.css('section[aria-labelledby="range-heading"] select'));
  await rangeSelects[1].sendKeys('2. Two');
  await driver.findElement(By.css('textarea')).sendKeys('Polish both chapters while preserving style.');
  const unknownPricing = await driver.findElement(By.xpath("//label[contains(., 'pricing is unknown')]//input"));
  await unknownPricing.click();
  await driver.findElement(By.xpath("//button[normalize-space()='Start range job']")).click();
  await driver.wait(async () => (await driver.findElement(By.css('section[aria-labelledby="progress-heading"] [role="status"]')).getText()).toLowerCase().includes('completed'), 20_000);
  await assertAccessible(driver, 'completed range workspace');
  await driver.switchTo().window(multiReaderHandle);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one transformed.'), 10_000);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-102 .userstuff')), 'Multi chapter two transformed.'), 10_000);
  assert.deepEqual(await Promise.all((await driver.findElements(By.css('.canonshifter-chapter-status'))).map((element) => element.getText())), ['CanonShifter: Transformed', 'CanonShifter: Transformed']);
  await assertAccessible(driver, 'mixed chapter reader');

  await driver.switchTo().newWindow('tab');
  const multiPeerHandle = await driver.getWindowHandle();
  await driver.get(multiFixtureUrl);
  stage = 'second tab retained reading';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one transformed.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  const beforeHistory = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, {
    type: 'open-version-history', workId: prepared.snapshot.workId, workTitle: prepared.snapshot.workTitle,
    currentChapterId: prepared.snapshot.chapters[0].chapterId, sourceTabId: multiTabId,
    chapters: prepared.snapshot.chapters.map(({ chapterId, ordinal, title, fingerprint }) => ({ chapterId, ordinal, title, fingerprint }))
  });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeHistory.has(handle)), 10_000);
  const historyHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeHistory.has(handle));
  assert.ok(historyHandle, 'Version history did not open');
  await driver.switchTo().window(historyHandle);
  stage = 'version history descriptors';
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Version history']")), 10_000);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('main')), '2. Two'), 10_000);
  assert.match(await driver.findElement(By.css('main')).getText(), /1\. One[\s\S]*2\. Two/u);
  await assertAccessible(driver, 'version history');

  let historyRadios = await driver.findElements(By.css('section[aria-label="Active chapters"] input[type="radio"]'));
  await historyRadios[0].click();
  await driver.switchTo().window(multiReaderHandle);
  stage = 'source selection initiating tab';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one source.'), 10_000);
  await driver.switchTo().window(multiPeerHandle);
  assert.match(await driver.findElement(By.css('#chapter-101 .userstuff')).getText(), /Multi chapter one transformed\./u);
  await driver.navigate().refresh();
  stage = 'source selection peer reload';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one source.'), 10_000);

  await driver.switchTo().window(historyHandle);
  historyRadios = await driver.findElements(By.css('section[aria-label="Active chapters"] input[type="radio"]'));
  await historyRadios[1].click();
  await driver.switchTo().window(multiReaderHandle);
  stage = 'version selection initiating tab';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one transformed.'), 10_000);
  await driver.switchTo().window(multiPeerHandle);
  assert.match(await driver.findElement(By.css('#chapter-101 .userstuff')).getText(), /Multi chapter one source\./u);
  await driver.navigate().refresh();
  stage = 'version selection peer reload';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one transformed.'), 10_000);
  await driver.close();

  await driver.switchTo().window(historyHandle);
  const initialHistory = await extensionMessage(driver, { type: 'get-version-history-state' });
  const branchParent = initialHistory.versions.find((version) => version.chapterId === '101');
  assert.ok(branchParent, 'Chapter one has no version to branch from');
  await driver.close();

  await driver.switchTo().window(optionsHandle);
  stage = 'first child branch';
  await extensionMessage(driver, { type: 'select-chapter-version', workId: '54321', chapterId: '101', versionId: branchParent.versionId, sourceTabId: multiTabId });
  assert.equal((await transformTab(driver, multiTabId, 'Create the first branch.')).ok, true);
  await waitForGenerationStatus(driver, multiTabId, '54321', 'completed');
  let branchedHistory = await extensionMessage(driver, { type: 'get-version-history-state' });
  const firstChild = branchedHistory.versions.find((version) => version.chapterId === '101' && version.parentVersionId === branchParent.versionId);
  assert.ok(firstChild, 'The first child branch was not retained');

  stage = 'sibling branch';
  await extensionMessage(driver, { type: 'select-chapter-version', workId: '54321', chapterId: '101', versionId: branchParent.versionId, sourceTabId: multiTabId });
  assert.equal((await transformTab(driver, multiTabId, 'Create a sibling branch.')).ok, true);
  await waitForGenerationStatus(driver, multiTabId, '54321', 'completed');
  branchedHistory = await extensionMessage(driver, { type: 'get-version-history-state' });
  const siblings = branchedHistory.versions.filter((version) => version.chapterId === '101' && version.parentVersionId === branchParent.versionId);
  assert.equal(siblings.length, 2, 'Branching from V1 did not retain two sibling versions');
  await extensionMessage(driver, { type: 'delete-version-branch', versionId: firstChild.versionId });
  branchedHistory = await extensionMessage(driver, { type: 'get-version-history-state' });
  assert.equal(branchedHistory.versions.some((version) => version.versionId === firstChild.versionId), false);
  assert.equal(branchedHistory.versions.filter((version) => version.chapterId === '101').length, 2);

  stage = 'versioned backup round trip';
  const versionedBackup = await extensionMessage(driver, { type: 'export-backup' });
  await extensionMessage(driver, { type: 'delete-story-work', workId: '54321' });
  assert.equal((await extensionMessage(driver, { type: 'get-version-history-state' })).versions.length, 0);
  await extensionMessage(driver, { type: 'restore-backup', raw: versionedBackup });
  const restoredHistory = await extensionMessage(driver, { type: 'get-version-history-state' });
  assert.equal(restoredHistory.versions.filter((version) => version.chapterId === '101').length, 2);
  assert.equal(restoredHistory.versions.filter((version) => version.chapterId === '102').length, 1);

  await driver.switchTo().window(multiReaderHandle);
  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapter-101 .userstuff')), 'Multi chapter one transformed.'), 10_000);

  const removedFixtureUrl = `http://127.0.0.1:${port}/works/54321?removed=1`;
  await driver.get(removedFixtureUrl);
  stage = 'removed chapter source page';
  await driver.wait(until.elementsLocated(By.css('.canonshifter-chapter-status')), 10_000);
  assert.equal((await driver.findElements(By.css('.canonshifter-chapter-status'))).length, 1);
  await driver.switchTo().window(optionsHandle);
  const removedTabId = await tabIdForUrl(driver, removedFixtureUrl);
  const removedPage = await contentMessage(driver, removedTabId, { type: 'page-info' });
  assert.equal(removedPage.extraction.chapters.length, 1);
  const beforeRemovedHistory = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, {
    type: 'open-version-history', workId: removedPage.extraction.workId, workTitle: removedPage.extraction.workTitle,
    currentChapterId: removedPage.extraction.currentChapterId, sourceTabId: removedTabId,
    chapters: removedPage.extraction.chapters.map(({ chapterId, ordinal, title, fingerprint }) => ({ chapterId, ordinal, title, fingerprint }))
  });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeRemovedHistory.has(handle)), 10_000);
  const removedHistoryHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeRemovedHistory.has(handle));
  assert.ok(removedHistoryHandle);
  await driver.switchTo().window(removedHistoryHandle);
  stage = 'removed chapter history';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('main')), 'Removed from published work'), 10_000);
  assert.match(await driver.findElement(By.css('main')).getText(), /Removed from published work[\s\S]*Two/u);
  await assertAccessible(driver, 'removed chapter history');
  await driver.close();

  await driver.switchTo().window(readerHandle);
  await driver.executeScript(() => {
    const node = document.querySelector('#chapters .userstuff p')?.firstChild;
    if (!node) throw new Error('Inline selection fixture text is missing.');
    const selected = 'Transformed sentence.';
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, selected.length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'save-instruction-draft', tabId: readerTabId, workId: '12345', instruction: '', inlineMode: false });
  const inlinePopup = await openBackgroundPopup(driver, readerTabId);
  await driver.switchTo().window(inlinePopup);
  const inlineInstruction = await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
  await driver.wait(until.elementIsEnabled(inlineInstruction), 10_000);
  await inlineInstruction.sendKeys('Rewrite only the selected sentence.');
  await driver.findElement(By.css('[data-testid="inline-editing-mode"]')).click();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('[data-testid="inline-edit-controls"]')), 'Selected 2 words'), 10_000);
  assert.equal(await driver.findElement(By.css('[data-testid="open-range-workspace"]')).isEnabled(), false);
  await driver.findElement(By.css('[data-testid="generate"]')).click();
  await driver.switchTo().window(readerHandle);
  stage = 'AO3 inline selection generation';
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Inline revised sentence.'), 10_000);
  assert.match(await driver.findElement(By.css('#chapters .userstuff')).getText(), /Inline revised sentence\.[\s\S]*Transformed ending\./u);
  await driver.switchTo().window(inlinePopup);
  await driver.close();

  await driver.switchTo().window(multiReaderHandle);
  await driver.get(revisedFixtureUrl);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Revised source sentence.'), 10_000);
  await driver.wait(async () => (await indicatorText(driver)).includes('Stale'), 10_000);
  await assertAccessible(driver, 'stale reader');

  await driver.switchTo().window(optionsHandle);
  const deniedInput = await transformationInput(driver, revisedFixtureUrl, 'Permission denial test.');
  await driver.executeAsyncScript((done) => browser.permissions.remove({ origins: ['http://127.0.0.1/*'] }).then(done).catch((error) => done({ error: error.message })));
  const denied = await extensionMessage(driver, deniedInput);
  assert.equal(denied.ok, false);
  assert.match(denied.error, /permission was revoked/u);
  console.log('Firefox reader E2E: passed');
} catch (error) {
  if (error instanceof Ao3InlineOnlyComplete) {
    console.log('Firefox AO3 Inline E2E: passed');
  } else {
    console.error(`Firefox reader E2E: failed during ${stage}`, error);
    if (driver) {
      console.error('Firefox reader E2E: failure URL', await driver.getCurrentUrl().catch(() => 'unavailable'));
      const statuses = await driver.findElements(By.css('[role="status"]')).catch(() => []);
      console.error('Firefox reader E2E: status text', await Promise.all(statuses.map((status) => status.getText())).catch(() => []));
      console.error('Firefox reader E2E: page text', await driver.findElement(By.css('body')).getText().catch(() => 'unavailable'));
      const buttons = await driver.findElements(By.css('button')).catch(() => []);
      console.error('Firefox reader E2E: buttons', await Promise.all(buttons.map(async (button) => ({ text: await button.getText(), disabled: await button.getAttribute('disabled') }))).catch(() => []));
    }
    process.exitCode = 1;
  }
} finally {
  if (driver) await withTimeout(driver.quit(), 5_000, 'close Firefox').catch((error) => console.error('Firefox reader E2E: cleanup failed', error));
  await close(server);
  clearInterval(keepAlive);
}

function listen(server) {
  return new Promise((resolveListen, reject) => server.listen(0, '127.0.0.1', (error) => error ? reject(error) : resolveListen(server.address().port)));
}

function close(server) {
  return new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
}

async function extensionMessage(driver, message) {
  return driver.executeAsyncScript((runtimeMessage, done) => {
    const restoredMessage = runtimeMessage.raw?.__arrayBuffer
      ? { ...runtimeMessage, raw: new Uint8Array(runtimeMessage.raw.__arrayBuffer).buffer }
      : runtimeMessage;
    browser.runtime.sendMessage(restoredMessage).then((response) => {
      if (runtimeMessage.type === 'export-backup') done({ __arrayBuffer: [...new Uint8Array(response)] });
      else if (response instanceof ArrayBuffer) done({ __arrayBuffer: [...new Uint8Array(response)] });
      else done(response);
    }).catch((error) => done({ error: error.message }));
  }, message);
}

async function tabIdForUrl(driver, fixtureUrl) {
  return driver.executeAsyncScript((url, done) => {
    browser.tabs.query({}).then((tabs) => done(tabs.find((tab) => tab.url?.startsWith(url.split('?')[0]))?.id)).catch((error) => done({ error: error.message }));
  }, fixtureUrl);
}

async function contentMessage(driver, tabId, message) {
  return driver.executeAsyncScript((targetTabId, runtimeMessage, done) => {
    browser.tabs.sendMessage(targetTabId, runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, tabId, message);
}

async function openBackgroundPopup(driver, readerTabId) {
  const existing = new Set(await driver.getAllWindowHandles());
  await driver.executeAsyncScript((tabId, url, done) => {
    browser.tabs.update(tabId, { active: true })
      .then(() => browser.tabs.create({ url, active: false }))
      .then(() => done(true))
      .catch((error) => done({ error: error.message }));
  }, readerTabId, popupUrl);
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !existing.has(handle)), 10_000);
  const created = (await driver.getAllWindowHandles()).find((handle) => !existing.has(handle));
  if (!created) throw new Error('Popup tab did not open');
  return created;
}

async function switchToWindowWithUrl(driver, url, timeout) {
  await driver.wait(async () => {
    for (const handle of await driver.getAllWindowHandles()) {
      await driver.switchTo().window(handle);
      if (await driver.getCurrentUrl() === url) return true;
    }
    return false;
  }, timeout);
}

async function openInstalledOptions(driver) {
  try {
    await switchToWindowWithUrl(driver, extensionUrl, 3_000);
    return;
  } catch {
    // Temporary add-on installation may leave Firefox focused on Add-ons Manager.
  }
  for (const handle of await driver.getAllWindowHandles()) {
    await driver.switchTo().window(handle);
    if ((await driver.getCurrentUrl()).startsWith('about:addons')) {
      await driver.findElement(By.xpath("//button[normalize-space()='Preferences']")).click();
      await switchToWindowWithUrl(driver, extensionUrl, 10_000);
      return;
    }
  }
  throw new Error('Firefox did not open its Add-ons Manager after installing CanonShifter.');
}

async function ensureFixtureHostPermission(driver) {
  const granted = await driver.executeAsyncScript((done) => {
    browser.permissions.contains({ origins: ['http://127.0.0.1/*'] }).then(done).catch(() => done(false));
  });
  if (granted) return;

  await driver.executeScript(() => {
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
  const button = await driver.findElement(By.css('#canonshifter-e2e-host-permission'));
  await driver.executeScript((element) => { element.hidden = false; }, button);
  await button.click();
  await driver.wait(async () => {
    const result = await button.getAttribute('data-granted');
    const error = await button.getAttribute('data-error');
    if (error) throw new Error(`Could not grant the local fixture permission: ${error}`);
    return result === 'true';
  }, 10_000);
  await driver.executeScript((element) => element.remove(), button);
}

async function transformReader(driver, fixtureUrl, instruction = 'Rewrite the story.') {
  const input = await transformationInput(driver, fixtureUrl, instruction);
  return extensionMessage(driver, input);
}

async function transformTab(driver, tabId, instruction) {
  const page = await contentMessage(driver, tabId, { type: 'page-info' });
  return extensionMessage(driver, {
    type: 'transform', tabId, extraction: page.extraction, instruction,
    baselineState: page.state === 'Transformed' || page.state === 'Unsaved' ? page.state : 'Source',
    baselineHtml: page.displayHtml
  });
}

async function transformationInput(driver, fixtureUrl, instruction) {
  return driver.executeAsyncScript((url, readerInstruction, done) => {
    browser.tabs.query({}).then((tabs) => tabs.find((tab) => tab.url?.startsWith(url.split('?')[0]))).then((tab) => browser.tabs.sendMessage(tab.id, { type: 'page-info' })
      .then((page) => done({
        type: 'transform', tabId: tab.id, extraction: page.extraction, instruction: readerInstruction,
        baselineState: page.state === 'Transformed' || page.state === 'Unsaved' ? page.state : 'Source',
        baselineHtml: page.displayHtml
      })))
      .catch((error) => done({ error: error.message }));
  }, fixtureUrl, instruction);
}

async function waitForGenerationStatus(driver, tabId, workId, status) {
  let current;
  let error;
  try {
    await driver.wait(async () => {
      const observed = await driver.executeAsyncScript((id, work, done) => {
        browser.runtime.sendMessage({ type: 'get-generation-session', tabId: id, workId: work }).then((result) => done({ status: result?.session?.status, error: result?.session?.error })).catch(() => done({}));
      }, tabId, workId);
      current = observed?.status;
      error = observed?.error;
      return current === status || ['failed', 'cancelled'].includes(current);
    }, 20_000);
  } catch {
    throw new Error(`Generation did not reach ${status}; last session status was ${String(current)}.`);
  }
  assert.equal(current, status, `Generation ended with ${String(current)} instead of ${status}: ${String(error ?? 'no error')}`);
}

async function indicatorText(driver) {
  return driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? '');
}

async function assertAccessible(driver, name) {
  await driver.executeScript(axeSource);
  const result = await driver.executeAsyncScript((done) => axe.run().then(done));
  assert.equal(result.violations.length, 0, `${name} accessibility violations: ${result.violations.map((violation) => violation.id).join(', ')}`);
}

function withTimeout(promise, milliseconds, label) {
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error(`Timed out to ${label}.`)), milliseconds);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeout));
}
