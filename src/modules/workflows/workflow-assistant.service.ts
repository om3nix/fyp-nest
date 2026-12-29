import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, In } from 'typeorm';
import { AuditAction } from '../../common/enums/audit-action.enum';
import { ErrorCode } from '../../common/enums/error-code.enum';
import { AppException } from '../../common/exceptions/app.exception';
import { MAX_PAGE_SIZE } from '../../common/utils/pagination.util';
import { hasPermission } from '../../common/utils/permission.util';
import { AgentsService } from '../agents/agents.service';
import { ListAgentsQueryDto } from '../agents/dto/agent.dto';
import { AuditService } from '../audit/audit.service';
import { readableKnowledgeBaseIds, type AccessPrincipal } from '../knowledge/domain/access';
import { KnowledgeBase } from '../knowledge/entities/knowledge-base.entity';
import { KnowledgeBaseAccessService } from '../knowledge/knowledge-bases/knowledge-base-access.service';
import { resolveParameters } from '../llm/domain/generation';
import { InvocationPurpose, InvocationStatus } from '../llm/entities/llm-invocation.entity';
import {
  LlmGatewayService,
  type GatewayResult,
  type PrivacyGuard,
} from '../llm/llm-gateway.service';
import { LlmPolicyService, type ResolvedModel } from '../llm/llm-policy.service';
import type { ChatMessage } from '../llm/domain/generation';
import { UsageService } from '../llm/usage.service';
import {
  MembershipStatus,
  OrganizationMember,
} from '../memberships/entities/organization-member.entity';
import { RedactionService, type RedactionOutcome } from '../privacy/redaction.service';
import { Integrity } from '../tools/domain/information-flow';
import { ListToolsQueryDto } from '../tools/dto/tool.dto';
import { ToolRegistryService } from '../tools/tool-registry.service';
import { UserStatus } from '../users/entities/user.entity';
import {
  compilePlan,
  describeGraph,
  parsePlan,
  type AssistantCatalogue,
  type CompiledPlan,
} from './domain/assistant-plan';
import { assistantSystemPrompt } from './domain/assistant-prompt';
import type { WorkflowGraph } from './domain/graph';
import { validateGraph, type GraphIssue } from './domain/graph-validation';
import type { AssistWorkflowDto, WorkflowAssistanceDto } from './dto/workflow.dto';
import { CompiledGraphsService } from './engine/compiled-graphs.service';
import { WorkflowsService } from './workflows.service';

const MAX_AGENTS = 40;
const MAX_TOOLS = 40;
const MAX_MEMBERS = 40;
const MAX_KNOWLEDGE_BASES = 40;
/** A canvas larger than this is not sent to the model. */
const MAX_CANVAS_CHARACTERS = 16_000;

interface Attempt {
  plan: CompiledPlan;
  valid: boolean;
  errors: GraphIssue[];
  warnings: GraphIssue[];
}

/**
 * The canvas's assistant: someone describes a workflow in their own words, in
 * any language, and gets back a graph for the canvas to draw.
 *
 * - **It proposes, it does not act.** Nothing is saved, published, run or
 *   created here. The person sees the graph on the canvas and saves it.
 * - **It knows what its user knows.** The model is shown only the agents,
 *   tools, knowledge bases and members this person can see, under short keys,
 *   so it cannot name anything else (`domain/assistant-plan.ts`).
 * - **It is checked like any other graph.** The proposal passes the same
 *   validation as a hand-drawn one; when it fails, the model sees the errors
 *   once and corrects them.
 * - **Its prompt is masked** by the workspace's PII policy, metered against
 *   the workspace's quotas, and recorded without its content.
 */
@Injectable()
export class WorkflowAssistantService {
  constructor(
    private readonly workflows: WorkflowsService,
    private readonly graphs: CompiledGraphsService,
    private readonly agents: AgentsService,
    private readonly tools: ToolRegistryService,
    private readonly knowledgeAccess: KnowledgeBaseAccessService,
    private readonly gateway: LlmGatewayService,
    private readonly llmPolicies: LlmPolicyService,
    private readonly redaction: RedactionService,
    private readonly usage: UsageService,
    private readonly auditService: AuditService,
    private readonly dataSource: DataSource,
  ) {}

