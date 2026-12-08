import { describe, expect, it } from 'vitest';
import {
  estimateAnalysisInputSchema,
  pairSearchResultMessageSchema,
  pairSearchTaskMessageSchema,
  startPairSearchInputSchema,
  statementPairsInputSchema,
} from './validation.js';

const researchId = '507f1f77bcf86cd799439011';
const statementId = '1f8f2c64-1c1c-4d4d-9f9f-111111111111';
const otherStatementId = '2f8f2c64-1c1c-4d4d-9f9f-222222222222';

describe('pairs validation', () => {
  it('applies statementPairs pagination defaults', () => {
    const parsed = statementPairsInputSchema.parse({
      researchId,
      statementId,
      type: 'CONTRADICTION',
    });

    expect(parsed).toMatchObject({ sortDesc: false, limit: 50, offset: 0 });
  });

  it('rejects sensitivity outside 1–99', () => {
    expect(() =>
      statementPairsInputSchema.parse({
        researchId,
        statementId,
        type: 'CONTRADICTION',
        pinned: true,
      }),
    ).not.toThrow();

    expect(() =>
      startPairSearchInputSchema.parse({
        researchId,
        statementIds: [statementId],
        type: 'DOUBLE_STANDARD',
        sensitivity: 100,
      }),
    ).toThrow();
  });

  it('requires at least one statement for estimate and start', () => {
    expect(() =>
      estimateAnalysisInputSchema.parse({
        researchId,
        statementIds: [],
        type: 'CONTRADICTION',
        sensitivity: 50,
      }),
    ).toThrow();

    expect(() =>
      startPairSearchInputSchema.parse({
        researchId,
        statementIds: [],
        type: 'CONTRADICTION',
        sensitivity: 50,
      }),
    ).toThrow();
  });

  it('validates strict pair search task and result envelopes', () => {
    const task = pairSearchTaskMessageSchema.parse({
      taskId: researchId,
      researchId,
      type: 'contradiction',
      sensitivity: 50,
      statements: [
        {
          statementId,
          text: 'Исходный тезис',
          candidates: [{ statementId: otherStatementId, text: 'Кандидат' }],
        },
      ],
    });

    expect(task.statements[0]?.candidates).toHaveLength(1);

    const result = pairSearchResultMessageSchema.parse({
      taskId: researchId,
      statementId,
      pairs: [{ statement2Id: otherStatementId, explanation: 'Пояснение' }],
      usage: {
        inputTokens: 1,
        cachedInputTokens: 2,
        outputTokens: 3,
        reasoningTokens: 4,
      },
      error: null,
    });

    expect(result.usage.reasoningTokens).toBe(4);

    expect(() =>
      pairSearchResultMessageSchema.parse({
        taskId: researchId,
        statementId,
        pairs: [],
        usage: {
          inputTokens: 1,
          cachedInputTokens: 2,
          outputTokens: 3,
          reasoningTokens: 4,
        },
        error: null,
        extra: true,
      }),
    ).toThrow();
  });
});
