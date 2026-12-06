import crypto from 'node:crypto';
export { moderate } from './moderate.js';

// Cloudflare Pages Functions 공통 도구
// 저장소: Cloudflare D1 (바인딩 이름 DB)
//   stars(day,id,t,hidden,data)        메인 하늘의 종이별 (data = 예전과 같은 JSON)
//   kv(k,v,exp)                        설정·요청 제한·번역 저장 등 작은 값
//   visitors(day,who) / stats(day,kind,key,n)   방문 통계
//   rooms / room_stars                 나만의 밤하늘

export const TEXT_MAX = 100;   // 쪽지 최대 글자 수 (메인·밤하늘 공통)
export const now = () => Date.now();
export const sec = () => Math.floor(Date.now() / 1000);

export const kstDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + offsetDays * 86400000));

// 어느 시간대(IANA 이름)의 오늘 날짜. 잘못된 이름이면 한국 시간
export const dayIn = (tz, offsetDays = 0) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86400000)); }
  catch { return kstDay(offsetDays); }
};
export const validTz = tz => { try { if (typeof tz !== 'string' || tz.length > 64) return false; new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

// 한국 시각 자정부터 몇 분 지났는지
export const kstMinutes = () => Math.floor(((Date.now() + 9 * 3600000) % 86400000) / 60000);

export const isDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

// 날짜 문자열에 n일 더하기 (YYYY-MM-DD)
export const addDays = (day, n) => {
  const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

// 예전과 같은 소금값을 써야 기존 별의 '지우기 비밀번호'가 그대로 맞아요.
export const salt = env => env.PIN_SALT || 'byeol-heneun-bam';
export const pinHash = (env, id, pin) => crypto.createHash('sha256').update(`${salt(env)}|${id}|${pin}`).digest('hex');
export const sha = s => crypto.createHash('sha256').update(s).digest('base64url');

export function clientIp(request) {
  return String(request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown').split(',')[0].trim();
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function publicStar(s) {
  const { pin, ...rest } = s;
  return rest;
}

export const randomId = (n = 12) => {
  const A = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(n);
  let s = ''; for (let i = 0; i < n; i++) s += A[b[i] % A.length];
  return s;
};
export const starId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

export const num = (v, a, b, d = 0) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };

// ---- 작은 값 저장 (kv) ----
export async function kvGet(env, k) {
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k=?1 AND (exp IS NULL OR exp>?2)').bind(k, sec()).first();
  return r ? r.v : null;
}
export async function kvSet(env, k, v, ttlSec) {
  await env.DB.prepare('INSERT INTO kv(k,v,exp) VALUES(?1,?2,?3) ON CONFLICT(k) DO UPDATE SET v=excluded.v, exp=excluded.exp')
    .bind(k, String(v), ttlSec ? sec() + ttlSec : null).run();
}
export async function getConfig(env) {
  try { return JSON.parse((await kvGet(env, 'config')) || '{}') || {}; } catch { return {}; }
}

// ---- 요청 제한: key 기준 s초 동안 max회 ----
const bumpSql = `INSERT INTO kv(k,v,exp) VALUES(?1,'1',?2)
  ON CONFLICT(k) DO UPDATE SET
    v = CASE WHEN kv.exp IS NULL OR kv.exp <= ?3 THEN '1' ELSE CAST(CAST(kv.v AS INTEGER)+1 AS TEXT) END,
    exp = CASE WHEN kv.exp IS NULL OR kv.exp <= ?3 THEN excluded.exp ELSE kv.exp END
  RETURNING v`;
export async function bump(env, key, s) {
  const t = sec();
  const r = await env.DB.prepare(bumpSql).bind('rl:' + key, t + s, t).first();
  return Number(r && r.v) || 1;
}
export async function allow(env, key, max, s) { return (await bump(env, key, s)) <= max; }
export async function count(env, key) { return Number(await kvGet(env, 'rl:' + key)) || 0; }

// 가끔 만료된 작은 값과 사라질 날이 지난 밤하늘을 정리 (요청 100번에 1번꼴)
export async function maybeCleanup(env, ctx) {
  if (Math.random() > 0.01) return;
  const job = env.DB.batch([
    env.DB.prepare('DELETE FROM kv WHERE exp IS NOT NULL AND exp<?1').bind(sec()),
    env.DB.prepare('DELETE FROM room_stars WHERE room_id IN (SELECT id FROM rooms WHERE purge_day<?1)').bind(kstDay(-1)),
    env.DB.prepare('DELETE FROM rooms WHERE purge_day<?1').bind(kstDay(-1)),
  ]).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
}

// ---- 응답 ----
export function json(body, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}
export function fail(e) {
  console.error(e);
  if (/limit exceeded|quota|exceed|too many/i.test(String(e && e.message || ''))) return json({ error: 'storage_full' }, 503);
  return json({ error: 'server_error' }, 500);
}
export async function body(request) {
  try { return (await request.json()) || {}; } catch { return {}; }
}

// 짧게 캐시해 두는 GET 응답 (같은 데이터센터 안에서 공유)
export async function cached(request, ctx, ttl, make) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(new URL(request.url).toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(key);
    if (hit) { const r = new Response(hit.body, hit); r.headers.set('Cache-Control', 'no-store'); return r; }
  }
  const res = await make();
  if (cache && res.status === 200) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('Cache-Control', `public, max-age=${ttl}`);
    ctx.waitUntil(cache.put(key, copy));
  }
  return res;
}

export const rowStar = (r, extra) => { let s; try { s = JSON.parse(r.data); } catch { return null; } return { ...s, ...extra }; };
