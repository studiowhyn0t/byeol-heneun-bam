import { kstDay, clientIp, allow, json, fail, body, salt, sha, maybeCleanup } from '../../lib/core.js';

// 방문 기록: 접속지 정보는 날짜별 소금을 친 해시로만 세고(원래 주소는 저장 안 함), 언어·유입 경로는 개수만 셉니다.
const LANGS = /^[a-z]{2,3}$/;
const up = (env, day, kind, key) =>
  env.DB.prepare('INSERT INTO stats(day,kind,key,n) VALUES(?1,?2,?3,1) ON CONFLICT(day,kind,key) DO UPDATE SET n=n+1').bind(day, kind, key);

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const ip = clientIp(request);
    if (!(await allow(env, 'hit:' + ip, 20, 600))) return json({ ok: true });
    const day = kstDay();
    const b = await body(request);
    const lang = LANGS.test(String(b.lang || '')) ? String(b.lang) : 'etc';
    const ua = String(request.headers.get('user-agent') || '');
    const src = b.ref === 'share' ? 'share' : /Instagram/i.test(ua) ? 'instagram' : /Barcelona|Threads/i.test(ua) ? 'threads' : /KAKAOTALK/i.test(ua) ? 'kakao'
      : /FBAN|FBAV/i.test(ua) ? 'facebook' : /Mobi|Android|iPhone/i.test(ua) ? 'mobile_web' : 'desktop_web';
    const who = sha(`${salt(env)}|${day}|${ip}|${ua}`).slice(0, 16);
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO visitors(day,who) VALUES(?1,?2)').bind(day, who),
      up(env, day, 'pv', ''), up(env, day, 'lang', lang), up(env, day, 'src', src),
    ]);
    await maybeCleanup(env, ctx);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
