import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import type { EmbeddingsClient } from '../../integrations/embeddings.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import type { StatementDocument } from '../statements/validation.js';
import { sortResearchStatements } from './logic.js';
import { researchOwnerFilter } from './service.js';
import {
  researchDocumentSchema,
  searchResearchStatementsInputSchema,
  statementSearchResultSchema,
  type ResearchDocument,
  type SearchResearchStatementsInput,
  type StatementSearchItem,
  type StatementSearchResult,
} from './validation.js';

const RESEARCHES_COLLECTION = 'researches';
const SOURCES_COLLECTION = 'sources';
const STATEMENTS_COLLECTION = 'statements';

interface SourceRecord {
  readonly _id: ObjectId;
  readonly userId: string;
  readonly isArchived: boolean;
}

interface OrderedStatement {
  readonly id: string;
  readonly sourceId: string | null;
  readonly order: number;
  readonly document: StatementDocument;
}

export interface ResearchSearchDependencies {
  readonly db: Db;
  readonly embeddings: EmbeddingsClient;
  readonly vectorStore: StatementsVectorStore;
}

export interface ResearchSearchService {
  readonly search: (
    input: SearchResearchStatementsInput,
    scope: AccessScope,
  ) => Promise<StatementSearchResult>;
}

function toSearchItem(document: StatementDocument, score: number | null): StatementSearchItem {
  return {
    id: document._id,
    text: document.text,
    sourceId: document.sourceId?.toHexString() ?? null,
    researchId: document.researchId?.toHexString() ?? null,
    authorId: document.authorId?.toHexString() ?? null,
    order: document.order,
    score,
  };
}

export function createResearchSearchService(
  dependencies: ResearchSearchDependencies,
): ResearchSearchService {
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const sources = dependencies.db.collection<SourceRecord>(SOURCES_COLLECTION);
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);

  return {
    async search(
      input: SearchResearchStatementsInput,
      scope: AccessScope,
    ): Promise<StatementSearchResult> {
      const parsed = searchResearchStatementsInputSchema.parse(input);
      const researchDocument = await researches.findOne({
        _id: new ObjectId(parsed.researchId),
        ...researchOwnerFilter(scope),
      });

      if (researchDocument === null) {
        throw notFoundError('Research');
      }

      const research = researchDocumentSchema.parse(researchDocument);
      const sourceDocuments =
        research.sourceIds.length === 0
          ? []
          : await sources
              .find({
                _id: { $in: [...research.sourceIds] },
                isArchived: false,
                ...(scope.isAdmin ? {} : { userId: scope.userId }),
              })
              .toArray();
      const sourceById = new Map(
        sourceDocuments.map((source) => [source._id.toHexString(), source]),
      );
      const availableSourceIds = research.sourceIds
        .map((sourceId) => sourceById.get(sourceId.toHexString()))
        .filter((source): source is SourceRecord => source !== undefined)
        .map((source) => source._id);

      const conditions: Filter<StatementDocument>[] = [{ researchId: research._id }];

      if (availableSourceIds.length > 0) {
        conditions.push({ sourceId: { $in: availableSourceIds } });
      }

      const statementDocuments = await statements.find({ $or: conditions }).toArray();
      const byId = new Map(statementDocuments.map((document) => [document._id, document]));
      const pinnedIds = new Set(research.pinnedStatementIds);
      const query = parsed.query ?? '';
      const pinned = parsed.pinned ?? null;

      if (query.length === 0) {
        const ordered: OrderedStatement[] = sortResearchStatements(
          statementDocuments.map((document) => ({
            id: document._id,
            sourceId: document.sourceId?.toHexString() ?? null,
            order: document.order,
            document,
          })),
          availableSourceIds.map((sourceId) => sourceId.toHexString()),
        );

        let filtered = ordered;

        if (pinned === true) {
          filtered = research.pinnedStatementIds
            .map((id) => byId.get(id))
            .filter((document): document is StatementDocument => document !== undefined)
            .map((document) => ({
              id: document._id,
              sourceId: document.sourceId?.toHexString() ?? null,
              order: document.order,
              document,
            }));
        } else if (pinned === false) {
          filtered = ordered.filter((statement) => !pinnedIds.has(statement.id));
        }

        const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);

        return statementSearchResultSchema.parse({
          items: page.map((statement) => toSearchItem(statement.document, null)),
          total: filtered.length,
        });
      }

      if (statementDocuments.length === 0) {
        return { items: [], total: 0 };
      }

      const vector = await dependencies.embeddings.embed(query);
      const hits = await dependencies.vectorStore.search({
        vector,
        limit: statementDocuments.length,
        score: parsed.sensitivity / 100,
        sourceIds: availableSourceIds.map((sourceId) => sourceId.toHexString()),
        researchId: research._id.toHexString(),
      });
      const filtered = hits
        .filter((hit) => {
          if (!byId.has(hit.id)) {
            return false;
          }

          if (pinned === true) {
            return pinnedIds.has(hit.id);
          }

          if (pinned === false) {
            return !pinnedIds.has(hit.id);
          }

          return true;
        })
        .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));

      const ordered =
        pinned === true
          ? ((): Array<{ readonly id: string; readonly score: number }> => {
              const byHitId = new Map(filtered.map((hit) => [hit.id, hit]));

              return research.pinnedStatementIds
                .map((id) => byHitId.get(id))
                .filter((hit): hit is (typeof filtered)[number] => hit !== undefined);
            })()
          : filtered;
      const page = ordered.slice(parsed.offset, parsed.offset + parsed.limit);
      const items = page.map((hit) => {
        const document = byId.get(hit.id);

        if (document === undefined) {
          throw new Error('Vector search returned an unknown statement');
        }

        return toSearchItem(document, hit.score);
      });

      return statementSearchResultSchema.parse({
        items,
        total: filtered.length,
      });
    },
  };
}
