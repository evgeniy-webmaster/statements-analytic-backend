import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';
import {
  pairTypeGraphQLSchema,
  pairTypeStorageSchema,
  tokenEstimateSchema,
  tokenUsageSchema,
} from '../analysis/validation.js';
import { statementSchema } from '../statements/validation.js';

export const pairIdSchema = objectIdSchema;

export const pairSensitivitySchema = z.number().int().min(1).max(99);

const pairSearchQuerySchema = z.string().trim().max(10_000);

const PAIR_PAGE_LIMIT_MAX = 200;

export const pairPageLimitSchema = z
  .number()
  .int()
  .min(1)
  .transform((value) => Math.min(value, PAIR_PAGE_LIMIT_MAX));

export const pageOffsetSchema = z
  .number()
  .int()
  .transform((value) => Math.max(value, 0));

export const statementPairDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    researchId: z.instanceof(ObjectId),
    type: pairTypeStorageSchema,
    statement1Id: z.uuid(),
    statement2Id: z.uuid(),
    explanation: z.string().min(1).nullable(),
    pinOrder: z.number().int().positive().nullable(),
    note: z.string().nullable(),
    createdAt: z.date(),
  })
  .strict();

export type StatementPairDocument = z.infer<typeof statementPairDocumentSchema>;

export const statementPairSchema = z
  .object({
    id: z.string().min(1),
    statement1: statementSchema,
    statement2: statementSchema,
    explanation: z.string().min(1).nullable(),
    pinOrder: z.number().int().positive().nullable(),
    note: z.string().nullable(),
  })
  .strict();

export type StatementPair = z.infer<typeof statementPairSchema>;

export const statementCandidateSchema = z
  .object({
    statement: statementSchema,
    score: z.number(),
  })
  .strict();

export type StatementCandidate = z.infer<typeof statementCandidateSchema>;

export const statementPairsResultSchema = z
  .object({
    items: z.array(statementPairSchema),
    total: z.number().int().nonnegative(),
  })
  .strict();

export type StatementPairsResult = z.infer<typeof statementPairsResultSchema>;

export const statementsWithPairsItemSchema = z
  .object({
    statement: statementSchema,
    pairsCount: z.number().int().positive(),
  })
  .strict();

export type StatementsWithPairsItem = z.infer<typeof statementsWithPairsItemSchema>;

export const statementsWithPairsResultSchema = z
  .object({
    items: z.array(statementsWithPairsItemSchema),
    total: z.number().int().nonnegative(),
  })
  .strict();

export type StatementsWithPairsResult = z.infer<typeof statementsWithPairsResultSchema>;

export const statementCandidatesInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementId: z.uuid('Invalid statement id'),
    sensitivity: pairSensitivitySchema,
  })
  .strict();

export type StatementCandidatesInput = z.infer<typeof statementCandidatesInputSchema>;

export const estimateAnalysisInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementIds: z.array(z.uuid('Invalid statement id')).min(1),
    type: pairTypeGraphQLSchema,
    sensitivity: pairSensitivitySchema,
  })
  .strict();

export type EstimateAnalysisInput = z.infer<typeof estimateAnalysisInputSchema>;

export const statementPairsInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementId: z.uuid('Invalid statement id'),
    type: pairTypeGraphQLSchema,
    query: pairSearchQuerySchema.optional(),
    pinned: z.boolean().nullable().optional(),
    sortDesc: z.boolean().default(false),
    limit: pairPageLimitSchema.default(50),
    offset: pageOffsetSchema.default(0),
  })
  .strict();

export type StatementPairsInput = z.infer<typeof statementPairsInputSchema>;

export const statementsWithPairsInputSchema = z
  .object({
    researchId: objectIdSchema,
    type: pairTypeGraphQLSchema,
    query: pairSearchQuerySchema.optional(),
    pinned: z.boolean().nullable().optional(),
    sortDesc: z.boolean().default(false),
    limit: pairPageLimitSchema.default(50),
    offset: pageOffsetSchema.default(0),
  })
  .strict();

export type StatementsWithPairsInput = z.infer<typeof statementsWithPairsInputSchema>;

export const pinStatementPairInputSchema = z
  .object({
    pairId: pairIdSchema,
  })
  .strict();

export type PinStatementPairInput = z.infer<typeof pinStatementPairInputSchema>;

export const reorderPinnedPairsInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementId: z.uuid('Invalid statement id'),
    type: pairTypeGraphQLSchema,
    pairIds: z.array(pairIdSchema),
  })
  .strict();

export type ReorderPinnedPairsInput = z.infer<typeof reorderPinnedPairsInputSchema>;

export const updateStatementPairNoteInputSchema = z
  .object({
    pairId: pairIdSchema,
    note: z.string().max(100_000).nullable(),
  })
  .strict();

export type UpdateStatementPairNoteInput = z.infer<typeof updateStatementPairNoteInputSchema>;

export const startPairSearchInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementIds: z.array(z.uuid('Invalid statement id')).min(1),
    type: pairTypeGraphQLSchema,
    sensitivity: pairSensitivitySchema,
  })
  .strict();

export type StartPairSearchInput = z.infer<typeof startPairSearchInputSchema>;

export const pairSearchTaskStatementSchema = z
  .object({
    statementId: z.uuid(),
    text: z.string().min(1),
    candidates: z
      .array(
        z
          .object({
            statementId: z.uuid(),
            text: z.string().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type PairSearchTaskStatement = z.infer<typeof pairSearchTaskStatementSchema>;

export const pairSearchTaskMessageSchema = z
  .object({
    taskId: objectIdSchema,
    researchId: objectIdSchema,
    type: pairTypeStorageSchema,
    sensitivity: pairSensitivitySchema,
    statements: z.array(pairSearchTaskStatementSchema).min(1),
  })
  .strict();

export type PairSearchTaskMessage = z.infer<typeof pairSearchTaskMessageSchema>;

export const pairSearchResultPairSchema = z
  .object({
    statement2Id: z.uuid(),
    explanation: z.string().min(1).nullable(),
  })
  .strict();

export type PairSearchResultPair = z.infer<typeof pairSearchResultPairSchema>;

export const pairSearchResultMessageSchema = z
  .object({
    taskId: objectIdSchema,
    statementId: z.uuid(),
    pairs: z.array(pairSearchResultPairSchema),
    usage: tokenUsageSchema,
    error: z.string().min(1).nullable(),
  })
  .strict();

export type PairSearchResultMessage = z.infer<typeof pairSearchResultMessageSchema>;

export const estimateSchema = tokenEstimateSchema;

export type { TokenEstimate } from '../analysis/validation.js';
