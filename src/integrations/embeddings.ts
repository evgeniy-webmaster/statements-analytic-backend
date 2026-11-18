import { z } from 'zod';

const embeddingResponseSchema = z.object({
  data: z
    .array(
      z.object({
        embedding: z.array(z.number().finite()).min(1),
      }),
    )
    .min(1),
});

export interface EmbeddingsClientConfig {
  readonly gatewayUrl: string | undefined;
  readonly apiKey: string | undefined;
  readonly model: string;
  readonly dimension: number;
}

export interface EmbeddingsClient {
  readonly embed: (text: string) => Promise<number[]>;
  readonly embedMany: (texts: readonly string[]) => Promise<number[][]>;
}

function embeddingsEndpoint(gatewayUrl: string): string {
  return `${gatewayUrl.replace(/\/+$/, '')}/embeddings`;
}

export function createEmbeddingsClient(config: EmbeddingsClientConfig): EmbeddingsClient {
  async function embedMany(texts: readonly string[]): Promise<number[][]> {
    if (config.gatewayUrl === undefined) {
      throw new Error('LLM_GATEWAY_URL is not configured: embeddings are unavailable');
    }

    const response = await fetch(embeddingsEndpoint(config.gatewayUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.apiKey === undefined ? {} : { authorization: `Bearer ${config.apiKey}` }),
      },
      body: JSON.stringify({ model: config.model, input: texts }),
    });

    if (!response.ok) {
      throw new Error(
        `Embeddings request failed with status ${String(response.status)} ${response.statusText}`,
      );
    }

    const parsed = embeddingResponseSchema.parse(await response.json());
    const vectors = parsed.data.map((item) => item.embedding);

    if (vectors.length !== texts.length) {
      throw new Error('Embeddings response does not match the number of inputs');
    }

    for (const vector of vectors) {
      if (vector.length !== config.dimension) {
        throw new Error(
          `Embeddings dimension mismatch: expected ${String(config.dimension)}, got ${String(vector.length)}`,
        );
      }
    }

    return vectors;
  }

  return {
    async embed(text: string): Promise<number[]> {
      const [vector] = await embedMany([text]);

      if (vector === undefined) {
        throw new Error('Embeddings response is empty');
      }

      return vector;
    },
    embedMany,
  };
}
