# 开发协作指南

> 最后更新：2026-06-08 | 适用：WorkBuddy 多对话开发模式

本文档教你如何用 WorkBuddy 的**多对话机制**来并行开发微爪书的不同模块，避免所有代码挤在一个对话里导致 Token 爆炸。

---

## 一、核心思路

```
          旧模式（Vibe Coding）              新模式（模块化协作）
    ┌──────────────────────────┐      ┌──────────────────────────┐
    │  一个 WorkBuddy 对话      │      │ 多个 WorkBuddy 对话并行   │
    │  ├─ 改前端               │      │                          │
    │  ├─ 改后端               │      │ 对话A: "M1: AI创作引擎"  │
    │  ├─ 改知识库             │      │ 对话B: "M3: 知识库系统"  │
    │  ├─ 改上传               │      │ 对话C: "M5: 封面设计"    │
    │  ├─ 修 Bug              │      │ 对话D: "M6: 发布中心"    │
    │  └─ ...无限增长          │      │                          │
    │  Token → ∞  💸           │      │ 每个对话专注一个模块 ✅    │
    └──────────────────────────┘      └──────────────────────────┘
```

**关键原则**：一个模块 = 一个对话。对话之间通过 **Git** + **本文档** 同步。

---

## 二、标准开对话流程

### 2.1 开新对话前

决定你要开发哪个模块（参考 `docs/MODULES.md`），然后准备一段**标准开场白**：

```
我正在开发微爪书AI出版平台（book-publish-ai/），
请先读取以下文档了解项目上下文：
1. book-publish-ai/PROJECT.md
2. book-publish-ai/docs/ARCHITECTURE.md
3. book-publish-ai/docs/MODULES.md
4. book-publish-ai/docs/PROGRESS.md

然后帮我把当前代码库完整读到上下文，我接下来要开发 [模块X]。
```

### 2.2 对话命名规范

在 WorkBuddy 中给对话起名时遵循：

| 格式 | 示例 |
|------|------|
| `微爪书-M1-创作引擎-功能描述` | `微爪书-M1-创作引擎-优化缓存策略` |
| `微爪书-M3-知识库-功能描述` | `微爪书-M3-知识库-支持PDF解析` |
| `微爪书-M5-封面设计-功能描述` | `微爪书-M5-封面设计-模板系统` |
| `微爪书-BUG-问题描述` | `微爪书-BUG-修复上传文件名乱码` |

### 2.3 开发过程中

1. **改代码前**：`git pull` 确保是最新（或用 `git log --oneline -5` 确认）
2. **改代码时**：只改本模块的核心文件，不跨模块修改
3. **改完代码**：在对话中自测（如 curl 测试 API）
4. **提交代码**：`git add` + `git commit -m "模块标识: 改动说明"`
5. **更新进度**：修改 `docs/PROGRESS.md` 标记任务完成
6. **记录日志**：更新 `.workbuddy/memory/YYYY-MM-DD.md`

---

## 三、模块隔离规则（防止冲突）

### 3.1 文件归属

每个模块只能修改自己归属的文件。需要修改别人文件时 → 通知对方开对话。

| 模块 | 可修改的文件 | 不可修改的文件 |
|------|-------------|---------------|
| M0 核心框架 | `server/.env`, `server/package.json` | `index.html` |
| M1 创作引擎 | `server/server.js`(AI部分), `index.html`(创作JS) | `server/prompts/` |
| M2 分类系统 | `server/prompts/*.js`, `index.html`(分类JS) | `server/server.js` |
| M3 知识库 | `server/server.js`(KB部分) | `index.html`(非KB部分) |
| M4 素材工坊 | `index.html`(素材工坊部分) | `server/server.js` |
| M5 封面设计 | `index.html`(封面tab) + 新文件 | 基础架构文件 |
| M6 发布中心 | `index.html`(发布tab) + 新文件 | 基础架构文件 |
| M7 前端重构 | 整个`index.html` + 新`src/`目录 | `server/`后端 |

### 3.2 冲突预防三板斧

1. **开对话时**：`git log --oneline -5` 看最近谁改了啥
2. **提交前**：`git fetch && git log origin/master..HEAD --oneline` 看本地是否有别人没看到的提交
3. **冲突了**：优先沟通，确认谁保留谁改动，不要 force push

### 3.3 跨模块接口变更

如果在 M3（知识库）需要给 M1（创作引擎）加新参数：

1. 先在 `ARCHITECTURE.md` 的"关键接口契约"部分更新接口定义
2. M3 对话：实现新接口
3. M1 对话：消费新接口
4. 两个对话都完成后，合并测试

---

## 四、代码拆分路线图（渐进式）

当前 `index.html`（3156行）和 `server.js`（1309行）是单体文件。拆分策略是**渐进式**的，不要求一步到位：

