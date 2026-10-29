import type { Db } from 'mongodb';

export async function ensureIndexes(db: Db): Promise<void> {
  await db.collection('sources').createIndexes([
    {
      key: { userId: 1, isArchived: 1, createdAt: -1 },
      name: 'sources_owner_archive_created',
    },
  ]);

  await db.collection('statements').createIndexes([
    {
      key: { sourceId: 1, createdAt: 1 },
      name: 'statements_source_created',
    },
  ]);
}
