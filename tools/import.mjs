// Upstash 백업(JSON) → D1에 넣을 SQL 파일들로 바꾸기
// 사용: node tools/import.mjs 백업.json 출력폴더
import fs from 'node:fs';
import path from 'node:path';

const [, , src, outDir = 'import-sql'] = process.argv;
const { items } = JSON.parse(fs.readFileSync(src, 'utf8'));
const q = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
const now = Math.floor(Date.now() / 1000);
const pairs = a => { const o = []; for (let i = 0; i + 1 < (a || []).length; i += 2) o.push([a[i], a[i + 1]]); return o; };
const sql = [];
const counts = {};
const add = (kind, s) => { sql.push(s); counts[kind] = (counts[kind] || 0) + 1; };

for (const it of items) {
  const { k, v, ttl } = it;
  const exp = ttl > 0 ? now + ttl : null;
  let m;
  if ((m = /^d:(\d{4}-\d{2}-\d{2})$/.exec(k))) {
    for (const [id, raw] of pairs(v)) {
      let s; try { s = JSON.parse(raw); } catch { continue; }
      add('stars', `INSERT OR REPLACE INTO stars(day,id,t,hidden,data) VALUES(${q(m[1])},${q(id)},${q(Number(s.t) || 0)},${s.hidden ? 1 : 0},${q(raw)});`);
    }
  } else if (k === 'config') add('kv', `INSERT OR REPLACE INTO kv(k,v,exp) VALUES('config',${q(v)},NULL);`);
  else if ((m = /^uv:(.+)$/.exec(k))) add('stats', `INSERT OR REPLACE INTO stats(day,kind,key,n) VALUES(${q(m[1])},'uv_base','',${Number(v) || 0});`);
  else if ((m = /^pv:(.+)$/.exec(k))) add('stats', `INSERT OR REPLACE INTO stats(day,kind,key,n) VALUES(${q(m[1])},'pv','',${Number(v) || 0});`);
  else if ((m = /^(lang|src):(.+)$/.exec(k))) for (const [f, n] of pairs(v)) add('stats', `INSERT OR REPLACE INTO stats(day,kind,key,n) VALUES(${q(m[2])},${q(m[1])},${q(f)},${Number(n) || 0});`);
  else if (/^(trm|tr|trsrc):/.test(k) && typeof v === 'string') add('kv', `INSERT OR REPLACE INTO kv(k,v,exp) VALUES(${q(k)},${q(v)},${q(exp)});`);
  else counts['skip:' + k.split(':')[0]] = (counts['skip:' + k.split(':')[0]] || 0) + 1;
}

fs.mkdirSync(outDir, { recursive: true });
let part = [], size = 0, n = 0;
const flush = () => { if (!part.length) return; fs.writeFileSync(path.join(outDir, String(++n).padStart(4, '0') + '.sql'), part.join('\n')); part = []; size = 0; };
for (const s of sql) { if (size + s.length > 80000) flush(); part.push(s); size += s.length + 1; }
flush();
console.log(JSON.stringify({ files: n, counts }, null, 1));
