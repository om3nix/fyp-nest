import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Records the application only ever soft-deletes (`deleted_at`), or never
 * deletes at all. Almost every foreign key cascades, so one hard delete of a
 * workspace or a user would take everything beneath it along.
 */
export const PROTECTED_TABLES = [
  'organizations',
  'users',
  'organization_members',
  'roles',
  'permissions',
  'agents',
  'agent_versions',
  'knowledge_bases',
  'documents',
  'conversations',
  'tools',
  'workflows',
  'workflow_versions',
  'workflow_runs',
  'api_keys',
  'pii_policies',
  'llm_policies',
] as const;

/** Tables whose rows are written once: the application may not change them. */
const WRITE_ONCE_TABLES = [
  'agent_versions',
  'workflow_versions',
  'audit_logs',
  'audit_chain_anchors',
] as const;

/**
 * Protection of the data itself, beneath the application:
 *
 *  - **No accidental deletion.** A hard delete of a protected record is
 *    refused by a trigger, for every role including the owner and a superuser,
 *    and so is TRUNCATE on any table. An administrator who means it says so,
 *    for one transaction: `SET LOCAL daiap.allow_hard_delete = 'on'`.
 *  - **Least privilege.** `daiap_rls`, the role the application works as, loses
 *    the rights it never uses. Unlike the trigger, it cannot switch this off.
 *  - **No duplicates.** Role names and active API key names become unique per
 *    workspace, like every other named record already is.
 */
export class DataProtection1759000000000 implements MigrationInterface {
  name = 'DataProtection1759000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Duplicates ──────────────────────────────────────────────────────────
    // The slug was unique, but a rename keeps the slug and could repeat a name.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_roles_org_name"
        ON "roles" ("organization_id", lower("name")) WHERE "deleted_at" IS NULL
    `);
    // A revoked key frees its name, so a key can be replaced under the same one.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_api_keys_org_active_name"
        ON "api_keys" ("organization_id", lower("name")) WHERE "revoked_at" IS NULL
    `);

    // ── Accidental deletion ─────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "daiap_prevent_hard_delete"() RETURNS trigger AS $BODY$
      BEGIN
        IF current_setting('daiap.allow_hard_delete', true) = 'on' THEN
          IF TG_LEVEL = 'ROW' THEN RETURN OLD; END IF;
          RETURN NULL;
        END IF;
        RAISE EXCEPTION '% on % is blocked to protect the data', TG_OP, TG_TABLE_NAME
          USING ERRCODE = 'restrict_violation',
                HINT = 'Records are soft-deleted (deleted_at). To remove rows on purpose, run '
                       'SET LOCAL daiap.allow_hard_delete = ''on'' inside the transaction.';
      END;
      $BODY$ LANGUAGE plpgsql
    `);
    for (const table of PROTECTED_TABLES) {
      await queryRunner.query(`
        CREATE TRIGGER "trg_${table}_no_hard_delete" BEFORE DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "daiap_prevent_hard_delete"()
      `);
    }
    // TRUNCATE fires no row trigger, so it would also have emptied the audit log.
    for (const table of await this.tables(queryRunner)) {
      await queryRunner.query(`
        CREATE TRIGGER "trg_${table}_no_truncate" BEFORE TRUNCATE ON "${table}"
          FOR EACH STATEMENT EXECUTE FUNCTION "daiap_prevent_hard_delete"()
      `);
    }

    // ── Least privilege ─────────────────────────────────────────────────────
    if (await this.hasApplicationRole(queryRunner)) {
      for (const table of PROTECTED_TABLES) {
        await queryRunner.query(`REVOKE DELETE ON "${table}" FROM "daiap_rls"`);
      }
      for (const table of WRITE_ONCE_TABLES) {
        await queryRunner.query(`REVOKE UPDATE ON "${table}" FROM "daiap_rls"`);
      }
      // Retention prunes audit_logs, but an anchor is permanent.
      await queryRunner.query(`REVOKE DELETE ON "audit_chain_anchors" FROM "daiap_rls"`);
      await queryRunner.query(
        `REVOKE INSERT, UPDATE, DELETE ON "typeorm_migrations" FROM "daiap_rls"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasApplicationRole(queryRunner)) {
      for (const table of [
        ...PROTECTED_TABLES,
        ...WRITE_ONCE_TABLES,
        'typeorm_migrations',
      ]) {
        await queryRunner.query(
          `GRANT INSERT, UPDATE, DELETE ON "${table}" TO "daiap_rls"`,
        );
      }
    }
    for (const table of await this.tables(queryRunner)) {
      await queryRunner.query(
        `DROP TRIGGER IF EXISTS "trg_${table}_no_truncate" ON "${table}"`,
      );
    }
    for (const table of PROTECTED_TABLES) {
      await queryRunner.query(
        `DROP TRIGGER IF EXISTS "trg_${table}_no_hard_delete" ON "${table}"`,
      );
    }
    await queryRunner.query(`DROP FUNCTION IF EXISTS "daiap_prevent_hard_delete"()`);
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_api_keys_org_active_name"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_roles_org_name"`);
  }

  private async tables(queryRunner: QueryRunner): Promise<string[]> {
    const rows = (await queryRunner.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename`,
    )) as Array<{ tablename: string }>;
    return rows.map((row) => row.tablename);
  }

  /** Absent where the migrating login could not create roles (see phase 5). */
  private async hasApplicationRole(queryRunner: QueryRunner): Promise<boolean> {
    const rows = (await queryRunner.query(
      `SELECT 1 FROM pg_roles WHERE rolname = 'daiap_rls'`,
    )) as unknown[];
    return rows.length > 0;
  }
}
