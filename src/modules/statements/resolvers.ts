import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { createStatementsService, type StatementsService } from './service.js';
import { statementListInputSchema, type StatementPage } from './validation.js';

interface StatementListArgs {
  readonly sourceId: string;
  readonly limit?: number;
  readonly offset?: number;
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
  return createStatementsService({ db: context.app.mongo.db });
}

export const statementResolvers = {
  Query: {
    statements: async (
      _parent: unknown,
      args: StatementListArgs,
      context: GraphQLContext,
    ): Promise<StatementPage> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).list(statementListInputSchema.parse(args), scope),
      );
    },
  },
};
