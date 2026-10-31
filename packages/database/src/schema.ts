// Introspected from authoritative SQL and Better Auth migrations. See ../README.md before changing.
import { pgTable, unique, text, boolean, timestamp, index, foreignKey, integer, bigint, check, jsonb, bigserial, uniqueIndex, primaryKey, pgView, customType } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
import type {Buffer} from "node:buffer";
const bytea=customType<{data:Buffer;driverData:Buffer}>({dataType:()=>"bytea"});



export const svAuthUser = pgTable("sv_auth_user", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	email: text().notNull(),
	emailVerified: boolean().notNull(),
	image: text(),
	createdAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	phone: text(),
}, (table) => [
	unique("sv_auth_user_email_key").on(table.email),
	unique("sv_auth_user_phone_key").on(table.phone),
]);

export const svAuthSession = pgTable("sv_auth_session", {
	id: text().primaryKey().notNull(),
	expiresAt: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
	token: text().notNull(),
	createdAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
	ipAddress: text(),
	userAgent: text(),
	userId: text().notNull(),
}, (table) => [
	index("sv_auth_session_userId_idx").using("btree", table.userId.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_auth_session_userId_fkey"
		}).onDelete("cascade"),
	unique("sv_auth_session_token_key").on(table.token),
]);

export const svAuthAccount = pgTable("sv_auth_account", {
	id: text().primaryKey().notNull(),
	accountId: text().notNull(),
	providerId: text().notNull(),
	userId: text().notNull(),
	accessToken: text(),
	refreshToken: text(),
	idToken: text(),
	accessTokenExpiresAt: timestamp({ withTimezone: true, mode: 'date' }),
	refreshTokenExpiresAt: timestamp({ withTimezone: true, mode: 'date' }),
	scope: text(),
	password: text(),
	createdAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
}, (table) => [
	index("sv_auth_account_userId_idx").using("btree", table.userId.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_auth_account_userId_fkey"
		}).onDelete("cascade"),
]);

export const svAuthVerification = pgTable("sv_auth_verification", {
	id: text().primaryKey().notNull(),
	identifier: text().notNull(),
	value: text().notNull(),
	expiresAt: timestamp({ withTimezone: true, mode: 'date' }).notNull(),
	createdAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'date' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("sv_auth_verification_identifier_idx").using("btree", table.identifier.asc().nullsLast()),
]);

export const svAuthRateLimit = pgTable("sv_auth_rate_limit", {
	id: text().primaryKey().notNull(),
	key: text().notNull(),
	count: integer().notNull(),
	lastRequest: bigint({ mode: "bigint" }).notNull(),
}, (table) => [
	unique("sv_auth_rate_limit_key_key").on(table.key),
]);

export const svSchemaMigrations = pgTable("sv_schema_migrations", {
	name: text().primaryKey().notNull(),
	sha256: text().notNull(),
	appliedAt: timestamp("applied_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
});

export const svResearchReports = pgTable("sv_research_reports", {
	id: text().primaryKey().notNull(),
	projectId: text("project_id").notNull(),
	uploadedBy: text("uploaded_by").notNull(),
	originalFileId: text("original_file_id"),
	name: text().notNull(),
	content: text().notNull(),
	sha256: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_reports_project").using("btree", table.projectId.asc().nullsLast()),
	foreignKey({columns:[table.originalFileId],foreignColumns:[svEditorUploads.id],name:"sv_research_reports_original_file_id_fkey"}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_research_reports_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.uploadedBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_research_reports_uploaded_by_fkey"
		}),
	check("sv_research_reports_content_check", sql`(length(content) >= 1) AND (length(content) <= 500000)`),
]);

export const svImportRuns = pgTable("sv_import_runs", {
	id: text().primaryKey().notNull(),
	source: text().notNull(),
	manifest: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
});

export const svDocumentVersions = pgTable("sv_document_versions", {
	id: text().primaryKey().notNull(),
	sequence: bigint({ mode: "bigint" }).generatedAlwaysAsIdentity({ name: "sv_document_versions_sequence_seq", startWith: 1, increment: 1, minValue: 1, maxValue: "9223372036854775807", cache: 1 }),
	documentId: text("document_id").notNull(),
	userId: text("user_id").notNull(),
	title: text().notNull(),
	content: jsonb().notNull(),
	source: text().notNull(),
	label: text().default('').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	requestId: text("request_id"),
	requestPayload: jsonb("request_payload"),
}, (table) => [
	index("sv_document_versions_document").using("btree", table.documentId.asc().nullsLast(), table.sequence.desc().nullsFirst()),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_document_versions_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_document_versions_user_id_fkey"
		}),
	unique("sv_document_versions_sequence_key").on(table.sequence),
	unique("sv_document_versions_document_id_request_id_key").on(table.documentId, table.requestId),
	check("sv_document_versions_source_check", sql`source = ANY (ARRAY['manual'::text, 'auto'::text, 'restore-checkpoint'::text, 'import'::text])`),
]);

export const svCommentThreads = pgTable("sv_comment_threads", {
	id: text().primaryKey().notNull(),
	sequence: bigserial({ mode: "bigint" }).notNull(),
	documentId: text("document_id").notNull(),
	authorId: text("author_id").notNull(),
	quote: text().default('').notNull(),
	assigneeId: text("assignee_id"),
	resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: 'date' }),
	resolvedBy: text("resolved_by"),
	revision: integer().default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_comment_threads_document").using("btree", table.documentId.asc().nullsLast(), table.sequence.desc().nullsFirst()),
	foreignKey({
			columns: [table.assigneeId],
			foreignColumns: [svAuthUser.id],
			name: "sv_comment_threads_assignee_id_fkey"
		}),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [svAuthUser.id],
			name: "sv_comment_threads_author_id_fkey"
		}),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_comment_threads_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.resolvedBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_comment_threads_resolved_by_fkey"
		}),
	unique("sv_comment_threads_sequence_key").on(table.sequence),
	check("sv_comment_threads_quote_check", sql`length(quote) <= 4000`),
]);

