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

export const taskStatementDocumentSchema = z
  .object({
    statementId: z.uuid(),
    done: z.boolean(),
    candidates: z.array(z.uuid()).optional(),
  })
  .strict();

export type TaskStatementDocument = z.infer<typeof taskStatementDocumentSchema>;

export const taskDocumentSchema = z
  .object({
    _id: z.instanceof(ObjectId),
    researchId: z.instanceof(ObjectId),
    type: pairTypeStorageSchema,
    sensitivity: z.number().int().min(1).max(99),
    statements: z.array(taskStatementDocumentSchema),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    estimate: tokenEstimateSchema,
    usage: tokenUsageSchema,
    createdAt: z.date(),
  })
  .strict();

export type TaskDocument = z.infer<typeof taskDocumentSchema>;

export const taskSchema = z
  .object({
    id: z.string().min(1),
    researchId: z.string().min(1),
    type: pairTypeGraphQLSchema,
    sensitivity: z.number().int().min(1).max(99),
    statements: z.array(taskStatementDocumentSchema),
    done: z.boolean(),
    error: z.string().min(1).nullable(),
    estimate: tokenEstimateSchema,
    usage: tokenUsageSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export type Task = z.infer<typeof taskSchema>;

export function toTask(document: TaskDocument): Task {
  return taskSchema.parse({
    id: document._id.toHexString(),
    researchId: document.researchId.toHexString(),
    type: toGraphQLPairType(document.type),
    sensitivity: document.sensitivity,
    statements: document.statements.map((statement) => ({
      statementId: statement.statementId,
      done: statement.done,
    })),
    done: document.done,
    error: document.error,
    estimate: document.estimate,
    usage: document.usage,
    createdAt: document.createdAt.toISOString(),
  });
}
