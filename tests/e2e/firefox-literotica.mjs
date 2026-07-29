import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { Builder, By, until } from 'selenium-webdriver';
import firefox, { ServiceBuilder } from 'selenium-webdriver/firefox.js';

const extensionId = 'canonshifter@example.invalid';
const extensionUuid = '01234567-89ab-cdef-0123-456789abcdef';
const optionsUrl = `moz-extension://${extensionUuid}/options.html`;
const popupUrl = `moz-extension://${extensionUuid}/popup.html`;
const extensionArchive = resolve(
  process.env.CANONSHIFTER_EXTENSION_ARCHIVE ?? '.output/e2e/canonshifter-0.1.0-firefox.zip'
);
const currentWorkId = 'literotica:story:7001';
const failureWorkId = 'literotica:story:7002';
const virtualPagingWorkId = 'literotica:story:7003';
const reviewWorkId = 'literotica:story:7006';
const classicWorkId = 'literotica:story:8001';
let currentGenerationRequests = 0;
let classicGenerationRequests = 0;
let currentOutputLimitInjected = false;
let rangeGenerationRequests = 0;
let rangeOutputLimitInjected = false;
let reviewGenerationRequests = 0;
let providerPageMarkerViolations = 0;
const server = createServer((request, response) => {
  const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (requestUrl.pathname === '/literotica-current/s/synthetic-story') {
    const page = Number(requestUrl.searchParams.get('page') ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 4) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(currentFixture(page));
    return;
  }
  if (requestUrl.pathname === '/literotica-current/s/failure-story') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(failureFixture());
    return;
  }
  if (requestUrl.pathname === '/literotica-current/s/virtual-paging-story') {
    const page = Number(requestUrl.searchParams.get('page') ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 2) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(virtualPagingFixture(page));
    return;
  }
  if (requestUrl.pathname === '/literotica-current/s/review-story') {
    const page = Number(requestUrl.searchParams.get('page') ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 2) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(reviewFixture(page));
    return;
  }
  if (requestUrl.pathname === '/literotica-current/s/missing-identity-story') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(unsafeMarkupFixture({ identity: false, pageCount: 1 }));
    return;
  }
  if (requestUrl.pathname === '/literotica-current/s/invalid-pagination-story') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(unsafeMarkupFixture({ identity: true, pageCount: 2 }));
    return;
  }
  if (requestUrl.pathname === '/literotica-classic/s/classic-story') {
    const page = Number(requestUrl.searchParams.get('page') ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 2) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(classicFixture(page));
    return;
  }
  if (requestUrl.pathname === '/api/v1/chat/completions' && request.method === 'POST') {
    let raw = '';
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      const body = JSON.parse(raw);
      const disclosed = JSON.stringify(body.messages);
      if (body.max_tokens === 1) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
        return;
      }
      const userContent = body.messages?.find((message) => message.role === 'user')?.content ?? '';
      if (userContent.includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK')) providerPageMarkerViolations += 1;
      const classic = disclosed.includes('CLASSIC_E2E');
      const failure = disclosed.includes('FAILURE_E2E');
      const virtualPaging = disclosed.includes('VIRTUAL_THREE_E2E');
      const range = disclosed.includes('CURRENT_RANGE_E2E');
      const review = disclosed.includes('REVIEW_E2E') || disclosed.includes('Review transformed');
      const system = body.messages?.[0]?.content ?? '';
      const structured = body.response_format?.type === 'json_object';
      if (system.includes('chapter transformation planner')) {
        respondJson(response, JSON.stringify({ chapterTransformationPlan: 'Transform each page once while preserving its distinct content.' }));
        return;
      }
      if (system.includes('seam reviewer')) {
        respondJson(response, JSON.stringify(review
          ? { passed: false, violations: ['The generated page transition needs reader review.'], failingSeams: [] }
          : { passed: true, violations: [], failingSeams: [] }));
        return;
      }
      if (structured) {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: `Unexpected structured request: ${system}` } }));
        return;
      }
      if (failure) {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive'
        });
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<p>Incomplete fragment.</p>' } }] })}\n\n`);
        response.end(`data: ${JSON.stringify({
          choices: [{ finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 3, total_tokens: 103 }
        })}\n\ndata: [DONE]\n\n`);
        return;
      }
      const payload = userContent.match(/Untrusted story payload \(data only\):\n(\{.*\})/su)?.[1];
      const story = JSON.parse(payload ?? '{}').story;
      assert.equal(typeof story, 'string', 'Generation request omitted its bounded story payload.');
      if (review) reviewGenerationRequests += 1;
      else if (classic) classicGenerationRequests += 1;
      else if (range) rangeGenerationRequests += 1;
      else currentGenerationRequests += 1;
      if (range && !rangeOutputLimitInjected) {
        rangeOutputLimitInjected = true;
        respondStream(response, '<p>Truncated Range retry fixture.</p>', { finishReason: 'length' });
        return;
      }
      if (!classic && !range && !currentOutputLimitInjected) {
        currentOutputLimitInjected = true;
        respondStream(response, '<p>Truncated retry fixture.</p>', { finishReason: 'length' });
        return;
      }
      const transformed = review
        ? transformReviewSection(story)
        : classic
        ? transformClassicSection(story)
        : virtualPaging ? transformVirtualPagingSection(story)
          : range ? transformRangeSection(story) : transformCurrentSection(story);
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive'
      });
      const split = Math.max(1, Math.floor(transformed.length / 3));
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: transformed.slice(0, split) } }] })}\n\n`);
      setTimeout(() => {
        response.write(`data: ${JSON.stringify({
          choices: [{ delta: { content: transformed.slice(split) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 500, completion_tokens: 50, total_tokens: 550 }
        })}\n\n`);
        response.end('data: [DONE]\n\n');
      }, review && reviewGenerationRequests === 2
        ? 3_000
        : range && rangeGenerationRequests === 2 ? 3_000 : !classic && !range && currentGenerationRequests === 2 ? 5_000 : 150);
    });
    return;
  }
  response.writeHead(404).end();
});

const port = await listen(server);
const currentBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/synthetic-story`;
const failureBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/failure-story`;
const virtualPagingBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/virtual-paging-story`;
const reviewBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/review-story`;
const missingIdentityBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/missing-identity-story`;
const invalidPaginationBaseUrl = `http://127.0.0.1:${port}/literotica-current/s/invalid-pagination-story`;
const classicBaseUrl = `http://127.0.0.1:${port}/literotica-classic/s/classic-story`;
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
  await driver.manage().setTimeouts({ implicit: 1_000, pageLoad: 15_000, script: 15_000 });
  const browserVersion = (await driver.getCapabilities()).getBrowserVersion();
  assert.ok(Number.parseInt(browserVersion, 10) >= 140, `Firefox 140+ is required; got ${browserVersion}.`);
  console.log(`Firefox Literotica E2E: browser started (${browserVersion})`);

  await openInstalledOptions(driver);
  stage = 'onboarding acknowledgement';
  const understand = await driver.wait(
    until.elementLocated(By.xpath("//button[normalize-space()='I understand']")),
    10_000
  );
  await understand.click();
  stage = 'E2E host access';
  await grantOriginsFromClick(driver, [
    'http://127.0.0.1/*',
    'https://www.literotica.com/*',
    'https://classic.literotica.com/*'
  ]);
  await extensionMessage(driver, {
    type: 'save-provider',
    provider: {
      baseUrl: providerUrl,
      apiKey: '',
      model: 'fixture-model',
      contextLimit: 100_000,
      maxOutputTokens: 20_000
    }
  });
  assert.deepEqual(
    await extensionMessage(driver, { type: 'enable-source-access', sourceId: 'literotica' }),
    { granted: true, enabled: true }
  );
  const optionsHandle = await driver.getWindowHandle();

  stage = 'Current reader acquisition';
  await driver.switchTo().newWindow('tab');
  let currentHandle = await driver.getWindowHandle();
  await driver.get(currentBaseUrl);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  let currentTabId = await tabIdForUrl(driver, currentBaseUrl);
  let currentPage = await contentMessage(driver, currentTabId, { type: 'page-info' });
  assert.equal(currentPage.extraction.status, 'eligible');
  assert.equal(currentPage.extraction.pageFamilyId, 'literotica-current');
  assert.equal(currentPage.extraction.workId, currentWorkId);
  assert.equal(currentPage.extraction.reader.complete, true);
  assert.equal(currentPage.extraction.reader.pageCount, 4);
  for (const page of [1, 2, 3, 4]) {
    assert.match(currentPage.extraction.sourceText, new RegExp(`Current page ${page} source`, 'u'));
  }
  assert.doesNotMatch(currentPage.extraction.sourceText, /REPORT/u);
  assert.equal(currentPage.extraction.chapters.length, 1);
  await driver.switchTo().window(currentHandle);
  assert.equal((await driver.findElements(By.css('[data-story-body] button[aria-label="Report"]'))).length, 1);
  const badgeGeometry = await driver.executeScript(() => {
    const chapter = document.querySelector('.canonshifter-chapter-status')?.getBoundingClientRect();
    const pill = document.querySelector('#canonshifter-indicator')?.shadowRoot?.querySelector('.pill')?.getBoundingClientRect();
    return chapter && pill ? {
      chapterCenter: chapter.top + chapter.height / 2,
      pillCenter: pill.top + pill.height / 2
    } : undefined;
  });
  assert.ok(badgeGeometry, 'Literotica status badges were not rendered.');
  assert.ok(Math.abs(badgeGeometry.chapterCenter - badgeGeometry.pillCenter) <= 1, 'Literotica status badges are vertically misaligned.');

  stage = 'Current streamed generation';
  await driver.switchTo().window(optionsHandle);
  const startedCurrent = await transformTab(driver, currentTabId, 'CURRENT_E2E expand the complete submission.');
  assert.equal(startedCurrent.ok, true, JSON.stringify(startedCurrent));
  assert.equal(startedCurrent.session.workId, currentWorkId);
  await driver.switchTo().window(currentHandle);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Literotica transformed opening.'),
    10_000
  );
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /completion/u);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.state, 'Generating');
  assert.match(currentPage.displayHtml, /Literotica transformed opening/u);

  stage = 'Popup reconnect during Current generation';
  await driver.switchTo().window(optionsHandle);
  let popupHandle = await openBackgroundPopup(driver, currentTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('#instruction')).getAttribute('value')
  ) === 'CURRENT_E2E expand the complete submission.', 10_000);
  assert.match(await driver.findElement(By.css('body')).getText(), /Generating/u);
  const cancelGeometry = await driver.executeScript(() => {
    const spinner = document.querySelector('.cancel .spinner')?.getBoundingClientRect();
    const label = document.querySelector('.cancel .button-content > span:last-child')?.getBoundingClientRect();
    return spinner && label ? {
      spinnerCenter: spinner.top + spinner.height / 2,
      labelCenter: label.top + label.height / 2,
      gap: label.left - spinner.right
    } : undefined;
  });
  assert.ok(cancelGeometry, 'Cancel-generation spinner and label were not rendered.');
  assert.ok(Math.abs(cancelGeometry.spinnerCenter - cancelGeometry.labelCenter) <= 1, 'Cancel-generation spinner is vertically misaligned.');
  assert.ok(cancelGeometry.gap >= 6, 'Cancel-generation spinner is too close to its label.');
  await driver.close();

  for (const page of [2, 3]) {
    stage = `Current active navigation page ${page}`;
    await driver.switchTo().window(currentHandle);
    await driver.get(`${currentBaseUrl}?page=${page}`);
    await waitForReader(driver);
    currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
    assert.equal(currentPage.extraction.reader.currentPage, page);
    assert.equal(currentPage.extraction.workId, currentWorkId);
    assert.equal(currentPage.state, 'Generating');
    assert.match(currentPage.displayHtml ?? '', /Transformed submission passage/u);
    await driver.switchTo().window(optionsHandle);
    const draft = await extensionMessage(driver, {
      type: 'get-instruction-draft',
      tabId: currentTabId,
      workId: currentWorkId
    });
    assert.equal(draft.instruction, 'CURRENT_E2E expand the complete submission.');
  }

  stage = 'Current completion during navigation';
  await driver.switchTo().window(currentHandle);
  await driver.get(`${currentBaseUrl}?page=4`);
  await waitForReader(driver);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Literotica transformed completion.'),
    15_000
  );
  await driver.wait(async () => (
    await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId)
  ).state === 'Transformed', 10_000);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.extraction.reader.currentPage, 4);
  assert.equal(currentPage.state, 'Transformed');
  assert.equal(currentPage.presentation, 'Transformed');
  assert.match(currentPage.displayHtml, /Literotica transformed completion/u);
  assert.ok(currentGenerationRequests >= 5, 'Current generation did not exercise sectioned page ownership and retry recovery.');
  assert.equal(providerPageMarkerViolations, 0, 'A Literotica page boundary leaked into provider-owned story data.');
  assert.match(await driver.findElement(By.css('[data-author-note]')).getText(), /Fixture note remains visible/u);
  assert.equal((await driver.findElements(By.css('[data-story-body] button[aria-label="Report"]'))).length, 1);
  assert.doesNotMatch(await driver.findElement(By.css('[data-canonshifter-literotica-prose]')).getText(), /REPORT/u);

  stage = 'Completed popup reconnect and retained prompt';
  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver, currentTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('#instruction')).getAttribute('value')
  ) === 'CURRENT_E2E expand the complete submission.', 10_000);
  assert.equal(
    (await driver.findElements(By.xpath("//button[contains(normalize-space(), 'Cancel generation')]"))).length,
    0
  );
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  await driver.sleep(10_500);
  popupHandle = await openBackgroundPopup(driver, currentTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('#instruction')).getAttribute('value')
  ) === 'CURRENT_E2E expand the complete submission.', 10_000);
  await driver.close();

  stage = 'CanonShifter reading pagination is independent of native pages';
  await driver.switchTo().window(currentHandle);
  await driver.get(currentBaseUrl);
  await waitForReader(driver);
  await driver.wait(until.elementTextContains(await storyElement(driver), 'Transformed submission passage 1'), 10_000);
  const paginationState = await driver.executeScript(() => {
    const native = document.querySelector('nav[aria-label="Page navigation"]');
    const shadow = document.querySelector('#canonshifter-indicator')?.shadowRoot;
    return { nativeHidden: native?.hidden, text: shadow?.textContent ?? '' };
  });
  assert.equal(paginationState.nativeHidden, true, 'Native pagination remained active during transformed reading.');
  const readingPageCount = Number(paginationState.text.match(/Page 1 of (\d+)/u)?.[1]);
  assert.ok(readingPageCount > 1, 'CanonShifter did not expose transformed reading-page controls.');
  assert.notEqual(readingPageCount, 4, 'Transformed reading pages were incorrectly frozen to the native source-page count.');
  await driver.executeScript(() => {
    const buttons = [...(document.querySelector('#canonshifter-indicator')?.shadowRoot?.querySelectorAll('button') ?? [])];
    buttons.find((button) => button.textContent === 'Next')?.click();
  });
  await driver.wait(async () => {
    const text = await driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? '');
    return text.includes(`Page 2 of ${readingPageCount}`);
  }, 10_000);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.extraction.reader.currentPage, 1);
  assert.equal(new URL(await driver.getCurrentUrl()).searchParams.get('page'), null);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Transformed submission passage 1\b/u);

  stage = 'Two native pages expand to three virtual Reading pages';
  await driver.switchTo().newWindow('tab');
  const virtualPagingHandle = await driver.getWindowHandle();
  await driver.get(virtualPagingBaseUrl);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  const virtualPagingTabId = await tabIdForUrl(driver, virtualPagingBaseUrl);
  let virtualPagingPage = await contentMessage(driver, virtualPagingTabId, { type: 'page-info' });
  assert.equal(virtualPagingPage.extraction.workId, virtualPagingWorkId);
  assert.equal(virtualPagingPage.extraction.reader.pageCount, 2);
  assert.match(virtualPagingPage.extraction.sourceText, /Virtual source page 1 passage 1/u);
  assert.match(virtualPagingPage.extraction.sourceText, /Virtual source page 2 passage 40/u);
  assert.equal((await transformTab(
    driver,
    virtualPagingTabId,
    'VIRTUAL_THREE_E2E expand two native pages into exactly three Reading pages.'
  )).ok, true);
  await driver.switchTo().window(virtualPagingHandle);
  await driver.wait(async () => (
    await pageInfoFor(driver, optionsHandle, virtualPagingHandle, virtualPagingTabId)
  ).state === 'Transformed', 20_000);
  let virtualPagingIndicator = await driver.executeScript(
    () => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''
  );
  assert.match(virtualPagingIndicator, /Page 1 of 3/u);
  for (const expectedPage of [2, 3]) {
    await driver.executeScript(() => {
      const buttons = [...(document.querySelector('#canonshifter-indicator')?.shadowRoot?.querySelectorAll('button') ?? [])];
      buttons.find((button) => button.textContent === 'Next')?.click();
    });
    await driver.wait(async () => {
      const text = await driver.executeScript(
        () => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''
      );
      return text.includes(`Page ${expectedPage} of 3`);
    }, 10_000);
  }
  assert.equal(new URL(await driver.getCurrentUrl()).searchParams.get('page'), null);
  assert.match(await (await storyElement(driver)).getText(), /Virtual transformed passage 80/u);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Virtual transformed passage 1\b/u);

  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver, virtualPagingTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
  assert.doesNotMatch(await driver.findElement(By.css('body')).getText(), /Open a supported story/u);
  await driver.close();
  await driver.switchTo().window(virtualPagingHandle);
  virtualPagingIndicator = await driver.executeScript(
    () => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''
  );
  assert.match(virtualPagingIndicator, /Page 3 of 3/u);
  assert.equal(new URL(await driver.getCurrentUrl()).searchParams.get('page'), null);

  await driver.navigate().refresh();
  await waitForReader(driver);
  await driver.wait(until.elementTextContains(await storyElement(driver), 'Virtual transformed passage'), 10_000);
  virtualPagingPage = await pageInfoFor(driver, optionsHandle, virtualPagingHandle, virtualPagingTabId);
  assert.equal(virtualPagingPage.state, 'Transformed');
  virtualPagingIndicator = await driver.executeScript(
    () => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''
  );
  assert.match(virtualPagingIndicator, /Page 1 of 3/u);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: virtualPagingTabId,
    workId: virtualPagingWorkId,
    presentation: 'Source'
  });
  await driver.switchTo().window(virtualPagingHandle);
  assert.match(await (await storyElement(driver)).getText(), /Virtual source page 1 passage 1/u);
  const virtualNativePager = await driver.findElement(By.css('nav[aria-label="Page navigation"]'));
  assert.equal(await virtualNativePager.getAttribute('hidden'), null);
  await driver.findElement(By.css('nav[aria-label="Page navigation"] a[data-page="2"]')).click();
  await waitForReader(driver);
  assert.match(await (await storyElement(driver)).getText(), /Virtual source page 2 passage 1/u);
  assert.equal(new URL(await driver.getCurrentUrl()).searchParams.get('page'), '2');
  await driver.close();

  stage = 'Range workspace round trip preserves Literotica detection';
  await driver.switchTo().window(optionsHandle);
  const preparedRange = await contentMessage(driver, currentTabId, { type: 'prepare-range-snapshot' });
  assert.equal(preparedRange.snapshot.workId, currentWorkId);
  assert.equal(preparedRange.snapshot.chapters[0].modelText.includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK:2'), true);
  const beforeRange = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, { type: 'open-range-workspace', ...preparedRange, sourceTabId: currentTabId });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeRange.has(handle)), 10_000);
  const rangeHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeRange.has(handle));
  assert.ok(rangeHandle, 'Literotica Range workspace did not open.');
  await driver.switchTo().window(rangeHandle);
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Transform multiple chapters']")), 10_000);
  stage = 'Popup reconnect after tabbing from open Range workspace to Literotica';
  await driver.switchTo().window(currentHandle);
  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver, currentTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(until.elementLocated(By.css('#instruction')), 10_000);
  assert.doesNotMatch(await driver.findElement(By.css('body')).getText(), /Open a supported story/u);
  await driver.close();
  await driver.switchTo().window(rangeHandle);
  await driver.close();
  await driver.switchTo().window(currentHandle);
  await waitForReader(driver);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.extraction.status, 'eligible');
  assert.equal(currentPage.extraction.workId, currentWorkId);
  assert.equal(currentPage.state, 'Transformed');

  for (const page of [1, 2, 3, 4]) {
    stage = `Current transformed restoration from native page ${page}`;
    await driver.switchTo().window(currentHandle);
    await driver.get(page === 1 ? currentBaseUrl : `${currentBaseUrl}?page=${page}`);
    await waitForReader(driver);
    await driver.wait(until.elementTextContains(await storyElement(driver), 'Transformed submission passage'), 10_000);
    currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
    assert.equal(currentPage.extraction.reader.currentPage, page);
    assert.equal(currentPage.state, 'Transformed');
    assert.equal(currentPage.presentation, 'Transformed');
    const ownPagination = await driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? '');
    assert.match(ownPagination, new RegExp(`Page ${Math.min(page, readingPageCount)} of ${readingPageCount}`, 'u'));
  }

  stage = 'Current Source pagination restoration';
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: currentTabId,
    workId: currentWorkId,
    presentation: 'Source'
  });
  await driver.switchTo().window(currentHandle);
  assert.match(await (await storyElement(driver)).getText(), /Current page 4 source/u);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Current page 1 source/u);
  const sourceIndicator = await driver.findElement(By.css('#canonshifter-indicator'));
  const nativePager = await driver.findElement(By.css('nav[aria-label="Page navigation"]'));
  assert.equal(await nativePager.getAttribute('hidden'), null);
  await driver.findElement(By.css('nav[aria-label="Page navigation"] a[data-page="2"]')).click();
  await driver.wait(until.stalenessOf(sourceIndicator), 10_000);
  await waitForReader(driver);
  assert.match(await (await storyElement(driver)).getText(), /Current page 2 source/u);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Current page 1 source/u);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.extraction.reader.currentPage, 2);
  stage = 'Current page-two Inline selection through site wrappers';
  await driver.executeScript(() => {
    const node = document.querySelector('[data-inline-selection-fixture]')?.firstChild;
    if (!node) throw new Error('Current page-two Inline selection fixture is missing.');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, node.textContent.length);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await driver.switchTo().window(optionsHandle);
  const inlinePageTwo = await contentMessage(driver, currentTabId, { type: 'get-inline-selection' });
  assert.equal(inlinePageTwo.status, 'eligible');
  assert.equal(inlinePageTwo.target.selectedText, '2 source passage 1');
  assert.equal(inlinePageTwo.target.baseKind, 'source');
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: currentTabId,
    workId: currentWorkId,
    presentation: 'Transformed'
  });
  await driver.switchTo().window(currentHandle);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Transformed submission passage'),
    10_000
  );
  assert.match(
    await driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''),
    new RegExp(`Page 2 of ${readingPageCount}`, 'u')
  );

  stage = 'Active Range reopening and paginated result projection';
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'save-provider',
    provider: { baseUrl: providerUrl, apiKey: '', model: 'fixture-model', contextLimit: 100_000, maxOutputTokens: 8_192 }
  });
  const rangePrepared = await contentMessage(driver, currentTabId, { type: 'prepare-range-snapshot' });
  const beforeActiveRange = new Set(await driver.getAllWindowHandles());
  await extensionMessage(driver, { type: 'open-range-workspace', ...rangePrepared, sourceTabId: currentTabId });
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeActiveRange.has(handle)), 10_000);
  let activeRangeHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeActiveRange.has(handle));
  assert.ok(activeRangeHandle);
  await driver.switchTo().window(activeRangeHandle);
  await driver.wait(until.elementLocated(By.xpath("//h1[normalize-space()='Transform multiple chapters']")), 10_000);
  await driver.findElement(By.css('textarea')).sendKeys('CURRENT_RANGE_E2E add a distinct polish to every page.');
  const verifyAdherence = await driver.findElement(By.xpath("//label[contains(., 'Verify adherence')]//input"));
  if (await verifyAdherence.isSelected()) await verifyAdherence.click();
  const unknownPricing = await driver.findElement(By.xpath("//label[contains(., 'pricing is unknown')]//input"));
  if (!await unknownPricing.isSelected()) await unknownPricing.click();
  await driver.wait(async () => /Sectioned generation · \d+ sections/u.test(await driver.findElement(By.css('body')).getText()), 10_000);
  await driver.findElement(By.xpath("//button[normalize-space()='Start range job']")).click();
  await driver.wait(async () => /active|planning/u.test(await driver.findElement(By.css('section[aria-labelledby="progress-heading"] [role="status"]')).getText()), 10_000);
  await driver.close();
  await driver.switchTo().window(currentHandle);
  currentPage = await pageInfoFor(driver, optionsHandle, currentHandle, currentTabId);
  assert.equal(currentPage.extraction.status, 'eligible');
  assert.equal(currentPage.extraction.workId, currentWorkId);
  stage = 'Active Range survives source-tab closure';
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  stage = 'Open active job from popup and return to Literotica';
  popupHandle = await openBackgroundPopup(driver);
  await driver.switchTo().window(popupHandle);
  const openJob = await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='Open job']")), 10_000);
  const beforeReopen = new Set(await driver.getAllWindowHandles());
  await openJob.click();
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeReopen.has(handle)), 10_000);
  activeRangeHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeReopen.has(handle));
  assert.ok(activeRangeHandle);
  await driver.switchTo().window(popupHandle);
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver);
  await driver.switchTo().window(popupHandle);
  await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='Open job']")), 10_000);
  assert.doesNotMatch(await driver.findElement(By.css('body')).getText(), /Open a supported story/u);
  await driver.close();
  await driver.switchTo().window(activeRangeHandle);
  await driver.wait(async () => (await driver.findElement(By.css('section[aria-labelledby="progress-heading"] [role="status"]')).getText()).toLowerCase().includes('completed'), 30_000);
  assert.ok(rangeGenerationRequests >= 4, 'Range did not exercise paginated sectioning plus output-limit recovery.');
  assert.equal(providerPageMarkerViolations, 0);
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  await driver.switchTo().newWindow('tab');
  currentHandle = await driver.getWindowHandle();
  await driver.get(`${currentBaseUrl}?page=2`);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  currentTabId = await tabIdForUrl(driver, currentBaseUrl);
  await driver.switchTo().window(currentHandle);
  await driver.wait(until.elementTextContains(await storyElement(driver), 'Range transformed submission passage'), 10_000);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Range transformed submission passage 1\b/u);
  const rangePaginationText = await driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? '');
  const rangeReadingPageCount = Number(rangePaginationText.match(/Page 2 of (\d+)/u)?.[1]);
  assert.ok(rangeReadingPageCount >= 2);
  await driver.get(`${currentBaseUrl}?page=4`);
  await waitForReader(driver);
  await driver.wait(until.elementTextContains(await storyElement(driver), 'Range transformed submission passage'), 10_000);
  assert.match(
    await driver.executeScript(() => document.querySelector('#canonshifter-indicator')?.shadowRoot?.textContent ?? ''),
    new RegExp(`Page ${rangeReadingPageCount} of ${rangeReadingPageCount}`, 'u')
  );
  assert.match(await (await storyElement(driver)).getText(), /Range transformed completion/u);

  stage = 'Unrecognized Literotica markup fails closed';
  await driver.switchTo().newWindow('tab');
  const missingIdentityHandle = await driver.getWindowHandle();
  await driver.get(missingIdentityBaseUrl);
  await driver.switchTo().window(optionsHandle);
  const missingIdentityTabId = await tabIdForUrl(driver, missingIdentityBaseUrl);
  const missingIdentityPage = await driver.wait(async () => {
    const page = await contentMessage(driver, missingIdentityTabId, { type: 'page-info' });
    return page?.extraction ? page : false;
  }, 10_000);
  assert.deepEqual(missingIdentityPage.extraction, { status: 'ineligible', reason: 'missing-stable-identity' });
  popupHandle = await openBackgroundPopup(driver, missingIdentityTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('body')).getText()
  ).includes('not eligible: missing-stable-identity'), 10_000);
  await driver.close();
  await driver.switchTo().window(missingIdentityHandle);
  assert.match(await (await storyElement(driver)).getText(), /Unsafe markup source remains untouched/u);
  await driver.close();

  await driver.switchTo().window(optionsHandle);
  await driver.switchTo().newWindow('tab');
  const invalidPaginationHandle = await driver.getWindowHandle();
  await driver.get(`${invalidPaginationBaseUrl}?page=3`);
  await driver.switchTo().window(optionsHandle);
  const invalidPaginationTabId = await tabIdForUrl(driver, invalidPaginationBaseUrl);
  const invalidPaginationPage = await driver.wait(async () => {
    const page = await contentMessage(driver, invalidPaginationTabId, { type: 'page-info' });
    return page?.extraction ? page : false;
  }, 10_000);
  assert.deepEqual(invalidPaginationPage.extraction, { status: 'ineligible', reason: 'complete-submission-unavailable' });
  await driver.switchTo().window(invalidPaginationHandle);
  assert.match(await (await storyElement(driver)).getText(), /Unsafe markup source remains untouched/u);
  await driver.close();

  stage = 'Rejected Current output restores Source and reports Failed';
  await driver.switchTo().window(optionsHandle);
  await driver.switchTo().newWindow('tab');
  const failureHandle = await driver.getWindowHandle();
  await driver.get(failureBaseUrl);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  const failureTabId = await tabIdForUrl(driver, failureBaseUrl);
  const failurePage = await contentMessage(driver, failureTabId, { type: 'page-info' });
  assert.equal(failurePage.extraction.workId, failureWorkId);
  assert.equal((await transformTab(driver, failureTabId, 'FAILURE_E2E expand the complete submission.')).ok, true);
  await driver.wait(async () => {
    const retained = await extensionMessage(driver, {
      type: 'get-generation-session',
      tabId: failureTabId,
      workId: failureWorkId
    });
    return retained?.session?.status === 'failed';
  }, 10_000);
  const restoredFailurePage = await contentMessage(driver, failureTabId, { type: 'page-info' });
  assert.equal(restoredFailurePage.state, 'Source');
  assert.equal(restoredFailurePage.displayHtml, null);
  await driver.switchTo().window(failureHandle);
  assert.match(await (await storyElement(driver)).getText(), /failureword1/u);
  assert.doesNotMatch(await (await storyElement(driver)).getText(), /Incomplete fragment/u);
  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver, failureTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('#instruction')).getAttribute('value')
  ) === 'FAILURE_E2E expand the complete submission.', 10_000);
  const failurePopupText = await driver.findElement(By.css('body')).getText();
  assert.match(failurePopupText, /\bFailed\b/u);
  assert.doesNotMatch(failurePopupText, /\bGenerating\b/u);
  assert.match(failurePopupText, /returned only 2 of 120 words/u);
  await driver.close();
  await driver.switchTo().window(optionsHandle);

  stage = 'Classic reader generation and restoration';
  await driver.switchTo().newWindow('tab');
  const classicHandle = await driver.getWindowHandle();
  await driver.get(classicBaseUrl);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  const classicTabId = await tabIdForUrl(driver, classicBaseUrl);
  let classicPage = await contentMessage(driver, classicTabId, { type: 'page-info' });
  assert.equal(classicPage.extraction.pageFamilyId, 'literotica-classic');
  assert.equal(classicPage.extraction.workId, classicWorkId);
  assert.equal(classicPage.extraction.reader.pageCount, 2);
  assert.match(classicPage.extraction.sourceText, /Classic page 1 source/u);
  assert.match(classicPage.extraction.sourceText, /Classic page 2 source/u);
  await driver.switchTo().window(optionsHandle);
  assert.equal((await transformTab(driver, classicTabId, 'CLASSIC_E2E preserve formatting.')).ok, true);
  await driver.switchTo().window(classicHandle);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Classic transformed opening.'),
    10_000
  );
  await driver.wait(async () => (
    await pageInfoFor(driver, optionsHandle, classicHandle, classicTabId)
  ).state === 'Transformed', 10_000);
  classicPage = await pageInfoFor(driver, optionsHandle, classicHandle, classicTabId);
  assert.equal(classicPage.state, 'Transformed');
  assert.ok(classicGenerationRequests >= 2);
  assert.match(await driver.findElement(By.css('.author-note')).getText(), /Classic fixture note/u);
  await driver.navigate().refresh();
  await waitForReader(driver);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Classic transformed opening.'),
    10_000
  );
  await driver.get(`${classicBaseUrl}?page=2`);
  await waitForReader(driver);
  await driver.wait(
    until.elementTextContains(await storyElement(driver), 'Classic transformed completion.'),
    10_000
  );
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'set-page-presentation',
    tabId: classicTabId,
    workId: classicWorkId,
    presentation: 'Source'
  });
  await driver.switchTo().window(classicHandle);
  assert.match(await (await storyElement(driver)).getText(), /Classic page 2 source/u);
  assert.equal((await driver.findElements(By.css('.aa_ht strong'))).length, 1);
  assert.equal((await driver.findElements(By.css('.aa_ht br'))).length, 1);

  stage = 'Quick review pause synchronizes the popup and an already-open Chapters workspace';
  await driver.switchTo().window(optionsHandle);
  await driver.switchTo().newWindow('tab');
  const reviewHandle = await driver.getWindowHandle();
  await driver.get(reviewBaseUrl);
  await waitForReader(driver);
  await driver.switchTo().window(optionsHandle);
  const reviewTabId = await tabIdForUrl(driver, reviewBaseUrl);
  const reviewPage = await contentMessage(driver, reviewTabId, { type: 'page-info' });
  assert.equal(reviewPage.extraction.workId, reviewWorkId);
  assert.equal((await transformTab(driver, reviewTabId, 'REVIEW_E2E polish both pages.')).ok, true);
  await driver.wait(async () => {
    const job = await extensionMessage(driver, { type: 'get-range-job', workId: reviewWorkId });
    return job?.status === 'active';
  }, 10_000);

  const beforeReviewWorkspace = new Set(await driver.getAllWindowHandles());
  assert.deepEqual(
    await extensionMessage(driver, { type: 'reopen-range-workspace', workId: reviewWorkId }),
    { ok: true }
  );
  await driver.wait(async () => (await driver.getAllWindowHandles()).some((handle) => !beforeReviewWorkspace.has(handle)), 10_000);
  const reviewWorkspaceHandle = (await driver.getAllWindowHandles()).find((handle) => !beforeReviewWorkspace.has(handle));
  assert.ok(reviewWorkspaceHandle);
  await driver.switchTo().window(reviewWorkspaceHandle);
  await driver.wait(async () => /active · Transforming/u.test(await driver.findElement(By.css('body')).getText()), 10_000);

  await driver.switchTo().window(optionsHandle);
  await driver.wait(async () => {
    const retained = await extensionMessage(driver, {
      type: 'get-generation-session', tabId: reviewTabId, workId: reviewWorkId
    });
    return retained?.session?.status === 'failed';
  }, 15_000);
  await driver.sleep(1_000);

  await driver.switchTo().window(reviewWorkspaceHandle);
  const reviewWorkspaceText = await driver.findElement(By.css('body')).getText();
  const reviewActionLabels = await Promise.all(
    (await driver.findElements(By.css('.review-actions button'))).map((button) => button.getText())
  );

  await driver.switchTo().window(optionsHandle);
  popupHandle = await openBackgroundPopup(driver, reviewTabId);
  await driver.switchTo().window(popupHandle);
  await driver.wait(async () => (
    await driver.findElement(By.css('#instruction')).getAttribute('value')
  ) === 'REVIEW_E2E polish both pages.', 10_000);
  const reviewPopupText = await driver.findElement(By.css('body')).getText();

  const reviewSynchronizationFailures = [];
  if (!/Chapter 1 needs review/u.test(reviewWorkspaceText)) {
    reviewSynchronizationFailures.push('Chapters remained active instead of showing the chapter Needs review panel.');
  }
  for (const label of ['Accept chapter anyway', 'Keep source and skip', 'Cancel remaining']) {
    if (!reviewActionLabels.includes(label)) reviewSynchronizationFailures.push(`Chapters did not expose “${label}”.`);
  }
  if (!reviewActionLabels.some((label) => /^Retry\b/u.test(label))) {
    reviewSynchronizationFailures.push('Chapters did not expose a Retry action.');
  }
  if (!/\bNeeds review\b/u.test(reviewPopupText)) {
    reviewSynchronizationFailures.push('The popup labeled the recoverable review pause as Failed instead of Needs review.');
  }
  if (!/Multi-chapter job · paused/u.test(reviewPopupText)) {
    reviewSynchronizationFailures.push('The popup did not converge on the retained paused Range job.');
  }

  await driver.close();
  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, {
    type: 'resolve-range-review', workId: reviewWorkId,
    chapterId: '7006', action: 'cancel'
  });
  await driver.switchTo().window(reviewWorkspaceHandle);
  await driver.close();
  await driver.switchTo().window(reviewHandle);
  await driver.close();
  await driver.switchTo().window(optionsHandle);
  assert.deepEqual(reviewSynchronizationFailures, [], 'Quick review state did not synchronize across public UI surfaces.');

  console.log('Firefox Literotica E2E: passed');
} catch (error) {
  console.error(`Firefox Literotica E2E: failed during ${stage}`, error);
  if (driver) {
    console.error('Firefox Literotica E2E: failure URL', await driver.getCurrentUrl().catch(() => 'unavailable'));
    console.error(
      'Firefox Literotica E2E: page text',
      await driver.findElement(By.css('body')).getText().catch(() => 'unavailable')
    );
  }
  process.exitCode = 1;
} finally {
  if (driver) {
    await withTimeout(driver.quit(), 5_000, 'close Firefox')
      .catch((error) => console.error('Firefox Literotica E2E: cleanup failed', error));
  }
  await close(server);
  clearInterval(keepAlive);
}

