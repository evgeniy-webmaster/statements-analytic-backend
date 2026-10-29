import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { objectIdSchema } from '../../graphql/validation.js';
import { createAuthorsService } from '../authors/service.js';
import type { Author } from '../authors/validation.js';
import { createStubProcessingQueue } from './processing-queue.js';
import { createSourcesService, type SourcesService } from './service.js';
import {
  createSourceInputSchema,
  sourceListInputSchema,
  updateSourceTextInputSchema,
  updateSourceTitleInputSchema,
  type Source,
  type SourcePage,
} from './validation.js';

interface SourceByIdArgs {
  readonly id: string;
}

interface SourceListArgs {
  readonly isArchived?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

interface CreateSourceArgs {
  readonly input: unknown;
}

interface UpdateSourceTitleArgs {
  readonly input: unknown;
}

interface UpdateSourceTextArgs {
  readonly input: unknown;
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

function createService(context: GraphQLContext): SourcesService {
  return createSourcesService({
    db: context.app.mongo.db,
    queue: createStubProcessingQueue(context.app.log),
  });
}

export const sourceResolvers = {
  Query: {
    sources: async (
      _parent: unknown,
      args: SourceListArgs,
      context: GraphQLContext,
    ): Promise<SourcePage> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).list(sourceListInputSchema.parse(args), scope),
      );
    },

    source: async (
      _parent: unknown,
      args: SourceByIdArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).findById(id, scope);
      });
    },
  },

  Mutation: {
    createSource: async (
      _parent: unknown,
      args: CreateSourceArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).create(createSourceInputSchema.parse(args.input), scope),
      );
    },

    updateSourceTitle: async (
      _parent: unknown,
      args: UpdateSourceTitleArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateTitle(updateSourceTitleInputSchema.parse(args.input), scope),
      );
    },

    updateSourceText: async (
      _parent: unknown,
      args: UpdateSourceTextArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateText(updateSourceTextInputSchema.parse(args.input), scope),
      );
    },

    startSourceProcessing: async (
      _parent: unknown,
      args: SourceByIdArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).startProcessing(id, scope);
      });
    },

    archiveSource: async (
      _parent: unknown,
      args: SourceByIdArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).setArchived(id, true, scope);
      });
    },

    unarchiveSource: async (
      _parent: unknown,
      args: SourceByIdArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).setArchived(id, false, scope);
      });
    },
  },

  Source: {
    author: async (
      parent: Source,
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
