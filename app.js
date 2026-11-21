/* ===== 配置 ===== */
const API_BASE = "https://api.jolpi.ca/ergast/f1";
const CACHE_KEY = "f1_cache_v1";
const CACHE_TTL = 30 * 60 * 1000; // 半小时内不重复请求
const TODO_KEY = "todo_items_v1";
const VIEW_KEY = "active_view";

/* ================= Tab 切换 ================= */
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

function switchView(view) {
  document.querySelectorAll(".tab").forEach(b =>
    b.classList.toggle("active", b.dataset.view === view));
  document.getElementById("view-f1").classList.toggle("hidden", view !== "f1");
  document.getElementById("view-todo").classList.toggle("hidden", view !== "todo");
  localStorage.setItem(VIEW_KEY, view);
}

switchView(localStorage.getItem(VIEW_KEY) || "f1");

/* ================= F1 数据 ================= */
// 带 localStorage 缓存的封装：半小时内刷新页面不再请求 API
async function fetchF1(path) {
  const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  if (cache[path] && Date.now() - cache[path].time < CACHE_TTL) {
    return cache[path].data;
  }
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) throw new Error(`API ${res.status}`);
  const json = await res.json();
  cache[path] = { time: Date.now(), data: json };
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  return json;
}

const esc = s => String(s).replace(/[&<>"]/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function loadStandings() {
  try {
    const data = await fetchF1("/current/driverStandings.json");
    const rows = data.MRData.StandingsTable.StandingsLists[0].DriverStandings;
    document.querySelector("#driver-standings tbody").innerHTML = rows.map(r => `
      <tr class="${r.position <= 3 ? "top-3" : ""}">
        <td class="pos">${r.position}</td>
        <td>${esc(r.Driver.givenName)} ${esc(r.Driver.familyName)}</td>
        <td class="team">${esc(r.Constructors[0]?.name || "")}</td>
        <td class="pts">${r.points}</td>
      </tr>`).join("");
  } catch (e) { console.error("车手榜加载失败", e); }
}

async function loadConstructors() {
  try {
    const data = await fetchF1("/current/constructorStandings.json");
    const rows = data.MRData.StandingsTable.StandingsLists[0].ConstructorStandings;
    document.querySelector("#constructor-standings tbody").innerHTML = rows.map(r => `
      <tr class="${r.position <= 3 ? "top-3" : ""}">
        <td class="pos">${r.position}</td>
        <td colspan="2">${esc(r.Constructor.name)}</td>
        <td class="pts">${r.points}</td>
      </tr>`).join("");
  } catch (e) { console.error("车队榜加载失败", e); }
}

async function loadLatestRace() {
  try {
    const data = await fetchF1("/current/results.json?limit=25");
    const race = data.MRData.RaceTable.Races.at(-1); // 当前已赛完的最后一站
    if (!race) return;
    const title = `${race.season} ${race.raceName} · ${race.Circuit.Location.locality}`;
    const header = `<tr><td colspan="4" style="color:var(--accent);font-weight:600;padding-bottom:10px">${esc(title)}</td></tr>`;
    document.querySelector("#latest-race tbody").innerHTML = header + race.Results.map(r => `
      <tr class="${r.position <= 3 ? "top-3" : ""}">
        <td class="pos">${r.position}</td>
        <td>${esc(r.Driver.givenName)} ${esc(r.Driver.familyName)}</td>
        <td class="team">${esc(r.Constructor.name)}</td>
        <td class="pts">${r.points}</td>
      </tr>`).join("");
  } catch (e) { console.error("分站结果加载失败", e); }
}

loadStandings();
loadConstructors();
loadLatestRace();

/* ================= TodoList ================= */
let todos = JSON.parse(localStorage.getItem(TODO_KEY) || "[]");

function saveTodos() { localStorage.setItem(TODO_KEY, JSON.stringify(todos)); }

function renderTodos() {
  const list = document.getElementById("todo-list");
  document.getElementById("todo-empty").style.display = todos.length ? "none" : "block";
  list.innerHTML = todos.map(t => `
    <li class="todo-item ${t.done ? "done" : ""}" data-id="${t.id}">
      <input type="checkbox" ${t.done ? "checked" : ""}>
      <span class="text">${esc(t.text)}</span>
      <button class="del" title="删除">✕</button>
    </li>`).join("");
}

document.getElementById("todo-form").addEventListener("submit", e => {
  e.preventDefault();
  const input = document.getElementById("todo-input");
  const text = input.value.trim();
  if (!text) return;
  todos.push({ id: Date.now(), text, done: false });
  input.value = "";
  saveTodos();
  renderTodos();
});

document.getElementById("todo-list").addEventListener("click", e => {
  const li = e.target.closest(".todo-item");
  if (!li) return;
  const id = Number(li.dataset.id);
  if (e.target.classList.contains("del")) {
    todos = todos.filter(t => t.id !== id);
  } else if (e.target.type === "checkbox") {
    const t = todos.find(t => t.id === id);
    t.done = !t.done;
  } else return;
  saveTodos();
  renderTodos();
});

renderTodos();
