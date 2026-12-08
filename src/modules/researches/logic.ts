import {
  toGraphQLPairType,
  toStoragePairType,
  type PairTypeStorage,
} from '../analysis/validation.js';
import type { AnalysisStatus } from './validation.js';

const pairTypeRank: Record<PairTypeStorage, number> = {
  contradiction: 0,
  double_standard: 1,
  time_shift: 2,
};

export function buildResearchTitle(existingCount: number): string {
  return `Исследование ${String(existingCount + 1)}`;
}

export interface SearchHistoryLike {
  readonly query: string;
  readonly sensitivity: number;
  readonly createdAt: Date;
}

/**
 * Вставляет запись истории в начало, удаляя прежнюю запись с той же парой
 * (`query`, `sensitivity`). Остальные записи сохраняются без ограничения числа.
 */
export function prependSearchHistory<T extends SearchHistoryLike>(
  history: readonly T[],
  entry: T,
): T[] {
  const rest = history.filter(
    (item) => item.query !== entry.query || item.sensitivity !== entry.sensitivity,
  );

  return [entry, ...rest];
}

export interface AnalysisPairRecord {
  readonly statementId: string;
  readonly type: PairTypeStorage;
}

export interface AnalysisTaskRecord {
  readonly type: PairTypeStorage;
  readonly statements: readonly { readonly statementId: string }[];
}

/**
 * Объединяет пары и завершённые задачи в состояния кнопок действий тезиса.
 * Учитываются только тезисы, которые сейчас входят в исследование.
 */
export function mergeAnalysisStatus(
  pairs: readonly AnalysisPairRecord[],
  completedTasks: readonly AnalysisTaskRecord[],
  statementIds: ReadonlySet<string>,
): AnalysisStatus[] {
  const statuses = new Map<string, AnalysisStatus>();

  function ensure(statementId: string, type: PairTypeStorage): AnalysisStatus {
    const key = `${statementId}:${type}`;
    const existing = statuses.get(key);

    if (existing !== undefined) {
      return existing;
    }

    const created: AnalysisStatus = {
      statementId,
      type: toGraphQLPairType(type),
      hasPairs: false,
      taskDone: false,
    };
    statuses.set(key, created);

    return created;
  }

  for (const pair of pairs) {
    if (!statementIds.has(pair.statementId)) {
      continue;
    }

    ensure(pair.statementId, pair.type).hasPairs = true;
  }

  for (const task of completedTasks) {
    for (const statement of task.statements) {
      if (!statementIds.has(statement.statementId)) {
        continue;
      }

      ensure(statement.statementId, task.type).taskDone = true;
    }
  }

  return [...statuses.values()].sort((left, right) => {
    const byStatement = left.statementId.localeCompare(right.statementId);

    if (byStatement !== 0) {
      return byStatement;
    }

    return pairTypeRank[toStoragePairType(left.type)] - pairTypeRank[toStoragePairType(right.type)];
  });
}

export interface OrderedStatementLike {
  readonly id: string;
  readonly sourceId: string | null;
  readonly order: number;
}

/**
 * Порядок тезисов при пустом поисковом запросе: сначала тезисы источников
 * в порядке `sourceIds`, внутри источника — по `order`, затем тезисы,
 * созданные в исследовании, по `order`.
 */
export function sortResearchStatements<T extends OrderedStatementLike>(
  statements: readonly T[],
  sourceIds: readonly string[],
): T[] {
  const sourceRanks = new Map(sourceIds.map((sourceId, index) => [sourceId, index]));

  const fromSources = statements
    .filter((statement) => statement.sourceId !== null)
    .sort((left, right) => {
      const leftRank = sourceRanks.get(left.sourceId ?? '') ?? Number.MAX_SAFE_INTEGER;
      const rightRank = sourceRanks.get(right.sourceId ?? '') ?? Number.MAX_SAFE_INTEGER;

      return leftRank - rightRank || left.order - right.order || left.id.localeCompare(right.id);
    });

  const fromResearch = statements
    .filter((statement) => statement.sourceId === null)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));

  return [...fromSources, ...fromResearch];
}
