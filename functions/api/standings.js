// Pages Function：F1 数据聚合（OpenF1 官方接口），结果缓存进 KV
// v3（12-12）：智能 TTL——平时缓存 7 天，比赛周末（正赛 ±3 天）缓存 10 分钟
// v2：429/5xx 指数退避重试；三样数据齐才接受该场次
const OPENF1 = "https://api.openf1.org/v1";
const NORMAL_TTL = 7 * 24 * 60 * 60 * 1000;   // 平时：7 天
const WEEKEND_TTL = 10 * 60 * 1000;           // 比赛周末：10 分钟
const WEEKEND_WINDOW = 3 * 24 * 60 * 60 * 1000; // 正赛前 3 天 ~ 后 3 天算比赛周末

// 429/5xx 指数退避重试：OpenF1 免费档 3 req/s、30 req/min，按出口 IP 限流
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

// 根据缓存里记录的下一场正赛时间，决定当前该用哪档 TTL
function effectiveTtl(data) {
  if (!data || !data.nextRaceAt) return NORMAL_TTL;   // 赛季结束：永远走平时档
  const dist = Math.abs(Date.now() - new Date(data.nextRaceAt).getTime());
  return dist < WEEKEND_WINDOW ? WEEKEND_TTL : NORMAL_TTL;
}

