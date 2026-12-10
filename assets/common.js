/* 수업 참여 보드 공통 코드: Supabase 연결, 로그인, 실시간 갱신, 결과 그리기 */
const SUPABASE_URL = 'https://xssabzyxyezbgrcvqjjm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DT_FauBa6la7S6RelHfuuA_dGoWuMeE';
const SCHOOL_DOMAIN = 'sp.cnehs.kr';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
});

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(error.message);
  return data;
}

/* 로그인 확인. 학교 계정이 아니면 로그인 화면을 보여 줌 */
async function requireLogin(opts) {
  opts = opts || {};
  const { data } = await sb.auth.getSession();
  if (!data.session) return showGate();
  let me;
  try { me = await rpc('board_me'); } catch (e) { return showGate(e.message); }
  if (!me.member) return showGate('학교 계정(@' + SCHOOL_DOMAIN + ')으로 로그인해 주세요. 지금 계정: ' + me.email, true);
  if (opts.teacher && !me.teacher) return showGate('교사로 등록된 계정만 들어올 수 있어요. 지금 계정: ' + me.email, true);
  document.querySelectorAll('[data-account]').forEach(function (el) {
    el.innerHTML = esc(me.email) + ' <button type="button">로그아웃</button>';
    el.querySelector('button').onclick = logout;
  });
  return me;
}

function showGate(msg, signedIn) {
  document.body.innerHTML = '<div class="gate"><div class="panel">'
    + '<h1>수업 참여 보드</h1>'
    + '<p class="muted small">학교 구글 계정(@' + SCHOOL_DOMAIN + ')으로 로그인해 주세요.</p>'
    + (msg ? '<p class="small" style="color:var(--warn)">' + esc(msg) + '</p>' : '')
    + '<button class="gbtn" id="login"><svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>'
    + (signedIn ? '다른 계정으로 로그인' : '구글 계정으로 로그인') + '</button>'
    + '</div></div>';
  document.getElementById('login').onclick = async function () {
    if (signedIn) await sb.auth.signOut();
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: location.origin + location.pathname,
        queryParams: { hd: SCHOOL_DOMAIN, prompt: 'select_account' }
      }
    });
    if (error) toast(error.message);
  };
  return null;
}