export const svCommentMessages = pgTable("sv_comment_messages", {
	id: text().primaryKey().notNull(),
	sequence: bigserial({ mode: "bigint" }).notNull(),
	threadId: text("thread_id").notNull(),
	authorId: text("author_id").notNull(),
	body: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_comment_messages_thread").using("btree", table.threadId.asc().nullsLast(), table.sequence.asc().nullsLast()),
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [svAuthUser.id],
			name: "sv_comment_messages_author_id_fkey"
		}),
	foreignKey({
			columns: [table.threadId],
			foreignColumns: [svCommentThreads.id],
			name: "sv_comment_messages_thread_id_fkey"
		}).onDelete("cascade"),
	unique("sv_comment_messages_sequence_key").on(table.sequence),
	check("sv_comment_messages_body_check", sql`(length(body) >= 1) AND (length(body) <= 8000)`),
]);

export const svNotifications = pgTable("sv_notifications", {
	id: text().primaryKey().notNull(),
	sequence: bigserial({ mode: "bigint" }).notNull(),
	userId: text("user_id").notNull(),
	documentId: text("document_id").notNull(),
	threadId: text("thread_id").notNull(),
	actorId: text("actor_id").notNull(),
	kind: text().notNull(),
	preview: text().notNull(),
	readAt: timestamp("read_at", { withTimezone: true, mode: 'date' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_notifications_user").using("btree", table.userId.asc().nullsLast(), table.sequence.desc().nullsFirst()),
	foreignKey({
			columns: [table.actorId],
			foreignColumns: [svAuthUser.id],
			name: "sv_notifications_actor_id_fkey"
		}),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_notifications_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.threadId],
			foreignColumns: [svCommentThreads.id],
			name: "sv_notifications_thread_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_notifications_user_id_fkey"
		}).onDelete("cascade"),
	unique("sv_notifications_sequence_key").on(table.sequence),
	check("sv_notifications_kind_check", sql`kind = ANY (ARRAY['comment'::text, 'reply'::text, 'mention'::text, 'assignment'::text])`),
]);

export const svWorkspaceInvitations = pgTable("sv_workspace_invitations", {
	id: text().primaryKey().notNull(),
	workspaceId: text("workspace_id").notNull(),
	email: text().notNull(),
	role: text().notNull(),
	invitedBy: text("invited_by").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '7 days'::interval)`).notNull(),
}, (table) => [
	index("sv_workspace_invitations_email").using("btree", table.email.asc().nullsLast()),
	foreignKey({
			columns: [table.invitedBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_workspace_invitations_invited_by_fkey"
		}),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_workspace_invitations_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("sv_workspace_invitations_workspace_id_email_key").on(table.workspaceId, table.email),
	check("sv_workspace_invitations_role_check", sql`role = ANY (ARRAY['admin'::text, 'editor'::text, 'viewer'::text])`),
]);

export const svResearchLimits = pgTable("sv_research_limits", {
	userId: text("user_id").primaryKey().notNull(),
	windowStart: timestamp("window_start", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	count: integer().default(1).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_research_limits_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svPlans = pgTable("sv_plans", {
	key: text().primaryKey().notNull(),
	config: jsonb().notNull(),
});

export const svUserAdmins = pgTable("sv_user_admins", {
	userId: text("user_id").primaryKey().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_user_admins_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svConversations = pgTable("sv_conversations", {
	id: text().primaryKey().notNull(),
	userId: text("user_id").notNull(),
	title: text().default('New chat').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_conversations_user").using("btree", table.userId.asc().nullsLast(), table.updatedAt.desc().nullsFirst(), table.id.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_conversations_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svAiRequests = pgTable("sv_ai_requests", {
	id: text().primaryKey().notNull(),
	userId: text("user_id").notNull(),
	accountId: text("account_id").notNull(),
	workspaceId: text("workspace_id"),
	conversationId: text("conversation_id"),
	inputHash: text("input_hash").notNull(),
	feature: text().notNull(),
	tier: text().notNull(),
	month: text().notNull(),
	creditCost: integer("credit_cost").default(0).notNull(),
	status: text().notNull(),
	model: text().notNull(),
	inputTokens: integer("input_tokens").default(0).notNull(),
	outputTokens: integer("output_tokens").default(0).notNull(),
	costMicroUsd: bigint("cost_micro_usd", { mode: "bigint" }).default(sql`0`).notNull(),
	result: jsonb(),
	error: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '00:10:00'::interval)`).notNull(),
	completedAt: timestamp("completed_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	uniqueIndex("sv_ai_conversation_pending").using("btree", table.conversationId.asc().nullsLast()).where(sql`((conversation_id IS NOT NULL) AND (status = 'pending'::text))`),
	index("sv_ai_expired_pending").using("btree", table.expiresAt.asc().nullsLast(), table.id.asc().nullsLast()).where(sql`(status = 'pending'::text)`),
	index("sv_ai_requests_user").using("btree", table.userId.asc().nullsLast(), table.createdAt.desc().nullsFirst()),
	index("sv_ai_requests_workspace").using("btree", table.workspaceId.asc().nullsLast(), table.createdAt.desc().nullsFirst()),
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_ai_requests_account_id_fkey"
		}),
	foreignKey({
			columns: [table.conversationId],
			foreignColumns: [svConversations.id],
			name: "sv_ai_requests_conversation_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_ai_requests_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_ai_requests_workspace_id_fkey"
		}).onDelete("set null"),
	check("sv_ai_requests_status_check", sql`status = ANY (ARRAY['pending'::text, 'completed'::text, 'failed'::text])`),
	check("sv_ai_requests_tier_check", sql`tier = ANY (ARRAY['small'::text, 'large'::text])`),
]);

