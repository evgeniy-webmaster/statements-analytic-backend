import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';

export const sourceTypeSchema = z.enum(['text']);

export type SourceType = z.infer<typeof sourceTypeSchema>;

export const processingStatusSchema = z.enum(['new', 'processing', 'processed', 'failed']);

export type ProcessingStatus = z.infer<typeof processingStatusSchema>;

const titleSchema = z.string().trim().min(1).max(300);

const textSchema = z
  .string()
  .min(1)
  .max(500_000)
  .refine((value) => value.trim().length > 0, 'Text must not be blank');

export const createSourceInputSchema = z
  .object({
    title: titleSchema,
    type: sourceTypeSchema,
    text: textSchema,
  })
  .strict();

export type CreateSourceInput = z.infer<typeof createSourceInputSchema>;

export const updateSourceTitleInputSchema = z
  .object({
    id: objectIdSchema,
    title: titleSchema,
  })
  .strict();

export type UpdateSourceTitleInput = z.infer<typeof updateSourceTitleInputSchema>;

export const updateSourceTextInputSchema = z
  .object({
    id: objectIdSchema,
    text: textSchema,
  })
  .strict();

export type UpdateSourceTextInput = z.infer<typeof updateSourceTextInputSchema>;

export const sourceDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    title: z.string().min(1),
    userId: z.string().min(1),
    type: sourceTypeSchema,
    text: z.string().min(1),
    processingStatus: processingStatusSchema,
    createdAt: z.date(),
    updatedAt: z.date(),
    processedAt: z.date().nullable(),
    isArchived: z.boolean(),
  })
  .strict();

export type SourceDocument = z.infer<typeof sourceDocumentSchema>;

export const sourceSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    userId: z.string().min(1),
    type: sourceTypeSchema,
    text: z.string().min(1),
    processingStatus: processingStatusSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    processedAt: z.string().datetime().nullable(),
    isArchived: z.boolean(),
  })
  .strict();

export type Source = z.infer<typeof sourceSchema>;
