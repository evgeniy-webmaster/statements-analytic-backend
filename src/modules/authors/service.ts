import { MongoServerError, ObjectId, type Db } from 'mongodb';
import {
  authorDocumentSchema,
  authorInputSchema,
  authorSchema,
  type Author,
  type AuthorDocument,
  type AuthorInput,
} from './validation.js';

const AUTHORS_COLLECTION = 'authors';

function toAuthor(document: AuthorDocument): Author {
  return authorSchema.parse({
    id: document._id.toHexString(),
    firstname: document.firstname,
    lastname: document.lastname,
    middlename: document.middlename,
    description: document.description,
  });
}

export interface AuthorsService {
  readonly findById: (id: string) => Promise<Author | null>;
  readonly resolve: (input: AuthorInput) => Promise<ObjectId>;
}

export function createAuthorsService(db: Db): AuthorsService {
  const collection = db.collection<AuthorDocument>(AUTHORS_COLLECTION);

  return {
    async findById(id: string): Promise<Author | null> {
      if (!ObjectId.isValid(id)) {
        return null;
      }

      const document = await collection.findOne({ _id: new ObjectId(id) });

      if (document === null) {
        return null;
      }

      return toAuthor(authorDocumentSchema.parse(document));
    },

    async resolve(input: AuthorInput): Promise<ObjectId> {
      const author = authorInputSchema.parse(input);
      const filter = {
        firstname: author.firstname,
        lastname: author.lastname,
        middlename: author.middlename,
      };
      const existing = await collection.findOne(filter);

      if (existing !== null) {
        return existing._id;
      }

      const document = authorDocumentSchema.parse({
        _id: new ObjectId(),
        ...author,
      });

      try {
        await collection.insertOne(document);

        return document._id;
      } catch (error) {
        if (error instanceof MongoServerError && error.code === 11_000) {
          const concurrent = await collection.findOne(filter);

          if (concurrent !== null) {
            return concurrent._id;
          }
        }

        throw error;
      }
    },
  };
}
