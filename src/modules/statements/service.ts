import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import {
  statementPageSchema,
  statementSchema,
  type Statement,
  type StatementDocument,
  type StatementListInput,
  type StatementPage,
} from './validation.js';

const STATEMENTS_COLLECTION = 'statements';
const SOURCES_COLLECTION = 'sources';

export interface StatementsServiceDependencies {
  readonly db: Db;
}

export interface StatementsService {
  readonly list: (input: StatementListInput, scope: AccessScope) => Promise<StatementPage>;
}

export function toStatement(document: StatementDocument): Statement {
  return statementSchema.parse({
    id: document._id.toHexString(),
    sourceId: document.sourceId.toHexString(),
    text: document.text,
    subtext: document.subtext,
    sourceSegments: document.sourceSegments,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

export function createStatementsService(
  dependencies: StatementsServiceDependencies,
): StatementsService {
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const sources = dependencies.db.collection(SOURCES_COLLECTION);

  return {
    async list(input: StatementListInput, scope: AccessScope): Promise<StatementPage> {
      const source = await sources.findOne(
        {
          _id: new ObjectId(input.sourceId),
          ...(scope.isAdmin ? {} : { userId: scope.userId }),
        },
        { projection: { _id: 1 } },
      );

      if (source === null) {
        throw notFoundError('Source');
      }

      const filter: Filter<StatementDocument> = { sourceId: new ObjectId(input.sourceId) };
      const total = await statements.countDocuments(filter);
      const documents = await statements
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .skip(input.offset)
        .limit(input.limit)
        .toArray();

      return statementPageSchema.parse({
        items: documents.map(toStatement),
        total,
        limit: input.limit,
        offset: input.offset,
      });
    },
  };
}
