import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';

const textSchema = z
  .string()
  .min(1)
  .max(500_000)
  .refine((value) => value.trim().length > 0, 'Text must not be blank');

export const updateStatementTextInputSchema = z
  .object({
    id: objectIdSchema,
    text: textSchema,
  })
  .strict();

export type UpdateStatementTextInput = z.infer<typeof updateStatementTextInputSchema>;

export const statementDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    sourceId: z.instanceof(ObjectId),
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
    id: z.string().min(1),
    sourceId: z.string().min(1),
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
