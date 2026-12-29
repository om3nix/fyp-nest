import { isDeepStrictEqual } from 'node:util';

import { extractJsonObject } from '../../tools/domain/tool-call-protocol';
import type { JsonSchema } from '../../tools/domain/json-schema';
import {
  CONDITION_OPERATORS,
  GRAPH_SCHEMA_VERSION,
  HANDLE,
  UNARY_OPERATORS,
  type ConditionOperator,
  type ConditionRule,
  type NodeType,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from './graph';

/**
 * The workflow assistant's plan: the compact notation a language model writes
 * when someone describes a workflow in their own words, and the compiler that
 * turns it into a canvas graph.
 *
 * The model never writes ids of real things. Agents, tools and knowledge bases
 * reach it as short keys (`a1`, `t2`, `k1`) and only keys from the catalogue
 * resolve, so it cannot name something its user cannot see. What it leaves out
 * is filled in by rule here — unconnected outcomes, the trigger, the layout —
 * and whatever remains wrong is found by the same validator every definition
 * passes through.
 */

export interface CatalogueAgent {
  key: string;
  id: string;
  name: string;
  about: string;
  readsDocuments: boolean;
}

export interface CatalogueTool {
  key: string;
  id: string;
  name: string;
  /** What people call it on screen. */
  displayName: string;
  about: string;
  parameters: JsonSchema;
  /** Its result is content from outside the platform. */
  external: boolean;
  sideEffects: boolean;
  /** Refuses arguments that contain personal data. */
  noPersonalData: boolean;
  usable: boolean;
}

export interface CatalogueKnowledgeBase {
  key: string;
  id: string;
  name: string;
}

export interface CatalogueMember {
  key: string;
  name: string;
  email: string;
  /** The person asking: who "email me" means. */
  self: boolean;
}

export interface AssistantCatalogue {
  agents: CatalogueAgent[];
  tools: CatalogueTool[];
  knowledgeBases: CatalogueKnowledgeBase[];
  members: CatalogueMember[];
}

/** An agent the plan needs that does not exist yet. `id` is a stand-in. */
export interface ProposedAgent {
  id: string;
  name: string;
  role: string;
  instructions: string;
  knowledgeBaseIds: string[];
}

export interface CompiledPlan {
  reply: string;
  /** Null when the answer was only words: a question, or a request for detail. */
  graph: WorkflowGraph | null;
  newAgents: ProposedAgent[];
  /** Capabilities the request needs that this workspace does not have. */
  missing: string[];
  /** What could not be compiled, phrased for the model to act on. */
  problems: string[];
}

const MAX_STEPS = 24;
const TYPES: Readonly<Record<string, NodeType>> = {
  trigger: 'trigger',
  start: 'trigger',
  agent: 'agent',
  tool: 'tool',
  retrieval: 'retrieval',
  knowledge: 'retrieval',
  condition: 'condition',
  approval: 'approval',
  supervisor: 'supervisor',
  output: 'output',
  end: 'output',
};
const COLUMN = 320;
const GAP = 44;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, limit: number): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Reads the model's reply as a JSON object; null when there is none. */
export function parsePlan(reply: string): Json | null {
  const stripped = reply.replace(/```(?:json)?/gi, '').trim();
  for (const candidate of [stripped, extractJsonObject(stripped)]) {
    if (!candidate) continue;
    try {
      const value: unknown = JSON.parse(candidate);
      if (isObject(value)) return value;
    } catch {
      // Try the next reading.
    }
  }
  return null;
}

export function compilePlan(
  answer: Json,
  catalogue: AssistantCatalogue,
  options: { newId: () => string; current?: WorkflowGraph | null },
): CompiledPlan {
  const problems: string[] = [];
  const startsAgain = answer.replace === true || isWholeWorkflow(answer);
  const current = startsAgain ? null : (options.current ?? null);
  const { plan, kept } = current
    ? mergeChange(answer, current, catalogue)
    : { plan: answer, kept: new Set<string>() };
  const triggerId = current?.nodes.find((node) => node.type === 'trigger')?.id ?? 'trigger';
  const reply = text(plan.reply, 2_000);
  const missing = list(plan.missing)
    .map((item) => text(item, 160))
    .filter(Boolean)
    .slice(0, 10);
  const steps = list(plan.steps).filter(isObject);
  if (steps.length === 0) return { reply, graph: null, newAgents: [], missing, problems };
  if (steps.length > MAX_STEPS) {
    problems.push(`Use at most ${MAX_STEPS} steps.`);
    steps.length = MAX_STEPS;
  }

  const proposals = readProposals(plan, catalogue, options.newId);
  const ids = nameSteps(steps, triggerId);
  const nodes: WorkflowNode[] = [];
  const externalTools = new Set<string>();
  const previous = new Map(options.current?.nodes.map((node) => [node.id, node]) ?? []);
  /** An agent or tool shown as unknown (its editor cannot see it) stays as it was. */
  const unchanged = (id: string, type: NodeType, key: 'agentId' | 'toolId') => {
    const before = previous.get(id);
    const value = before?.type === type ? (before.data as Json)[key] : undefined;
    return typeof value === 'string' && value ? value : undefined;
  };

  if (![...ids.values()].includes(triggerId)) nodes.push(triggerNode(triggerId, undefined));
  for (const step of steps) {
    const id = ids.get(step) as string;
    const before = previous.get(id);
    if (before && kept.has(id)) {
      // Not part of the change: exactly as its author left it.
      nodes.push(structuredClone(before));
      continue;
    }
    const type = typeOf(step);
    if (!type) {
      problems.push(`Step "${id}" has an unknown type "${text(step.type, 40)}".`);
      continue;
    }
    const tpl = (value: unknown, limit = 6_000) =>
      templates(text(value, limit), new Set(ids.values()));
    const label = text(step.label, 60);
    const base = { id, ...(label ? { label } : {}) };

    switch (type) {
      case 'trigger':
        nodes.push(triggerNode(id, label || undefined));
        break;
      case 'agent': {
        const agentId =
          resolveAgent(step.agent, catalogue, proposals) ?? unchanged(id, type, 'agentId');
        if (!agentId) problems.push(`Step "${id}" names an agent that does not exist.`);
        const schema = fieldsSchema(step.fields);
        nodes.push({
          ...base,
          type,
          data: {
            agentId: agentId ?? '',
            prompt: tpl(step.prompt) || '{{input.input}}',
            useTools: step.useTools === true,
            output: schema ? { format: 'json', schema } : { format: 'text' },
          },
        });
        break;
      }
      case 'tool': {
        const tool = findByKey(step.tool, catalogue.tools);
        const toolId = tool?.id ?? unchanged(id, type, 'toolId');
        if (!toolId) problems.push(`Step "${id}" names a tool that does not exist.`);
        else if (tool && !tool.usable)
          problems.push(`The tool of step "${id}" is switched off.`);
        if (tool?.external) externalTools.add(id);
        nodes.push({
          ...base,
          type,
          data: {
            toolId: toolId ?? '',
            arguments: toolArguments(step.args ?? step.arguments, tool, catalogue, tpl),
          },
        });
        break;
      }
      case 'retrieval': {
        const knowledgeBaseIds = list(step.kbs ?? step.knowledgeBases)
          .map((key) => findByKey(key, catalogue.knowledgeBases)?.id)
          .filter((value): value is string => !!value);
        nodes.push({
          ...base,
          type,
          data: {
            query: tpl(step.query, 1_500) || '{{input.input}}',
            topK: 5,
            ...(knowledgeBaseIds.length > 0 ? { knowledgeBaseIds } : {}),
          },
        });
        break;
      }
      case 'condition':
        nodes.push({ ...base, type, data: { rules: conditionRules(step.rules, tpl) } });
        break;
      case 'approval':
        nodes.push({
          ...base,
          type,
          data: {
            message: tpl(step.message, 2_000) || 'Please review this before it continues.',
            onTimeout: 'reject',
            allowSelfApproval: step.allowSelfApproval === true,
          },
        });
        break;
      case 'supervisor': {
        const agentId = resolveAgent(step.agent, catalogue, proposals);
        const rounds = Number(step.rounds);
        nodes.push({
          ...base,
          type,
          data: {
            strategy: step.strategy === 'round_robin' ? 'round_robin' : 'llm',
            goal: tpl(step.goal) || '{{input.input}}',
            maxRounds: Number.isInteger(rounds) ? Math.min(8, Math.max(1, rounds)) : 4,
            ...(agentId ? { agentId } : {}),
          },
        });
        break;
      }
      case 'output': {
        const value = tpl(step.value);
        nodes.push({ ...base, type, data: value ? { value } : {} });
        break;
      }
    }
  }
  if (!nodes.some((node) => node.type === 'output'))
    nodes.push({ id: freeId('output', nodes), type: 'output', data: {} });

  declareReadFields(nodes);
  const edges = connect(plan.links, nodes, ids, triggerId, problems);
  if (current) {
    keepEdges(edges, current.edges);
    dropBypassed(nodes, edges, current, kept, triggerId);
  }
  settleMixedBranches(nodes, edges, kept, problems);
  supplyMissingInput(nodes, edges);
  forgiveSkippedSteps(nodes, edges, triggerId);
  flagExternalActions(nodes, externalTools, catalogue, problems);
  flagPretendedActions(nodes, problems);
  flagToolNamesAsContent(nodes, catalogue, problems);
  keepUnmentionedSettings(nodes, previous);
  layout(nodes, edges);

  const used = new Set(
    nodes.flatMap((node) =>
      node.type === 'agent' || node.type === 'supervisor' ? [node.data.agentId] : [],
    ),
  );
  return {
    reply,
    graph: { schemaVersion: GRAPH_SCHEMA_VERSION, nodes, edges },
    newAgents: [...proposals.values()].filter((agent) => used.has(agent.id)),
    missing,
    problems,
  };
}

/**
 * An answer that runs from the trigger to an output using only its own steps is
 * a new workflow, even when the model forgot to say it replaces the old one.
 * Merging it would tangle the two together.
 */
function isWholeWorkflow(answer: Json): boolean {
  const steps = list(answer.steps).filter(isObject);
  const own = new Set(['trigger', ...steps.map((step) => String(step.id))]);
  const links = readLinks(answer.links);
  const stepOf = (end: string) => splitOutcome(end.trim(), own)[0];
  const starts = new Set([
    'trigger',
    ...steps.filter((step) => typeOf(step) === 'trigger').map((step) => String(step.id)),
  ]);
  return (
    steps.some((step) => typeOf(step) === 'output') &&
    links.some(([from]) => starts.has(stepOf(from))) &&
    links.every(([from, to]) => own.has(stepOf(from)) && own.has(stepOf(to)))
  );
}

/**
 * A change names only the steps it adds or alters, the ones it removes, and the
 * links of the outcomes it reconnects. Everything else is taken from the canvas,
 * so an edit costs few tokens and cannot disturb what it does not mention.
 */
function mergeChange(
  change: Json,
  current: WorkflowGraph,
  catalogue: AssistantCatalogue,
): { plan: Json; kept: Set<string> } {
  const changed = list(change.steps).filter(isObject);
  const removed = new Set(list(change.remove).map((id) => text(id, 80)));
  const links = list(change.links);
  if (changed.length === 0 && removed.size === 0 && links.length === 0)
    return { plan: { ...change, steps: [] }, kept: new Set() };

  const shown = describeGraph(current, catalogue);
  const same = (step: Json, other: Json) =>
    step.id === other.id || (typeOf(step) === 'trigger' && typeOf(other) === 'trigger');
  const kept = new Set<string>();
  const steps: Json[] = [];
  for (const step of shown.steps as Json[]) {
    const change = changed.find((item) => same(item, step));
    if (change) steps.push({ type: step.type, label: step.label, ...change });
    else if (step.type === 'trigger' || !removed.has(step.id as string)) {
      steps.push(step);
      kept.add(step.id as string);
    }
  }
  steps.push(
    ...changed.filter((item) => !(shown.steps as Json[]).some((step) => same(item, step))),
  );
  // An outcome the change does not mention keeps the connections it had.
  const names = new Set(steps.map((step) => step.id as string));
  const outcomeKey = (from: string) => {
    const [step, outcome] = splitOutcome(from.trim(), names);
    return `${step}:${outcome ?? HANDLE.OUT}`;
  };
  const given = readLinks(links);
  const mentioned = new Set(given.map(([from]) => outcomeKey(from)));
  const untouched = (shown.links as Array<[string, string]>).filter(
    ([from, to]) =>
      !mentioned.has(outcomeKey(from)) &&
      names.has(splitOutcome(from, names)[0]) &&
      names.has(to),
  );
  return {
    plan: { ...change, steps, links: [...untouched, ...given] },
    kept,
  };
}

/**
 * A step the change routed around: a run reached it before and cannot now.
 * Models reconnect past the old step and forget to list it as removed.
 */
function dropBypassed(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  current: WorkflowGraph,
  kept: ReadonlySet<string>,
  triggerId: string,
): void {
  const gone = new Set(
    nodes
      .filter(
        (node) =>
          kept.has(node.id) &&
          reaches(current.edges, triggerId, node.id) &&
          !reaches(edges, triggerId, node.id),
      )
      .map((node) => node.id),
  );
  if (gone.size === 0) return;
  const stay = nodes.filter((node) => !gone.has(node.id));
  nodes.splice(0, nodes.length, ...stay);
  const joined = edges.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target));
  edges.splice(0, edges.length, ...joined);
}

/** An edge that was already there keeps its id and its loop settings. */
function keepEdges(edges: WorkflowEdge[], before: readonly WorkflowEdge[]): void {
  const handle = (edge: WorkflowEdge) => edge.sourceHandle || HANDLE.OUT;
  edges.forEach((edge, index) => {
    const match = before.find(
      (old) =>
        old.source === edge.source &&
        old.target === edge.target &&
        handle(old) === handle(edge),
    );
    if (match) edges[index] = structuredClone(match);
  });
  const seen = new Set<string>();
  for (const edge of edges) {
    let id = edge.id;
    for (let copy = 2; seen.has(id); copy += 1) id = `${edge.id.slice(0, 58)}_${copy}`;
    edge.id = id;
    seen.add(id);
  }
}

// ── The current canvas, in the plan's notation ──────────────────────────────

/** Shows the model the canvas as it stands, so it can change it rather than start over. */
export function describeGraph(graph: WorkflowGraph, catalogue: AssistantCatalogue): Json {
  const agentKey = (id?: string) => catalogue.agents.find((agent) => agent.id === id)?.key;
  const steps = graph.nodes.map((node): Json => {
    const base: Json = {
      id: node.id,
      type: node.type,
      ...(node.label ? { label: node.label } : {}),
    };
    const data = isObject(node.data) ? node.data : {};
    switch (node.type) {
      case 'agent': {
        const output = data.output as { schema?: JsonSchema } | undefined;
        const fields = Object.fromEntries(
          Object.entries(output?.schema?.properties ?? {}).map(([name, field]) => [
            name,
            field.enum ?? field.type,
          ]),
        );
        return {
          ...base,
          agent: agentKey(data.agentId as string) ?? null,
          prompt: data.prompt,
          ...(data.useTools ? { useTools: true } : {}),
          ...(Object.keys(fields).length > 0 ? { fields } : {}),
        };
      }
      case 'tool':
        return {
          ...base,
          tool: catalogue.tools.find((tool) => tool.id === data.toolId)?.key ?? null,
          args: data.arguments,
        };
      case 'retrieval':
        return {
          ...base,
          query: data.query,
          kbs: list(data.knowledgeBaseIds).flatMap(
            (id) => catalogue.knowledgeBases.find((kb) => kb.id === id)?.key ?? [],
          ),
        };
      case 'condition':
        return { ...base, rules: data.rules };
      case 'approval':
        return { ...base, message: data.message };
      case 'supervisor':
        return {
          ...base,
          goal: data.goal,
          rounds: data.maxRounds,
          strategy: data.strategy,
          agent: agentKey(data.agentId as string),
        };
      case 'output':
        return { ...base, ...(data.value ? { value: data.value } : {}) };
      default:
        return base;
    }
  });
  return {
    steps,
    links: graph.edges.map((edge) => [
      edge.sourceHandle && edge.sourceHandle !== HANDLE.OUT
        ? `${edge.source}:${edge.sourceHandle}`
        : edge.source,
      edge.target,
    ]),
  };
}

// ── Steps ───────────────────────────────────────────────────────────────────

function typeOf(step: Json): NodeType | undefined {
  const name = text(step.type, 40).toLowerCase();
  if (name) return Object.hasOwn(TYPES, name) ? TYPES[name] : undefined;
  // Left out: every type has a field only it uses.
  if (step.id === 'trigger') return 'trigger';
  if (step.tool) return 'tool';
  if (step.goal !== undefined || step.rounds !== undefined) return 'supervisor';
  if (step.agent) return 'agent';
  if (step.rules) return 'condition';
  if (step.query) return 'retrieval';
  if (step.message) return 'approval';
  if (step.value !== undefined || step.id === 'output') return 'output';
  return undefined;
}

function readLinks(links: unknown): Array<[string, string]> {
  return list(links).flatMap((link): Array<[string, string]> => {
    if (Array.isArray(link) && link.length >= 2)
      return [[String(link[0]), String(link[1])]];
    if (isObject(link) && typeof link.from === 'string' && typeof link.to === 'string')
      return [[link.from, link.to]];
    return [];
  });
}

/** `check:it` → the step and its outcome, unless a step itself has that name. */
function splitOutcome(
  from: string,
  names: { has(name: string): boolean },
): [string, string | undefined] {
  const colon = from.lastIndexOf(':');
  if (names.has(from) || colon === -1) return [from, undefined];
  return [from.slice(0, colon).trim(), from.slice(colon + 1).trim()];
}

/** A canvas id for every step: one trigger, the rest readable and unique. */
function nameSteps(steps: Json[], triggerId: string): Map<Json, string> {
  const ids = new Map<Json, string>();
  const used = new Set<string>([triggerId]);
  let triggered = false;
  for (const step of [...steps]) {
    if (typeOf(step) === 'trigger') {
      if (triggered) steps.splice(steps.indexOf(step), 1);
      else ids.set(step, triggerId);
      triggered = true;
      continue;
    }
    const wanted = cleanId(step.id) || cleanId(step.type) || 'step';
    let id = wanted;
    for (let index = 2; used.has(id); index += 1) id = `${wanted}_${index}`;
    used.add(id);
    ids.set(step, id);
  }
  return ids;
}

const cleanId = (value: unknown): string =>
  text(value, 80)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

function freeId(wanted: string, nodes: readonly WorkflowNode[]): string {
  let id = wanted;
  for (let index = 2; nodes.some((node) => node.id === id); index += 1)
    id = `${wanted}_${index}`;
  return id;
}

function triggerNode(id: string, label: string | undefined): WorkflowNode {
  return {
    id,
    type: 'trigger',
    ...(label ? { label } : {}),
    data: {
      inputSchema: {
        type: 'object',
        properties: { input: { type: 'string', minLength: 1, maxLength: 32_000 } },
        required: ['input'],
        additionalProperties: false,
      },
    },
  };
}

function readProposals(
  plan: Json,
  catalogue: AssistantCatalogue,
  newId: () => string,
): Map<string, ProposedAgent> {
  const proposals = new Map<string, ProposedAgent>();
  const taken = new Set(catalogue.agents.map((agent) => agent.name.toLowerCase()));
  for (const raw of list(plan.agents).filter(isObject).slice(0, 8)) {
    const key = text(raw.key, 40).toLowerCase();
    if (!key || proposals.has(key) || findByKey(key, catalogue.agents)) continue;
    const wanted = text(raw.name, 70) || 'Assistant';
    let name = wanted;
    for (let index = 2; taken.has(name.toLowerCase()); index += 1)
      name = `${wanted} ${index}`;
    taken.add(name.toLowerCase());
    proposals.set(key, {
      id: newId(),
      name,
      role: text(raw.role, 160),
      instructions: text(raw.instructions, 4_000),
      knowledgeBaseIds: list(raw.kbs).flatMap(
        (item) => findByKey(item, catalogue.knowledgeBases)?.id ?? [],
      ),
    });
  }
  return proposals;
}

/** By key, or by exact name: models sometimes write what they read. */
function findByKey<T extends { key: string; name: string }>(
  value: unknown,
  items: readonly T[],
): T | undefined {
  const wanted = text(value, 120).toLowerCase();
  if (!wanted) return undefined;
  return (
    items.find((item) => item.key === wanted) ??
    items.find((item) => item.name.toLowerCase() === wanted)
  );
}

function resolveAgent(
  value: unknown,
  catalogue: AssistantCatalogue,
  proposals: ReadonlyMap<string, ProposedAgent>,
): string | undefined {
  const wanted = text(value, 120).toLowerCase();
  return (
    proposals.get(wanted)?.id ??
    findByKey(value, catalogue.agents)?.id ??
    [...proposals.values()].find((agent) => agent.name.toLowerCase() === wanted)?.id
  );
}

/** `{"department": ["IT","HR"], "title": "string"}` → a closed JSON Schema. */
function fieldsSchema(value: unknown): JsonSchema | null {
  if (!isObject(value)) return null;
  const properties: Record<string, JsonSchema> = {};
  for (const [name, kind] of Object.entries(value).slice(0, 20)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(name)) continue;
    if (Array.isArray(kind)) {
      const options = [...new Set(kind.map((item) => String(item).slice(0, 80)))];
      properties[name] =
        options.length > 0
          ? { type: 'string', enum: options.slice(0, 30) }
          : { type: 'string' };
    } else {
      const type = String(kind).toLowerCase();
      properties[name] = {
        type: ['number', 'integer', 'boolean'].includes(type)
          ? (type as 'number' | 'integer' | 'boolean')
          : 'string',
      };
    }
  }
  const names = Object.keys(properties);
  return names.length === 0
    ? null
    : { type: 'object', properties, required: names, additionalProperties: false };
}

function toolArguments(
  value: unknown,
  tool: CatalogueTool | undefined,
  catalogue: AssistantCatalogue,
  tpl: (value: unknown) => string,
): Json {
  const allowed = tool?.parameters.properties;
  const convert = (item: unknown): unknown => {
    if (typeof item === 'string') {
      // A member is named by key; their address never needs to reach the model.
      const member = /^@(m\d+)$/i.exec(item.trim());
      const found = member && findByKey(member[1], catalogue.members);
      return found ? found.email : tpl(item);
    }
    if (Array.isArray(item)) return item.map(convert);
    if (isObject(item))
      return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, convert(v)]));
    return item;
  };
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name]) => !allowed || Object.hasOwn(allowed, name))
      .map(([name, item]) => [name, convert(item)]),
  );
}

function conditionRules(value: unknown, tpl: (value: unknown) => string): ConditionRule[] {
  const rules: ConditionRule[] = [];
  for (const raw of list(value).filter(isObject).slice(0, 12)) {
    const reserved = new Set<string>([HANDLE.ELSE, HANDLE.ERROR, HANDLE.OUT]);
    let id =
      cleanId(raw.id)
        .replace(/^[^A-Za-z]+/, '')
        .slice(0, 30) || 'match';
    if (reserved.has(id) || rules.some((rule) => rule.id === id))
      id = `rule_${rules.length + 1}`;
    const requested = text(raw.operator ?? raw.op, 20) as ConditionOperator;
    let operator = CONDITION_OPERATORS.includes(requested) ? requested : 'equals';
    let operand = raw.operand ?? raw.equals;
    if (['gt', 'gte', 'lt', 'lte'].includes(operator)) operand = Number(operand);
    if (operator === 'equals' && typeof operand === 'boolean') {
      operator = operand ? 'is_true' : 'is_false';
    }
    rules.push({
      id,
      value: tpl(raw.value),
      operator,
      ...(UNARY_OPERATORS.has(operator)
        ? {}
        : {
            operand: ['string', 'number'].includes(typeof operand)
              ? (operand as string | number)
              : '',
          }),
    });
  }
  return rules;
}

/**
 * Accepts the shorthands a model reaches for: `{{sorter.title}}` and
 * `{{sorter.output.title}}` for a step's output, `{{trigger}}` or `{{input}}`
 * for what the run was given.
 */
function templates(value: string, stepIds: ReadonlySet<string>): string {
  return value.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (whole, body: string) => {
    const optional = body.endsWith('?') ? '?' : '';
    const path = body
      .replace(/\?$/, '')
      .split('.')
      .map((part) => part.trim());
    if (path[0] === 'nodes') path.shift();
    if (path[0] === 'trigger' || path[0] === 'input') return '{{input.input}}';
    const id = stepIds.has(path[0]) ? path[0] : cleanId(path[0]);
    if (!stepIds.has(id)) return whole;
    const rest = path.slice(1);
    if (rest[0] === 'output') rest.shift();
    return `{{${['nodes', id, 'output', ...rest].join('.')}${optional}}}`;
  });
}

// ── Links ───────────────────────────────────────────────────────────────────

function outcomes(node: WorkflowNode): string[] {
  switch (node.type) {
    case 'condition':
      return [...node.data.rules.map((rule) => rule.id), HANDLE.ELSE];
    case 'approval':
      return [HANDLE.APPROVED, HANDLE.REJECTED];
    case 'supervisor':
      return [HANDLE.DONE];
    case 'output':
      return [];
    default:
      return [HANDLE.OUT];
  }
}

function connect(
  links: unknown,
  nodes: WorkflowNode[],
  ids: ReadonlyMap<Json, string>,
  triggerId: string,
  problems: string[],
): WorkflowEdge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const wrote = new Map<string, string>();
  for (const [step, id] of ids) wrote.set(text(step.id, 80), id);
  const find = (name: string) =>
    byId.get(wrote.get(name) ?? '') ??
    byId.get(name) ??
    byId.get(cleanId(name)) ??
    (Object.hasOwn(TYPES, name)
      ? nodes.find((node) => node.type === TYPES[name])
      : undefined);

  const edges: WorkflowEdge[] = [];
  const add = (source: WorkflowNode, handle: string, target: WorkflowNode) => {
    if (source.id === target.id || target.type === 'trigger') return;
    if (
      edges.some(
        (edge) =>
          edge.source === source.id &&
          edge.target === target.id &&
          (edge.sourceHandle ?? HANDLE.OUT) === handle,
      )
    )
      return;
    const loops = source.type === 'condition' && reaches(edges, target.id, source.id);
    edges.push({
      id: `e${edges.length + 1}_${source.id}_${target.id}`.slice(0, 64),
      source: source.id,
      target: target.id,
      ...(handle === HANDLE.OUT ? {} : { sourceHandle: handle }),
      ...(loops && handle !== HANDLE.ELSE
        ? { data: { loop: { maxIterations: 2, onExhausted: 'fall_through' as const } } }
        : {}),
    });
  };

  const given = readLinks(links);
  for (const [from, to] of given) {
    const [name, outcome] = splitOutcome(from.trim(), wrote);
    const source = find(name);
    const target = find(splitOutcome(to.trim(), wrote)[0]);
    if (!source || !target) {
      problems.push(`The link ${from} → ${to} names a step that does not exist.`);
      continue;
    }
    add(source, handleFor(source, outcome, target), target);
  }
  if (given.length === 0) {
    // No links at all: the steps were listed in order.
    const inOrder = [
      ...nodes.filter((node) => node.type === 'trigger'),
      ...nodes.filter((node) => node.type !== 'trigger' && node.type !== 'output'),
      ...nodes.filter((node) => node.type === 'output'),
    ];
    inOrder.slice(1).forEach((node, index) => {
      const source = inOrder[index];
      const [first] = outcomes(source);
      if (first) add(source, first, node);
    });
  }

  // Nothing is left hanging: a run ends at an output whichever way it goes.
  const workers = new Set(
    edges.filter((edge) => edge.sourceHandle === HANDLE.WORKER).map((edge) => edge.target),
  );
  const output = nodes.find((node) => node.type === 'output') as WorkflowNode;
  const trigger = byId.get(triggerId) as WorkflowNode;
  if (!edges.some((edge) => edge.source === triggerId)) {
    const first = nodes.find(
      (node) => node.type !== 'trigger' && !edges.some((edge) => edge.target === node.id),
    );
    add(trigger, HANDLE.OUT, first ?? output);
  }
  for (const node of nodes) {
    if (workers.has(node.id)) continue;
    for (const outcome of outcomes(node)) {
      const taken = edges.some(
        (edge) => edge.source === node.id && (edge.sourceHandle ?? HANDLE.OUT) === outcome,
      );
      if (!taken) add(node, outcome, output);
    }
  }
  return edges;
}

function handleFor(
  source: WorkflowNode,
  outcome: string | undefined,
  target: WorkflowNode,
): string {
  const known = outcomes(source);
  if (outcome) {
    if (source.type === 'condition') {
      const rule = known.find((id) => id === outcome || id === cleanId(outcome));
      if (rule) return rule;
    }
    if (known.includes(outcome)) return outcome;
    if (source.type === 'supervisor' && outcome === HANDLE.WORKER) return HANDLE.WORKER;
    if (
      outcome === HANDLE.ERROR &&
      ['agent', 'tool', 'retrieval', 'supervisor'].includes(source.type)
    )
      return HANDLE.ERROR;
  }
  if (source.type === 'supervisor' && target.type === 'agent') return HANDLE.WORKER;
  return known[0] ?? HANDLE.OUT;
}

function reaches(edges: readonly WorkflowEdge[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of edges)
      if (edge.source === id && !edge.data?.loop) stack.push(edge.target);
  }
  return false;
}

// ── Making it run ───────────────────────────────────────────────────────────

const REFERENCE = /\{\{nodes\.([A-Za-z0-9_-]+)\.output((?:\.[A-Za-z0-9_-]+)*)\}\}/g;

/**
 * A step that reads `{{sorter.category}}` needs the sorter to return data with
 * that field. Models often write the reference and forget the declaration;
 * what the field must be is plain from how it is used.
 */
function declareReadFields(nodes: WorkflowNode[]): void {
  const wanted = new Map<string, Map<string, JsonSchema>>();
  const want = (id: string, field: string, schema: JsonSchema) => {
    const fields = wanted.get(id) ?? new Map<string, JsonSchema>();
    const known = fields.get(field);
    const choices = [...(known?.enum ?? []), ...(schema.enum ?? [])];
    fields.set(
      field,
      choices.length > 0
        ? { type: 'string', enum: [...new Set(choices)] }
        : known && known.type !== 'string'
          ? known
          : schema,
    );
    wanted.set(id, fields);
  };
  const fieldsIn = (value: unknown) =>
    [...JSON.stringify(value ?? null).matchAll(REFERENCE)].flatMap(([, id, path]) =>
      path ? [{ id, field: path.split('.')[1] }] : [],
    );
  for (const node of nodes) {
    for (const { id, field } of fieldsIn(node.data)) want(id, field, { type: 'string' });
    if (node.type !== 'condition') continue;
    for (const rule of node.data.rules) {
      for (const { id, field } of fieldsIn(rule.value)) {
        if (rule.operator === 'is_true' || rule.operator === 'is_false')
          want(id, field, { type: 'boolean' });
        else if (typeof rule.operand === 'number') want(id, field, { type: 'number' });
        else if (rule.operator === 'equals' && rule.operand)
          want(id, field, { type: 'string', enum: [String(rule.operand)] });
      }
    }
  }
  for (const node of nodes) {
    const fields = wanted.get(node.id);
    if (node.type !== 'agent' || !fields) continue;
    const before =
      node.data.output?.format === 'json' ? node.data.output.schema : undefined;
    const properties: Record<string, JsonSchema> = { ...before?.properties };
    const missing = [...fields].filter(([name]) => !Object.hasOwn(properties, name));
    if (missing.length === 0) continue;
    for (const [name, schema] of missing) {
      // A choice list needs a way to say "none of these", or every input fits one.
      properties[name] = schema.enum
        ? { ...schema, enum: [...new Set([...schema.enum, 'Other'])] }
        : schema;
    }
    node.data.output = {
      format: 'json',
      schema: {
        ...before,
        type: 'object',
        properties,
        required: [
          ...new Set([...(before?.required ?? []), ...missing.map(([name]) => name)]),
        ],
        additionalProperties: before?.additionalProperties ?? false,
      },
    };
  }
}

/**
 * "Read the email and …" without the email: a prompt that reads nothing gives
 * the model nothing to work on, and it answers anyway. Such a step gets the
 * text the run started with, and what the step before it found or wrote.
 */
function supplyMissingInput(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): void {
  for (const node of nodes) {
    if (node.type !== 'agent' && node.type !== 'supervisor') continue;
    const text = node.type === 'agent' ? node.data.prompt : node.data.goal;
    if (!text || text.includes('{{')) continue;
    const incoming = edges.filter((edge) => edge.target === node.id && !edge.data?.loop);
    const before = nodes.find((item) => item.id === incoming[0]?.source);
    const reads =
      incoming.length === 1 &&
      before &&
      ['agent', 'supervisor', 'retrieval'].includes(before.type)
        ? `\n\n{{nodes.${before.id}.output}}`
        : '';
    const supplied = `${text}\n\n{{input.input}}${reads}`;
    if (node.type === 'agent') node.data.prompt = supplied;
    else node.data.goal = supplied;
  }
}

/**
 * After a branch, a step may read from another that did not run. Such a
 * reference renders as nothing rather than failing the run.
 */
function forgiveSkippedSteps(
  nodes: WorkflowNode[],
  edges: readonly WorkflowEdge[],
  triggerId: string,
): void {
  const forward = edges.filter((edge) => !edge.data?.loop);
  /** Whether every path from the trigger to `target` passes through `step`. */
  const certain = (step: string, target: string) =>
    !reaches(
      forward.filter((edge) => edge.source !== step && edge.target !== step),
      triggerId,
      target,
    );
  for (const node of nodes) {
    node.data = rewrite(node.data, (value) =>
      value.replace(REFERENCE, (whole, id: string, path: string) =>
        certain(id, node.id) ? whole : `{{nodes.${id}.output${path}?}}`,
      ),
    ) as never;
  }
}

function rewrite(value: unknown, change: (value: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((item) => rewrite(item, change));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewrite(item, change)]),
    );
  return value;
}

/**
 * Branches that join in a shared step and then split again: the same tool would
 * act once per branch on every run, such as two tickets for one email. The graph
 * is valid, so nothing else notices. Two steps that do exactly the same become
 * one; two that differ are a question only the author can answer.
 */
function settleMixedBranches(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  kept: ReadonlySet<string>,
  problems: string[],
): void {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const forward = edges.filter((edge) => !edge.data?.loop);
  for (const shared of [...nodes]) {
    const branches = nodes.filter((node) => {
      if (node.type !== 'condition' && node.type !== 'approval') return false;
      const leading = forward.filter(
        (edge) => edge.source === node.id && reaches(edges, edge.target, shared.id),
      );
      return new Set(leading.map((edge) => edge.sourceHandle)).size > 1;
    });
    if (branches.length === 0) continue;
    const seen = new Map<string, string>();
    for (const edge of forward) {
      if (edge.source !== shared.id || !nodes.some((node) => node.id === edge.target))
        continue;
      const target = byId.get(edge.target);
      if (target?.type !== 'tool' || !target.data.toolId) continue;
      const key = `${edge.sourceHandle ?? HANDLE.OUT}:${target.data.toolId}`;
      const other = seen.get(key);
      const twin = other ? byId.get(other) : undefined;
      if (
        twin?.type === 'tool' &&
        twin.id !== target.id &&
        !kept.has(target.id) &&
        isDeepStrictEqual(twin.data.arguments, target.data.arguments)
      ) {
        replaceStep(nodes, edges, target.id, twin.id);
      } else if (other && other !== target.id) {
        problems.push(
          `Steps "${other}" and "${target.id}" both run on every branch, because the branches ` +
            `join at "${shared.id}". Use one of them, or give each branch its own copy of "${shared.id}".`,
        );
      } else seen.set(key, target.id);
    }
  }
}

/** Removes a step; what followed it, or read it, now uses `into`. */
function replaceStep(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  id: string,
  into: string,
): void {
  const linked = (edge: WorkflowEdge) =>
    `${edge.source}:${edge.sourceHandle ?? HANDLE.OUT}>${edge.target}`;
  const seen = new Set<string>();
  const next = edges
    .filter((edge) => edge.target !== id)
    .map((edge) => (edge.source === id ? { ...edge, source: into } : edge))
    .filter((edge) => !seen.has(linked(edge)) && seen.add(linked(edge)));
  edges.splice(0, edges.length, ...next);
  nodes.splice(
    nodes.findIndex((node) => node.id === id),
    1,
  );
  for (const node of nodes) {
    node.data = rewrite(node.data, (value) =>
      value.replace(REFERENCE, (match, step: string, path: string) =>
        step === id ? `{{nodes.${into}.output${path}}}` : match,
      ),
    ) as typeof node.data;
  }
}

/**
 * A run refuses to act on content from outside. Where that content is only a
 * detail in a sentence ("Ticket … created for: printer"), it is left out; where
 * it is the whole value, the plan is a mistake now.
 */
function flagExternalActions(
  nodes: readonly WorkflowNode[],
  externalTools: ReadonlySet<string>,
  catalogue: AssistantCatalogue,
  problems: string[],
): void {
  for (const node of nodes) {
    if (node.type !== 'tool') continue;
    const tool = catalogue.tools.find((item) => item.id === node.data.toolId);
    if (!tool?.sideEffects) continue;
    node.data.arguments = rewrite(node.data.arguments, (value) => {
      // With its label, if it has one: "Ticket number: {{ticket}}."
      const without = value.replace(
        /((?:^|(?<=[.!?\n]\s{0,3}))[^.!?:{}\n]{1,40}:\s*)?\{\{nodes\.([A-Za-z0-9_-]+)\.output(?:\.[A-Za-z0-9_-]+)*\??\}\}/g,
        (match, _label: string | undefined, step: string) =>
          externalTools.has(step) ? '' : match,
      );
      if (without === value) return value;
      const kept = without
        .replace(/\(\s*\)|["'“”]\s*["'“”]/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\s+([.,;!?])/g, '$1')
        .replace(/([.!?])[.,;]+/g, '$1')
        .trim();
      return /[\p{L}\p{N}]{3}/u.test(kept) ? kept : value;
    }) as typeof node.data.arguments;
    const source = JSON.stringify(node.data.arguments);
    for (const id of externalTools) {
      if (id !== node.id && source.includes(`{{nodes.${id}.output`))
        problems.push(
          `Step "${node.id}" acts on the result of the outside tool "${id}", which a run refuses. ` +
            'Do not use that result in its args.',
        );
    }
  }
}

const ORDERS_AN_EMAIL =
  /^\s*(?:please\s+)?(?:send\b|(?:e-?mail|notify|message)\s+(?!is\b|was\b|text\b|body\b|content\b|below\b))|\be-?mail\s+(?:karo|kardo|kar\s?do|krdo|kr\s?do|bhejo|bhej\s?do)\b/i;

/**
 * An agent that is told to send something, but may not use tools, can only
 * claim that it did: the run would go green and nobody would hear anything.
 * Text that a tool step goes on to send is a draft, and fine.
 */
function flagPretendedActions(nodes: readonly WorkflowNode[], problems: string[]): void {
  const sent = JSON.stringify(
    nodes.filter((node) => node.type === 'tool').map((node) => node.data),
  );
  for (const node of nodes) {
    if (node.type !== 'agent' || node.data.useTools === true) continue;
    if (sent.includes(`{{nodes.${node.id}.output`)) continue;
    if (ORDERS_AN_EMAIL.test(text(node.data.prompt, 4_000)))
      problems.push(
        `Step "${node.id}" is an agent, so it only writes text and nothing is sent. Make it a tool step that uses send_email.`,
      );
  }
}

/** A ticket titled with the name of the tool that opens it says nothing. */
function flagToolNamesAsContent(
  nodes: readonly WorkflowNode[],
  catalogue: AssistantCatalogue,
  problems: string[],
): void {
  const plain = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  for (const node of nodes) {
    if (node.type !== 'tool') continue;
    const tool = catalogue.tools.find((item) => item.id === node.data.toolId);
    if (!tool || !isObject(node.data.arguments)) continue;
    for (const [name, value] of Object.entries(node.data.arguments))
      if (
        typeof value === 'string' &&
        [plain(tool.name), plain(tool.displayName)].includes(plain(value))
      )
        problems.push(
          `The "${name}" of step "${node.id}" is only the name of the tool. Fill it from an earlier step.`,
        );
  }
}

/** Settings the notation does not carry survive an edit of the same step. */
function keepUnmentionedSettings(
  nodes: WorkflowNode[],
  previous: ReadonlyMap<string, WorkflowNode>,
): void {
  const kept = ['timeoutMs', 'retry', 'maxToolIterations', 'inputSchema'] as const;
  for (const node of nodes) {
    const before = previous.get(node.id);
    if (!before || before.type !== node.type || !isObject(before.data)) continue;
    const old = before.data;
    const data = node.data as Json;
    for (const key of kept) if (old[key] !== undefined) data[key] = old[key];
    if (!node.label && before.label) node.label = before.label;
  }
}

/** Left to right by distance from the trigger, each column centred. */
function layout(nodes: WorkflowNode[], edges: readonly WorkflowEdge[]): void {
  const depth = new Map(nodes.map((node) => [node.id, 0]));
  const forward = edges.filter((edge) => !edge.data?.loop);
  for (let round = 0; round < nodes.length; round += 1) {
    let moved = false;
    for (const edge of forward) {
      const next = (depth.get(edge.source) ?? 0) + 1;
      if (next > (depth.get(edge.target) ?? 0) && next <= nodes.length) {
        depth.set(edge.target, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const columns = new Map<number, WorkflowNode[]>();
  for (const node of nodes) {
    const column = depth.get(node.id) ?? 0;
    columns.set(column, [...(columns.get(column) ?? []), node]);
  }
  const middle = new Map<string, number>();
  for (const column of [...columns.keys()].sort((a, b) => a - b)) {
    // Beside what leads to it, in the order of the outcomes, so lines cross less.
    const wanted = (node: WorkflowNode): number => {
      const from = forward.filter((edge) => edge.target === node.id);
      if (from.length === 0) return 0;
      const total = from.reduce((sum, edge) => {
        const source = nodes.find((item) => item.id === edge.source) as WorkflowNode;
        const outcome = outcomes(source).indexOf(edge.sourceHandle || HANDLE.OUT);
        return sum + (middle.get(edge.source) ?? 0) + Math.max(0, outcome);
      }, 0);
      return total / from.length;
    };
    const members = (columns.get(column) as WorkflowNode[])
      .map((node) => ({ node, at: wanted(node) }))
      .sort((a, b) => a.at - b.at)
      .map(({ node }) => node);
    const heights = members.map(heightOf);
    const total = heights.reduce((sum, height) => sum + height + GAP, -GAP);
    let top = -total / 2;
    members.forEach((node, index) => {
      middle.set(node.id, top + heights[index] / 2);
      node.position = { x: column * COLUMN, y: Math.round(top) };
      top += heights[index] + GAP;
    });
  }
}

/** About how tall the canvas draws a step: its heading, and a row per outcome. */
function heightOf(node: WorkflowNode): number {
  const rows = outcomes(node).length + (node.type === 'supervisor' ? 2 : 1);
  return node.type === 'output' ? 70 : 84 + rows * 24;
}
