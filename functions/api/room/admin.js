import { json, fail, body, bump, count, safeEqual, moderate } from '../../../lib/core.js';
import { loadRoom, roomHash, roomPublic, roomStars, roomCount, THEME_MAX } from '../../../lib/room.js';

// 밤하늘 관리자 모드: 별 지우기, 주제 바꾸기
// 잠금은 없고, 비밀번호를 틀릴수록 대답이 조금씩 느려져요 (자동으로 맞혀보기 방지, 사람은 거의 못 느낌)
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const b = await body(request);
    const room = await loadRoom(env, String(b.r || ''));
    if (!room) return json({ error: 'not_found' }, 404);
    const fails = await count(env, 'radm:' + room.id);
    if (fails > 3) await sleep(Math.min(8000, (fails - 3) * 400));
    if (!safeEqual(room.admin_hash, roomHash(env, room.id, b.pw))) {
      await bump(env, 'radm:' + room.id, 3600);
      return json({ error: 'forbidden' }, 403);
    }
    const DB = env.DB;

    if (b.action === 'check') {
      const [stars, n] = await Promise.all([roomStars(env, room.id, true), roomCount(env, room.id)]);
      return json({ room: roomPublic(room, n), stars });
    }
    if (b.action === 'theme') {
      const theme = String(b.theme || '').trim().slice(0, THEME_MAX);
      if (!theme) return json({ error: 'theme' }, 400);
      if (moderate(theme)) return json({ error: 'blocked' }, 400);
      await DB.prepare('UPDATE rooms SET theme=?2 WHERE id=?1').bind(room.id, theme).run();
      return json({ ok: true, theme });
    }
    if (b.action === 'delete') {
      const ids = (Array.isArray(b.ids) ? b.ids.slice(0, 500) : []).map(String).filter(Boolean);
      if (ids.length) await DB.batch(ids.map(i => DB.prepare('DELETE FROM room_stars WHERE room_id=?1 AND id=?2').bind(room.id, i)));
      return json({ ok: true, deleted: ids.length });
    }
    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    return fail(e);
  }
}
