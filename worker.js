// Cloudflare Workers 입구: /api/* 와 /n/* 는 서버 기능으로, 나머지는 public/ 정적 파일로 보냄
import * as stars from './functions/api/stars.js';
import * as star from './functions/api/star.js';
import * as state from './functions/api/state.js';
import * as hit from './functions/api/hit.js';
import * as del from './functions/api/delete.js';
import * as admin from './functions/api/admin.js';
import * as translate from './functions/api/translate.js';
import * as roomCreate from './functions/api/room/create.js';
import * as roomState from './functions/api/room/state.js';
import * as roomStar from './functions/api/room/star.js';
import * as roomDelete from './functions/api/room/delete.js';
import * as roomAdmin from './functions/api/room/admin.js';
import * as roomPage from './functions/n/[id].js';

const ROUTES = {
  '/api/stars': stars, '/api/star': star, '/api/state': state, '/api/hit': hit, '/api/delete': del,
  '/api/admin': admin, '/api/translate': translate,
  '/api/room/create': roomCreate, '/api/room/state': roomState, '/api/room/star': roomStar,
  '/api/room/delete': roomDelete, '/api/room/admin': roomAdmin,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    let mod = ROUTES[path], params = {};
    const m = /^\/n\/([^/]+)$/.exec(path);
    if (!mod && m) { mod = roomPage; params = { id: m[1] }; }
    if (!mod) {
      if (path.startsWith('/api/')) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      return env.ASSETS.fetch(request);
    }
    const name = 'onRequest' + request.method[0] + request.method.slice(1).toLowerCase();
    const h = mod[name] || mod.onRequest;
    if (!h) return new Response('method not allowed', { status: 405 });
    return h({ request, env, params, waitUntil: p => ctx.waitUntil(p) });
  },
};