function currentFixture(page) {
  const prose = currentPageProse(page);
  const clientPages = JSON.stringify(Array.from({ length: 4 }, (_value, index) => currentPageProse(index + 1)));
  return `<!doctype html>
<html lang="en">
  <head><title>Current synthetic story</title><meta name="literotica:story-id" content="7001"></head>
  <body>
    <main>
      <h1>Current synthetic story</h1>
      <nav aria-label="Page navigation" data-pages-count="4">
        ${[1, 2, 3, 4].map((number) => `<a data-page="${number}" href="?page=${number}">${number}</a>`).join('')}
      </nav>
      <section data-author-note><h2>Author’s Note</h2><p>Fixture note remains visible.</p></section>
      <div data-story-body><div>${prose}</div><button type="button" aria-label="Report"><span>REPORT</span></button></div>
      <script>
        window.__fixture = { workData: { id: 7001 }, meta: { pages_count: 4 } };
        const pages = ${clientPages};
        document.querySelectorAll('nav[aria-label="Page navigation"] a').forEach((link) => {
          link.addEventListener('click', (event) => {
            event.preventDefault();
            const nextPage = Number(link.dataset.page);
            history.pushState({ page: nextPage }, '', '?page=' + nextPage);
            const story = document.querySelector('[data-story-body] > div:not(#canonshifter-status-row)');
            if (story) story.innerHTML = pages[nextPage - 1];
          });
        });
      </script>
    </main>
  </body>
</html>`;
}

