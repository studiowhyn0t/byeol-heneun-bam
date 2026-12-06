import { kstDay, dayIn, validTz, clientIp, allow, json, fail, body, moderate, randomId, sha, salt, maybeCleanup } from '../../../lib/core.js';
import { checkDates, purgeOf, roomHash, isRoomPw, normPw, NAME_MAX, THEME_MAX } from '../../../lib/room.js';

// 나만의 밤하늘 만들기
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const b = await body(request);
    const name = String(b.name || '').trim().slice(0, NAME_MAX);
    const theme = String(b.theme || '').trim().slice(0, THEME_MAX);
    const start = String(b.start || ''), end = String(b.end || '');
    const pw = normPw(b.pw), pw2 = normPw(b.pw2);
    const lang = b.lang === 'en' ? 'en' : 'ko';
    // 날짜는 만든 사람이 있는 곳 시간 기준
    const tz = validTz(b.tz) ? b.tz : 'Asia/Seoul';
    if (!name) return json({ error: 'name' }, 400);
    if (!theme) return json({ error: 'theme' }, 400);
    const bad = checkDates(start, end, dayIn(tz));
    if (bad) return json({ error: bad }, 400);
    if (!isRoomPw(pw)) return json({ error: 'pw' }, 400);
    if (pw !== pw2) return json({ error: 'pw_mismatch' }, 400);
    if (moderate(name) || moderate(theme)) return json({ error: 'blocked' }, 400);

    const ip = clientIp(request);
    // 한 접속지 하루 5개, 사이트 전체 하루 300개까지
    if (!(await allow(env, 'room:' + ip, 5, 86400))) return json({ error: 'slow_down' }, 429);
    if (!(await allow(env, 'room:all:' + kstDay(), 300, 86400))) return json({ error: 'busy' }, 429);

    const id = randomId(10);
    await env.DB.prepare(`INSERT INTO rooms(id,name,theme,start_day,end_day,purge_day,admin_hash,lang,created_at,ip_hash,tz)
      VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)`)
      .bind(id, name, theme, start, end, purgeOf(end), roomHash(env, id, pw), lang, Date.now(), sha(salt(env) + '|' + ip).slice(0, 16), tz).run();
    await maybeCleanup(env, ctx);
    return json({ id, until: purgeOf(end) });
  } catch (e) {
    return fail(e);
  }
}
