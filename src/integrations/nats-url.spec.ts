import { describe, expect, it } from 'vitest';
import { parseNatsUrl } from './nats-url.js';

describe('parseNatsUrl', () => {
  it('splits credentials from the server address', () => {
    expect(parseNatsUrl('nats://app:secret@nats:4222')).toEqual({
      servers: 'nats://nats:4222',
      user: 'app',
      pass: 'secret',
    });
  });

  it('accepts an address without credentials', () => {
    expect(parseNatsUrl('nats://nats:4222')).toEqual({
      servers: 'nats://nats:4222',
      user: undefined,
      pass: undefined,
    });
  });

  it('returns the raw value when it is not a URL', () => {
    expect(parseNatsUrl('://bad')).toEqual({
      servers: '://bad',
      user: undefined,
      pass: undefined,
    });
  });
});