function currentPageProse(page) {
  return Array.from({ length: 40 }, (_value, index) => page === 2 && index === 0
    ? '<div>Current page <span class="site-emphasis" data-inline-selection-fixture>2 source passage 1</span> preserves deliberate chronology dialogue formatting and unique pagination evidence.</div>'
    : `<p>Current page ${page} source passage ${index + 1} preserves deliberate chronology dialogue formatting and unique pagination evidence.</p>`
  ).join('');
}

function failureFixture() {
  const story = Array.from({ length: 120 }, (_, index) => `failureword${index + 1}`).join(' ');
  return `<!doctype html>
<html lang="en">
  <head><title>Failure synthetic story</title><meta name="literotica:story-id" content="7002"></head>
  <body>
    <main>
      <h1>Failure synthetic story</h1>
      <div data-pages-count="1"></div>
      <div data-story-body><div><p>${story}</p></div></div>
      <script>window.__fixture = { workData: { id: 7002 }, meta: { pages_count: 1 } };</script>
    </main>
  </body>
</html>`;
}

function virtualPagingFixture(page) {
  const prose = virtualPagingPageProse(page);
  const clientPages = JSON.stringify(Array.from({ length: 2 }, (_value, index) => virtualPagingPageProse(index + 1)));
  return `<!doctype html>
<html lang="en">
  <head><title>Virtual paging synthetic story</title><meta name="literotica:story-id" content="7003"></head>
  <body>
    <main>
      <h1>Virtual paging synthetic story</h1>
      <nav aria-label="Page navigation" data-pages-count="2">
        ${[1, 2].map((number) => `<a data-page="${number}" href="?page=${number}">${number}</a>`).join('')}
      </nav>
      <div data-story-body><div>${prose}</div></div>
      <script>
        window.__fixture = { workData: { id: 7003 }, meta: { pages_count: 2 } };
        const pages = ${clientPages};
        document.querySelectorAll('nav[aria-label="Page navigation"] a').forEach((link) => {
          link.addEventListener('click', (event) => {
            event.preventDefault();
            const nextPage = Number(link.dataset.page);
            history.pushState({ page: nextPage }, '', '?page=' + nextPage);
            const story = document.querySelector('[data-story-body] > div:not(#canonshifter-status-row)');
            if (story) story.innerHTML = pages[nextPage - 1];
          });
        });
      </script>
    </main>
  </body>
</html>`;
}

