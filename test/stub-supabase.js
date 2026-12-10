// 테스트용 가짜 supabase: 로그인 상태와 화면 데이터를 흉내 냄
(function () {
  const p = new URLSearchParams(location.search);
  const role = p.get('stub') || 'teacher';
  const views = {
    wall: { ver: 3, sid: 's1', title: '3반 4교시', mode: 'wall', prompt: '오늘 지문의 주장에 대해 어떻게 생각하나요?', columns: ['동의해요', '동의하지 않아요'], options: [], wordLimit: 0, open: true, reveal: true, total: 2, participants: 3,
      items: [{ id: 'a', text: '멀리 사는 할머니와 매일 영상통화를 해요.', col: '동의해요', likes: 2, liked: false, mine: role === 'student', done: false, ts: Date.now() - 60000, name: '3반 1번 김하늘' },
              { id: 'b', text: 'SNS 때문에 얼굴 보고 이야기하는 시간이 줄었어요.', col: '동의하지 않아요', likes: 0, liked: false, mine: false, done: false, ts: Date.now() - 5000, name: '3반 2번 박도윤' }] },
    poll: { ver: 5, sid: 's2', title: '', mode: 'poll', prompt: '빈칸에 들어갈 말은?', columns: [], options: ['however', 'therefore'], wordLimit: 0, open: true, reveal: false, total: 3, participants: 3, myVote: 1, counts: [1, 2] }
  };
  const mode = p.get('mode') || 'wall';
  window.__calls = [];
  window.supabase = { createClient: function () {
    return {
      auth: {
        getSession: async () => ({ data: { session: role === 'none' ? null : { user: {} } } }),
        signInWithOAuth: async (o) => { window.__calls.push(['oauth', o]); return {}; },
        signOut: async () => ({})
      },
      rpc: async (fn, args) => {
        window.__calls.push([fn, args]);
        if (fn === 'board_check_pin') return { data: args.p_pin === 'goodpin' };
        if (fn === 'board_me') return { data: { label: '3반 15번 김하늘', email: role === 'outsider' ? 'x@gmail.com' : 'u@sp.cnehs.kr', member: role !== 'outsider', teacher: role === 'teacher' } };
        if (fn === 'board_get_view') return { data: views[mode] };
        return { data: views[mode] };
      },
      channel: () => ({ on() { return this; }, subscribe() { return this; } }),
      from: () => ({})
    };
  } };
})();
