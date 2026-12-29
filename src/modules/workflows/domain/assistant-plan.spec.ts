import { randomUUID } from 'node:crypto';
import {
  compilePlan,
  describeGraph,
  parsePlan,
  type AssistantCatalogue,
  type CompiledPlan,
} from './assistant-plan';
import { assistantSystemPrompt } from './assistant-prompt';
import type { WorkflowGraph } from './graph';
import { validateGraph } from './graph-validation';

const limits = {
  maxNodes: 50,
  maxEdges: 150,
  maxSteps: 100,
  maxLoopIterations: 10,
  maxSupervisorRounds: 12,
  maxToolIterations: 8,
  maxTimeoutMs: 600_000,
  maxAttempts: 3,
} as unknown as Parameters<typeof validateGraph>[1];

const SORTER = randomUUID();
const EMAIL = randomUUID();
const JIRA = randomUUID();
const KB = randomUUID();

const catalogue: AssistantCatalogue = {
  agents: [
    { key: 'a1', id: SORTER, name: 'Ticket Sorter', about: 'sorts', readsDocuments: false },
  ],
  tools: [
    {
      key: 't1',
      id: JIRA,
      name: 'create_jira_ticket',
      displayName: 'Create Jira ticket',
      about: 'Opens a ticket',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, details: { type: 'string' } },
        required: ['title', 'details'],
      },
      external: true,
      sideEffects: true,
      noPersonalData: false,
      usable: true,
    },
    {
      key: 't2',
      id: EMAIL,
      name: 'send_email',
      displayName: 'Send email to a member',
      about: 'Emails a member',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string' },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['to', 'subject', 'body'],
      },
      external: false,
      sideEffects: true,
      noPersonalData: false,
      usable: true,
    },
  ],
  knowledgeBases: [{ key: 'k1', id: KB, name: 'Policies' }],
  members: [{ key: 'm1', name: 'Sana', email: 'sana@example.com', self: true }],
};

const compile = (plan: Record<string, unknown>, current?: WorkflowGraph): CompiledPlan =>
  compilePlan(plan, catalogue, { newId: randomUUID, current });
const graphOf = (plan: CompiledPlan): WorkflowGraph => {
  if (!plan.graph) throw new Error('no graph');
  return plan.graph;
};
const node = (plan: CompiledPlan, id: string) =>
  graphOf(plan).nodes.find((item) => item.id === id);
const errorsOf = (plan: CompiledPlan) => validateGraph(graphOf(plan), limits).errors;

const SUPPORT = {
  reply: 'Ban gaya.',
  steps: [
    { id: 'trigger', type: 'trigger' },
    {
      id: 'sorter',
      type: 'agent',
      agent: 'a1',
      prompt: 'Sort: {{input.input}}',
      fields: { department: ['IT', 'HR'], title: 'string', urgent: 'boolean' },
    },
    {
      id: 'check',
      type: 'condition',
      rules: [
        { id: 'it', value: '{{sorter.department}}', operator: 'equals', operand: 'IT' },
      ],
    },
    {
      id: 'ticket',
      type: 'tool',
      tool: 't1',
      args: { title: '{{sorter.title}}', details: '{{trigger}}', made_up: 'x' },
    },
    {
      id: 'mail',
      type: 'tool',
      tool: 'send_email',
      args: { to: '@m1', subject: '{{sorter.output.title}}', body: 'New request' },
    },
    { id: 'done', type: 'output', value: 'Ticket {{ticket}} mail {{mail}}' },
  ],
  links: [
    ['trigger', 'sorter'],
    ['sorter', 'check'],
    ['check:it', 'ticket'],
    ['check:else', 'mail'],
    ['ticket', 'done'],
    ['mail', 'done'],
  ],
};