export const svChatMessages = pgTable("sv_chat_messages", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	conversationId: text("conversation_id").notNull(),
	requestId: text("request_id").notNull(),
	role: text().notNull(),
	content: text().notNull(),
	model: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_chat_messages_conversation").using("btree", table.conversationId.asc().nullsLast(), table.id.asc().nullsLast()),
	foreignKey({
			columns: [table.conversationId],
			foreignColumns: [svConversations.id],
			name: "sv_chat_messages_conversation_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.requestId],
			foreignColumns: [svAiRequests.id],
			name: "sv_chat_messages_request_id_fkey"
		}).onDelete("cascade"),
	unique("sv_chat_messages_request_id_role_key").on(table.requestId, table.role),
	check("sv_chat_messages_role_check", sql`role = ANY (ARRAY['user'::text, 'assistant'::text])`),
]);

export const svAiFeedback = pgTable("sv_ai_feedback", {
	requestId: text("request_id").primaryKey().notNull(),
	userId: text("user_id").notNull(),
	rating: text(),
	outcome: text(),
	comment: text(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.requestId],
			foreignColumns: [svAiRequests.id],
			name: "sv_ai_feedback_request_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_ai_feedback_user_id_fkey"
		}),
	check("sv_ai_feedback_rating_check", sql`rating = ANY (ARRAY['up'::text, 'down'::text])`),
	check("sv_ai_feedback_outcome_check", sql`outcome = ANY (ARRAY['accepted'::text, 'rejected'::text])`),
	check("sv_ai_feedback_value_check", sql`rating IS NOT NULL OR outcome IS NOT NULL`),
]);

export const svCreditPacks = pgTable("sv_credit_packs", {
	key: text().primaryKey().notNull(),
	credits: integer().notNull(),
	priceCents: integer("price_cents").notNull(),
	active: boolean().default(true).notNull(),
}, (table) => [
	check("sv_credit_packs_credits_check", sql`credits > 0`),
	check("sv_credit_packs_price_cents_check", sql`price_cents > 0`),
]);

export const svCreditCosts = pgTable("sv_credit_costs", {
	feature: text().primaryKey().notNull(),
	cost: integer().notNull(),
}, (table) => [
	check("sv_credit_costs_cost_check", sql`cost > 0`),
]);

export const svCreditOrders = pgTable("sv_credit_orders", {
	id: text().primaryKey().notNull(),
	accountId: text("account_id").notNull(),
	userId: text("user_id").notNull(),
	packKey: text("pack_key").notNull(),
	credits: integer().notNull(),
	amountCents: integer("amount_cents").notNull(),
	checkoutId: text("checkout_id"),
	paymentId: text("payment_id"),
	status: text().default('pending').notNull(),
	url: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_credit_orders_account_id_fkey"
		}),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_credit_orders_user_id_fkey"
		}),
	unique("sv_credit_orders_checkout_id_key").on(table.checkoutId),
	unique("sv_credit_orders_payment_id_key").on(table.paymentId),
	check("sv_credit_orders_amount_cents_check", sql`amount_cents > 0`),
	check("sv_credit_orders_credits_check", sql`credits > 0`),
]);

export const svCreditLedger = pgTable("sv_credit_ledger", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	accountId: text("account_id").notNull(),
	delta: integer().notNull(),
	reason: text().notNull(),
	reference: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_credit_ledger_account_id_fkey"
		}),
	unique("sv_credit_ledger_account_id_reason_reference_key").on(table.accountId, table.reason, table.reference),
]);

export const svBillingEvents = pgTable("sv_billing_events", {
	id: text().primaryKey().notNull(),
	type: text().notNull(),
	payload: text().notNull(),
	livemode: boolean().notNull(),
	processedAt: timestamp("processed_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	outcome: text(),
});

export const svInvoices = pgTable("sv_invoices", {
	id: text().primaryKey().notNull(),
	accountId: text("account_id").notNull(),
	amountCents: integer("amount_cents").notNull(),
	currency: text().notNull(),
	status: text().notNull(),
	url: text(),
	paidAt: timestamp("paid_at", { withTimezone: true, mode: 'date' }),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_invoices_account_id_fkey"
		}),
]);

export const svCheckoutRequests = pgTable("sv_checkout_requests", {
	id: text().primaryKey().notNull(),
	accountId: text("account_id").notNull(),
	planKey: text("plan_key").notNull(),
	interval: text().notNull(),
	subscriptionId: text("subscription_id"),
	url: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	inputHash: text("input_hash").default('').notNull(),
}, (table) => [
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_checkout_requests_account_id_fkey"
		}),
]);

