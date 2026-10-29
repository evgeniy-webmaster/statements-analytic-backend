import { ObjectId, type Db, type Filter, type UpdateFilter } from 'mongodb';
import type { AccessScope } from '../../graphql/authorization.js';
import { conflictError, notFoundError } from '../../graphql/errors.js';
import type { ProcessingQueue } from './processing-queue.js';
import {
  processingStatusSchema,
  sourceDocumentSchema,
  sourcePageSchema,
  sourceSchema,
  type CreateSourceInput,
  type ProcessingStatus,
  type ProcessingStatusGraphQL,
  type Source,
  type SourceDocument,
  type SourceListInput,
  type SourcePage,
  type SourceType,
  type SourceTypeGraphQL,
  type UpdateSourceTextInput,
  type UpdateSourceTitleInput,
} from './validation.js';

const SOURCES_COLLECTION = 'sources';

const SOURCE_TYPE_TO_GRAPHQL: Record<SourceType, SourceTypeGraphQL> = {
  text: 'TEXT',
};

const SOURCE_TYPE_FROM_GRAPHQL: Record<SourceTypeGraphQL, SourceType> = {
  TEXT: 'text',
};

const PROCESSING_STATUS_TO_GRAPHQL: Record<ProcessingStatus, ProcessingStatusGraphQL> = {
  new: 'NEW',
  processing: 'PROCESSING',
  processed: 'PROCESSED',
};

export interface SourcesServiceDependencies {
  readonly db: Db;
  readonly queue: ProcessingQueue;
  readonly now?: () => Date;
}

export interface SourcesService {
  readonly list: (input: SourceListInput, scope: AccessScope) => Promise<SourcePage>;
  readonly findById: (id: string, scope: AccessScope) => Promise<Source>;
  readonly create: (input: CreateSourceInput, scope: AccessScope) => Promise<Source>;
  readonly updateTitle: (input: UpdateSourceTitleInput, scope: AccessScope) => Promise<Source>;
  readonly updateText: (input: UpdateSourceTextInput, scope: AccessScope) => Promise<Source>;
  readonly startProcessing: (id: string, scope: AccessScope) => Promise<Source>;
  readonly setArchived: (id: string, isArchived: boolean, scope: AccessScope) => Promise<Source>;
}

export function toSource(document: SourceDocument): Source {
  return sourceSchema.parse({
    id: document._id.toHexString(),
    title: document.title,
    userId: document.userId,
    type: SOURCE_TYPE_TO_GRAPHQL[document.type],
    authorId: document.authorId?.toHexString() ?? null,
    text: document.text,
    processingStatus: PROCESSING_STATUS_TO_GRAPHQL[document.processingStatus],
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

export function createSourcesService(dependencies: SourcesServiceDependencies): SourcesService {
  const collection = dependencies.db.collection<SourceDocument>(SOURCES_COLLECTION);

  function currentDate(): Date {
    return dependencies.now?.() ?? new Date();
  }

  return {
    async list(input: SourceListInput, scope: AccessScope): Promise<SourcePage> {
      const filter: Filter<SourceDocument> = { ...ownerFilter(scope) };

      if (input.isArchived !== undefined) {
        filter.isArchived = input.isArchived;
      }

      const total = await collection.countDocuments(filter);
      const documents = await collection
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(input.offset)
        .limit(input.limit)
        .toArray();

      return sourcePageSchema.parse({
        items: documents.map(toSource),
        total,
        limit: input.limit,
        offset: input.offset,
      });
    },

    async findById(id: string, scope: AccessScope): Promise<Source> {
      const document = await collection.findOne(sourceFilter(id, scope));

      if (document === null) {
        throw notFoundError('Source');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },

    async create(input: CreateSourceInput, scope: AccessScope): Promise<Source> {
      const now = currentDate();
      const document = sourceDocumentSchema.parse({
        _id: new ObjectId(),
        title: input.title,
        userId: scope.userId,
        type: SOURCE_TYPE_FROM_GRAPHQL[input.type],
        authorId: null,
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
      const update: UpdateFilter<SourceDocument> = {
        $set: {
          text: input.text,
          processingStatus: processingStatusSchema.parse('new'),
          updatedAt: currentDate(),
        },
      };
      const document = await collection.findOneAndUpdate(sourceFilter(input.id, scope), update, {
        returnDocument: 'after',
      });

      if (document === null) {
        throw notFoundError('Source');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },

    async startProcessing(id: string, scope: AccessScope): Promise<Source> {
      const existing = await collection.findOne(sourceFilter(id, scope));

      if (existing === null) {
        throw notFoundError('Source');
      }

      if (existing.processingStatus === 'processing') {
        throw conflictError('Source processing is already running');
      }

      const document = await collection.findOneAndUpdate(
        {
          ...sourceFilter(id, scope),
          processingStatus: { $in: ['new', 'processed'] },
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
        throw conflictError('Source processing is already running');
      }

      try {
        await dependencies.queue.enqueue({ sourceId: document._id.toHexString() });
      } catch (error) {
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

      return toSource(sourceDocumentSchema.parse(document));
    },

    async setArchived(id: string, isArchived: boolean, scope: AccessScope): Promise<Source> {
      const update: UpdateFilter<SourceDocument> = {
        $set: { isArchived },
      };
      const document = await collection.findOneAndUpdate(sourceFilter(id, scope), update, {
        returnDocument: 'after',
      });

      if (document === null) {
        throw notFoundError('Source');
      }

      return toSource(sourceDocumentSchema.parse(document));
    },
  };
}
