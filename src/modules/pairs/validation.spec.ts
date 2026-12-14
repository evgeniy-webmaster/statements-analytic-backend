import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { pairsTaskDocumentSchema, toTask } from '../analysis/validation.js';
import {
  estimateAnalysisInputSchema,
  pairSearchResultMessageSchema,
  pairSearchTaskMessageSchema,
  startPairSearchInputSchema,
  statementCandidatesInputSchema,
  statementPairsInputSchema,
  statementsWithPairsInputSchema,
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

  it('clamps pagination limits and offsets on pair panels', () => {
    expect(
      statementPairsInputSchema.parse({
        researchId,
        statementId,
        type: 'CONTRADICTION',
        limit: 500,
        offset: -10,
      }),
    ).toMatchObject({ limit: 200, offset: 0 });
    expect(
      statementsWithPairsInputSchema.parse({
        researchId,
        type: 'CONTRADICTION',
        limit: 500,
        offset: -10,
      }),
    ).toMatchObject({ limit: 200, offset: 0 });
    expect(() =>
      statementPairsInputSchema.parse({
        researchId,
        statementId,
        type: 'CONTRADICTION',
        limit: 0,
      }),
    ).toThrow();
    expect(() =>
      statementsWithPairsInputSchema.parse({
        researchId,
        type: 'CONTRADICTION',
        limit: -1,
      }),
    ).toThrow();
  });

  it('rejects sensitivity outside 1–99 in all pair operations', () => {
    expect(() =>
      statementCandidatesInputSchema.parse({
        researchId,
        statementId,
        sensitivity: 0,
      }),
    ).toThrow();
    expect(() =>
      statementCandidatesInputSchema.parse({
        researchId,
        statementId,
        sensitivity: 100,
      }),
    ).toThrow();
    expect(() =>
      estimateAnalysisInputSchema.parse({
        researchId,
        statementIds: [statementId],
        type: 'CONTRADICTION',
        sensitivity: 0,
      }),
    ).toThrow();
    expect(() =>
      startPairSearchInputSchema.parse({
        researchId,
        statementIds: [statementId],
        type: 'DOUBLE_STANDARD',
        sensitivity: 100,
      }),
    ).toThrow();
    expect(() =>
      startPairSearchInputSchema.parse({
        researchId,
        statementIds: [statementId],
        type: 'DOUBLE_STANDARD',
        sensitivity: 1,
      }),
    ).not.toThrow();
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

  it('parses pair task documents with per-statement errors and nullable task errors', () => {
    const document = pairsTaskDocumentSchema.parse({
      _id: new ObjectId(),
      kind: 'pairs_search',
      researchId: new ObjectId(),
      type: 'contradiction',
      sensitivity: 50,
      statements: [
        {
          statementId,
          done: true,
          error: 'Модель не смогла разобрать ответ',
          candidates: [otherStatementId],
        },
      ],
      done: true,
      error: null,
      errorKind: null,
      estimate: { inputTokens: 10, outputTokens: 20 },
      usage: {
        inputTokens: 1,
        cachedInputTokens: 2,
        outputTokens: 3,
        reasoningTokens: 4,
      },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const task = toTask(document);

    expect(task).toMatchObject({
      kind: 'pairs_search',
      error: null,
      errorKind: null,
      statements: [
        {
          statementId,
          done: true,
          error: 'Модель не смогла разобрать ответ',
        },
      ],
    });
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
