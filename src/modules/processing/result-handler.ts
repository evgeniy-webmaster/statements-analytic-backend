import { ObjectId, type Db } from 'mongodb';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementVectorPoint,
  StatementsVectorStore,
} from '../../integrations/vector-store.js';
import { extractTaskDocumentSchema, type ExtractTaskDocument } from '../analysis/validation.js';
import { createAuthorsService } from '../authors/service.js';
import { purgeStatementPairs } from '../pairs/cleanup.js';
import { createSourcesProcessingService, type SourceTaskEvents } from '../sources/service.js';
import { createStatementsService, type StatementInput } from '../statements/service.js';
import type { ExtractResult } from './validation.js';

const TASKS_COLLECTION = 'tasks';
const STATEMENTS_COLLECTION = 'statements';

export interface ProcessingResultHandlerDependencies {
  readonly db: Db;
  readonly embeddings: EmbeddingsClient;
  readonly vectorStore: StatementsVectorStore;
  readonly taskEvents: SourceTaskEvents;
  readonly now?: () => Date;
}

export interface ProcessingResultHandler {
  readonly handle: (result: ExtractResult) => Promise<void>;
}

export function createProcessingResultHandler(
  dependencies: ProcessingResultHandlerDependencies,
): ProcessingResultHandler {
  const sources = createSourcesProcessingService({ db: dependencies.db });
  const authors = createAuthorsService(dependencies.db);
  const statements = createStatementsService({ db: dependencies.db });
  const tasks = dependencies.db.collection<ExtractTaskDocument>(TASKS_COLLECTION);
  const statementDocuments = dependencies.db.collection<{ readonly _id: string }>(
    STATEMENTS_COLLECTION,
  );

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  async function previousStatementIds(sourceId: ObjectId): Promise<string[]> {
    const documents = await statementDocuments
      .find({ sourceId }, { projection: { _id: 1 } })
      .toArray();

    return documents.map((document) => document._id);
  }

  async function completeTask(
    task: ExtractTaskDocument,
    error: string | null,
    errorKind: ExtractTaskDocument['errorKind'],
  ): Promise<void> {
    if (task.done) {
      return;
    }

    const completion = await tasks.updateOne(
      { _id: task._id, done: false },
      { $set: { done: true, error, errorKind } },
    );

    if (completion.modifiedCount === 1) {
      await dependencies.taskEvents.notifySourceChanged(task.sourceId);
    }
  }

  return {
    async handle(result: ExtractResult): Promise<void> {
      const source = await sources.findDocumentById(result.sourceId);

      if (source === null || source.isArchived) {
        return;
      }

      if (source.updatedAt.toISOString() !== result.updatedAt) {
        return;
      }

      const taskDocument = await tasks.findOne({
        kind: 'statements_extract',
        sourceId: new ObjectId(result.sourceId),
        updatedAt: source.updatedAt,
      });

      if (taskDocument === null) {
        return;
      }

      const task = extractTaskDocumentSchema.parse(taskDocument);

      if (task.errorKind === 'terminated') {
        return;
      }

      const previousIds = await previousStatementIds(new ObjectId(result.sourceId));

      if (result.error === null) {
        const statementInputs: StatementInput[] = [];

        for (const statement of result.statements) {
          const authorId =
            statement.author === null ? null : await authors.resolve(statement.author);

          statementInputs.push({
            id: statement.id,
            authorId,
            text: statement.text,
            subtext: statement.subtext,
            sourceSegments: statement.sourceSegments,
            order: statement.order,
          });
        }

        await purgeStatementPairs(dependencies.db, previousIds, currentDate);
        await statements.replaceForSource(result.sourceId, statementInputs);

        const processedAt = currentDate();
        await sources.markProcessed(result.sourceId, processedAt);
        await completeTask(task, null, null);

        const vectors =
          statementInputs.length === 0
            ? []
            : await dependencies.embeddings.embedMany(
                statementInputs.map((statement) => statement.text),
              );
        const points: StatementVectorPoint[] = statementInputs.map((statement) => ({
          id: statement.id,
          sourceId: result.sourceId,
          researchId: null,
          authorId: statement.authorId?.toHexString() ?? null,
          text: statement.text,
        }));

        await dependencies.vectorStore.deleteBySource(result.sourceId);
        await dependencies.vectorStore.upsert(points, vectors);

        return;
      }

      await purgeStatementPairs(dependencies.db, previousIds, currentDate);
      await statements.replaceForSource(result.sourceId, []);

      const processedAt = currentDate();
      await sources.markProcessed(result.sourceId, processedAt);
      await completeTask(task, result.error, 'pipeline');
      await dependencies.vectorStore.deleteBySource(result.sourceId);
    },
  };
}
