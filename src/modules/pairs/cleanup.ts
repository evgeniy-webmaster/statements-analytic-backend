import type { Db, ObjectId, UpdateFilter } from 'mongodb';
import type { PairTypeStorage } from '../analysis/validation.js';
import {
  researchDocumentSchema,
  type PinnedStatementsByTypeDocument,
  type ResearchDocument,
} from '../researches/validation.js';
import { statementPairDocumentSchema, type StatementPairDocument } from './validation.js';

const STATEMENTS_PAIRS_COLLECTION = 'statementsPairs';
const RESEARCHES_COLLECTION = 'researches';

interface Boundary {
  readonly researchId: ObjectId;
  readonly type: PairTypeStorage;
  readonly statement1Id: string;
}

function boundaryKey(boundary: Boundary): string {
  return `${boundary.researchId.toHexString()}:${boundary.type}:${boundary.statement1Id}`;
}

async function prunePinnedStatementsByType(
  db: Db,
  research: ResearchDocument,
): Promise<PinnedStatementsByTypeDocument> {
  const pairs = db.collection<StatementPairDocument>(STATEMENTS_PAIRS_COLLECTION);

  async function prune(ids: readonly string[], type: PairTypeStorage): Promise<string[]> {
    if (ids.length === 0) {
      return [];
    }

    const documents = await pairs
      .find({
        researchId: research._id,
        type,
        statement1Id: { $in: ids },
      })
      .toArray();
    const withPairs = new Set(documents.map((pair) => pair.statement1Id));

    return ids.filter((id) => withPairs.has(id));
  }

  return {
    contradiction: await prune(research.pinnedStatementsByType.contradiction, 'contradiction'),
    doubleStandard: await prune(research.pinnedStatementsByType.doubleStandard, 'double_standard'),
  };
}

async function renumberBoundary(db: Db, boundary: Boundary): Promise<void> {
  const pairs = db.collection<StatementPairDocument>(STATEMENTS_PAIRS_COLLECTION);
  const remaining = await pairs
    .find({
      researchId: boundary.researchId,
      type: boundary.type,
      statement1Id: boundary.statement1Id,
      pinOrder: { $ne: null },
    })
    .sort({ pinOrder: 1, _id: 1 })
    .toArray();
  let pinOrder = 1;

  for (const pair of remaining) {
    await pairs.updateOne({ _id: pair._id }, { $set: { pinOrder } });
    pinOrder += 1;
  }
}

/**
 * Удаляет пары, ссылающиеся на тезисы, которые перестали быть частью исследования,
 * и обслуживает связанные закрепления. Используется при повторной обработке источника.
 */
export async function purgeStatementPairs(
  db: Db,
  statementIds: readonly string[],
  now: () => Date = () => new Date(),
): Promise<void> {
  const ids = [...new Set(statementIds)];

  if (ids.length === 0) {
    return;
  }

  const pairs = db.collection<StatementPairDocument>(STATEMENTS_PAIRS_COLLECTION);
  const researches = db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const affected = await pairs
    .find({
      $or: [{ statement1Id: { $in: ids } }, { statement2Id: { $in: ids } }],
    })
    .toArray();

  if (affected.length === 0) {
    return;
  }

  const parsedAffected = affected.map((pair) => statementPairDocumentSchema.parse(pair));
  const boundaries = new Map<string, Boundary>();
  const researchIds = new Map<string, ObjectId>();
  const removedPairIds = parsedAffected.map((pair) => pair._id.toHexString());

  for (const pair of parsedAffected) {
    const boundary: Boundary = {
      researchId: pair.researchId,
      type: pair.type,
      statement1Id: pair.statement1Id,
    };
    boundaries.set(boundaryKey(boundary), boundary);
    researchIds.set(pair.researchId.toHexString(), pair.researchId);
  }

  await pairs.deleteMany({ _id: { $in: parsedAffected.map((pair) => pair._id) } });

  const removedStatements = new Set(ids);
  const removedPairs = new Set(removedPairIds);

  for (const researchId of researchIds.values()) {
    const document = await researches.findOne({ _id: researchId });

    if (document === null) {
      continue;
    }

    const research = researchDocumentSchema.parse(document);
    const pinnedStatementsByType = await prunePinnedStatementsByType(db, research);
    const update: UpdateFilter<ResearchDocument> = {
      $set: {
        pinnedStatementIds: research.pinnedStatementIds.filter((id) => !removedStatements.has(id)),
        pinnedStatementsByType,
        selectedPairIds: research.selectedPairIds.filter(
          (pairId) => !removedPairs.has(pairId.toHexString()),
        ),
        updatedAt: now(),
      },
    };

    await researches.updateOne({ _id: research._id }, update);
  }

  for (const boundary of boundaries.values()) {
    await renumberBoundary(db, boundary);
  }
}
