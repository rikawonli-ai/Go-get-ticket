const test = require("node:test");
const assert = require("node:assert/strict");
const { createStore } = require("../server");

test("完整流程：排队、放行、锁票、下单、支付和出票", () => {
  const store = createStore();
  const session = store.joinQueue("小李");
  assert.equal(store.snapshot(session.id).queuePosition, 1);
  store.admitNext();
  const lock = store.lockTicket(session.id, "vip", 1);
  assert.equal(store.state.tiers[0].available, 1);
  const order = store.createOrder(session.id, "李同学");
  const paid = store.pay(order.id, "pay-once");
  assert.equal(paid.status, "PAID");
  assert.match(paid.ticketCode, /^TICKET-/);
  assert.equal(store.state.locks.get(lock.id).status, "SOLD");
});

test("库存锁超时后释放，并关闭待支付订单", () => {
  let time = 1_000;
  const store = createStore({ now: () => time, lockTtlMs: 500 });
  const session = store.joinQueue("学习者");
  store.admitNext();
  store.lockTicket(session.id, "a", 2);
  const order = store.createOrder(session.id, "测试观众");
  assert.equal(store.state.tiers[1].available, 2);
  time += 501;
  store.releaseExpired();
  assert.equal(store.state.tiers[1].available, 4);
  assert.equal(store.state.orders.get(order.id).status, "CLOSED");
});

test("重复锁票和重复支付保持幂等", () => {
  const store = createStore();
  const session = store.joinQueue("学习者");
  store.admitNext();
  const firstLock = store.lockTicket(session.id, "b", 1);
  const secondLock = store.lockTicket(session.id, "b", 1);
  assert.equal(firstLock.id, secondLock.id);
  assert.equal(store.state.tiers[2].available, 5);
  const order = store.createOrder(session.id, "测试观众");
  const firstPay = store.pay(order.id, "same-key");
  const secondPay = store.pay(order.id, "same-key");
  assert.equal(firstPay.ticketCode, secondPay.ticketCode);
});

test("未获得资格不能锁票", () => {
  const store = createStore();
  const session = store.joinQueue("学习者");
  assert.throws(() => store.lockTicket(session.id, "vip", 1), /购买资格/);
});
