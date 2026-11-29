/**
 * One tiny query surface over two dialects.
 *
 * Default: `node:sqlite` (Node >= 22) writing to data/local/fincrew.db — no
 * Docker, no native build step, so `pnpm seed && pnpm dev` works on a laptop.
 * Set DATABASE_URL to run on the Postgres from infra/docker-compose.yml, which
 * is what the spec's production shape uses.
 *
 * SQL is written once with `?` placeholders; the Postgres driver rewrites them
 * to $1..$n. Column types are restricted to TEXT / INTEGER / BIGINT so the same
 * DDL is valid in both engines. Money is BIGINT paise, JSON is TEXT.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Dialect = "sqlite" | "postgres";

export interface Db {
  dialect: Dialect;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<void>;
  exec(sql: string): Promise<void>;
  tx<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../../..");
export const DEFAULT_SQLITE_PATH = path.join(REPO_ROOT, "data", "local", "fincrew.db");

function toPgParams(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/**
 * Statements in a .sql file, split on `;` at end of line.
 *
 * Leading `--` comment lines are stripped from each statement rather than
 * causing it to be skipped, so a commented table still gets created.
 */
export function splitStatements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((stmt) => {
      const lines = stmt.split(/\r?\n/);
      while (lines.length > 0 && /^\s*(--.*)?$/.test(lines[0]!)) lines.shift();
      return lines.join("\n").trim();
    })
    .filter((stmt) => stmt.length > 0);
}

async function createSqlite(file: string): Promise<Db> {
  const { DatabaseSync } = await import("node:sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec("PRAGMA foreign_keys = ON");

  let depth = 0;
  const db: Db = {
    dialect: "sqlite",
    async all<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).all(...(params as never[])) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(sql).get(...(params as never[])) as T | undefined;
    },
    async run(sql: string, params: unknown[] = []) {
      raw.prepare(sql).run(...(params as never[]));
    },
    async exec(sql: string) {
      for (const stmt of splitStatements(sql)) raw.exec(stmt);
    },
    async tx<T>(fn: () => Promise<T>) {
      if (depth > 0) return fn();
      depth++;
      raw.exec("BEGIN");
      try {
        const out = await fn();
        raw.exec("COMMIT");
        return out;
      } catch (err) {
        raw.exec("ROLLBACK");
        throw err;
      } finally {
        depth--;
      }
    },
    async close() {
      raw.close();
    },
  };
  return db;
}

async function createPostgres(url: string): Promise<Db> {
  const pg = await import("pg");
  // int8 (BIGINT) arrives as a string by default; our money fits in a JS number.
  pg.types.setTypeParser(20, (v: string) => Number.parseInt(v, 10));
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  type PgClient = { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>; release: () => void };
  let txClient: PgClient | null = null;

  const query = async (sql: string, params: unknown[]) => {
    const text = toPgParams(sql);
    if (txClient) return txClient.query(text, params as never[]);
    return pool.query(text, params as never[]);
  };

  const db: Db = {
    dialect: "postgres",
    async all<T>(sql: string, params: unknown[] = []) {
      const res = await query(sql, params);
      return res.rows as T[];
    },
    async get<T>(sql: string, params: unknown[] = []) {
      const res = await query(sql, params);
      return res.rows[0] as T | undefined;
    },
    async run(sql: string, params: unknown[] = []) {
      await query(sql, params);
    },
    async exec(sql: string) {
      for (const stmt of splitStatements(sql)) await query(stmt, []);
    },
    async tx<T>(fn: () => Promise<T>) {
      if (txClient) return fn();
      const client = (await pool.connect()) as unknown as PgClient;
      txClient = client;
      try {
        await client.query("BEGIN");
        const out = await fn();
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        txClient = null;
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
  return db;
}

let singleton: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!singleton) {
    const url = process.env.DATABASE_URL?.trim();
    singleton = url
      ? createPostgres(url)
      : createSqlite(process.env.SQLITE_PATH?.trim() || DEFAULT_SQLITE_PATH);
  }
  return singleton;
}

export function describeDb(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const safe = url.replace(/\/\/([^:]+):[^@]*@/, "//$1:***@");
    return `postgres (${safe})`;
  }
  return `sqlite (${process.env.SQLITE_PATH?.trim() || DEFAULT_SQLITE_PATH})`;
}

/** JSON columns are TEXT in both engines. */
export function jsonCol(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "object") return value as T;
  try {
    const parsed = JSON.parse(String(value));
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function bool(value: unknown): boolean {
  return value === 1 || value === true || value === "1" || value === "t" || value === "true";
}

export function boolCol(value: boolean): number {
  return value ? 1 : 0;
}
