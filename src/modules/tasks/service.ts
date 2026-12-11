import type { Db } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import type { TaskDocument } from '../analysis/validation.js';
import type { ResearchDocument } from '../researches/validation.js';

const TASKS_COLLECTION = 'tasks';
const RESEARCHES_COLLECTION = 'researches';

export interface TasksServiceDependencies {
  readonly db: Db;
}

export interface TasksService {
  readonly hasActiveTasks: (scope: AccessScope) => Promise<boolean>;
}

/**
 * Проверяет, есть ли у пользователя незавершённая задача анализа
 * хотя бы в одном из его исследований.
 */
export async function hasActiveTasksForUser(db: Db, userId: string): Promise<boolean> {
  const researches = db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const tasks = db.collection<TaskDocument>(TASKS_COLLECTION);
  const ownedResearches = await researches.find({ userId }, { projection: { _id: 1 } }).toArray();

  if (ownedResearches.length === 0) {
    return false;
  }

  const activeTask = await tasks.findOne(
    {
      researchId: { $in: ownedResearches.map((research) => research._id) },
      done: false,
    },
    { projection: { _id: 1 } },
  );

  return activeTask !== null;
}

export function createTasksService(dependencies: TasksServiceDependencies): TasksService {
  return {
    async hasActiveTasks(scope: AccessScope): Promise<boolean> {
      return hasActiveTasksForUser(dependencies.db, scope.userId);
    },
  };
}
