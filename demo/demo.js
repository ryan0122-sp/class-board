/* 체험판: 서버 대신 이 페이지 안에서 상태를 흉내 냄 (저장되지 않음) */
const ME = 'me';
const MY_LABEL = '1반 15번 체험학생';
const S = { act: null, items: [], votes: new Map(), seq: 1 };
let showNames = false, view = 'student', simTimer = null;

const PEOPLE = ['3반 1번 김하늘', '3반 2번 박도윤', '3반 4번 이서연', '3반 7번 최민준', '3반 9번 정하은', '3반 11번 강지호',
  '3반 13번 윤서아', '3반 16번 임도현', '3반 18번 한지우', '3반 21번 오시우', '3반 23번 서예린', '3반 25번 신유찬'];
const SAMPLE = {
  wall: { prompt: '오늘 지문의 주장에 대해 어떻게 생각하나요?', columns: '동의해요, 동의하지 않아요',
    texts: [['멀리 사는 할머니와 매일 영상통화를 해요. 기술 덕분에 더 가까워졌어요.', 0], ['SNS 때문에 얼굴 보고 이야기하는 시간이 줄었어요.', 1],
      ['예시가 한쪽에 치우쳐 있는 것 같아요.', 1], ['외국 친구와 쉽게 소통할 수 있게 된 건 분명한 장점이에요.', 0],
      ['연결은 늘었지만 깊이는 줄었다고 생각해요.', 1], ['온라인 모둠 활동 덕분에 수행평가가 더 수월했어요.', 0]] },
  wordcloud: { prompt: '"우정" 하면 떠오르는 단어는?', words: ['믿음', '추억', '믿음', '웃음', '배려', '믿음', '응원', '추억', '용기', '함께', '웃음', '믿음', '편지', '추억'] },
  poll: { prompt: '빈칸에 들어갈 말로 가장 알맞은 것은?', options: 'however\ntherefore\nfor example\nin contrast', weights: [1, 5, 1, 2] },
  qna: { prompt: '오늘 수업에서 궁금한 점을 남겨 주세요', texts: ['관계대명사 what이랑 that 차이가 헷갈려요.', '수행평가 범위가 어디까지인가요?',
    '3번 문장 해석을 다시 듣고 싶어요.', '분사구문에서 being은 언제 생략하나요?', '빈칸 추론 문제 푸는 순서가 궁금해요.'] }
};

/* ── 서버 함수 흉내 ── */
function getView(who, teacher) {
  const a = S.act;
  if (!a) return { none: true };
  const showAll = teacher || a.reveal;
  const v = { sid: a.sid, title: a.title, mode: a.mode, prompt: a.prompt, columns: a.columns, options: a.options,
    wordLimit: a.wordLimit, open: a.open, reveal: a.reveal };
  const names = teacher && showNames;
  if (a.mode === 'poll') {
    const counts = a.options.map(() => 0), nm = a.options.map(() => []);
    S.votes.forEach(x => { counts[x.o]++; nm[x.o].push(x.label); });
    v.total = v.participants = S.votes.size;
    v.myVote = S.votes.has(who) ? S.votes.get(who).o : null;
    if (showAll) v.counts = counts;
    if (names) v.names = nm;
  } else {
    const ppl = new Set();
    S.items.forEach(it => { ppl.add(it.author); it.likes.forEach(l => ppl.add(l)); });
    v.participants = ppl.size;
    v.total = S.items.length;
    if (a.mode === 'wordcloud') {
      v.mine = S.items.filter(it => it.author === who).map(it => it.text);
      if (showAll) {
        const agg = {};
        S.items.forEach(it => { const k = it.text.replace(/\s/g, ''); (agg[k] = agg[k] || { text: it.text, count: 0, names: [] }); agg[k].count++; agg[k].names.push(it.label); });
        v.words = Object.values(agg).map(w => names ? w : { text: w.text, count: w.count });
      }
    } else {
      v.items = S.items.map(it => Object.assign({ id: it.id, text: it.text, col: it.col, likes: it.likes.size, liked: it.likes.has(who),
        mine: it.author === who, done: it.done, ts: it.ts }, names ? { name: it.label } : {}));
    }
  }
  return v;
}