export const svBillingAccounts = pgTable("sv_billing_accounts", {
	id: text().primaryKey().notNull(),
	userId: text("user_id"),
	workspaceId: text("workspace_id"),
	planKey: text("plan_key").default('free').notNull(),
	customerId: text("customer_id"),
	subscriptionId: text("subscription_id"),
	status: text(),
	interval: text(),
	currentPeriodEnd: timestamp("current_period_end", { withTimezone: true, mode: 'date' }),
	cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
	lastEventAt: timestamp("last_event_at", { withTimezone: true, mode: 'date' }),
	latestInvoiceUrl: text("latest_invoice_url"),
	seatCount: integer("seat_count").default(3).notNull(),
	seatItemId: text("seat_item_id"),
	credits: integer().default(0).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_billing_accounts_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_billing_accounts_workspace_id_fkey"
		}).onDelete("set null"),
	unique("sv_billing_accounts_user_id_key").on(table.userId),
	unique("sv_billing_accounts_workspace_id_key").on(table.workspaceId),
	unique("sv_billing_accounts_subscription_id_key").on(table.subscriptionId),
	check("sv_billing_accounts_credits_check", sql`credits >= 0`),
	check("sv_billing_accounts_interval_check", sql`"interval" = ANY (ARRAY['month'::text, 'year'::text])`),
	check("sv_billing_accounts_scope", sql`(user_id IS NULL) OR (workspace_id IS NULL)`),
	check("sv_billing_accounts_seat_count_check", sql`seat_count > 0`),
]);

export const svSources = pgTable("sv_sources", {
	id: text().primaryKey().notNull(),
	workspaceId: text("workspace_id").notNull(),
	createdBy: text("created_by").notNull(),
	doi: text(),
	provider: text().notNull(),
	externalId: text("external_id"),
	metadata: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	fileId: text("file_id"),
}, (table) => [
	uniqueIndex("sv_sources_doi").using("btree", table.workspaceId.asc().nullsLast(), table.doi.asc().nullsLast()).where(sql`(doi IS NOT NULL)`),
	uniqueIndex("sv_sources_provider").using("btree", table.workspaceId.asc().nullsLast(), table.provider.asc().nullsLast(), table.externalId.asc().nullsLast()).where(sql`(external_id IS NOT NULL)`),
	index("sv_sources_workspace").using("btree", table.workspaceId.asc().nullsLast(), table.id.asc().nullsLast()),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_sources_created_by_fkey"
		}),
	foreignKey({
			columns: [table.fileId],
			foreignColumns: [svEditorUploads.id],
			name: "sv_sources_file_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_sources_workspace_id_fkey"
		}).onDelete("cascade"),
]);

export const svEditorUploads = pgTable("sv_editor_uploads", {
	id: text().primaryKey().notNull(),
	userId: text("user_id").notNull(),
	workspaceId: text("workspace_id"),
	documentId: text("document_id"),
	purpose: text().notNull(),
	tokenHash: text("token_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '00:10:00'::interval)`).notNull(),
	contentType: text("content_type"),

	bytes: bytea("bytes"),
	objectKey: text("object_key").unique("sv_editor_uploads_object_key_key"),
	byteSize: bigint("byte_size", {mode: 'bigint'}),
	name: text(),
	state: text().default('pending').notNull(),
	error: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	processingStartedAt: timestamp("processing_started_at", { withTimezone: true, mode: 'date' }),
	processingId: text("processing_id"),
	importExpiresAt: timestamp("import_expires_at", {withTimezone:true,mode:'date'}),
	importParentId: text("import_parent_id"),
}, (table) => [
	foreignKey({columns:[table.importParentId],foreignColumns:[table.id],name:"sv_editor_uploads_import_parent_id_fkey"}).onDelete("set null"),
	index("sv_editor_uploads_import_expiry").on(table.importExpiresAt).where(sql`import_expires_at IS NOT NULL`),
	index("sv_editor_uploads_workspace").using("btree", table.workspaceId.asc().nullsLast()),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_editor_uploads_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_editor_uploads_user_id_fkey"
		}),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_editor_uploads_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("sv_editor_uploads_token_hash_key").on(table.tokenHash),
	check("sv_editor_uploads_purpose_check", sql`purpose = ANY (ARRAY['image'::text, 'import'::text, 'research'::text])`),
	check("sv_editor_uploads_byte_size_check", sql`byte_size >= 0`),
]);

export const svFileDeletions = pgTable("sv_file_deletions", {
	objectKey: text("object_key").primaryKey(),
	createdAt: timestamp("created_at", {withTimezone: true, mode: 'date'}).defaultNow().notNull(),
});

export const svWritingProfiles = pgTable("sv_writing_profiles", {
	userId: text("user_id").primaryKey().notNull(),
	value: jsonb().default({}).notNull(),
	revision: integer().default(0).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_writing_profiles_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svExtensionCodes = pgTable("sv_extension_codes", {
	codeHash: text("code_hash").primaryKey().notNull(),
	userId: text("user_id").notNull(),
	extensionId: text("extension_id"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '00:05:00'::interval)`).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_extension_codes_expiry").using("btree", table.expiresAt.asc().nullsLast()),
	index("sv_extension_codes_user").using("btree", table.userId.asc().nullsLast(), table.createdAt.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_extension_codes_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svExtensionTokens = pgTable("sv_extension_tokens", {
	tokenHash: text("token_hash").primaryKey().notNull(),
	userId: text("user_id").notNull(),
	extensionId: text("extension_id"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '30 days'::interval)`).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_extension_tokens_expiry").using("btree", table.expiresAt.asc().nullsLast()),
	index("sv_extension_tokens_user").using("btree", table.userId.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_extension_tokens_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svExtensionLimits = pgTable("sv_extension_limits", {
	userId: text("user_id").primaryKey().notNull(),
	windowStart: timestamp("window_start", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	count: integer().default(1).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_extension_limits_user_id_fkey"
		}).onDelete("cascade"),
]);

export const svProjects = pgTable("sv_projects", {
	id: text().primaryKey().notNull(),
	workspaceId: text("workspace_id").notNull(),
	title: text().notNull(),
	rules: text().notNull(),
	chapters: integer().notNull(),
	revision: integer().default(0).notNull(),
	archived: boolean().default(false).notNull(),
	draftVersion: integer("draft_version").default(0).notNull(),
	draft: jsonb(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	confirmedPlan: jsonb("confirmed_plan"),
	evidence: jsonb(),
	completed: boolean().default(false).notNull(),
	config: jsonb().default({}).notNull(),
	guided: boolean().default(true).notNull(),
	createdBy: text("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_projects_workspace").using("btree", table.workspaceId.asc().nullsLast(), table.updatedAt.desc().nullsFirst()),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_projects_created_by_fkey"
		}),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_projects_workspace_id_fkey"
		}).onDelete("cascade"),
	check("sv_projects_chapters_check", sql`chapters = ANY (ARRAY[5, 7])`),
	check("sv_projects_draft_version_check", sql`draft_version >= 0`),
	check("sv_projects_revision_check", sql`revision >= 0`),
	check("sv_projects_rules_check", sql`(length(rules) >= 1) AND (length(rules) <= 16000)`),
	check("sv_projects_title_check", sql`(length(title) >= 1) AND (length(title) <= 500)`),
]);

