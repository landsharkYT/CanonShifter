import { describe, expect, it } from 'vitest';
import { planTransformationSections, replanRemainingSectionsSmaller, sectionOutputTokenBudget, sectionRequestFitsCapacity, sectionSourceTokenBudget, sectionSourceTokenBudgetForCapacity, transformationSourceText } from '../src/range/sectioning';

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
});
