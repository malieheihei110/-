import type { SqliteDatabase } from "@/lib/server/database";

type Migration = {
  version: number;
  sql: string;
};

const migrations: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (
          role IN ('sales', 'technical_reviewer', 'commercial_approver', 'admin')
        ),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX users_email_uq ON users(email);
      CREATE INDEX users_role_active_idx ON users(role, is_active);

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        revoked_at INTEGER,
        ip_address TEXT,
        user_agent TEXT
      );
      CREATE INDEX sessions_user_idx ON sessions(user_id, expires_at);
      CREATE INDEX sessions_expiry_idx ON sessions(expires_at, revoked_at);

      CREATE TABLE uploads (
        id TEXT PRIMARY KEY,
        original_name TEXT NOT NULL,
        object_key TEXT NOT NULL,
        storage_provider TEXT NOT NULL CHECK (
          storage_provider IN ('local', 'cos')
        ),
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
        sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (
          status IN ('pending', 'ready', 'failed', 'deleted')
        ),
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX uploads_object_key_uq ON uploads(object_key);
      CREATE INDEX uploads_owner_status_idx ON uploads(created_by, status);

      CREATE TABLE knowledge_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        source_upload_id TEXT REFERENCES uploads(id),
        status TEXT NOT NULL DEFAULT 'draft' CHECK (
          status IN ('draft', 'published', 'archived')
        ),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX knowledge_category_status_idx
        ON knowledge_items(category, status, updated_at);

      CREATE TABLE document_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        template_type TEXT NOT NULL CHECK (
          template_type IN ('quote', 'proposal', 'email', 'prompt')
        ),
        content_text TEXT,
        file_upload_id TEXT REFERENCES uploads(id),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        CHECK (content_text IS NOT NULL OR file_upload_id IS NOT NULL)
      );
      CREATE INDEX templates_type_active_idx
        ON document_templates(template_type, is_active, updated_at);

      CREATE TABLE quotes (
        id TEXT PRIMARY KEY,
        quote_no TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        service_type TEXT NOT NULL,
        project_address TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (
          status IN (
            'draft',
            'needs_info',
            'scope_confirmed',
            'technical_review',
            'commercial_approval',
            'approved',
            'issued',
            'rejected',
            'archived'
          )
        ),
        current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version > 0),
        owner_user_id TEXT NOT NULL REFERENCES users(id),
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX quotes_quote_no_uq ON quotes(quote_no);
      CREATE INDEX quotes_owner_status_idx
        ON quotes(owner_user_id, status, updated_at);
      CREATE INDEX quotes_customer_idx ON quotes(customer_name);

      CREATE TABLE quote_versions (
        id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL REFERENCES quotes(id),
        version_no INTEGER NOT NULL CHECK (version_no > 0),
        facts_json TEXT NOT NULL,
        scope_json TEXT NOT NULL,
        pricing_snapshot_json TEXT NOT NULL,
        total_amount_fen INTEGER NOT NULL CHECK (total_amount_fen >= 0),
        currency TEXT NOT NULL DEFAULT 'CNY',
        pricing_rule_version TEXT NOT NULL,
        document_template_version TEXT NOT NULL,
        change_reason TEXT,
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX quote_versions_quote_version_uq
        ON quote_versions(quote_id, version_no);
      CREATE INDEX quote_versions_quote_idx
        ON quote_versions(quote_id, created_at);

      CREATE TABLE quote_line_items (
        id TEXT PRIMARY KEY,
        quote_version_id TEXT NOT NULL REFERENCES quote_versions(id),
        item_code TEXT NOT NULL,
        item_name TEXT NOT NULL,
        note TEXT,
        quantity_milli INTEGER NOT NULL DEFAULT 1000 CHECK (quantity_milli > 0),
        unit_amount_fen INTEGER NOT NULL CHECK (unit_amount_fen >= 0),
        amount_fen INTEGER NOT NULL CHECK (amount_fen >= 0),
        calculation_trace_json TEXT NOT NULL,
        sort_order INTEGER NOT NULL CHECK (sort_order >= 0)
      );
      CREATE INDEX quote_line_items_version_idx
        ON quote_line_items(quote_version_id, sort_order);

      CREATE TABLE approval_requests (
        id TEXT PRIMARY KEY,
        quote_version_id TEXT NOT NULL REFERENCES quote_versions(id),
        stage TEXT NOT NULL CHECK (stage IN ('technical', 'commercial')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (
          status IN ('pending', 'approved', 'rejected', 'cancelled')
        ),
        requested_by TEXT NOT NULL REFERENCES users(id),
        decided_by TEXT REFERENCES users(id),
        decision_note TEXT,
        created_at INTEGER NOT NULL,
        decided_at INTEGER
      );
      CREATE INDEX approval_requests_stage_status_idx
        ON approval_requests(stage, status, created_at);
      CREATE INDEX approval_requests_version_idx
        ON approval_requests(quote_version_id);
      CREATE UNIQUE INDEX approval_requests_pending_uq
        ON approval_requests(quote_version_id, stage)
        WHERE status = 'pending';

      CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY,
        quote_id TEXT REFERENCES quotes(id),
        actor_user_id TEXT REFERENCES users(id),
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        before_json TEXT,
        after_json TEXT,
        request_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX audit_logs_quote_time_idx
        ON audit_logs(quote_id, created_at);
      CREATE INDEX audit_logs_actor_time_idx
        ON audit_logs(actor_user_id, created_at);
      CREATE INDEX audit_logs_request_idx ON audit_logs(request_id);
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE quote_versions
        ADD COLUMN document_template_id TEXT;
      ALTER TABLE quote_versions
        ADD COLUMN document_template_name TEXT;
      ALTER TABLE quote_versions
        ADD COLUMN document_template_upload_id TEXT;
      ALTER TABLE quote_versions
        ADD COLUMN document_template_content_text TEXT;

      CREATE TABLE generated_documents (
        id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL REFERENCES quotes(id),
        quote_version_id TEXT NOT NULL REFERENCES quote_versions(id),
        format TEXT NOT NULL CHECK (format IN ('docx', 'pdf')),
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        object_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
        template_identifier TEXT NOT NULL,
        generated_by TEXT NOT NULL REFERENCES users(id),
        generated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX generated_documents_object_key_uq
        ON generated_documents(object_key);
      CREATE INDEX generated_documents_quote_version_idx
        ON generated_documents(quote_id, quote_version_id, generated_at);
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE login_rate_limits (
        email_hash TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
        window_started_at INTEGER NOT NULL,
        blocked_until INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (email_hash, ip_hash)
      );
      CREATE INDEX login_rate_limits_updated_idx
        ON login_rate_limits(updated_at);
    `,
  },
  {
    version: 4,
    sql: `
      ALTER TABLE uploads
        ADD COLUMN extraction_status TEXT NOT NULL DEFAULT 'pending' CHECK (
          extraction_status IN (
            'pending',
            'processing',
            'succeeded',
            'failed',
            'unsupported'
          )
        );
      ALTER TABLE uploads
        ADD COLUMN extracted_text TEXT;
      ALTER TABLE uploads
        ADD COLUMN extracted_summary TEXT;
      ALTER TABLE uploads
        ADD COLUMN extraction_error TEXT;
      ALTER TABLE uploads
        ADD COLUMN extraction_metadata_json TEXT;
      ALTER TABLE uploads
        ADD COLUMN extracted_at INTEGER;

      CREATE INDEX uploads_extraction_status_idx
        ON uploads(extraction_status, updated_at);
    `,
  },
];

export function migrateDatabase(database: SqliteDatabase): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = database
    .prepare("SELECT version FROM schema_migrations")
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;

    database.transaction(() => {
      database.exec(migration.sql);
      database
        .prepare(
          "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
        )
        .run(migration.version, Date.now());
    })();
  }
}