describe('workflow assistant plans', () => {
  it('compiles a branching plan into a valid, filled-in graph', () => {
    const plan = compile(SUPPORT);
    expect(plan.problems).toEqual([]);
    expect(errorsOf(plan)).toEqual([]);
    expect(node(plan, 'ticket')?.data).toEqual({
      toolId: JIRA,
      arguments: {
        title: '{{nodes.sorter.output.title}}',
        details: '{{input.input}}',
      },
    });
    expect(node(plan, 'mail')?.data).toMatchObject({
      toolId: EMAIL,
      arguments: { to: 'sana@example.com' },
    });
  });

  it('makes a reference to a branch that may be skipped optional', () => {
    expect(node(compile(SUPPORT), 'done')?.data).toEqual({
      value: 'Ticket {{nodes.ticket.output?}} mail {{nodes.mail.output?}}',
    });
  });

  it('completes what the model left out: trigger, output and unconnected outcomes', () => {
    const plan = compile({
      steps: [
        { id: 'ask', type: 'approval', message: 'OK?' },
        { id: 'work', type: 'agent', agent: 'a1', prompt: 'Do {{input}}' },
      ],
      links: [['ask:approved', 'work']],
    });
    expect(errorsOf(plan)).toEqual([]);
    const { edges } = graphOf(plan);
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'trigger', target: 'ask' }),
        expect.objectContaining({
          source: 'ask',
          sourceHandle: 'rejected',
          target: 'output',
        }),
        expect.objectContaining({ source: 'work', target: 'output' }),
      ]),
    );
  });

  it('proposes new agents with a stand-in id, only when a step uses them', () => {
    const plan = compile({
      agents: [
        {
          key: 'n1',
          name: 'Ticket Sorter',
          role: 'a writer',
          instructions: 'Write.',
          kbs: ['k1'],
        },
        { key: 'n2', name: 'Unused' },
      ],
      steps: [{ id: 'write', type: 'agent', agent: 'n1', prompt: 'Write' }],
    });
    expect(plan.newAgents).toHaveLength(1);
    expect(plan.newAgents[0]).toMatchObject({
      name: 'Ticket Sorter 2',
      knowledgeBaseIds: [KB],
    });
    expect(node(plan, 'write')?.data).toMatchObject({ agentId: plan.newAgents[0].id });
    expect(errorsOf(plan)).toEqual([]);
  });

  it('never resolves a thing that is not in the catalogue', () => {
    const foreign = randomUUID();
    const plan = compile({
      steps: [
        { id: 'x', type: 'agent', agent: foreign, prompt: 'x' },
        { id: 'y', type: 'tool', tool: foreign, args: {} },
      ],
    });
    expect(plan.problems).toHaveLength(2);
    expect(JSON.stringify(plan.graph)).not.toContain(foreign);
  });

  it('refuses to act on the result of an outside tool', () => {
    const plan = compile({
      steps: [
        { id: 'ticket', type: 'tool', tool: 't1', args: { title: 'a', details: 'b' } },
        {
          id: 'mail',
          type: 'tool',
          tool: 't2',
          args: { to: '@m1', subject: 'x', body: '{{ticket}}' },
        },
      ],
    });
    expect(plan.problems.join()).toContain('outside tool');
  });

  it('connects a supervisor to its workers', () => {
    const plan = compile({
      steps: [
        { id: 'lead', type: 'supervisor', goal: '{{input.input}}', rounds: 3 },
        { id: 'w1', type: 'agent', agent: 'a1', prompt: 'Help' },
        { id: 'w2', type: 'agent', agent: 'a1', prompt: 'Help' },
        { id: 'end', type: 'output', value: '{{lead}}' },
      ],
      links: [
        ['trigger', 'lead'],
        ['lead:worker', 'w1'],
        ['lead', 'w2'],
        ['lead:done', 'end'],
      ],
    });
    expect(errorsOf(plan)).toEqual([]);
  });

  it('shows the canvas in its own notation and survives the round trip', () => {
    const first = graphOf(compile(SUPPORT));
    const shown = describeGraph(first, catalogue);
    expect(JSON.stringify(shown)).not.toContain(SORTER);
    const again = compile({ reply: '', ...shown }, first);
    expect(again.problems).toEqual([]);
    expect(graphOf(again).nodes.map((item) => item.data)).toEqual(
      first.nodes.map((item) => item.data),
    );
  });

  it('applies a change without disturbing the rest of the canvas', () => {
    const first = graphOf(compile(SUPPORT));
    const sorter = first.nodes.find((item) => item.id === 'sorter');
    (sorter?.data as { timeoutMs?: number }).timeoutMs = 9_000;
    const changed = compile(
      {
        reply: 'ok',
        steps: [{ id: 'ok_first', type: 'approval', message: 'Send {{sorter.title}}?' }],
        links: [
          ['check:else', 'ok_first'],
          ['ok_first:approved', 'mail'],
          ['ok_first:rejected', 'done'],
        ],
      },
      first,
    );
    expect(changed.problems).toEqual([]);
    expect(errorsOf(changed)).toEqual([]);
    expect(node(changed, 'sorter')?.data).toEqual(sorter?.data);
    expect(graphOf(changed).nodes).toHaveLength(first.nodes.length + 1);
    expect(graphOf(changed).edges).toHaveLength(first.edges.length + 2);
    const ids = graphOf(changed).edges.map((edge) => edge.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(first.edges[0].id);
  });

  it('removes a step and its links, and starts again only when asked', () => {
    const first = graphOf(compile(SUPPORT));
    const removed = compile(
      { remove: ['mail'], steps: [{ id: 'done', value: 'Ok' }] },
      first,
    );
    expect(node(removed, 'mail')).toBeUndefined();
    expect(errorsOf(removed)).toEqual([]);
    const restarted = compile(
      { replace: true, steps: [{ id: 'only', type: 'agent', agent: 'a1', prompt: 'x' }] },
      first,
    );
    expect(graphOf(restarted).nodes.map((item) => item.id)).toEqual([
      'trigger',
      'only',
      'output',
    ]);
  });

  it('notices branches that join and then act twice', () => {
    const steps = [
      { id: 'sorter', type: 'agent', agent: 'a1', prompt: '{{input.input}}' },
      {
        id: 'check',
        type: 'condition',
        rules: [
          { id: 'it', value: '{{sorter.team}}', operator: 'equals', operand: 'IT' },
          { id: 'pay', value: '{{sorter.team}}', operator: 'equals', operand: 'Pay' },
        ],
      },
      { id: 'writer', type: 'agent', agent: 'a1', prompt: '{{input.input}}' },
      { id: 'one', type: 'tool', tool: 't1', args: { title: 'a', details: 'b' } },
      { id: 'two', type: 'tool', tool: 't1', args: { title: 'Pay', details: 'b' } },
    ];
    const start = [
      ['trigger', 'sorter'],
      ['sorter', 'check'],
    ];
    const joined = compile({
      steps,
      links: [
        ...start,
        ['check:it', 'writer'],
        ['check:pay', 'writer'],
        ['writer', 'one'],
        ['writer', 'two'],
      ],
    });
    expect(joined.problems.join()).toContain('both run on every branch');

    const same = compile({
      steps: [
        ...steps.slice(0, 4),
        { ...steps[3], id: 'two' },
        { id: 'end', type: 'output', value: '{{two}}' },
      ],
      links: [
        ...start,
        ['check:it', 'writer'],
        ['check:pay', 'writer'],
        ['writer', 'one'],
        ['writer', 'two'],
        ['two', 'end'],
      ],
    });
    expect(same.problems).toEqual([]);
    expect(node(same, 'two')).toBeUndefined();
    expect(errorsOf(same)).toEqual([]);
    expect(graphOf(same).edges).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'one', target: 'end' })]),
    );

    const apart = compile({
      steps,
      links: [...start, ['check:it', 'one'], ['check:pay', 'writer'], ['writer', 'two']],
    });
    expect(apart.problems).toEqual([]);
  });

  it('starts again when the answer is a whole workflow', () => {
    const plan = compile(
      {
        steps: [
          { id: 'mail2', type: 'agent', agent: 'a1', prompt: '{{input.input}}' },
          { id: 'end', type: 'output', value: '{{mail2}}' },
        ],
        links: [
          ['trigger', 'mail2'],
          ['mail2', 'end'],
        ],
      },
      graphOf(compile(SUPPORT)),
    );
    expect(graphOf(plan).nodes.map((item) => item.id)).toEqual(['trigger', 'mail2', 'end']);
  });

  it('drops a step the change routed around', () => {
    const plan = compile(
      {
        steps: [
          {
            id: 'new_ticket',
            type: 'tool',
            tool: 't1',
            args: { title: 'a', details: 'b' },
          },
        ],
        links: [
          ['check:it', 'new_ticket'],
          ['new_ticket', 'done'],
        ],
      },
      graphOf(
        compile({
          ...SUPPORT,
          steps: SUPPORT.steps.map((step) =>
            step.id === 'done' ? { ...step, value: 'ok' } : step,
          ),
        }),
      ),
    );
    expect(node(plan, 'ticket')).toBeUndefined();
    expect(node(plan, 'mail')).toBeDefined();
    expect(errorsOf(plan)).toEqual([]);
  });

  it('answers a question about a canvas without touching it', () => {
    expect(
      compile({ reply: 'It sorts mail.' }, graphOf(compile(SUPPORT))).graph,
    ).toBeNull();
  });

  it('declares the fields other steps read when the model forgot to', () => {
    const plan = compile({
      steps: [
        { id: 'sorter', type: 'agent', agent: 'a1', prompt: 'Sort {{input.input}}' },
        {
          id: 'check',
          type: 'condition',
          rules: [
            { id: 'it', value: '{{sorter.team}}', operator: 'equals', operand: 'IT' },
            { id: 'hr', value: '{{sorter.team}}', operator: 'equals', operand: 'HR' },
            { id: 'big', value: '{{sorter.amount}}', operator: 'gt', operand: 100 },
            { id: 'now', value: '{{sorter.urgent}}', operator: 'is_true' },
          ],
        },
        { id: 'end', type: 'output', value: '{{sorter.title}}' },
      ],
      links: [
        ['trigger', 'sorter'],
        ['sorter', 'check'],
      ],
    });
    expect(errorsOf(plan)).toEqual([]);
    expect(node(plan, 'sorter')?.data).toMatchObject({
      output: {
        format: 'json',
        schema: {
          properties: {
            team: { type: 'string', enum: ['IT', 'HR', 'Other'] },
            amount: { type: 'number' },
            urgent: { type: 'boolean' },
            title: { type: 'string' },
          },
        },
      },
    });
  });

  it('works out a missing type and an id with a colon', () => {
    const plan = compile({
      steps: [
        { id: 'trigger' },
        { id: 'sorter', agent: 'a1', prompt: 'x', fields: { urgent: 'boolean' } },
        {
          id: 'is:urgent',
          rules: [{ id: 'yes', value: '{{sorter.urgent}}', operator: 'is_true' }],
        },
        { id: 'end', value: 'done' },
      ],
      links: [
        ['trigger', 'sorter'],
        ['sorter', 'is:urgent'],
        ['is:urgent:yes', 'end'],
      ],
    });
    expect(plan.problems).toEqual([]);
    expect(errorsOf(plan)).toEqual([]);
  });

  it('keeps an agent its editor cannot see', () => {
    const hidden = randomUUID();
    const current: WorkflowGraph = {
      schemaVersion: 1,
      nodes: [
        { id: 'trigger', type: 'trigger', data: {} },
        { id: 'secret', type: 'agent', data: { agentId: hidden, timeoutMs: 5000 } },
        { id: 'output', type: 'output', data: {} },
      ],
      edges: [],
    };
    const shown = describeGraph(current, catalogue);
    expect(JSON.stringify(shown)).not.toContain(hidden);
    expect(node(compile(shown, current), 'secret')?.data).toMatchObject({
      agentId: hidden,
      timeoutMs: 5000,
    });
  });

  it('reads JSON out of fences and chatter, and treats no steps as an answer', () => {
    expect(parsePlan('Sure!\n```json\n{"reply":"hi"}\n```')).toEqual({ reply: 'hi' });
    expect(parsePlan('no json here')).toBeNull();
    expect(compile({ reply: 'hi' })).toMatchObject({ reply: 'hi', graph: null });
  });

  it('reports an agent that would only claim to have sent an email', () => {
    const plan = (prompt: string, more: unknown[] = []) =>
      compile({
        steps: [
          { type: 'trigger', id: 'trigger' },
          { type: 'agent', id: 'mail', agent: 'a1', prompt },
          ...more,
          { type: 'output', id: 'output' },
        ],
      }).problems.join(' ');
    for (const prompt of [
      'Email Sana that the IT ticket was created.',
      'Send an email to Sana.',
      'Sana ko email karo',
    ])
      expect(plan(prompt)).toContain('nothing is sent');
    for (const prompt of ['Email text: {{input.input}}', 'Read the email and sort it.'])
      expect(plan(prompt)).not.toContain('nothing is sent');
    const send = {
      type: 'tool',
      id: 'send',
      tool: 't2',
      args: { to: '@m1', subject: 'Hi', body: '{{mail}}' },
    };
    expect(plan('Send a kind note to Sana.', [send])).not.toContain('nothing is sent');
  });

  it('leaves an outside result out of a sentence that reads well without it', () => {
    const plan = compile({
      steps: [
        { type: 'trigger', id: 'trigger' },
        {
          type: 'agent',
          id: 'sorter',
          agent: 'a1',
          prompt: 'x',
          fields: { title: 'string' },
        },
        {
          type: 'tool',
          id: 'ticket',
          tool: 't1',
          args: { title: '{{sorter.title}}', details: 'x' },
        },
        {
          type: 'tool',
          id: 'mail',
          tool: 't2',
          args: {
            to: '@m1',
            subject: 'Done',
            body: 'Ticket {{ticket}} created for: {{sorter.title}}',
          },
        },
        { type: 'output', id: 'output' },
      ],
    });
    expect(plan.problems).toEqual([]);
    expect(node(plan, 'mail')?.data).toMatchObject({
      arguments: { body: 'Ticket created for: {{nodes.sorter.output.title}}' },
    });
  });

  it('drops the label of an outside result along with it', () => {
    const plan = compile({
      steps: [
        { type: 'trigger', id: 'trigger' },
        {
          type: 'agent',
          id: 'sorter',
          agent: 'a1',
          prompt: 'x',
          fields: { title: 'string' },
        },
        {
          type: 'tool',
          id: 'ticket',
          tool: 't1',
          args: { title: '{{sorter.title}}', details: 'x' },
        },
        {
          type: 'tool',
          id: 'mail',
          tool: 't2',
          args: {
            to: '@m1',
            subject: 'Done',
            body: 'Your ticket was created. Title: {{sorter.title}}. Ticket number: {{ticket}}.',
          },
        },
        { type: 'output', id: 'output' },
      ],
    });
    expect(node(plan, 'mail')?.data).toMatchObject({
      arguments: {
        body: 'Your ticket was created. Title: {{nodes.sorter.output.title}}.',
      },
    });
  });

  it('gives an agent the text it is told to read', () => {
    const plan = compile({
      steps: [
        { type: 'trigger', id: 'trigger' },
        { type: 'agent', id: 'sorter', agent: 'a1', prompt: 'Read the email and sort it.' },
        { type: 'agent', id: 'writer', agent: 'a1', prompt: 'Write a reply.' },
        { type: 'agent', id: 'last', agent: 'a1', prompt: 'Shorten {{writer}}' },
        { type: 'output', id: 'output' },
      ],
    });
    expect(node(plan, 'sorter')?.data).toMatchObject({
      prompt: 'Read the email and sort it.\n\n{{input.input}}',
    });
    expect(node(plan, 'writer')?.data).toMatchObject({
      prompt: 'Write a reply.\n\n{{input.input}}\n\n{{nodes.sorter.output}}',
    });
    expect(node(plan, 'last')?.data).toMatchObject({
      prompt: 'Shorten {{nodes.writer.output}}',
    });
  });

  it('reports a ticket titled with the name of its tool', () => {
    const problems = (title: string) =>
      compile({
        steps: [
          { type: 'trigger', id: 'trigger' },
          { type: 'tool', id: 'ticket', tool: 't1', args: { title, details: 'x' } },
          { type: 'output', id: 'output' },
        ],
      }).problems.join(' ');
    expect(problems('Create Jira ticket')).toContain('only the name of the tool');
    expect(problems('Printer broken')).not.toContain('only the name of the tool');
  });

  it('survives nonsense without throwing', () => {
    for (const plan of [
      { steps: [{}] },
      { steps: [{ type: 'constructor', id: '__proto__' }] },
      { steps: [{ type: 'condition', rules: 'x' }], links: [['a'], 4, { from: 1 }] },
      { steps: [{ type: 'trigger' }, { type: 'trigger' }, { type: 'output' }], links: {} },
    ])
      expect(() => compile(plan as Record<string, unknown>)).not.toThrow();
  });

  it('gives every step its own place on the canvas', () => {
    const places = graphOf(compile(SUPPORT)).nodes.map((item) =>
      JSON.stringify(item.position),
    );
    expect(new Set(places).size).toBe(places.length);
  });

  it('tells the model names and keys, never ids or addresses', () => {
    const prompt = assistantSystemPrompt(catalogue, { canCreateAgents: true });
    expect(prompt).toContain('t1: create_jira_ticket(title*: string, details*: string)');
    for (const secret of [SORTER, JIRA, KB, 'sana@example.com'])
      expect(prompt).not.toContain(secret);
  });
});
