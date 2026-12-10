const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let f = u.pathname === '/' ? '/index.html' : u.pathname;
  if (!path.extname(f)) f += '.html';
  const fp = path.join(ROOT, f);
  if (!fs.existsSync(fp)) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(fp, 'utf8');
  if (f.endsWith('.html')) body = body.replace('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>', '<script src="/test/stub-supabase.js"></script>')
    .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/(xlsx|qrcode)[^"]*"><\/script>/g, '');
  res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
  res.end(body);
}).listen(8770);
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const shot = async (url, file, w = 1280, h = 800, act) => {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    p.on('pageerror', e => errs.push(url + ': ' + e.message));
    p.on('dialog', d => d.accept());
    await p.goto('http://localhost:8770' + url);
    await p.waitForTimeout(1200);
    if (act) await act(p);
    await p.screenshot({ path: 'test/shots/' + file, fullPage: true });
    return p;
  };
  fs.mkdirSync('test/shots', { recursive: true });
  await shot('/?stub=student', 'student-ask.png', 420, 760);
  const st = await shot('/?stub=student', 'student.png', 420, 860, async p => {
    await p.fill('#meNum', '15'); await p.fill('#meName', '김하늘'); await p.click('#meForm button');
    await p.waitForTimeout(800);
    await p.fill('#text', '테스트 글'); await p.click('#send'); await p.waitForTimeout(300);
  });
  console.log('student calls', JSON.stringify(await st.evaluate(() => __calls.filter(c => c[0] === 'board_submit' || c[0] === 'board_get_view').slice(0, 2))));
  await shot('/teacher?stub=teacher', 'teacher-pin.png', 1000, 600);
  const t = await shot('/teacher?stub=teacher', 'teacher.png', 1280, 800, async p => {
    await p.fill('#pin', 'wrong'); await p.click('form button'); await p.waitForTimeout(300);
    await p.fill('#pin', 'goodpin'); await p.click('form button'); await p.waitForTimeout(800);
  });
  console.log('teacher calls', JSON.stringify(await t.evaluate(() => __calls.map(c => c[0] + ':' + JSON.stringify(c[1])).slice(0, 5))));
  await shot('/board?stub=student&mode=poll', 'board-poll.png', 1366, 768);
  await shot('/board?stub=student&mode=wall', 'board-wall.png', 1366, 768);
  await shot('/?stub=student&mode=poll', 'student-poll.png', 420, 860, async p => { await p.fill('#meNum', '3'); await p.fill('#meName', '홍길동'); await p.click('#meForm button'); await p.waitForTimeout(1200); });
  console.log('errors', errs);
  await b.close(); srv.close();
})();
