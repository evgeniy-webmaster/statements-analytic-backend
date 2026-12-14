import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { createTasksService, hasActiveTasksForUser } from './service.js';

interface FakeDb {
  readonly db: Db;
  readonly researchesFind: ReturnType<typeof vi.fn>;
  readonly sourcesFind: ReturnType<typeof vi.fn>;
  readonly tasksFindOne: ReturnType<typeof vi.fn>;
}

function createFakeDb(options: {
  readonly researches: ReadonlyArray<{ readonly _id: ObjectId }>;
  readonly sources: ReadonlyArray<{ readonly _id: ObjectId }>;
  readonly activeTask: { readonly _id: ObjectId } | null;
}): FakeDb {
  const researchesFind = vi.fn(() => ({
    toArray: (): Promise<ReadonlyArray<{ readonly _id: ObjectId }>> =>
      Promise.resolve(options.researches),
  }));
  const sourcesFind = vi.fn(() => ({
    toArray: (): Promise<ReadonlyArray<{ readonly _id: ObjectId }>> =>
      Promise.resolve(options.sources),
  }));
  const tasksFindOne = vi.fn((): Promise<{ readonly _id: ObjectId } | null> =>
    Promise.resolve(options.activeTask),
  );
  const db = {
    collection: (name: string): unknown => {
      if (name === 'researches') {
        return { find: researchesFind };
      }

      if (name === 'sources') {
        return { find: sourcesFind };
      }

      return { findOne: tasksFindOne };
    },
  } as unknown as Db;

  return { db, researchesFind, sourcesFind, tasksFindOne };
}

describe('hasActiveTasksForUser', () => {
  it('returns false without accessible researches and sources and skips tasks', async () => {
    const fake = createFakeDb({ researches: [], sources: [], activeTask: null });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(false);
    expect(fake.researchesFind).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { projection: { _id: 1 } },
    );
    expect(fake.sourcesFind).toHaveBeenCalledWith(
      { isArchived: false, userId: 'user-1' },
      { projection: { _id: 1 } },
    );
    expect(fake.tasksFindOne).not.toHaveBeenCalled();
  });

  it('checks unfinished tasks of both kinds for accessible researches and sources', async () => {
    const researchId = new ObjectId();
    const sourceId = new ObjectId();
    const fake = createFakeDb({
      researches: [{ _id: researchId }],
      sources: [{ _id: sourceId }],
      activeTask: { _id: new ObjectId() },
    });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(true);
    expect(fake.tasksFindOne).toHaveBeenCalledWith(
      {
        $or: [
          { kind: 'pairs_search', done: false, researchId: { $in: [researchId] } },
          { kind: 'statements_extract', done: false, sourceId: { $in: [sourceId] } },
        ],
      },
      { projection: { _id: 1 } },
    );
  });

  it('returns true when only a source has an unfinished extraction task', async () => {
    const sourceId = new ObjectId();
    const fake = createFakeDb({
      researches: [],
      sources: [{ _id: sourceId }],
      activeTask: { _id: new ObjectId() },
    });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(true);
    expect(fake.tasksFindOne).toHaveBeenCalledWith(
      {
        $or: [{ kind: 'statements_extract', done: false, sourceId: { $in: [sourceId] } }],
      },
      { projection: { _id: 1 } },
    );
  });

  it('returns false when accessible entities have no unfinished tasks', async () => {
    const fake = createFakeDb({
      researches: [{ _id: new ObjectId() }],
      sources: [{ _id: new ObjectId() }],
      activeTask: null,
    });

    await expect(hasActiveTasksForUser(fake.db, 'user-1')).resolves.toBe(false);
  });

  it('uses all researches and non-archived sources for admins', async () => {
    const researchId = new ObjectId();
    const sourceId = new ObjectId();
    const fake = createFakeDb({
      researches: [{ _id: researchId }],
      sources: [{ _id: sourceId }],
      activeTask: { _id: new ObjectId() },
    });

    await expect(hasActiveTasksForUser(fake.db, 'admin-1', true)).resolves.toBe(true);
    expect(fake.researchesFind).toHaveBeenCalledWith({}, { projection: { _id: 1 } });
    expect(fake.sourcesFind).toHaveBeenCalledWith(
      { isArchived: false },
      { projection: { _id: 1 } },
    );
    expect(fake.tasksFindOne).toHaveBeenCalledWith(
      {
        $or: [
          { kind: 'pairs_search', done: false, researchId: { $in: [researchId] } },
          { kind: 'statements_extract', done: false, sourceId: { $in: [sourceId] } },
        ],
      },
      { projection: { _id: 1 } },
    );
  });
});

describe('createTasksService', () => {
  it('checks only the token owner entities for regular users', async () => {
    const fake = createFakeDb({
      researches: [{ _id: new ObjectId() }],
      sources: [],
      activeTask: { _id: new ObjectId() },
    });
    const service = createTasksService({ db: fake.db });

    await expect(service.hasActiveTasks({ userId: 'user-1', isAdmin: false })).resolves.toBe(true);
    expect(fake.researchesFind).toHaveBeenCalledWith(
      { userId: 'user-1' },
      { projection: { _id: 1 } },
    );
  });

  it('checks all entities for admins', async () => {
    const fake = createFakeDb({
      researches: [{ _id: new ObjectId() }],
      sources: [],
      activeTask: { _id: new ObjectId() },
    });
    const service = createTasksService({ db: fake.db });

    await expect(service.hasActiveTasks({ userId: 'admin-1', isAdmin: true })).resolves.toBe(true);
    expect(fake.researchesFind).toHaveBeenCalledWith({}, { projection: { _id: 1 } });
  });
});
