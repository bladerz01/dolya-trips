import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export class Database {
  private readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        passwordHash TEXT,
        CHECK ((email IS NULL) = (passwordHash IS NULL))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY,
        userId INTEGER NOT NULL REFERENCES users(id),
        expiresAt INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expiresAt);

      CREATE TABLE IF NOT EXISTS groups (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        ownerId INTEGER NOT NULL REFERENCES users(id),
        inviteDigest TEXT UNIQUE,
        inviteExpiry INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS members (
        groupId INTEGER NOT NULL REFERENCES groups(id),
        userId INTEGER NOT NULL REFERENCES users(id),
        PRIMARY KEY (groupId, userId)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS members_by_user ON members(userId, groupId);

      CREATE TABLE IF NOT EXISTS operations (
        id INTEGER PRIMARY KEY,
        groupId INTEGER NOT NULL,
        createdBy INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        requestId TEXT NOT NULL,
        payloadDigest TEXT NOT NULL,
        UNIQUE (groupId, createdBy, requestId),
        UNIQUE (groupId, id),
        FOREIGN KEY (groupId, createdBy) REFERENCES members(groupId, userId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY,
        groupId INTEGER NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 9999999999),
        payerId INTEGER NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('equal', 'manual')),
        UNIQUE (groupId, id),
        FOREIGN KEY (groupId, id) REFERENCES operations(groupId, id),
        FOREIGN KEY (groupId, payerId) REFERENCES members(groupId, userId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS shares (
        groupId INTEGER NOT NULL,
        expenseId INTEGER NOT NULL,
        userId INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK (amount >= 0),
        PRIMARY KEY (groupId, expenseId, userId),
        FOREIGN KEY (groupId, expenseId) REFERENCES expenses(groupId, id),
        FOREIGN KEY (groupId, userId) REFERENCES members(groupId, userId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY,
        groupId INTEGER NOT NULL,
        toId INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK (amount > 0),
        FOREIGN KEY (groupId, id) REFERENCES operations(groupId, id),
        FOREIGN KEY (groupId, toId) REFERENCES members(groupId, userId)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS payments_by_group ON payments(groupId, id);
    `)
  }

  one<T>(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  all<T>(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).all(...params) as T[]
  }

  run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params)
  }

  // Keep transactions synchronous. A write reserves the lock before reading
  // the current recommendation, so two payments cannot both spend it.
  transaction<T>(fn: () => T, write = true): T {
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    this.db.close()
  }
}
