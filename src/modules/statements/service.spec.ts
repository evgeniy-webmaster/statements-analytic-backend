import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { toStatement } from './service.js';
import type { StatementDocument } from './validation.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<StatementDocument> = {}): StatementDocument {
  return {
    _id: randomUUID(),
    sourceId: new ObjectId(),
    authorId: null,
    text: 'Тезис',
    subtext: null,
    sourceSegments: ['Цитата'],
    order: 1,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('toStatement', () => {
  it('maps MongoDB values to the GraphQL DTO', () => {
    const document = createDocument();

    expect(toStatement(document)).toEqual({
      id: document._id,
      sourceId: document.sourceId.toHexString(),
      authorId: null,
      text: 'Тезис',
      subtext: null,
      sourceSegments: ['Цитата'],
      order: 1,
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
    });
  });

  it('maps authorId, subtext, sourceSegments and order', () => {
    const authorId = new ObjectId();
    const document = createDocument({
      authorId,
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
      order: 42,
    });

    expect(toStatement(document)).toMatchObject({
      authorId: authorId.toHexString(),
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
      order: 42,
    });
  });
});
