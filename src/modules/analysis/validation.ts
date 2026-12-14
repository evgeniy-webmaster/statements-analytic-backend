import { ObjectId } from 'mongodb';
import { z } from 'zod';

export const pairTypeGraphQLSchema = z.enum(['CONTRADICTION', 'DOUBLE_STANDARD', 'TIME_SHIFT']);

export type PairTypeGraphQL = z.infer<typeof pairTypeGraphQLSchema>;

export const pairTypeStorageSchema = z.enum(['contradiction', 'double_standard', 'time_shift']);

export type PairTypeStorage = z.infer<typeof pairTypeStorageSchema>;

const graphQLToStorage: Record<PairTypeGraphQL, PairTypeStorage> = {
  CONTRADICTION: 'contradiction',
  DOUBLE_STANDARD: 'double_standard',
  TIME_SHIFT: 'time_shift',
};

const storageToGraphQL: Record<PairTypeStorage, PairTypeGraphQL> = {
  contradiction: 'CONTRADICTION',
  double_standard: 'DOUBLE_STANDARD',
  time_shift: 'TIME_SHIFT',
};

export function toStoragePairType(value: PairTypeGraphQL): PairTypeStorage {
  return graphQLToStorage[value];
}

export function toGraphQLPairType(value: PairTypeStorage): PairTypeGraphQL {
  return storageToGraphQL[value];
}

export const tokenEstimateSchema = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
  })
  .strict();

export type TokenEstimate = z.infer<typeof tokenEstimateSchema>;

export const tokenUsageSchema = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    cachedInputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    reasoningTokens: z.number().int().nonnegative(),
  })
  .strict();

export type TokenUsage = z.infer<typeof tokenUsageSchema>;

export function emptyTokenUsage(): TokenUsage {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  };
}

export function addTokenUsage(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    reasoningTokens: left.reasoningTokens + right.reasoningTokens,
  };
}

export const taskKindSchema = z.enum(['statements_extract', 'pairs_search']);

export type TaskKind = z.infer<typeof taskKindSchema>;

export const taskErrorKindSchema = z.enum(['pipeline', 'terminated']);

export type TaskErrorKind = z.infer<typeof taskErrorKindSchema>;

export const taskStatementDocumentSchema = z
  .object({
    statementId: z.uuid(),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    candidates: z.array(z.uuid()).optional(),
  })
  .strict();

export type TaskStatementDocument = z.infer<typeof taskStatementDocumentSchema>;

export const taskStatementSchema = z
  .object({
    statementId: z.uuid(),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
  })
  .strict();

export type TaskStatement = z.infer<typeof taskStatementSchema>;

export const pairsTaskDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    kind: z.literal('pairs_search'),
    researchId: z.instanceof(ObjectId),
    type: pairTypeStorageSchema,
    sensitivity: z.number().int().min(1).max(99),
    statements: z.array(taskStatementDocumentSchema),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    errorKind: taskErrorKindSchema.nullable(),
    estimate: tokenEstimateSchema,
    usage: tokenUsageSchema,
    createdAt: z.date(),
  })
  .strict();

export type PairsTaskDocument = z.infer<typeof pairsTaskDocumentSchema>;

export const extractTaskDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    kind: z.literal('statements_extract'),
    sourceId: z.instanceof(ObjectId),
    updatedAt: z.date(),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    errorKind: taskErrorKindSchema.nullable(),
    usage: tokenUsageSchema.nullable(),
    createdAt: z.date(),
  })
  .strict();

export type ExtractTaskDocument = z.infer<typeof extractTaskDocumentSchema>;

export const taskDocumentSchema = z.discriminatedUnion('kind', [
  pairsTaskDocumentSchema,
  extractTaskDocumentSchema,
]);

export type TaskDocument = z.infer<typeof taskDocumentSchema>;

export const taskSchema = z
  .object({
    id: z.string().min(1),
    kind: taskKindSchema,
    researchId: z.string().min(1),
    type: pairTypeGraphQLSchema,
    sensitivity: z.number().int().min(1).max(99),
    statements: z.array(taskStatementSchema),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    errorKind: taskErrorKindSchema.nullable(),
    estimate: tokenEstimateSchema,
    usage: tokenUsageSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export type Task = z.infer<typeof taskSchema>;

export function toTask(document: PairsTaskDocument): Task {
  return taskSchema.parse({
    id: document._id.toHexString(),
    kind: document.kind,
    researchId: document.researchId.toHexString(),
    type: toGraphQLPairType(document.type),
    sensitivity: document.sensitivity,
    statements: document.statements.map((statement) => ({
      statementId: statement.statementId,
      done: statement.done,
      error: statement.error,
    })),
    done: document.done,
    error: document.error,
    errorKind: document.errorKind,
    estimate: document.estimate,
    usage: document.usage,
    createdAt: document.createdAt.toISOString(),
  });
}