function fail(msg) { throw new Error(msg); }
function start(cfg) {
  const mode = cfg.mode;
  const split = (s, sep, n) => String(s || '').split(sep).map(x => x.trim()).filter(Boolean).slice(0, n);
  if (!cfg.prompt.trim()) fail('질문을 입력해 주세요.');
  const options = mode === 'poll' ? split(cfg.options, '\n', 8) : [];
  if (mode === 'poll' && options.length < 2) fail('투표 보기를 두 개 이상 입력해 주세요.');
  S.act = { sid: 'a' + (S.seq++), title: cfg.title.trim(), mode, prompt: cfg.prompt.trim(), columns: mode === 'wall' ? split(cfg.columns, ',', 6) : [],
    options, wordLimit: mode === 'wordcloud' ? Number(cfg.wordLimit) : 0, open: true, reveal: mode === 'wall' || mode === 'qna' };
  S.items = []; S.votes = new Map();
}
function submit(who, label, text, col) {
  const a = S.act;
  if (!a) fail('진행 중인 활동이 없어요.');
  if (!a.open) fail('제출이 마감되었어요.');
  text = text.trim().slice(0, a.mode === 'wordcloud' ? 20 : 200);
  if (!text) fail('내용을 입력해 주세요.');
  const mine = S.items.filter(it => it.author === who).length;
  const lim = a.mode === 'wall' ? 5 : a.mode === 'qna' ? 3 : a.wordLimit;
  if (mine >= lim) fail((a.mode === 'wall' ? '글은 ' : a.mode === 'qna' ? '질문은 ' : '응답은 ') + lim + '개까지예요.');
  if (a.mode === 'wall' && a.columns.length && a.columns.indexOf(col) < 0) col = a.columns[0];
  S.items.push({ id: 'i' + (S.seq++), text, col: a.mode === 'wall' ? (col || '') : '', author: who, label, likes: new Set(), done: false, ts: Date.now() });
}
function like(who, id) {
  const it = S.items.find(x => x.id === id);
  if (!it || !S.act.open) return;
  if (it.likes.has(who)) it.likes.delete(who); else it.likes.add(who);
}
function vote(who, label, o) { if (S.act && S.act.open) S.votes.set(who, { o, label }); }

/* ── 화면 그리기 ── */
const $ = id => document.getElementById(id);
function renderAll() {
  renderStudent(); renderTeacher(); renderBoard();
}
function act(fn) { try { fn(); renderAll(); } catch (e) { toast(e); } }

let draftKey = '';
function renderStudent() {
  const v = getView(ME, false);
  $('sTag').textContent = v.none ? '대기 중' : MODE_NAME[v.mode] + (v.open ? '' : ' (마감)');
  $('sTag').className = 'eyebrow' + (!v.none && !v.open ? ' off' : '');
  $('sPrompt').textContent = v.none ? '선생님이 활동을 시작하면 여기에 나타나요.' : v.prompt;
  $('sTitle').textContent = v.none ? '' : v.title;
  const box = $('sCompose');
  const key = v.none ? '' : v.sid + v.mode + v.open + (v.mine || (v.items || []).filter(i => i.mine)).length;
  if (key !== draftKey) {
    draftKey = key;
    if (v.none) box.innerHTML = '';
    else if (!v.open) box.innerHTML = '<p class="note" style="font-size:17px">제출이 마감되었어요.</p>';
    else if (v.mode === 'poll') box.innerHTML = '<p class="note">보기를 누르면 투표돼요. 다른 보기를 누르면 바꿀 수 있어요.</p>';
    else if (v.mode === 'wordcloud') {
      const left = v.wordLimit - v.mine.length;
      box.innerHTML = '<div class="row"><input id="sText" class="field grow" maxlength="20" placeholder="짧은 단어로 답해 주세요"' + (left <= 0 ? ' disabled' : '') + '>'
        + '<button id="sSend" class="btn primary"' + (left <= 0 ? ' disabled' : '') + '>보내기</button></div>'
        + '<div class="row" style="margin-top:8px"><span class="count">' + (left > 0 ? left + '개 더 낼 수 있어요' : '모두 냈어요') + '</span><div class="chips">'
        + v.mine.map(w => '<span class="chip">' + esc(w) + '</span>').join('') + '</div></div>';
    } else {
      const cols = v.mode === 'wall' && v.columns.length ? '<select id="sCol" class="field" style="width:auto">' + v.columns.map(c => '<option>' + esc(c) + '</option>').join('') + '</select>' : '';
      box.innerHTML = '<textarea id="sText" class="field" maxlength="200" placeholder="' + (v.mode === 'qna' ? '궁금한 점을 적어 주세요' : '생각을 적어 주세요') + '"></textarea>'
        + '<div class="row" style="margin-top:8px">' + cols + '<span class="grow"></span><button id="sSend" class="btn primary">' + (v.mode === 'qna' ? '질문하기' : '올리기') + '</button></div>';
    }
    if (!v.none && v.open && v.mode !== 'poll') box.insertAdjacentHTML('beforeend', '<p class="note">화면에는 익명으로 보이고, 이름은 선생님 기록에만 남아요.</p>');
    const send = $('sSend');
    if (send) {
      const go = () => act(() => { submit(ME, MY_LABEL, $('sText').value, $('sCol') ? $('sCol').value : ''); });
      send.onclick = go;
      $('sText').onkeydown = e => { if (e.key === 'Enter' && (v.mode === 'wordcloud' || e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); go(); } };
    }
  }
  if (v.none) { $('sResults').innerHTML = ''; return; }
  renderResults($('sResults'), v, { role: 'student',
    onLike: id => act(() => like(ME, id)),
    onDelete: id => act(() => { S.items = S.items.filter(x => x.id !== id); }),
    onVote: i => act(() => vote(ME, MY_LABEL, i)) });
}

