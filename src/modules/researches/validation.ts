import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { objectIdSchema } from '../../graphql/validation.js';
import { pairTypeGraphQLSchema, taskSchema } from '../analysis/validation.js';
import { sourceTypeSchema } from '../sources/validation.js';

export const researchTitleSchema = z.string().trim().min(1).max(300);

export const researchSensitivitySchema = z.number().int().min(1).max(99);

export const researchSearchQuerySchema = z.string().trim().min(1).max(10_000);

const researchStatementTextSchema = z
  .string()
  .min(1)
  .max(500_000)
  .refine((value) => value.trim().length > 0, 'Text must not be blank');

export const statementIdSchema = z.uuid('Invalid statement id');

export const searchHistoryEntryDocumentSchema = z
  .object({
    query: researchSearchQuerySchema,
    sensitivity: researchSensitivitySchema,
    createdAt: z.date(),
  })
  .strict();

export type SearchHistoryEntryDocument = z.infer<typeof searchHistoryEntryDocumentSchema>;

export const searchHistoryEntrySchema = z
  .object({
    query: researchSearchQuerySchema,
    sensitivity: researchSensitivitySchema,
  })
  .strict();

export type SearchHistoryEntry = z.infer<typeof searchHistoryEntrySchema>;

export const pinnedStatementsByTypeDocumentSchema = z
  .object({
    contradiction: z.array(statementIdSchema),
    doubleStandard: z.array(statementIdSchema),
  })
  .strict();

export type PinnedStatementsByTypeDocument = z.infer<typeof pinnedStatementsByTypeDocumentSchema>;

export const pinnedStatementsByTypeSchema = pinnedStatementsByTypeDocumentSchema;

export type PinnedStatementsByType = z.infer<typeof pinnedStatementsByTypeSchema>;

export const researchSourceSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    type: sourceTypeSchema,
  })
  .strict();

export type ResearchSource = z.infer<typeof researchSourceSchema>;

export const analysisStatusSchema = z
  .object({
    statementId: statementIdSchema,
    type: pairTypeGraphQLSchema,
    hasPairs: z.boolean(),
    taskDone: z.boolean(),
  })
  .strict();

export type AnalysisStatus = z.infer<typeof analysisStatusSchema>;

export const researchDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    title: z.string().min(1),
    userId: z.string().min(1),
    sourceIds: z.array(z.instanceof(ObjectId)),
    pinnedStatementIds: z.array(statementIdSchema),
    pinnedStatementsByType: pinnedStatementsByTypeDocumentSchema,
    selectedPairIds: z.array(z.instanceof(ObjectId)),
    searchHistory: z.array(searchHistoryEntryDocumentSchema),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .strict();

export type ResearchDocument = z.infer<typeof researchDocumentSchema>;

export const researchSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    sources: z.array(researchSourceSchema),
    pinnedStatementIds: z.array(statementIdSchema),
    pinnedStatementsByType: pinnedStatementsByTypeSchema,
    selectedPairIds: z.array(z.string().min(1)),
    searchHistory: z.array(searchHistoryEntrySchema),
    tasks: z.array(taskSchema),
    statementsTotal: z.number().int().nonnegative(),
    analysisStatus: z.array(analysisStatusSchema),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type Research = z.infer<typeof researchSchema>;

export const researchListItemSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
  })
  .strict();

export type ResearchListItem = z.infer<typeof researchListItemSchema>;

export const statementSearchItemSchema = z
  .object({
    id: z.string().uuid(),
    text: z.string().min(1),
    sourceId: z.string().min(1).nullable(),
    researchId: z.string().min(1).nullable(),
    authorId: z.string().min(1).nullable(),
    order: z.number().int().nonnegative(),
    score: z.number().nullable(),
  })
  .strict();

export type StatementSearchItem = z.infer<typeof statementSearchItemSchema>;

export const statementSearchResultSchema = z
  .object({
    items: z.array(statementSearchItemSchema),
    total: z.number().int().nonnegative(),
  })
  .strict();

export type StatementSearchResult = z.infer<typeof statementSearchResultSchema>;

export const updateResearchTitleInputSchema = z
  .object({
    id: objectIdSchema,
    title: researchTitleSchema,
  })
  .strict();

export type UpdateResearchTitleInput = z.infer<typeof updateResearchTitleInputSchema>;

export const addResearchSourceInputSchema = z
  .object({
    researchId: objectIdSchema,
    sourceId: objectIdSchema,
  })
  .strict();

export type AddResearchSourceInput = z.infer<typeof addResearchSourceInputSchema>;

export const removeResearchSourceInputSchema = z
  .object({
    researchId: objectIdSchema,
    sourceId: objectIdSchema,
  })
  .strict();

export type RemoveResearchSourceInput = z.infer<typeof removeResearchSourceInputSchema>;

export const createResearchStatementInputSchema = z
  .object({
    researchId: objectIdSchema,
    text: researchStatementTextSchema,
  })
  .strict();

export type CreateResearchStatementInput = z.infer<typeof createResearchStatementInputSchema>;

export const pinStatementInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementId: statementIdSchema,
    type: pairTypeGraphQLSchema.nullable(),
  })
  .strict();

export type PinStatementInput = z.infer<typeof pinStatementInputSchema>;

export const unpinStatementInputSchema = pinStatementInputSchema;

export type UnpinStatementInput = z.infer<typeof unpinStatementInputSchema>;

export const reorderPinnedStatementsInputSchema = z
  .object({
    researchId: objectIdSchema,
    statementIds: z.array(statementIdSchema),
    type: pairTypeGraphQLSchema.nullable(),
  })
  .strict();

export type ReorderPinnedStatementsInput = z.infer<typeof reorderPinnedStatementsInputSchema>;

export const reorderResearchSourcesInputSchema = z
  .object({
    researchId: objectIdSchema,
    sourceIds: z.array(objectIdSchema),
  })
  .strict();

export type ReorderResearchSourcesInput = z.infer<typeof reorderResearchSourcesInputSchema>;

export const addResearchSearchHistoryInputSchema = z
  .object({
    researchId: objectIdSchema,
    query: researchSearchQuerySchema,
    sensitivity: researchSensitivitySchema,
  })
  .strict();

export type AddResearchSearchHistoryInput = z.infer<typeof addResearchSearchHistoryInputSchema>;

export const setSelectedPairsInputSchema = z
  .object({
    researchId: objectIdSchema,
    pairIds: z.array(objectIdSchema),
  })
  .strict();

export type SetSelectedPairsInput = z.infer<typeof setSelectedPairsInputSchema>;

const SEARCH_RESEARCH_STATEMENTS_LIMIT_MAX = 500;

export const searchResearchStatementsInputSchema = z
  .object({
    researchId: objectIdSchema,
    query: z.string().trim().max(10_000).optional(),
    sensitivity: researchSensitivitySchema.default(50),
    pinned: z.boolean().nullable().optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .transform((value) => Math.min(value, SEARCH_RESEARCH_STATEMENTS_LIMIT_MAX))
      .default(100),
    offset: z
      .number()
      .int()
      .transform((value) => Math.max(value, 0))
      .default(0),
  })
  .strict();

export type SearchResearchStatementsInput = z.infer<typeof searchResearchStatementsInputSchema>;
