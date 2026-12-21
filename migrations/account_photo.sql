create table public.account_photo (user_id uuid primary key references auth.users(id) on delete cascade, jpeg_base64 text not null check (length(jpeg_base64) between 1 and 1500000));
alter table public.account_photo enable row level security;
revoke all on public.account_photo from anon, authenticated;
grant select,insert,update on public.account_photo to authenticated;
create policy own_photo on public.account_photo for all to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
