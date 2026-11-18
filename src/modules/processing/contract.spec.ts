import { describe, expect, it } from 'vitest';
import { extractResultMessageId, extractTaskMessageId } from './contract.js';

const sourceId = '507f1f77bcf86cd799439011';
const updatedAt = '2026-01-01T00:00:00.000Z';

describe('extractTaskMessageId', () => {
  it('prefixes the message id with task', () => {
    expect(extractTaskMessageId(sourceId, updatedAt)).toBe(`task:${sourceId}:${updatedAt}`);
  });
});

describe('extractResultMessageId', () => {
  it('prefixes the message id with result', () => {
    expect(extractResultMessageId(sourceId, updatedAt)).toBe(`result:${sourceId}:${updatedAt}`);
  });

  it('does not collide with the task message id', () => {
    expect(extractResultMessageId(sourceId, updatedAt)).not.toBe(
      extractTaskMessageId(sourceId, updatedAt),
    );
  });
});
