/* ===== 配置 ===== */
const API_URL = "/api/standings";   // Pages Function：服务端聚合 + KV 智能缓存
const TODO_KEY = "todo_items_v1";   // localStorage 兜底
const VIEW_KEY = "active_view";
const LANG_KEY = "site_lang";

/* ================= i18n ================= */
const T = {
  zh: {
    m1desc: "赛季积分榜 · 最近一站正赛 · 比赛周末自动加速更新",
    m2desc: "云端备忘 · 跨设备同步 · 一个方框标记完成",
    m3desc: "想加什么告诉我：相册、书签、计时器、小游戏…",
    f1drivers: "车手积分榜",
    f1teams: "车队积分榜",
    f1latest: "最近一站 · 正赛结果",
    txtempty: "空的。添加第一行。",
    addline: "add a line…",
    syncing: "syncing…",
    synced: "synced",
    offline: "offline · local only",
    local: "local",
    rows: (n, m) => `${n} 行 · 已完成 ${m}`,
    promptKey: "首次使用：请设置你的 TXT 访问口令\n（自定一串字符，用于跨设备同步，别忘了它）",
    badKey: "口令不对，请重新输入",
    loading: "loading…",
    loadFail: m => `数据加载失败：${m}，请稍后刷新`,
  },
  en: {
    m1desc: "season standings · latest race · auto-faster on race weekends",
    m2desc: "cloud notes · cross-device sync · one box marks done",
    m3desc: "tell me what's next: gallery, bookmarks, timer, games…",
    f1drivers: "Driver Standings",
    f1teams: "Constructor Standings",
    f1latest: "Latest Race · Results",
    txtempty: "empty. add the first line.",
    addline: "add a line…",
    syncing: "syncing…",
    synced: "synced",
    offline: "offline · local only",
    local: "local",
    rows: (n, m) => `${n} lines · ${m} done`,
    promptKey: "First time: set your TXT access key\n(any string you invent, for cross-device sync — don't forget it)",
    badKey: "Wrong key, please re-enter",
    loading: "loading…",
    loadFail: m => `failed to load: ${m}, please refresh later`,
  },
};

let lang = localStorage.getItem(LANG_KEY) || "en";
const t = k => T[lang][k];

function applyLang() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const v = T[lang][el.dataset.i18n];
    if (v != null) el.innerHTML = v;
  });
  document.querySelectorAll("[data-i18n-ph]").forEach(el => {
    const v = T[lang][el.dataset.i18nPh];
    if (v != null) el.placeholder = v;
  });
  document.getElementById("lang-toggle").textContent = lang === "zh" ? "EN" : "中";
  renderTodos();  // 同步状态文字也随语言变
}

document.getElementById("lang-toggle").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  localStorage.setItem(LANG_KEY, lang);
  applyLang();
});

/* ================= Tab / 视图切换（home / f1 / todo） ================= */
function switchView(view) {
  document.querySelectorAll(".tab").forEach(b =>
    b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach(v =>
    v.classList.toggle("hidden", v.id !== `view-${view}`));
  localStorage.setItem(VIEW_KEY, view);
}

document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});
// 首页模块卡片 / logo 也可导航
document.querySelectorAll("[data-view-link]").forEach(el => {
  el.addEventListener("click", () => switchView(el.dataset.viewLink));
});

