import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    role: text("role", {
      enum: ["sales", "technical_reviewer", "commercial_approver", "admin"],
    }).notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [uniqueIndex("users_email_uq").on(table.email)],
);

export const customers = sqliteTable(
  "customers",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    taxId: text("tax_id"),
    address: text("address"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("customers_name_idx").on(table.name)],
);

export const quotes = sqliteTable(
  "quotes",
  {
    id: text("id").primaryKey(),
    quoteNo: text("quote_no").notNull(),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id),
    serviceType: text("service_type").notNull(),
    status: text("status", {
      enum: [
        "draft",
        "needs_info",
        "scope_confirmed",
        "technical_review",
        "commercial_approval",
        "approved",
        "issued",
        "rejected",
        "archived",
      ],
    })
      .notNull()
      .default("draft"),
    currentVersion: integer("current_version").notNull().default(1),
    revision: integer("revision").notNull().default(1),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("quotes_quote_no_uq").on(table.quoteNo),
    index("quotes_customer_idx").on(table.customerId),
    index("quotes_owner_status_idx").on(table.ownerUserId, table.status),
  ],
);

export const quoteVersions = sqliteTable(
  "quote_versions",
  {
    id: text("id").primaryKey(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => quotes.id),
    versionNo: integer("version_no").notNull(),
    factsJson: text("facts_json").notNull(),
    scopeJson: text("scope_json").notNull(),
    pricingSnapshotJson: text("pricing_snapshot_json").notNull(),
    totalAmountFen: integer("total_amount_fen").notNull(),
    currency: text("currency").notNull().default("CNY"),
    pricingRuleVersion: text("pricing_rule_version").notNull(),
    documentTemplateVersion: text("document_template_version").notNull(),
    changeReason: text("change_reason"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("quote_versions_quote_version_uq").on(
      table.quoteId,
      table.versionNo,
    ),
    index("quote_versions_quote_idx").on(table.quoteId),
  ],
);

export const quoteLineItems = sqliteTable(
  "quote_line_items",
  {
    id: text("id").primaryKey(),
    quoteVersionId: text("quote_version_id")
      .notNull()
      .references(() => quoteVersions.id),
    itemCode: text("item_code").notNull(),
    itemName: text("item_name").notNull(),
    quantityMilli: integer("quantity_milli").notNull().default(1000),
    unitAmountFen: integer("unit_amount_fen").notNull(),
    amountFen: integer("amount_fen").notNull(),
    calculationTraceJson: text("calculation_trace_json").notNull(),
    sortOrder: integer("sort_order").notNull(),
  },
  (table) => [
    index("quote_line_items_version_idx").on(
      table.quoteVersionId,
      table.sortOrder,
    ),
  ],
);

export const approvalRequests = sqliteTable(
  "approval_requests",
  {
    id: text("id").primaryKey(),
    quoteVersionId: text("quote_version_id")
      .notNull()
      .references(() => quoteVersions.id),
    stage: text("stage", { enum: ["technical", "commercial"] }).notNull(),
    status: text("status", {
      enum: ["pending", "approved", "rejected", "cancelled"],
    })
      .notNull()
      .default("pending"),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    decidedBy: text("decided_by").references(() => users.id),
    decisionNote: text("decision_note"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("approval_requests_status_idx").on(table.stage, table.status),
    index("approval_requests_version_idx").on(table.quoteVersionId),
  ],
);

export const conversationSessions = sqliteTable(
  "conversation_sessions",
  {
    id: text("id").primaryKey(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => quotes.id),
    model: text("model"),
    promptVersion: text("prompt_version").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("conversation_sessions_quote_idx").on(table.quoteId)],
);

export const conversationMessages = sqliteTable(
  "conversation_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => conversationSessions.id),
    role: text("role", { enum: ["user", "assistant", "tool"] }).notNull(),
    contentJson: text("content_json").notNull(),
    structuredFactsJson: text("structured_facts_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("conversation_messages_session_idx").on(
      table.sessionId,
      table.createdAt,
    ),
  ],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    quoteId: text("quote_id").references(() => quotes.id),
    actorUserId: text("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    requestId: text("request_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("audit_logs_quote_time_idx").on(table.quoteId, table.createdAt),
    index("audit_logs_request_idx").on(table.requestId),
  ],
);
