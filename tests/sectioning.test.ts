import { describe, expect, it } from 'vitest';
import { planTransformationSections, replanRemainingSectionsSmaller, sectionOutputTokenBudget, sectionRequestFitsCapacity, sectionSourceTokenBudget, sectionSourceTokenBudgetForCapacity, transformationSourceText } from '../src/range/sectioning';
import { estimateTokens } from '../src/transformation/service';

describe('Transformation section planning', () => {
  it('builds canonical safe model input without flattening source formatting', () => {
    expect(transformationSourceText('Flattened fallback.', [
      { kind: 'html', html: '<div onclick="bad()"><div>First line</div><div>Second with <b>bold</b> and <i>italics</i>.</div><script>bad()</script></div>' },
      { kind: 'image', imageIndex: 0 },
      { kind: 'html', html: '<p>Last paragraph.</p>' }
    ])).toBe([
      'First line<br>Second with <strong>bold</strong> and <em>italics</em>.',
      '[[IMAGE:0]]',
      '<p>Last paragraph.</p>'
    ].join('\n'));
  });

  it('uses exclusive structural ranges and assigns every image once', () => {
    const plan = planTransformationSections({
      segments: [
        { kind: 'html', html: '<p>Opening paragraph with enough words to occupy space.</p>' },
        { kind: 'html', html: '<hr>' },
        { kind: 'html', html: '<h2>Later</h2>' },
        { kind: 'html', html: '<p>Second scene with its own distinct prose.</p>' },
        { kind: 'image', imageIndex: 0 },
        { kind: 'html', html: '<p>Closing paragraph after the image.</p>' }
      ],
      maximumSourceTokens: 24
    });

    expect(plan.sections.length).toBeGreaterThan(1);
    expect(plan.sections.flatMap((section) => section.imageIds)).toEqual([0]);
    const assembledSource = plan.sections.map((section) => section.sourceText).join('\n');
    for (const phrase of ['Opening paragraph', 'Second scene', 'Closing paragraph', '[[IMAGE:0]]']) {
      expect(assembledSource.split(phrase)).toHaveLength(2);
    }
  });

  it('keeps Literotica page boundaries out of provider-owned section text', () => {
    const plan = planTransformationSections({
      segments: [
        { kind: 'html', html: `<p>${'First page sentence. '.repeat(20)}</p>` },
        { kind: 'html', html: '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]' },
        { kind: 'html', html: `<p>${'Second page sentence. '.repeat(20)}</p>` }
      ],
      maximumSourceTokens: 100,
      literoticaPagination: true
    });

    expect(plan.sections.every(({ sourceText }) => !sourceText.includes('CANONSHIFTER_LITEROTICA_PAGE_BREAK'))).toBe(true);
    expect(plan.sections.flatMap(({ pageBreakBefore }) => pageBreakBefore === undefined ? [] : [pageBreakBefore])).toEqual([2]);
    const firstPageTwo = plan.sections.findIndex(({ pageBreakBefore }) => pageBreakBefore === 2);
    expect(plan.sections[firstPageTwo]?.sourceText).toContain('Second page sentence');
  });

  it('treats a page-marker-shaped literal as prose without verified Literotica pagination', () => {
    const literal = '[[CANONSHIFTER_LITEROTICA_PAGE_BREAK:2]]';
    const plan = planTransformationSections({
      segments: [{ kind: 'html', html: `<p>A character types ${literal} into a terminal.</p>` }],
      maximumSourceTokens: 100
    });

    expect(plan.sections).toHaveLength(1);
    expect(plan.sections[0]).not.toHaveProperty('pageBreakBefore');
    expect(plan.sections[0]?.sourceText).toContain(literal);
  });

  it('falls back to sentence boundaries while preserving paragraph markup', () => {
    const plan = planTransformationSections({
      segments: [{ kind: 'html', html: '<p>First complete sentence. Second complete sentence. Third complete sentence.</p>' }],
      maximumSourceTokens: 9
    });

    expect(plan.sections).toHaveLength(3);
    expect(plan.sections.map(({ sourceText }) => sourceText)).toEqual([
      '<p>First complete sentence.</p>',
      '<p>Second complete sentence.</p>',
      '<p>Third complete sentence.</p>'
    ]);
  });

  it('prefers a scene break over a later ordinary paragraph boundary', () => {
    const plan = planTransformationSections({
      segments: [
        { kind: 'html', html: '<p>First compact paragraph.</p>' },
        { kind: 'html', html: '<hr>' },
        { kind: 'html', html: '<p>Second compact paragraph.</p>' },
        { kind: 'html', html: '<p>Third compact paragraph forces overflow.</p>' }
      ],
      maximumSourceTokens: 18
    });

    expect(plan.sections[0]?.sourceText).toContain('<hr>');
    expect(plan.sections[0]?.sourceText).not.toContain('Second compact');
  });

  it('blocks an indivisible over-limit sentence instead of cutting characters', () => {
    expect(() => planTransformationSections({
      segments: [{ kind: 'html', html: '<p>This sentence has far too many indivisible words for the selected safe section budget.</p>' }],
      maximumSourceTokens: 4
    })).toThrow('indivisible sentence');
  });

  it('reserves twenty-five percent of provider output capacity', () => {
    expect(sectionSourceTokenBudget(10_000, { aiChoice: false, minPercent: 90, maxPercent: 150 })).toBe(3_965);
    expect(sectionOutputTokenBudget(3_965, { aiChoice: false, minPercent: 90, maxPercent: 150 }, 10_000)).toBeLessThanOrEqual(7_500);
  });

  it('reduces the source budget when input and output must share a 131k context', () => {
    const length = { aiChoice: true, minPercent: 90, maxPercent: 110 };
    const outputOnly = sectionSourceTokenBudget(131_072, length);
    const bounded = sectionSourceTokenBudgetForCapacity(131_072, length, 131_072, 100);
    const section = { id: 'bounded', ordinal: 1, sourceText: '', sourceTokens: bounded, imageIds: [] };

    expect(bounded).toBeLessThan(outputOnly);
    expect(sectionRequestFitsCapacity(section, sectionOutputTokenBudget(bounded, length, 131_072), 131_072, 100)).toBe(true);
    expect(sectionRequestFitsCapacity({ ...section, sourceTokens: bounded + 1 }, sectionOutputTokenBudget(bounded + 1, length, 131_072), 131_072, 100)).toBe(false);
  });

  it('keeps completed boundaries while replanning unfinished content into smaller sections', () => {
    const initial = planTransformationSections({
      segments: Array.from({ length: 4 }, (_, index) => ({ kind: 'html' as const, html: `<p>Sentence ${index + 1} has several words. Another sentence follows it.</p>` })),
      maximumSourceTokens: 30
    }).sections;
    const replanned = replanRemainingSectionsSmaller(initial, 1);

    expect(replanned[0]).toEqual(initial[0]);
    expect(replanned.length).toBeGreaterThan(initial.length);
    const storyText = (values: typeof initial) => values.map(({ sourceText }) => sourceText.replace(/<[^>]+>/gu, ' ')).join(' ').replace(/\s+/gu, ' ').trim();
    expect(storyText(replanned.slice(1))).toBe(storyText(initial.slice(1)));
  });

  it('shrinks the failed section even when a later unfinished section is larger', () => {
    const sentence = (label: string) => `${label} ${'deliberate words '.repeat(20)}.`;
    const failedText = `<p>${sentence('Failed one')} ${sentence('Failed two')}</p>`;
    const laterText = `<p>${Array.from({ length: 8 }, (_, index) => sentence(`Later ${index + 1}`)).join(' ')}</p>`;
    const initial = [
      { id: 'failed', ordinal: 1, sourceText: failedText, sourceTokens: estimateTokens(failedText), imageIds: [] },
      { id: 'later', ordinal: 2, sourceText: laterText, sourceTokens: estimateTokens(laterText), imageIds: [] }
    ];

    const replanned = replanRemainingSectionsSmaller(initial, 0);

    expect(replanned[0]!.sourceTokens).toBeLessThan(initial[0]!.sourceTokens);
  });

  it('does not let a later indivisible section block recovery of the failed section', () => {
    const sentence = (label: string) => `${label} ${'deliberate words '.repeat(20)}.`;
    const failedText = `<p>${sentence('Failed one')} ${sentence('Failed two')}</p>`;
    const laterText = `<p>${'one-indivisible-run '.repeat(100)}ends.</p>`;
    const later = {
      id: 'later', ordinal: 2, sourceText: laterText,
      sourceTokens: estimateTokens(laterText), imageIds: []
    };

    const replanned = replanRemainingSectionsSmaller([
      { id: 'failed', ordinal: 1, sourceText: failedText, sourceTokens: estimateTokens(failedText), imageIds: [] },
      later
    ], 0);

    expect(replanned[0]!.sourceTokens).toBeLessThan(estimateTokens(failedText));
    expect(replanned.at(-1)).toMatchObject({
      id: later.id,
      sourceText: later.sourceText,
      sourceTokens: later.sourceTokens
    });
  });

  it('retains a page boundary only on the first smaller retry section', () => {
    const sentence = (label: string) => `${label} ${'deliberate words '.repeat(20)}.`;
    const sourceText = `<p>${sentence('Page opening')} ${sentence('Page continuation')}</p>`;
    const initial = [{
      id: 'page-two', ordinal: 1, sourceText, sourceTokens: estimateTokens(sourceText), imageIds: [], pageBreakBefore: 2
    }];

    const replanned = replanRemainingSectionsSmaller(initial, 0);

    expect(replanned.length).toBeGreaterThan(1);
    expect(replanned.map(({ pageBreakBefore }) => pageBreakBefore)).toEqual([2, ...Array(replanned.length - 1).fill(undefined)]);
  });

});
