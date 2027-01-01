-- A password reset is for a Supabase Auth login.
--
-- A business owner's password lives in Supabase Auth, and only the original
-- workspace's login also has an admin_users row. The reset table was keyed on
-- admin_users alone, so "forgot password" quietly did nothing for every other
-- owner. This records the auth user the reset is for.
--
-- Re-runnable.

ALTER TABLE public.admin_password_resets ADD COLUMN IF NOT EXISTS auth_user_id UUID;
