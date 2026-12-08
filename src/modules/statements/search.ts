import { ObjectId, type Db } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import { toStatement } from './service.js';
import {
  searchStatementsInputSchema,
  type SearchStatementsInput,
  type Statement,
  type StatementDocument,
} from './validation.js';

const SOURCES_COLLECTION = 'sources';
const STATEMENTS_COLLECTION = 'statements';

export interface StatementSearchDependencies {
  readonly db: Db;
  readonly embeddings: EmbeddingsClient;
  readonly vectorStore: StatementsVectorStore;
}

export interface StatementSearchService {
  readonly search: (input: SearchStatementsInput, scope: AccessScope) => Promise<Statement[]>;
}

export function createStatementSearchService(
  dependencies: StatementSearchDependencies,
): StatementSearchService {
  const sources = dependencies.db.collection(SOURCES_COLLECTION);
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);

  return {
    async search(input: SearchStatementsInput, scope: AccessScope): Promise<Statement[]> {
      const parsed = searchStatementsInputSchema.parse(input);
      const source = await sources.findOne(
        {
          _id: new ObjectId(parsed.sourceId),
          isArchived: false,
          ...(scope.isAdmin ? {} : { userId: scope.userId }),
        },
        { projection: { _id: 1 } },
      );

      if (source === null) {
        return [];
      }

      const sourceId = source._id.toHexString();
      const vector = await dependencies.embeddings.embed(parsed.query);
      const hits = await dependencies.vectorStore.search({
        vector,
        limit: parsed.limit,
        score: parsed.score,
        sourceIds: [sourceId],
      });

      if (hits.length === 0) {
        return [];
      }

      const documents = await statements
        .find({
          _id: { $in: hits.map((hit) => hit.id) },
          sourceId: new ObjectId(sourceId),
        })
        .toArray();
      const byId = new Map(documents.map((document) => [document._id, document]));

      return hits
        .map((hit) => byId.get(hit.id))
        .filter((document): document is StatementDocument => document !== undefined)
        .map(toStatement);
    },
  };
}
