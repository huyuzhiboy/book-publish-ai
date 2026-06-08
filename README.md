# 微爪书 AI 智能出版平台

> **WeiZhuaShu AI Publishing Platform** — 一站式 AI 图书出版平台
> 版本：v3.0-kb | 最后更新：2026-06-08

---

## 快速导航

| 文档 | 用途 |
|------|------|
| **[PROJECT.md](PROJECT.md)** | 📋 项目宪章 — 目标、规范、状态总览 |
| **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** | 🏗️ 架构设计 — 系统全景、数据流、接口 |
| **[docs/MODULES.md](docs/MODULES.md)** | 🧩 模块拆分 — 8个模块的职责、依赖、代码位置 |
| **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** | 🔧 开发指南 — WorkBuddy 多对话协作规范 |
| **[docs/PROGRESS.md](docs/PROGRESS.md)** | 📊 进度跟踪 — 已完成/进行中/待开发/Bug列表 |

---

## 快速启动

```bash
cd book-publish-ai/server
pkill -f "node server.js" 2>/dev/null; sleep 1
nohup /Users/huanyang/.workbuddy/binaries/node/versions/22.22.2/bin/node server.js > /tmp/weizhuashu-server.log 2>&1 &
# 访问: http://localhost:3001/index.html
```

---

## 项目结构

```
book-publish-ai/
├── PROJECT.md              # 项目宪章
├── docs/                   # 文档体系
│   ├── ARCHITECTURE.md
│   ├── MODULES.md
│   ├── DEVELOPMENT.md
│   └── PROGRESS.md
├── index.html              # 前端SPA（3156行）
├── server/
│   ├── server.js           # 后端入口（1309行）
│   ├── prompts/            # 9大分类提示词
│   └── knowledge-base/     # 知识库存储
└── .workbuddy/memory/      # WorkBuddy 项目记忆
```

---

## 技术栈

- **后端**：Node.js 22.22.2 + Express
- **前端**：原生 JS SPA
- **AI**：Anthropic SDK → unity2.ai → Claude Sonnet 4.5
- **核心特性**：三层智能路由、知识库风格提取、9分类专家系统

---

*详细内容请参阅上述文档。如需开始新模块开发，从 [DEVELOPMENT.md](docs/DEVELOPMENT.md) 开始。*
