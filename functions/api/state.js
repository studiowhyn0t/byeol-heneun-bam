import { kstDay, publicStar, json, fail, getConfig, rowStar } from '../../lib/core.js';

// 최근 4일의 별과 사이트 설정을 돌려줍니다.
// 저장소 읽기를 줄이려고 ① 날짜마다 최근 별만 읽고 ② 결과를 30초 기억해 두고 ③ 데이터센터 캐시가 1분 동안 대신 응답해요.
const KEEP = [600, 400, 400, 400];   // 날짜별로 보내는 최근 별 수 (오늘, 어제, 그저께, 그끄저께)
let memo = null;                      // { at, body }
let featuredCount = 0;                // 지난 날이라 바뀌지 않음: 한 번 세면 기억
// 유리병에 따로 보여줄 '역대 가장 많은 별이 뜬 밤'
const FEATURED = { day: '2026-11-25', keep: 150 };

const recent = (env, day, keep) =>
  env.DB.prepare('SELECT data FROM stars WHERE day=?1 AND hidden=0 ORDER BY t DESC LIMIT ?2').bind(day, keep);

async function build(env) {
  const days = [0, 1, 2, 3].map(o => kstDay(-o));
  const stmts = days.map((d, i) => recent(env, d, KEEP[i]));
  const useF = FEATURED.day && !days.includes(FEATURED.day);
  if (useF) stmts.push(recent(env, FEATURED.day, FEATURED.keep), featuredCount ? env.DB.prepare('SELECT ?1 AS n').bind(featuredCount) : env.DB.prepare('SELECT COUNT(*) AS n FROM stars WHERE day=?1').bind(FEATURED.day));
  stmts.push(env.DB.prepare('SELECT COUNT(*) AS n FROM stars WHERE day=?1').bind(days[0]));
  const res = await env.DB.batch(stmts);
  const stars = [];
  let featured = null;
  if (useF) {
    for (const r of res[4].results) { const s = rowStar(r); if (s) stars.push(publicStar({ ...s, day: FEATURED.day })); }
    const cnt = Number(res[5].results[0]?.n) || 0; featuredCount = cnt;
    if (cnt) featured = { day: FEATURED.day, count: cnt };
  }
  days.forEach((d, i) => { for (const r of res[i].results) { const s = rowStar(r); if (s) stars.push(publicStar({ ...s, day: d })); } });
  const dk = String(env.DONATE_KAKAO_URL || '').trim();
  const donate = /^https:\/\/qr\.kakaopay\.com\/[A-Za-z0-9]+$/.test(dk) ? { kakao: dk } : {};
  const kf = String(env.DONATE_KOFI_URL || '').trim();
  if (/^https:\/\/ko-fi\.com\/[A-Za-z0-9_]+\/?$/.test(kf)) donate.kofi = kf;
  return { today: days[0], stars, donate, featured, count: Number(res[res.length - 1].results[0]?.n) || 0 };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  try {
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const key = new Request(new URL('/api/state?v=1', request.url).toString());
    if (cache) { const hit = await cache.match(key); if (hit) { const r = new Response(hit.body, hit); r.headers.set('Cache-Control', 'no-store'); return r; } }
    const t = Date.now();
    if (!memo || t - memo.at > 30000 || memo.body.today !== kstDay()) memo = { at: t, body: await build(env) };
    // 주제 설정은 매번 새로 읽음 → 서버마다 주제가 달라지지 않게
    const config = await getConfig(env);
    const res = json({ ...memo.body, config });
    if (cache) { const copy = new Response(res.clone().body, res); copy.headers.set('Cache-Control', 'public, max-age=60'); ctx.waitUntil(cache.put(key, copy)); }
    return res;
  } catch (e) {
    return fail(e);
  }
}
