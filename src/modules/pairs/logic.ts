import type { TokenEstimate } from '../analysis/validation.js';

export interface AnalysisEstimateEntry {
  readonly sourceText: string;
  readonly candidateTexts: readonly string[];
}

export interface AnalysisEstimateConfig {
  readonly tokensPerWord: number;
  readonly promptTokensPerStatement: number;
  readonly outputTokensPerStatement: number;
}

export function countWords(text: string): number {
  return text.split(/\s+/u).filter((word) => word.length > 0).length;
}

/**
 * Оценивает токены задачи по той же выборке тезисов и кандидатов, что и запуск анализа.
 */
export function estimateAnalysisTokens(
  entries: readonly AnalysisEstimateEntry[],
  config: AnalysisEstimateConfig,
): TokenEstimate {
  const totalWords = entries.reduce(
    (sum, entry) =>
      sum +
      countWords(entry.sourceText) +
      entry.candidateTexts.reduce((candidateSum, text) => candidateSum + countWords(text), 0),
    0,
  );
  const contentTokens = Math.ceil(config.tokensPerWord * totalWords);

  return {
    inputTokens: entries.length * config.promptTokensPerStatement + contentTokens,
    outputTokens: entries.length * config.outputTokensPerStatement,
  };
}
