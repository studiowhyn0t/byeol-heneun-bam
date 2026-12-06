import { kstDay, kstMinutes, pinHash, clientIp, allow, json, fail, body, moderate, getConfig, starId, num, maybeCleanup } from '../../lib/core.js';

export const TEXT_MAX = 100;

// 새 종이별 붙이기 (메인 하늘)
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const b = await body(request);
    const text = String(b.text || '').trim().slice(0, TEXT_MAX);
    const pin = String(b.pin || '');
    if (!text) return json({ error: 'text' }, 400);
    if (!/^\d{4}$/.test(pin)) return json({ error: 'pin' }, 400);
    if (!/^#[0-9a-fA-F]{6}$/.test(String(b.color || ''))) return json({ error: 'color' }, 400);
    const ip = clientIp(request);
    // 한 접속지: 1분 6개, 하루 60개
    if (!(await allow(env, 'post:' + ip, 6, 60))) return json({ error: 'slow_down' }, 429);
    if (!(await allow(env, 'postday:' + ip, 60, 86400))) return json({ error: 'slow_down' }, 429);

    const id = starId();
    // 자정 직전에 쓰기 시작한 쪽지는 자정 뒤 15분까지 전날 하늘에 붙임
    const day = (String(b.day || '') === kstDay(-1) && kstMinutes() < 15) ? kstDay(-1) : kstDay();
    const th = ((await getConfig(env)).themes || {})[day] || '';
    const t = Date.now();
    const star = {
      id, text, color: b.color, t,
      x: num(b.x, 0, 1, 0.5), y: num(b.y, 0, 1, 0.5),
      rot: num(b.rot, -7, 7), tx: num(b.tx, -1, 1), ty: num(b.ty, -1, 1),
      pin: pinHash(env, id, pin),
    };
    if (th) star.th = th;
    const flag = moderate(text);
    if (flag) { star.hidden = true; star.flag = flag; }
    await env.DB.prepare('INSERT INTO stars(day,id,t,hidden,data) VALUES(?1,?2,?3,?4,?5)')
      .bind(day, id, t, star.hidden ? 1 : 0, JSON.stringify(star)).run();
    await maybeCleanup(env, ctx);
    return json(flag ? { id, day, t, hidden: true, care: flag === 'selfharm' } : { id, day, t });
  } catch (e) {
    return fail(e);
  }
}
