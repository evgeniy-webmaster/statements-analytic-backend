import type { Db, Filter, ObjectId } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import type { TaskKind } from '../analysis/validation.js';
import type { ResearchDocument } from '../researches/validation.js';
import type { SourceDocument } from '../sources/validation.js';

const TASKS_COLLECTION = 'tasks';
const RESEARCHES_COLLECTION = 'researches';
const SOURCES_COLLECTION = 'sources';

interface TaskActivityRecord {
  readonly kind: TaskKind;
  readonly done: boolean;
  readonly researchId?: ObjectId;
  readonly sourceId?: ObjectId;
}

export interface TasksServiceDependencies {
  readonly db: Db;
}

export interface TasksService {
  readonly hasActiveTasks: (scope: AccessScope) => Promise<boolean>;
}

/**
 * Проверяет, есть ли у пользователя незавершённая задача любого вида:
 * поиск пар по доступным исследованиям или извлечение тезисов по доступным
 * неархивным источникам. Для администратора доступны все исследования и источники.
 */
export async function hasActiveTasksForUser(
  db: Db,
  userId: string,
  isAdmin = false,
): Promise<boolean> {
  const researches = db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const sources = db.collection<SourceDocument>(SOURCES_COLLECTION);
  const tasks = db.collection<TaskActivityRecord>(TASKS_COLLECTION);

  const [accessibleResearches, accessibleSources] = await Promise.all([
    researches.find(isAdmin ? {} : { userId }, { projection: { _id: 1 } }).toArray(),
    sources
      .find({ isArchived: false, ...(isAdmin ? {} : { userId }) }, { projection: { _id: 1 } })
      .toArray(),
  ]);

  const conditions: Filter<TaskActivityRecord>[] = [];

  if (accessibleResearches.length > 0) {
    conditions.push({
      kind: 'pairs_search',
      done: false,
      researchId: { $in: accessibleResearches.map((research) => research._id) },
    });
  }

  if (accessibleSources.length > 0) {
    conditions.push({
      kind: 'statements_extract',
      done: false,
      sourceId: { $in: accessibleSources.map((source) => source._id) },
    });
  }

  if (conditions.length === 0) {
    return false;
  }

  const activeTask = await tasks.findOne({ $or: conditions }, { projection: { _id: 1 } });

  return activeTask !== null;
}

export function createTasksService(dependencies: TasksServiceDependencies): TasksService {
  return {
    async hasActiveTasks(scope: AccessScope): Promise<boolean> {
      return hasActiveTasksForUser(dependencies.db, scope.userId, scope.isAdmin);
    },
  };
}
