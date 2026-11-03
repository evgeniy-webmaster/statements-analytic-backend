import { ObjectId, type Db, type Filter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { notFoundError } from '../../graphql/errors.js';
import {
  statementDocumentSchema,
  statementSchema,
  type Statement,
  type StatementDocument,
  type UpdateStatementTextInput,
} from './validation.js';

const STATEMENTS_COLLECTION = 'statements';
const SOURCES_COLLECTION = 'sources';

export interface StatementsServiceDependencies {
  readonly db: Db;
  readonly now?: () => Date;
}

export interface StatementsService {
  readonly listBySource: (sourceId: string, scope: AccessScope) => Promise<Statement[]>;
  readonly updateText: (input: UpdateStatementTextInput, scope: AccessScope) => Promise<Statement>;
}

export function toStatement(document: StatementDocument): Statement {
  return statementSchema.parse({
    id: document._id.toHexString(),
    sourceId: document.sourceId.toHexString(),
    authorId: document.authorId?.toHexString() ?? null,
    text: document.text,
    subtext: document.subtext,
    sourceSegments: document.sourceSegments,
    order: document.order,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

export function createStatementsService(
  dependencies: StatementsServiceDependencies,
): StatementsService {
  const statements = dependencies.db.collection<StatementDocument>(STATEMENTS_COLLECTION);
  const sources = dependencies.db.collection(SOURCES_COLLECTION);

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  async function ensureSourceAccess(sourceId: string, scope: AccessScope): Promise<void> {
    const source = await sources.findOne(
      {
        _id: new ObjectId(sourceId),
        isArchived: false,
        ...(scope.isAdmin ? {} : { userId: scope.userId }),
      },
      { projection: { _id: 1 } },
    );

    if (source === null) {
      throw notFoundError('Source');
    }
  }

  return {
    async listBySource(sourceId: string, scope: AccessScope): Promise<Statement[]> {
      await ensureSourceAccess(sourceId, scope);

      const filter: Filter<StatementDocument> = { sourceId: new ObjectId(sourceId) };
      const documents = await statements.find(filter).sort({ order: 1, _id: 1 }).toArray();

      return documents.map(toStatement);
    },

    async updateText(input: UpdateStatementTextInput, scope: AccessScope): Promise<Statement> {
      const existing = await statements.findOne({ _id: new ObjectId(input.id) });

      if (existing === null) {
        throw notFoundError('Statement');
      }

      await ensureSourceAccess(existing.sourceId.toHexString(), scope);

      const document = await statements.findOneAndUpdate(
        { _id: existing._id },
        { $set: { text: input.text, updatedAt: currentDate() } },
        { returnDocument: 'after' },
      );

      if (document === null) {
        throw notFoundError('Statement');
      }

      return toStatement(statementDocumentSchema.parse(document));
    },
  };
}
