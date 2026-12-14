import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';

const textSchema = z
  .string()
  .min(1)
  .max(500_000)
  .refine((value) => value.trim().length > 0, 'Text must not be blank');

export const statementIdSchema = z.uuid('Invalid statement id');

export const updateStatementTextInputSchema = z
  .object({
    id: statementIdSchema,
    text: textSchema,
  })
  .strict();

export type UpdateStatementTextInput = z.infer<typeof updateStatementTextInputSchema>;

const SEARCH_STATEMENTS_LIMIT_MAX = 100;

export const searchStatementsInputSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .refine((value) => value.trim().length > 0, 'Query must not be blank'),
    sourceId: objectIdSchema,
    limit: z
      .number()
      .int()
      .min(1)
      .transform((value) => Math.min(value, SEARCH_STATEMENTS_LIMIT_MAX))
      .default(20),
    score: z.number().min(0).max(1).default(0.43),
  })
  .strict();

export type SearchStatementsInput = z.infer<typeof searchStatementsInputSchema>;

export const statementDocumentSchema = z
  .object({
    _id: z.string().uuid(),
    sourceId: z.instanceof(ObjectId).nullable(),
    researchId: z.instanceof(ObjectId).nullable(),
    authorId: z.instanceof(ObjectId).nullable(),
    text: z.string().min(1),
    subtext: z.string().min(1).nullable(),
    sourceSegments: z.array(z.string()),
    order: z.number().int().nonnegative(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .strict();

export type StatementDocument = z.infer<typeof statementDocumentSchema>;

export const statementSchema = z
  .object({
    id: z.string().uuid(),
    sourceId: z.string().min(1).nullable(),
    researchId: z.string().min(1).nullable(),
    authorId: z.string().min(1).nullable(),
    text: z.string().min(1),
    subtext: z.string().min(1).nullable(),
    sourceSegments: z.array(z.string()),
    order: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type Statement = z.infer<typeof statementSchema>;
