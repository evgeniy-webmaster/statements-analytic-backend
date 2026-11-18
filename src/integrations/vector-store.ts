import type { QdrantClient } from '@qdrant/js-client-rest';

export interface StatementVectorPoint {
  readonly id: string;
  readonly sourceId: string;
  readonly authorId: string | null;
  readonly text: string;
}

export interface VectorSearchOptions {
  readonly vector: readonly number[];
  readonly limit: number;
  readonly score: number;
  readonly sourceIds: readonly string[];
}

export interface VectorSearchHit {
  readonly id: string;
  readonly score: number;
}

export interface StatementsVectorStore {
  readonly deleteBySource: (sourceId: string) => Promise<void>;
  readonly upsert: (
    points: readonly StatementVectorPoint[],
    vectors: readonly (readonly number[])[],
  ) => Promise<void>;
  readonly search: (options: VectorSearchOptions) => Promise<VectorSearchHit[]>;
}

export function createStatementsVectorStore(
  client: QdrantClient,
  collection: string,
): StatementsVectorStore {
  return {
    async deleteBySource(sourceId: string): Promise<void> {
      await client.delete(collection, {
        wait: true,
        filter: {
          must: [{ key: 'sourceId', match: { value: sourceId } }],
        },
      });
    },

    async upsert(
      points: readonly StatementVectorPoint[],
      vectors: readonly (readonly number[])[],
    ): Promise<void> {
      if (points.length === 0) {
        return;
      }

      if (points.length !== vectors.length) {
        throw new Error('Vector count does not match the number of statement points');
      }

      await client.upsert(collection, {
        wait: true,
        points: points.map((point, index) => ({
          id: point.id,
          vector: [...(vectors[index] ?? [])],
          payload: {
            sourceId: point.sourceId,
            authorId: point.authorId,
          },
        })),
      });
    },

    async search(options: VectorSearchOptions): Promise<VectorSearchHit[]> {
      if (options.sourceIds.length === 0) {
        return [];
      }

      const response = await client.query(collection, {
        query: [...options.vector],
        limit: options.limit,
        score_threshold: options.score,
        with_payload: false,
        filter: {
          must: [{ key: 'sourceId', match: { any: [...options.sourceIds] } }],
        },
      });

      return response.points.map((point) => ({
        id: String(point.id),
        score: point.score,
      }));
    },
  };
}