export const svProjectSections = pgTable("sv_project_sections", {
	id: text().primaryKey().notNull(),
	projectId: text("project_id").notNull(),
	parentId: text("parent_id"),
	position: integer().notNull(),
	title: text().notNull(),
	objective: text(),
	targetWords: integer("target_words"),
	content: text().default('').notNull(),
	status: text().default('outline').notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_project_sections_order").using("btree", table.projectId.asc().nullsLast(), table.position.asc().nullsLast()),
	foreignKey({
			columns: [table.parentId],
			foreignColumns: [table.id],
			name: "sv_project_sections_parent_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_project_sections_project_id_fkey"
		}).onDelete("cascade"),
	check("sv_project_sections_status_check", sql`status = ANY (ARRAY['outline'::text, 'drafting'::text, 'drafted'::text, 'reviewed'::text])`),
]);

export const svProjectEvidence = pgTable("sv_project_evidence", {
	id: text().primaryKey().notNull(),
	projectId: text("project_id").notNull(),
	sectionId: text("section_id"),
	sourceId: text("source_id").notNull(),
	value: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_project_evidence_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sectionId],
			foreignColumns: [svProjectSections.id],
			name: "sv_project_evidence_section_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sourceId],
			foreignColumns: [svSources.id],
			name: "sv_project_evidence_source_id_fkey"
		}).onDelete("cascade"),
]);

export const svProjectReviews = pgTable("sv_project_reviews", {
	id: text().primaryKey().notNull(),
	projectId: text("project_id").notNull(),
	value: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_project_reviews_project_id_fkey"
		}).onDelete("cascade"),
]);

export const svProjectActionReceipts = pgTable("sv_project_action_receipts", {
	requestId: text("request_id").primaryKey().notNull(),
	userId: text("user_id").notNull(),
	projectId: text("project_id").notNull(),
	inputHash: text("input_hash").notNull(),
	result: jsonb().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_project_action_receipts_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_project_action_receipts_user_id_fkey"
		}),
]);

export const svOrganizations = pgTable("sv_organizations", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	slug: text(),
	emailDomain: text("email_domain"),
	systemPrompt: text("system_prompt").default('').notNull(),
	createdBy: text("created_by").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_organizations_created_by_fkey"
		}),
	unique("sv_organizations_slug_key").on(table.slug),
	unique("sv_organizations_email_domain_key").on(table.emailDomain),
	check("sv_organizations_name_check", sql`(length(name) >= 1) AND (length(name) <= 80)`),
]);

export const svWorkspaces = pgTable("sv_workspaces", {
	id: text().primaryKey().notNull(),
	name: text().notNull(),
	kind: text().default('resource').notNull(),
	ownerId: text("owner_id"),
	revision: integer().default(0).notNull(),
	organizationId: text("organization_id"),
	systemPrompt: text("system_prompt").default('').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("sv_personal_workspace_owner").using("btree", table.ownerId.asc().nullsLast()).where(sql`(kind = 'personal'::text)`),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [svOrganizations.id],
			name: "sv_workspaces_organization_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.ownerId],
			foreignColumns: [svAuthUser.id],
			name: "sv_workspaces_owner_id_fkey"
		}),
	check("sv_workspaces_kind_check", sql`kind = ANY (ARRAY['resource'::text, 'personal'::text, 'team'::text])`),
	check("sv_workspaces_name_check", sql`(length(name) >= 1) AND (length(name) <= 200)`),
	check("sv_workspaces_revision_check", sql`revision >= 0`),
	check("sv_workspaces_system_prompt_check", sql`length(system_prompt) <= 2000`),
]);

export const svAssignments = pgTable("sv_assignments", {
	id: text().primaryKey().notNull(),
	organizationId: text("organization_id").notNull(),
	ownerUserId: text("owner_user_id").notNull(),
	title: text().notNull(),
	description: text(),
	dueDate: bigint("due_date", { mode: "bigint" }),
	templateDocumentId: text("template_document_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [svOrganizations.id],
			name: "sv_assignments_organization_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.ownerUserId],
			foreignColumns: [svAuthUser.id],
			name: "sv_assignments_owner_user_id_fkey"
		}),
	foreignKey({
			columns: [table.templateDocumentId],
			foreignColumns: [svDocuments.id],
			name: "sv_assignments_template_document_id_fkey"
		}).onDelete("set null"),
]);

