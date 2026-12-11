ALTER TABLE "chats" ADD COLUMN "embedding_provider" text DEFAULT 'google' NOT NULL;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "vector_namespace" text;
