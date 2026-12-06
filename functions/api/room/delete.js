import { pinHash, clientIp, allow, safeEqual, json, fail, body, count, bump, rowStar } from '../../../lib/core.js';
import { loadRoom } from '../../../lib/room.js';

// 밤하늘에서 내 별 지우기 (별 비밀번호 4자리)
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const { r, id, pin } = await body(request);
    const room = await loadRoom(env, String(r || ''));
    if (!room || !id) return json({ error: 'not_found' }, 404);
    if (!(await allow(env, 'del:' + clientIp(request), 10, 300))) return json({ error: 'slow_down' }, 429);
    const row = await env.DB.prepare('SELECT data FROM room_stars WHERE room_id=?1 AND id=?2').bind(room.id, String(id)).first();
    const star = row && rowStar(row);
    if (!star) return json({ error: 'not_found' }, 404);
    if ((await count(env, 'pinfail:' + star.id)) >= 5) return json({ error: 'locked' }, 429);
    if (!safeEqual(star.pin, pinHash(env, room.id + ':' + star.id, String(pin || '')))) {
      await bump(env, 'pinfail:' + star.id, 3600);
      return json({ error: 'wrong_pin' }, 403);
    }
    await env.DB.prepare('DELETE FROM room_stars WHERE room_id=?1 AND id=?2').bind(room.id, String(id)).run();
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
