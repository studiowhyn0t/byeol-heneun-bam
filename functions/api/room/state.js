import { json, fail, cached } from '../../../lib/core.js';
import { loadRoom, roomPublic, roomStars, roomCount } from '../../../lib/room.js';

// 밤하늘 하나의 정보와 별 (15초 캐시)
export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  try {
    const id = new URL(request.url).searchParams.get('r') || '';
    return await cached(request, ctx, 15, async () => {
      const room = await loadRoom(env, id);
      if (!room) return json({ error: 'not_found' }, 404);
      const [stars, count] = await Promise.all([roomStars(env, id, false), roomCount(env, id)]);
      return json({ room: roomPublic(room, count), stars });
    });
  } catch (e) {
    return fail(e);
  }
}
