import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';
import { authorInputSchema } from '../authors/validation.js';

const textSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, 'Text must not be blank');

export const extractTaskSchema = z
  .object({
    sourceId: objectIdSchema,
    text: textSchema,
    updatedAt: z.string().datetime(),
  })
  .strict();

export type ExtractTask = z.infer<typeof extractTaskSchema>;

export const extractResultStatementSchema = z
  .object({
    id: z.string().uuid(),
    author: authorInputSchema.nullable(),
    text: textSchema,
    subtext: z.string().min(1).nullable(),
    sourceSegments: z.array(z.string().min(1)),
    order: z.number().int().nonnegative(),
  })
  .strict();

export type ExtractResultStatement = z.infer<typeof extractResultStatementSchema>;

export const extractResultSchema = z
  .object({
    sourceId: objectIdSchema,
    updatedAt: z.string().datetime(),
    statements: z.array(extractResultStatementSchema),
    error: z.string().min(1).nullable(),
  })
  .strict();

export type ExtractResult = z.infer<typeof extractResultSchema>;