export const svStudentAssignments = pgTable("sv_student_assignments", {
	id: text().primaryKey().notNull(),
	assignmentId: text("assignment_id").notNull(),
	studentUserId: text("student_user_id").notNull(),
	workspaceId: text("workspace_id").notNull(),
	documentId: text("document_id"),
	status: text().default('assigned').notNull(),
	submittedAt: timestamp("submitted_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	foreignKey({
			columns: [table.assignmentId],
			foreignColumns: [svAssignments.id],
			name: "sv_student_assignments_assignment_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_student_assignments_document_id_fkey"
		}).onDelete("set null"),
	foreignKey({
			columns: [table.studentUserId],
			foreignColumns: [svAuthUser.id],
			name: "sv_student_assignments_student_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_student_assignments_workspace_id_fkey"
		}).onDelete("cascade"),
	unique("sv_student_assignments_assignment_id_student_user_id_key").on(table.assignmentId, table.studentUserId),
	unique("sv_student_assignments_workspace_id_key").on(table.workspaceId),
	check("sv_student_assignments_status_check", sql`status = ANY (ARRAY['assigned'::text, 'in-progress'::text, 'submitted'::text, 'graded'::text])`),
]);

export const svOrgInvitations = pgTable("sv_org_invitations", {
	id: text().primaryKey().notNull(),
	organizationId: text("organization_id").notNull(),
	email: text().notNull(),
	role: text().notNull(),
	invitedBy: text("invited_by").notNull(),
	assignmentId: text("assignment_id"),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'date' }).default(sql`(now() + '7 days'::interval)`).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	uniqueIndex("sv_org_invitations_scope_email_assignment").using("btree", sql`organization_id`, sql`email`, sql`COALESCE(assignment_id, ''::text)`),
	foreignKey({
			columns: [table.assignmentId],
			foreignColumns: [svAssignments.id],
			name: "sv_org_invitations_assignment_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.invitedBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_org_invitations_invited_by_fkey"
		}),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [svOrganizations.id],
			name: "sv_org_invitations_organization_id_fkey"
		}).onDelete("cascade"),
	check("sv_org_invitations_role_check", sql`role = ANY (ARRAY['student'::text, 'faculty'::text, 'supervisor'::text, 'orgAdmin'::text])`),
]);

export const svDocuments = pgTable("sv_documents", {
	id: text().primaryKey().notNull(),
	version: integer().default(0).notNull(),
	content: jsonb().default({"type":"doc","content":[{"type":"paragraph"}]}).notNull(),
	projectId: text("project_id"),
	workspaceId: text("workspace_id"),
	title: text().default('Untitled document').notNull(),
	revision: integer().default(0).notNull(),
	archived: boolean().default(false).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	createdBy: text("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_documents_workspace").using("btree", table.workspaceId.asc().nullsLast(), table.updatedAt.desc().nullsFirst()),
	foreignKey({
			columns: [table.createdBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_documents_created_by_fkey"
		}),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_documents_project_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_documents_workspace_id_fkey"
		}).onDelete("cascade"),
	check("sv_documents_owner", sql`(project_id IS NULL) <> (workspace_id IS NULL)`),
	check("sv_documents_title_check", sql`(length(title) >= 1) AND (length(title) <= 500)`),
	check("sv_documents_version_check", sql`version >= 0`),
]);

export const svClaims = pgTable("sv_claims", {
	id: text().primaryKey().notNull(),
	documentId: text("document_id").notNull(),
	authorId: text("author_id").notNull(),
	text: text().notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	orphanedAt: timestamp("orphaned_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	foreignKey({
			columns: [table.authorId],
			foreignColumns: [svAuthUser.id],
			name: "sv_claims_author_id_fkey"
		}),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_claims_document_id_fkey"
		}).onDelete("cascade"),
	check("sv_claims_text_check", sql`(length(text) >= 1) AND (length(text) <= 1000)`),
]);

export const svMaintenanceCursors = pgTable("sv_maintenance_cursors", {
	job: text().primaryKey().notNull(),
	lastId: text("last_id"),
});

export const svWalletOrders = pgTable("sv_wallet_orders", {
	id: text().primaryKey().notNull(),
	accountId: text("account_id").notNull(),
	userId: text("user_id").notNull(),
	provider: text().notNull(),
	inputHash: text("input_hash").notNull(),
	phone: text().notNull(),
	kind: text().notNull(),
	planKey: text("plan_key"),
	interval: text(),
	seatCount: integer("seat_count").default(1).notNull(),
	credits: integer().default(0).notNull(),
	amountCents: integer("amount_cents").notNull(),
	status: text().default('pending').notNull(),
	transactionId: text("transaction_id"),
	reconciliation: jsonb(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	paidAt: timestamp("paid_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	uniqueIndex("sv_wallet_one_unresolved").using("btree", table.accountId.asc().nullsLast()).where(sql`(status = ANY (ARRAY['pending'::text, 'unknown'::text]))`),
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_wallet_orders_account_id_fkey"
		}),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_wallet_orders_user_id_fkey"
		}),
	unique("sv_wallet_orders_provider_transaction_id_key").on(table.provider, table.transactionId),
	check("sv_wallet_orders_amount_cents_check", sql`amount_cents > 0`),
	check("sv_wallet_orders_credits_check", sql`credits >= 0`),
	check("sv_wallet_orders_interval_check", sql`"interval" = ANY (ARRAY['month'::text, 'year'::text])`),
	check("sv_wallet_orders_kind_check", sql`kind = ANY (ARRAY['plan'::text, 'credits'::text, 'seats'::text])`),
	check("sv_wallet_orders_provider_check", sql`provider = ANY (ARRAY['waafipay'::text, 'premier'::text])`),
	check("sv_wallet_orders_seat_count_check", sql`seat_count > 0`),
	check("sv_wallet_orders_status_check", sql`status = ANY (ARRAY['pending'::text, 'paid'::text, 'unknown'::text, 'declined'::text])`),
]);

