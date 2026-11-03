import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { statementDocumentSchema, updateStatementTextInputSchema } from './validation.js';

describe('updateStatementTextInputSchema', () => {
  it('accepts a valid id and text', () => {
    const id = new ObjectId().toHexString();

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
        id: new ObjectId().toHexString(),
        text: '   ',
      }),
    ).toThrow();
  });

  it('rejects unknown fields', () => {
    expect(() =>
      updateStatementTextInputSchema.parse({
        id: new ObjectId().toHexString(),
        text: 'Текст',
        order: 1,
      }),
    ).toThrow();
  });
});

describe('statementDocumentSchema', () => {
  it('accepts a valid statement document', () => {
    const document = {
      _id: new ObjectId(),
      sourceId: new ObjectId(),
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

  it('rejects a missing authorId', () => {
    expect(() =>
      statementDocumentSchema.parse({
        _id: new ObjectId(),
        sourceId: new ObjectId(),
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
        _id: new ObjectId(),
        sourceId: new ObjectId(),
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
