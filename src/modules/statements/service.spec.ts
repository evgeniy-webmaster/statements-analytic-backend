import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { toStatement } from './service.js';
import type { StatementDocument } from './validation.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<StatementDocument> = {}): StatementDocument {
  return {
    _id: new ObjectId(),
    sourceId: new ObjectId(),
    text: 'Тезис',
    subtext: null,
    sourceSegments: ['Цитата'],
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('toStatement', () => {
  it('maps MongoDB values to the GraphQL DTO', () => {
    const document = createDocument();

    expect(toStatement(document)).toEqual({
      id: document._id.toHexString(),
      sourceId: document.sourceId.toHexString(),
      text: 'Тезис',
      subtext: null,
      sourceSegments: ['Цитата'],
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
    });
  });

  it('maps subtext and sourceSegments', () => {
    const document = createDocument({
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
    });

    expect(toStatement(document)).toMatchObject({
      subtext: 'Сарказм',
      sourceSegments: ['Первая цитата', 'Вторая цитата'],
    });
  });
});
