import { loadRoom } from '../../lib/room.js';

// 밤하늘 주소(/n/아이디)로 들어오면 같은 화면(index.html)을 주되,
// 링크 미리보기에 밤하늘 이름이 뜨도록 제목과 설명을 바꿔 넣고, 검색엔진에는 노출하지 않음.
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function onRequestGet(ctx) {
  const { request, env, params } = ctx;
  const page = await env.ASSETS.fetch(new URL('/', request.url));
  let room = null;
  try { room = await loadRoom(env, String(params.id || '')); } catch {}
  const en = room && room.lang === 'en';
  const title = room ? `${room.name} · ${en ? 'Starry Night' : '별 헤는 밤'}` : (en ? 'Starry Night' : '별 헤는 밤');
  const desc = room ? (en ? `Today's theme: ${room.theme} — fold a paper star and send it up.` : `오늘의 주제: ${room.theme} — 종이별을 접어 이 밤하늘에 띄워 주세요.`)
    : (en ? 'This night sky has closed.' : '이 밤하늘은 닫혔어요.');
  if (typeof HTMLRewriter === 'undefined') return page; // 로컬 시험용
  const setC = v => ({ element(e) { e.setAttribute('content', v); } });
  const res = new HTMLRewriter()
    .on('title', { element(e) { e.setInnerContent(title); } })
    .on('meta[property="og:title"]', setC(title))
    .on('meta[name="twitter:title"]', setC(title))
    .on('meta[name="description"]', setC(desc))
    .on('meta[property="og:description"]', setC(desc))
    .on('meta[name="twitter:description"]', setC(desc))
    .on('meta[property="og:url"]', setC(new URL(request.url).origin + '/n/' + esc(params.id || '')))
    .on('head', { element(e) { e.append('<meta name="robots" content="noindex,nofollow">', { html: true });
      if (room) e.append(`<script>window.__ROOM_LANG__=${JSON.stringify(room.lang)}</script>`, { html: true }); } })
    .transform(page);
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  out.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors *; base-uri 'none'; form-action 'none'");
  return out;
}
