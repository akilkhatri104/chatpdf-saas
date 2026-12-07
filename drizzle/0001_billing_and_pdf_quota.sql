-- Preserve data from the original migration and support databases initialized by schema push.
DO $$
BEGIN
    IF to_regclass('public.chats') IS NULL AND to_regclass('public.chatpdf_saas_chats') IS NOT NULL THEN
        ALTER TABLE public.chatpdf_saas_chats RENAME TO chats;
    END IF;
    IF to_regclass('public.messages') IS NULL AND to_regclass('public.chatpdf_saas_messages') IS NOT NULL THEN
        ALTER TABLE public.chatpdf_saas_messages RENAME TO messages;
        ALTER TABLE public.messages ALTER COLUMN role TYPE text USING role::text;
        ALTER TABLE public.messages RENAME CONSTRAINT chatpdf_saas_messages_chat_id_chatpdf_saas_chats_id_fk
            TO messages_chat_id_chats_id_fk;
    END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
    CREATE TYPE public.subscription_status_enum AS ENUM
        ('created', 'authenticated', 'active', 'pending', 'halted', 'cancelled', 'paused', 'expired', 'completed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.user_subscriptions (
    id serial PRIMARY KEY,
    user_id varchar(256) NOT NULL CONSTRAINT user_subscriptions_user_id_unique UNIQUE,
    razorpay_customer_id text CONSTRAINT user_subscriptions_razorpay_customer_id_unique UNIQUE,
    razorpay_subscription_id text CONSTRAINT user_subscriptions_razorpay_subscription_id_unique UNIQUE,
    razorpay_plan_id text NOT NULL,
    subscription_status public.subscription_status_enum DEFAULT 'created',
    current_start timestamp,
    current_end timestamp,
    charge_at timestamp,
    payments_locked boolean DEFAULT false,
    created_at timestamp DEFAULT now(),
    updated_at timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.user_subscriptions
    ALTER COLUMN razorpay_customer_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS paid_count integer,
    ADD COLUMN IF NOT EXISTS paid_through timestamp,
    ADD COLUMN IF NOT EXISTS checkout_verified_at timestamp,
    ADD COLUMN IF NOT EXISTS checkout_claim text,
    ADD COLUMN IF NOT EXISTS checkout_claimed_at timestamp,
    ADD COLUMN IF NOT EXISTS cancel_at_cycle_end boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS billing_version integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.pdf_daily_usage (
    user_id varchar(256) NOT NULL,
    day date NOT NULL,
    file_key text NOT NULL,
    CONSTRAINT pdf_daily_usage_user_id_day_pk PRIMARY KEY (user_id, day)
);
--> statement-breakpoint
INSERT INTO public.pdf_daily_usage (user_id, day, file_key)
SELECT DISTINCT ON (user_id) user_id, created_at::date, file_key
FROM public.chats
WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')
  AND created_at < date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day'
ORDER BY user_id, created_at DESC, id DESC
ON CONFLICT (user_id, day) DO NOTHING;
