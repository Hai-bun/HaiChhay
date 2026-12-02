-- Multi-wedding: every registered user owns one wedding (wedding_profiles.user_id).
-- The existing wedding keeps id 'default-wedding' and stays reachable at /wedding.
-- Guest links (/invite/:guestId) do not change: the guest row knows its wedding.

BEGIN;

-- Short public name for /w/<slug> (links that are not tied to one guest).
ALTER TABLE public.wedding_profiles ADD COLUMN IF NOT EXISTS slug text;
UPDATE public.wedding_profiles SET slug = id WHERE slug IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wedding_profiles_slug_key ON public.wedding_profiles (slug);

-- One wedding per user.
CREATE UNIQUE INDEX IF NOT EXISTS wedding_profiles_user_id_key
  ON public.wedding_profiles (user_id) WHERE user_id IS NOT NULL;

-- Guest managers belong to one wedding (existing ones belong to the default wedding).
ALTER TABLE public.guest_managers
  ADD COLUMN IF NOT EXISTS wedding_id text NOT NULL DEFAULT 'default-wedding'
  REFERENCES public.wedding_profiles(id) ON DELETE CASCADE;
ALTER TABLE public.guest_managers DROP CONSTRAINT IF EXISTS guest_managers_pkey;
ALTER TABLE public.guest_managers ADD PRIMARY KEY (user_id, wedding_id);

DROP POLICY IF EXISTS "Guest managers manage guest invitations" ON public.guest_invitations;
CREATE POLICY "Guest managers manage guest invitations" ON public.guest_invitations
  FOR ALL
  TO authenticated
  USING (
    created_by = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.guest_managers gm
      WHERE gm.user_id = auth.uid()::text AND gm.wedding_id = guest_invitations.wedding_id
    )
  )
  WITH CHECK (
    created_by = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.guest_managers gm
      WHERE gm.user_id = auth.uid()::text AND gm.wedding_id = guest_invitations.wedding_id
    )
  );

-- Photos and files are uploaded by signed-in owners only (the old "public" policies
-- let anyone, even anonymous visitors, upload and delete).
DROP POLICY IF EXISTS "Public upload access on wedding-images" ON storage.objects;
DROP POLICY IF EXISTS "Public delete access on wedding-images" ON storage.objects;
CREATE POLICY "Signed-in upload on wedding-images" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'wedding-images');
CREATE POLICY "Signed-in delete on wedding-images" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'wedding-images');

COMMIT;
