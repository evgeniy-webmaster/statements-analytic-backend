import { describe, expect, it } from 'vitest';
import { countWords, estimateAnalysisTokens } from './logic.js';

const config = {
  tokensPerWord: 2,
  promptTokensPerStatement: 700,
  outputTokensPerStatement: 600,
};

describe('countWords', () => {
  it('counts whitespace-separated words and ignores extra spaces', () => {
    expect(countWords('один два три')).toBe(3);
    expect(countWords('  один\nдва\tтри  ')).toBe(3);
    expect(countWords('   ')).toBe(0);
  });
});

describe('estimateAnalysisTokens', () => {
  it('sums source and candidate words and applies the configured formula', () => {
    const estimate = estimateAnalysisTokens(
      [
        { sourceText: 'один два', candidateTexts: ['три четыре пять'] },
        { sourceText: 'три четыре пять', candidateTexts: ['один два'] },
      ],
      config,
    );

    expect(estimate).toEqual({ inputTokens: 1_420, outputTokens: 1_200 });
  });

  it('rounds content tokens up and ignores statements without candidates', () => {
    const estimate = estimateAnalysisTokens([{ sourceText: 'одно', candidateTexts: [] }], {
      tokensPerWord: 1.5,
      promptTokensPerStatement: 10,
      outputTokensPerStatement: 20,
    });

    expect(estimate).toEqual({ inputTokens: 12, outputTokens: 20 });
  });

  it('returns zeroes for an empty selection', () => {
    expect(estimateAnalysisTokens([], config)).toEqual({ inputTokens: 0, outputTokens: 0 });
  });
});
