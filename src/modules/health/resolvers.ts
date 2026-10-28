import { ZodError } from 'zod';
import type { GraphQLContext } from '../../graphql/context.js';
import { toValidationGraphQLError, unauthenticatedError } from '../../graphql/errors.js';
import { createHealthService } from './service.js';
import { viewerSchema, type HealthResult, type Viewer } from './validation.js';

export const healthResolvers = {
  Query: {
    health: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<HealthResult> => {
      const service = createHealthService({
        ping: async (): Promise<void> => {
          await context.app.mongo.db.command({ ping: 1 });
        },
      });

      try {
        return await service.check();
      } catch (error) {
        if (error instanceof ZodError) {
          throw toValidationGraphQLError(error);
        }
        throw error;
      }
    },

    viewer: (_parent: unknown, _args: unknown, context: GraphQLContext): Viewer => {
      if (context.user === null) {
        throw unauthenticatedError();
      }

      try {
        return viewerSchema.parse({ id: context.user.sub, roles: context.user.roles });
      } catch (error) {
        if (error instanceof ZodError) {
          throw toValidationGraphQLError(error);
        }
        throw error;
      }
    },
  },
};
