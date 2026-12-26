import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ErrorCode } from '../../../common/enums/error-code.enum';
import { hasPermission } from '../../../common/utils/permission.util';
import { LLM_CONFIG_KEY, type LlmConfig } from '../../../config/llm.config';
import { joinLabels, type InformationLabel } from '../../agents/domain/labels';
import { readableKnowledgeBaseIds } from '../../knowledge/domain/access';
import {
  Classification,
  classificationsWithin,
  dominates,
} from '../../knowledge/domain/classification';
import { KnowledgeBaseAccessService } from '../../knowledge/knowledge-bases/knowledge-base-access.service';
import {
  buildDatabaseQuery,
  DATABASE_DATASETS,
  isGroupable,
  type DatabaseDataset,
  type DatabaseQueryScope,
} from '../domain/database-query';
import { defaultDataPolicy, Integrity } from '../domain/information-flow';
import { escapeToolText } from '../domain/tool-call-protocol';
import { ToolDenialReason } from '../entities/tool-execution.entity';
import {
  ToolRuntimeError,
  type BuiltinTool,
  type BuiltinToolContext,
  type BuiltinToolDefinition,
  type ToolOutput,
} from './builtin-tool';

/**
 * Queries the platform's PostgreSQL database (proposal module 6.11, "querying
 * a database"): how many documents failed, who joined this month, which runs
 * are waiting.
 *
 * The model never writes SQL. It picks a dataset, a filter and a grouping, and
 * `buildDatabaseQuery` turns those into one parameterised SELECT over
 * allowlisted columns. The statement runs in a READ ONLY transaction, bound to
 * the caller's workspace by the query itself and again by row-level security,
 * and applies the same permissions, compartments and clearance as the screens
 * showing the same data — so an agent cannot count what its user cannot see.
 */
@Injectable()
export class DatabaseQueryTool implements BuiltinTool {
  private readonly llmConfig: LlmConfig;

  readonly definition: BuiltinToolDefinition = {
    name: 'database_query',
    displayName: 'Database query',
    description:
      'Reads workspace records from the database: members, documents, knowledge_bases or ' +
      'workflow_runs. Returns the total number of matches and the newest rows. Use groupBy ' +
      'to count per status, classification or role. It returns records about documents, ' +
      'not their text; use knowledge search for that.',
    parameters: {
      type: 'object',
      properties: {
        dataset: {
          type: 'string',
          enum: [...DATABASE_DATASETS],
          description: 'Which records to read.',
        },
        search: {
          type: 'string',
          minLength: 1,
          maxLength: 100,
          description: 'Only records whose name or title contains this text.',
        },
        status: {
          type: 'string',
          maxLength: 32,
          description: 'Only records with this status, such as READY, FAILED or ACTIVE.',
        },
        groupBy: {
          type: 'string',
          enum: ['status', 'classification', 'role'],
          description: 'Count records per value instead of listing them.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 25,
          default: 10,
          description: 'How many rows to return.',
        },
      },
      required: ['dataset'],
      additionalProperties: false,
    },
    dataPolicy: defaultDataPolicy({ external: false, sideEffects: false }),
    resultIntegrity: Integrity.INTERNAL,
    requiresApproval: false,
    // Each dataset has its own permission, checked in `execute`.
    requiredPermissions: [],
    timeoutMs: 10_000,
  };

  constructor(
    private readonly dataSource: DataSource,
    private readonly access: KnowledgeBaseAccessService,
    configService: ConfigService,
  ) {
    this.llmConfig = configService.getOrThrow<LlmConfig>(LLM_CONFIG_KEY);
  }

  isAvailable(): boolean {
    return true;
  }

