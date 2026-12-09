// 송년회 투표 서버 (외부 패키지 없이 Node.js 내장 모듈만 사용)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin1234';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const POLL_FILE = path.join(ROOT, 'poll.json');
const VOTES_FILE = path.join(ROOT, 'votes.json');

const poll = JSON.parse(fs.readFileSync(POLL_FILE, 'utf8'));

// ---- 투표 데이터 ----
let state = { closed: false, votes: [] };
try {
  state = Object.assign(state, JSON.parse(fs.readFileSync(VOTES_FILE, 'utf8')));
} catch (_) { /* 처음 실행이면 파일 없음 */ }

function save() {
  fs.writeFile(VOTES_FILE, JSON.stringify(state, null, 2), (err) => {
    if (err) console.error('votes.json 저장 실패:', err.message);
  });
}

function results() {
  const counts = {};
  poll.options.forEach((o) => { counts[o.id] = 0; });
  state.votes.forEach((v) => { if (counts[v.option] !== undefined) counts[v.option]++; });
  return poll.options
    .map((o) => ({ id: o.id, label: o.label, image: o.image, count: counts[o.id] }))
    .sort((a, b) => b.count - a.count);
}

// ---- 관리자 세션 ----
const sessions = new Set();
function isAdmin(req) {
  const m = /(?:^|;\s*)admin=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return !!(m && sessions.has(m[1]));
}

// ---- 도우미 ----
function sendJSON(res, status, data, headers = {}) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers));
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (_) { resolve({}); } });
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2',
};

function serveFile(res, file) {
  const resolved = path.resolve(PUBLIC_DIR, '.' + file);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(resolved, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('페이지를 찾을 수 없습니다'); }
    const ext = path.extname(resolved).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    // 폰트는 크고 바뀌지 않으니 휴대폰에 하루 동안 저장해 둡니다
    if (ext === '.ttf' || ext === '.woff2') headers['Cache-Control'] = 'public, max-age=86400';
    res.writeHead(200, headers);
    res.end(data);
  });
}

const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 30);

// ---- 라우팅 ----
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const m = req.method;

  // 페이지
  if (m === 'GET' && p === '/') return serveFile(res, '/index.html');
  if (m === 'GET' && p === '/admin') return serveFile(res, '/admin.html');
  if (m === 'GET' && p === '/qr') return serveFile(res, '/qr.html');
  if (m === 'GET' && p === '/healthz') return sendJSON(res, 200, { ok: true });

  // 공개 API
  if (m === 'GET' && p === '/api/poll') {
    return sendJSON(res, 200, { title: poll.title, question: poll.question, options: poll.options, closed: state.closed });
  }

  if (m === 'POST' && p === '/api/vote') {
    const { name, option } = await readBody(req);
    const n = normName(name);
    if (state.closed) return sendJSON(res, 403, { error: '투표가 마감되었습니다.' });
    if (!n) return sendJSON(res, 400, { error: '이름을 입력해 주세요.' });
    if (!poll.options.some((o) => o.id === String(option))) return sendJSON(res, 400, { error: '보기를 선택해 주세요.' });
    if (state.votes.some((v) => v.name.toLowerCase() === n.toLowerCase())) {
      return sendJSON(res, 409, { error: `'${n}' 이름으로 이미 투표했습니다.` });
    }
    state.votes.push({ id: crypto.randomBytes(6).toString('hex'), name: n, option: String(option), time: new Date().toISOString() });
    save();
    return sendJSON(res, 200, { ok: true });
  }

  // 관리자 API
  if (m === 'POST' && p === '/api/admin/login') {
    const { password } = await readBody(req);
    const a = Buffer.from(String(password || '')), b = Buffer.from(ADMIN_PASSWORD);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return sendJSON(res, 401, { error: '비밀번호가 틀렸습니다.' });
    const token = crypto.randomBytes(24).toString('hex');
    sessions.add(token);
    return sendJSON(res, 200, { ok: true }, { 'Set-Cookie': `admin=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=86400` });
  }

  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return sendJSON(res, 401, { error: '로그인이 필요합니다.' });

    if (m === 'GET' && p === '/api/admin/results') {
      return sendJSON(res, 200, { title: poll.title, question: poll.question, closed: state.closed, total: state.votes.length, results: results(), votes: state.votes });
    }
    if (m === 'POST' && p === '/api/admin/close') {
      const { closed } = await readBody(req);
      state.closed = !!closed; save();
      return sendJSON(res, 200, { ok: true, closed: state.closed });
    }
    if (m === 'POST' && p === '/api/admin/reset') {
      state.votes = []; state.closed = false; save();
      return sendJSON(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/admin/delete') {
      const { id } = await readBody(req);
      const before = state.votes.length;
      state.votes = state.votes.filter((v) => v.id !== id);
      save();
      return sendJSON(res, 200, { ok: true, deleted: before - state.votes.length });
    }
    if (m === 'POST' && p === '/api/admin/logout') {
      const mm = /(?:^|;\s*)admin=([a-f0-9]+)/.exec(req.headers.cookie || '');
      if (mm) sessions.delete(mm[1]);
      return sendJSON(res, 200, { ok: true }, { 'Set-Cookie': 'admin=; Path=/; Max-Age=0' });
    }
  }

  if (m === 'GET') return serveFile(res, p);
  res.writeHead(404); res.end();
});

server.listen(PORT, () => {
  console.log(`투표 서버 실행 중: http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) console.log('⚠️  ADMIN_PASSWORD 환경변수가 없어 기본 비밀번호(admin1234)를 사용합니다.');
});
