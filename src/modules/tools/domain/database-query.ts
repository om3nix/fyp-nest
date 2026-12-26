import type { Classification } from '../../knowledge/domain/classification';

/**
 * The database tool's query builder: a dataset, a filter and a grouping in,
 * one parameterised SELECT out.
 *
 * Every identifier in the SQL comes from the tables below and every value is a
 * bound parameter, so nothing a model writes can become SQL.
 */
export const DATABASE_DATASETS = [
  'members',
  'documents',
  'knowledge_bases',
  'workflow_runs',
] as const;
export type DatabaseDataset = (typeof DATABASE_DATASETS)[number];

export interface DatabaseQueryInput {
  dataset: DatabaseDataset;
  search?: string;
  status?: string;
  groupBy?: string;
  limit: number;
}

/** What the caller may see. Computed by the server, never by the model. */
export interface DatabaseQueryScope {
  organizationId: string;
  knowledgeBaseIds: readonly string[];
  classifications: readonly Classification[];
  /** `null`: every run in the workspace. Otherwise only the caller's own. */
  runInitiator: { column: 'user' | 'api_key'; id: string | null } | null;
}

interface DatasetDefinition {
  from: string;
  where: string;
  columns: string;
  search: string;
  status?: string;
  orderBy: string;
  groups: Readonly<Record<string, string>>;
}

const MEMBER_ROLES = `(SELECT string_agg(r.name, ', ' ORDER BY r.name)
  FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.member_id = m.id)`;

const DATASETS: Readonly<Record<DatabaseDataset, DatasetDefinition>> = {
  members: {
    from: 'organization_members m JOIN users u ON u.id = m.user_id',
    where: `m.organization_id = $1 AND m.deleted_at IS NULL AND m.status <> 'REMOVED'`,
    columns: `concat_ws(' ', u.first_name, u.last_name) AS name, u.email AS email,
      ${MEMBER_ROLES} AS role, m.status AS status, m.joined_at AS joined`,
    search: `concat_ws(' ', u.first_name, u.last_name, u.email)`,
    status: 'm.status',
    orderBy: 'm.created_at DESC, m.id',
    groups: { status: 'm.status', role: MEMBER_ROLES },
  },
  documents: {
    from: 'documents d JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id',
    where: 'd.organization_id = $1 AND d.deleted_at IS NULL AND kb.deleted_at IS NULL',
    columns: `d.title AS title, kb.name AS knowledge_base, d.status AS status,
      d.classification AS classification, d.chunk_count AS chunks, d.created_at AS uploaded,
      d.knowledge_base_id AS _kb, d.id AS _doc`,
    search: 'd.title',
    status: 'd.status',
    orderBy: 'd.created_at DESC, d.id',
    groups: { status: 'd.status', classification: 'd.classification' },
  },
  knowledge_bases: {
    from: 'knowledge_bases kb',
    where: 'kb.organization_id = $1 AND kb.deleted_at IS NULL',
    columns: `kb.name AS name, kb.access_mode AS access,
      kb.default_classification AS classification, kb.created_at AS created, kb.id AS _kb`,
    search: 'kb.name',
    orderBy: 'kb.created_at DESC, kb.id',
    groups: {},
  },
  workflow_runs: {
    from: 'workflow_runs run JOIN workflows w ON w.id = run.workflow_id',
    where: 'run.organization_id = $1',
    columns: `w.name AS workflow, run.status AS status, run.tokens_used AS tokens,
      run.created_at AS started, run.completed_at AS finished`,
    search: 'w.name',
    status: 'run.status',
    orderBy: 'run.created_at DESC, run.id',
    groups: { status: 'run.status' },
  },
};

export function isGroupable(dataset: DatabaseDataset, groupBy: string): boolean {
  return Object.hasOwn(DATASETS[dataset].groups, groupBy);
}

export function buildDatabaseQuery(
  input: DatabaseQueryInput,
  scope: DatabaseQueryScope,
): { sql: string; parameters: unknown[] } {
  const dataset = DATASETS[input.dataset];
  const parameters: unknown[] = [scope.organizationId];
  const bind = (value: unknown): string => `$${parameters.push(value)}`;
  const where = [dataset.where];

  if (input.dataset === 'documents') {
    where.push(`d.knowledge_base_id = ANY(${bind(scope.knowledgeBaseIds)}::uuid[])`);
    where.push(`d.classification = ANY(${bind(scope.classifications)}::text[])`);
  } else if (input.dataset === 'knowledge_bases') {
    where.push(`kb.id = ANY(${bind(scope.knowledgeBaseIds)}::uuid[])`);
  } else if (input.dataset === 'workflow_runs' && scope.runInitiator) {
    const column =
      scope.runInitiator.column === 'api_key'
        ? 'run.initiator_api_key_id'
        : 'run.initiator_user_id';
    // A missing id binds NULL, which matches nothing.
    where.push(`${column} = ${bind(scope.runInitiator.id)}::uuid`);
  }

  if (input.search) {
    const pattern = `%${input.search.replace(/[\\%_]/g, '\\$&')}%`;
    where.push(`${dataset.search} ILIKE ${bind(pattern)}`);
  }
  if (input.status && dataset.status) {
    where.push(`${dataset.status} = ${bind(input.status.trim().toUpperCase())}`);
  }

  const limit = bind(Math.min(Math.max(Math.trunc(input.limit), 1), 25));
  const from = `FROM ${dataset.from} WHERE ${where.join(' AND ')}`;

  if (input.groupBy && isGroupable(input.dataset, input.groupBy)) {
    const group = dataset.groups[input.groupBy];
    return {
      sql:
        `SELECT ${group} AS "${input.groupBy}", count(*)::int AS count, ` +
        `sum(count(*)) OVER ()::int AS _total ${from} ` +
        `GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}`,
      parameters,
    };
  }
  return {
    sql:
      `SELECT ${dataset.columns}, count(*) OVER ()::int AS _total ${from} ` +
      `ORDER BY ${dataset.orderBy} LIMIT ${limit}`,
    parameters,
  };
}
