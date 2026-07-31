import "server-only";

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { migrateDatabase } from "@/db/migrations";

export type SqliteStatement = {
  all(...parameters: unknown[]): unknown[];
  get(...parameters: unknown[]): unknown;
  run(...parameters: unknown[]): { changes: number; lastInsertRowid: number | bigint };
};

export type SqliteDatabase = {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transaction<T>(operation: () => T): () => T;
};

type DatabaseGlobal = typeof globalThis & {
  __zhongjingQuoteDatabase?: SqliteDatabase;
};

const databaseGlobal = globalThis as DatabaseGlobal;

function resolveDatabasePath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  if (configured === ":memory:") return configured;
  if (configured) {
    if (!path.isAbsolute(configured)) {
      throw new Error("DATABASE_PATH must be an absolute path");
    }
    return path.normalize(configured);
  }
  return path.join(process.cwd(), "data", "quote-agent.sqlite");
}

function openDatabase(): SqliteDatabase {
  const databasePath = resolveDatabasePath();
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const native = new DatabaseSync(databasePath, {
    timeout: 5_000,
  });
  native.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);

  const database: SqliteDatabase = {
    close: () => native.close(),
    exec: (sql) => native.exec(sql),
    prepare: (sql) => {
      const statement = native.prepare(sql);
      return {
        all: (...parameters) =>
          statement.all(...(parameters as SQLInputValue[])),
        get: (...parameters) =>
          statement.get(...(parameters as SQLInputValue[])),
        run: (...parameters) => {
          const result = statement.run(...(parameters as SQLInputValue[]));
          return {
            changes: Number(result.changes),
            lastInsertRowid: result.lastInsertRowid,
          };
        },
      };
    },
    transaction:
      <T>(operation: () => T) =>
      () => {
        native.exec("BEGIN IMMEDIATE");
        try {
          const result = operation();
          native.exec("COMMIT");
          return result;
        } catch (error) {
          native.exec("ROLLBACK");
          throw error;
        }
      },
  };
  migrateDatabase(database);

  return database;
}

export function getSqlite(): SqliteDatabase {
  databaseGlobal.__zhongjingQuoteDatabase ??= openDatabase();
  return databaseGlobal.__zhongjingQuoteDatabase;
}

export function closeSqliteForTests(): void {
  if (!databaseGlobal.__zhongjingQuoteDatabase) return;
  databaseGlobal.__zhongjingQuoteDatabase.close();
  delete databaseGlobal.__zhongjingQuoteDatabase;
}
