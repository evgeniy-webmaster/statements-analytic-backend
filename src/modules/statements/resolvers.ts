import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { objectIdSchema } from '../../graphql/validation.js';
import { createStatementsVectorStore } from '../../integrations/vector-store.js';
import { createAuthorsService } from '../authors/service.js';
import type { Author } from '../authors/validation.js';
import type { Source } from '../sources/validation.js';
import { createStatementSearchService } from './search.js';
import { createStatementsService, type StatementsService } from './service.js';
import {
  searchStatementsInputSchema,
  updateStatementTextInputSchema,
  type Statement,
} from './validation.js';

interface UpdateStatementTextArgs {
  readonly id: string;
  readonly text: string;
}

interface SearchStatementsArgs {
  readonly query: string;
  readonly sourceId: string;
  readonly limit?: number | null;
  readonly score?: number | null;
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

function createService(context: GraphQLContext): StatementsService {
  return createStatementsService({
    db: context.app.mongo.db,
    embeddings: context.app.embeddings,
    vectorStore: createStatementsVectorStore(
      context.app.qdrant.client,
      context.app.qdrant.collection,
    ),
  });
}

export const statementResolvers = {
  Query: {
    searchStatements: async (
      _parent: unknown,
      args: SearchStatementsArgs,
      context: GraphQLContext,
    ): Promise<Statement[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const input = searchStatementsInputSchema.parse({
          query: args.query,
          sourceId: args.sourceId,
          limit: args.limit ?? undefined,
          score: args.score ?? undefined,
        });

        return createStatementSearchService({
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

  Source: {
    statements: async (
      parent: Source,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<Statement[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const sourceId = objectIdSchema.parse(parent.id);

        return createService(context).listBySource(sourceId, scope);
      });
    },
  },

  Mutation: {
    updateStatementText: async (
      _parent: unknown,
      args: UpdateStatementTextArgs,
      context: GraphQLContext,
    ): Promise<Statement> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateText(
          updateStatementTextInputSchema.parse({ id: args.id, text: args.text }),
          scope,
        ),
      );
    },
  },

  Statement: {
    author: async (
      parent: Statement,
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
