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
  await shot('/teacher?stub=teacher', 'teacher.png');
  const st = await shot('/?stub=student', 'student.png', 420, 860, async p => {
    await p.fill('#text', '테스트 글'); await p.click('#send'); await p.waitForTimeout(300);
  });
  console.log('student calls', JSON.stringify(await st.evaluate(() => __calls.filter(c => c[0] === 'board_submit'))));
  await shot('/board?stub=teacher&mode=poll', 'board-poll.png', 1366, 768);
  const g = await shot('/?stub=none', 'gate.png', 420, 700, async p => { await p.click('#login'); });
  console.log('oauth', JSON.stringify(await g.evaluate(() => __calls.filter(c => c[0] === 'oauth'))));
  await shot('/teacher?stub=student', 'teacher-denied.png', 420, 700);
  console.log('errors', errs);
  await b.close(); srv.close();
})();
