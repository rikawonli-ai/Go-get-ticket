const api = async (url, options = {}) => {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (sessionId) headers["X-Session-Id"] = sessionId;
  const response = await fetch(url, { ...options, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "请求失败");
  return data;
};

let sessionId = localStorage.getItem("ticket-session") || "";
let state = null;
let timerHandle = null;

const titles = {
  1: ["第一步：进入虚拟队列", "真实开售时，排队层负责削峰，保护后端库存和订单服务。"],
  2: ["第二步：获得购买资格", "教学模式下点击按钮模拟队列服务放行队首用户。"],
  3: ["第三步：短时锁定库存", "锁票不是售出。倒计时结束前未付款，库存会自动回到可售状态。"],
  4: ["第四步：创建实名订单", "真实业务还会校验身份证、限购规则和重复订单。演示系统只保存姓名。"],
  5: ["第五步：模拟支付与出票", "支付请求携带幂等键；重复点击不会重复出票。"]
};

function currentStep() {
  if (!state?.session) return 1;
  if (state.order?.status === "PAID") return 5;
  if (state.order) return 5;
  if (state.lock) return 4;
  if (state.session.status === "ADMITTED") return 3;
  return 2;
}

function render() {
  document.querySelector("#event-title").textContent = state.event.title;
  document.querySelector("#event-meta").textContent = `${state.event.date} · ${state.event.venue}`;
  document.querySelector("#inventory").innerHTML = state.tiers.map(t => `<div class="ticket-chip ${t.available ? "" : "sold"}"><strong>¥${t.price}</strong>${t.name} · 余 ${t.available}</div>`).join("");
  const step = currentStep();
  document.querySelectorAll("#steps button").forEach((button, index) => {
    button.className = index + 1 < step ? "done" : index + 1 === step ? "active" : "";
  });
  document.querySelector("#stage-title").textContent = titles[step][0];
  document.querySelector("#stage-help").textContent = titles[step][1];
  document.querySelector("#state-view").textContent = JSON.stringify({
    会话状态: state.session?.status || "未加入",
    排队位置: state.queuePosition,
    库存锁: state.lock,
    订单: state.order
  }, null, 2);

  const panel = document.querySelector("#action-panel");
  if (step === 1) panel.innerHTML = `<input id="name" placeholder="输入昵称" maxlength="30"><button class="primary" id="join">加入排队</button>`;
  if (step === 2) panel.innerHTML = `<p>你当前排在第 <strong>${state.queuePosition || "—"}</strong> 位</p><button class="primary" id="admit">模拟放行队首</button>`;
  if (step === 3) panel.innerHTML = `<select id="tier">${state.tiers.map(t => `<option value="${t.id}" ${t.available ? "" : "disabled"}>${t.name} · ¥${t.price} · 剩余 ${t.available}</option>`).join("")}</select><select id="quantity"><option value="1">1 张</option><option value="2">2 张</option></select><button class="primary" id="lock">锁定门票</button>`;
  if (step === 4) panel.innerHTML = `<div class="timer" id="timer">--:--</div><input id="attendee" placeholder="观演人姓名（教学数据）"><button class="primary" id="order">确认订单</button>`;
  if (step === 5 && state.order?.status === "PENDING_PAYMENT") panel.innerHTML = `<div class="timer" id="timer">--:--</div><p>${state.order.tierName} × ${state.order.quantity}，应付 <strong>¥${state.order.amount}</strong></p><button class="primary" id="pay">模拟支付成功</button>`;
  if (step === 5 && state.order?.status === "PAID") panel.innerHTML = `<h3>出票成功 🎫</h3><p>电子票码：<strong>${state.order.ticketCode}</strong></p><p class="muted">真实系统的二维码应动态轮换，不能把这个静态教学票码用于入场。</p>`;
  bindActions();
  startTimer();
}

function bindActions() {
  document.querySelector("#join")?.addEventListener("click", () => act(async () => {
    const data = await api("/api/queue/join", { method: "POST", body: JSON.stringify({ name: document.querySelector("#name").value }) });
    sessionId = data.session.id; localStorage.setItem("ticket-session", sessionId);
  }, "已加入队列"));
  document.querySelector("#admit")?.addEventListener("click", () => act(() => api("/api/admin/admit-next", { method: "POST" }), "队首用户已获得资格"));
  document.querySelector("#lock")?.addEventListener("click", () => act(() => api("/api/locks", { method: "POST", body: JSON.stringify({ tierId: document.querySelector("#tier").value, quantity: Number(document.querySelector("#quantity").value) }) }), "库存已短时锁定"));
  document.querySelector("#order")?.addEventListener("click", () => act(() => api("/api/orders", { method: "POST", body: JSON.stringify({ attendee: document.querySelector("#attendee").value }) }), "订单已创建，等待支付"));
  document.querySelector("#pay")?.addEventListener("click", () => act(() => api(`/api/orders/${state.order.id}/pay`, { method: "POST", headers: { "Idempotency-Key": `demo-${state.order.id}` } }), "模拟支付成功，门票已出票"));
}

async function act(operation, message) {
  try { await operation(); await refresh(); document.querySelector("#message").textContent = message; }
  catch (error) { document.querySelector("#message").textContent = `操作失败：${error.message}`; await refresh(); }
}

function startTimer() {
  clearInterval(timerHandle);
  if (!state.lock) return;
  const update = async () => {
    const seconds = Math.max(0, Math.ceil((state.lock.expiresAt - Date.now()) / 1000));
    const timer = document.querySelector("#timer");
    if (timer) timer.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    if (!seconds) await refresh();
  };
  update(); timerHandle = setInterval(update, 1000);
}

async function refresh() { state = await api(`/api/state?sessionId=${encodeURIComponent(sessionId)}`); render(); }

document.querySelector("#reset").addEventListener("click", async () => {
  await api("/api/admin/reset", { method: "POST" });
  sessionId = ""; localStorage.removeItem("ticket-session"); await refresh();
  document.querySelector("#message").textContent = "实验已重置";
});

refresh().catch(error => document.querySelector("#message").textContent = error.message);
