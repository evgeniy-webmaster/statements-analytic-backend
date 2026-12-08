import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import { researchDocumentSchema, type ResearchDocument } from '../researches/validation.js';
import { researchOwnerFilter } from '../researches/service.js';
import { toStatement } from '../statements/service.js';
import type { StatementDocument } from '../statements/validation.js';
import type { StatementCandidate } from './validation.js';

const RESEARCHES_COLLECTION = 'researches';
const SOURCES_COLLECTION = 'sources';
const STATEMENTS_COLLECTION = 'statements';

interface SourceRecord {
  readonly _id: ObjectId;
}

export interface ResearchAnalysisContext {
  readonly research: ResearchDocument;
  readonly sourceIds: readonly string[];
  readonly statements: ReadonlyMap<string, StatementDocument>;
}

export interface CandidateAnalysisDependencies {
  readonly db: Db;
  readonly vectorStore: StatementsVectorStore;
}

export interface StatementWithCandidates {
  readonly statementId: string;
  readonly text: string;
  readonly candidates: readonly {
    readonly statementId: string;
    readonly text: string;
  }[];
}

export interface CandidateAnalysisService {
  readonly loadContext: (
    researchId: string,
    scope: AccessScope,
  ) => Promise<ResearchAnalysisContext>;
  readonly candidatesFor: (
    context: ResearchAnalysisContext,
    statementId: string,
    sensitivity: number,
  ) => Promise<StatementCandidate[]>;
  readonly candidatesForStatements: (
    context: ResearchAnalysisContext,
    statementIds: readonly string[],
    sensitivity: number,
  ) => Promise<StatementWithCandidates[]>;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function createCandidateAnalysisService(
  dependencies: CandidateAnalysisDependencies,
): CandidateAnalysisService {
  const researches = dependencies.db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const sources = dependencies.db.collection<SourceRecord>(SOURCES_COLLECTION);
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);

  async function loadContext(
    researchId: string,
    scope: AccessScope,
  ): Promise<ResearchAnalysisContext> {
    const researchDocument = await researches.findOne({
      _id: new ObjectId(researchId),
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
    const sourceIds = research.sourceIds
      .map((sourceId) => sourceDocuments.find((source) => source._id.equals(sourceId)))
      .filter((source): source is SourceRecord => source !== undefined)
      .map((source) => source._id.toHexString());

    const conditions: Filter<StatementDocument>[] = [{ researchId: research._id }];

    if (sourceIds.length > 0) {
      conditions.push({ sourceId: { $in: sourceIds.map((sourceId) => new ObjectId(sourceId)) } });
    }

    const statementDocuments = await statements.find({ $or: conditions }).toArray();

    return {
      research,
      sourceIds,
      statements: new Map(statementDocuments.map((document) => [document._id, document])),
    };
  }

  async function candidatesFor(
    context: ResearchAnalysisContext,
    statementId: string,
    sensitivity: number,
  ): Promise<StatementCandidate[]> {
    if (!context.statements.has(statementId)) {
      throw notFoundError('Statement');
    }

    const vector = await dependencies.vectorStore.getVector(statementId);

    if (vector === null) {
      return [];
    }

    const hits = await dependencies.vectorStore.search({
      vector,
      limit: Math.max(context.statements.size, 1),
      score: sensitivity / 100,
      sourceIds: [...context.sourceIds],
      researchId: context.research._id.toHexString(),
    });

    return hits
      .filter((hit) => hit.id !== statementId && context.statements.has(hit.id))
      .sort((left, right) => left.score - right.score || left.id.localeCompare(right.id))
      .map((hit) => {
        const document = context.statements.get(hit.id);

        if (document === undefined) {
          throw new Error('Vector search returned an unknown statement');
        }

        return {
          statement: toStatement(document),
          score: hit.score,
        };
      });
  }

  async function candidatesForStatements(
    context: ResearchAnalysisContext,
    statementIds: readonly string[],
    sensitivity: number,
  ): Promise<StatementWithCandidates[]> {
    const orderedIds = unique(statementIds);
    const result: StatementWithCandidates[] = [];

    for (const statementId of orderedIds) {
      const document = context.statements.get(statementId);

      if (document === undefined) {
        throw notFoundError('Statement');
      }

      const candidates = await candidatesFor(context, statementId, sensitivity);

      result.push({
        statementId,
        text: document.text,
        candidates: candidates.map((candidate) => ({
          statementId: candidate.statement.id,
          text: candidate.statement.text,
        })),
      });
    }

    return result;
  }

  return {
    loadContext,
    candidatesFor,
    candidatesForStatements,
  };
}
