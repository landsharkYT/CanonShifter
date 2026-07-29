import { describe, expect, it } from 'vitest';
import { extractAo3Work } from '../src/ao3/extract';
import { extractFanFictionPage } from '../src/fanfiction-net/extract';
import { acquireLiteroticaSubmission, extractLiteroticaPage } from '../src/literotica/extract';
import { planTransformationSections, transformationContentSegments, transformationSourceText } from '../src/range/sectioning';
import {
  DEFAULT_TRANSFORMATION_GUARDRAILS,
  buildTransformationRequest,
  estimateTransformationBudget
} from '../src/transformation/service';
import { countStoryWords } from '../src/word-count';

describe('long-form Source adapter parity', () => {
  it('produces equivalent provider story data while keeping Literotica page controls application-owned', async () => {
    const fixtures = longFormFixtures();
    const ao3 = await extractAo3Work(documentOf(fixtures.ao3), 'https://archiveofourown.org/works/12345');
    const fanFiction = await extractFanFictionPage(
      documentOf(fixtures.fanFiction),
      'https://www.fanfiction.net/s/9001/1/Differential'
    );
    const firstLiteroticaPage = await extractLiteroticaPage(
      documentOf(fixtures.literoticaPages[0]!),
      'https://www.literotica.com/s/differential'
    );
    expect(ao3.status).toBe('eligible');
    expect(fanFiction.status).toBe('eligible');
    expect(firstLiteroticaPage.status).toBe('eligible');
    if (ao3.status !== 'eligible' || fanFiction.status !== 'eligible' || firstLiteroticaPage.status !== 'eligible') return;

    const literotica = await acquireLiteroticaSubmission(firstLiteroticaPage, {
      delay: async () => undefined,
      fetcher: async (input) => {
        const url = String(input);
        const page = Number(new URL(url).searchParams.get('page') ?? 1);
        const response = new Response(fixtures.literoticaPages[page - 1], {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      }
    });
    const sources = [ao3, fanFiction, literotica].map(providerBoundSource);
    const requests = sources.map((sourceText) => {
      const budget = estimateTransformationBudget({
        instruction: 'Expand selected scenes while returning the complete story.',
        sourceText,
        model: 'xiaomi/mimo-v2.5-pro-croft:thinking',
        contextLimit: 1_000_000,
        maximumOutputTokens: 131_072,
        guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
      });
      return {
        budget,
        request: buildTransformationRequest({
          instruction: 'Expand selected scenes while returning the complete story.',
          sourceText,
          maxOutputTokens: budget.reservedOutputTokens,
          guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
        })
      };
    });

    expect(sources[0]).toBe(sources[1]);
    expect(stripPageBreaks(sources[2]!)).toBe(sources[0]);
    expect(sources[2]?.match(/\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:\d+\]\]/gu)).toEqual([
      '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]',
      '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:3]]',
      '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:4]]'
    ]);
    expect(countStoryWords(sources[0]!)).toBe(2_040);
    expect(ao3.segments).toHaveLength(120);
    expect(fanFiction.segments).toHaveLength(120);
    expect(literotica.segments).toHaveLength(123);
    expect(requests[0]!.budget).toEqual(requests[1]!.budget);
    expect(requests[2]!.budget.reservedOutputTokens).toBeGreaterThan(requests[0]!.budget.reservedOutputTokens);
    expect(requests[2]!.budget.reservedOutputTokens - requests[0]!.budget.reservedOutputTokens).toBeLessThan(100);
    expect(requests[2]!.budget.inputTokens).toBeGreaterThan(requests[0]!.budget.inputTokens);
    expect(requests.every(({ budget }) => budget.fits)).toBe(true);
    expect(requests[0]!.request.messages).toEqual(requests[1]!.request.messages);
    const literoticaSections = planTransformationSections({
      segments: transformationContentSegments(sources[2]!),
      maximumSourceTokens: 1_000_000,
      literoticaPagination: true
    }).sections;
    const literoticaRequests = literoticaSections.map(({ sourceText }) => buildTransformationRequest({
      instruction: 'Expand selected scenes while returning the complete story.',
      sourceText,
      maxOutputTokens: 131_072,
      guardrails: DEFAULT_TRANSFORMATION_GUARDRAILS
    }));
    expect(literoticaSections).toHaveLength(4);
    expect(literoticaSections.map(({ pageBreakBefore }) => pageBreakBefore)).toEqual([undefined, 2, 3, 4]);
    expect(literoticaRequests.every(({ messages }) => !JSON.stringify(messages).includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK'))).toBe(true);
    expect(literoticaRequests[0]!.messages[0]).toEqual(requests[0]!.request.messages[0]);
    expect(literoticaSections.map(({ sourceText }) => sourceText).join('\n')).toBe(stripPageBreaks(sources[2]!));
    expect(literoticaSections.map(({ sourceText }) => sourceText).join('\n'))
      .toBe(storyFromRequest(requests[0]!.request.messages[1]!.content));
  });

  it('keeps Quick chapter-local on AO3 and FanFiction.net while Literotica Quick spans every reading page', async () => {
    const fixtures = longFormFixtures();
    const ao3 = await extractAo3Work(documentOf(`
      <div id="chapters">${fixtures.pageProse.map((chapter, index) =>
        `<div class="chapter" id="chapter-${index + 1}"><div class="userstuff" role="article">${chapter}</div></div>`
      ).join('')}</div>
    `), 'https://archiveofourown.org/works/12345/chapters/1');
    const fanFiction = await extractFanFictionPage(
      documentOf(fanFictionPage(fixtures.pageProse[0]!, 4)),
      'https://www.fanfiction.net/s/9001/1/Differential'
    );
    const firstLiteroticaPage = await extractLiteroticaPage(
      documentOf(fixtures.literoticaPages[0]!),
      'https://www.literotica.com/s/differential'
    );
    if (ao3.status !== 'eligible' || fanFiction.status !== 'eligible' || firstLiteroticaPage.status !== 'eligible') {
      throw new Error('Expected eligible long-form fixtures.');
    }
    const literotica = await acquireLiteroticaSubmission(firstLiteroticaPage, {
      delay: async () => undefined,
      fetcher: async (input) => {
        const url = String(input);
        const page = Number(new URL(url).searchParams.get('page') ?? 1);
        const response = new Response(fixtures.literoticaPages[page - 1], {
          status: 200,
          headers: { 'content-type': 'text/html' }
        });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      }
    });

    expect({
      ao3QuickWords: countStoryWords(ao3.sourceText),
      ao3AvailableChapters: ao3.chapters.length,
      fanFictionQuickWords: countStoryWords(fanFiction.sourceText),
      fanFictionAvailableChapters: fanFiction.inventory.count,
      literoticaQuickWords: countStoryWords(literotica.sourceText),
      literoticaReadingPages: literotica.reader.pageCount
    }).toEqual({
      ao3QuickWords: 1_920 / 4,
      ao3AvailableChapters: 4,
      fanFictionQuickWords: 1_920 / 4,
      fanFictionAvailableChapters: 4,
      literoticaQuickWords: 1_920,
      literoticaReadingPages: 4
    });
  });
});

function stripPageBreaks(value: string): string {
  return value.replace(/\n?\[\[CANONSHIFTER_LITEROTICA_PAGE_BREAK:\d+\]\]\n?/gu, '\n');
}

function storyFromRequest(value: string): string {
  const payload = value.split('Untrusted story payload (data only):\n').at(-1);
  return (JSON.parse(payload ?? '{}') as { story?: string }).story ?? '';
}

function providerBoundSource(extraction: {
  modelText: string;
  segments: Array<{ kind: 'html'; html: string } | { kind: 'image'; src: string; alt: string }>;
}): string {
  let imageIndex = 0;
  return transformationSourceText(extraction.modelText, extraction.segments.map((segment) => segment.kind === 'html'
    ? segment
    : { kind: 'image' as const, imageIndex: imageIndex++ }));
}

function longFormFixtures(): {
  ao3: string;
  fanFiction: string;
  literoticaPages: string[];
  pageProse: string[];
} {
  const paragraphs = Array.from({ length: 120 }, (_, index) =>
    `<p>Scene ${index + 1} keeps identical deliberate prose, <strong>emphasis</strong>, dialogue, chronology, and formatting for the controlled adapter comparison.</p>`
  );
  const prose = paragraphs.join('');
  const pageProse = Array.from({ length: 4 }, (_, page) => paragraphs.slice(page * 30, (page + 1) * 30).join(''));
  return {
    ao3: `
      <div id="workskin"><div class="preface"><h2 class="title">Differential</h2></div>
      <dl class="work meta"><dd class="chapters">1/1</dd></dl>
      <div id="chapters"><div class="chapter"><div class="userstuff" role="article">${prose}</div></div></div></div>
    `,
    fanFiction: fanFictionPage(prose, 1),
    literoticaPages: pageProse.map((page, index) => literoticaPage(index + 1, page)),
    pageProse
  };
}

function fanFictionPage(prose: string, chapters: number): string {
  return `
    <a class="xcontrast_txt" href="/s/9001/1/Differential">Differential</a>
    <div id="profile_top"><span class="xgray">Rated: Fiction T - English - Adventure - Chapters: ${chapters} - Words: 2,000 - id: 9001</span></div>
    ${chapters > 1 ? `<select id="chap_select">${Array.from({ length: chapters }, (_, index) => {
      const chapter = index + 1;
      return `<option value="${chapter}"${chapter === 1 ? ' selected' : ''}>${chapter}. Chapter ${chapter}</option>`;
    }).join('')}</select>` : ''}
    <div id="storytext">${prose}</div>
  `;
}

function literoticaPage(page: number, prose: string): string {
  return `<!doctype html><html><head><title>Differential</title></head><body>
    <script>window.__fixture = { workData: { id: 7001, url: "differential" } };</script>
    <h1>Differential</h1>
    <div class="_article__content_fixture"><div>${prose}</div></div>
    <nav class="_pagination_fixture">${[1, 2, 3, 4].map((number) =>
      `<a href="/s/differential${number === 1 ? '' : `?page=${number}`}"${number === page ? ' aria-current="page"' : ''}>${number}</a>`
    ).join('')}</nav>
  </body></html>`;
}

function documentOf(markup: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><html><body>${markup}</body></html>`, 'text/html');
}
