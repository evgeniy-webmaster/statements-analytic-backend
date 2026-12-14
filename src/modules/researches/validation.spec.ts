import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  addResearchSearchHistoryInputSchema,
  researchDocumentSchema,
  researchTitleSchema,
  searchResearchStatementsInputSchema,
  statementIdSchema,
} from './validation.js';

function createDocument(): Record<string, unknown> {
  return {
    _id: new ObjectId(),
    title: 'Исследование 1',
    userId: 'user-1',
    sourceIds: [new ObjectId()],
    pinnedStatementIds: [randomUUID()],
    pinnedStatementsByType: {
      contradiction: [randomUUID()],
      doubleStandard: [],
    },
    selectedPairIds: [new ObjectId()],
    searchHistory: [
      {
        query: 'запрос',
        sensitivity: 50,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

describe('researchDocumentSchema', () => {
  it('accepts a full research document', () => {
    const document = createDocument();

    expect(researchDocumentSchema.parse(document)).toEqual(document);
  });

  it('rejects unknown fields', () => {
    expect(() => researchDocumentSchema.parse({ ...createDocument(), unexpected: true })).toThrow();
  });

  it('rejects a non-object id', () => {
    expect(() =>
      researchDocumentSchema.parse({ ...createDocument(), _id: randomUUID() }),
    ).toThrow();
  });

  it('rejects invalid pinned statement ids', () => {
    expect(() =>
      researchDocumentSchema.parse({
        ...createDocument(),
        pinnedStatementIds: ['not-a-uuid'],
      }),
    ).toThrow();
  });

  it('rejects a history entry without createdAt', () => {
    expect(() =>
      researchDocumentSchema.parse({
        ...createDocument(),
        searchHistory: [{ query: 'запрос', sensitivity: 50 }],
      }),
    ).toThrow();
  });
});

describe('researchTitleSchema', () => {
  it('trims the title', () => {
    expect(researchTitleSchema.parse('  Новое название  ')).toBe('Новое название');
  });

  it('rejects a blank title', () => {
    expect(() => researchTitleSchema.parse('   ')).toThrow();
  });

  it('rejects a title longer than 300 characters', () => {
    expect(() => researchTitleSchema.parse('a'.repeat(301))).toThrow();
  });
});

describe('statementIdSchema', () => {
  it('accepts a UUIDv4', () => {
    const id = randomUUID();

    expect(statementIdSchema.parse(id)).toBe(id);
  });

  it('rejects a non-UUID identifier', () => {
    expect(() => statementIdSchema.parse('statement-1')).toThrow();
  });
});

describe('searchResearchStatementsInputSchema', () => {
  it('applies default sensitivity, limit and offset', () => {
    const researchId = new ObjectId().toHexString();

    expect(searchResearchStatementsInputSchema.parse({ researchId })).toEqual({
      researchId,
      sensitivity: 50,
      limit: 100,
      offset: 0,
    });
  });

  it('trims the query and treats a blank query as empty', () => {
    const researchId = new ObjectId().toHexString();

    expect(
      searchResearchStatementsInputSchema.parse({ researchId, query: '  запрос  ' }).query,
    ).toBe('запрос');
    expect(searchResearchStatementsInputSchema.parse({ researchId, query: '   ' }).query).toBe('');
  });

  it('clamps a limit above 500 and rejects a non-positive limit', () => {
    const researchId = new ObjectId().toHexString();

    expect(searchResearchStatementsInputSchema.parse({ researchId, limit: 501 }).limit).toBe(500);
    expect(() => searchResearchStatementsInputSchema.parse({ researchId, limit: 0 })).toThrow();
    expect(() => searchResearchStatementsInputSchema.parse({ researchId, limit: -1 })).toThrow();
  });

  it('rejects a sensitivity outside 1–99', () => {
    const researchId = new ObjectId().toHexString();

    expect(() =>
      searchResearchStatementsInputSchema.parse({ researchId, sensitivity: 0 }),
    ).toThrow();
    expect(() =>
      searchResearchStatementsInputSchema.parse({ researchId, sensitivity: 100 }),
    ).toThrow();
  });

  it('clamps a negative offset to zero', () => {
    expect(
      searchResearchStatementsInputSchema.parse({
        researchId: new ObjectId().toHexString(),
        offset: -1,
      }).offset,
    ).toBe(0);
  });
});

describe('addResearchSearchHistoryInputSchema', () => {
  it('trims the query and accepts sensitivity 1–99', () => {
    const researchId = new ObjectId().toHexString();

    expect(
      addResearchSearchHistoryInputSchema.parse({
        researchId,
        query: '  запрос  ',
        sensitivity: 99,
      }),
    ).toEqual({ researchId, query: 'запрос', sensitivity: 99 });
  });

  it('rejects a blank query and sensitivity outside the range', () => {
    const researchId = new ObjectId().toHexString();

    expect(() =>
      addResearchSearchHistoryInputSchema.parse({
        researchId,
        query: '   ',
        sensitivity: 50,
      }),
    ).toThrow();
    expect(() =>
      addResearchSearchHistoryInputSchema.parse({
        researchId,
        query: 'запрос',
        sensitivity: 0,
      }),
    ).toThrow();
  });
});
