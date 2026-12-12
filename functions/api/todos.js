// Pages Function：Todo 列表服务端存储（KV），用口令保护
// 同一命名空间 F1_KV，key 与 F1 缓存分开
const KV_KEY = "todos";

function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

function getKey(request) {
  return request.headers.get("x-todo-key") || "";
}

function checkAuth(env, request) {
  // env.TODO_KEY 是在 Cloudflare 面板配置的 Secret，不进代码仓库
  return env.TODO_KEY && getKey(request) === env.TODO_KEY;
}

export async function onRequestGet({ env, request }) {
  if (!checkAuth(env, request)) return unauthorized();
  const raw = await env.F1_KV.get(KV_KEY);
  return Response.json({ todos: raw ? JSON.parse(raw) : [] });
}

export async function onRequestPut({ env, request }) {
  if (!checkAuth(env, request)) return unauthorized();
  let body;
  try { body = await request.json(); } catch {
    return Response.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  if (!Array.isArray(body.todos)) {
    return Response.json({ error: "todos 必须是数组" }, { status: 400 });
  }
  // 简单清洗：防注入、限长度、限量
  const cleaned = body.todos.slice(0, 500).map(t => ({
    id: Number(t.id) || Date.now(),
    text: String(t.text).slice(0, 200),
    done: !!t.done,
  }));
  await env.F1_KV.put(KV_KEY, JSON.stringify(cleaned));
  return Response.json({ ok: true, count: cleaned.length });
}