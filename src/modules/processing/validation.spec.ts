import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractResultSchema, extractTaskSchema } from './validation.js';

const sourceId = '507f1f77bcf86cd799439011';
const updatedAt = '2026-01-01T00:00:00.000Z';

describe('extractTaskSchema', () => {
  it('accepts a valid task', () => {
    expect(extractTaskSchema.parse({ sourceId, text: 'Текст', updatedAt })).toEqual({
      sourceId,
      text: 'Текст',
      updatedAt,
    });
  });

  it('rejects unknown fields', () => {
    expect(() =>
      extractTaskSchema.parse({ sourceId, text: 'Текст', updatedAt, extra: true }),
    ).toThrow();
  });
});

describe('extractResultSchema', () => {
  it('accepts a result with statements and a null error', () => {
    const result = {
      sourceId,
      updatedAt,
      error: null,
      statements: [
        {
          id: randomUUID(),
          author: {
            firstname: 'Иван',
            lastname: 'Иванов',
            middlename: null,
            description: null,
          },
          text: 'Тезис',
          subtext: null,
          sourceSegments: ['Цитата'],
          order: 1,
        },
      ],
    };

    expect(extractResultSchema.parse(result)).toEqual(result);
  });

  it('accepts a terminal error with an empty statements array', () => {
    expect(
      extractResultSchema.parse({
        sourceId,
        updatedAt,
        statements: [],
        error: 'Модель вернула невалидный результат',
      }),
    ).toMatchObject({ error: 'Модель вернула невалидный результат', statements: [] });
  });

  it('rejects an empty terminal error string', () => {
    expect(() =>
      extractResultSchema.parse({ sourceId, updatedAt, statements: [], error: '' }),
    ).toThrow();
  });

  it('rejects a non-UUID statement id', () => {
    expect(() =>
      extractResultSchema.parse({
        sourceId,
        updatedAt,
        error: null,
        statements: [
          {
            id: 'not-a-uuid',
            author: null,
            text: 'Тезис',
            subtext: null,
            sourceSegments: [],
            order: 0,
          },
        ],
      }),
    ).toThrow();
  });

  it('rejects unknown fields in the envelope', () => {
    expect(() =>
      extractResultSchema.parse({ sourceId, updatedAt, statements: [], error: null, extra: 1 }),
    ).toThrow();
  });
});
