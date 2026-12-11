import { requireSourceAccess } from '../../graphql/authorization.js';
import type { GraphQLContext } from '../../graphql/context.js';
import { activeTasksTopic } from './events.js';
import { createTasksService } from './service.js';

interface SubscriptionResolverContext extends GraphQLContext {
  readonly pubsub: {
    readonly subscribe: (topic: string) => Promise<AsyncIterableIterator<boolean>>;
  };
}

export const taskResolvers = {
  Query: {
    hasActiveTasks: async (
      _parent: unknown,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<boolean> => {
      const scope = requireSourceAccess(context.user);

      return createTasksService({ db: context.app.mongo.db }).hasActiveTasks(scope);
    },
  },

  Subscription: {
    activeTasksChanged: {
      subscribe: (
        _parent: unknown,
        _args: unknown,
        context: SubscriptionResolverContext,
      ): Promise<AsyncIterableIterator<boolean>> => {
        const scope = requireSourceAccess(context.user);

        return context.pubsub.subscribe(activeTasksTopic(scope.userId));
      },
      resolve: (payload: boolean): boolean => payload,
    },
  },
};
