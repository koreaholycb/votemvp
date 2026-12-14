// 송년회 투표 서버 (외부 패키지 없이 Node.js 내장 모듈만 사용)
//
// 진행 단계(phase)
//   lobby    : 입장 대기. 참가자는 이름을 넣고 입장해 기다리고, 큰 화면에는 QR이 나와요.
//   voting   : 투표 중. 휴대폰에 투표 화면, 큰 화면에 4팀 썸네일이 나와요.
//   closed   : 투표 마감. 결과는 관리자만 볼 수 있어요.
//   revealed : 결과 공개. 큰 화면에 1등과 팀별 득표 수가 나와요. (휴대폰에는 나오지 않아요)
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
const PHASES = ['lobby', 'voting', 'closed', 'revealed'];

const poll = JSON.parse(fs.readFileSync(POLL_FILE, 'utf8'));

// ---- 저장 데이터 ----
let state = { phase: 'lobby', players: [], votes: [] };
try {
  const saved = JSON.parse(fs.readFileSync(VOTES_FILE, 'utf8'));
  if (PHASES.includes(saved.phase)) state.phase = saved.phase;
  if (Array.isArray(saved.players)) state.players = saved.players;
  if (Array.isArray(saved.votes)) state.votes = saved.votes;
} catch (_) { /* 처음 실행이면 파일 없음 */ }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(VOTES_FILE, JSON.stringify(state, null, 2), (err) => {
      if (err) console.error('votes.json 저장 실패:', err.message);
    });
  }, 200);
}

function results() {
  const counts = {};
  poll.options.forEach((o) => { counts[o.id] = 0; });
  state.votes.forEach((v) => { if (counts[v.option] !== undefined) counts[v.option]++; });
  return poll.options
    .map((o) => ({ id: o.id, label: o.label, image: o.image, count: counts[o.id] }))
    .sort((a, b) => b.count - a.count || Number(a.id) - Number(b.id));
}

const findPlayer = (token) => (token ? state.players.find((p) => p.token === token) : null);
const voteOf = (player) => (player ? state.votes.find((v) => v.playerId === player.token) : null);
const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 20);

// ---- 관리자 세션 ----
const sessions = new Set();
function adminToken(req) {
  const m = /(?:^|;\s*)admin=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
const isAdmin = (req) => sessions.has(adminToken(req));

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
    // 폰트·사진은 크고 잘 바뀌지 않으니 휴대폰에 저장해 둡니다
    if (ext === '.ttf' || ext === '.woff2') headers['Cache-Control'] = 'public, max-age=86400';
    else if (['.webp', '.png', '.jpg', '.jpeg'].includes(ext)) headers['Cache-Control'] = 'public, max-age=600';
    res.writeHead(200, headers);
    res.end(data);
  });
}

const publicOptions = () => poll.options.map((o) => ({ id: o.id, label: o.label, image: o.image }));

