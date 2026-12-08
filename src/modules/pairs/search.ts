import { type Db } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { conflictError } from '../../graphql/errors.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import { toStoragePairType } from '../analysis/validation.js';
import { toStatement } from '../statements/service.js';
import { createCandidateAnalysisService, type ResearchAnalysisContext } from './analysis.js';
import {
  statementCandidatesInputSchema,
  statementPairDocumentSchema,
  statementPairSchema,
  statementPairsInputSchema,
  statementPairsResultSchema,
  statementsWithPairsInputSchema,
  statementsWithPairsResultSchema,
  type StatementCandidate,
  type StatementPair,
  type StatementCandidatesInput,
  type StatementPairDocument,
  type StatementPairsInput,
  type StatementPairsResult,
  type StatementsWithPairsInput,
  type StatementsWithPairsResult,
} from './validation.js';

const STATEMENTS_PAIRS_COLLECTION = 'statementsPairs';

interface PairWithStatements {
  readonly pair: StatementPairDocument;
  readonly createdAt: number;
}

export interface PairsSearchDependencies {
  readonly db: Db;
  readonly vectorStore: StatementsVectorStore;
}

export interface PairsSearchService {
  readonly candidates: (
    input: StatementCandidatesInput,
    scope: AccessScope,
  ) => Promise<StatementCandidate[]>;
  readonly statementPairs: (
    input: StatementPairsInput,
    scope: AccessScope,
  ) => Promise<StatementPairsResult>;
  readonly statementsWithPairs: (
    input: StatementsWithPairsInput,
    scope: AccessScope,
  ) => Promise<StatementsWithPairsResult>;
}

function matchesQuery(text: string, query: string): boolean {
  return query.length === 0 || text.toLowerCase().includes(query.toLowerCase());
}

