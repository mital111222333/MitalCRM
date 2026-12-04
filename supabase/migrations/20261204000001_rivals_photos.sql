-- 04.12.2026: «Конкуренты» и фото в базе клиентов.
--   competitor_info — всё о конкурентах: товары и цены, акции, скидки, условия договора. Пишет team-bot (со слов агентов: утренний
--                     отчёт, отчёт после визита, фото ценника / листовки), JUMAVOY владельца и сама CRM (раздел «Конкуренты»).
--                     Новое значение того же бренда + товара + вида + стороны + региона не стирает старое: старое получает
--                     replaced_by (история «было → стало»). Точно такой же факт второй раз не записывается.
--   kb_photos       — фото клиента (точка, полка, вывеска) или конкурента (ценник, листовка акции, договор). Сами файлы — в
--                     приватном хранилище kb-photos/<owner_id>/<YYYY-MM>/<имя>.jpg, сжатые (~100 КБ): 1 ГБ бесплатного
--                     Supabase ≈ 10 000 фото.
--   team_client_notes (досье клиента от ИИ) получает owner_id, чтобы супервайзер видел досье своих клиентов, а не только РОП/админ.
-- Видят: владелец базы (супервайзер, чей CRM публикует кабинеты агентов) — свои строки; РОП и админ — всё. Агенты — нет
-- (они спрашивают своего ассистента). Повторный запуск безопасен.

create table if not exists public.competitor_info (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  brand text not null check (length(brand) between 1 and 120),               -- марка / фирма-конкурент: Mannol, ZIC, «Ravshan Oil»
  product text not null default '',                                          -- товар: «5W-30 SN 4л», «Magnatec 10W-40 1л»
  kind text not null default 'price' check (kind in ('price', 'promo', 'discount', 'contract', 'product', 'note')),
  price numeric,
  currency text check (currency in ('USD', 'UZS', 'RUB', 'EUR')),
  unit text not null default '',                                             -- шт / л / коробка / бочка
  side text not null default '' check (side in ('', 'buy', 'sell')),         -- buy: оптовая цена для точки; sell: розница на полке
  detail text not null default '',                                           -- условия: «10+1», «отсрочка 30 дней», «скидка 5% от 50 коробок»
  region text not null default '',
  client text not null default '',                                           -- у какого клиента увидели / услышали
  agent text not null default '',                                            -- кто сообщил
  user_id uuid,
  source text not null default 'bot' check (source in ('bot', 'agent', 'crm')),
  seen_day date not null default current_date,
  valid_to date,                                                             -- акция до
  photo text,                                                                -- путь в kb-photos, если факт снят с фото
  replaced_by bigint,
  created_at timestamptz not null default now()
);
create index if not exists competitor_info_owner_idx on public.competitor_info (owner_id, brand) where replaced_by is null;
alter table public.competitor_info enable row level security;
revoke all on public.competitor_info from anon;
grant select, insert, update, delete on public.competitor_info to authenticated;
grant usage on sequence public.competitor_info_id_seq to authenticated;
drop policy if exists rv_read on public.competitor_info;
create policy rv_read on public.competitor_info for select to authenticated using (owner_id = (select auth.uid()) or public.is_manager());
drop policy if exists rv_insert on public.competitor_info;
create policy rv_insert on public.competitor_info for insert to authenticated
  with check (owner_id = (select auth.uid()) and source = 'crm' and public.my_role() in ('admin', 'rop', 'supervisor'));
drop policy if exists rv_update on public.competitor_info;
create policy rv_update on public.competitor_info for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists rv_delete on public.competitor_info;
create policy rv_delete on public.competitor_info for delete to authenticated using (owner_id = (select auth.uid()));

create table if not exists public.kb_photos (
  id bigint generated always as identity primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null default 'client' check (kind in ('client', 'rival')),
  client text not null default '',          -- клиент (как назвал агент / GPS)
  crm_client text,                          -- точное имя клиента в CRM
  brand text not null default '',           -- для фото конкурента
  path text not null unique,                -- kb-photos/<owner_id>/…
  caption text not null default '',         -- что на фото (подпись агента или ИИ)
  agent text not null default '',
  user_id uuid,
  source text not null default 'bot' check (source in ('bot', 'crm')),
  day date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists kb_photos_owner_idx on public.kb_photos (owner_id, kind, day desc);
alter table public.kb_photos enable row level security;
revoke all on public.kb_photos from anon;
grant select, insert, update, delete on public.kb_photos to authenticated;
grant usage on sequence public.kb_photos_id_seq to authenticated;
drop policy if exists kp_read on public.kb_photos;
create policy kp_read on public.kb_photos for select to authenticated using (owner_id = (select auth.uid()) or public.is_manager());
drop policy if exists kp_insert on public.kb_photos;
create policy kp_insert on public.kb_photos for insert to authenticated
  with check (owner_id = (select auth.uid()) and source = 'crm' and public.my_role() in ('admin', 'rop', 'supervisor'));
drop policy if exists kp_update on public.kb_photos;
create policy kp_update on public.kb_photos for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists kp_delete on public.kb_photos;
create policy kp_delete on public.kb_photos for delete to authenticated using (owner_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kb-photos', 'kb-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists kb_photos_obj_read on storage.objects;
create policy kb_photos_obj_read on storage.objects for select to authenticated using (
  bucket_id = 'kb-photos' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_manager()));
drop policy if exists kb_photos_obj_insert on storage.objects;
create policy kb_photos_obj_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'kb-photos' and (storage.foldername(name))[1] = (select auth.uid())::text and public.my_role() in ('admin', 'rop', 'supervisor'));
drop policy if exists kb_photos_obj_delete on storage.objects;
create policy kb_photos_obj_delete on storage.objects for delete to authenticated using (
  bucket_id = 'kb-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- досье клиента: чья база (владелец CRM агента, который последним дополнил досье)
alter table public.team_client_notes add column if not exists owner_id uuid;
update public.team_client_notes n set owner_id = c.updated_by
  from public.agent_cabinets c where n.owner_id is null and c.agent_id = n.last_user;
drop policy if exists team_client_notes_read on public.team_client_notes;
create policy team_client_notes_read on public.team_client_notes for select to authenticated
  using (public.is_manager() or owner_id = (select auth.uid()));

notify pgrst, 'reload schema';