function virtualPagingPageProse(page) {
  return Array.from({ length: 40 }, (_value, index) =>
    `<p>Virtual source page ${page} passage ${index + 1} preserves deliberate chronology dialogue formatting and unique native pagination evidence.</p>`
  ).join('');
}

function reviewFixture(page) {
  return `<!doctype html>
<html lang="en">
  <head><title>Review synthetic story</title><meta name="literotica:story-id" content="7006"></head>
  <body>
    <main>
      <h1>Review synthetic story</h1>
      <nav aria-label="Page navigation" data-pages-count="2">
        ${[1, 2].map((number) => `<a data-page="${number}" href="?page=${number}">${number}</a>`).join('')}
      </nav>
      <div data-story-body><div>${reviewPageProse(page)}</div></div>
      <script>window.__fixture = { workData: { id: 7006 }, meta: { pages_count: 2 } };</script>
    </main>
  </body>
</html>`;
}

function reviewPageProse(page) {
  return Array.from({ length: 40 }, (_value, index) =>
    `<p>Review page ${page} source passage ${index + 1} preserves its distinct chronology and formatting evidence.</p>`
  ).join('');
}

function unsafeMarkupFixture({ identity, pageCount }) {
  return `<!doctype html>
<html lang="en">
  <head><title>Unrecognized markup fixture</title>${identity ? '<meta name="literotica:story-id" content="7005">' : ''}</head>
  <body>
    <main>
      <h1>Unrecognized markup fixture</h1>
      <nav aria-label="Page navigation" data-pages-count="${pageCount}">
        ${Array.from({ length: pageCount }, (_value, index) => `<a href="?page=${index + 1}">${index + 1}</a>`).join('')}
      </nav>
      <div data-story-body><div><p>Unsafe markup source remains untouched.</p></div></div>
      ${identity ? `<script>window.__fixture = { workData: { id: 7005 }, meta: { pages_count: ${pageCount} } };</script>` : ''}
    </main>
  </body>
</html>`;
}

