import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  searchStatementsInputSchema,
  statementDocumentSchema,
  updateStatementTextInputSchema,
} from './validation.js';

describe('updateStatementTextInputSchema', () => {
  it('accepts a valid id and text', () => {
    const id = randomUUID();

    expect(updateStatementTextInputSchema.parse({ id, text: 'Новый текст' })).toEqual({
      id,
      text: 'Новый текст',
    });
  });

  it('rejects an invalid id', () => {
    expect(() => updateStatementTextInputSchema.parse({ id: 'invalid', text: 'Текст' })).toThrow();
  });

  it('rejects blank text', () => {
    expect(() =>
      updateStatementTextInputSchema.parse({
        id: randomUUID(),
        text: '   ',
      }),
    ).toThrow();
  });

  it('rejects unknown fields', () => {
    expect(() =>
      updateStatementTextInputSchema.parse({
        id: randomUUID(),
        text: 'Текст',
        order: 1,
      }),
    ).toThrow();
  });
});

describe('searchStatementsInputSchema', () => {
  it('applies default limit and score', () => {
    const sourceId = new ObjectId().toHexString();

    expect(searchStatementsInputSchema.parse({ query: '  запрос  ', sourceId })).toEqual({
      query: 'запрос',
      sourceId,
      limit: 20,
      score: 0.43,
    });
  });

  it('clamps a limit above 100 to 100', () => {
    expect(
      searchStatementsInputSchema.parse({
        query: 'запрос',
        sourceId: new ObjectId().toHexString(),
        limit: 101,
      }).limit,
    ).toBe(100);
  });

  it('rejects a non-positive limit', () => {
    const sourceId = new ObjectId().toHexString();

    expect(() =>
      searchStatementsInputSchema.parse({ query: 'запрос', sourceId, limit: 0 }),
    ).toThrow();
    expect(() =>
      searchStatementsInputSchema.parse({ query: 'запрос', sourceId, limit: -1 }),
    ).toThrow();
  });

  it('rejects a score outside the range', () => {
    expect(() =>
      searchStatementsInputSchema.parse({
        query: 'запрос',
        sourceId: new ObjectId().toHexString(),
        score: 1.5,
      }),
    ).toThrow();
  });

  it('rejects an invalid sourceId', () => {
    expect(() =>
      searchStatementsInputSchema.parse({ query: 'запрос', sourceId: 'invalid' }),
    ).toThrow();
  });
});

describe('statementDocumentSchema', () => {
  it('accepts a valid statement document', () => {
    const document = {
      _id: randomUUID(),
      sourceId: new ObjectId(),
      researchId: null,
      authorId: null,
      text: 'Тезис',
      subtext: null,
      sourceSegments: ['Цитата'],
      order: 1,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    expect(statementDocumentSchema.parse(document)).toEqual(document);
  });

  it('accepts a statement created in a research', () => {
    const document = {
      _id: randomUUID(),
      sourceId: null,
      researchId: new ObjectId(),
      authorId: null,
      text: 'Тезис',
      subtext: null,
      sourceSegments: [],
      order: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    expect(statementDocumentSchema.parse(document)).toEqual(document);
  });

  it('rejects a missing authorId', () => {
    expect(() =>
      statementDocumentSchema.parse({
        _id: randomUUID(),
        sourceId: new ObjectId(),
        researchId: null,
        text: 'Тезис',
        subtext: null,
        sourceSegments: [],
        order: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toThrow();
  });

  it('rejects a negative order', () => {
    expect(() =>
      statementDocumentSchema.parse({
        _id: randomUUID(),
        sourceId: new ObjectId(),
        researchId: null,
        authorId: null,
        text: 'Тезис',
        subtext: null,
        sourceSegments: [],
        order: -1,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toThrow();
  });
});
