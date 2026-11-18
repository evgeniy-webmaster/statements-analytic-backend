import { ObjectId } from 'mongodb';
import { z } from 'zod';

export const authorInputSchema = z
  .object({
    firstname: z.string().min(1),
    lastname: z.string().min(1),
    middlename: z.string().min(1).nullable(),
    description: z.string().min(1).nullable(),
  })
  .strict();

export type AuthorInput = z.infer<typeof authorInputSchema>;

export const authorDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    firstname: z.string().min(1),
    lastname: z.string().min(1),
    middlename: z.string().min(1).nullable(),
    description: z.string().min(1).nullable(),
  })
  .strict();

export type AuthorDocument = z.infer<typeof authorDocumentSchema>;

export const authorSchema = z
  .object({
    id: z.string().min(1),
    firstname: z.string().min(1),
    lastname: z.string().min(1),
    middlename: z.string().min(1).nullable(),
    description: z.string().min(1).nullable(),
  })
  .strict();

export type Author = z.infer<typeof authorSchema>;
