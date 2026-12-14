import type { Db } from 'mongodb';

export async function ensureIndexes(db: Db): Promise<void> {
  await db.collection('sources').createIndexes([
    {
      key: { userId: 1, isArchived: 1, updatedAt: -1, createdAt: -1 },
      name: 'sources_owner_archive_updated_created',
    },
  ]);

  await db.collection('statements').createIndexes([
    {
      key: { sourceId: 1, order: 1 },
      name: 'statements_source_order',
    },
    {
      key: { researchId: 1, order: 1 },
      name: 'statements_research_order',
    },
  ]);

  await db.collection('researches').createIndexes([
    {
      key: { userId: 1, createdAt: -1 },
      name: 'researches_owner_created',
    },
  ]);

  await db.collection('statementsPairs').createIndexes([
    {
      key: { researchId: 1, type: 1, statement1Id: 1, statement2Id: 1 },
      name: 'statements_pairs_unique',
      unique: true,
    },
    {
      key: { researchId: 1, type: 1, statement1Id: 1, pinOrder: 1 },
      name: 'statements_pairs_pinned',
    },
    {
      key: { researchId: 1, type: 1, statement1Id: 1, createdAt: 1 },
      name: 'statements_pairs_source_created',
    },
    {
      key: { researchId: 1, statement2Id: 1 },
      name: 'statements_pairs_found',
    },
  ]);

  await db.collection('tasks').createIndexes([
    {
      key: { researchId: 1, createdAt: -1 },
      name: 'tasks_research_created',
    },
    {
      key: { researchId: 1, type: 1, done: 1 },
      name: 'tasks_research_type_done',
    },
    {
      key: { researchId: 1, done: 1 },
      name: 'tasks_research_done',
    },
    {
      key: { done: 1 },
      name: 'tasks_done',
    },
    {
      key: { kind: 1, researchId: 1, done: 1 },
      name: 'tasks_pairs_active',
    },
    {
      key: { kind: 1, sourceId: 1, done: 1 },
      name: 'tasks_extract_active',
    },
    {
      key: { sourceId: 1, updatedAt: 1 },
      name: 'tasks_extract_source_updated_unique',
      unique: true,
      partialFilterExpression: { kind: 'statements_extract' },
    },
  ]);

  await db.collection('authors').createIndexes([
    {
      key: { firstname: 1, lastname: 1, middlename: 1 },
      name: 'authors_full_name_unique',
      unique: true,
    },
  ]);
}