  async assist(
    principal: AccessPrincipal,
    input: AssistWorkflowDto,
  ): Promise<WorkflowAssistanceDto> {
    this.gateway.assertConfigured();
    const started = performance.now();
    const model = await this.llmPolicies.resolve(principal.organizationId, [null]);
    const catalogue = await this.catalogue(principal);
    const canCreateAgents = hasPermission(principal.permissions, 'agent:create');
    const current = this.readCanvas(input.graph);

    const segments = [
      { id: 'system', text: assistantSystemPrompt(catalogue, { canCreateAgents }) },
      ...(input.history ?? []).map((turn, index) => ({
        id: `history-${index}`,
        text: turn.content,
      })),
      { id: 'user', text: this.userTurn(input.prompt, current, catalogue) },
    ];
    const redaction = await this.redaction.redact({
      organizationId: principal.organizationId,
      segments,
      purpose: 'workflow-assistant',
      keepCommonWords: true,
    });

    try {
      const masked = new Map(
        redaction.segments.map((segment) => [segment.id, segment.text]),
      );
      let messages: ChatMessage[] = [
        { role: 'system', content: masked.get('system') ?? '' },
        ...(input.history ?? []).map((turn, index): ChatMessage => ({
          role: turn.role,
          content: masked.get(`history-${index}`) ?? '',
        })),
        { role: 'user', content: masked.get('user') ?? '' },
      ];

      let best: Attempt | null = null;
      const usage = { promptTokens: 0, completionTokens: 0 };
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        let result: GatewayResult;
        try {
          result = await this.ask(principal, model, redaction, messages);
        } catch (error) {
          // A first draft with a flaw is worth more than an error: the canvas
          // marks what is wrong with it.
          if (best) break;
          throw error;
        }
        usage.promptTokens += result.usage.promptTokens;
        usage.completionTokens += result.usage.completionTokens;
        await this.record(principal, model, redaction, result, attempt);

        const raw = parsePlan(result.text);
        if (!raw && result.finishReason === 'length') {
          // Asking again would be cut off again.
          throw new AppException(
            ErrorCode.WORKFLOW_ASSISTANT_FAILED,
            HttpStatus.UNPROCESSABLE_ENTITY,
            {
              message:
                'That is too much to build in one go. Describe the first part, then ask for ' +
                'the rest to be added.',
            },
          );
        }
        let correction: string;
        if (raw) {
          const checked = await this.check(
            principal,
            compilePlan(raw, catalogue, { newId: randomUUID, current }),
            canCreateAgents,
          );
          if (!best || checked.errors.length <= best.errors.length) best = checked;
          if (checked.valid) break;
          correction = `The workflow has mistakes:\n${checked.errors
            .slice(0, 8)
            .map((issue) => `- ${issue.nodeId ? `${issue.nodeId}: ` : ''}${issue.message}`)
            .join('\n')}\nReply with the whole corrected JSON object only.`;
        } else if (result.text.trim() && !result.text.includes('{')) {
          // Plain words, no plan: an answer to a question.
          best = answerOnly(result.text.trim().slice(0, 2_000));
          break;
        } else {
          correction =
            'That was not one valid JSON object. Reply again with only the JSON object.';
        }
        messages = [
          ...messages,
          { role: 'assistant', content: result.maskedText.trim() || '(empty)' },
          { role: 'user', content: correction },
        ];
      }
      if (!best) {
        throw new AppException(ErrorCode.WORKFLOW_ASSISTANT_FAILED, HttpStatus.BAD_GATEWAY);
      }

      await this.auditService.recordSafe({
        action: AuditAction.WORKFLOW_ASSISTED,
        organizationId: principal.organizationId,
        resourceType: 'workflow',
        durationMs: Math.round(performance.now() - started),
        metadata: {
          model: model.name,
          steps: best.plan.graph?.nodes.length ?? 0,
          newAgents: best.plan.newAgents.length,
          valid: best.valid,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
        },
      });

      return {
        reply: best.plan.reply,
        graph: best.plan.graph as unknown as Record<string, unknown> | null,
        newAgents: best.plan.newAgents,
        missing: best.plan.missing,
        valid: best.valid,
        errors: best.errors,
        warnings: best.warnings,
        model: model.name,
        usage,
      };
    } finally {
      redaction.session?.destroy();
    }
  }

  // ── What the model is shown ───────────────────────────────────────────────

  private async catalogue(principal: AccessPrincipal): Promise<AssistantCatalogue> {
    const may = (permission: string) => hasPermission(principal.permissions, permission);
    const [agents, tools, knowledgeBases, members] = await Promise.all([
      may('agent:read')
        ? this.agents.list(
            principal,
            Object.assign(new ListAgentsQueryDto(), { limit: MAX_AGENTS }),
          )
        : null,
      may('tool:read')
        ? this.tools.list(
            principal,
            Object.assign(new ListToolsQueryDto(), { limit: MAX_PAGE_SIZE }),
          )
        : null,
      this.knowledgeBases(principal),
      may('member:read') ? this.members(principal) : [],
    ]);

    return {
      agents: (agents?.items ?? []).map((agent, index) => ({
        key: `a${index + 1}`,
        id: agent.id,
        name: agent.name,
        about: oneLine(agent.role ?? agent.description, 120),
        readsDocuments: agent.knowledgeBaseCount > 0,
      })),
      tools: (tools?.items ?? []).slice(0, MAX_TOOLS).map((tool, index) => ({
        key: `t${index + 1}`,
        id: tool.id,
        name: tool.name,
        displayName: tool.displayName,
        about: oneLine(tool.description, 140),
        parameters: tool.parameters,
        external: tool.resultIntegrity === Integrity.EXTERNAL,
        sideEffects:
          tool.dataPolicy.sideEffects &&
          tool.dataPolicy.minIntegrity !== Integrity.EXTERNAL,
        noPersonalData: tool.dataPolicy.piiArguments === 'deny',
        usable: tool.enabled && tool.available,
      })),
      knowledgeBases,
      members,
    };
  }

  private async knowledgeBases(
    principal: AccessPrincipal,
  ): Promise<AssistantCatalogue['knowledgeBases']> {
    const readable = readableKnowledgeBaseIds(
      await this.knowledgeAccess.resolveScope(principal),
    );
    if (readable.length === 0) return [];
    const rows = await this.dataSource.getRepository(KnowledgeBase).find({
      where: { id: In(readable), organizationId: principal.organizationId },
      order: { name: 'ASC' },
      take: MAX_KNOWLEDGE_BASES,
    });
    return rows.map((row, index) => ({ key: `k${index + 1}`, id: row.id, name: row.name }));
  }

  /** People an email step can reach: active members with a verified account. */
  private async members(
    principal: AccessPrincipal,
  ): Promise<AssistantCatalogue['members']> {
    const rows = await this.dataSource.getRepository(OrganizationMember).find({
      where: {
        organizationId: principal.organizationId,
        status: MembershipStatus.ACTIVE,
        user: { status: UserStatus.ACTIVE },
      },
      relations: { user: true },
      order: { createdAt: 'ASC' },
      take: MAX_MEMBERS,
    });
    return rows.flatMap((row, index) =>
      row.user
        ? [
            {
              key: `m${index + 1}`,
              name: oneLine(
                row.displayName ?? `${row.user.firstName} ${row.user.lastName ?? ''}`,
                80,
              ),
              email: row.user.email,
              self: row.userId === principal.userId,
            },
          ]
        : [],
    );
  }

  /** The canvas as sent, if its structure can be read; it may be mid-edit and invalid. */
  private readCanvas(raw: Record<string, unknown> | undefined): WorkflowGraph | null {
    if (!raw || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
    const nodes = raw.nodes.filter(
      (node: unknown): node is WorkflowGraph['nodes'][number] =>
        typeof node === 'object' &&
        node !== null &&
        typeof (node as { id?: unknown }).id === 'string' &&
        typeof (node as { type?: unknown }).type === 'string',
    );
    const edges = raw.edges.filter(
      (edge: unknown): edge is WorkflowGraph['edges'][number] =>
        typeof edge === 'object' &&
        edge !== null &&
        typeof (edge as { source?: unknown }).source === 'string' &&
        typeof (edge as { target?: unknown }).target === 'string',
    );
    // A new canvas holds only its trigger and output: nothing to preserve.
    if (nodes.every((node) => node.type === 'trigger' || node.type === 'output'))
      return null;
    return { schemaVersion: 1, nodes, edges };
  }

  private userTurn(
    prompt: string,
    current: WorkflowGraph | null,
    catalogue: AssistantCatalogue,
  ): string {
    if (!current) return `The canvas is empty.\n\nREQUEST\n${prompt}`;
    const canvas = JSON.stringify(describeGraph(current, catalogue));
    if (canvas.length > MAX_CANVAS_CHARACTERS) {
      throw new AppException(
        ErrorCode.WORKFLOW_ASSISTANT_FAILED,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { message: 'This workflow is too large for the assistant to change.' },
      );
    }
    return `CANVAS NOW\n${canvas}\n\nREQUEST\n${prompt}`;
  }

  // ── Asking ────────────────────────────────────────────────────────────────

  private ask(
    principal: AccessPrincipal,
    model: ResolvedModel,
    redaction: RedactionOutcome,
    messages: ChatMessage[],
  ): Promise<GatewayResult> {
    // A workflow is longer than a chat answer: ask for all the platform allows.
    const ceiling = model.maxOutputTokens;
    const privacy: PrivacyGuard = redaction.session
      ? { mode: 'masked', session: redaction.session }
      : { mode: 'disabled', reason: 'workspace-policy' };
    return this.gateway.chat({
      organizationId: principal.organizationId,
      model: model.name,
      messages,
      parameters: resolveParameters(
        {
          defaultTemperature: 0,
          defaultMaxOutputTokens: ceiling,
          maxOutputTokens: ceiling,
        },
        { temperature: 0 },
      ),
      contextWindow: model.contextWindow,
      privacy,
      attribution: {
        userId: principal.userId ?? null,
        apiKeyId: principal.apiKeyId ?? null,
        agentId: null,
        purpose: InvocationPurpose.DIRECT_CHAT,
      },
    });
  }

  private async record(
    principal: AccessPrincipal,
    model: ResolvedModel,
    redaction: RedactionOutcome,
    result: GatewayResult,
    attempt: number,
  ): Promise<void> {
    await this.usage.record({
      id: randomUUID(),
      organizationId: principal.organizationId,
      // A person's own call to the model, outside any agent or run.
      purpose: InvocationPurpose.DIRECT_CHAT,
      status: InvocationStatus.COMPLETED,
      userId: principal.userId ?? null,
      apiKeyId: principal.apiKeyId ?? null,
      agentId: null,
      agentVersion: null,
      conversationId: null,
      messageId: null,
      iteration: attempt,
      provider: this.gateway.providerKind,
      model: model.name,
      errorCode: null,
      finishReason: result.finishReason,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      tokensEstimated: result.usage.estimated,
      streamed: false,
      totalMs: Math.round(result.timings.totalMs),
      ttftMs: result.timings.ttftMs === null ? null : Math.round(result.timings.ttftMs),
      queueMs: Math.round(result.timings.queueMs),
      retrievalMs: null,
      redactionMs: (
        (attempt === 1 ? redaction.timings.totalMs : 0) +
        result.timings.egressCheckMs +
        result.timings.unmaskMs
      ).toFixed(2),
      entitiesMasked: attempt === 1 ? (redaction.summary?.entities ?? 0) : 0,
      redactionDegraded: redaction.degraded,
      metrics: { placeholders: result.placeholders },
    });
  }

  // ── Checking ──────────────────────────────────────────────────────────────

  private async check(
    principal: AccessPrincipal,
    plan: CompiledPlan,
    canCreateAgents: boolean,
  ): Promise<Attempt> {
    if (!plan.graph) return { plan, valid: true, errors: [], warnings: [] };
    const problems: GraphIssue[] = plan.problems.map((message) => ({
      code: 'ASSISTANT_PLAN',
      message,
    }));
    if (!canCreateAgents && plan.newAgents.length > 0) {
      problems.push({
        code: 'REFERENCE_FORBIDDEN',
        message: 'New agents cannot be created by this user. Use only the listed agents.',
      });
    }

    const structure = validateGraph(plan.graph, this.graphs.limits);
    let errors = structure.errors;
    let warnings = structure.warnings;
    if (structure.compiled) {
      // An agent this plan proposes does not exist yet, so it cannot be "found".
      const proposed = new Set(plan.newAgents.map((agent) => agent.id));
      const awaiting = new Set(
        plan.graph.nodes.flatMap((node) =>
          (node.type === 'agent' || node.type === 'supervisor') &&
          node.data.agentId &&
          proposed.has(node.data.agentId)
            ? [node.id]
            : [],
        ),
      );
      const report = await this.workflows.validate(principal, plan.graph);
      errors = report.errors.filter(
        (issue) =>
          !(
            issue.code === 'REFERENCE_UNKNOWN' &&
            issue.nodeId &&
            awaiting.has(issue.nodeId)
          ),
      );
      warnings = report.warnings;
    }
    const all = [...problems, ...errors];
    return { plan, valid: all.length === 0, errors: all, warnings };
  }
}

function answerOnly(reply: string): Attempt {
  return {
    plan: { reply, graph: null, newAgents: [], missing: [], problems: [] },
    valid: true,
    errors: [],
    warnings: [],
  };
}

const oneLine = (value: string | null | undefined, limit: number): string =>
  (value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