function renderTeacher() {
  const v = getView(null, true);
  const cur = $('tCurrent');
  if (v.none) { cur.innerHTML = '<div class="empty">진행 중인 활동이 없어요. 왼쪽에서 시작해 주세요.</div>'; $('tResults').innerHTML = ''; return; }
  const canReveal = v.mode === 'poll' || v.mode === 'wordcloud';
  cur.innerHTML = '<div class="row" style="justify-content:space-between;align-items:flex-start">'
    + '<div class="grow"><div class="eyebrow" style="font-size:15px">' + MODE_NAME[v.mode] + (v.title ? ' <span class="muted" style="font-weight:500">' + esc(v.title) + '</span>' : '') + '</div>'
    + '<div class="prompt">' + esc(v.prompt) + '</div></div>'
    + '<div style="text-align:right"><div class="stat">' + v.participants + '<span class="small muted"> 명</span></div><div class="small muted">' + (v.mode === 'poll' ? '투표 ' : '응답 ') + v.total + '개</div></div></div>'
    + '<div style="margin-top:12px">' + sw('open', v.open, '제출 받기', '끄면 더 이상 쓸 수 없어요')
    + (canReveal ? sw('reveal', v.reveal, '결과 공개', '학생 화면과 발표 화면에 보이기') : '')
    + '<label class="switch"><input type="checkbox" id="tNames"' + (showNames ? ' checked' : '') + '><span><b>이름 보기</b> <span class="small muted">교사 화면에서만 보여요</span></span></label></div>'
    + '<div class="row" style="margin-top:12px"><button class="btn" id="tClear">보드 비우기</button><button class="btn danger" id="tEnd">활동 끝내기</button></div>';
  cur.querySelectorAll('[data-flag]').forEach(c => { c.onchange = () => act(() => { S.act[c.dataset.flag] = c.checked; }); });
  $('tNames').onchange = function () { showNames = this.checked; renderAll(); };
  $('tClear').onclick = () => act(() => { S.items = []; S.votes = new Map(); });
  $('tEnd').onclick = () => act(() => { S.act = null; S.items = []; S.votes = new Map(); });
  renderResults($('tResults'), v, { role: 'teacher',
    onRemove: id => act(() => { S.items = S.items.filter(x => x.id !== id); }),
    onDone: id => act(() => { const it = S.items.find(x => x.id === id); if (it) it.done = !it.done; }) });
}
function sw(flag, on, t, d) {
  return '<label class="switch"><input type="checkbox" data-flag="' + flag + '"' + (on ? ' checked' : '') + '><span><b>' + t + '</b> <span class="small muted">' + d + '</span></span></label>';
}

let boardSid = null;
function renderBoard() {
  const v = getView(null, false);
  const st = $('bStage');
  if (v.none) { boardSid = null; st.innerHTML = '<div class="idle"><h1 class="headline">곧 활동이 시작돼요</h1><div class="muted">학생들은 QR이나 링크로 들어와요.</div></div>'; return; }
  if (boardSid !== v.sid) {
    boardSid = v.sid;
    st.innerHTML = '<div class="bhead"><div class="grow"><div class="eyebrow" id="bTag"></div><h1 class="headline" id="bPrompt"></h1></div>'
      + '<div class="side"><div class="stat" id="bCount"></div><div class="muted">참여 중</div></div></div><div id="bResults"></div>';
  }
  $('bTag').textContent = MODE_NAME[v.mode] + (v.open ? '' : ' (마감)');
  $('bTag').className = 'eyebrow' + (v.open ? '' : ' off');
  $('bPrompt').textContent = v.prompt;
  $('bCount').textContent = v.participants + '명';
  renderResults($('bResults'), v, { role: 'board', big: true });
}

