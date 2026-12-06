import crypto from 'node:crypto';
import { clientIp, allow, json, fail, body, kvSet, sec } from '../../lib/core.js';

// 쪽지·주제 번역 (DeepL). 같은 문장은 언어별로 한 번만 번역해서 저장해 둡니다. (메인 하늘 전용)
// 환경변수: DEEPL_API_KEY (없으면 번역 없이 원문을 돌려줌)
//           TRANSLATE_MONTHLY_CHARS (한 달 번역 글자 상한, 넣었을 때만 적용)
const TARGETS = new Set(['AR', 'BG', 'CS', 'DA', 'DE', 'EL', 'EN-GB', 'EN-US', 'ES', 'ET', 'FI', 'FR', 'HE', 'HU', 'ID', 'IT', 'JA', 'KO',
  'LT', 'LV', 'NB', 'NL', 'PL', 'PT-BR', 'PT-PT', 'RO', 'RU', 'SK', 'SL', 'SV', 'TH', 'TR', 'UK', 'VI', 'ZH-HANS', 'ZH-HANT']);
const TTL = 60 * 86400;
const h = (t, s) => 'tr:' + t + ':' + crypto.createHash('sha1').update(s).digest('base64url');
const hs = s => 'trsrc:' + crypto.createHash('sha1').update(s).digest('base64url');
const month = () => new Date().toISOString().slice(0, 7);

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  try {
    const KEY = env.DEEPL_API_KEY || '';
    const CAP = Number(env.TRANSLATE_MONTHLY_CHARS) || Infinity;
    const { texts, target } = await body(request);
    if (!TARGETS.has(target) || !Array.isArray(texts)) return json({ error: 'bad_request' }, 400);
    const list = [...new Set(texts.filter(s => typeof s === 'string' && s.trim()).map(s => s.slice(0, 200)))].slice(0, 50);
    if (!list.length) return json({ t: {} });
    if (!(await allow(env, 'tr:' + clientIp(request), 40, 60))) return json({ error: 'slow_down' }, 429);

    const out = {}, src = {};
    // D1은 한 문장에 값 100개까지라 두 번에 나눠 읽음
    const q = ks => env.DB.prepare(`SELECT k,v FROM kv WHERE (exp IS NULL OR exp>?1) AND k IN (${ks.map((_, i) => '?' + (i + 2)).join(',')})`).bind(sec(), ...ks);
    const got = await env.DB.batch([q(list.map(s => h(target, s))), q(list.map(s => hs(s)))]);
    const m = Object.fromEntries(got.flatMap(g => g.results).map(r => [r.k, r.v]));
    const miss = [];
    list.forEach(s => { const sv = m[hs(s)]; if (typeof sv === 'string') src[s] = sv;
      const tv = m[h(target, s)]; if (typeof tv === 'string') out[s] = tv; else miss.push(s); });

    if (miss.length && KEY) {
      const chars = miss.reduce((a, s) => a + s.length, 0);
      const mk = 'trm:' + month();
      const r0 = await env.DB.prepare('SELECT v FROM kv WHERE k=?1').bind(mk).first();
      const used = Number(r0 && r0.v) || 0;
      if (used + chars <= CAP) {
        await kvSet(env, mk, used + chars, 40 * 86400);
        const hosts = KEY.endsWith(':fx') ? ['https://api-free.deepl.com', 'https://api.deepl.com'] : ['https://api.deepl.com', 'https://api-free.deepl.com'];
        const call = host => fetch(host + '/v2/translate', {
          method: 'POST',
          headers: { Authorization: 'DeepL-Auth-Key ' + KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: miss, target_lang: target }),
        });
        let r = await call(hosts[0]);
        if (r.status === 403) r = await call(hosts[1]);
        if (r.ok) {
          const j = await r.json();
          const base = target.split('-')[0];
          const save = [];
          const put = (k, v) => env.DB.prepare('INSERT INTO kv(k,v,exp) VALUES(?1,?2,?3) ON CONFLICT(k) DO UPDATE SET v=excluded.v, exp=excluded.exp').bind(k, v, sec() + TTL);
          (j.translations || []).forEach((t, i) => {
            const src0 = miss[i];
            const det = String(t.detected_source_language || '').toUpperCase();
            const val = det === base ? src0 : String(t.text || src0).slice(0, 300);
            out[src0] = val;
            save.push(put(h(target, src0), val));
            if (det) { src[src0] = det; save.push(put(hs(src0), det)); }
          });
          if (save.length) await env.DB.batch(save);
        } else {
          console.error('deepl', r.status, await r.text().catch(() => ''));
        }
      }
    }
    return json({ t: out, s: src });
  } catch (e) {
    return fail(e);
  }
}
