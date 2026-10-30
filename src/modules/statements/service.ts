import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import { toSource } from '../sources/service.js';
import { sourceDocumentSchema, type Source } from '../sources/validation.js';
import {
  statementPageSchema,
  statementSchema,
  type Statement,
  type StatementDocument,
  type StatementPage,
} from './validation.js';

const STATEMENTS_COLLECTION = 'statements';
const SOURCES_COLLECTION = 'sources';

export interface StatementsServiceDependencies {
  readonly db: Db;
}

export interface StatementListQuery {
  readonly sourceId: string;
  readonly limit?: number;
  readonly offset: number;
}

export interface StatementsService {
  readonly list: (input: StatementListQuery, scope: AccessScope) => Promise<StatementPage>;
  readonly findSource: (sourceId: string, scope: AccessScope) => Promise<Source>;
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
    async list(input: StatementListQuery, scope: AccessScope): Promise<StatementPage> {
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
      const cursor = statements.find(filter).sort({ createdAt: 1, _id: 1 }).skip(input.offset);
      const documents = await (
        input.limit === undefined ? cursor : cursor.limit(input.limit)
      ).toArray();

      return statementPageSchema.parse({
        items: documents.map(toStatement),
        total,
        limit: input.limit ?? documents.length,
        offset: input.offset,
      });
    },

    async findSource(sourceId: string, scope: AccessScope): Promise<Source> {
      const document = await sources.findOne({
        _id: new ObjectId(sourceId),
        ...(scope.isAdmin ? {} : { userId: scope.userId }),
      });

      if (document === null) {
        throw notFoundError('Source');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },
  };
}