### Phase 1：文档先行（当前阶段）

- [x] 创建全套项目文档
- [ ] 每个模块对话开始时，约定只关注该模块的代码段

### Phase 2：后端拆分（下一个对话即可做）

```
server/
├── server.js          # 精简入口（~200行）
├── routes/
│   ├── chat.js        # /api/chat, /api/generate, /api/cancel
│   ├── kb.js          # /api/kb/* 全部知识库端点
│   └── stats.js       # /api/health, /api/usage
├── services/
│   ├── anthropic.js   # Claude 客户端封装
│   ├── cache.js       # 三层路由 + 缓存
│   ├── kb.js          # 知识库引擎（getSmartKBContext等）
│   └── extract.js     # 文本提取（extractText）
├── middleware/
│   ├── logger.js      # 请求日志
│   └── error.js       # 全局错误处理
├── prompts/           # 不变
└── knowledge-base/    # 不变
```

### Phase 3：前端拆分（M7 模块）

```
src/
├── index.html         # 精简入口（~200行）
├── js/
│   ├── app.js         # state, init, nav
│   ├── chat.js        # 创作引擎（sendMessage, callClaudeAPI, typewriter）
│   ├── kb.js          # 知识库相关
│   ├── materials.js   # 素材工坊相关
│   ├── projects.js    # 项目管理
│   ├── cover.js       # 封面设计（M5）
│   └── publish.js     # 发布中心（M6）
├── css/
│   ├── base.css       # 基础样式、变量
│   ├── components.css # 通用组件
│   └── pages.css      # 页面样式
└── vite.config.js
```

---

## 五、当前阶段（Phase 1）的最佳实践

在代码拆分完成前，**所有对话都面对同一个 index.html 和 server.js**。为了不冲突：

### 方法A：代码段定位法（推荐）

每个对话只修改自己模块对应的代码段。利用文件中的注释分隔符：

```javascript
// server.js 中的分隔
// ===== 知识库 =====
// ... M3 的知识库代码 ...

// ===== AI 路由 =====
// ... M1 的创作引擎代码 ...
```

```javascript
// index.html 中的分隔
// =============================================
// 素材上传（真实上传到知识库）
// =============================================
// ... M4 的素材工坊代码 ...

// =============================================
// AI 创作引擎
// =============================================
// ... M1 的创作引擎代码 ...
```

### 方法B：功能分支法

```bash
# 每个模块对话开独立分支
git checkout -b feature/m3-kb-enhancement
# ... 开发 ...
git commit -m "M3: 知识库增强XXX"
git checkout master && git merge feature/m3-kb-enhancement
```

### 方法C：上下文压缩法（省钱）

长对话 Token 爆炸的解决方案：新对话开头用**上下文注入**而非延续旧对话。

```
请读取以下文件作为项目上下文：
- book-publish-ai/PROJECT.md
- book-publish-ai/docs/ARCHITECTURE.md
- book-publish-ai/docs/MODULES.md（只看 M3 部分）
- book-publish-ai/server/server.js（只看 L962-L1188 知识库部分）
- book-publish-ai/index.html（只看素材工坊部分 L960-L1034）

我需要开发 [具体功能]，请在理解上下文后开始。
```

---

## 六、避免的常见错误

| 错误 | 后果 | 正确做法 |
|------|------|---------|
| 一个对话改所有模块 | Token爆炸，上下文混乱 | 一个对话只改一个模块 |
| 不读 PROJECT.md 就开搞 | 理解偏差，代码不兼容 | 先读4个文档再动手 |
| 提交不写模块前缀 | 分不清哪个模块的改动 | commit msg: "M3: xxx" |
| 跨模块改别人文件不通知 | 冲突、功能异常 | 先更新 ARCHITECTURE.md 接口定义 |
| force push | 丢失别人代码 | 永远不用 --force |

---

## 七、快速检查清单

开始新模块对话前，确认以下 5 项：

- [ ] 读取了 PROJECT.md
- [ ] 读取了 ARCHITECTURE.md  
- [ ] 读取了 MODULES.md（目标模块部分）
- [ ] 读取了 PROGRESS.md（避免重复工作）
- [ ] `git log --oneline -5`（确认最新状态）

完成模块对话后，确认以下 5 项：

- [ ] 代码已 `git commit`（带模块前缀）
- [ ] 更新了 `docs/PROGRESS.md`
- [ ] 追加了 `.workbuddy/memory/YYYY-MM-DD.md`
- [ ] 自测通过（curl / 浏览器验证）
- [ ] 如有接口变更，更新了 `ARCHITECTURE.md`

---

*遵守本文档，可以省 50% 以上的 Token 消耗，同时保持项目整体性。*
