import { ObjectId, type Db } from 'mongodb';
import {
  authorDocumentSchema,
  authorSchema,
  type Author,
  type AuthorDocument,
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
  };
}
