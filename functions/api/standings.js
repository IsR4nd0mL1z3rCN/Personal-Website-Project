// Pages Function：服务端聚合 F1 数据，结果缓存进 KV（带错误回显版）
const OPENF1 = "https://api.openf1.org/v1";
const POSITION_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const CACHE_TTL_MS = 30 * 60 * 1000;

function pointsOf(r) {
  if (typeof r.points === "number") return r.points;
  const i = r.position - 1;
  return i >= 0 && i < POSITION_POINTS.length ? POSITION_POINTS[i] : 0;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": "f1-todo-personal/1.0" } });
  if (res.status === 429) throw new Error(`OpenF1 限速 429: ${url}`);
  if (!res.ok) throw new Error(`OpenF1 HTTP ${res.status}: ${url}`);
  return res.json();
}

async function pool(items, n, fn) {
  const ret = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const idx = i++;
      ret[idx] = await fn(items[idx]);
    }
  }));
  return ret;
}

async function aggregate() {
  const year = new Date().getFullYear();
  const [races, sprints] = await Promise.all([
    fetchJson(`${OPENF1}/sessions?year=${year}&session_name=Race`),
    fetchJson(`${OPENF1}/sessions?year=${year}&session_name=Sprint`),
  ]);
  const sessions = [...races, ...sprints]
    .filter(s => new Date(s.date_start) <= new Date())
    .sort((a, b) => a.date_start.localeCompare(b.date_start));
  const latest = sessions.filter(s => s.session_name === "Race").at(-1);
  if (!latest) throw new Error(`本赛季还没有已结束的分站（${year} 年 Race session 数为 ${races.length}）`);

  const drivers = await fetchJson(`${OPENF1}/drivers?session_key=${latest.session_key}`);
  const info = new Map(drivers.map(d => [d.driver_number, {
    name: d.full_name || `#${d.driver_number}`,
    team: d.team_name || "—",
  }]));

  const driverPts = new Map();
  const teamPts = new Map();
  const allResults = await pool(sessions, 3, s =>
    fetchJson(`${OPENF1}/results?session_key=${s.session_key}`).catch(() => []));
  sessions.forEach((s, i) => {
    for (const r of allResults[i]) {
      const pts = pointsOf(r);
      const meta = info.get(r.driver_number) || { name: `#${r.driver_number}`, team: "—" };
      const d = driverPts.get(r.driver_number) || { ...meta, pts: 0 };
      d.pts += pts;
      driverPts.set(r.driver_number, d);
      teamPts.set(meta.team, (teamPts.get(meta.team) || 0) + pts);
    }
  });

  const latestResults = allResults[sessions.indexOf(latest)]
    .slice().sort((a, b) => a.position - b.position)
    .map(r => ({
      position: r.position,
      points: pointsOf(r),
      ...(info.get(r.driver_number) || { name: `#${r.driver_number}`, team: "—" }),
    }));

  return {
    updatedAt: new Date().toISOString(),
    latest: {
      title: `${latest.meeting_name} · ${latest.country_name} · ${latest.date_start.slice(0, 10)}`,
      results: latestResults,
    },
    driverStandings: [...driverPts.values()].sort((a, b) => b.pts - a.pts),
    constructorStandings: [...teamPts.entries()].sort((a, b) => b[1] - a[1])
      .map(([team, pts]) => ({ team, pts })),
  };
}

export async function onRequestGet({ env }) {
  try {
    try {
      const hit = await env.F1_KV.get("standings", "json");
      if (hit && Date.now() - hit.cachedAt < CACHE_TTL_MS) {
        return Response.json({ ...hit.data, cached: true });
      }
    } catch { /* KV 未绑定：降级现算 */ }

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