import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Utilizador'),
  preferredLanguage: text('preferred_language').notNull().default('pt'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    title: text('title').notNull().default('Nova conversa'),
    categoryId: text('category_id').notNull().default('general'),
    messageCount: integer('message_count').notNull().default(0),
    pinned: boolean('pinned').notNull().default(false),
    archived: boolean('archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_conversations_user_updated').on(table.userId, table.updatedAt),
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    role: text('role').notNull(), // 'user' | 'model'
    content: text('content').notNull(),
    sequence: integer('sequence').notNull().default(0),
    clientTimestampMs: bigint('client_timestamp_ms', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_messages_conv_seq').on(table.conversationId, table.sequence, table.createdAt),
  ]
);

export const generatedDocuments = pgTable(
  'generated_documents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    conversationId: text('conversation_id'),
    title: text('title').notNull(),
    documentType: text('document_type').notNull().default('general'),
    language: text('language').notNull().default('pt'),
    pageCount: integer('page_count').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_generated_documents_user_created').on(table.userId, table.createdAt),
  ]
);

export const videoJobs = pgTable(
  'video_jobs',
  {
    jobId: text('job_id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    conversationId: text('conversation_id'),
    idempotencyKey: text('idempotency_key'),
    provider: text('provider').notNull().default('gemini-omni'),
    prompt: text('prompt').notNull(),
    aspectRatio: text('aspect_ratio').notNull().default('16:9'),
    duration: text('duration').notNull().default('8s'),
    resolution: text('resolution').notNull().default('720p'),
    preferredLanguage: text('preferred_language').notNull().default('pt'),
    hasReferenceImage: boolean('has_reference_image').notNull().default(false),
    status: text('status').notNull().default('waiting'),
    stageLabel: text('stage_label').notNull().default('Aguardando'),
    progress: integer('progress'),
    externalInteractionId: text('external_interaction_id'),
    modelUsed: text('model_used').notNull().default('gemini-omni-1.2-flash'),
    mimeType: text('mime_type').notNull().default('video/mp4'),
    sizeBytes: integer('size_bytes'),
    moderationPassed: boolean('moderation_passed').notNull().default(true),
    estimatedCostUnits: integer('estimated_cost_units').notNull().default(10),
    storageProvider: text('storage_provider'),
    storageBucket: text('storage_bucket'),
    storagePath: text('storage_path'),
    downloadUrl: text('download_url'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    retryCount: integer('retry_count').notNull().default(0),
    canCancel: boolean('can_cancel').notNull().default(true),
    canRetry: boolean('can_retry').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_video_jobs_user_created').on(table.userId, table.createdAt),
    index('idx_video_jobs_conv_created').on(table.conversationId, table.createdAt),
    index('idx_video_jobs_user_idempotency').on(table.userId, table.idempotencyKey),
    index('idx_video_jobs_status').on(table.status),
  ]
);

export const imageJobs = pgTable(
  'image_jobs',
  {
    batchId: text('batch_id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    conversationId: text('conversation_id'),
    idempotencyKey: text('idempotency_key'),
    prompt: text('prompt').notNull(),
    promptDetails: text('prompt_details'),
    style: text('style').notNull().default('photorealistic'),
    aspectRatio: text('aspect_ratio').notNull().default('1:1'),
    resolution: text('resolution').notNull().default('standard'),
    requestedCount: integer('requested_count').notNull().default(1),
    generatedCount: integer('generated_count').notNull().default(0),
    provider: text('provider').notNull().default('auto'),
    modelUsed: text('model_used').notNull(),
    hasReferenceImage: boolean('has_reference_image').notNull().default(false),
    status: text('status').notNull().default('queued'),
    moderationPassed: boolean('moderation_passed').notNull().default(true),
    estimatedCostUnits: integer('estimated_cost_units').notNull().default(1),
    storageProvider: text('storage_provider'),
    storageBucket: text('storage_bucket'),
    storagePathsJson: text('storage_paths_json'),
    imageUrlsJson: text('image_urls_json'),
    imagesMetaJson: text('images_meta_json'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_image_jobs_user_created').on(table.userId, table.createdAt),
    index('idx_image_jobs_user_idempotency').on(table.userId, table.idempotencyKey),
    index('idx_image_jobs_status').on(table.status),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  conversations: many(conversations),
  messages: many(messages),
  generatedDocuments: many(generatedDocuments),
  videoJobs: many(videoJobs),
  imageJobs: many(imageJobs),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  owner: one(users, {
    fields: [conversations.userId],
    references: [users.uid],
  }),
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  author: one(users, {
    fields: [messages.userId],
    references: [users.uid],
  }),
}));

export const generatedDocumentsRelations = relations(generatedDocuments, ({ one }) => ({
  author: one(users, {
    fields: [generatedDocuments.userId],
    references: [users.uid],
  }),
}));

export const videoJobsRelations = relations(videoJobs, ({ one }) => ({
  owner: one(users, {
    fields: [videoJobs.userId],
    references: [users.uid],
  }),
}));

export const imageJobsRelations = relations(imageJobs, ({ one }) => ({
  owner: one(users, {
    fields: [imageJobs.userId],
    references: [users.uid],
  }),
}));
