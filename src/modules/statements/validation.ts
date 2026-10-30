import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { limitSchema, objectIdSchema, offsetSchema } from '../../graphql/validation.js';

export const statementListInputSchema = z
  .object({
    sourceId: objectIdSchema,
    limit: limitSchema,
    offset: offsetSchema,
  })
  .strict();

export type StatementListInput = z.infer<typeof statementListInputSchema>;

export const sourceStatementListInputSchema = z
  .object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .nullish()
      .transform((value) => value ?? undefined),
    offset: offsetSchema,
  })
  .strict();

export type SourceStatementListInput = z.infer<typeof sourceStatementListInputSchema>;

export const statementDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    sourceId: z.instanceof(ObjectId),
    text: z.string().min(1),
    subtext: z.string().min(1).nullable(),
    sourceSegments: z.array(z.string()),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .strict();

export type StatementDocument = z.infer<typeof statementDocumentSchema>;

export const statementSchema = z
  .object({
    id: z.string().min(1),
    sourceId: z.string().min(1),
    text: z.string().min(1),
    subtext: z.string().min(1).nullable(),
    sourceSegments: z.array(z.string()),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type Statement = z.infer<typeof statementSchema>;

export const statementPageSchema = z
  .object({
    items: z.array(statementSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
  })
  .strict();

export type StatementPage = z.infer<typeof statementPageSchema>;