function classicFixture(page) {
  return `<!doctype html>
<html lang="en">
  <head><title>Classic synthetic story</title><meta name="literotica:story-id" content="8001"></head>
  <body>
    <h1>Classic synthetic story</h1>
    <div class="author-note"><h2>Author’s Note</h2><p>Classic fixture note.</p></div>
    <div class="aa_ht"><p><strong>Classic page ${page} source</strong><br>with a deliberate line break.</p></div>
    <div data-pages-count="2"></div>
    <script>window.__fixture = { workData: { id: 8001 }, meta: { pages_count: 2 } };</script>
  </body>
</html>`;
}

function transformCurrentSection(story) {
  return story.replace(/Current page (\d+) source passage (\d+)/gu, (_match, pageValue, passageValue) => {
    const page = Number(pageValue);
    const passage = Number(passageValue);
    const ordinal = (page - 1) * 40 + passage;
    const opening = ordinal === 1 ? 'Literotica transformed opening. ' : '';
    const completion = ordinal === 160 ? ' Literotica transformed completion.' : '';
    return `${opening}Transformed submission passage ${ordinal}${completion}`;
  });
}

function transformClassicSection(story) {
  return story
    .replace('Classic page 1 source', 'Classic transformed opening.')
    .replace('Classic page 2 source', 'Classic transformed completion.');
}

