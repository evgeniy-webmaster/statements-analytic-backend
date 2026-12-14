import { MongoServerError, ObjectId, type Db, type Filter, type UpdateFilter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { conflictError, notFoundError } from '../../graphql/errors.js';
import type { StatementsVectorStore } from '../../integrations/vector-store.js';
import { extractTaskDocumentSchema, type ExtractTaskDocument } from '../analysis/validation.js';
import { removeSourceFromResearches } from './archive-cleanup.js';
import type { ProcessingQueue } from './processing-queue.js';
import {
  processingStatusSchema,
  sourceDocumentSchema,
  sourceSchema,
  type CreateSourceInput,
  type Source,
  type SourceDocument,
  type UpdateSourceTextInput,
  type UpdateSourceTitleInput,
} from './validation.js';

const SOURCES_COLLECTION = 'sources';
const STATEMENTS_COLLECTION = 'statements';
const TASKS_COLLECTION = 'tasks';

const ARCHIVED_PROCESSING_ERROR = 'Обработка прервана архивацией источника';

export interface SourceTaskEvents {
  notifySourceChanged(sourceId: ObjectId | string): Promise<void>;
}

export interface SourcesServiceDependencies {
  readonly db: Db;
  readonly queue: ProcessingQueue;
  readonly vectorStore: StatementsVectorStore;
  readonly taskEvents: SourceTaskEvents;
  readonly now?: () => Date;
}

export interface SourcesService {
  readonly list: (scope: AccessScope) => Promise<Source[]>;
  readonly findById: (id: string, scope: AccessScope) => Promise<Source | null>;
  readonly create: (input: CreateSourceInput, scope: AccessScope) => Promise<Source>;
  readonly updateTitle: (input: UpdateSourceTitleInput, scope: AccessScope) => Promise<Source>;
  readonly updateText: (input: UpdateSourceTextInput, scope: AccessScope) => Promise<Source>;
  readonly startProcessing: (id: string, scope: AccessScope) => Promise<Source>;
  readonly archive: (id: string, scope: AccessScope) => Promise<boolean>;
}

export function toSource(document: SourceDocument): Source {
  return sourceSchema.parse({
    id: document._id.toHexString(),
    title: document.title,
    userId: document.userId,
    type: document.type,
    text: document.text,
    processingStatus: document.processingStatus,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    processedAt: document.processedAt?.toISOString() ?? null,
    isArchived: document.isArchived,
  });
}

function ownerFilter(scope: AccessScope): Filter<SourceDocument> {
  return scope.isAdmin ? {} : { userId: scope.userId };
}

function sourceFilter(id: string, scope: AccessScope): Filter<SourceDocument> {
  return { _id: new ObjectId(id), ...ownerFilter(scope) };
}

function querySourceFilter(id: string, scope: AccessScope): Filter<SourceDocument> {
  return { ...sourceFilter(id, scope), isArchived: false };
}

function isDuplicateKeyError(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11_000;
}

export function createSourcesService(dependencies: SourcesServiceDependencies): SourcesService {
  const collection = dependencies.db.collection<SourceDocument>(SOURCES_COLLECTION);
  const statements = dependencies.db.collection<{ readonly _id: string }>(STATEMENTS_COLLECTION);
  const tasks = dependencies.db.collection<ExtractTaskDocument>(TASKS_COLLECTION);

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  return {
    async list(scope: AccessScope): Promise<Source[]> {
      const documents = await collection
        .find({ ...ownerFilter(scope), isArchived: false })
        .sort({ updatedAt: -1, createdAt: -1, _id: -1 })
        .toArray();

      return documents.map(toSource);
    },

    async findById(id: string, scope: AccessScope): Promise<Source | null> {
      const document = await collection.findOne(querySourceFilter(id, scope));

      if (document === null) {
        return null;
      }

      return toSource(sourceDocumentSchema.parse(document));
    },

    async create(input: CreateSourceInput, scope: AccessScope): Promise<Source> {
      const now = currentDate();
      const document = sourceDocumentSchema.parse({
        _id: new ObjectId(),
        title: input.title,
        userId: scope.userId,
        type: input.type,
        text: input.text,
        processingStatus: 'new',
        createdAt: now,
        updatedAt: now,
        processedAt: null,
        isArchived: false,
      });

      await collection.insertOne(document);

      return toSource(document);
    },

    async updateTitle(input: UpdateSourceTitleInput, scope: AccessScope): Promise<Source> {
      const update: UpdateFilter<SourceDocument> = {
        $set: { title: input.title },
      };
      const document = await collection.findOneAndUpdate(sourceFilter(input.id, scope), update, {
        returnDocument: 'after',
      });

      if (document === null) {
        throw notFoundError('Source');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },

    async updateText(input: UpdateSourceTextInput, scope: AccessScope): Promise<Source> {
      const existing = await collection.findOne(sourceFilter(input.id, scope));

      if (existing === null) {
        throw notFoundError('Source');
      }

      if (existing.processingStatus === 'processing') {
        throw conflictError('Cannot update text while source processing is running');
      }

      const update: UpdateFilter<SourceDocument> = {
        $set: {
          text: input.text,
          processingStatus: processingStatusSchema.parse('new'),
          updatedAt: currentDate(),
        },
      };
      const document = await collection.findOneAndUpdate(
        { ...sourceFilter(input.id, scope), processingStatus: { $ne: 'processing' } },
        update,
        { returnDocument: 'after' },
      );

      if (document === null) {
        throw conflictError('Cannot update text while source processing is running');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },

    async startProcessing(id: string, scope: AccessScope): Promise<Source> {
      const existing = await collection.findOne(sourceFilter(id, scope));

      if (existing === null) {
        throw notFoundError('Source');
      }

      if (existing.processingStatus !== 'new') {
        throw conflictError('Source processing cannot be started from its current status');
      }

      const document = await collection.findOneAndUpdate(
        {
          ...sourceFilter(id, scope),
          processingStatus: 'new',
        },
        {
          $set: {
            processingStatus: processingStatusSchema.parse('processing'),
            processedAt: null,
          },
        },
        { returnDocument: 'after' },
      );

      if (document === null) {
        throw conflictError('Source processing cannot be started from its current status');
      }

      let createdTaskId: ObjectId | null = null;

      try {
        const existingTask = await tasks.findOne({
          kind: 'statements_extract',
          sourceId: document._id,
          updatedAt: document.updatedAt,
        });

        if (existingTask === null) {
          const candidate = extractTaskDocumentSchema.parse({
            _id: new ObjectId(),
            kind: 'statements_extract',
            sourceId: document._id,
            updatedAt: document.updatedAt,
            done: false,
            error: null,
            errorKind: null,
            usage: null,
            createdAt: currentDate(),
          });

          try {
            await tasks.insertOne(candidate);
            createdTaskId = candidate._id;
          } catch (error) {
            if (!isDuplicateKeyError(error)) {
              throw error;
            }

            const duplicate = await tasks.findOne({
              kind: 'statements_extract',
              sourceId: document._id,
              updatedAt: document.updatedAt,
            });

            if (duplicate === null) {
              throw error;
            }
          }
        }

        await dependencies.queue.enqueue({
          sourceId: document._id.toHexString(),
          text: document.text,
          updatedAt: document.updatedAt.toISOString(),
        });
      } catch (error) {
        if (createdTaskId !== null) {
          await tasks.deleteOne({ _id: createdTaskId });
        }

        await collection.updateOne(
          { _id: document._id, processingStatus: 'processing' },
          {
            $set: {
              processingStatus: existing.processingStatus,
              processedAt: existing.processedAt,
            },
          },
        );
        throw error;
      }

      await dependencies.taskEvents.notifySourceChanged(document._id);

      return toSource(sourceDocumentSchema.parse(document));
    },

    async archive(id: string, scope: AccessScope): Promise<boolean> {
      const archivedDocument = await collection.findOneAndUpdate(
        sourceFilter(id, scope),
        { $set: { isArchived: true } },
        { returnDocument: 'after' },
      );

      if (archivedDocument === null) {
        throw notFoundError('Source');
      }

      const source = sourceDocumentSchema.parse(archivedDocument);
      const now = currentDate();
      const statementDocuments = await statements
        .find({ sourceId: source._id }, { projection: { _id: 1 } })
        .toArray();
      const statementIds = statementDocuments.map((statement) => statement._id);
      const terminated = await tasks.updateMany(
        {
          kind: 'statements_extract',
          sourceId: source._id,
          done: false,
        },
        {
          $set: {
            done: true,
            error: ARCHIVED_PROCESSING_ERROR,
            errorKind: 'terminated',
          },
        },
      );

      if (terminated.modifiedCount > 0) {
        await collection.updateOne(
          { _id: source._id },
          { $set: { processingStatus: processingStatusSchema.parse('processed') } },
        );
      }

      await removeSourceFromResearches(dependencies.db, source._id, statementIds, now);

      if (terminated.modifiedCount > 0) {
        await statements.deleteMany({ sourceId: source._id });
        await dependencies.vectorStore.deleteBySource(source._id.toHexString());
        await dependencies.taskEvents.notifySourceChanged(source._id);
      }

      return true;
    },
  };
}

export interface SourcesProcessingServiceDependencies {
  readonly db: Db;
}

export interface SourcesProcessingService {
  readonly findDocumentById: (id: string) => Promise<SourceDocument | null>;
  readonly markProcessed: (sourceId: string, processedAt: Date) => Promise<void>;
}

export function createSourcesProcessingService(
  dependencies: SourcesProcessingServiceDependencies,
): SourcesProcessingService {
  const collection = dependencies.db.collection<SourceDocument>(SOURCES_COLLECTION);

  return {
    async findDocumentById(id: string): Promise<SourceDocument | null> {
      if (!ObjectId.isValid(id)) {
        return null;
      }

      const document = await collection.findOne({ _id: new ObjectId(id) });

      if (document === null) {
        return null;
      }

      return sourceDocumentSchema.parse(document);
    },

    async markProcessed(sourceId: string, processedAt: Date): Promise<void> {
      await collection.updateOne(
        { _id: new ObjectId(sourceId) },
        {
          $set: {
            processingStatus: processingStatusSchema.parse('processed'),
            processedAt,
          },
        },
      );
    },
  };
}
