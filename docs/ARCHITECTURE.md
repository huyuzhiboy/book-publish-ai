# 架构设计

> 最后更新：2026-06-08 | 版本：v3.0-kb

---

## 一、系统架构全景图

```
┌─────────────────────────────────────────────────────────────┐
│                      用户浏览器                              │
│  ┌───────────────────────────────────────────────────────┐  │
│  │            index.html (单页应用 SPA)                    │  │
│  │  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌───────────┐  │  │
│  │  │总览  │ │分类  │ │创作  │ │素材  │ │项目管理   │  │  │
│  │  │面板  │ │工作台│ │空间  │ │工坊  │ │+知识库    │  │  │
│  │  └──────┘ └──────┘ └──────┘ └──────┘ └───────────┘  │  │
│  │         state 对象（内存 + localStorage）              │  │
│  └───────────────────────────────────────────────────────┘  │
└──────────────────────┬──────────────────────────────────────┘
                       │ HTTP/SSE
┌──────────────────────▼──────────────────────────────────────┐
│                 Express 后端 (server.js)                     │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │              智能路由层 (三层架构)                      │   │
│  │  Layer 1: 本地引擎（问候/查询，0 Token）               │   │
│  │  Layer 2: 语义缓存（30min TTL，0 Token）               │   │
│  │  Layer 3: Claude API（创作内容，按量计费）             │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │/api/chat │ │/api/gen  │ │/api/kb/* │ │/api/cancel│     │
│  │创作对话  │ │生成内容  │ │知识库    │ │停止生成  │      │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘      │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │              知识库引擎                                │   │
│  │  extractStyleProfile() → generateKBSummary()          │   │
│  │  getSmartKBContext() → 风格化注入                      │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │         prompts/ (9个分类专家提示词)                    │   │
│  │  wuxia.js romance.js scifi.js mystery.js              │   │
│  │  history.js literary.js children.js                   │   │
│  │  nonfiction.js politics.js                            │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │           文件系统                                     │   │
│  │  knowledge-base/ (素材文件 + index.json)               │   │
│  └──────────────────────────────────────────────────────┘   │
└──────────────────────┬──────────────────────────────────────┘
                       │ Anthropic SDK
┌──────────────────────▼──────────────────────────────────────┐
│              unity2.ai 代理 → Claude Sonnet 4.5              │
└─────────────────────────────────────────────────────────────┘
```

---

## 二、模块架构

```
                     ┌─────────────┐
                     │   index.html │ (待拆分)
                     │  3156 lines  │
                     └──────┬──────┘
                            │
         ┌──────────────────┼──────────────────┐
         │                  │                  │
    ┌────▼─────┐     ┌──────▼──────┐    ┌─────▼─────┐
    │UI 渲染   │     │AI 创作引擎  │    │项目管理   │
    │nav,render│     │sendMessage  │    │state持久化│
    │templates │     │callClaudeAPI│    │localStorage│
    └──────────┘     └──────┬──────┘    └───────────┘
                            │
              ┌─────────────┼─────────────┐
              │             │             │
         ┌────▼────┐  ┌────▼────┐  ┌─────▼──────┐
         │/api/chat│  │/api/gen │  │/api/kb/*   │
         │(SSE流式)│  │(非流式) │  │(知识库API) │
         └─────────┘  └─────────┘  └────────────┘
```

---

## 三、数据流

### 3.1 AI 创作数据流

```
用户输入 → detectCat() → detectIntent()
→ buildMessagesForAPI()
→ fetch('/api/chat', { messages, category, enableKB })
→ server.js: cache check → local engine → Claude API
→ (如果 enableKB) getSmartKBContext() → 注入风格指南
→ SSE 流式返回 → typewriter() → 渲染到对话区
```

### 3.2 知识库数据流

```
上传: 用户选文件 → FormData → /api/kb/upload
      → extractText(txt/docx/pdf)
      → Claude: extractStyleProfile() + generateKBSummary()
      → 保存到 knowledge-base/ + index.json

创作: /api/chat (enableKB=true)
      → getSmartKBContext(category, userQuery)
      → 读取索引 → 取最近3条有风格画像的素材
      → 注入 ~500 tokens 结构化风格指南
```

### 3.3 状态持久化

```
state (内存) ←→ localStorage
  ├── sessions: { projectId: messages[] }
  ├── projectList: [{ id, title, category, ... }]
  ├── catSessionId: 当前分类
  └── enableKB: boolean

后端索引: knowledge-base/index.json (JSON数组)
```

---

## 四、接口清单

| 端点 | 方法 | 模块归属 | 说明 |
|------|------|---------|------|
| `/api/health` | GET | 核心框架 | 健康检查 + 缓存/用量统计 |
| `/api/categories` | GET | 分类系统 | 返回9大分类列表 |
| `/api/chat` | POST | AI引擎 | SSE流式创作对话 |
| `/api/generate` | POST | AI引擎 | 非流式内容生成 |
| `/api/usage` | GET | 核心框架 | Token用量统计 |
| `/api/cancel` | POST | AI引擎 | 停止当前生成 |
| `/api/kb/upload` | POST | 知识库 | 素材上传+自动风格提取 |
| `/api/kb/list` | GET | 知识库 | 素材列表(支持?category=) |
| `/api/kb/item/:id` | GET | 知识库 | 素材详情 |
| `/api/kb/item/:id` | DELETE | 知识库 | 删除素材 |
| `/api/kb/relevance` | POST | 知识库 | Claude评估素材相关性 |
| `/api/kb/stats` | GET | 知识库 | 知识库统计信息 |

---

## 五、技术债务与优化路线

| 项目 | 当前 | 目标 |
|------|------|------|
| index.html | 3156行单体文件 | 拆分为 src/js/ 多模块 |
| server.js | 1309行单体文件 | 拆分为 routes/ controllers/ services/ |
| 状态管理 | 全局 state 对象 | 引入简易状态管理（如 Zustand） |
| 前端构建 | 无，直接加载 | Vite 构建 + 热更新 |
| 测试 | 无 | 单元测试 + API 集成测试 |
| 错误监控 | console.error | 结构化日志 + 错误上报 |

---

## 六、关键接口契约（跨模块）

### 6.1 前端 → 后端

```typescript
// /api/chat 请求
{
  messages: [{ role: "user"|"assistant", content: string }],
  category?: string,     // 分类ID
  intent?: string,       // 意图类型
  enableKB?: boolean,    // 是否启用知识库
  projectId?: string,    // 项目ID（用于对话历史）
}

// /api/chat 响应（SSE）
data: {"type":"token","content":"..."}
data: {"type":"usage","inputTokens":...,"outputTokens":...}
data: [DONE]
```

### 6.2 后端内部接口

```typescript
// getSmartKBContext 返回格式
string  // 如 "【知识库风格参考·历史题材】\n## 素材：明朝败家子.txt\n- 语调：轻松诙谐..."
```

---

*本文档描述系统架构，模块拆分见 MODULES.md，开发流程见 DEVELOPMENT.md。*
