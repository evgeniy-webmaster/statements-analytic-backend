import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { createStatementsVectorStore } from '../../integrations/vector-store.js';
import { toTask, type Task } from '../analysis/validation.js';
import { createTaskEventsPublisher } from '../tasks/events.js';
import { createNatsPairSearchQueue } from './queue.js';
import { createPairsSearchService, type PairsSearchService } from './search.js';
import { createPairsService, type PairsService } from './service.js';
import {
  estimateAnalysisInputSchema,
  pinStatementPairInputSchema,
  reorderPinnedPairsInputSchema,
  startPairSearchInputSchema,
  statementCandidatesInputSchema,
  statementPairsInputSchema,
  statementsWithPairsInputSchema,
  updateStatementPairNoteInputSchema,
  type StatementCandidate,
  type StatementPair,
  type StatementPairsResult,
  type StatementsWithPairsResult,
  type TokenEstimate,
} from './validation.js';

interface CandidatesArgs {
  readonly researchId: string;
  readonly statementId: string;
  readonly sensitivity: number;
}

interface EstimateArgs {
  readonly researchId: string;
  readonly statementIds: readonly string[];
  readonly type: string;
  readonly sensitivity: number;
}

interface StatementPairsArgs {
  readonly researchId: string;
  readonly statementId: string;
  readonly type: string;
  readonly query?: string | null;
  readonly pinned?: boolean | null;
  readonly sortDesc?: boolean | null;
  readonly limit?: number | null;
  readonly offset?: number | null;
}

interface StatementsWithPairsArgs {
  readonly researchId: string;
  readonly type: string;
  readonly query?: string | null;
  readonly pinned?: boolean | null;
  readonly sortDesc?: boolean | null;
  readonly limit?: number | null;
  readonly offset?: number | null;
}

interface PairArgs {
  readonly pairId: string;
}

interface ReorderPairsArgs {
  readonly researchId: string;
  readonly statementId: string;
  readonly type: string;
  readonly pairIds: readonly string[];
}

interface UpdatePairNoteArgs {
  readonly pairId: string;
  readonly note?: string | null;
}

interface StartPairSearchArgs {
  readonly researchId: string;
  readonly statementIds: readonly string[];
  readonly type: string;
  readonly sensitivity: number;
}

async function withValidation<TResult>(operation: () => Promise<TResult>): Promise<TResult> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ZodError) {
      throw toValidationGraphQLError(error);
    }

    throw error;
  }
}

function createService(context: GraphQLContext): PairsService {
  return createPairsService({
    db: context.app.mongo.db,
    vectorStore: createStatementsVectorStore(
      context.app.qdrant.client,
      context.app.qdrant.collection,
    ),
    queue: createNatsPairSearchQueue(context.app.nats.jetstream),
    config: context.app.config.analysis,
    taskEvents: createTaskEventsPublisher({
      db: context.app.mongo.db,
      pubsub: context.app.graphql.pubsub,
      logger: context.app.log,
    }),
  });
}

function createSearchService(context: GraphQLContext): PairsSearchService {
  return createPairsSearchService({
    db: context.app.mongo.db,
    vectorStore: createStatementsVectorStore(
      context.app.qdrant.client,
      context.app.qdrant.collection,
    ),
  });
}

export const pairResolvers = {
  Query: {
    statementCandidates: async (
      _parent: unknown,
      args: CandidatesArgs,
      context: GraphQLContext,
    ): Promise<StatementCandidate[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createSearchService(context).candidates(
          statementCandidatesInputSchema.parse({
            researchId: args.researchId,
            statementId: args.statementId,
            sensitivity: args.sensitivity,
          }),
          scope,
        ),
      );
    },

    estimateAnalysis: async (
      _parent: unknown,
      args: EstimateArgs,
      context: GraphQLContext,
    ): Promise<TokenEstimate> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).estimate(
          estimateAnalysisInputSchema.parse({
            researchId: args.researchId,
            statementIds: [...args.statementIds],
            type: args.type,
            sensitivity: args.sensitivity,
          }),
          scope,
        ),
      );
    },

    statementPairs: async (
      _parent: unknown,
      args: StatementPairsArgs,
      context: GraphQLContext,
    ): Promise<StatementPairsResult> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createSearchService(context).statementPairs(
          statementPairsInputSchema.parse({
            researchId: args.researchId,
            statementId: args.statementId,
            type: args.type,
            query: args.query ?? undefined,
            pinned: args.pinned ?? null,
            sortDesc: args.sortDesc ?? undefined,
            limit: args.limit ?? undefined,
            offset: args.offset ?? undefined,
          }),
          scope,
        ),
      );
    },

    statementsWithPairs: async (
      _parent: unknown,
      args: StatementsWithPairsArgs,
      context: GraphQLContext,
    ): Promise<StatementsWithPairsResult> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createSearchService(context).statementsWithPairs(
          statementsWithPairsInputSchema.parse({
            researchId: args.researchId,
            type: args.type,
            query: args.query ?? undefined,
            pinned: args.pinned ?? null,
            sortDesc: args.sortDesc ?? undefined,
            limit: args.limit ?? undefined,
            offset: args.offset ?? undefined,
          }),
          scope,
        ),
      );
    },
  },

  Mutation: {
    pinStatementPair: async (
      _parent: unknown,
      args: PairArgs,
      context: GraphQLContext,
    ): Promise<StatementPair> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).pin(
          pinStatementPairInputSchema.parse({ pairId: args.pairId }),
          scope,
        ),
      );
    },

    unpinStatementPair: async (
      _parent: unknown,
      args: PairArgs,
      context: GraphQLContext,
    ): Promise<StatementPair> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).unpin(
          pinStatementPairInputSchema.parse({ pairId: args.pairId }),
          scope,
        ),
      );
    },

    reorderPinnedPairs: async (
      _parent: unknown,
      args: ReorderPairsArgs,
      context: GraphQLContext,
    ): Promise<StatementPair[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).reorder(
          reorderPinnedPairsInputSchema.parse({
            researchId: args.researchId,
            statementId: args.statementId,
            type: args.type,
            pairIds: [...args.pairIds],
          }),
          scope,
        ),
      );
    },

    updateStatementPairNote: async (
      _parent: unknown,
      args: UpdatePairNoteArgs,
      context: GraphQLContext,
    ): Promise<StatementPair> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateNote(
          updateStatementPairNoteInputSchema.parse({
            pairId: args.pairId,
            note: args.note ?? null,
          }),
          scope,
        ),
      );
    },

    startPairSearch: async (
      _parent: unknown,
      args: StartPairSearchArgs,
      context: GraphQLContext,
    ): Promise<Task> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        toTask(
          await createService(context).start(
            startPairSearchInputSchema.parse({
              researchId: args.researchId,
              statementIds: [...args.statementIds],
              type: args.type,
              sensitivity: args.sensitivity,
            }),
            scope,
          ),
        ),
      );
    },
  },
};
