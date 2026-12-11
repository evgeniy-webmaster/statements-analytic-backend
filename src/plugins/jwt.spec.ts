import { describe, expect, it } from 'vitest';
import { extractBearerToken } from './jwt.js';

describe('extractBearerToken', () => {
  it('reads lowercase and uppercase authorization headers', () => {
    expect(extractBearerToken({ authorization: 'Bearer token-1' })).toBe('token-1');
    expect(extractBearerToken({ Authorization: 'bearer token-2' })).toBe('token-2');
  });

  it('trims the token and accepts surrounding whitespace', () => {
    expect(extractBearerToken({ authorization: '  Bearer   token-3  ' })).toBe('token-3');
  });

  it('rejects non-bearer schemes and malformed values', () => {
    expect(extractBearerToken({ authorization: 'Basic token' })).toBeNull();
    expect(extractBearerToken({ authorization: 'Bearer' })).toBeNull();
    expect(extractBearerToken({ authorization: 'Bearer   ' })).toBeNull();
    expect(extractBearerToken({ authorization: 42 })).toBeNull();
  });

  it('rejects non-object sources', () => {
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken('Bearer token')).toBeNull();
  });
});
