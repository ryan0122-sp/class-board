/* 수업 참여 보드 공통 코드: Supabase 연결, 학생 정보, 교사 비밀번호, 실시간 갱신, 결과 그리기 */
const SUPABASE_URL = 'https://xssabzyxyezbgrcvqjjm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DT_FauBa6la7S6RelHfuuA_dGoWuMeE';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(error.message);
  return data;
}

/* 이 기기에만 저장되는 값 */
function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key));
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { return null; }
}

/* 기기마다 하나씩 만드는 ID: 내 글 표시, 1인당 글 수 제한에 씀 */
function deviceId() {
  let d = store('cb_device');
  if (!d) {
    d = (crypto.randomUUID && crypto.randomUUID()) || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
    store('cb_device', d);
  }
  return d;
}

/* 학생 정보(반, 번호, 이름) 입력 */
function askMe(current) {
  return new Promise(function (resolve) {
    const box = document.createElement('div');
    box.className = 'gate overlay';
    let opts = '';
    for (let i = 1; i <= 15; i++) opts += '<option value="' + i + '"' + (current && current.cls === i ? ' selected' : '') + '>' + i + '반</option>';
    box.innerHTML = '<form class="panel" id="meForm">'
      + '<h1>수업 참여 보드</h1>'
      + '<p class="muted small">반, 번호, 이름을 정확히 입력해 주세요.<br>화면에는 익명으로 보이고, 이름은 선생님 기록에만 남아요.</p>'
      + '<div class="row" style="justify-content:center">'
      + '<select id="meCls" class="field" style="width:auto">' + opts + '</select>'
      + '<input id="meNum" class="field" type="number" min="1" max="50" inputmode="numeric" placeholder="번호" style="width:90px" value="' + (current ? current.num : '') + '">'
      + '</div>'
      + '<input id="meName" class="field" maxlength="10" placeholder="이름" style="margin-top:8px" value="' + (current ? esc(current.name) : '') + '">'
      + '<button class="btn primary" style="width:100%;margin-top:12px">들어가기</button>'
      + '</form>';
    document.body.appendChild(box);
    box.querySelector('form').onsubmit = function (e) {
      e.preventDefault();
      const me = {
        cls: Number(document.getElementById('meCls').value),
        num: Number(document.getElementById('meNum').value),
        name: document.getElementById('meName').value.trim()
      };
      if (!(me.num >= 1 && me.num <= 50)) { toast('번호를 확인해 주세요.'); return; }
      if (me.name.length < 2) { toast('이름을 입력해 주세요.'); return; }
      store('cb_me', me);
      box.remove();
      resolve(me);
    };
  });
}

function meLabel(me) { return me.cls + '반 ' + me.num + '번 ' + me.name; }

/* 교사 비밀번호: 한 번 맞히면 이 기기에 기억 */
async function requirePin() {
  const saved = store('cb_pin');
  if (saved) {
    try { if (await rpc('board_check_pin', { p_pin: saved })) return saved; } catch (e) { toast(e); }
    store('cb_pin', null);
  }
  return new Promise(function (resolve) {
    const box = document.createElement('div');
    box.className = 'gate overlay';
    box.innerHTML = '<form class="panel">'
      + '<h1>교사 화면</h1><p class="muted small">교사 비밀번호를 입력해 주세요.</p>'
      + '<input id="pin" class="field" type="password" autocomplete="current-password" placeholder="비밀번호">'
      + '<button class="btn primary" style="width:100%;margin-top:12px">들어가기</button></form>';
    document.body.appendChild(box);
    box.querySelector('form').onsubmit = async function (e) {
      e.preventDefault();
      const pin = document.getElementById('pin').value;
      try {
        if (await rpc('board_check_pin', { p_pin: pin })) { store('cb_pin', pin); box.remove(); resolve(pin); }
        else toast('비밀번호가 맞지 않아요.');
      } catch (err) { toast(err); }
    };
    document.getElementById('pin').focus();
  });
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

  /* 스크롤 연출: 처음 보는 카드만 아래에서 떠오르게, 이미 본 카드는 그대로 */
  const SEEN = new Set();
  let revealer = null;
  function reveal(root) {
    const els = root.querySelectorAll('.rv');
    if (!('IntersectionObserver' in window)) { els.forEach(function (e) { e.classList.add('in'); }); return; }
    revealer = revealer || new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        SEEN.add(e.target.dataset.key);
        revealer.unobserve(e.target);
      });
    }, { threshold: 0.1, rootMargin: '0px 0px -30px 0px' });
    els.forEach(function (el) {
      if (SEEN.has(el.dataset.key)) el.classList.add('in'); else revealer.observe(el);
    });
  }

  const MODE_NAME = { wall: '담벼락', wordcloud: '워드클라우드', poll: '투표', qna: '질문 받기' };
  const PALETTE = ['#0071e3', '#1d1d1f', '#bf4800', '#6e6e73', '#8944ab', '#008009', '#d70015', '#0071a4'];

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
      return '<div class="card rv' + (it.mine ? ' mine' : '') + '" data-key="' + it.id + '"><div class="text"' + (ctx.big ? ' style="font-size:20px"' : '') + '>'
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
    reveal(el);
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
      return '<div class="q rv' + (it.done ? ' done' : '') + '" data-key="' + it.id + '"><button class="vote' + (it.liked ? ' on' : '') + '" '
        + (canLike ? 'data-like="' + it.id + '"' : 'disabled') + '>▲<br>' + it.likes + '</button>'
        + '<div class="body"><div class="text" style="white-space:pre-wrap;word-break:break-word;' + (ctx.big ? 'font-size:22px;' : '') + '">' + esc(it.text) + '</div>'
        + '<div class="row small" style="margin-top:6px">' + extra + '</div></div></div>';
    }).join('') + '</div>';
    bindItemActions(el, ctx);
    reveal(el);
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
      return '<span class="rv" data-key="w:' + esc(w.text) + '" style="font-size:' + size + 'px;color:' + color + '" title="' + esc(title) + '">' + esc(w.text) + '</span>';
    }).join('') + '</div>';
    reveal(el);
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
      return '<' + tagName + ' class="opt rv' + (v.myVote === i ? ' mine' : '') + '" data-key="' + v.sid + ':' + i + '" data-opt="' + i + '"' + (ctx.big ? ' style="font-size:24px;padding:20px 22px"' : '') + '>'
        + (n != null ? '<div class="bar" style="width:' + pct + '%"></div>' : '')
        + '<div class="lbl"><span>' + (i + 1) + '. ' + esc(o) + (v.myVote === i ? ' <span class="tag">내 선택</span>' : '') + '</span>'
        + (n != null ? '<b>' + pct + '% <span class="small muted">(' + n + ')</span></b>' : '') + '</div>' + names + '</' + tagName + '>';
    }).join('') + '</div>'
      + (v.counts ? '' : '<p class="muted small" style="text-align:center">' + (v.total || 0) + '명 투표했어요. 결과는 선생님이 공개하면 보여요.</p>');
    if (ctx.role === 'student') {
      el.querySelectorAll('[data-opt]').forEach(function (b) { b.onclick = function () { ctx.onVote(Number(b.dataset.opt)); }; });
    }
    reveal(el);
  }

  function renderResults(el, v, ctx) {
    ({ wall: renderWall, wordcloud: renderCloud, poll: renderPoll, qna: renderQna }[v.mode] || renderWall)(el, v, ctx);
  }
