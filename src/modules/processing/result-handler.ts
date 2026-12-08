import { ObjectId, type Db } from 'mongodb';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type {
  StatementVectorPoint,
  StatementsVectorStore,
} from '../../integrations/vector-store.js';
import { createAuthorsService } from '../authors/service.js';
import { purgeStatementPairs } from '../pairs/cleanup.js';
import { createSourcesProcessingService } from '../sources/service.js';
import { createStatementsService, type StatementInput } from '../statements/service.js';
import type { ExtractResult } from './validation.js';

export interface ProcessingResultHandlerDependencies {
  readonly db: Db;
  readonly embeddings: EmbeddingsClient;
  readonly vectorStore: StatementsVectorStore;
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

  return {
    async handle(result: ExtractResult): Promise<void> {
      const source = await sources.findDocumentById(result.sourceId);

      if (source === null) {
        return;
      }

      if (source.updatedAt.toISOString() !== result.updatedAt) {
        return;
      }

      if (result.error !== null) {
        await sources.markFailed(result.sourceId);
        return;
      }

      const statementInputs: StatementInput[] = [];

      for (const statement of result.statements) {
        const authorId = statement.author === null ? null : await authors.resolve(statement.author);

        statementInputs.push({
          id: statement.id,
          authorId,
          text: statement.text,
          subtext: statement.subtext,
          sourceSegments: statement.sourceSegments,
          order: statement.order,
        });
      }

      const previousStatements = await dependencies.db
        .collection<{ readonly _id: string }>('statements')
        .find({ sourceId: new ObjectId(result.sourceId) }, { projection: { _id: 1 } })
        .toArray();

      await purgeStatementPairs(
        dependencies.db,
        previousStatements.map((statement) => statement._id),
      );
      await statements.replaceForSource(result.sourceId, statementInputs);

      const processedAt = dependencies.now?.() ?? new Date();
      await sources.markProcessed(result.sourceId, processedAt);

      const vectors = await dependencies.embeddings.embedMany(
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
    },
  };
}
