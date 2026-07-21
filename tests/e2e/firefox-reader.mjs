import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Builder, By, until } from 'selenium-webdriver';
import firefox, { ServiceBuilder } from 'selenium-webdriver/firefox.js';

const extensionId = 'canonshifter@example.invalid';
const extensionUuid = '01234567-89ab-cdef-0123-456789abcdef';
const extensionUrl = `moz-extension://${extensionUuid}/options.html`;
const extensionArchive = resolve('.output/canonshifter-0.1.0-firefox.zip');
const axeSource = await readFile('node_modules/axe-core/axe.min.js', 'utf8');

console.log('Firefox reader E2E: starting local fixture');
const server = createServer((request, response) => {
  if (request.url === '/works/12345') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><head><title>Fixture work</title></head><body><main><h1>Fixture work</h1><div id="workskin"><div id="chapters"><div class="chapter"><div class="preface"><div class="notes">Author note</div></div><div class="userstuff" role="article"><p>Source sentence.</p><img src="/map.png" alt="Map"><p>Source ending.</p></div><div class="notes end">Ending note</div></div></div></div></main></body></html>`);
    return;
  }
  if (request.url === '/api/v1/chat/completions' && request.method === 'POST') {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const parsed = JSON.parse(body);
      const content = parsed.max_tokens === 1
        ? 'OK'
        : '<p onclick="steal()">Transformed sentence.</p><script>steal()</script><svg><script>steal()</script></svg>[[IMAGE:0]]<p>Transformed ending.</p>';
      if (parsed.stream) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<p onclick="steal()">Transformed sentence.</p>' } }] })}\n\n`);
        setTimeout(() => {
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<script>steal()</script><svg><script>steal()</script></svg>[[IMAGE:0]]<p>Transformed ending.</p>' } }] })}\n\n`);
          response.end('data: [DONE]\n\n');
        }, 1_500);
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
const providerUrl = `http://127.0.0.1:${port}/api/v1`;
const options = new firefox.Options()
  .addArguments('-headless')
  .setPreference('extensions.webextensions.uuids', JSON.stringify({ [extensionId]: extensionUuid }))
  .setPreference('xpinstall.signatures.required', false);
if (process.env.FIREFOX_BINARY) options.setBinary(process.env.FIREFOX_BINARY);
let driver;
const keepAlive = setInterval(() => undefined, 1_000);

try {
  const builder = new Builder().forBrowser('firefox').setFirefoxOptions(options);
  if (process.env.GECKODRIVER_PATH) builder.setFirefoxService(new ServiceBuilder(process.env.GECKODRIVER_PATH));
  driver = await builder.build();
  await driver.installAddon(extensionArchive, true);
  await driver.manage().setTimeouts({ implicit: 2_000, pageLoad: 10_000, script: 10_000 });
  const browserVersion = (await driver.getCapabilities()).getBrowserVersion();
  assert.ok(Number.parseInt(browserVersion, 10) >= 140, `Firefox 140+ is required; got ${browserVersion}.`);
  console.log(`Firefox reader E2E: browser started (${browserVersion})`);
  await withTimeout(driver.get('about:blank'), 5_000, 'open a control page');
  await withTimeout(driver.get(extensionUrl), 5_000, 'open extension options');
  await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='I understand']")), 10_000).click();
  const baseUrlInput = await driver.findElement(By.css('input[type="url"]'));
  await baseUrlInput.clear();
  await baseUrlInput.sendKeys(providerUrl);
  await driver.findElement(By.css('input[list="models"]')).sendKeys('fixture-model');
  await driver.findElement(By.xpath("//button[normalize-space()='Test connection and save']")).click();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('[role="status"]')), 'Provider verified'), 10_000);
  await assertAccessible(driver, 'options page');

  const optionsHandle = await driver.getWindowHandle();
  await driver.switchTo().newWindow('tab');
  const readerHandle = await driver.getWindowHandle();
  await driver.get(fixtureUrl);
  await driver.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
  await assertAccessible(driver, 'reader page');

  await driver.switchTo().window(optionsHandle);
  const transformResult = await transformReader(driver, fixtureUrl);
  assert.equal(transformResult.ok, true, `Transformation failed: ${JSON.stringify(transformResult)}`);

  await driver.switchTo().window(readerHandle);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);
  assert.equal((await driver.findElement(By.css('#chapters .userstuff')).getText()).includes('Transformed ending.'), false, 'Expected to observe partial streamed text before completion.');
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed ending.'), 10_000);
  assert.equal(await driver.findElement(By.css('#chapters .userstuff img')).getAttribute('alt'), 'Map');
  assert.equal((await driver.findElements(By.css('#chapters .userstuff script, #chapters .userstuff svg, #chapters .userstuff [onclick]'))).length, 0);
  assert.equal((await driver.findElement(By.css('#chapters .userstuff')).getText()).includes('steal()'), false);

  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Transformed sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await sendToReader(driver, fixtureUrl, { type: 'restore-source' });
  await driver.switchTo().window(readerHandle);
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);

  await driver.switchTo().window(optionsHandle);
  await extensionMessage(driver, { type: 'set-paused', paused: true });
  await driver.switchTo().window(readerHandle);
  await driver.navigate().refresh();
  await driver.wait(until.elementTextContains(driver.findElement(By.css('#chapters .userstuff')), 'Source sentence.'), 10_000);
  console.log('Firefox reader E2E: passed');
} catch (error) {
  console.error('Firefox reader E2E: failed', error);
  if (driver) {
    console.error('Firefox reader E2E: failure URL', await driver.getCurrentUrl().catch(() => 'unavailable'));
    const statuses = await driver.findElements(By.css('[role="status"]')).catch(() => []);
    console.error('Firefox reader E2E: status text', await Promise.all(statuses.map((status) => status.getText())).catch(() => []));
  }
  process.exitCode = 1;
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
    browser.runtime.sendMessage(runtimeMessage).then(done).catch((error) => done({ error: error.message }));
  }, message);
}

async function sendToReader(driver, fixtureUrl, message) {
  return driver.executeAsyncScript((url, runtimeMessage, done) => {
    browser.tabs.query({}).then((tabs) => tabs.find((tab) => tab.url === url))
      .then((tab) => browser.tabs.sendMessage(tab.id, runtimeMessage)).then(done).catch((error) => done({ error: error.message }));
  }, fixtureUrl, message);
}

async function transformReader(driver, fixtureUrl) {
  return driver.executeAsyncScript((url, done) => {
    browser.tabs.query({}).then((tabs) => tabs.find((tab) => tab.url === url)).then((tab) => browser.tabs.sendMessage(tab.id, { type: 'page-info' })
      .then((page) => browser.runtime.sendMessage({
        type: 'transform', tabId: tab.id, extraction: page.extraction, instruction: 'Rewrite the story.',
        baselineState: page.state === 'Transformed' || page.state === 'Unsaved' ? page.state : 'Source',
        baselineHtml: page.displayHtml
      })))
      .then(done)
      .catch((error) => done({ error: error.message }));
  }, fixtureUrl);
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
