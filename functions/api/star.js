import { isDay, publicStar, json, fail, getConfig, cached, rowStar } from '../../lib/core.js';

// 공유 링크로 들어온 사람에게 별 하나만 돌려줍니다 (5분 동안 캐시)
export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  try {
    const q = new URL(request.url).searchParams;
    const d = String(q.get('d') || ''), i = String(q.get('i') || '');
    if (!isDay(d) || !/^[A-Za-z0-9]{4,40}$/.test(i)) return json({ error: 'bad_request' }, 400);
    return await cached(request, ctx, 300, async () => {
      const r = await env.DB.prepare('SELECT data FROM stars WHERE day=?1 AND id=?2').bind(d, i).first();
      const s = r && rowStar(r);
      if (!s || s.hidden) return json({ error: 'not_found' }, 404);
      const theme = ((await getConfig(env)).themes || {})[d] || '';
      return json({ star: publicStar({ ...s, day: d }), theme });
    });
  } catch (e) {
    return fail(e);
  }
}
