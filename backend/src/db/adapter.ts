/**
 * DbAdapter — the common interface that both the PostgreSQL and SQLite
 * implementations satisfy. All route and middleware code depends on this
 * interface, never on a concrete pg.Pool or better-sqlite3 Database.
 *
 * SQL parameter style: callers always use $1, $2, … (PostgreSQL convention).
 * Each adapter is responsible for translating them to its own binding syntax.
 */

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbAdapter {
  /**
   * Execute a SQL statement and return its rows.
   * Parameters use PostgreSQL $N positional notation; adapters translate as needed.
   * For DDL / DML without a result set, rows is [] and rowCount reflects affected rows.
   * Transaction control statements (BEGIN, COMMIT, ROLLBACK) are accepted as bare SQL.
   */
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<QueryResult<T>>;

  /**
   * List benchmark sessions with pagination, optional filters, and primary_metric.
   * This query is adapter-specific because the PostgreSQL implementation uses
   * LEFT JOIN LATERAL + JSONB operators that have no direct SQLite equivalent.
   * Both implementations return the same TypeScript shape.
   */
  listSessions(options: ListSessionsOptions): Promise<ListSessionsResult>;

  /**
   * Release underlying connections/file handles. Called on graceful shutdown.
   */
  close(): Promise<void>;
}

export interface ListSessionsOptions {
  /** If set, restrict to this device_id (agent auth). Null = no device filter (dashboard). */
  deviceId: string | null;
  source?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Free-text search string (applied to run_name and canonical_name). */
  q?: string;
  page: number;
  pageSize: number;
}

export interface PrimaryMetric {
  canonical_name: string;
  project_name: string;
  mean_real_time_ns: number;
  sample_count: number;
}

export interface SessionRow {
  session_id: string;
  run_name: string;
  source: string;
  import_timestamp: string;
  submitted_at: string;
  os_name: string;
  os_version: string;
  cpu_name: string;
  isa: string;
  build_type: string;
  git_sha: string | null;
  benchmark_count: number;
  primary_metric: PrimaryMetric | null;
}

export interface ListSessionsResult {
  rows: SessionRow[];
  totalCount: number;
}
