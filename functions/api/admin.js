import { kstDay, isDay, clientIp, safeEqual, publicStar, json, fail, body, count, bump, kvGet, kvSet, getConfig, rowStar } from '../../lib/core.js';

// 관리자 기능: 비밀번호는 Cloudflare 환경변수(비밀) ADMIN_PASSWORD 에만 저장됩니다.
export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const b = await body(request);
    const ip = clientIp(request);
    const secret = env.ADMIN_PASSWORD;
    if (!secret) return json({ error: 'ADMIN_PASSWORD not set' }, 500);
    // 한 접속지 30분 8회, 전체 1시간 40회 실패하면 잠시 잠금
    if ((await count(env, 'adminfail:' + ip)) >= 8 || (await count(env, 'adminfail:all')) >= 40)
      return json({ error: 'too_many_attempts' }, 429);
    if (!safeEqual(String(b.password || ''), secret)) {
      await bump(env, 'adminfail:' + ip, 1800);
      await bump(env, 'adminfail:all', 3600);
      return json({ error: 'forbidden' }, 403);
    }
    const DB = env.DB;

    if (b.action === 'check') return json({ ok: true });

    if (b.action === 'getconfig') return json({ config: await getConfig(env) });

    if (b.action === 'config') {
      const c = b.config || {};
      const config = {
        lines: Array.isArray(c.lines) ? c.lines.map(s => String(s).slice(0, 60)).filter(Boolean).slice(0, 24) : [],
        themes: {},
        pos: {},
      };
      if (c.themes && typeof c.themes === 'object')
        for (const [k, v] of Object.entries(c.themes)) if (isDay(k) && v) config.themes[k] = String(v).slice(0, 40);
      if (c.pos && typeof c.pos === 'object')
        for (const L of ['wide', 'narrow']) if (Array.isArray(c.pos[L]))
          config.pos[L] = c.pos[L].slice(0, 24).map(p => [Number(p[0]) || 0, Number(p[1]) || 0]);
      await kvSet(env, 'config', JSON.stringify(config));
      return json({ ok: true, config });
    }

    if (b.action === 'list') {
      const day = isDay(b.day) ? b.day : kstDay();
      const [rows, days] = await DB.batch([
        DB.prepare('SELECT data FROM stars WHERE day=?1 ORDER BY t').bind(day),
        DB.prepare('SELECT DISTINCT day FROM stars ORDER BY day'),
      ]);
      const items = rows.results.map(r => rowStar(r, { day })).filter(Boolean).map(publicStar);
      return json({ day, days: days.results.map(r => r.day), items });
    }

    if (b.action === 'stats') {
      // 최근 30일 방문·별 개수 + 언어/유입 경로 합계
      const days = Array.from({ length: 30 }, (_, i) => kstDay(-i));
      const from = days[days.length - 1];
      const [st, vis, cnt, total, first] = await DB.batch([
        DB.prepare('SELECT day,kind,key,n FROM stats WHERE day>=?1').bind(from),
        DB.prepare('SELECT day, COUNT(*) AS n FROM visitors WHERE day>=?1 GROUP BY day').bind(from),
        DB.prepare('SELECT day, COUNT(*) AS n FROM stars WHERE day>=?1 GROUP BY day').bind(from),
        DB.prepare('SELECT COUNT(*) AS n FROM stars'),
        DB.prepare('SELECT MIN(day) AS d FROM stars'),
      ]);
      const rows = days.map(d => ({ day: d, uv: 0, pv: 0, stars: 0, lang: {}, src: {} }));
      const at = Object.fromEntries(rows.map(r => [r.day, r]));
      for (const r of st.results) { const o = at[r.day]; if (!o) continue;
        if (r.kind === 'pv') o.pv += r.n; else if (r.kind === 'uv_base') o.uv += r.n;
        else if (r.kind === 'lang') o.lang[r.key] = r.n; else if (r.kind === 'src') o.src[r.key] = r.n; }
      for (const r of vis.results) if (at[r.day]) at[r.day].uv += r.n;
      for (const r of cnt.results) if (at[r.day]) at[r.day].stars = r.n;
      const trUsed = Number(await kvGet(env, 'trm:' + new Date().toISOString().slice(0, 7))) || 0;
      return json({ rows, totalStars: Number(total.results[0]?.n) || 0, firstDay: first.results[0]?.d || null,
        tr: { used: trUsed, cap: Number(env.TRANSLATE_MONTHLY_CHARS) || 0, on: !!env.DEEPL_API_KEY } });
    }

    if (b.action === 'search') {
      // 모든 날짜의 쪽지에서 글자 찾기 (최근 날짜부터, 최대 300개)
      const q = String(b.q || '').trim().toLowerCase().slice(0, 40);
      if (!q) return json({ items: [] });
      const r = await DB.prepare("SELECT day,data FROM stars WHERE instr(lower(json_extract(data,'$.text')), ?1) > 0 ORDER BY day DESC, t DESC LIMIT 301").bind(q).all();
      const items = r.results.map(x => rowStar(x, { day: x.day })).filter(Boolean).map(publicStar);
      return json({ items: items.slice(0, 300), more: items.length > 300 });
    }

    if (b.action === 'visibility') {
      // 숨김/공개 바꾸기: hidden=false 면 다시 공개
      const hide = !!b.hidden;
      const items = (Array.isArray(b.items) ? b.items.slice(0, 300) : []).filter(it => isDay(it.day) && it.id);
      if (!items.length) return json({ ok: true, changed: 0 });
      const got = await DB.batch(items.map(it => DB.prepare('SELECT day,id,data FROM stars WHERE day=?1 AND id=?2').bind(it.day, String(it.id))));
      const sets = [];
      for (const g of got) { const r = g.results[0]; if (!r) continue; const st = rowStar(r); if (!st) continue;
        if (hide) { st.hidden = true; st.flag = st.flag || 'admin'; } else { delete st.hidden; st.reviewed = true; }
        sets.push(DB.prepare('UPDATE stars SET hidden=?3, data=?4 WHERE day=?1 AND id=?2').bind(r.day, r.id, hide ? 1 : 0, JSON.stringify(st))); }
      if (sets.length) await DB.batch(sets);
      return json({ ok: true, changed: sets.length });
    }

    if (b.action === 'import') {
      // 예전 Upstash 백업 가져오기 (관리자 화면 '백업 가져오기'가 조금씩 나눠 보냄). 같은 별은 덮어씀
      const items = Array.isArray(b.items) ? b.items.slice(0, 600) : [];
      const t = Math.floor(Date.now() / 1000);
      const pairs = a => { const o = []; for (let i = 0; i + 1 < (a || []).length; i += 2) o.push([a[i], a[i + 1]]); return o; };
      const st = [];
      const statQ = (day, kind, key, n) => DB.prepare('INSERT OR REPLACE INTO stats(day,kind,key,n) VALUES(?1,?2,?3,?4)').bind(day, kind, key, Number(n) || 0);
      for (const it of items) {
        const k = String(it && it.k || ''), v = it && it.v, exp = Number(it && it.ttl) > 0 ? t + Number(it.ttl) : null;
        let m;
        if ((m = /^d:(\d{4}-\d{2}-\d{2})$/.exec(k))) {
          for (const [id, raw] of pairs(v)) { let s; try { s = JSON.parse(raw); } catch { continue; }
            st.push(DB.prepare('INSERT OR REPLACE INTO stars(day,id,t,hidden,data) VALUES(?1,?2,?3,?4,?5)').bind(m[1], String(id), Number(s.t) || 0, s.hidden ? 1 : 0, String(raw))); }
        } else if (k === 'config' && typeof v === 'string') st.push(DB.prepare("INSERT OR REPLACE INTO kv(k,v,exp) VALUES('config',?1,NULL)").bind(v));
        else if ((m = /^uv:(.+)$/.exec(k))) st.push(statQ(m[1], 'uv_base', '', v));
        else if ((m = /^pv:(.+)$/.exec(k))) st.push(statQ(m[1], 'pv', '', v));
        else if ((m = /^(lang|src):(.+)$/.exec(k))) for (const [f, n] of pairs(v)) st.push(statQ(m[2], m[1], String(f), n));
        else if (/^(trm|tr|trsrc):/.test(k) && typeof v === 'string') st.push(DB.prepare('INSERT OR REPLACE INTO kv(k,v,exp) VALUES(?1,?2,?3)').bind(k, v, exp));
      }
      for (let i = 0; i < st.length; i += 200) await DB.batch(st.slice(i, i + 200));
      return json({ ok: true, rows: st.length });
    }

    if (b.action === 'counts') {
      const r = await DB.prepare('SELECT (SELECT COUNT(*) FROM stars) AS stars, (SELECT COUNT(DISTINCT day) FROM stars) AS days, (SELECT COUNT(*) FROM stats) AS stats, (SELECT COUNT(*) FROM kv) AS kv').first();
      return json(r || {});
    }

    if (b.action === 'delete') {
      const items = (Array.isArray(b.items) ? b.items.slice(0, 500) : []).filter(it => isDay(it.day) && it.id);
      if (items.length) await DB.batch(items.map(it => DB.prepare('DELETE FROM stars WHERE day=?1 AND id=?2').bind(it.day, String(it.id))));
      return json({ ok: true, deleted: items.length });
    }

    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    return fail(e);
  }
}
