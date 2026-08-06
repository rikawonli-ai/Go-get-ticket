# Go Get Ticket：购票流程教学实验室

这是一个零外部依赖的演唱会购票教学演示。它帮助学习排队、准入、锁库存、订单、模拟支付和出票，不连接任何真实票务平台，也不用于绕过验证码、限购、排队或风控。

## 一分钟启动

要求 Node.js 20 或更高版本：

```bash
npm start
```

打开 <http://localhost:3000>，按页面提示依次操作。运行测试：

```bash
npm test
```

无需执行 `npm install`，项目只使用 Node.js 标准库。

## 你会看到的业务状态

```text
用户：QUEUED → ADMITTED → LOCKED → COMPLETED
库存：AVAILABLE → LOCKED → SOLD
                       ↘ EXPIRED → AVAILABLE
订单：PENDING_PAYMENT → PAID
                    ↘ CLOSED
```

1. **加入队列**：开售流量先进入缓冲层。
2. **获得资格**：只有被放行的会话能够访问库存。
3. **锁票**：同步执行库存检查和扣减；默认锁定 90 秒。
4. **创建订单**：订单绑定库存锁和观演人。
5. **模拟支付**：使用幂等键，重复通知不会重复出票。

## 项目结构

```text
server.js          HTTP API、内存状态与静态文件服务
public/index.html  教学操作页面
public/app.js      前端流程与状态展示
public/styles.css  响应式视觉样式
test/store.test.js 核心领域逻辑测试
```

## API 流程

| 方法 | 地址 | 作用 |
|---|---|---|
| `POST` | `/api/queue/join` | 加入队列 |
| `POST` | `/api/admin/admit-next` | 教学模式放行队首 |
| `POST` | `/api/locks` | 原子锁定票档库存 |
| `POST` | `/api/orders` | 创建订单 |
| `POST` | `/api/orders/:id/pay` | 模拟支付成功 |
| `GET` | `/api/state` | 查看当前学习状态 |
| `POST` | `/api/admin/reset` | 重置实验 |

除加入队列外，请求通过 `X-Session-Id` 传递学习会话。支付接口还需要 `Idempotency-Key`。

## 为什么目前只用于教学

- 数据只在内存中，服务重启后清空。
- 管理接口没有身份认证。
- 单进程内的同步扣减只能解释原子性，不能替代生产环境的数据库事务或 Redis Lua 脚本。
- 没有接入实名服务、真实支付、短信、动态电子票或审计系统。
- 没有实现多实例一致性、消息队列、灾备和容量保护。

## 推荐的进阶学习顺序

1. 用 PostgreSQL 保存订单和库存账本，并通过事务防止超卖。
2. 用 Redis 有序集合实现虚拟队列，用 Lua 脚本执行库存预扣。
3. 加入后台定时任务，批量关闭超时订单。
4. 设计支付回调验签、幂等记录与每日对账。
5. 增加登录、角色权限、操作审计、限购和风险控制。
6. 使用 k6 或 Artillery 做并发压测，观察吞吐量与库存一致性。

> 请只在自有或已获授权的系统上测试。不要把本项目改造成第三方平台自动下单工具。