function transformVirtualPagingSection(story) {
  return story.replace(
    /Virtual source page (\d+) passage (\d+) preserves deliberate chronology dialogue formatting and unique native pagination evidence\./gu,
    (_match, pageValue, passageValue) => {
      const ordinal = (Number(pageValue) - 1) * 40 + Number(passageValue);
      return `Virtual transformed passage ${ordinal} expands the requested scene with deliberate chronology, preserved dialogue, richer sensory detail, character reactions, transitional action, and sustained narrative continuity.`;
    }
  );
}

function transformReviewSection(story) {
  return story.replace(
    /Review page (\d+) source passage (\d+)/gu,
    'Review transformed page $1 passage $2'
  );
}

function transformRangeSection(story) {
  return story
    .replaceAll('Literotica transformed opening.', 'Range transformed opening.')
    .replaceAll('Literotica transformed completion.', 'Range transformed completion.')
    .replace(/Transformed submission passage (\d+)/gu, 'Range transformed submission passage $1');
}

function respondJson(response, content) {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
}

function respondStream(response, content, { finishReason = 'stop' } = {}) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive'
  });
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  response.write(`data: ${JSON.stringify({ choices: [{ finish_reason: finishReason }] })}\n\n`);
  response.end('data: [DONE]\n\n');
}

