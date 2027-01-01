-- Coach password resets are keyed on the Supabase Auth user.
--
-- auth_user_id   who the reset is for. Coach credentials live in Supabase Auth,
--                so this is the identity a reset sets a password on.
-- user_id        now optional: only filled when the same person also has an
--                admin_users row (the original workspace's login) to keep in
--                step. It used to be required, which is why a coach with no
--                admin_users row could never be sent a reset.
--
-- Used only by Clarity Booking. Re-runnable.

ALTER TABLE public.admin_password_resets
  ADD COLUMN IF NOT EXISTS auth_user_id UUID;

ALTER TABLE public.admin_password_resets
  ALTER COLUMN user_id DROP NOT NULL;
