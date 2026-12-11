import type { FastifyBaseLogger } from 'fastify';
import type { Db, ObjectId } from 'mongodb';
import type { ResearchDocument } from '../researches/validation.js';
import { hasActiveTasksForUser } from './service.js';

const RESEARCHES_COLLECTION = 'researches';

const ACTIVE_TASKS_TOPIC_PREFIX = 'activeTasks:user:';

export interface TaskEventsPubSub {
  readonly publish: (event: { readonly topic: string; readonly payload: boolean }) => void;
}

export interface TaskEventsPublisherDependencies {
  readonly db: Db;
  readonly pubsub: TaskEventsPubSub;
  readonly logger: FastifyBaseLogger;
}

export interface TaskEventsPublisher {
  readonly notifyResearchChanged: (researchId: ObjectId) => Promise<void>;
}

export function activeTasksTopic(userId: string): string {
  return `${ACTIVE_TASKS_TOPIC_PREFIX}${userId}`;
}

/**
 * Публикует текущее состояние индикатора владельцу исследования.
 * Публикация best-effort: сбой логируется и не влияет на запись задачи.
 */
export function createTaskEventsPublisher(
  dependencies: TaskEventsPublisherDependencies,
): TaskEventsPublisher {
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);

  return {
    async notifyResearchChanged(researchId: ObjectId): Promise<void> {
      try {
        const research = await researches.findOne(
          { _id: researchId },
          { projection: { userId: 1 } },
        );

        if (research === null) {
          return;
        }

        const hasActiveTasks = await hasActiveTasksForUser(dependencies.db, research.userId);

        dependencies.pubsub.publish({
          topic: activeTasksTopic(research.userId),
          payload: hasActiveTasks,
        });
      } catch (error) {
        dependencies.logger.warn(
          {
            err: error,
            researchId: researchId.toHexString(),
            event: 'activeTasksChanged',
          },
          'Failed to publish active tasks event',
        );
      }
    },
  };
}