export function createPairsSearchService(
  dependencies: PairsSearchDependencies,
): PairsSearchService {
  const statementsPairs = dependencies.db.collection<StatementPairDocument>(
    STATEMENTS_PAIRS_COLLECTION,
  );
  const candidates = createCandidateAnalysisService({
    db: dependencies.db,
    vectorStore: dependencies.vectorStore,
  });

  async function loadPairs(
    context: ResearchAnalysisContext,
    type: StatementPairDocument['type'],
    statement1Id?: string,
  ): Promise<PairWithStatements[]> {
    const pairs = await statementsPairs
      .find({
        researchId: context.research._id,
        type,
        ...(statement1Id === undefined ? {} : { statement1Id }),
      })
      .toArray();

    return pairs
      .map((pair) => statementPairDocumentSchema.parse(pair))
      .filter(
        (pair) =>
          context.statements.has(pair.statement1Id) && context.statements.has(pair.statement2Id),
      )
      .map((pair) => ({ pair, createdAt: pair.createdAt.getTime() }));
  }

  function toPairOutput(
    context: ResearchAnalysisContext,
    pair: StatementPairDocument,
  ): StatementPair {
    const statement1 = context.statements.get(pair.statement1Id);
    const statement2 = context.statements.get(pair.statement2Id);

    if (statement1 === undefined || statement2 === undefined) {
      throw new Error('Pair references an unavailable statement');
    }

    return statementPairSchema.parse({
      id: pair._id.toHexString(),
      statement1: toStatement(statement1),
      statement2: toStatement(statement2),
      explanation: pair.explanation,
      pinOrder: pair.pinOrder,
      note: pair.note,
    });
  }

  return {
    async candidates(
      input: StatementCandidatesInput,
      scope: AccessScope,
    ): Promise<StatementCandidate[]> {
      const parsed = statementCandidatesInputSchema.parse(input);
      const context = await candidates.loadContext(parsed.researchId, scope);

      return candidates.candidatesFor(context, parsed.statementId, parsed.sensitivity);
    },

    async statementPairs(
      input: StatementPairsInput,
      scope: AccessScope,
    ): Promise<StatementPairsResult> {
      const parsed = statementPairsInputSchema.parse(input);
      const context = await candidates.loadContext(parsed.researchId, scope);
      const type = toStoragePairType(parsed.type);
      const pinned = parsed.pinned ?? null;
      const query = parsed.query ?? '';
      const all = await loadPairs(context, type, parsed.statementId);
      const filtered = all
        .filter(({ pair }) => {
          if (pinned === true && pair.pinOrder === null) {
            return false;
          }

          if (pinned === false && pair.pinOrder !== null) {
            return false;
          }

          const statement2 = context.statements.get(pair.statement2Id);

          return statement2 !== undefined && matchesQuery(statement2.text, query);
        })
        .sort((left, right) => {
          if (pinned === true) {
            return (
              (left.pair.pinOrder ?? 0) - (right.pair.pinOrder ?? 0) ||
              left.pair._id.toHexString().localeCompare(right.pair._id.toHexString())
            );
          }

          const byCreatedAt = left.createdAt - right.createdAt;

          return (
            (parsed.sortDesc ? -byCreatedAt : byCreatedAt) ||
            left.pair._id.toHexString().localeCompare(right.pair._id.toHexString())
          );
        });
      const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);

      return statementPairsResultSchema.parse({
        items: page.map(({ pair }) => toPairOutput(context, pair)),
        total: filtered.length,
      });
    },

    async statementsWithPairs(
      input: StatementsWithPairsInput,
      scope: AccessScope,
    ): Promise<StatementsWithPairsResult> {
      const parsed = statementsWithPairsInputSchema.parse(input);

      if (parsed.type === 'TIME_SHIFT') {
        throw conflictError('Панель результатов для типа TIME_SHIFT не реализуется');
      }

      const context = await candidates.loadContext(parsed.researchId, scope);
      const type = toStoragePairType(parsed.type);
      const pinned = parsed.pinned ?? null;
      const query = parsed.query ?? '';
      const key = parsed.type === 'CONTRADICTION' ? 'contradiction' : 'doubleStandard';
      const pinnedIds = new Set(context.research.pinnedStatementsByType[key]);
      const all = await loadPairs(context, type);
      const grouped = new Map<
        string,
        {
          readonly statementId: string;
          readonly pairsCount: number;
          readonly firstCreatedAt: number;
        }
      >();

      for (const { pair, createdAt } of all) {
        const existing = grouped.get(pair.statement1Id);
        const statement = context.statements.get(pair.statement1Id);

        if (statement === undefined) {
          continue;
        }

        if (existing === undefined) {
          grouped.set(pair.statement1Id, {
            statementId: pair.statement1Id,
            pairsCount: 1,
            firstCreatedAt: createdAt,
          });
        } else {
          grouped.set(pair.statement1Id, {
            ...existing,
            pairsCount: existing.pairsCount + 1,
            firstCreatedAt: Math.min(existing.firstCreatedAt, createdAt),
          });
        }
      }

      const filtered = [...grouped.values()].filter((entry) => {
        if (pinned === true && !pinnedIds.has(entry.statementId)) {
          return false;
        }

        if (pinned === false && pinnedIds.has(entry.statementId)) {
          return false;
        }

        const statement = context.statements.get(entry.statementId);

        return statement !== undefined && matchesQuery(statement.text, query);
      });
      const ordered =
        pinned === true
          ? context.research.pinnedStatementsByType[key]
              .map((statementId) => filtered.find((entry) => entry.statementId === statementId))
              .filter((entry): entry is (typeof filtered)[number] => entry !== undefined)
          : filtered.sort((left, right) => {
              const byCreatedAt = left.firstCreatedAt - right.firstCreatedAt;

              return (
                (parsed.sortDesc ? -byCreatedAt : byCreatedAt) ||
                left.statementId.localeCompare(right.statementId)
              );
            });
      const page = ordered.slice(parsed.offset, parsed.offset + parsed.limit);
      const items = page.map((entry) => {
        const statement = context.statements.get(entry.statementId);

        if (statement === undefined) {
          throw new Error('Pair references an unavailable statement');
        }

        return {
          statement: toStatement(statement),
          pairsCount: entry.pairsCount,
        };
      });

      return statementsWithPairsResultSchema.parse({
        items,
        total: filtered.length,
      });
    },
  };
}