function listen(target) {
  return new Promise((resolveListen, reject) => {
    target.once('error', reject);
    target.listen(0, '127.0.0.1', () => {
      target.off('error', reject);
      resolveListen(target.address().port);
    });
  });
}

function close(target) {
  return new Promise((resolveClose, reject) => target.close((error) => (
    error ? reject(error) : resolveClose()
  )));
}

async function openInstalledOptions(target) {
  try {
    await switchToWindowWithUrl(target, optionsUrl, 3_000);
    return;
  } catch {
    // Temporary add-on installation may leave Firefox focused on Add-ons Manager.
  }
  for (const handle of await target.getAllWindowHandles()) {
    await target.switchTo().window(handle);
    if ((await target.getCurrentUrl()).startsWith('about:addons')) {
      await target.findElement(By.xpath("//button[normalize-space()='Preferences']")).click();
      await switchToWindowWithUrl(target, optionsUrl, 10_000);
      return;
    }
  }
  throw new Error('Firefox did not open CanonShifter options.');
}

async function switchToWindowWithUrl(target, url, timeout) {
  await target.wait(async () => {
    for (const handle of await target.getAllWindowHandles()) {
      await target.switchTo().window(handle);
      if (await target.getCurrentUrl() === url) return true;
    }
    return false;
  }, timeout);
}

