import type { Db, ObjectId } from 'mongodb';
import { purgeStatementPairs } from '../pairs/cleanup.js';
import { researchDocumentSchema, type ResearchDocument } from '../researches/validation.js';

const RESEARCHES_COLLECTION = 'researches';

/**
 * Исключает источник из всех исследований по правилам удаления источника из исследования:
 * удаляет пары с его тезисами, обслуживает закрепления и выбранные пары, убирает источник
 * из состава исследования и обновляет `updatedAt`.
 */
export async function removeSourceFromResearches(
  db: Db,
  sourceId: ObjectId,
  statementIds: readonly string[],
  now: Date,
): Promise<void> {
  await purgeStatementPairs(db, statementIds, () => now);

  const researches = db.collection<ResearchDocument>(RESEARCHES_COLLECTION);
  const documents = await researches.find({ sourceIds: sourceId }).toArray();
  const removedStatements = new Set(statementIds);

  for (const document of documents) {
    const research = researchDocumentSchema.parse(document);

    await researches.updateOne(
      { _id: research._id },
      {
        $set: {
          sourceIds: research.sourceIds.filter((existing) => !existing.equals(sourceId)),
          pinnedStatementIds: research.pinnedStatementIds.filter(
            (id) => !removedStatements.has(id),
          ),
          pinnedStatementsByType: {
            contradiction: research.pinnedStatementsByType.contradiction.filter(
              (id) => !removedStatements.has(id),
            ),
            doubleStandard: research.pinnedStatementsByType.doubleStandard.filter(
              (id) => !removedStatements.has(id),
            ),
          },
          updatedAt: now,
        },
      },
    );
  }
}
