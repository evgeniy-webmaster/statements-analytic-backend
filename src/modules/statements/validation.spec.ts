import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  sourceStatementListInputSchema,
  statementDocumentSchema,
  statementListInputSchema,
} from './validation.js';

describe('statementListInputSchema', () => {
  it('accepts a valid source id and applies pagination defaults', () => {
    const sourceId = new ObjectId().toHexString();

    expect(statementListInputSchema.parse({ sourceId })).toEqual({
      sourceId,
      limit: 20,
      offset: 0,
    });
  });

  it('rejects an invalid source id', () => {
    expect(() => statementListInputSchema.parse({ sourceId: 'invalid' })).toThrow();
  });

  it('rejects unknown fields', () => {
    expect(() =>
      statementListInputSchema.parse({ sourceId: new ObjectId().toHexString(), userId: 'user-2' }),
    ).toThrow();
  });
});

describe('sourceStatementListInputSchema', () => {
  it('leaves the limit undefined when it is omitted or null', () => {
    expect(sourceStatementListInputSchema.parse({})).toEqual({
      limit: undefined,
      offset: 0,
    });
    expect(sourceStatementListInputSchema.parse({ limit: null })).toEqual({
      limit: undefined,
      offset: 0,
    });
  });

  it('rejects a limit above the maximum', () => {
    expect(() => sourceStatementListInputSchema.parse({ limit: 101 })).toThrow();
  });
});

describe('statementDocumentSchema', () => {
  it('accepts a valid statement document', () => {
    const document = {
      _id: new ObjectId(),
      sourceId: new ObjectId(),
      text: 'Тезис',
      subtext: null,
      sourceSegments: ['Цитата'],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    expect(statementDocumentSchema.parse(document)).toEqual(document);
  });

  it('rejects a missing sourceId', () => {
    expect(() =>
      statementDocumentSchema.parse({
        _id: new ObjectId(),
        text: 'Тезис',
        subtext: null,
        sourceSegments: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toThrow();
  });
});