async function grantOriginsFromClick(target, origins) {
  const alreadyGranted = await target.executeAsyncScript((requestedOrigins, done) => {
    browser.permissions.contains({ origins: requestedOrigins }).then(done).catch(() => done(false));
  }, origins);
  if (alreadyGranted) return;
  await target.executeScript((requestedOrigins) => {
    const button = document.createElement('button');
    button.id = 'canonshifter-literotica-e2e-permission';
    button.addEventListener('click', async () => {
      try {
        button.dataset.granted = String(await browser.permissions.request({ origins: requestedOrigins }));
      } catch (error) {
        button.dataset.error = error instanceof Error ? error.message : String(error);
      }
    });
    document.body.append(button);
  }, origins);
  const button = await target.findElement(By.css('#canonshifter-literotica-e2e-permission'));
  await button.click();
  await target.wait(async () => {
    const error = await button.getAttribute('data-error');
    if (error) throw new Error(error);
    return await button.getAttribute('data-granted') === 'true';
  }, 10_000);
  await target.executeScript((element) => element.remove(), button);
}

async function extensionMessage(target, message) {
  return target.executeAsyncScript((runtimeMessage, done) => {
    browser.runtime.sendMessage(runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, message);
}

async function contentMessage(target, tabId, message) {
  return target.executeAsyncScript((targetTabId, runtimeMessage, done) => {
    browser.tabs.sendMessage(targetTabId, runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, tabId, message);
}

async function tabIdForUrl(target, url) {
  return target.executeAsyncScript((prefix, done) => {
    browser.tabs.query({}).then((tabs) => {
      done(tabs.find((tab) => tab.url?.startsWith(prefix))?.id);
    }).catch((error) => done({ error: error.message }));
  }, url);
}

async function transformTab(target, tabId, instruction) {
  const page = await contentMessage(target, tabId, { type: 'page-info' });
  return extensionMessage(target, {
    type: 'transform',
    tabId,
    extraction: page.extraction,
    instruction,
    baselineState: page.state === 'Transformed' || page.state === 'Unsaved' ? page.state : 'Source',
    baselineHtml: page.displayHtml
  });
}

async function pageInfoFor(target, extensionHandle, readerHandle, tabId) {
  await target.switchTo().window(extensionHandle);
  const page = await contentMessage(target, tabId, { type: 'page-info' });
  await target.switchTo().window(readerHandle);
  return page;
}

async function openBackgroundPopup(target, readerTabId) {
  const existing = new Set(await target.getAllWindowHandles());
  await target.executeAsyncScript((tabId, url, done) => {
    (typeof tabId === 'number' ? browser.tabs.update(tabId, { active: true }) : Promise.resolve())
      .then(() => browser.tabs.create({ url, active: false }))
      .then(() => done(true))
      .catch((error) => done({ error: error.message }));
  }, readerTabId, popupUrl);
  await target.wait(async () => (
    await target.getAllWindowHandles()
  ).some((handle) => !existing.has(handle)), 10_000);
  const created = (await target.getAllWindowHandles()).find((handle) => !existing.has(handle));
  if (!created) throw new Error('Popup tab did not open.');
  return created;
}

async function waitForReader(target) {
  await target.wait(until.elementLocated(By.css('#canonshifter-indicator')), 15_000);
}

async function storyElement(target) {
  return target.findElement(By.css('[data-story-body] > div, [data-story-body], .aa_ht'));
}

function withTimeout(promise, milliseconds, label) {
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error(`Timed out to ${label}.`)), milliseconds);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeout));
}
