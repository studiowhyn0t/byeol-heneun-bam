import { pinHash, isDay, clientIp, allow, safeEqual, json, fail, body, count, bump, rowStar } from '../../lib/core.js';

// 내 별 지우기 (별을 붙일 때 정한 비밀번호 4자리로)
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const { day, id, pin } = await body(request);
    if (!isDay(day) || !id) return json({ error: 'bad_request' }, 400);
    if (!(await allow(env, 'del:' + clientIp(request), 10, 300))) return json({ error: 'slow_down' }, 429);
    const r = await env.DB.prepare('SELECT data FROM stars WHERE day=?1 AND id=?2').bind(day, String(id)).first();
    const star = r && rowStar(r);
    if (!star) return json({ error: 'not_found' }, 404);
    // 별 하나당 비밀번호를 5번 틀리면 1시간 동안 잠금
    if ((await count(env, 'pinfail:' + star.id)) >= 5) return json({ error: 'locked' }, 429);
    if (!safeEqual(star.pin, pinHash(env, star.id, String(pin || '')))) {
      await bump(env, 'pinfail:' + star.id, 3600);
      return json({ error: 'wrong_pin' }, 403);
    }
    await env.DB.prepare('DELETE FROM stars WHERE day=?1 AND id=?2').bind(day, String(id)).run();
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
