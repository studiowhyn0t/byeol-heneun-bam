import { redis, pipeline, kstDay, isDay, clientIp, safeEqual, publicStar, send, parseHash, count, bump, fail } from './_lib.js';

// 관리자 기능: 비밀번호는 Vercel 환경변수 ADMIN_PASSWORD 에만 저장됩니다.
export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  try {
    const b = req.body || {};
    const ip = clientIp(req);
    const secret = process.env.ADMIN_PASSWORD;
    if (!secret) return send(res, 500, { error: 'ADMIN_PASSWORD not set' });
    // 한 접속지 30분 8회, 전체 1시간 40회 실패하면 잠시 잠금
    if ((await count('adminfail:' + ip)) >= 8 || (await count('adminfail:all')) >= 40)
      return send(res, 429, { error: 'too_many_attempts' });
    if (!safeEqual(String(b.password || ''), secret)) {
      await bump('adminfail:' + ip, 1800);
      await bump('adminfail:all', 3600);
      return send(res, 403, { error: 'forbidden' });
    }

    if (b.action === 'check') return send(res, 200, { ok: true });

    if (b.action === 'getconfig') {
      let config = {};
      try { config = JSON.parse((await redis('GET', 'config')) || '{}') || {}; } catch {}
      return send(res, 200, { config });
    }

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
      await redis('SET', 'config', JSON.stringify(config));
      return send(res, 200, { ok: true, config });
    }

    if (b.action === 'list') {
      const day = isDay(b.day) ? b.day : kstDay();
      const [arr, days] = await pipeline([['HGETALL', 'd:' + day], ['SMEMBERS', 'days']]);
      return send(res, 200, { day, days: days || [], items: parseHash(arr).map(s => publicStar({ ...s, day })) });
    }

    if (b.action === 'stats') {
      // 최근 30일 방문·별 개수 + 언어/유입 경로 합계
      const days = Array.from({ length: 30 }, (_, i) => kstDay(-i));
      const cmds = [];
      days.forEach(d => cmds.push(['PFCOUNT', 'uv:' + d], ['GET', 'pv:' + d], ['HLEN', 'd:' + d], ['HGETALL', 'lang:' + d], ['HGETALL', 'src:' + d]));
      cmds.push(['GET', 'trm:' + new Date().toISOString().slice(0, 7)]);
      cmds.push(['SMEMBERS', 'days']);
      const r = await pipeline(cmds);
      const toObj = a => { const o = {}; if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) o[a[i]] = Number(a[i + 1]) || 0; return o; };
      const rows = days.map((d, i) => ({ day: d, uv: Number(r[i * 5]) || 0, pv: Number(r[i * 5 + 1]) || 0, stars: Number(r[i * 5 + 2]) || 0,
        lang: toObj(r[i * 5 + 3]), src: toObj(r[i * 5 + 4]) }));
      const allDays = (r[r.length - 1] || []).sort();
      const trUsed = Number(r[r.length - 2]) || 0;
      let total = 0;
      if (allDays.length) { const n = await pipeline(allDays.map(d => ['HLEN', 'd:' + d])); total = n.reduce((a, x) => a + (Number(x) || 0), 0); }
      return send(res, 200, { rows, totalStars: total, firstDay: allDays[0] || null,
        tr: { used: trUsed, cap: Number(process.env.TRANSLATE_MONTHLY_CHARS) || 0, on: !!process.env.DEEPL_API_KEY } });
    }

    if (b.action === 'search') {
      // 모든 날짜의 쪽지에서 글자 찾기 (최근 날짜부터, 최대 300개)
      const q = String(b.q || '').trim().toLowerCase().slice(0, 40);
      if (!q) return send(res, 200, { items: [] });
      const days = ((await redis('SMEMBERS', 'days')) || []).filter(isDay).sort().reverse();
      const items = []; let more = false;
      for (let i = 0; i < days.length && !more; i += 20) {
        const chunk = days.slice(i, i + 20);
        const r = await pipeline(chunk.map(d => ['HGETALL', 'd:' + d]));
        chunk.forEach((d, k) => { for (const st of parseHash(r[k])) if (String(st.text || '').toLowerCase().includes(q)) {
          if (items.length >= 300) { more = true; break; } items.push(publicStar({ ...st, day: d })); } });
      }
      return send(res, 200, { items, more });
    }

    if (b.action === 'visibility') {
      // 숨김/공개 바꾸기: hidden=false 면 다시 공개
      const hide = !!b.hidden;
      const items = (Array.isArray(b.items) ? b.items.slice(0, 300) : []).filter(it => isDay(it.day) && it.id);
      const raws = await pipeline(items.map(it => ['HGET', 'd:' + it.day, String(it.id)]));
      const sets = [];
      items.forEach((it, i) => { if (!raws[i]) return; let st; try { st = JSON.parse(raws[i]); } catch { return; }
        if (hide) { st.hidden = true; st.flag = st.flag || 'admin'; } else { delete st.hidden; st.reviewed = true; }
        sets.push(['HSET', 'd:' + it.day, String(it.id), JSON.stringify(st)]); });
      await pipeline(sets);
      return send(res, 200, { ok: true, changed: sets.length });
    }

    if (b.action === 'backupRecent') {
      // 이사 마무리용 가벼운 백업: 최근 며칠의 별과 그날 통계, 설정만 (저장소 명령 몇십 번)
      const n = Math.min(7, Math.max(1, Number(b.days) || 2));
      const days = Array.from({ length: n }, (_, i) => kstDay(-i));
      const keys = ['config', 'trm:' + new Date().toISOString().slice(0, 7)];
      for (const d of days) keys.push('d:' + d, 'pv:' + d, 'lang:' + d, 'src:' + d, 'uv:' + d);
      const cmds = keys.map(k => /^uv:/.test(k) ? ['PFCOUNT', k] : /^(d|lang|src):/.test(k) ? ['HGETALL', k] : ['GET', k]);
      const vals = await pipeline(cmds);
      const items = keys.map((k, i) => ({ k, type: /^uv:/.test(k) ? 'count' : /^(d|lang|src):/.test(k) ? 'hash' : 'string', v: vals[i], ttl: -1 }))
        .filter(it => it.v !== null && !(Array.isArray(it.v) && !it.v.length));
      return send(res, 200, { next: '0', items, days });
    }

    if (b.action === 'backup') {
      // 이사용 전체 백업: 저장소의 모든 키를 조금씩 나눠 돌려줌 (cursor로 이어 받기)
      // 요청 제한(rl:)과 다시 만들 수 있는 목록(r:, rb:)은 뺌. 방문자 수(uv:)는 숫자로 바꿔 담음.
      const cursor = String(b.cursor || '0');
      const [next, keys] = await redis('SCAN', cursor, 'COUNT', '300');
      const list = (keys || []).filter(k => !/^(rl|r|rb):/.test(k));
      const types = list.length ? await pipeline(list.map(k => ['TYPE', k])) : [];
      const cmds = list.map((k, i) => {
        if (/^uv:/.test(k)) return ['PFCOUNT', k];
        const t = types[i];
        if (t === 'hash') return ['HGETALL', k];
        if (t === 'set') return ['SMEMBERS', k];
        if (t === 'list') return ['LRANGE', k, '0', '-1'];
        if (t === 'zset') return ['ZRANGE', k, '0', '-1', 'WITHSCORES'];
        return ['GET', k];
      });
      const vals = cmds.length ? await pipeline(cmds) : [];
      const ttls = list.length ? await pipeline(list.map(k => ['TTL', k])) : [];
      const items = list.map((k, i) => ({ k, type: /^uv:/.test(k) ? 'count' : types[i], v: vals[i], ttl: Number(ttls[i]) }));
      return send(res, 200, { next: String(next), items });
    }

    if (b.action === 'delete') {
      const items = Array.isArray(b.items) ? b.items.slice(0, 500) : [];
      const cmds = items.filter(it => isDay(it.day) && it.id).map(it => ['HDEL', 'd:' + it.day, String(it.id)]);
      await pipeline(cmds);
      return send(res, 200, { ok: true, deleted: cmds.length });
    }

    send(res, 400, { error: 'unknown_action' });
  } catch (e) {
    fail(res, e);
  }
}
