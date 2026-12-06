// 로컬 시험 서버: Cloudflare Pages + D1 흉내 (node:sqlite 사용)
// 사용: node tools/dev.mjs [포트] [db파일]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = Number(process.argv[2] || 8788);
const db = new DatabaseSync(process.argv[3] || ':memory:');
db.exec(fs.readFileSync(path.join(ROOT, 'tools/schema.sql'), 'utf8'));

class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.sql, a); }
  _run() {
    // ?1 ?2 … → 순서대로 값 배열로 (같은 번호 재사용 지원)
    const order = []; const sql = this.sql.replace(/\?(\d+)/g, (_, n) => { order.push(Number(n) - 1); return '?'; });
    const vals = order.map(i => this.args[i] === undefined ? null : this.args[i]);
    const st = db.prepare(sql);
    if (/^\s*(SELECT|WITH)|RETURNING/i.test(sql)) return { results: st.all(...vals), success: true, meta: {} };
    const r = st.run(...vals); return { results: [], success: true, meta: { changes: r.changes } };
  }
  async all() { return this._run(); }
  async run() { return this._run(); }
  async first(col) { const r = this._run().results[0] || null; return col && r ? r[col] : r; }
}
const DB = {
  prepare: sql => new Stmt(sql),
  batch: async stmts => { db.exec('BEGIN'); try { const out = stmts.map(s => s._run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  exec: async sql => db.exec(sql),
};
const env = { DB, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '1234', ASSETS: { fetch: async u => serveStatic(new URL(u).pathname) } };

const TYPES = { '.html': 'text/html; charset=utf-8', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.js': 'text/javascript' };
function serveStatic(p) {
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, 'public', decodeURIComponent(p));
  if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory())
    return new Response(fs.readFileSync(path.join(ROOT, 'public/index.html')), { headers: { 'Content-Type': TYPES['.html'] } });
  return new Response(fs.readFileSync(f), { headers: { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' } });
}

async function route(p) {
  const fn = path.join(ROOT, 'functions', p + '.js');
  if (fs.existsSync(fn)) return { mod: await import(pathToFileURL(fn).href), params: {} };
  const m = /^\/n\/([^/]+)$/.exec(p);
  if (m) return { mod: await import(pathToFileURL(path.join(ROOT, 'functions/n/[id].js')).href), params: { id: m[1] } };
  return null;
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const chunks = []; for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: { ...req.headers, 'cf-connecting-ip': req.headers['x-test-ip'] || '127.0.0.1' }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const r = await route(url.pathname);
    let out;
    if (r) {
      const h = r.mod['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()] || r.mod.onRequest;
      out = h ? await h({ request, env, params: r.params, waitUntil: p => p, next: () => serveStatic(url.pathname) }) : new Response('method', { status: 405 });
    } else out = serveStatic(url.pathname);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) { console.error(e); res.writeHead(500); res.end(String(e)); }
}).listen(PORT, () => console.log('dev on', PORT));