  async execute(
    args: Record<string, unknown>,
    context: BuiltinToolContext,
  ): Promise<ToolOutput> {
    const dataset = args.dataset as DatabaseDataset;
    const permission = REQUIRED_PERMISSION[dataset];
    if (!hasPermission(context.principal.permissions, permission)) {
      throw new ToolRuntimeError(
        ErrorCode.TOOL_EXECUTION_FAILED,
        `The user may not read ${dataset}.`,
        { denial: ToolDenialReason.PERMISSION },
      );
    }

    const groupBy = typeof args.groupBy === 'string' ? args.groupBy : undefined;
    if (groupBy && !isGroupable(dataset, groupBy)) {
      throw new ToolRuntimeError(
        ErrorCode.TOOL_ARGUMENTS_INVALID,
        `${dataset} cannot be grouped by ${groupBy}.`,
        { denial: ToolDenialReason.ARGUMENTS },
      );
    }

    if (
      (dataset === 'documents' || dataset === 'knowledge_bases') &&
      context.agent?.knowledgeBaseIds.length === 0
    ) {
      throw new ToolRuntimeError(
        ErrorCode.TOOL_EXECUTION_FAILED,
        `No knowledge bases are attached to this agent, so it cannot read ${dataset}.`,
      );
    }

    const scope = await this.scope(context);
    const query = buildDatabaseQuery(
      {
        dataset,
        groupBy,
        search: typeof args.search === 'string' ? args.search : undefined,
        status: typeof args.status === 'string' ? args.status : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 10,
      },
      scope,
    );

    const raw = await this.dataSource.transaction(async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      return manager.query<Array<Record<string, unknown>>>(query.sql, query.parameters);
    });

    const total = Number(raw[0]?._total ?? 0);
    const rows = raw.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([column]) => !column.startsWith('_'))),
    );
    const lines = rows.map(
      (row, index) =>
        `${index + 1}. ` +
        Object.entries(row)
          .map(([column, value]) => `${column}: ${escapeToolText(display(value))}`)
          .join('; '),
    );

    return {
      content:
        rows.length === 0
          ? `No ${dataset} records match.`
          : `${total} matching ${dataset} record(s).` +
            `${groupBy ? ` Count per ${groupBy}:` : ` Showing ${rows.length}:`}\n${lines.join('\n')}`,
      data: { dataset, total, rows },
      label: this.label(dataset, raw, scope, Boolean(groupBy)),
      metadata: { dataset, total, rows: rows.length, grouped: Boolean(groupBy) },
    };
  }

  /** The user's own access, narrowed to the agent's bounds when one is asking. */
  private async scope(context: BuiltinToolContext): Promise<DatabaseQueryScope> {
    const { principal, agent } = context;
    const access = await this.access.resolveScope(principal);
    const endpoint = this.llmConfig.maxClassification;
    let ceiling = access.clearance;
    for (const bound of [endpoint, agent?.maxClassification]) {
      if (bound && dominates(ceiling, bound)) ceiling = bound;
    }
    const readable = readableKnowledgeBaseIds(access);
    return {
      organizationId: principal.organizationId,
      knowledgeBaseIds: agent
        ? readable.filter((id) => agent.knowledgeBaseIds.includes(id))
        : readable,
      classifications: classificationsWithin(ceiling),
      runInitiator: hasPermission(principal.permissions, 'workflow:read_all')
        ? null
        : {
            column: principal.kind === 'api_key' ? 'api_key' : 'user',
            id:
              (principal.kind === 'api_key' ? principal.apiKeyId : principal.userId) ??
              null,
          },
    };
  }

  /** Titles and counts are derived from the records, so they carry their sensitivity. */
  private label(
    dataset: DatabaseDataset,
    raw: ReadonlyArray<Record<string, unknown>>,
    scope: DatabaseQueryScope,
    grouped: boolean,
  ): InformationLabel {
    const internal = { classification: Classification.INTERNAL };
    if (raw.length === 0) return joinLabels(internal);
    if (dataset !== 'documents') {
      return joinLabels(internal, {
        knowledgeBaseIds: raw.flatMap((row) =>
          typeof row._kb === 'string' ? [row._kb] : [],
        ),
      });
    }
    if (grouped) {
      // A count covers every document in scope, so it is labelled as all of it.
      return joinLabels(
        internal,
        ...scope.classifications.map((classification) => ({ classification })),
        { knowledgeBaseIds: [...scope.knowledgeBaseIds] },
      );
    }
    return joinLabels(
      internal,
      ...raw.map((row) => ({
        classification: row.classification as Classification,
        knowledgeBaseIds: [String(row._kb)],
        documentIds: [String(row._doc)],
      })),
    );
  }
}

const REQUIRED_PERMISSION: Readonly<Record<DatabaseDataset, string>> = {
  members: 'member:read',
  documents: 'document:read',
  knowledge_bases: 'knowledgebase:read',
  workflow_runs: 'workflow:read',
};

function display(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (value instanceof Date) return value.toISOString().slice(0, 16).replace('T', ' ');
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.slice(0, 300);
}
