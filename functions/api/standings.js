// Pages Function：F1 数据聚合（OpenF1 官方接口），结果缓存进 KV
// v2（12-12）：429/5xx 指数退避重试（根治冷启动 500）；三样数据齐才接受该场次（根治车队榜空）
const OPENF1 = "https://api.openf1.org/v1";
const CACHE_TTL_MS = 30 * 60 * 1000;

// 429/5xx 指数退避重试：OpenF1 免费档 3 req/s、30 req/min，
// 且按出口 IP 限流——Cloudflare 共享 IP 很容易被别人消耗掉额度
async function fetchJson(url, attempt = 0) {
  const res = await fetch(url, { headers: { "User-Agent": "f1-todo-personal/1.0" } });
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
    return fetchJson(url, attempt + 1);
  }
  if (!res.ok) throw new Error(`OpenF1 HTTP ${res.status}: ${url}`);
  return res.json();
}

const num = p => Math.round(Number(p || 0) * 10) / 10;

async function aggregate() {
  const year = new Date().getFullYear();
  const [races, meetings] = await Promise.all([
    fetchJson(`${OPENF1}/sessions?year=${year}&session_name=Race`),
    fetchJson(`${OPENF1}/meetings?year=${year}`),
  ]);
  const meetingName = new Map(meetings.map(m => [m.meeting_key, m.meeting_name]));
  const sessions = races
    .filter(s => !s.is_cancelled && new Date(s.date_start) <= new Date())
    .sort((a, b) => a.date_start.localeCompare(b.date_start));
  if (!sessions.length) throw new Error(`${year} 赛季还没有已结束的正赛`);

  // 从最新一场往回找：车手榜、车队榜、本站成绩三样都齐全才采用（最多回看 3 场）
  let pick = null;
  for (let i = sessions.length - 1; i >= Math.max(0, sessions.length - 3); i--) {
    const s = sessions[i];
    const [dr, tr, sr] = await Promise.all([
      fetchJson(`${OPENF1}/championship_drivers?session_key=${s.session_key}`).catch(() => []),
      fetchJson(`${OPENF1}/championship_teams?session_key=${s.session_key}`).catch(() => []),
      fetchJson(`${OPENF1}/session_result?session_key=${s.session_key}`).catch(() => []),
    ]);
    if (dr.length && tr.length && sr.length) { pick = { s, dr, tr, sr }; break; }
  }
  if (!pick) throw new Error("OpenF1 官方成绩尚未齐全（正赛结束后几分钟才更新，请稍后再试）");

  const drivers = await fetchJson(`${OPENF1}/drivers?session_key=${pick.s.session_key}`);
  const info = new Map(drivers.map(d => [d.driver_number, {
    name: d.full_name || `#${d.driver_number}`,
    team: d.team_name || "—",
  }]));
  const meta = n => info.get(n) || { name: `#${n}`, team: "—" };

  return {
    updatedAt: new Date().toISOString(),
    latest: {
      title: `${meetingName.get(pick.s.meeting_key) || pick.s.location} · ${pick.s.country_name} · ${pick.s.date_start.slice(0, 10)}`,
      results: pick.sr
        .map(r => ({
          position: r.position === null
            ? (r.dsq ? "DSQ" : r.dns ? "DNS" : "DNF")
            : r.position,
          points: num(r.points),
          ...meta(r.driver_number),
        }))
        .sort((a, b) => (typeof a.position === "number" ? a.position : 999) -
                         (typeof b.position === "number" ? b.position : 999)),
    },
    driverStandings: pick.dr
      .sort((a, b) => a.position_current - b.position_current)
      .map(r => ({ ...meta(r.driver_number), pts: num(r.points_current) })),
    constructorStandings: pick.tr
      .sort((a, b) => a.position_current - b.position_current)
      .map(r => ({ team: r.team_name, pts: num(r.points_current) })),
  };
}

export async function onRequestGet({ env }) {
  try {
    const hit = await env.F1_KV.get("standings", "json");
    if (hit && Date.now() - hit.cachedAt < CACHE_TTL_MS) {
      return Response.json({ ...hit.data, cached: true });
    }
  } catch { /* KV 未绑定：降级现算 */ }

  try {
    const data = await aggregate();
    try {
      await env.F1_KV.put("standings", JSON.stringify({ cachedAt: Date.now(), data }));
    } catch { /* 写失败不影响返回 */ }
    return Response.json({ ...data, cached: false });
  } catch (e) {
    return Response.json(
      { error: e && e.message ? e.message : String(e) },
      { status: 500 }
    );
  }
}