async function logout() {
  await sb.auth.signOut();
  location.reload();
}

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  let toastTimer;
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = (msg && msg.message) ? msg.message.replace(/^Error:\s*/, '') : String(msg);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }


  /**
   * 실시간 갱신: 활동 표가 바뀌었다는 신호가 오면 화면 데이터를 다시 불러옴.
   * 신호가 끊겨도 15초마다 한 번씩 확인함.
   */
  function Live(fetcher, render) {
    let last = '', timer = null, busy = false, again = false;
    function apply(d) {
      if (!d) return;
      const s = JSON.stringify(d);
      if (s === last) return;
      last = s;
      render(d);
    }
    async function load() {
      if (busy) { again = true; return; }
      busy = true;
      try { apply(await fetcher()); } catch (e) { console.warn(e); }
      finally { busy = false; if (again) { again = false; load(); } }
    }
    function soon() {
      clearTimeout(timer);
      timer = setTimeout(load, 150 + Math.random() * 450);
    }
    sb.channel('board-signal')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'board_activities' }, soon)
      .subscribe();
    setInterval(function () { if (!document.hidden) load(); }, 15000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
    load();
    return { apply: apply, refresh: function () { last = ''; load(); } };
  }

  const MODE_NAME = { wall: '담벼락', wordcloud: '워드클라우드', poll: '투표', qna: '질문 받기' };
  const PALETTE = ['#2f6f5e', '#c0622f', '#3b5ba5', '#8a4f9e', '#b3862a', '#2a8a9a', '#a33d55', '#556b2f'];

  function timeAgo(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    return Math.floor(s / 3600) + '시간 전';
  }

  /* ── 담벼락 ── ctx: {role, big, onLike, onDelete, onRemove} */
  function renderWall(el, v, ctx) {
    const items = (v.items || []).slice().sort(function (a, b) { return b.ts - a.ts; });
    if (!items.length) { el.innerHTML = '<div class="empty">아직 올라온 글이 없어요.</div>'; return; }
    const card = function (it) {
      const canLike = ctx.role === 'student' && !it.mine;
      let foot = '<button class="like' + (it.liked ? ' on' : '') + '" ' + (canLike ? 'data-like="' + it.id + '"' : 'disabled') + '>'
        + (it.liked ? '♥' : '♡') + ' ' + it.likes + '</button><span class="grow"></span>';
      if (it.name) foot += '<span class="who">' + esc(it.name) + '</span>';
      if (ctx.role === 'student' && it.mine) foot += '<span class="small">내 글</span><button class="btn ghost small danger" data-del="' + it.id + '">지우기</button>';
      if (ctx.role === 'teacher') foot += '<button class="btn ghost small danger" data-rm="' + it.id + '">삭제</button>';
      return '<div class="card' + (it.mine ? ' mine' : '') + '"><div class="text"' + (ctx.big ? ' style="font-size:20px"' : '') + '>'
        + esc(it.text) + '</div><div class="foot">' + foot + '</div></div>';
    };
    if (v.columns && v.columns.length) {
      el.innerHTML = '<div class="wall-cols">' + v.columns.map(function (c) {
        const list = items.filter(function (it) { return it.col === c; });
        return '<div class="wall-col"><h3>' + esc(c) + ' <span class="small muted">' + list.length + '</span></h3>' + list.map(card).join('') + '</div>';
      }).join('') + '</div>';
    } else {
      el.innerHTML = '<div class="wall">' + items.map(card).join('') + '</div>';
    }
    bindItemActions(el, ctx);
  }

  /* ── 질문 받기 ── */
  function renderQna(el, v, ctx) {
    const items = (v.items || []).slice().sort(function (a, b) {
      return (a.done - b.done) || (b.likes - a.likes) || (a.ts - b.ts);
    });
    if (!items.length) { el.innerHTML = '<div class="empty">아직 질문이 없어요.</div>'; return; }
    el.innerHTML = '<div class="qna">' + items.map(function (it) {
      const canLike = ctx.role === 'student' && !it.mine && !it.done;
      let extra = '';
      if (it.name) extra += '<span class="who">' + esc(it.name) + '</span> ';
      if (it.done) extra += '<span class="tag">답변 완료</span> ';
      if (ctx.role === 'student' && it.mine) extra += '<span class="small muted">내 질문</span> <button class="btn ghost small danger" data-del="' + it.id + '">지우기</button>';
      if (ctx.role === 'teacher') extra += '<button class="btn small" data-done="' + it.id + '">' + (it.done ? '되돌리기' : '답변 완료') + '</button> '
        + '<button class="btn ghost small danger" data-rm="' + it.id + '">삭제</button>';
      return '<div class="q' + (it.done ? ' done' : '') + '"><button class="vote' + (it.liked ? ' on' : '') + '" '
        + (canLike ? 'data-like="' + it.id + '"' : 'disabled') + '>▲<br>' + it.likes + '</button>'
        + '<div class="body"><div class="text" style="white-space:pre-wrap;word-break:break-word;' + (ctx.big ? 'font-size:22px;' : '') + '">' + esc(it.text) + '</div>'
        + '<div class="row small" style="margin-top:6px">' + extra + '</div></div></div>';
    }).join('') + '</div>';
    bindItemActions(el, ctx);
  }

  function bindItemActions(el, ctx) {
    el.querySelectorAll('[data-like]').forEach(function (b) { b.onclick = function () { ctx.onLike && ctx.onLike(b.dataset.like); }; });
    el.querySelectorAll('[data-del]').forEach(function (b) { b.onclick = function () { if (confirm('이 글을 지울까요?')) ctx.onDelete(b.dataset.del); }; });
    el.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { if (confirm('이 글을 화면에서 지울까요?')) ctx.onRemove(b.dataset.rm); }; });
    el.querySelectorAll('[data-done]').forEach(function (b) { b.onclick = function () { ctx.onDone(b.dataset.done); }; });
  }

  /* ── 워드클라우드 ── 큰 단어가 가운데 오도록 배치 */
  function renderCloud(el, v, ctx) {
    if (!v.words) {
      el.innerHTML = '<div class="empty" style="font-size:' + (ctx.big ? 28 : 16) + 'px">응답 ' + (v.total || 0) + '개가 모였어요.<br><span class="small">선생님이 결과를 공개하면 보여요.</span></div>';
      return;
    }
    const words = v.words.slice().sort(function (a, b) { return b.count - a.count || a.text.localeCompare(b.text); }).slice(0, 80);
    if (!words.length) { el.innerHTML = '<div class="empty">아직 응답이 없어요.</div>'; return; }
    const max = words[0].count, min = words[words.length - 1].count;
    const lo = ctx.big ? 22 : 15, hi = ctx.big ? 110 : 56;
    const arranged = [];
    words.forEach(function (w, i) { if (i % 2) arranged.push(w); else arranged.unshift(w); });
    el.innerHTML = '<div class="cloud">' + arranged.map(function (w) {
      const r = max === min ? 1 : Math.sqrt((w.count - min) / (max - min));
      const size = Math.round(lo + (hi - lo) * r);
      const color = PALETTE[hash(w.text) % PALETTE.length];
      const title = w.count + '명' + (w.names ? ': ' + w.names.join(', ') : '');
      return '<span style="font-size:' + size + 'px;color:' + color + '" title="' + esc(title) + '">' + esc(w.text) + '</span>';
    }).join('') + '</div>';
  }

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

  /* ── 투표 ── */
  function renderPoll(el, v, ctx) {
    const total = v.counts ? v.counts.reduce(function (a, b) { return a + b; }, 0) : 0;
    el.innerHTML = '<div class="poll">' + v.options.map(function (o, i) {
      const n = v.counts ? v.counts[i] : null;
      const pct = n != null && total ? Math.round(n * 100 / total) : 0;
      const tagName = ctx.role === 'student' ? 'button' : 'div';
      const names = v.names && v.names[i] && v.names[i].length ? '<div class="names">' + esc(v.names[i].join(', ')) + '</div>' : '';
      return '<' + tagName + ' class="opt' + (v.myVote === i ? ' mine' : '') + '" data-opt="' + i + '"' + (ctx.big ? ' style="font-size:24px;padding:20px 22px"' : '') + '>'
        + (n != null ? '<div class="bar" style="width:' + pct + '%"></div>' : '')
        + '<div class="lbl"><span>' + (i + 1) + '. ' + esc(o) + (v.myVote === i ? ' <span class="tag">내 선택</span>' : '') + '</span>'
        + (n != null ? '<b>' + pct + '% <span class="small muted">(' + n + ')</span></b>' : '') + '</div>' + names + '</' + tagName + '>';
    }).join('') + '</div>'
      + (v.counts ? '' : '<p class="muted small" style="text-align:center">' + (v.total || 0) + '명 투표했어요. 결과는 선생님이 공개하면 보여요.</p>');
    if (ctx.role === 'student') {
      el.querySelectorAll('[data-opt]').forEach(function (b) { b.onclick = function () { ctx.onVote(Number(b.dataset.opt)); }; });
    }
  }

  function renderResults(el, v, ctx) {
    ({ wall: renderWall, wordcloud: renderCloud, poll: renderPoll, qna: renderQna }[v.mode] || renderWall)(el, v, ctx);
  }
