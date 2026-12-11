import type { FastifyBaseLogger } from 'fastify';
import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { activeTasksTopic, createTaskEventsPublisher } from './events.js';

const OWNER_ID = 'user-1';

interface FakeDb {
  readonly db: Db;
  readonly researchesFindOne: ReturnType<typeof vi.fn>;
}

function createFakeDb(options: {
  readonly research: { readonly _id: ObjectId; readonly userId: string } | null;
  readonly activeTask: { readonly _id: ObjectId } | null;
}): FakeDb {
  const researchesFindOne = vi.fn((): Promise<typeof options.research> =>
    Promise.resolve(options.research),
  );
  const researchesFind = vi.fn(() => ({
    toArray: (): Promise<ReadonlyArray<{ readonly _id: ObjectId }>> =>
      Promise.resolve(options.research === null ? [] : [{ _id: options.research._id }]),
  }));
  const tasksFindOne = vi.fn((): Promise<{ readonly _id: ObjectId } | null> =>
    Promise.resolve(options.activeTask),
  );
  const db = {
    collection: (name: string): unknown =>
      name === 'researches'
        ? { find: researchesFind, findOne: researchesFindOne }
        : { findOne: tasksFindOne },
  } as unknown as Db;

  return { db, researchesFindOne };
}

function createLogger(): {
  readonly logger: FastifyBaseLogger;
  readonly warn: ReturnType<typeof vi.fn>;
} {
  const warn = vi.fn();
  const logger = { warn } as unknown as FastifyBaseLogger;

  return { logger, warn };
}

describe('activeTasksTopic', () => {
  it('builds a per-user topic', () => {
    expect(activeTasksTopic(OWNER_ID)).toBe('activeTasks:user:user-1');
  });
});

describe('createTaskEventsPublisher', () => {
  it('publishes the recomputed state to the research owner', async () => {
    const researchId = new ObjectId();
    const fake = createFakeDb({
      research: { _id: researchId, userId: OWNER_ID },
      activeTask: { _id: new ObjectId() },
    });
    const publish = vi.fn();
    const { logger } = createLogger();
    const publisher = createTaskEventsPublisher({
      db: fake.db,
      pubsub: { publish },
      logger,
    });

    await publisher.notifyResearchChanged(researchId);

    expect(publish).toHaveBeenCalledWith({
      topic: 'activeTasks:user:user-1',
      payload: true,
    });
  });

  it('publishes false when no active tasks remain', async () => {
    const researchId = new ObjectId();
    const fake = createFakeDb({
      research: { _id: researchId, userId: OWNER_ID },
      activeTask: null,
    });
    const publish = vi.fn();
    const { logger } = createLogger();
    const publisher = createTaskEventsPublisher({
      db: fake.db,
      pubsub: { publish },
      logger,
    });

    await publisher.notifyResearchChanged(researchId);

    expect(publish).toHaveBeenCalledWith({
      topic: 'activeTasks:user:user-1',
      payload: false,
    });
  });

  it('does not publish when the research is gone', async () => {
    const researchId = new ObjectId();
    const fake = createFakeDb({ research: null, activeTask: null });
    const publish = vi.fn();
    const { logger } = createLogger();
    const publisher = createTaskEventsPublisher({
      db: fake.db,
      pubsub: { publish },
      logger,
    });

    await publisher.notifyResearchChanged(researchId);

    expect(fake.researchesFindOne).toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('logs publication failures without rejecting', async () => {
    const researchId = new ObjectId();
    const fake = createFakeDb({
      research: { _id: researchId, userId: OWNER_ID },
      activeTask: { _id: new ObjectId() },
    });
    const publish = vi.fn(() => {
      throw new Error('pubsub is closed');
    });
    const { logger, warn } = createLogger();
    const publisher = createTaskEventsPublisher({
      db: fake.db,
      pubsub: { publish },
      logger,
    });

    await expect(publisher.notifyResearchChanged(researchId)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