export const svEditorThreadAnchors = pgTable("sv_editor_thread_anchors", {
	documentId: text("document_id").notNull(),
	anchor: text().notNull(),
	threadId: text("thread_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_editor_thread_anchors_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.threadId],
			foreignColumns: [svCommentThreads.id],
			name: "sv_editor_thread_anchors_thread_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.documentId, table.anchor], name: "sv_editor_thread_anchors_pkey"}),
]);

export const svSourceChunks = pgTable("sv_source_chunks", {
	sourceId: text("source_id").notNull(),
	position: integer().notNull(),
	content: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.sourceId],
			foreignColumns: [svSources.id],
			name: "sv_source_chunks_source_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.sourceId, table.position], name: "sv_source_chunks_pkey"}),
	check("sv_source_chunks_position_check", sql`"position" >= 0`),
]);

export const svDocumentSteps = pgTable("sv_document_steps", {
	documentId: text("document_id").notNull(),
	version: integer().notNull(),
	clientId: text("client_id").notNull(),
	step: jsonb().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_document_steps_document_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.documentId, table.version], name: "sv_document_steps_pkey"}),
	check("sv_document_steps_version_check", sql`version > 0`),
]);

export const svImportFiles = pgTable("sv_import_files", {
	runId: text("run_id").notNull(),
	path: text().notNull(),
	sha256: text().notNull(),

	content: bytea("content").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.runId],
			foreignColumns: [svImportRuns.id],
			name: "sv_import_files_run_id_fkey"
		}),
	primaryKey({ columns: [table.runId, table.path], name: "sv_import_files_pkey"}),
]);

export const svImportProjects = pgTable("sv_import_projects", {
	source: text().notNull(),
	legacyId: text("legacy_id").notNull(),
	runId: text("run_id").notNull(),
	projectId: text("project_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_import_projects_project_id_fkey"
		}),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [svImportRuns.id],
			name: "sv_import_projects_run_id_fkey"
		}),
	primaryKey({ columns: [table.source, table.legacyId], name: "sv_import_projects_pkey"}),
]);

export const svImportDocuments = pgTable("sv_import_documents", {
	source: text().notNull(),
	legacyId: text("legacy_id").notNull(),
	runId: text("run_id").notNull(),
	documentId: text("document_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_import_documents_document_id_fkey"
		}),
	foreignKey({
			columns: [table.runId],
			foreignColumns: [svImportRuns.id],
			name: "sv_import_documents_run_id_fkey"
		}),
	primaryKey({ columns: [table.source, table.legacyId], name: "sv_import_documents_pkey"}),
]);

export const svImportCommentThreads = pgTable("sv_import_comment_threads", {
	source: text().notNull(),
	legacyId: text("legacy_id").notNull(),
	runId: text("run_id").notNull(),
	threadId: text("thread_id"),
}, (table) => [
	foreignKey({
			columns: [table.runId],
			foreignColumns: [svImportRuns.id],
			name: "sv_import_comment_threads_run_id_fkey"
		}),
	foreignKey({
			columns: [table.threadId],
			foreignColumns: [svCommentThreads.id],
			name: "sv_import_comment_threads_thread_id_fkey"
		}).onDelete("set null"),
	primaryKey({ columns: [table.source, table.legacyId], name: "sv_import_comment_threads_pkey"}),
]);

export const svSourceIdentifiers = pgTable("sv_source_identifiers", {
	workspaceId: text("workspace_id").notNull(),
	provider: text().notNull(),
	externalId: text("external_id").notNull(),
	sourceId: text("source_id").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.sourceId],
			foreignColumns: [svSources.id],
			name: "sv_source_identifiers_source_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_source_identifiers_workspace_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.workspaceId, table.provider, table.externalId], name: "sv_source_identifiers_pkey"}),
]);

export const svClaimEvidence = pgTable("sv_claim_evidence", {
	claimId: text("claim_id").notNull(),
	sourceId: text("source_id").notNull(),
	role: text().notNull(),
	quote: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.claimId],
			foreignColumns: [svClaims.id],
			name: "sv_claim_evidence_claim_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.sourceId],
			foreignColumns: [svSources.id],
			name: "sv_claim_evidence_source_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.claimId, table.sourceId], name: "sv_claim_evidence_pkey"}),
	check("sv_claim_evidence_role_check", sql`role = ANY (ARRAY['supporting'::text, 'conflicting'::text])`),
]);

export const svMemberships = pgTable("sv_memberships", {
	workspaceId: text("workspace_id").notNull(),
	userId: text("user_id").notNull(),
	role: text().notNull(),
	joinedAt: timestamp("joined_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_memberships_user").using("btree", table.userId.asc().nullsLast()),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_memberships_user_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.workspaceId],
			foreignColumns: [svWorkspaces.id],
			name: "sv_memberships_workspace_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.workspaceId, table.userId], name: "sv_memberships_pkey"}),
	check("sv_memberships_role_check", sql`role = ANY (ARRAY['admin'::text, 'editor'::text, 'viewer'::text])`),
]);

export const svOrgMemberships = pgTable("sv_org_memberships", {
	organizationId: text("organization_id").notNull(),
	userId: text("user_id").notNull(),
	role: text().notNull(),
	joinedAt: timestamp("joined_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	index("sv_org_memberships_user").using("btree", table.userId.asc().nullsLast()),
	foreignKey({
			columns: [table.organizationId],
			foreignColumns: [svOrganizations.id],
			name: "sv_org_memberships_organization_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_org_memberships_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.organizationId, table.userId], name: "sv_org_memberships_pkey"}),
	check("sv_org_memberships_role_check", sql`role = ANY (ARRAY['student'::text, 'faculty'::text, 'supervisor'::text, 'orgAdmin'::text])`),
]);

export const svDocumentBatches = pgTable("sv_document_batches", {
	documentId: text("document_id").notNull(),
	requestId: text("request_id").notNull(),
	userId: text("user_id").notNull(),
	payload: jsonb().notNull(),
	resultVersion: integer("result_version").notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_document_batches_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_document_batches_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.documentId, table.requestId], name: "sv_document_batches_pkey"}),
]);

