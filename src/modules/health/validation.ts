import { z } from 'zod';

export const healthResultSchema = z
  .object({
    status: z.literal('ok'),
    mongo: z.boolean(),
    uptime: z.number().int().nonnegative(),
    checkedAt: z.string().datetime(),
  })
  .strict();

export type HealthResult = z.infer<typeof healthResultSchema>;

export const viewerSchema = z
  .object({
    id: z.string().min(1),
    roles: z.array(z.string().min(1)),
  })
  .strict();

export type Viewer = z.infer<typeof viewerSchema>;
