import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { createTasksService, hasActiveTasksForUser } from './service.js';

interface FakeDb {
  readonly db: Db;
  readonly researchesFind: ReturnType<typeof vi.fn>;
  readonly tasksFindOne: ReturnType<typeof vi.fn>;
}

function createFakeDb(options: {
  readonly researches: ReadonlyArray<{ readonly _id: ObjectId }>;
  readonly activeTask: { readonly _id: ObjectId } | null;
}): FakeDb {
  const researchesFind = vi.fn(() => ({
    toArray: (): Promise<ReadonlyArray<{ readonly _id: ObjectId }>> =>
      Promise.resolve(options.researches),
  }));
  const tasksFindOne = vi.fn((): Promise<{ readonly _id: ObjectId } | null> =>
    Promise.resolve(options.activeTask),
  );
  const db = {
    collection: (name: string): unknown =>
      name === 'researches' ? { find: researchesFind } : { findOne: tasksFindOne },
  } as unknown as Db;

  return { db, researchesFind, tasksFindOne };
}

describe('hasActiveTasksForUser', () => {
  it('returns false without owned researches and skips tasks', async () => {
    const fake = createFakeDb({ researches: [], activeTask: null });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(false);
    expect(fake.researchesFind).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { projection: { _id: 1 } },
    );
    expect(fake.tasksFindOne).not.toHaveBeenCalled();
  });

  it('returns true when an owned research has an unfinished task', async () => {
    const researchId = new ObjectId();
    const fake = createFakeDb({
      researches: [{ _id: researchId }],
      activeTask: { _id: new ObjectId() },
    });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(true);
    expect(fake.tasksFindOne).toHaveBeenCalledWith(
      { researchId: { $in: [researchId] }, done: false },
      { projection: { _id: 1 } },
    );
  });

  it('returns false when owned researches have no unfinished tasks', async () => {
    const fake = createFakeDb({
      researches: [{ _id: new ObjectId() }],
      activeTask: null,
    });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(false);
  });
});

describe('createTasksService', () => {
  it('uses the token owner even for admins', async () => {
    const fake = createFakeDb({
      researches: [{ _id: new ObjectId() }],
      activeTask: { _id: new ObjectId() },
    });
    const service = createTasksService({ db: fake.db });

    await expect(service.hasActiveTasks({ userId: 'user-1', isAdmin: true })).resolves.toBe(true);
    expect(fake.researchesFind).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { projection: { _id: 1 } },
    );
  });
});
