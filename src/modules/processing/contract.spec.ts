import { describe, expect, it } from 'vitest';
import {
  extractResultMessageId,
  extractTaskMessageId,
  pairSearchResultMessageId,
  pairSearchTaskMessageId,
} from './contract.js';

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

describe('pair search message ids', () => {
  const taskId = '507f1f77bcf86cd799439012';
  const statementId = '1f8f2c64-1c1c-4d4d-9f9f-111111111111';

  it('prefixes task and result ids with separate namespaces', () => {
    expect(pairSearchTaskMessageId(taskId)).toBe(`pairs_task:${taskId}`);
    expect(pairSearchResultMessageId(taskId, statementId)).toBe(
      `pairs_result:${taskId}:${statementId}`,
    );
    expect(pairSearchResultMessageId(taskId, statementId)).not.toBe(
      pairSearchTaskMessageId(taskId),
    );
  });
});
