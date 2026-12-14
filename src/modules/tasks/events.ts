import type { FastifyBaseLogger } from 'fastify';
import type { Db, ObjectId } from 'mongodb';
import type { ResearchDocument } from '../researches/validation.js';
import type { SourceDocument } from '../sources/validation.js';
import { hasActiveTasksForUser } from './service.js';

const RESEARCHES_COLLECTION = 'researches';
const SOURCES_COLLECTION = 'sources';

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
  readonly notifySourceChanged: (sourceId: ObjectId) => Promise<void>;
}

export function activeTasksTopic(userId: string): string {
  return `${ACTIVE_TASKS_TOPIC_PREFIX}${userId}`;
}

/**
 * Публикует текущее состояние индикатора владельцу исследования или источника.
 * Публикация best-effort: сбой логируется и не влияет на запись задачи.
 */
export function createTaskEventsPublisher(
  dependencies: TaskEventsPublisherDependencies,
): TaskEventsPublisher {
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const sources = dependencies.db.collection<SourceDocument>(SOURCES_COLLECTION);

  async function notifyOwner(
    findOwner: () => Promise<{ readonly userId: string } | null>,
    logContext: Record<string, string>,
  ): Promise<void> {
    try {
      const owner = await findOwner();

      if (owner === null) {
        return;
      }

      const hasActiveTasks = await hasActiveTasksForUser(dependencies.db, owner.userId);

      dependencies.pubsub.publish({
        topic: activeTasksTopic(owner.userId),
        payload: hasActiveTasks,
      });
    } catch (error) {
      dependencies.logger.warn(
        {
          err: error,
          ...logContext,
          event: 'activeTasksChanged',
        },
        'Failed to publish active tasks event',
      );
    }
  }

  return {
    async notifyResearchChanged(researchId: ObjectId): Promise<void> {
      await notifyOwner(
        () => researches.findOne({ _id: researchId }, { projection: { userId: 1 } }),
        { researchId: researchId.toHexString() },
      );
    },

    async notifySourceChanged(sourceId: ObjectId): Promise<void> {
      await notifyOwner(() => sources.findOne({ _id: sourceId }, { projection: { userId: 1 } }), {
        sourceId: sourceId.toHexString(),
      });
    },
  };
}
