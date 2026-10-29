import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createSourceInputSchema,
  sourceDocumentSchema,
  sourceListInputSchema,
  updateSourceTextInputSchema,
  updateSourceTitleInputSchema,
} from './validation.js';

describe('createSourceInputSchema', () => {
  it('accepts a valid source and trims the title', () => {
    const result = createSourceInputSchema.parse({
      title: '  Заголовок  ',
      type: 'TEXT',
      text: 'Текст источника',
    });

    expect(result).toEqual({
      title: 'Заголовок',
      type: 'TEXT',
      text: 'Текст источника',
    });
  });

  it('rejects unknown fields because of strict mode', () => {
    expect(() =>
      createSourceInputSchema.parse({
        title: 'Заголовок',
        type: 'TEXT',
        text: 'Текст',
        userId: 'attacker',
      }),
    ).toThrow();
  });

  it('rejects an empty title', () => {
    expect(() =>
      createSourceInputSchema.parse({ title: '   ', type: 'TEXT', text: 'Текст' }),
    ).toThrow();
  });

  it('rejects blank text', () => {
    expect(() =>
      createSourceInputSchema.parse({ title: 'Заголовок', type: 'TEXT', text: '   ' }),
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

describe('sourceListInputSchema', () => {
  it('applies pagination defaults', () => {
    expect(sourceListInputSchema.parse({})).toEqual({ limit: 20, offset: 0 });
  });

  it('treats explicit nulls as omitted values', () => {
    expect(sourceListInputSchema.parse({ isArchived: null, limit: null, offset: null })).toEqual({
      isArchived: undefined,
      limit: 20,
      offset: 0,
    });
  });

  it('rejects a limit above the maximum', () => {
    expect(() => sourceListInputSchema.parse({ limit: 101 })).toThrow();
  });

  it('rejects a negative offset', () => {
    expect(() => sourceListInputSchema.parse({ offset: -1 })).toThrow();
  });
});

describe('sourceDocumentSchema', () => {
  it('accepts a valid MongoDB document and rejects unknown fields', () => {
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

    expect(sourceDocumentSchema.parse(document)).toEqual(document);
    expect(() => sourceDocumentSchema.parse({ ...document, injected: true })).toThrow();
  });
});
