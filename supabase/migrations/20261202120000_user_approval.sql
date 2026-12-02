-- New accounts must be approved by an app admin before they can create a wedding.
-- Admins are listed in app_admins; approvals live in user_approvals (one row per user).
--
-- Add another admin (SQL editor):
--   insert into public.app_admins (user_id) select id::text from auth.users where email = '<email>';

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_admins (
  user_id text PRIMARY KEY
);
ALTER TABLE public.app_admins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "App admins read own row" ON public.app_admins;
CREATE POLICY "App admins read own row" ON public.app_admins
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text);
GRANT SELECT ON public.app_admins TO authenticated;

CREATE TABLE IF NOT EXISTS public.user_approvals (
  user_id text PRIMARY KEY,
  email text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
ALTER TABLE public.user_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read own approval or all as admin" ON public.user_approvals;
CREATE POLICY "Read own approval or all as admin" ON public.user_approvals
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = auth.uid()::text)
  );

DROP POLICY IF EXISTS "Admins decide approvals" ON public.user_approvals;
CREATE POLICY "Admins decide approvals" ON public.user_approvals
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = auth.uid()::text))
  WITH CHECK (EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = auth.uid()::text));

GRANT SELECT, UPDATE ON public.user_approvals TO authenticated;

-- Every new account starts as pending.
CREATE OR REPLACE FUNCTION public.handle_new_user_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.user_approvals (user_id, email)
  VALUES (NEW.id::text, NEW.email)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_approval ON auth.users;
CREATE TRIGGER on_auth_user_created_approval
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_approval();

-- The first admin.
INSERT INTO public.app_admins (user_id)
SELECT id::text FROM auth.users WHERE email = 'heangbunhai.uat@gmail.com'
ON CONFLICT DO NOTHING;

-- Accounts that already exist: wedding owners, guest managers and admins keep working;
-- anyone else waits for approval.
INSERT INTO public.user_approvals (user_id, email, status, decided_at)
SELECT u.id::text, u.email,
       CASE WHEN EXISTS (SELECT 1 FROM public.wedding_profiles w WHERE w.user_id = u.id::text)
              OR EXISTS (SELECT 1 FROM public.guest_managers g WHERE g.user_id = u.id::text)
              OR EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = u.id::text)
            THEN 'approved' ELSE 'pending' END,
       CASE WHEN EXISTS (SELECT 1 FROM public.wedding_profiles w WHERE w.user_id = u.id::text)
              OR EXISTS (SELECT 1 FROM public.guest_managers g WHERE g.user_id = u.id::text)
              OR EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = u.id::text)
            THEN now() ELSE NULL END
FROM auth.users u
ON CONFLICT (user_id) DO NOTHING;

-- Only approved accounts (or admins) can create a wedding.
DROP POLICY IF EXISTS "Allow authenticated insert wedding profiles" ON public.wedding_profiles;
CREATE POLICY "Allow authenticated insert wedding profiles" ON public.wedding_profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()::text
    AND (
      EXISTS (SELECT 1 FROM public.user_approvals a WHERE a.user_id = auth.uid()::text AND a.status = 'approved')
      OR EXISTS (SELECT 1 FROM public.app_admins ad WHERE ad.user_id = auth.uid()::text)
    )
  );

-- An approved account can later be switched to 'inactive': it can still be read, but it
-- can no longer create, change or delete anything. These RESTRICTIVE policies are ANDed
-- with the existing ones, for signed-in users only (guests opening an invitation are
-- not affected).
CREATE OR REPLACE FUNCTION public.is_active_account()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_approvals a WHERE a.user_id = auth.uid()::text AND a.status = 'approved')
      OR EXISTS (SELECT 1 FROM public.app_admins ad WHERE ad.user_id = auth.uid()::text);
$$;

DO $$
DECLARE
  t text;
  cmd text;
  pname text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wedding_profiles', 'guest_invitations', 'photo_gallery',
                           'wedding_gifts', 'event_locations', 'telegram_secrets'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    FOREACH cmd IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
      pname := 'Active accounts only (' || cmd || ')';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pname, t);
      IF cmd = 'INSERT' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_active_account())', pname, t);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated USING (public.is_active_account())', pname, t, cmd);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

DROP POLICY IF EXISTS "Active accounts only (storage insert)" ON storage.objects;
CREATE POLICY "Active accounts only (storage insert)" ON storage.objects
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_active_account());
DROP POLICY IF EXISTS "Active accounts only (storage delete)" ON storage.objects;
CREATE POLICY "Active accounts only (storage delete)" ON storage.objects
  AS RESTRICTIVE FOR DELETE TO authenticated USING (public.is_active_account());

COMMIT;
