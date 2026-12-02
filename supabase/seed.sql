-- Local development only: the hosted project already has this bucket.
insert into storage.buckets (id, name, public)
values ('wedding-images', 'wedding-images', true)
on conflict (id) do nothing;
