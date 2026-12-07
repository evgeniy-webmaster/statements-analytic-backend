import { describe, expect, it } from 'vitest';
import { serializeError } from './serialize-error.js';

function serializedMessage(value: Error): unknown {
  return serializeError(value).message;
}

describe('serializeError', () => {
  it('parses a JSON object message', () => {
    const error = new Error(JSON.stringify({ path: ['data'], message: 'Too small' }));

    expect(serializedMessage(error)).toEqual({ path: ['data'], message: 'Too small' });
  });

  it('parses a JSON array message', () => {
    const error = new Error(JSON.stringify([{ code: 'too_small' }]));

    expect(serializedMessage(error)).toEqual([{ code: 'too_small' }]);
  });

  it('keeps a plain text message', () => {
    expect(serializedMessage(new Error('Something failed'))).toBe('Something failed');
  });

  it('keeps a JSON primitive message', () => {
    expect(serializedMessage(new Error('123'))).toBe('123');
  });

  it('keeps an invalid JSON message', () => {
    expect(serializedMessage(new Error('[{"code":'))).toBe('[{"code":');
  });

  it('keeps the stack and error type', () => {
    const serialized = serializeError(new Error('Something failed'));

    expect(serialized.type).toBe('Error');
    expect(typeof serialized.stack).toBe('string');
  });
});
