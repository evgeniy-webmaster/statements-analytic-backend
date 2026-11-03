import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { toSource } from './service.js';
import type { SourceDocument } from './validation.js';

const createdAt = new Date('2026-01-01T00:00:00.000Z');

function createDocument(overrides: Partial<SourceDocument> = {}): SourceDocument {
  return {
    _id: new ObjectId(),
    title: 'Заголовок',
    userId: 'user-1',
    type: 'text',
    text: 'Текст',
    processingStatus: 'new',
    createdAt,
    updatedAt: createdAt,
    processedAt: null,
    isArchived: false,
    ...overrides,
  };
}

describe('toSource', () => {
  it('maps MongoDB values to the GraphQL DTO', () => {
    const document = createDocument();

    expect(toSource(document)).toEqual({
      id: document._id.toHexString(),
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      text: 'Текст',
      processingStatus: 'new',
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
      processedAt: null,
      isArchived: false,
    });
  });

  it('maps processedAt, status and archive flags', () => {
    const processedAt = new Date('2026-02-02T00:00:00.000Z');
    const document = createDocument({
      processingStatus: 'processed',
      processedAt,
      isArchived: true,
    });

    expect(toSource(document)).toMatchObject({
      processingStatus: 'processed',
      processedAt: processedAt.toISOString(),
      isArchived: true,
    });
  });
});