async function aggregate() {
  const year = new Date().getFullYear();
  const [races, sprints, meetings] = await Promise.all([
    fetchJson(`${OPENF1}/sessions?year=${year}&session_name=Race`),
    fetchJson(`${OPENF1}/sessions?year=${year}&session_name=Sprint`),
    fetchJson(`${OPENF1}/meetings?year=${year}`),
  ]);
  // 剩余最多可拿积分：正赛 25/场 + 冲刺赛 8/场（用于"前三锁定"与"理论最高"判定）
  const nowMs = Date.now();
  const maxRemaining =
    races.filter(s => !s.is_cancelled && new Date(s.date_start) > nowMs).length * 25 +
    sprints.filter(s => !s.is_cancelled && new Date(s.date_start) > nowMs).length * 8;
  const meetingName = new Map(meetings.map(m => [m.meeting_key, m.meeting_name]));
  const sessions = races
    .filter(s => !s.is_cancelled && new Date(s.date_start) <= new Date())
    .sort((a, b) => a.date_start.localeCompare(b.date_start));
  if (!sessions.length) throw new Error(`${year} 赛季还没有已结束的正赛`);

  // 下一场正赛（缓存里带上它，供 TTL 决策；赛历无下一场则为 null）
  const next = races
    .filter(s => !s.is_cancelled && new Date(s.date_start) > new Date())
    .sort((a, b) => a.date_start.localeCompare(b.date_start))[0];
  const nextRace = next
    ? { title: meetingName.get(next.meeting_key) || next.location, date: next.date_start.slice(0, 10) }
    : null;

  // 从最新一场往回找：车手榜 + 本站成绩齐全才采用（最多回看 3 场）
  // 注意：不用 championship_teams（该 beta 接口缺阿布扎比站数据），车队榜由车手积分聚合
  let pick = null;
  for (let i = sessions.length - 1; i >= Math.max(0, sessions.length - 3); i--) {
    const s = sessions[i];
    const [dr, sr] = await Promise.all([
      fetchJson(`${OPENF1}/championship_drivers?session_key=${s.session_key}`).catch(() => []),
      fetchJson(`${OPENF1}/session_result?session_key=${s.session_key}`).catch(() => []),
    ]);
    if (dr.length && sr.length) { pick = { s, dr, sr }; break; }
  }
  if (!pick) throw new Error("OpenF1 官方成绩尚未发布（正赛结束后几分钟才更新，请稍后再试）");

  const drivers = await fetchJson(`${OPENF1}/drivers?session_key=${pick.s.session_key}`);
  const info = new Map(drivers.map(d => [d.driver_number, {
    name: d.full_name || `#${d.driver_number}`,
    team: d.team_name || "—",
  }]));
    // 旧车号/代打车手不在本站名单里（31 Ocon、22 Tsunoda、50 Hirakawa 等）：
  // 按车号反查全历史，取最近一次有车队信息的那条补上
  for (const n of pick.dr.map(r => r.driver_number).filter(n => !info.has(n))) {
    const hist = await fetchJson(`${OPENF1}/drivers?driver_number=${n}`).catch(() => []);
    const last = hist.filter(d => d.team_name).sort((a, b) => a.session_key - b.session_key).at(-1);
    if (last) info.set(n, { name: last.full_name || `#${n}`, team: last.team_name });
  }
  const meta = n => info.get(n) || { name: `#${n}`, team: "—" };

  // OpenF1 没有完赛时间：尝试从 Ergast 系（jolpi.ca）按车号+日期合并 Time 字段
  // 拿不到就静默降级——前端会隐藏时间列
  const ergastTimes = new Map();
  try {
    const er = await fetchJson(`https://api.jolpi.ca/ergast/f1/current/results.json?limit=100`)
      .catch(() => null);
    const race = er?.MRData?.RaceTable?.Races?.at(-1);
    if (race && race.date === pick.s.date_start.slice(0, 10)) {
      for (const r of race.Results) {
        if (r.Time?.time) ergastTimes.set(Number(r.number), r.Time.time);
      }
    }
  } catch { /* 时间列降级隐藏 */ }

  const results = pick.sr
    .map(r => ({
      position: r.position === null
        ? (r.dsq ? "DSQ" : r.dns ? "DNS" : "DNF")
        : r.position,
      points: num(r.points),
      time: ergastTimes.get(r.driver_number) ?? null,
      ...meta(r.driver_number),
    }))
    .sort((a, b) => (typeof a.position === "number" ? a.position : 999) -
                     (typeof b.position === "number" ? b.position : 999));

  return {
    updatedAt: new Date().toISOString(),
    nextRaceAt: next ? next.date_start : null,   // ISO 时间串，TTL 决策用
    nextRace,                                     // 人类可读，留给前端展示用
    latest: {
      title: `${meetingName.get(pick.s.meeting_key) || pick.s.location} · ${pick.s.country_name} · ${pick.s.date_start.slice(0, 10)}`,
      hasTime: results.some(r => r.time),         // 没时间数据时前端隐藏该列
      results,
    },
    driverStandings: (() => {
      const rows = pick.dr
        .sort((a, b) => a.position_current - b.position_current)
        .map(r => ({ ...meta(r.driver_number), pts: num(r.points_current), locked: false }));
      // 锁定判定：积分 > 下一名当前积分 + 剩余最多可拿积分 → 这个名次板上钉钉
      // max = 理论最高（当前 + 剩余最多），gap = 距榜首
      const leader = rows[0]?.pts ?? 0;
      rows.forEach((d, i) => {
        const next = rows[i + 1];
        d.locked = next ? d.pts > next.pts + maxRemaining : false;
        d.max = num(d.pts + maxRemaining);
        d.gap = num(Math.max(0, leader - d.pts));
      });
      return rows;
    })(),
    // 车队榜由车手积分按队聚合（= 两名车手之和，与官方口径一致；
    // 不依赖 championship_teams——该 beta 接口缺阿布扎比站数据）
    constructorStandings: (() => {
      const byTeam = new Map();
      for (const r of pick.dr) {
        const team = meta(r.driver_number).team;
        if (team === "—") continue;   // 反查也失败的车手不并入车队榜
        byTeam.set(team, (byTeam.get(team) || 0) + num(r.points_current));
      }
      return [...byTeam.entries()].sort((a, b) => b[1] - a[1])
        .map(([team, pts]) => ({ team, pts }));
    })(),
  };
}

export async function onRequestGet({ env }) {
  try {
    const hit = await env.F1_KV.get("standings", "json");
    if (hit && Date.now() - hit.cachedAt < effectiveTtl(hit.data)) {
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