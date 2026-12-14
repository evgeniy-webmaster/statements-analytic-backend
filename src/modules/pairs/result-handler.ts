import { ObjectId, type Db } from 'mongodb';
import { pairsTaskDocumentSchema, type PairsTaskDocument } from '../analysis/validation.js';
import type { ResearchDocument } from '../researches/validation.js';
import type { StatementDocument } from '../statements/validation.js';
import type { TaskEventsPublisher } from '../tasks/events.js';
import type { PairSearchResultMessage, StatementPairDocument } from './validation.js';

const TASKS_COLLECTION = 'tasks';
const RESEARCHES_COLLECTION = 'researches';
const STATEMENTS_COLLECTION = 'statements';
const STATEMENTS_PAIRS_COLLECTION = 'statementsPairs';

export interface PairResultHandlerDependencies {
  readonly db: Db;
  readonly taskEvents: TaskEventsPublisher;
  readonly now?: () => Date;
}

export interface PairResultHandler {
  readonly handle: (result: PairSearchResultMessage) => Promise<void>;
}

export function createPairResultHandler(
  dependencies: PairResultHandlerDependencies,
): PairResultHandler {
  const tasks = dependencies.db.collection<PairsTaskDocument>(TASKS_COLLECTION);
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const statementsPairs = dependencies.db.collection<StatementPairDocument>(
    STATEMENTS_PAIRS_COLLECTION,
  );

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  async function activeStatementIds(
    task: PairsTaskDocument,
    pairs: PairSearchResultMessage['pairs'],
  ): Promise<Set<string>> {
    const ids = [...new Set(pairs.map((pair) => pair.statement2Id))];

    if (ids.length === 0) {
      return new Set();
    }

    const research = await researches.findOne({ _id: task.researchId });

    if (research === null) {
      return new Set();
    }

    const conditions: Record<string, unknown>[] = [{ researchId: task.researchId }];

    if (research.sourceIds.length > 0) {
      conditions.push({ sourceId: { $in: research.sourceIds } });
    }

    const documents = await statements.find({ _id: { $in: ids }, $or: conditions }).toArray();

    return new Set(documents.map((document) => document._id));
  }

  return {
    async handle(result: PairSearchResultMessage): Promise<void> {
      const task = await tasks.findOne({ _id: new ObjectId(result.taskId) });

      if (task === null) {
        return;
      }

      const parsedTask = pairsTaskDocumentSchema.parse(task);
      const entry = parsedTask.statements.find(
        (statement) => statement.statementId === result.statementId,
      );

      if (entry === undefined || entry.done) {
        return;
      }

      if (result.error === null) {
        const active = await activeStatementIds(parsedTask, result.pairs);
        const snapshot = entry.candidates === undefined ? null : new Set(entry.candidates);
        const uniquePairs = new Map<
          string,
          { readonly statement2Id: string; readonly explanation: string | null }
        >();

        for (const pair of result.pairs) {
          if (
            pair.statement2Id === result.statementId ||
            !active.has(pair.statement2Id) ||
            (snapshot !== null && !snapshot.has(pair.statement2Id))
          ) {
            continue;
          }

          if (!uniquePairs.has(pair.statement2Id)) {
            uniquePairs.set(pair.statement2Id, pair);
          }
        }

        for (const pair of uniquePairs.values()) {
          await statementsPairs.updateOne(
            {
              researchId: parsedTask.researchId,
              type: parsedTask.type,
              statement1Id: result.statementId,
              statement2Id: pair.statement2Id,
            },
            {
              $set: { explanation: pair.explanation },
              $setOnInsert: {
                note: null,
                pinOrder: null,
                createdAt: currentDate(),
              },
            },
            { upsert: true },
          );
        }
      }

      const set: Record<string, unknown> = {
        'statements.$[entry].done': true,
      };

      if (result.error !== null) {
        set['statements.$[entry].error'] = result.error;
      }

      await tasks.updateOne(
        {
          _id: parsedTask._id,
          statements: {
            $elemMatch: { statementId: result.statementId, done: false },
          },
        },
        {
          $set: set,
          $inc: {
            'usage.inputTokens': result.usage.inputTokens,
            'usage.cachedInputTokens': result.usage.cachedInputTokens,
            'usage.outputTokens': result.usage.outputTokens,
            'usage.reasoningTokens': result.usage.reasoningTokens,
          },
        },
        {
          arrayFilters: [{ 'entry.statementId': result.statementId, 'entry.done': false }],
        },
      );

      const updated = await tasks.findOne({ _id: parsedTask._id });

      if (
        updated !== null &&
        !updated.done &&
        updated.statements.every((statement) => statement.done)
      ) {
        const completion = await tasks.updateOne(
          { _id: updated._id, done: false },
          { $set: { done: true } },
        );

        if (completion.modifiedCount === 1) {
          await dependencies.taskEvents.notifyResearchChanged(updated.researchId);
        }
      }
    },
  };
}
