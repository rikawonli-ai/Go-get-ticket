"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, "public");
const LOCK_TTL_MS = Number(process.env.LOCK_TTL_MS || 90_000);

function createStore(options = {}) {
  const now = options.now || (() => Date.now());
  const lockTtlMs = options.lockTtlMs || LOCK_TTL_MS;
  const state = {
    event: {
      id: "echo-2026-shanghai",
      title: "ECHO 2026 · 教学演唱会",
      venue: "上海 · 星光体育馆（虚构）",
      date: "2026-10-18 19:30",
      saleAt: "教学模式：随时开售"
    },
    tiers: [
      { id: "vip", name: "内场 VIP", price: 1280, total: 2, available: 2 },
      { id: "a", name: "看台 A 区", price: 680, total: 4, available: 4 },
      { id: "b", name: "看台 B 区", price: 380, total: 6, available: 6 }
    ],
    queue: [],
    sessions: new Map(),
    locks: new Map(),
    orders: new Map()
  };

  const id = (prefix) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

  function releaseExpired() {
    const current = now();
    for (const [lockId, lock] of state.locks) {
      if (lock.status !== "LOCKED" || lock.expiresAt > current) continue;
      lock.status = "EXPIRED";
      const tier = state.tiers.find((item) => item.id === lock.tierId);
      tier.available += lock.quantity;
      if (lock.orderId) {
        const order = state.orders.get(lock.orderId);
        if (order && order.status === "PENDING_PAYMENT") order.status = "CLOSED";
      }
    }
  }

  function snapshot(sessionId) {
    releaseExpired();
    const session = state.sessions.get(sessionId);
    const queueIndex = state.queue.indexOf(sessionId);
    const order = [...state.orders.values()].find((item) => item.sessionId === sessionId);
    const lock = [...state.locks.values()].find(
      (item) => item.sessionId === sessionId && item.status === "LOCKED"
    );
    return {
      event: state.event,
      tiers: state.tiers,
      session: session || null,
      queuePosition: queueIndex >= 0 ? queueIndex + 1 : null,
      lock: lock || null,
      order: order || null,
      serverTime: now()
    };
  }

  function joinQueue(name) {
    const sessionId = id("session");
    const session = {
      id: sessionId,
      name: String(name || "学习者").slice(0, 30),
      status: "QUEUED",
      joinedAt: now()
    };
    state.sessions.set(sessionId, session);
    state.queue.push(sessionId);
    return session;
  }

  function admitNext() {
    const sessionId = state.queue.shift();
    if (!sessionId) throw new Error("队列为空");
    const session = state.sessions.get(sessionId);
    session.status = "ADMITTED";
    session.admittedAt = now();
    return session;
  }

  function lockTicket(sessionId, tierId, quantity = 1) {
    releaseExpired();
    const session = state.sessions.get(sessionId);
    const activeLock = [...state.locks.values()].find(
      (item) => item.sessionId === sessionId && item.status === "LOCKED"
    );
    if (activeLock) return activeLock;
    if (!session || session.status !== "ADMITTED") throw new Error("请先获得购买资格");
    if (![1, 2].includes(quantity)) throw new Error("教学系统每单限购 1–2 张");
    const tier = state.tiers.find((item) => item.id === tierId);
    if (!tier) throw new Error("票档不存在");
    if (tier.available < quantity) throw new Error("库存不足");

    // JavaScript 单进程事件循环内同步完成检查与扣减，演示“原子锁票”。
    tier.available -= quantity;
    const lock = {
      id: id("lock"), sessionId, tierId, quantity,
      status: "LOCKED", createdAt: now(), expiresAt: now() + lockTtlMs
    };
    state.locks.set(lock.id, lock);
    session.status = "LOCKED";
    return lock;
  }

  function createOrder(sessionId, attendee) {
    releaseExpired();
    const existing = [...state.orders.values()].find((item) => item.sessionId === sessionId);
    if (existing) return existing;
    const lock = [...state.locks.values()].find(
      (item) => item.sessionId === sessionId && item.status === "LOCKED"
    );
    if (!lock) throw new Error("没有有效的库存锁");
    if (!attendee || String(attendee).trim().length < 2) throw new Error("请输入观演人姓名");
    const tier = state.tiers.find((item) => item.id === lock.tierId);
    const order = {
      id: id("order"), sessionId, lockId: lock.id,
      attendee: String(attendee).trim().slice(0, 30),
      tierId: tier.id, tierName: tier.name, quantity: lock.quantity,
      amount: tier.price * lock.quantity, status: "PENDING_PAYMENT", createdAt: now()
    };
    state.orders.set(order.id, order);
    lock.orderId = order.id;
    return order;
  }

  function pay(orderId, idempotencyKey) {
    releaseExpired();
    const order = state.orders.get(orderId);
    if (!order) throw new Error("订单不存在");
    if (!idempotencyKey) throw new Error("缺少幂等键");
    if (order.status === "PAID") return order;
    if (order.status !== "PENDING_PAYMENT") throw new Error("订单已关闭或不可支付");
    const lock = state.locks.get(order.lockId);
    if (!lock || lock.status !== "LOCKED") throw new Error("库存锁已过期");
    order.status = "PAID";
    order.paidAt = now();
    order.paymentKey = idempotencyKey;
    order.ticketCode = `TICKET-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    lock.status = "SOLD";
    const session = state.sessions.get(order.sessionId);
    session.status = "COMPLETED";
    return order;
  }

  function reset() {
    state.queue.length = 0;
    state.sessions.clear();
    state.locks.clear();
    state.orders.clear();
    for (const tier of state.tiers) tier.available = tier.total;
  }

  return { state, snapshot, joinQueue, admitNext, lockTicket, createOrder, pay, releaseExpired, reset };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 100_000) reject(new Error("请求体过大"));
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("JSON 格式错误")); }
    });
    req.on("error", reject);
  });
}

function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

function createServer(store = createStore()) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const sessionId = req.headers["x-session-id"] || url.searchParams.get("sessionId") || "";
      if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, store.snapshot(sessionId));
      if (req.method === "POST" && url.pathname === "/api/queue/join") {
        const body = await readJson(req);
        return json(res, 201, { session: store.joinQueue(body.name) });
      }
      if (req.method === "POST" && url.pathname === "/api/admin/admit-next") return json(res, 200, { session: store.admitNext() });
      if (req.method === "POST" && url.pathname === "/api/locks") {
        const body = await readJson(req);
        return json(res, 201, { lock: store.lockTicket(sessionId, body.tierId, Number(body.quantity || 1)) });
      }
      if (req.method === "POST" && url.pathname === "/api/orders") {
        const body = await readJson(req);
        return json(res, 201, { order: store.createOrder(sessionId, body.attendee) });
      }
      const payMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/pay$/);
      if (req.method === "POST" && payMatch) {
        return json(res, 200, { order: store.pay(payMatch[1], req.headers["idempotency-key"]) });
      }
      if (req.method === "POST" && url.pathname === "/api/admin/reset") {
        store.reset();
        return json(res, 200, { ok: true });
      }

      const requested = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
      const filePath = path.join(PUBLIC_DIR, safePath);
      if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return json(res, 404, { error: "资源不存在" });
      }
      const ext = path.extname(filePath);
      const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
      res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    } catch (error) {
      json(res, 400, { error: error.message || "请求失败" });
    }
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => console.log(`教学票务系统已启动：http://localhost:${PORT}`));
}

module.exports = { createStore, createServer };