/* ================= 工具 ================= */
const esc = s => String(s).replace(/[&<>"]/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// 名次行：平行四边形名次芯片（锁定前三金/银/铜），time 仅正赛结果表传入，max/gap 仅车手榜传入
const rkRow = (pos, name, team, pts, cls = "", time = undefined, max = undefined, gap = undefined) => `
  <tr class="${cls}">
    <td class="pos"><span class="rk">${pos}</span></td>
    <td>${esc(name)}</td>
    <td class="team">${esc(team)}</td>
    <td class="pts">${pts}</td>
    ${max !== undefined ? `<td class="max">${max}</td>` : ""}
    ${gap !== undefined ? `<td class="gap">${gap > 0 ? "-" + gap : "—"}</td>` : ""}
    ${time !== undefined ? `<td class="time">${esc(time)}</td>` : ""}
  </tr>`;

/* ================= F1 数据（1 个请求拿全部） ================= */
async function loadF1() {
  const [dBody, cBody, rBody] = ["#driver-standings tbody", "#constructor-standings tbody", "#latest-race tbody"]
    .map(sel => document.querySelector(sel));
  const loading = `<tr><td colspan="4" style="color:var(--ink-dim)">${t("loading")}</td></tr>`;
  dBody.innerHTML = cBody.innerHTML = rBody.innerHTML = loading;

  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = await res.json();

    dBody.innerHTML =
      `<tr class="colhead"><td>POS</td><td>DRIVER</td><td>TEAM</td><td class="pts">PTS</td><td class="max">MAX</td><td class="gap">GAP</td></tr>` +
      data.driverStandings.map((d, i) =>
        rkRow(i + 1, d.name, d.team, d.pts, d.locked ? `p${i + 1}` : "",
          undefined, d.max, d.gap)).join("");

    cBody.innerHTML = data.constructorStandings.map((c, i) =>
      rkRow(i + 1, c.team, "", c.pts, `p${i + 1}`)).join("");

    const hasTime = !!data.latest.hasTime;
    rBody.innerHTML =
      `<tr><td colspan="${hasTime ? 5 : 4}" style="color:var(--accent);font-weight:700;padding-bottom:12px">${esc(data.latest.title)}</td></tr>` +
      (hasTime ? `<tr class="colhead"><td>POS</td><td>DRIVER</td><td>TEAM</td><td style="text-align:right">PTS</td><td class="time">TIME</td></tr>` : "") +
      data.latest.results.map(r =>
        rkRow(r.position, r.name, r.team, r.points,
          typeof r.position === "number" ? `p${r.position}` : "",
          hasTime ? (r.time ?? "—") : undefined)).join("");
  } catch (e) {
    console.error("F1 数据加载失败", e);
    const msg = `<tr><td colspan="4" style="color:var(--ink-dim)">${esc(t("loadFail")(e.message))}</td></tr>`;
    dBody.innerHTML = cBody.innerHTML = rBody.innerHTML = msg;
  }
}

loadF1();

/* ================= Cloud TXT（服务端同步版） ================= */
let todoKey = localStorage.getItem("todo_key");  // 访问口令，只存浏览器
let todos = [];
let todoLoaded = false;

const syncState = document.getElementById("sync-state");
function setSync(text, saving = false) {
  syncState.textContent = text;
  syncState.classList.toggle("saving", saving);
}

function renderTodos() {
  const list = document.getElementById("todo-list");
  document.getElementById("todo-empty").style.display = todos.length ? "none" : "block";
  list.innerHTML = todos.map(todo => `
    <li class="todo-item ${todo.done ? "done" : ""}" data-id="${todo.id}">
      <button class="box" title="done">${todo.done ? "✓" : ""}</button>
      <span class="text">${esc(todo.text)}</span>
      <button class="del" title="del">×</button>
    </li>`).join("");
  const done = todos.filter(x => x.done).length;
  setSync(todoLoaded ? t("rows")(todos.length, done) : t("local"));
}

// 每次变动：本地立即存（兜底），再异步推整个列表到服务器
async function saveTodos() {
  localStorage.setItem(TODO_KEY, JSON.stringify(todos));
  renderTodos();
  if (!todoLoaded) return;
  setSync(t("syncing"), true);
  try {
    const res = await fetch("/api/todos", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-todo-key": todoKey },
      body: JSON.stringify({ todos }),
    });
    if (res.status === 401) return handleBadKey();
    setSync(t("synced"));
    setTimeout(renderTodos, 1200);
  } catch (e) {
    console.error("Todo 同步失败（本地已保存）", e);
    setSync(t("offline"));
  }
}

function handleBadKey() {
  alert(t("badKey"));
  localStorage.removeItem("todo_key");
  todoKey = null;
  todoLoaded = false;
  initTodos();
}

async function syncTodos() {
  setSync(t("syncing"), true);
  try {
    const res = await fetch("/api/todos", { headers: { "x-todo-key": todoKey } });
    if (res.status === 401) return handleBadKey();
    const data = await res.json();
    todos = data.todos || [];
    todoLoaded = true;
    // 首次迁移：服务器是空的，但浏览器里还有旧 localStorage 数据 → 上传
    const legacy = JSON.parse(localStorage.getItem(TODO_KEY) || "[]");
    if (todos.length === 0 && legacy.length > 0) {
      todos = legacy;
      await saveTodos();
      return;
    }
    setSync(t("synced"));
    setTimeout(renderTodos, 1200);
    renderTodos();
  } catch (e) {
    console.error("Todo 拉取失败", e);
    todos = JSON.parse(localStorage.getItem(TODO_KEY) || "[]");
    setSync(t("offline"));
    renderTodos();
  }
}

async function initTodos() {
  if (!todoKey) {
    const input = prompt(t("promptKey"));
    if (!input) { renderTodos(); return; }
    todoKey = input.trim();
    localStorage.setItem("todo_key", todoKey);
  }
  await syncTodos();
}

document.getElementById("todo-form").addEventListener("submit", e => {
  e.preventDefault();
  const input = document.getElementById("todo-input");
  const text = input.value.trim();
  if (!text) return;
  todos.push({ id: Date.now(), text, done: false });
  input.value = "";
  saveTodos();
});

document.getElementById("todo-list").addEventListener("click", e => {
  const li = e.target.closest(".todo-item");
  if (!li) return;
  const id = Number(li.dataset.id);
  const item = todos.find(x => x.id === id);
  if (e.target.classList.contains("del")) {
    todos = todos.filter(x => x.id !== id);
  } else if (e.target.classList.contains("box")) {
    item.done = !item.done;
  } else return;
  saveTodos();
});

/* ================= 初始化（顺序敏感：声明都完成后才执行） ================= */
switchView(localStorage.getItem(VIEW_KEY) || "home");
renderTodos();
initTodos();
applyLang();