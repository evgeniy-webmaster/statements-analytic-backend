import { z } from 'zod';

export const objectIdSchema = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid ObjectId');

export const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(100)
  .nullish()
  .transform((value) => value ?? 20);

export const offsetSchema = z
  .number()
  .int()
  .min(0)
  .nullish()
  .transform((value) => value ?? 0);
