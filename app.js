/* ===== 配置 ===== */
const API_URL = "/api/standings";   // Pages Function：服务端聚合 + KV 缓存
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

/* ================= 工具 ================= */
const esc = s => String(s).replace(/[&<>"]/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ================= F1 数据（1 个请求拿全部） ================= */
async function loadF1() {
  const [dBody, cBody, rBody] = ["#driver-standings tbody", "#constructor-standings tbody", "#latest-race tbody"]
    .map(sel => document.querySelector(sel));
  dBody.innerHTML = cBody.innerHTML = rBody.innerHTML =
    `<tr><td colspan="4" style="color:var(--text-dim)">数据加载中…（首次可能需数秒）</td></tr>`;

  try {
    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = await res.json();

    // 车手榜
    dBody.innerHTML = data.driverStandings.map((d, i) => `
      <tr class="${i < 3 ? "top-3" : ""}">
        <td class="pos">${i + 1}</td>
        <td>${esc(d.name)}</td>
        <td class="team">${esc(d.team)}</td>
        <td class="pts">${d.pts}</td>
      </tr>`).join("");

    // 车队榜
    cBody.innerHTML = data.constructorStandings.map((c, i) => `
      <tr class="${i < 3 ? "top-3" : ""}">
        <td class="pos">${i + 1}</td>
        <td colspan="2">${esc(c.team)}</td>
        <td class="pts">${c.pts}</td>
      </tr>`).join("");

    // 最近一站正赛
    rBody.innerHTML =
      `<tr><td colspan="4" style="color:var(--accent);font-weight:600;padding-bottom:10px">${esc(data.latest.title)}</td></tr>` +
      data.latest.results.map(r => `
        <tr class="${r.position <= 3 ? "top-3" : ""}">
          <td class="pos">${r.position}</td>
          <td>${esc(r.name)}</td>
          <td class="team">${esc(r.team)}</td>
          <td class="pts">${r.points}</td>
        </tr>`).join("");
  } catch (e) {
    console.error("F1 数据加载失败", e);
    const msg = `<tr><td colspan="4" style="color:var(--text-dim)">数据加载失败：${esc(e.message)}，请稍后刷新</td></tr>`;
    dBody.innerHTML = cBody.innerHTML = rBody.innerHTML = msg;
  }
}

loadF1();

/* ================= TodoList（服务端同步版） ================= */
let todoKey = localStorage.getItem("todo_key");  // 访问口令，只存浏览器
let todos = [];
let todoLoaded = false;                          // 服务器数据拉取成功后才双向同步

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

// 每次变动：本地立即存（兜底），再异步推整个列表到服务器
async function saveTodos() {
  localStorage.setItem(TODO_KEY, JSON.stringify(todos));
  if (!todoLoaded) return;
  try {
    const res = await fetch("/api/todos", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-todo-key": todoKey },
      body: JSON.stringify({ todos }),
    });
    if (res.status === 401) handleBadKey();
  } catch (e) { console.error("Todo 同步失败（本地已保存）", e); }
}

function handleBadKey() {
  alert("Todo 口令不对，请重新输入");
  localStorage.removeItem("todo_key");
  todoKey = null;
  todoLoaded = false;
  initTodos();  // 重新弹输入框
}

async function syncTodos() {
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
    }
    renderTodos();
  } catch (e) {
    console.error("Todo 拉取失败", e);
    // 拉不到就用本地数据兜底，先保证可用
    todos = JSON.parse(localStorage.getItem(TODO_KEY) || "[]");
    renderTodos();
  }
}

async function initTodos() {
  if (!todoKey) {
    const input = prompt("首次使用：请设置你的 Todo 访问口令\n（自定一串字符，用于跨设备同步，别忘了它）");
    if (!input) { renderTodos(); return; }  // 用户取消：只用本地模式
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

initTodos();
