import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createSourceInputSchema,
  processingStatusSchema,
  sourceDocumentSchema,
  updateSourceTextInputSchema,
  updateSourceTitleInputSchema,
} from './validation.js';

describe('createSourceInputSchema', () => {
  it('accepts a valid source and trims the title', () => {
    const result = createSourceInputSchema.parse({
      title: '  Заголовок  ',
      type: 'text',
      text: 'Текст источника',
    });

    expect(result).toEqual({
      title: 'Заголовок',
      type: 'text',
      text: 'Текст источника',
    });
  });

  it('rejects unknown fields because of strict mode', () => {
    expect(() =>
      createSourceInputSchema.parse({
        title: 'Заголовок',
        type: 'text',
        text: 'Текст',
        userId: 'attacker',
      }),
    ).toThrow();
  });

  it('rejects an empty title', () => {
    expect(() =>
      createSourceInputSchema.parse({ title: '   ', type: 'text', text: 'Текст' }),
    ).toThrow();
  });

  it('rejects blank text', () => {
    expect(() =>
      createSourceInputSchema.parse({ title: 'Заголовок', type: 'text', text: '   ' }),
    ).toThrow();
  });

  it('rejects an unsupported source type', () => {
    expect(() =>
      createSourceInputSchema.parse({ title: 'Заголовок', type: 'url', text: 'Текст' }),
    ).toThrow();
  });
});

describe('updateSourceTitleInputSchema', () => {
  it('accepts a valid ObjectId and title', () => {
    const id = new ObjectId().toHexString();

    expect(updateSourceTitleInputSchema.parse({ id, title: 'Новый' })).toEqual({
      id,
      title: 'Новый',
    });
  });

  it('rejects an invalid ObjectId', () => {
    expect(() => updateSourceTitleInputSchema.parse({ id: 'not-an-id', title: 'Новый' })).toThrow();
  });
});

describe('updateSourceTextInputSchema', () => {
  it('rejects an unknown field', () => {
    expect(() =>
      updateSourceTextInputSchema.parse({
        id: new ObjectId().toHexString(),
        text: 'Текст',
        processingStatus: 'processed',
      }),
    ).toThrow();
  });
});

describe('processingStatusSchema', () => {
  it('accepts new, processing and processed', () => {
    expect(processingStatusSchema.parse('new')).toBe('new');
    expect(processingStatusSchema.parse('processing')).toBe('processing');
    expect(processingStatusSchema.parse('processed')).toBe('processed');
  });

  it('rejects the removed failed status', () => {
    expect(() => processingStatusSchema.parse('failed')).toThrow();
  });
});

describe('sourceDocumentSchema', () => {
  it('accepts a valid MongoDB document and rejects unknown fields', () => {
    const document = {
      _id: new ObjectId(),
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      text: 'Текст',
      processingStatus: 'new',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      processedAt: null,
      isArchived: false,
    };

    expect(sourceDocumentSchema.parse(document)).toEqual(document);
    expect(() => sourceDocumentSchema.parse({ ...document, injected: true })).toThrow();
  });

  it('rejects the removed failed processing status', () => {
    const document = {
      _id: new ObjectId(),
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      text: 'Текст',
      processingStatus: 'failed',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      processedAt: null,
      isArchived: false,
    };

    expect(() => sourceDocumentSchema.parse(document)).toThrow();
  });

  it('rejects the removed authorId field', () => {
    const document = {
      _id: new ObjectId(),
      title: 'Заголовок',
      userId: 'user-1',
      type: 'text',
      authorId: null,
      text: 'Текст',
      processingStatus: 'new',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      processedAt: null,
      isArchived: false,
    };

    expect(() => sourceDocumentSchema.parse(document)).toThrow();
  });
});
