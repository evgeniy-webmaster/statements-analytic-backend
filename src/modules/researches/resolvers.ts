import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { objectIdSchema } from '../../graphql/validation.js';
import { createStatementsVectorStore } from '../../integrations/vector-store.js';
import { createAuthorsService } from '../authors/service.js';
import type { Author } from '../authors/validation.js';
import type { Statement } from '../statements/validation.js';
import { createResearchSearchService } from './search.js';
import { createResearchesService, type ResearchesService } from './service.js';
import {
  addResearchSearchHistoryInputSchema,
  addResearchSourceInputSchema,
  createResearchStatementInputSchema,
  pinStatementInputSchema,
  removeResearchSourceInputSchema,
  reorderPinnedStatementsInputSchema,
  reorderResearchSourcesInputSchema,
  searchResearchStatementsInputSchema,
  setSelectedPairsInputSchema,
  unpinStatementInputSchema,
  updateResearchTitleInputSchema,
  type Research,
  type ResearchListItem,
  type StatementSearchItem,
  type StatementSearchResult,
} from './validation.js';

interface ResearchByIdArgs {
  readonly id: string;
}

interface UpdateResearchTitleArgs {
  readonly id: string;
  readonly title: string;
}

interface ResearchSourceArgs {
  readonly researchId: string;
  readonly sourceId: string;
}

interface CreateResearchStatementArgs {
  readonly researchId: string;
  readonly text: string;
}

interface PinStatementArgs {
  readonly researchId: string;
  readonly statementId: string;
  readonly type?: string | null;
}

interface ReorderPinnedStatementsArgs {
  readonly researchId: string;
  readonly statementIds: readonly string[];
  readonly type?: string | null;
}

interface ReorderResearchSourcesArgs {
  readonly researchId: string;
  readonly sourceIds: readonly string[];
}

interface AddResearchSearchHistoryArgs {
  readonly researchId: string;
  readonly query: string;
  readonly sensitivity: number;
}

interface SetSelectedPairsArgs {
  readonly researchId: string;
  readonly pairIds: readonly string[];
}

interface SearchResearchStatementsArgs {
  readonly researchId: string;
  readonly query?: string | null;
  readonly sensitivity?: number | null;
  readonly pinned?: boolean | null;
  readonly limit?: number | null;
  readonly offset?: number | null;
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

function createService(context: GraphQLContext): ResearchesService {
  return createResearchesService({
    db: context.app.mongo.db,
    embeddings: context.app.embeddings,
    vectorStore: createStatementsVectorStore(
      context.app.qdrant.client,
      context.app.qdrant.collection,
    ),
  });
}

export const researchResolvers = {
  Query: {
    researches: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<ResearchListItem[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => createService(context).list(scope));
    },

    research: async (
      _parent: unknown,
      args: ResearchByIdArgs,
      context: GraphQLContext,
    ): Promise<Research | null> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).findById(id, scope);
      });
    },

    searchResearchStatements: async (
      _parent: unknown,
      args: SearchResearchStatementsArgs,
      context: GraphQLContext,
    ): Promise<StatementSearchResult> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const input = searchResearchStatementsInputSchema.parse({
          researchId: args.researchId,
          query: args.query ?? undefined,
          sensitivity: args.sensitivity ?? undefined,
          pinned: args.pinned ?? null,
          limit: args.limit ?? undefined,
          offset: args.offset ?? undefined,
        });

        return createResearchSearchService({
          db: context.app.mongo.db,
          embeddings: context.app.embeddings,
          vectorStore: createStatementsVectorStore(
            context.app.qdrant.client,
            context.app.qdrant.collection,
          ),
        }).search(input, scope);
      });
    },
  },

  Mutation: {
    createResearch: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => createService(context).create(scope));
    },

    updateResearchTitle: async (
      _parent: unknown,
      args: UpdateResearchTitleArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateTitle(
          updateResearchTitleInputSchema.parse({
            id: args.id,
            title: args.title,
          }),
          scope,
        ),
      );
    },

    addResearchSource: async (
      _parent: unknown,
      args: ResearchSourceArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).addSource(
          addResearchSourceInputSchema.parse({
            researchId: args.researchId,
            sourceId: args.sourceId,
          }),
          scope,
        ),
      );
    },

    removeResearchSource: async (
      _parent: unknown,
      args: ResearchSourceArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).removeSource(
          removeResearchSourceInputSchema.parse({
            researchId: args.researchId,
            sourceId: args.sourceId,
          }),
          scope,
        ),
      );
    },

    createResearchStatement: async (
      _parent: unknown,
      args: CreateResearchStatementArgs,
      context: GraphQLContext,
    ): Promise<Statement> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).createStatement(
          createResearchStatementInputSchema.parse({
            researchId: args.researchId,
            text: args.text,
          }),
          scope,
        ),
      );
    },

    pinStatement: async (
      _parent: unknown,
      args: PinStatementArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).pinStatement(
          pinStatementInputSchema.parse({
            researchId: args.researchId,
            statementId: args.statementId,
            type: args.type ?? null,
          }),
          scope,
        ),
      );
    },

    unpinStatement: async (
      _parent: unknown,
      args: PinStatementArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).unpinStatement(
          unpinStatementInputSchema.parse({
            researchId: args.researchId,
            statementId: args.statementId,
            type: args.type ?? null,
          }),
          scope,
        ),
      );
    },

    reorderPinnedStatements: async (
      _parent: unknown,
      args: ReorderPinnedStatementsArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).reorderPinnedStatements(
          reorderPinnedStatementsInputSchema.parse({
            researchId: args.researchId,
            statementIds: [...args.statementIds],
            type: args.type ?? null,
          }),
          scope,
        ),
      );
    },

    reorderResearchSources: async (
      _parent: unknown,
      args: ReorderResearchSourcesArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).reorderSources(
          reorderResearchSourcesInputSchema.parse({
            researchId: args.researchId,
            sourceIds: [...args.sourceIds],
          }),
          scope,
        ),
      );
    },

    addResearchSearchHistory: async (
      _parent: unknown,
      args: AddResearchSearchHistoryArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).addSearchHistory(
          addResearchSearchHistoryInputSchema.parse({
            researchId: args.researchId,
            query: args.query,
            sensitivity: args.sensitivity,
          }),
          scope,
        ),
      );
    },

    setSelectedPairs: async (
      _parent: unknown,
      args: SetSelectedPairsArgs,
      context: GraphQLContext,
    ): Promise<Research> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).setSelectedPairs(
          setSelectedPairsInputSchema.parse({
            researchId: args.researchId,
            pairIds: [...args.pairIds],
          }),
          scope,
        ),
      );
    },
  },

  StatementSearchItem: {
    author: async (
      parent: StatementSearchItem,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<Author | null> => {
      if (parent.authorId === null) {
        return null;
      }

      return createAuthorsService(context.app.mongo.db).findById(parent.authorId);
    },
  },
};
