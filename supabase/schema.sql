-- 수업 참여 보드 (Supabase)
-- 화면 데이터(board_activities, board_items, board_likes, board_votes)는 활동이 끝나면 지워지고,
-- 실명 기록(board_logs)만 계속 남습니다.

-- ───────────── 테이블 ─────────────
create table if not exists board_teachers (email text primary key);
create table if not exists board_banned (word text primary key);

create table if not exists board_activities (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  mode text not null check (mode in ('wall', 'wordcloud', 'poll', 'qna')),
  prompt text not null,
  columns text[] not null default '{}',
  options text[] not null default '{}',
  word_limit int not null default 3,
  is_open boolean not null default true,
  reveal boolean not null default false,
  is_active boolean not null default true,
  ver bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists board_items (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references board_activities on delete cascade,
  body text not null,
  col text not null default '',
  author uuid not null,
  author_label text not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists board_items_activity on board_items (activity_id);

create table if not exists board_likes (
  item_id uuid not null references board_items on delete cascade,
  user_id uuid not null,
  primary key (item_id, user_id)
);

create table if not exists board_votes (
  activity_id uuid not null references board_activities on delete cascade,
  user_id uuid not null,
  choice int not null,
  label text not null,
  primary key (activity_id, user_id)
);

create table if not exists board_logs (
  id bigserial primary key,
  at timestamptz not null default now(),
  title text, mode text, prompt text,
  cls text, num text, name text, email text,
  kind text, content text
);
create index if not exists board_logs_at on board_logs (at);

alter table board_teachers enable row level security;
alter table board_banned enable row level security;
alter table board_activities enable row level security;
alter table board_items enable row level security;
alter table board_likes enable row level security;
alter table board_votes enable row level security;
alter table board_logs enable row level security;

-- ───────────── 도우미 ─────────────
create or replace function board_email() returns text
language sql stable set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function board_is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from board_teachers where lower(email) = board_email())
$$;

create or replace function board_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select board_email() like '%@sp.cnehs.kr' or board_is_teacher()
$$;

create or replace function board_require_member() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not board_is_member() then
    raise exception '학교 계정(@sp.cnehs.kr)으로 로그인해 주세요.';
  end if;
end $$;

create or replace function board_require_teacher() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not board_is_teacher() then
    raise exception '교사만 할 수 있어요.';
  end if;
end $$;

create or replace function board_clean(t text, maxlen int) returns text
language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(regexp_replace(replace(coalesce(t, ''), E'\r', ''), E'[ \t]+', ' ', 'g'), E'\n{3,}', E'\n\n', 'g')), maxlen)
$$;

create or replace function board_norm(t text) returns text
language sql immutable set search_path = public as $$
  select lower(regexp_replace(coalesce(t, ''), '\s', '', 'g'))
$$;

-- 계정 주소(0191s261 + 반 + 번호 2자리)에서 반, 번호를 뽑고 구글 이름을 붙임
create or replace function board_profile(out cls text, out num text, out name text, out email text, out label text)
language plpgsql stable security definer set search_path = public as $$
declare m text[];
begin
  email := board_email();
  name := coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() -> 'user_metadata' ->> 'name', '');
  m := regexp_match(email, '^0191s261(\d+)(\d{2})@sp\.cnehs\.kr$');
  if m is not null then
    cls := (m[1])::int::text;
    num := (m[2])::int::text;
  else
    cls := ''; num := '';
  end if;
  label := btrim(concat_ws(' ', case when cls <> '' then cls || '반' end, case when num <> '' then num || '번' end, nullif(name, '')));
  if label = '' then label := split_part(email, '@', 1); end if;
end $$;

create or replace function board_mode_label(m text) returns text
language sql immutable as $$
  select case m when 'wall' then '담벼락' when 'wordcloud' then '워드클라우드' when 'poll' then '투표' when 'qna' then '질문 받기' else m end
$$;

create or replace function board_log(a board_activities, p_kind text, p_content text) returns void
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  select * into p from board_profile();
  insert into board_logs (title, mode, prompt, cls, num, name, email, kind, content)
  values (a.title, board_mode_label(a.mode), a.prompt, p.cls, p.num, p.name, p.email, p_kind, p_content);
end $$;

-- 학생 요청이 지금 진행 중인 활동에 대한 것인지 확인
create or replace function board_active(p_sid uuid, p_allow_closed boolean) returns board_activities
language plpgsql stable security definer set search_path = public as $$
declare a board_activities;
begin
  select * into a from board_activities where is_active and updated_at > now() - interval '6 hours' limit 1;
  if not found then raise exception '진행 중인 활동이 없어요.'; end if;
  if a.id <> p_sid then raise exception '활동이 바뀌었어요. 잠시 후 다시 해 주세요.'; end if;
  if not a.is_open and not p_allow_closed then raise exception '제출이 마감되었어요.'; end if;
  return a;
