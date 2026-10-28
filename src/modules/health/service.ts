import { healthResultSchema, type HealthResult } from './validation.js';

export interface HealthDependencies {
  readonly ping: () => Promise<void>;
  readonly now?: () => Date;
}

export interface HealthService {
  readonly check: () => Promise<HealthResult>;
}

export function createHealthService(dependencies: HealthDependencies): HealthService {
  return {
    async check(): Promise<HealthResult> {
      await dependencies.ping();

      const now = dependencies.now?.() ?? new Date();

      return healthResultSchema.parse({
        status: 'ok',
        mongo: true,
        uptime: Math.floor(process.uptime()),
        checkedAt: now.toISOString(),
      });
    },
  };
}
