-- 구글 로그인 없이: 학생은 반, 번호, 이름 입력 + 기기 ID, 교사는 비밀번호

-- 이전 버전(구글 로그인용) 함수 정리
drop function if exists board_get_view(boolean);
drop function if exists board_me();
drop function if exists board_submit(uuid, text, text);
drop function if exists board_like(uuid, uuid);
drop function if exists board_vote(uuid, int);
drop function if exists board_delete_mine(uuid, uuid);
drop function if exists board_start(text, text, text, text, text, int);
drop function if exists board_set_flag(text, boolean);
drop function if exists board_remove(uuid);
drop function if exists board_toggle_done(uuid);
drop function if exists board_clear();
drop function if exists board_end();
drop function if exists board_log(board_activities, text, text);
drop function if exists board_profile();
drop function if exists board_require_member();
drop function if exists board_require_teacher();
drop policy if exists board_logs_read on board_logs;

alter table board_logs add column if not exists device text;

create table if not exists board_settings (key text primary key, value text not null);
create table if not exists board_pin_fails (at timestamptz not null default now());
alter table board_settings enable row level security;
alter table board_pin_fails enable row level security;

-- 교사 비밀번호 확인 (10분에 20번 넘게 틀리면 잠시 잠금)
create or replace function board_is_teacher(p_pin text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  if p_pin is null or p_pin = '' then return false; end if;
  if (select count(*) from board_pin_fails where at > now() - interval '10 minutes') > 20 then
    raise exception '비밀번호를 너무 많이 틀렸어요. 10분 뒤에 다시 해 주세요.';
  end if;
  select value into h from board_settings where key = 'teacher_pin';
  if h is not null and crypt(p_pin, h) = h then return true; end if;
  insert into board_pin_fails default values;
  delete from board_pin_fails where at < now() - interval '1 day';
  return false;
end $$;

create or replace function board_require_teacher(p_pin text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not board_is_teacher(p_pin) then raise exception '교사 비밀번호가 맞지 않아요.'; end if;
end $$;

-- 학생이 입력한 반, 번호, 이름 확인
create or replace function board_who(p_cls int, p_num int, p_name text, out cls text, out num text, out name text, out label text)
language plpgsql immutable set search_path = public as $$
begin
  if p_cls is null or p_cls < 1 or p_cls > 20 or p_num is null or p_num < 1 or p_num > 50 then
    raise exception '반과 번호를 확인해 주세요.';
  end if;
  name := board_clean(p_name, 10);
  if char_length(name) < 2 then raise exception '이름을 입력해 주세요.'; end if;
  cls := p_cls::text;
  num := p_num::text;
  label := cls || '반 ' || num || '번 ' || name;
end $$;

create or replace function board_log(a board_activities, p_cls text, p_num text, p_name text, p_device uuid, p_kind text, p_content text)
returns void
language sql security definer set search_path = public as $$
  insert into board_logs (title, mode, prompt, cls, num, name, device, kind, content)
  values (a.title, board_mode_label(a.mode), a.prompt, p_cls, p_num, p_name, left(coalesce(p_device::text, ''), 8), p_kind, p_content)
$$;

-- ───────────── 화면 데이터 ─────────────
-- p_device: 학생 기기 ID (내 글 표시용), p_pin: 교사 비밀번호 (있으면 결과 공개 전에도 보임)
create or replace function board_get_view(p_device uuid default null, p_pin text default null, p_names boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a board_activities;
  uid uuid := p_device;
  is_t boolean := false;
  show_all boolean;
  with_names boolean;
  v jsonb;
begin
  if p_pin is not null and p_pin <> '' then
    perform board_require_teacher(p_pin);
    is_t := true;
  end if;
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

-- ───────────── 학생 동작 ─────────────
create or replace function board_submit(p_sid uuid, p_device uuid, p_cls int, p_num int, p_name text, p_text text, p_col text default '')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a board_activities;
  w record;
  t text;
  c text := coalesce(p_col, '');
  mine int;
  lim int;
begin
  if p_device is null then raise exception '화면을 새로 고쳐 주세요.'; end if;
  select * into w from board_who(p_cls, p_num, p_name);
  perform pg_advisory_xact_lock(hashtext(p_device::text));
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
  select count(*) into mine from board_items x where x.activity_id = a.id and x.author = p_device;
  lim := case a.mode when 'wall' then 5 when 'qna' then 3 else a.word_limit end;
  if mine >= lim then
    raise exception '%', case a.mode when 'wall' then '글은 ' || lim || '개까지 쓸 수 있어요.'
      when 'qna' then '질문은 ' || lim || '개까지 할 수 있어요.' else '응답은 ' || lim || '개까지 낼 수 있어요.' end;
  end if;
  if a.mode = 'wordcloud' and exists (select 1 from board_items x where x.activity_id = a.id and x.author = p_device and board_norm(x.body) = board_norm(t)) then
    raise exception '이미 낸 응답이에요.';
  end if;
  if a.mode = 'wall' and cardinality(a.columns) > 0 then
    if not (c = any (a.columns)) then c := a.columns[1]; end if;
  else
    c := '';
  end if;
  insert into board_items (activity_id, body, col, author, author_label) values (a.id, t, c, p_device, w.label);
  perform board_log(a, w.cls, w.num, w.name, p_device, case a.mode when 'wall' then '글' when 'qna' then '질문' else '응답' end,
    case when c <> '' then t || ' [' || c || ']' else t end);
  perform board_bump(a.id);
  return board_get_view(p_device);
end $$;

create or replace function board_like(p_sid uuid, p_device uuid, p_cls int, p_num int, p_name text, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; it board_items; w record;
begin
  if p_device is null then raise exception '화면을 새로 고쳐 주세요.'; end if;
  select * into w from board_who(p_cls, p_num, p_name);
  a := board_active(p_sid, false);
  select * into it from board_items where id = p_item and activity_id = a.id;
  if not found then raise exception '이미 지워진 글이에요.'; end if;
  if it.author = p_device then raise exception '내 글에는 공감할 수 없어요.'; end if;
  if exists (select 1 from board_likes where item_id = p_item and user_id = p_device) then
    delete from board_likes where item_id = p_item and user_id = p_device;
    perform board_log(a, w.cls, w.num, w.name, p_device, '공감 취소', left(it.body, 40));
  else
    insert into board_likes (item_id, user_id) values (p_item, p_device);
    perform board_log(a, w.cls, w.num, w.name, p_device, '공감', left(it.body, 40));
  end if;
  perform board_bump(a.id);
  return board_get_view(p_device);
end $$;

create or replace function board_vote(p_sid uuid, p_device uuid, p_cls int, p_num int, p_name text, p_choice int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; w record;
begin
  if p_device is null then raise exception '화면을 새로 고쳐 주세요.'; end if;
  select * into w from board_who(p_cls, p_num, p_name);
  a := board_active(p_sid, false);
  if a.mode <> 'poll' then raise exception '투표 활동이 아니에요.'; end if;
  if p_choice is null or p_choice < 0 or p_choice >= cardinality(a.options) then raise exception '보기를 다시 골라 주세요.'; end if;
  insert into board_votes (activity_id, user_id, choice, label) values (a.id, p_device, p_choice, w.label)
  on conflict (activity_id, user_id) do update set choice = excluded.choice, label = excluded.label;
  perform board_log(a, w.cls, w.num, w.name, p_device, '투표', (p_choice + 1) || '. ' || a.options[p_choice + 1]);
  perform board_bump(a.id);
  return board_get_view(p_device);
end $$;

create or replace function board_delete_mine(p_sid uuid, p_device uuid, p_cls int, p_num int, p_name text, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; it board_items; w record;
begin
  select * into w from board_who(p_cls, p_num, p_name);
  a := board_active(p_sid, true);
  select * into it from board_items where id = p_item and activity_id = a.id and author = p_device;
  if not found then raise exception '내가 쓴 글만 지울 수 있어요.'; end if;
  delete from board_items where id = p_item;
  perform board_log(a, w.cls, w.num, w.name, p_device, '삭제', it.body);
  perform board_bump(a.id);
  return board_get_view(p_device);
end $$;

-- ───────────── 교사 동작 ─────────────
create or replace function board_check_pin(p_pin text) returns boolean
language sql security definer set search_path = public as $$
  select board_is_teacher(p_pin)
$$;

create or replace function board_change_pin(p_pin text, p_new text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform board_require_teacher(p_pin);
  if char_length(coalesce(p_new, '')) < 6 then raise exception '새 비밀번호는 6자 이상으로 해 주세요.'; end if;
  update board_settings set value = crypt(p_new, gen_salt('bf')) where key = 'teacher_pin';
  return true;
end $$;

create or replace function board_start(p_pin text, p_title text, p_mode text, p_prompt text, p_columns text, p_options text, p_word_limit int)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare a board_activities; cols text[]; opts text[]; extra text;
begin
  perform board_require_teacher(p_pin);
  if p_mode not in ('wall', 'wordcloud', 'poll', 'qna') then p_mode := 'wall'; end if;
  if board_clean(p_prompt, 300) = '' then raise exception '질문을 입력해 주세요.'; end if;
  cols := case when p_mode = 'wall' then array(
    select x from (select board_clean(s, 20) x, n from unnest(string_to_array(coalesce(p_columns, ''), ',')) with ordinality u(s, n)) q
    where x <> '' order by n limit 6) else '{}' end;
  opts := case when p_mode = 'poll' then array(
    select x from (select board_clean(s, 60) x, n from unnest(string_to_array(coalesce(p_options, ''), E'\n')) with ordinality u(s, n)) q
    where x <> '' order by n limit 8) else '{}' end;
  if p_mode = 'poll' and cardinality(opts) < 2 then raise exception '투표 보기를 두 개 이상 입력해 주세요.'; end if;
  delete from board_activities where true;
  insert into board_activities (title, mode, prompt, columns, options, word_limit, reveal)
  values (board_clean(p_title, 40), p_mode, board_clean(p_prompt, 300), cols, opts,
          case when p_mode = 'wordcloud' then least(5, greatest(1, coalesce(p_word_limit, 3))) else 0 end,
          p_mode in ('wall', 'qna'))
  returning * into a;
  extra := case when p_mode = 'poll' then array_to_string(opts, ' / ') else array_to_string(cols, ', ') end;
  perform board_log(a, '', '', '교사', null, '활동 시작', extra);
  return board_get_view(null, p_pin);
end $$;

create or replace function board_set_flag(p_pin text, p_name text, p_value boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform board_require_teacher(p_pin);
  if p_name = 'open' then
    update board_activities set is_open = p_value, ver = ver + 1, updated_at = now() where is_active;
  elsif p_name = 'reveal' then
    update board_activities set reveal = p_value, ver = ver + 1, updated_at = now() where is_active;
  else
    raise exception '알 수 없는 설정';
  end if;
  return board_get_view(null, p_pin);
end $$;

create or replace function board_remove(p_pin text, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher(p_pin);
  delete from board_items where id = p_item returning activity_id into aid;
  if aid is not null then perform board_bump(aid); end if;
  return board_get_view(null, p_pin);
end $$;

create or replace function board_toggle_done(p_pin text, p_item uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher(p_pin);
  update board_items set done = not done where id = p_item returning activity_id into aid;
  if aid is not null then perform board_bump(aid); end if;
  return board_get_view(null, p_pin);
end $$;

create or replace function board_clear(p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  perform board_require_teacher(p_pin);
  select id into aid from board_activities where is_active limit 1;
  if aid is not null then
    delete from board_items where activity_id = aid;
    delete from board_votes where activity_id = aid;
    perform board_bump(aid);
  end if;
  return board_get_view(null, p_pin);
end $$;

create or replace function board_end(p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform board_require_teacher(p_pin);
  delete from board_activities where true;
  return jsonb_build_object('none', true, 'ver', 0);
end $$;

create or replace function board_export_logs(p_pin text, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform board_require_teacher(p_pin);
  return (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
          from (select * from board_logs where at >= p_from and at < p_to order by id limit 20000) l);
end $$;

-- ───────────── 권한 ─────────────
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'board\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function
  board_get_view(uuid, text, boolean),
  board_submit(uuid, uuid, int, int, text, text, text), board_like(uuid, uuid, int, int, text, uuid),
  board_vote(uuid, uuid, int, int, text, int), board_delete_mine(uuid, uuid, int, int, text, uuid),
  board_check_pin(text), board_change_pin(text, text),
  board_start(text, text, text, text, text, text, int), board_set_flag(text, text, boolean),
  board_remove(text, uuid), board_toggle_done(text, uuid), board_clear(text), board_end(text),
  board_export_logs(text, timestamptz, timestamptz)
to anon, authenticated;

-- 실시간 신호용 활동 표는 누구나 읽기 (질문 내용만 들어 있음), 기록 표는 함수로만
drop policy if exists board_activities_read on board_activities;
create policy board_activities_read on board_activities for select to anon, authenticated using (true);
grant select on board_activities to anon, authenticated;
revoke all on board_logs, board_settings, board_pin_fails from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on board_activities from anon, authenticated;