end $$;

-- 화면들에 "바뀌었다"는 신호를 보냄 (실시간 구독 대상)
create or replace function board_bump(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update board_activities set ver = ver + 1, updated_at = now() where id = p_id
$$;

-- ───────────── 화면 데이터 ─────────────
create or replace function board_get_view(p_names boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a board_activities;
  uid uuid := auth.uid();
  is_t boolean;
  show_all boolean;
  with_names boolean;
  v jsonb;
begin
  perform board_require_member();
  is_t := board_is_teacher();
  with_names := coalesce(p_names, false) and is_t;
  select * into a from board_activities where is_active and updated_at > now() - interval '6 hours' limit 1;
  if not found then
    return jsonb_build_object('none', true, 'ver', 0);
  end if;
  show_all := is_t or a.reveal;
  v := jsonb_build_object('ver', a.ver, 'sid', a.id, 'title', a.title, 'mode', a.mode, 'prompt', a.prompt,
    'columns', to_jsonb(a.columns), 'options', to_jsonb(a.options), 'wordLimit', a.word_limit,
    'open', a.is_open, 'reveal', a.reveal);

  if a.mode = 'poll' then
    v := v || jsonb_build_object(
      'total', (select count(*) from board_votes x where x.activity_id = a.id),
      'participants', (select count(*) from board_votes x where x.activity_id = a.id),
      'myVote', (select x.choice from board_votes x where x.activity_id = a.id and x.user_id = uid));
    if show_all then
      v := v || jsonb_build_object('counts', (
        select coalesce(jsonb_agg((select count(*) from board_votes x where x.activity_id = a.id and x.choice = o.i - 1) order by o.i), '[]'::jsonb)
        from generate_subscripts(a.options, 1) o(i)));
    end if;
    if with_names then
      v := v || jsonb_build_object('names', (
        select coalesce(jsonb_agg(coalesce((select jsonb_agg(x.label order by x.label) from board_votes x where x.activity_id = a.id and x.choice = o.i - 1), '[]'::jsonb) order by o.i), '[]'::jsonb)
        from generate_subscripts(a.options, 1) o(i)));
    end if;
  else
    v := v || jsonb_build_object(
      'total', (select count(*) from board_items x where x.activity_id = a.id),
      'participants', (select count(distinct s.u) from (
          select x.author u from board_items x where x.activity_id = a.id
          union select l.user_id from board_likes l join board_items x on x.id = l.item_id where x.activity_id = a.id) s));
    if a.mode = 'wordcloud' then
      v := v || jsonb_build_object('mine', (
        select coalesce(jsonb_agg(x.body order by x.created_at), '[]'::jsonb) from board_items x where x.activity_id = a.id and x.author = uid));
      if show_all then
        v := v || jsonb_build_object('words', (
          select coalesce(jsonb_agg(w.j), '[]'::jsonb) from (
            select jsonb_build_object('text', mode() within group (order by x.body), 'count', count(*))
              || case when with_names then jsonb_build_object('names', jsonb_agg(x.author_label)) else '{}'::jsonb end as j
            from board_items x where x.activity_id = a.id group by board_norm(x.body)) w));
      end if;
    else
      v := v || jsonb_build_object('items', (
        select coalesce(jsonb_agg(jsonb_build_object(
            'id', x.id, 'text', x.body, 'col', x.col,
            'likes', (select count(*) from board_likes l where l.item_id = x.id),
            'liked', exists (select 1 from board_likes l where l.item_id = x.id and l.user_id = uid),
            'mine', x.author = uid, 'done', x.done,
            'ts', (extract(epoch from x.created_at) * 1000)::bigint)
          || case when with_names then jsonb_build_object('name', x.author_label) else '{}'::jsonb end
          order by x.created_at), '[]'::jsonb)
        from board_items x where x.activity_id = a.id));
    end if;
  end if;
  return v;
end $$;

create or replace function board_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p record;
begin
  select * into p from board_profile();
  return jsonb_build_object('label', p.label, 'email', p.email, 'member', board_is_member(), 'teacher', board_is_teacher());
end $$;

-- ───────────── 학생 동작 ─────────────
create or replace function board_submit(p_sid uuid, p_text text, p_col text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a board_activities;
  uid uuid := auth.uid();
  t text;
  c text := coalesce(p_col, '');
  mine int;
  lim int;
  p record;
begin
  perform board_require_member();
  perform pg_advisory_xact_lock(hashtext(uid::text));
  a := board_active(p_sid, false);
  if a.mode = 'poll' then raise exception '투표는 보기를 눌러 주세요.'; end if;
  t := board_clean(p_text, case when a.mode = 'wordcloud' then 20 else 200 end);
  if t = '' then raise exception '내용을 입력해 주세요.'; end if;
  if exists (select 1 from board_banned b where board_norm(b.word) <> '' and position(board_norm(b.word) in board_norm(t)) > 0) then
    raise exception '사용할 수 없는 표현이 들어 있어요.';
  end if;
  if (select count(*) from board_items x where x.activity_id = a.id) >= 400 then
    raise exception '이 활동은 글이 가득 찼어요.';
  end if;
  select count(*) into mine from board_items x where x.activity_id = a.id and x.author = uid;
  lim := case a.mode when 'wall' then 5 when 'qna' then 3 else a.word_limit end;
  if mine >= lim then
    raise exception '%', case a.mode when 'wall' then '글은 ' || lim || '개까지 쓸 수 있어요.'
      when 'qna' then '질문은 ' || lim || '개까지 할 수 있어요.' else '응답은 ' || lim || '개까지 낼 수 있어요.' end;
  end if;
  if a.mode = 'wordcloud' and exists (select 1 from board_items x where x.activity_id = a.id and x.author = uid and board_norm(x.body) = board_norm(t)) then
    raise exception '이미 낸 응답이에요.';
  end if;
  if a.mode = 'wall' and cardinality(a.columns) > 0 then
    if not (c = any (a.columns)) then c := a.columns[1]; end if;
  else
    c := '';
  end if;
  select * into p from board_profile();
  insert into board_items (activity_id, body, col, author, author_label) values (a.id, t, c, uid, p.label);
  perform board_log(a, case a.mode when 'wall' then '글' when 'qna' then '질문' else '응답' end,
    case when c <> '' then t || ' [' || c || ']' else t end);
  perform board_bump(a.id);
  return board_get_view(false);
end $$;

create or replace function board_like(p_sid uuid, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; it board_items; uid uuid := auth.uid();
begin
  perform board_require_member();
  a := board_active(p_sid, false);
  select * into it from board_items where id = p_item and activity_id = a.id;
  if not found then raise exception '이미 지워진 글이에요.'; end if;
  if it.author = uid then raise exception '내 글에는 공감할 수 없어요.'; end if;
  if exists (select 1 from board_likes where item_id = p_item and user_id = uid) then
    delete from board_likes where item_id = p_item and user_id = uid;
    perform board_log(a, '공감 취소', left(it.body, 40));
  else
    insert into board_likes (item_id, user_id) values (p_item, uid);
    perform board_log(a, '공감', left(it.body, 40));
  end if;
  perform board_bump(a.id);
  return board_get_view(false);
end $$;

create or replace function board_vote(p_sid uuid, p_choice int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; p record;
begin
  perform board_require_member();
  a := board_active(p_sid, false);
  if a.mode <> 'poll' then raise exception '투표 활동이 아니에요.'; end if;
  if p_choice is null or p_choice < 0 or p_choice >= cardinality(a.options) then raise exception '보기를 다시 골라 주세요.'; end if;
  select * into p from board_profile();
  insert into board_votes (activity_id, user_id, choice, label) values (a.id, auth.uid(), p_choice, p.label)
  on conflict (activity_id, user_id) do update set choice = excluded.choice, label = excluded.label;
  perform board_log(a, '투표', (p_choice + 1) || '. ' || a.options[p_choice + 1]);
  perform board_bump(a.id);
  return board_get_view(false);
end $$;

create or replace function board_delete_mine(p_sid uuid, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; it board_items;
begin
  perform board_require_member();
  a := board_active(p_sid, true);
  select * into it from board_items where id = p_item and activity_id = a.id and author = auth.uid();
  if not found then raise exception '내가 쓴 글만 지울 수 있어요.'; end if;
  delete from board_items where id = p_item;
  perform board_log(a, '삭제', it.body);
  perform board_bump(a.id);
  return board_get_view(false);
end $$;

-- ───────────── 교사 동작 ─────────────
create or replace function board_start(p_title text, p_mode text, p_prompt text, p_columns text, p_options text, p_word_limit int)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; cols text[]; opts text[]; extra text;
begin
  perform board_require_teacher();
  if p_mode not in ('wall', 'wordcloud', 'poll', 'qna') then p_mode := 'wall'; end if;
  if board_clean(p_prompt, 300) = '' then raise exception '질문을 입력해 주세요.'; end if;
  cols := case when p_mode = 'wall' then array(
    select x from (select board_clean(s, 20) x, n from unnest(string_to_array(coalesce(p_columns, ''), ',')) with ordinality u(s, n)) q
    where x <> '' order by n limit 6) else '{}' end;
  opts := case when p_mode = 'poll' then array(
    select x from (select board_clean(s, 60) x, n from unnest(string_to_array(coalesce(p_options, ''), E'\n')) with ordinality u(s, n)) q
    where x <> '' order by n limit 8) else '{}' end;
  if p_mode = 'poll' and cardinality(opts) < 2 then raise exception '투표 보기를 두 개 이상 입력해 주세요.'; end if;
  -- 이전 활동과 그 글은 모두 지움 (기록은 남음)
  delete from board_activities where true;
  insert into board_activities (title, mode, prompt, columns, options, word_limit, reveal)
  values (board_clean(p_title, 40), p_mode, board_clean(p_prompt, 300), cols, opts,
          case when p_mode = 'wordcloud' then least(5, greatest(1, coalesce(p_word_limit, 3))) else 0 end,
          p_mode in ('wall', 'qna'))
  returning * into a;
  extra := case when p_mode = 'poll' then array_to_string(opts, ' / ') else array_to_string(cols, ', ') end;
  perform board_log(a, '활동 시작', extra);
  return board_get_view(false);
end $$;

create or replace function board_set_flag(p_name text, p_value boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform board_require_teacher();
  if p_name = 'open' then
    update board_activities set is_open = p_value, ver = ver + 1, updated_at = now() where is_active;
  elsif p_name = 'reveal' then
    update board_activities set reveal = p_value, ver = ver + 1, updated_at = now() where is_active;
  else
    raise exception '알 수 없는 설정';
  end if;
  return board_get_view(false);
end $$;

create or replace function board_remove(p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher();
  delete from board_items where id = p_item returning activity_id into aid;
  if aid is not null then perform board_bump(aid); end if;
  return board_get_view(false);
end $$;

create or replace function board_toggle_done(p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher();
  update board_items set done = not done where id = p_item returning activity_id into aid;
  if aid is not null then perform board_bump(aid); end if;
  return board_get_view(false);
end $$;

create or replace function board_clear() returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher();
  select id into aid from board_activities where is_active limit 1;
  if aid is not null then
    delete from board_items where activity_id = aid;
    delete from board_votes where activity_id = aid;
    perform board_bump(aid);
  end if;
  return board_get_view(false);
end $$;

create or replace function board_end() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform board_require_teacher();
  delete from board_activities where true;
  return jsonb_build_object('none', true, 'ver', 0);
end $$;

-- 6시간 넘게 움직임이 없는 활동 정리 (pg_cron이 있으면 매시간 자동 실행)
create or replace function board_purge() returns void
language sql security definer set search_path = public as $$
  delete from board_activities where updated_at < now() - interval '6 hours'
$$;

-- ───────────── 권한 ─────────────
-- 기본적으로 모든 함수 실행 권한을 막고, 화면에서 부르는 함수만 로그인한 사용자에게 열어 줌
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'board\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  board_get_view(boolean), board_me(),
  board_submit(uuid, text, text), board_like(uuid, uuid), board_vote(uuid, int), board_delete_mine(uuid, uuid),
  board_start(text, text, text, text, text, int), board_set_flag(text, boolean), board_remove(uuid),
  board_toggle_done(uuid), board_clear(), board_end(),
  board_is_member(), board_is_teacher(), board_email()
to authenticated;

-- 활동 표(신호용)는 학교 계정만 읽기, 기록은 교사만 읽기
drop policy if exists board_activities_read on board_activities;
create policy board_activities_read on board_activities for select to authenticated using (board_is_member());
drop policy if exists board_logs_read on board_logs;
create policy board_logs_read on board_logs for select to authenticated using (board_is_teacher());
grant select on board_activities, board_logs to authenticated;
revoke all on board_items, board_likes, board_votes, board_teachers, board_banned from anon, authenticated;
revoke all on board_activities, board_logs from anon;
revoke insert, update, delete, truncate, references, trigger on board_activities, board_logs from authenticated;

-- 실시간: 활동 표가 바뀌면 화면들이 새로 불러옴
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'board_activities') then
    alter publication supabase_realtime add table board_activities;
  end if;
end $$;

-- 매시간 오래된 활동 정리
create extension if not exists pg_cron;
select cron.schedule('board-purge', '17 * * * *', 'select public.board_purge()');

-- 교사 계정 등록 (본인 학교 계정으로 바꿔서 실행)
-- insert into board_teachers (email) values ('선생님계정@sp.cnehs.kr');
