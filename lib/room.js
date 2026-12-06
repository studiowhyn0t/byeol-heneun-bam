import { dayIn, addDays, dayDiff, isDay, sha, salt, publicStar, rowStar } from './core.js';

// 나만의 밤하늘 공통 규칙
export const ROOM_MAX_STARS = 500;     // 밤하늘 하나에 붙일 수 있는 별
export const ROOM_MAX_DAYS = 7;        // 최대 운영 기간 (시작일 포함)
export const ROOM_KEEP_DAYS = 7;       // 끝난 뒤 볼 수 있는 기간
export const ROOM_START_AHEAD = 30;    // 시작일은 오늘부터 30일 안
export const NAME_MAX = 20, THEME_MAX = 40;

export const isRoomId = r => typeof r === 'string' && /^[a-z2-9]{10}$/.test(r);
export const isRoomPw = p => typeof p === 'string' && /^[a-z0-9]{4}$/.test(p);
export const normPw = p => String(p || '').trim().toLowerCase();
export const roomHash = (env, id, pw) => sha(`${salt(env)}|room:${id}|${normPw(pw)}`);

// 밤하늘을 만든 사람이 있는 곳(tz)의 오늘 기준 상태: soon(시작 전) / open(운영 중) / closed(끝, 볼 수만 있음) / gone(사라짐)
export function roomStatus(room, today = dayIn(room.tz || 'Asia/Seoul')) {
  if (today < room.start_day) return 'soon';
  if (today <= room.end_day) return 'open';
  if (today <= room.purge_day) return 'closed';
  return 'gone';
}

export function checkDates(start, end, today) {
  if (!isDay(start) || !isDay(end)) return 'date';
  if (start < today) return 'date_past';
  if (dayDiff(today, start) > ROOM_START_AHEAD) return 'date_far';
  if (end < start) return 'date_order';
  if (dayDiff(start, end) + 1 > ROOM_MAX_DAYS) return 'date_long';
  return null;
}
export const purgeOf = end => addDays(end, ROOM_KEEP_DAYS);

export async function loadRoom(env, id) {
  if (!isRoomId(id)) return null;
  const r = await env.DB.prepare('SELECT id,name,theme,start_day,end_day,purge_day,lang,admin_hash,tz FROM rooms WHERE id=?1').bind(id).first();
  if (!r || roomStatus(r) === 'gone') return null;
  return r;
}

export const roomPublic = (r, count) => ({
  id: r.id, name: r.name, theme: r.theme, start: r.start_day, end: r.end_day, until: r.purge_day,
  lang: r.lang, tz: r.tz || 'Asia/Seoul', status: roomStatus(r), count, max: ROOM_MAX_STARS,
});

export async function roomStars(env, id, withHidden) {
  const q = withHidden
    ? env.DB.prepare('SELECT data FROM room_stars WHERE room_id=?1 ORDER BY t DESC LIMIT ?2')
    : env.DB.prepare('SELECT data FROM room_stars WHERE room_id=?1 AND hidden=0 ORDER BY t DESC LIMIT ?2');
  const r = await q.bind(id, ROOM_MAX_STARS).all();
  return r.results.map(x => rowStar(x)).filter(Boolean).map(publicStar);
}
export async function roomCount(env, id) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM room_stars WHERE room_id=?1').bind(id).first();
  return Number(r && r.n) || 0;
}
