import { MongoServerError, type IndexDescription } from "mongodb";

/** One collection's index definitions; registered in client.ts. */
export interface CollectionIndexes {
  collection: string;
  indexes: IndexDescription[];
}

const DUPLICATE_KEY = 11000;

export function isDuplicateKeyError(err: unknown): err is MongoServerError {
  return err instanceof MongoServerError && err.code === DUPLICATE_KEY;
}

/** The key fields of the unique index that rejected a write. */
export function duplicateKeyFields(err: MongoServerError): string[] {
  const pattern: unknown = err.keyPattern;
  return typeof pattern === "object" && pattern !== null
    ? Object.keys(pattern)
    : [];
}

/**
 * Splits optional fields for an upsert: non-null values go to `$set`, null
 * values to `$setOnInsert`. A new document gets every field (null when
 * unknown); an existing one is updated only where the launch has a value,
 * so a later launch never erases a last known value.
 */
export function splitNullable<T extends Record<string, unknown>>(
  fields: T,
): { set: Partial<T>; setOnInsert: Partial<T> } {
  const set: Partial<T> = {};
  const setOnInsert: Partial<T> = {};
  for (const key of Object.keys(fields) as (keyof T)[]) {
    if (fields[key] === null) {
      setOnInsert[key] = fields[key];
    } else {
      set[key] = fields[key];
    }
  }
  return { set, setOnInsert };
}