// ---- 라우팅 ----
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const m = req.method;

  // 페이지
  if (m === 'GET' && p === '/') return serveFile(res, '/index.html');
  if (m === 'GET' && p === '/admin') return serveFile(res, '/admin.html');
  if (m === 'GET' && (p === '/screen' || p === '/qr')) return serveFile(res, '/screen.html');
  if (m === 'GET' && p === '/healthz') return sendJSON(res, 200, { ok: true });

  // ── 참가자 ──
  // 내 상태: 결과는 절대 보내지 않아요
  if (m === 'GET' && p === '/api/state') {
    const me = findPlayer(url.searchParams.get('token'));
    const v = voteOf(me);
    return sendJSON(res, 200, {
      title: poll.title, question: poll.question, options: publicOptions(), phase: state.phase,
      me: me ? { name: me.name, voted: !!v, option: v ? v.option : null } : null,
    });
  }

  if (m === 'POST' && p === '/api/join') {
    const { name, token } = await readBody(req);
    const n = normName(name);
    if (!n) return sendJSON(res, 400, { error: '이름을 입력해 주세요.' });
    const mine = findPlayer(token);
    if (mine) { // 이름 바꾸기
      const clash = state.players.find((x) => x !== mine && x.name.toLowerCase() === n.toLowerCase());
      if (clash) return sendJSON(res, 409, { error: `'${n}' 이름은 이미 입장해 있어요.` });
      mine.name = n;
      const v = voteOf(mine); if (v) v.name = n;
      save();
      return sendJSON(res, 200, { token: mine.token, name: n });
    }
    // 같은 이름으로 다시 들어오면 (새로고침·다른 브라우저) 같은 사람으로 이어서 참여
    const same = state.players.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (same) return sendJSON(res, 200, { token: same.token, name: same.name, rejoined: true });
    const player = { token: crypto.randomBytes(16).toString('hex'), name: n, joined: new Date().toISOString() };
    state.players.push(player);
    save();
    return sendJSON(res, 200, { token: player.token, name: n });
  }

  if (m === 'POST' && p === '/api/vote') {
    const { token, option } = await readBody(req);
    const me = findPlayer(token);
    if (!me) return sendJSON(res, 401, { error: '먼저 이름을 입력하고 입장해 주세요.' });
    if (state.phase === 'lobby') return sendJSON(res, 403, { error: '아직 투표가 시작되지 않았어요.' });
    if (state.phase !== 'voting') return sendJSON(res, 403, { error: '투표가 마감되었습니다.' });
    if (!poll.options.some((o) => o.id === String(option))) return sendJSON(res, 400, { error: '팀을 선택해 주세요.' });
    if (voteOf(me)) return sendJSON(res, 409, { error: '이미 투표했어요.' });
    state.votes.push({ id: crypto.randomBytes(6).toString('hex'), playerId: me.token, name: me.name, option: String(option), time: new Date().toISOString() });
    save();
    return sendJSON(res, 200, { ok: true });
  }

  // ── 큰 화면: 결과는 공개 단계에서만 보내요 ──
  if (m === 'GET' && p === '/api/screen') {
    const data = { title: poll.title, question: poll.question, options: publicOptions(), phase: state.phase, joined: state.players.length };
    if (state.phase === 'revealed') {
      const r = results();
      data.results = r.map(({ id, label, image, count }) => ({ id, label, image, count }));
      data.winners = r.filter((x) => x.count === r[0].count && x.count > 0).map((x) => x.id);
      data.total = state.votes.length;
    }
    return sendJSON(res, 200, data);
  }

  // ── 관리자 ──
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
      const votedBy = new Map(state.votes.map((v) => [v.playerId, v]));
      return sendJSON(res, 200, {
        title: poll.title, question: poll.question, phase: state.phase,
        joined: state.players.length, total: state.votes.length, results: results(),
        votes: state.votes.map(({ id, name, option, time }) => ({ id, name, option, time })),
        waiting: state.players.filter((x) => !votedBy.has(x.token)).map((x) => x.name),
      });
    }
    if (m === 'POST' && p === '/api/admin/phase') {
      const { phase } = await readBody(req);
      if (!PHASES.includes(phase)) return sendJSON(res, 400, { error: '알 수 없는 단계' });
      state.phase = phase; save();
      return sendJSON(res, 200, { ok: true, phase });
    }
    if (m === 'POST' && p === '/api/admin/reset') {
      const { everyone } = await readBody(req);
      state.votes = []; state.phase = 'lobby';
      if (everyone) state.players = [];
      save();
      return sendJSON(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/admin/delete') {
      const { id } = await readBody(req);
      state.votes = state.votes.filter((v) => v.id !== id);
      save();
      return sendJSON(res, 200, { ok: true });
    }
    if (m === 'POST' && p === '/api/admin/logout') {
      sessions.delete(adminToken(req));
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
