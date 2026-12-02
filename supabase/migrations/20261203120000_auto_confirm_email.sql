-- New accounts are approved by an admin (user_approvals), so the email link adds little.
-- Mark every new account's email as confirmed so people can sign in right after registering.
-- They still cannot do anything until an admin approves them.

BEGIN;

CREATE OR REPLACE FUNCTION public.auto_confirm_new_user_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    NEW.email_confirmed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_auto_confirm ON auth.users;
CREATE TRIGGER on_auth_user_auto_confirm
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.auto_confirm_new_user_email();

COMMIT;
