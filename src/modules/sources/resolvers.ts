import { ZodError } from 'zod';
import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError } from '../../graphql/errors.js';
import { objectIdSchema } from '../../graphql/validation.js';
import { createStatementsVectorStore } from '../../integrations/vector-store.js';
import { createTaskEventsPublisher } from '../tasks/events.js';
import { createNatsProcessingQueue } from './processing-queue.js';
import { createSourcesService, type SourcesService } from './service.js';
import {
  createSourceInputSchema,
  updateSourceTextInputSchema,
  updateSourceTitleInputSchema,
  type Source,
} from './validation.js';

interface SourceByIdArgs {
  readonly id: string;
}

interface CreateSourceArgs {
  readonly title: string;
  readonly type: string;
  readonly text: string;
}

interface UpdateSourceTitleArgs {
  readonly id: string;
  readonly title: string;
}

interface UpdateSourceTextArgs {
  readonly id: string;
  readonly text: string;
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
    queue: createNatsProcessingQueue(context.app.nats.jetstream),
    vectorStore: createStatementsVectorStore(
      context.app.qdrant.client,
      context.app.qdrant.collection,
    ),
    taskEvents: createTaskEventsPublisher({
      db: context.app.mongo.db,
      pubsub: context.app.graphql.pubsub,
      logger: context.app.log,
    }),
  });
}

export const sourceResolvers = {
  Query: {
    sources: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<Source[]> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => createService(context).list(scope));
    },

    source: async (
      _parent: unknown,
      args: SourceByIdArgs,
      context: GraphQLContext,
    ): Promise<Source | null> => {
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
        createService(context).create(
          createSourceInputSchema.parse({
            title: args.title,
            type: args.type,
            text: args.text,
          }),
          scope,
        ),
      );
    },

    updateSourceTitle: async (
      _parent: unknown,
      args: UpdateSourceTitleArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateTitle(
          updateSourceTitleInputSchema.parse({ id: args.id, title: args.title }),
          scope,
        ),
      );
    },

    updateSourceText: async (
      _parent: unknown,
      args: UpdateSourceTextArgs,
      context: GraphQLContext,
    ): Promise<Source> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () =>
        createService(context).updateText(
          updateSourceTextInputSchema.parse({ id: args.id, text: args.text }),
          scope,
        ),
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
    ): Promise<boolean> => {
      const scope = requireSourceAccess(context.user);

      return withValidation(async () => {
        const id = objectIdSchema.parse(args.id);

        return createService(context).archive(id, scope);
      });
    },
  },
};
