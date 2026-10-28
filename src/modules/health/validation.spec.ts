import { describe, expect, it } from 'vitest';
import { healthResultSchema, viewerSchema } from './validation.js';

describe('healthResultSchema', () => {
  it('accepts a valid health result', () => {
    const result = healthResultSchema.parse({
      status: 'ok',
      mongo: true,
      uptime: 42,
      checkedAt: '2026-01-02T03:04:05.000Z',
    });

    expect(result).toEqual({
      status: 'ok',
      mongo: true,
      uptime: 42,
      checkedAt: '2026-01-02T03:04:05.000Z',
    });
  });

  it('rejects unknown fields because of strict mode', () => {
    expect(() =>
      healthResultSchema.parse({
        status: 'ok',
        mongo: true,
        uptime: 42,
        checkedAt: '2026-01-02T03:04:05.000Z',
        injected: true,
      }),
    ).toThrow();
  });

  it('rejects a negative uptime', () => {
    expect(() =>
      healthResultSchema.parse({
        status: 'ok',
        mongo: true,
        uptime: -1,
        checkedAt: '2026-01-02T03:04:05.000Z',
      }),
    ).toThrow();
  });
});

describe('viewerSchema', () => {
  it('rejects an empty user id', () => {
    expect(() => viewerSchema.parse({ id: '', roles: ['admin'] })).toThrow();
  });

  it('rejects an empty role', () => {
    expect(() => viewerSchema.parse({ id: 'user-1', roles: [''] })).toThrow();
  });
});
