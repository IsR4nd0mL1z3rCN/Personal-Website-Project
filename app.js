// 名次行：光束宽度 = 当前积分 / 榜首积分，最少显示 56px（想改最小宽度改这里的 56px）
const posChip = pos => `<td class="pos"><span class="rk">${pos}</span></td>`;
const gapTxt = g => (g > 0 ? `-${g}` : "—");
const wStyle = (pts, leader) =>
  `style="--w:max(56px, ${leader > 0 ? (pts / leader * 100).toFixed(1) : 0}%)"`;

const driverRow = (d, i, leader) => `
  <tr class="${i < 3 ? `p${i + 1}` : ""}" ${wStyle(d.pts, leader)}>
    ${posChip(i + 1)}
    <td class="name">${esc(d.name)}</td>
    <td class="team">${esc(d.team)}</td>
    <td class="pts">${d.pts}</td>
    <td class="max">${d.max ?? "—"}</td>
    <td class="gap">${gapTxt(d.gap ?? 0)}</td>
  </tr>`;

const constructorRow = (c, i, leader) => `
  <tr class="${i < 3 ? `p${i + 1}` : ""}" ${wStyle(c.pts, leader)}>
    ${posChip(i + 1)}
    <td class="cname">${esc(c.team)}</td>
    <td class="pts">${c.pts}</td>
    <td class="gap">${gapTxt(Math.max(0, leader - c.pts))}</td>
  </tr>`;

const raceRow = (r, hasTime) => `
  <tr class="${typeof r.position === "number" && r.position <= 3 ? `p${r.position}` : ""}">
    ${posChip(r.position)}
    <td class="name">${esc(r.name)}</td>
    <td class="team">${esc(r.team)}</td>
    <td class="pts">${r.points}</td>
    ${hasTime ? `<td class="time">${esc(r.time ?? "—")}</td>` : ""}
  </tr>`;

/* ================= F1 数据（1 个请求拿全部） ================= */
async function loadF1() {
  const dBody = document.querySelector("#driver-standings tbody");
  const cBody = document.querySelector("#constructor-standings tbody");
  const rBody = document.querySelector("#latest-race tbody");
  dBody.innerHTML = cBody.innerHTML = rBody.innerHTML =
    `<tr><td colspan="6" style="color:var(--ink-dim)">${t("loading")}</td></tr>`;

  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = await res.json();

    const dLeader = data.driverStandings[0]?.pts || 0;
    dBody.innerHTML =
      `<tr class="colhead"><td>POS</td><td>DRIVER</td><td>TEAM</td><td class="pts">PTS</td><td class="max">MAX</td><td class="gap">GAP</td></tr>` +
      data.driverStandings.map((d, i) => driverRow(d, i, dLeader)).join("");

    const cLeader = data.constructorStandings[0]?.pts || 0;
    cBody.innerHTML =
      `<tr class="colhead"><td>POS</td><td>CONSTRUCTOR</td><td class="pts">PTS</td><td class="gap">GAP</td></tr>` +
      data.constructorStandings.map((c, i) => constructorRow(c, i, cLeader)).join("");

    const hasTime = !!data.latest.hasTime;
    rBody.innerHTML =
      `<tr><td colspan="${hasTime ? 5 : 4}" style="color:var(--accent);font-weight:700;padding-bottom:12px">${esc(data.latest.title)}</td></tr>` +
      (hasTime ? `<tr class="colhead"><td>POS</td><td>DRIVER</td><td>TEAM</td><td style="text-align:right">PTS</td><td class="time">TIME</td></tr>` : "") +
      data.latest.results.map(r => raceRow(r, hasTime)).join("");
  } catch (e) {
    console.error("F1 数据加载失败", e);
    dBody.innerHTML = cBody.innerHTML = rBody.innerHTML =
      `<tr><td colspan="4" style="color:var(--ink-dim)">${esc(t("loadFail")(e.message))}</td></tr>`;
  }
}

loadF1();