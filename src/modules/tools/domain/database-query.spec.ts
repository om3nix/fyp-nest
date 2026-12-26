import { Classification } from '../../knowledge/domain/classification';
import {
  buildDatabaseQuery,
  DATABASE_DATASETS,
  isGroupable,
  type DatabaseQueryScope,
} from './database-query';

const scope: DatabaseQueryScope = {
  organizationId: 'org-1',
  knowledgeBaseIds: ['kb-1'],
  classifications: [Classification.PUBLIC, Classification.INTERNAL],
  runInitiator: { column: 'user', id: 'user-1' },
};

describe('database tool queries', () => {
  it('binds every dataset to the workspace and only ever reads', () => {
    for (const dataset of DATABASE_DATASETS) {
      const { sql, parameters } = buildDatabaseQuery({ dataset, limit: 10 }, scope);
      expect(sql).toMatch(/^SELECT /);
      expect(sql).toContain('organization_id = $1');
      expect(parameters[0]).toBe('org-1');
      expect(sql).not.toMatch(/;|\b(insert|update|delete|drop)\s/i);
    }
  });

  it('never lets a value from the model become SQL', () => {
    const attack = "x'; DROP TABLE users; --";
    const { sql, parameters } = buildDatabaseQuery(
      { dataset: 'documents', search: attack, status: attack, limit: 5 },
      scope,
    );
    expect(sql).not.toContain('DROP');
    expect(parameters).toContain(`%${attack}%`);
    expect(
      buildDatabaseQuery({ dataset: 'documents', groupBy: attack, limit: 5 }, scope).sql,
    ).not.toContain('DROP');
  });

  it('applies compartments and clearance to documents', () => {
    const { sql, parameters } = buildDatabaseQuery(
      { dataset: 'documents', groupBy: 'status', limit: 5 },
      scope,
    );
    expect(sql).toContain('d.knowledge_base_id = ANY($2::uuid[])');
    expect(sql).toContain('d.classification = ANY($3::text[])');
    expect(parameters.slice(1, 3)).toEqual([scope.knowledgeBaseIds, scope.classifications]);
  });

  it('shows only the caller’s runs unless they may read all of them', () => {
    const own = buildDatabaseQuery({ dataset: 'workflow_runs', limit: 5 }, scope);
    expect(own.sql).toContain('run.initiator_user_id = $2::uuid');
    const all = buildDatabaseQuery(
      { dataset: 'workflow_runs', limit: 5 },
      { ...scope, runInitiator: null },
    );
    expect(all.sql).not.toContain('initiator_user_id =');
  });

  it('escapes LIKE wildcards, clamps the limit and knows what can be grouped', () => {
    const { parameters } = buildDatabaseQuery(
      { dataset: 'members', search: '100%_', limit: 9999 },
      scope,
    );
    expect(parameters).toEqual(['org-1', '%100\\%\\_%', 25]);
    expect(isGroupable('members', 'role')).toBe(true);
    expect(isGroupable('members', 'classification')).toBe(false);
    expect(isGroupable('members', 'constructor')).toBe(false);
  });
});
