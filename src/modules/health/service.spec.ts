import { describe, expect, it, vi } from 'vitest';
import { createHealthService } from './service.js';

describe('createHealthService', () => {
  it('pings MongoDB and returns a validated health result', async () => {
    const ping = vi.fn((): Promise<void> => Promise.resolve());
    const now = new Date('2026-01-02T03:04:05.000Z');
    const service = createHealthService({ ping, now: () => now });

    const result = await service.check();

    expect(result).toMatchObject({
      status: 'ok',
      mongo: true,
      checkedAt: now.toISOString(),
    });
    expect(result.uptime).toBeGreaterThanOrEqual(0);
    expect(ping).toHaveBeenCalledOnce();
  });

  it('propagates a MongoDB ping failure', async () => {
    const failure = new Error('MongoDB is unavailable');
    const service = createHealthService({
      ping: (): Promise<void> => Promise.reject(failure),
    });

    await expect(service.check()).rejects.toThrow(failure);
  });
});