export const svDiscussionRequests = pgTable("sv_discussion_requests", {
	documentId: text("document_id").notNull(),
	requestId: text("request_id").notNull(),
	userId: text("user_id").notNull(),
	payload: jsonb().notNull(),
	result: jsonb().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_discussion_requests_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_discussion_requests_user_id_fkey"
		}),
	primaryKey({ columns: [table.documentId, table.requestId], name: "sv_discussion_requests_pkey"}),
]);

export const svAiUsage = pgTable("sv_ai_usage", {
	accountId: text("account_id").notNull(),
	month: text().notNull(),
	smallCount: integer("small_count").default(0).notNull(),
	largeCount: integer("large_count").default(0).notNull(),
	researchCount: integer("research_count").default(0).notNull(),
}, (table) => [
	foreignKey({
			columns: [table.accountId],
			foreignColumns: [svBillingAccounts.id],
			name: "sv_ai_usage_account_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.accountId, table.month], name: "sv_ai_usage_pkey"}),
	check("sv_ai_usage_large_count_check", sql`large_count >= 0`),
	check("sv_ai_usage_small_count_check", sql`small_count >= 0`),
]);

export const svDocumentMentions = pgTable("sv_document_mentions", {
	documentId: text("document_id").notNull(),
	userId: text("user_id").notNull(),
	actorId: text("actor_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
	readAt: timestamp("read_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	foreignKey({
			columns: [table.actorId],
			foreignColumns: [svAuthUser.id],
			name: "sv_document_mentions_actor_id_fkey"
		}),
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_document_mentions_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_document_mentions_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.documentId, table.userId, table.actorId], name: "sv_document_mentions_pkey"}),
]);

export const svChapters = pgTable("sv_chapters", {
	projectId: text("project_id").notNull(),
	position: integer().notNull(),
	title: text().notNull(),
	content: text().default('').notNull(),
	approvedBy: text("approved_by"),
	approvedAt: timestamp("approved_at", { withTimezone: true, mode: 'date' }),
}, (table) => [
	foreignKey({
			columns: [table.approvedBy],
			foreignColumns: [svAuthUser.id],
			name: "sv_chapters_approved_by_fkey"
		}),
	foreignKey({
			columns: [table.projectId],
			foreignColumns: [svProjects.id],
			name: "sv_chapters_project_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.projectId, table.position], name: "sv_chapters_pkey"}),
	check("sv_chapters_check", sql`(approved_by IS NULL) = (approved_at IS NULL)`),
	check("sv_chapters_content_check", sql`length(content) <= 100000`),
	check("sv_chapters_position_check", sql`("position" >= 0) AND ("position" <= 6)`),
]);

export const svDocumentCursors = pgTable("sv_document_cursors", {
	documentId: text("document_id").notNull(),
	userId: text("user_id").notNull(),
	sessionId: text("session_id").notNull(),
	anchor: integer().notNull(),
	head: integer().notNull(),
	version: integer().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.documentId],
			foreignColumns: [svDocuments.id],
			name: "sv_document_cursors_document_id_fkey"
		}).onDelete("cascade"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [svAuthUser.id],
			name: "sv_document_cursors_user_id_fkey"
		}).onDelete("cascade"),
	primaryKey({ columns: [table.documentId, table.userId, table.sessionId], name: "sv_document_cursors_pkey"}),
	check("sv_document_cursors_anchor_check", sql`anchor >= 0`),
	check("sv_document_cursors_head_check", sql`head >= 0`),
	check("sv_document_cursors_version_check", sql`version >= 0`),
]);
export const svEffectiveMemberships = pgView("sv_effective_memberships", {	workspaceId: text("workspace_id"),
	userId: text("user_id"),
	role: text(),
}).as(sql`SELECT workspace_id, user_id, CASE max(rank) WHEN 3 THEN 'admin'::text WHEN 2 THEN 'editor'::text ELSE 'viewer'::text END AS role FROM ( SELECT sv_memberships.workspace_id, sv_memberships.user_id, CASE sv_memberships.role WHEN 'admin'::text THEN 3 WHEN 'editor'::text THEN 2 ELSE 1 END AS rank FROM sv_memberships UNION ALL SELECT w.id, m.user_id, CASE m.role WHEN 'orgAdmin'::text THEN 3 ELSE 1 END AS "case" FROM sv_workspaces w JOIN sv_org_memberships m ON m.organization_id = w.organization_id WHERE m.role = ANY (ARRAY['orgAdmin'::text, 'supervisor'::text]) UNION ALL SELECT s.workspace_id, a.owner_user_id, 2 FROM sv_student_assignments s JOIN sv_assignments a ON a.id = s.assignment_id JOIN sv_workspaces w ON w.id = s.workspace_id AND w.organization_id = a.organization_id JOIN sv_org_memberships m ON m.organization_id = a.organization_id AND m.user_id = a.owner_user_id WHERE m.role = 'faculty'::text UNION ALL SELECT s.workspace_id, s.student_user_id, 2 FROM sv_student_assignments s JOIN sv_assignments a ON a.id = s.assignment_id JOIN sv_org_memberships m ON m.organization_id = a.organization_id AND m.user_id = s.student_user_id) access GROUP BY workspace_id, user_id`);
