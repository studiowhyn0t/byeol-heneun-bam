import { pinHash, clientIp, allow, json, fail, body, moderate, starId, num } from '../../../lib/core.js';
import { loadRoom, roomStatus, roomCount, ROOM_MAX_STARS } from '../../../lib/room.js';
import { TEXT_MAX } from '../stars.js';

// 밤하늘에 종이별 붙이기
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const b = await body(request);
    const room = await loadRoom(env, String(b.r || ''));
    if (!room) return json({ error: 'not_found' }, 404);
    const st = roomStatus(room);
    if (st !== 'open') return json({ error: st }, 409);
    const text = String(b.text || '').trim().slice(0, TEXT_MAX);
    const pin = String(b.pin || '');
    if (!text) return json({ error: 'text' }, 400);
    if (!/^\d{4}$/.test(pin)) return json({ error: 'pin' }, 400);
    if (!/^#[0-9a-fA-F]{6}$/.test(String(b.color || ''))) return json({ error: 'color' }, 400);
    const ip = clientIp(request);
    if (!(await allow(env, 'rpost:' + room.id + ':' + ip, 6, 60))) return json({ error: 'slow_down' }, 429);
    if (!(await allow(env, 'rpostday:' + ip, 60, 86400))) return json({ error: 'slow_down' }, 429);
    if ((await roomCount(env, room.id)) >= ROOM_MAX_STARS) return json({ error: 'full' }, 409);

    const id = starId(), t = Date.now();
    const star = {
      id, text, color: b.color, t,
      x: num(b.x, 0, 1, 0.5), y: num(b.y, 0, 1, 0.5),
      rot: num(b.rot, -7, 7), tx: num(b.tx, -1, 1), ty: num(b.ty, -1, 1),
      pin: pinHash(env, room.id + ':' + id, pin),
    };
    const flag = moderate(text);
    if (flag) { star.hidden = true; star.flag = flag; }
    await env.DB.prepare('INSERT INTO room_stars(room_id,id,t,hidden,data) VALUES(?1,?2,?3,?4,?5)')
      .bind(room.id, id, t, star.hidden ? 1 : 0, JSON.stringify(star)).run();
    return json(flag ? { id, t, hidden: true, care: flag === 'selfharm' } : { id, t });
  } catch (e) {
    return fail(e);
  }
}