/* ── 교사 입력 ── */
function syncForm(fill) {
  const m = document.querySelector('input[name=mode]:checked').value;
  document.querySelectorAll('.extra').forEach(e => { e.style.display = e.dataset.for === m ? 'block' : 'none'; });
  if (fill) {
    $('fPrompt').value = SAMPLE[m].prompt;
    if (m === 'wall') $('fColumns').value = SAMPLE.wall.columns;
    if (m === 'poll') $('fOptions').value = SAMPLE.poll.options;
  }
}
document.querySelectorAll('input[name=mode]').forEach(r => { r.onchange = () => syncForm(true); });
$('fStart').onclick = () => act(() => {
  start({ mode: document.querySelector('input[name=mode]:checked').value, title: $('fTitle').value, prompt: $('fPrompt').value,
    columns: $('fColumns').value, options: $('fOptions').value, wordLimit: $('fWordLimit').value });
  toast('활동을 시작했어요. 학생 화면과 발표 화면도 확인해 보세요.');
});

/* ── 가상 학생 ── */
function simStep() {
  const a = S.act;
  if (!a || !a.open) return;
  const i = Math.floor(Math.random() * PEOPLE.length), who = 'p' + i, label = PEOPLE[i];
  try {
    if (a.mode === 'poll') {
      const w = SAMPLE.poll.weights, total = w.slice(0, a.options.length).reduce((x, y) => x + y, 0);
      let r = Math.random() * total, o = 0;
      while (o < a.options.length - 1 && r > (w[o] || 1)) { r -= (w[o] || 1); o++; }
      vote(who, label, o);
    } else if (a.mode === 'wordcloud') {
      const pool = SAMPLE.wordcloud.words;
      submit(who, label, pool[Math.floor(Math.random() * pool.length)]);
    } else {
      const others = S.items.filter(it => it.author !== who);
      if (others.length && Math.random() < 0.45) like(who, others[Math.floor(Math.random() * others.length)].id);
      else if (a.mode === 'wall') {
        const used = new Set(S.items.map(x => x.text)), left = SAMPLE.wall.texts.filter(t => !used.has(t[0]));
        if (!left.length) return;
        const t = left[Math.floor(Math.random() * left.length)];
        submit(who, label, t[0], a.columns[Math.min(t[1], a.columns.length - 1)] || '');
      } else {
        const used = new Set(S.items.map(x => x.text)), left = SAMPLE.qna.texts.filter(t => !used.has(t));
        if (left.length) submit(who, label, left[0]);
      }
    }
  } catch (e) { /* 가상 학생이 한도를 넘으면 넘어감 */ }
  renderAll();
}
$('sim').onclick = function () {
  if (simTimer) { clearInterval(simTimer); simTimer = null; this.textContent = '가상 학생 참여 시작'; this.classList.add('primary'); }
  else { simStep(); simTimer = setInterval(simStep, 1600); this.textContent = '가상 학생 멈추기'; this.classList.remove('primary'); }
};

/* ── 화면 전환 ── */
function show(name) {
  view = name;
  document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === name));
  document.querySelectorAll('.view').forEach(el => { el.hidden = el.id !== 'v-' + name; });
  try { localStorage.setItem('cb_demo_view', name); } catch (e) { }
}
document.querySelectorAll('.seg button').forEach(b => { b.onclick = () => show(b.dataset.v); });

/* 처음에는 담벼락 활동과 글 몇 개로 시작 */
syncForm(true);
start({ mode: 'wall', title: '3반 4교시', prompt: SAMPLE.wall.prompt, columns: SAMPLE.wall.columns, options: '', wordLimit: 3 });
SAMPLE.wall.texts.slice(0, 3).forEach((t, k) => submit('p' + k, PEOPLE[k], t[0], S.act.columns[t[1]]));
S.items[0].likes.add('p5'); S.items[0].likes.add('p6'); S.items[1].likes.add('p7');
let saved = 'student';
try { saved = localStorage.getItem('cb_demo_view') || 'student'; } catch (e) { }
show(['student', 'teacher', 'board'].indexOf(saved) >= 0 ? saved : 'student');
renderAll();
