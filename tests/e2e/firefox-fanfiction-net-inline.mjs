import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { Builder, By, until } from 'selenium-webdriver';
import firefox, { ServiceBuilder } from 'selenium-webdriver/firefox.js';

const extensionId = 'canonshifter@example.invalid';
const extensionUuid = '01234567-89ab-cdef-0123-456789abcdef';
const optionsUrl = `moz-extension://${extensionUuid}/options.html`;
const extensionArchive = resolve(process.env.CANONSHIFTER_EXTENSION_ARCHIVE ?? '.output/e2e/canonshifter-0.1.0-firefox.zip');

const server = createServer((request, response) => {
  const mobile = request.url?.startsWith('/fanfiction-net-mobile/s/9002/1/');
  const desktop = request.url?.startsWith('/fanfiction-net-desktop/s/9001/1/');
  if (!mobile && !desktop) {
    response.writeHead(404).end();
    return;
  }
  const workId = mobile ? '9002' : '9001';
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(`<!doctype html><html lang="en"><head><title>FanFiction fixture</title>
    <style>.nocopy { user-select: none !important; -webkit-user-select: none !important; }</style>
    </head><body>
    <div id="pre_story_links"><a>Books</a></div>
    <div id="profile_top"><b class="xcontrast_txt">Selection fixture</b><a href="/u/42/Fixture">Fixture Author</a>
      <span class="xgray">Rated: Fiction T - English - Adventure - Chapters: 1 - Words: 20 - Status: Complete - id: ${workId}</span>
    </div>
    <div id="content_wrapper_inner"><div id="story">
      <div id="storytextp" class="storytextp"><div id="storytext" class="storytext xcontrast_txt nocopy">
        <p>Morning light crossed the quiet room.</p>
        <p>Nothing had changed, though everything felt different.</p>
      </div></div>
    </div></div></body></html>`);
});

const port = await listen(server);
const fixtures = [
  {
    family: 'fanfiction-net-desktop',
    url: `http://127.0.0.1:${port}/fanfiction-net-desktop/s/9001/1/Selection-Fixture`
  },
  {
    family: 'fanfiction-net-mobile',
    url: `http://127.0.0.1:${port}/fanfiction-net-mobile/s/9002/1/Selection-Fixture`
  }
];
const options = new firefox.Options()
  .addArguments('-headless')
  .setPreference('extensions.webextensions.uuids', JSON.stringify({ [extensionId]: extensionUuid }))
  .setPreference('xpinstall.signatures.required', false);
if (process.env.FIREFOX_BINARY) options.setBinary(process.env.FIREFOX_BINARY);
let driver;
let stage = 'startup';

try {
  const builder = new Builder().forBrowser('firefox').setFirefoxOptions(options);
  const service = process.env.GECKODRIVER_PATH
    ? new ServiceBuilder(process.env.GECKODRIVER_PATH)
    : new ServiceBuilder();
  builder.setFirefoxService(service.addArguments('--allow-system-access'));
  driver = await builder.build();
  await driver.installAddon(extensionArchive, process.env.CANONSHIFTER_REQUIRE_FIREFOX_140_ESR !== '1');
  await driver.manage().setTimeouts({ implicit: 1_000, pageLoad: 10_000, script: 10_000 });
  const browserVersion = (await driver.getCapabilities()).getBrowserVersion();
  assert.ok(Number.parseInt(browserVersion, 10) >= 140, `Firefox 140+ is required; got ${browserVersion}.`);

  await openInstalledOptions(driver);
  stage = 'onboarding acknowledgement';
  const understand = await driver.wait(until.elementLocated(By.xpath("//button[normalize-space()='I understand']")), 10_000);
  await understand.click();
  stage = 'FanFiction.net fixture permissions';
  await grantOriginsFromClick(driver, [
    'http://127.0.0.1/*',
    'https://www.fanfiction.net/*',
    'https://m.fanfiction.net/*'
  ]);
  for (const fixture of fixtures) {
    assert.deepEqual(
      await extensionMessage(driver, {
        type: 'enable-source-access',
        sourceId: 'fanfiction-net',
        pageFamilyId: fixture.family
      }),
      { granted: true, enabled: true }
    );
  }
  const optionsHandle = await driver.getWindowHandle();

  for (const fixture of fixtures) {
    stage = `${fixture.family} inline selection`;
    await driver.switchTo().newWindow('tab');
    const readerHandle = await driver.getWindowHandle();
    await driver.get(fixture.url);
    await driver.wait(until.elementLocated(By.css('#canonshifter-indicator')), 10_000);
    assert.equal(await driver.executeScript(() => {
      const story = document.querySelector('#storytext');
      return story ? getComputedStyle(story).userSelect : 'missing';
    }), 'text');
    await driver.executeScript(() => {
      const paragraphs = document.querySelectorAll('#storytext p');
      const first = paragraphs[0]?.firstChild;
      const second = paragraphs[1]?.firstChild;
      if (!first || !second) throw new Error('FanFiction.net fixture paragraphs are missing.');
      const range = document.createRange();
      range.setStart(first, first.textContent.indexOf('light'));
      range.setEnd(second, second.textContent.indexOf('different') + 'different'.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });

    await driver.switchTo().window(optionsHandle);
    const tabId = await tabIdForUrl(driver, fixture.url);
    assert.ok(Number.isInteger(tabId), `${fixture.family} reader tab was not found.`);
    const page = await contentMessage(driver, tabId, { type: 'page-info' });
    assert.equal(page.extraction.status, 'eligible', JSON.stringify(page));
    assert.equal(page.extraction.pageFamilyId, fixture.family);
    const inline = await contentMessage(driver, tabId, { type: 'get-inline-selection' });
    assert.equal(inline.status, 'eligible', JSON.stringify(inline));
    assert.equal(inline.target.selectedText.replace(/\s+/gu, ' ').trim(),
      'light crossed the quiet room. Nothing had changed, though everything felt different');

    await driver.switchTo().window(readerHandle);
    await driver.close();
    await driver.switchTo().window(optionsHandle);
  }

  console.log('Firefox FanFiction.net Inline E2E passed for desktop and mobile page families.');
} catch (error) {
  console.error(`Firefox FanFiction.net Inline E2E failed during ${stage}.`);
  throw error;
} finally {
  if (driver) await driver.quit();
  await new Promise((resolveClose) => server.close(resolveClose));
}

function listen(target) {
  return new Promise((resolveListen, reject) => {
    target.once('error', reject);
    target.listen(0, '127.0.0.1', () => resolveListen(target.address().port));
  });
}

async function openInstalledOptions(target) {
  await target.wait(async () => {
    for (const handle of await target.getAllWindowHandles()) {
      await target.switchTo().window(handle);
      if (await target.getCurrentUrl() === optionsUrl) return true;
    }
    return false;
  }, 10_000);
}

async function grantOriginsFromClick(target, origins) {
  const alreadyGranted = await target.executeAsyncScript((requestedOrigins, done) => {
    browser.permissions.contains({ origins: requestedOrigins }).then(done).catch(() => done(false));
  }, origins);
  if (alreadyGranted) return;
  await target.executeScript((requestedOrigins) => {
    const button = document.createElement('button');
    button.id = 'canonshifter-fanfiction-e2e-permission';
    button.addEventListener('click', async () => {
      try {
        button.dataset.granted = String(await browser.permissions.request({ origins: requestedOrigins }));
      } catch (error) {
        button.dataset.error = error instanceof Error ? error.message : String(error);
      }
    });
    document.body.append(button);
  }, origins);
  const button = await target.findElement(By.css('#canonshifter-fanfiction-e2e-permission'));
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
