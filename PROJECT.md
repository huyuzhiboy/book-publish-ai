# 微爪书 AI 智能出版平台

> **项目代号**：WeiZhuaShu
> **版本**：v3.0-kb (知识库全链路改造完成)
> **创建日期**：2026-06-03
> **最后更新**：2026-06-08
> **开发模式**：WorkBuddy 多对话协作（见 docs/DEVELOPMENT.md）

---

## 一、项目目标

为图书出版行业打造一款 AI 驱动的智能化创作平台。覆盖 **9 大文学分类**（言情、科幻、悬疑、武侠、历史、文学、儿童、非虚构、时政社科），提供从灵感到成书的完整 AI 辅助创作链路。

### 核心价值主张

1. **风格化创作**：上传过往出版作品，AI 学习风格并模仿创作
2. **分类专家**：每个文学分类有专属的 Claude 提示词工程
3. **全流程闭环**：大纲→章节→润色→封面→发布
4. **智能路由**：三层 Token 优化（本地引擎→缓存→Claude API），节省成本

---

## 二、团队协作约定

### 2.1 开发环境

| 项目 | 值 |
|------|-----|
| 后端 | Node.js 22.22.2 + Express |
| 前端 | 原生 JS SPA（单页应用） |
| AI 引擎 | Anthropic SDK → unity2.ai 代理 → Claude Sonnet 4.5 |
| 包管理 | npm（非全局安装，走隔离路径） |
| 版本管理 | Git（`book-publish-ai/.git`） |

### 2.2 对话协作规则（CRITICAL）

1. **一个模块 = 一个 WorkBuddy 对话**：见 `docs/MODULES.md` 模块清单
2. **对话开头先读取 PROJECT.md + 相关模块文档**
3. **修改代码前确认未与其他对话冲突（看 Git log）**
4. **完成后提交 + 更新 docs/PROGRESS.md 标记进度**
5. **跨模块接口变更必须先更新 ARCHITECTURE.md 再编码**

### 2.3 代码规范

- 中文注释，英文变量名
- 函数单一职责，长度不超过 80 行
- 所有异步操作必须有 try-catch
- 用户可见文案用中文，技术日志用英文
- 前端：`// ===== 区块名 =====` 分割代码段
- 后端：JSDoc 风格注释每个端点

### 2.4 启动命令

```bash
cd book-publish-ai/server
pkill -f "node server.js" 2>/dev/null; sleep 1
nohup /Users/huanyang/.workbuddy/binaries/node/versions/22.22.2/bin/node server.js > /tmp/weizhuashu-server.log 2>&1 &
# 访问: http://localhost:3001/index.html
```

---

## 三、项目结构

```
book-publish-ai/
├── PROJECT.md                  # ← 本文件：项目宪章
├── README.md                   # 面向用户的简介
├── CHANGELOG.md                # 版本变更日志
├── docs/
│   ├── ARCHITECTURE.md         # 系统架构设计
│   ├── MODULES.md              # 模块拆分与职责
│   ├── DEVELOPMENT.md          # 开发协作指南
│   └── PROGRESS.md             # 进度跟踪与路线图
├── index.html                  # 前端 SPA（3156行，待拆分）
├── server/
│   ├── server.js               # 后端入口（1309行，待拆分）
│   ├── prompts/                # 9个分类的 Claude 提示词
│   │   ├── index.js
│   │   ├── wuxia.js, romance.js, scifi.js, mystery.js
│   │   ├── history.js, literary.js, children.js
│   │   └── nonfiction.js, politics.js
│   ├── knowledge-base/         # 知识库存储（文件 + index.json）
│   ├── .env                    # 环境变量（不提交 Git）
│   ├── package.json
│   └── start.sh
└── .workbuddy/                 # WorkBuddy 项目记忆
    └── memory/
        ├── YYYY-MM-DD.md       # 每日工作日志
        └── MEMORY.md           # 长期项目记忆
```

---

## 四、当前状态总览

| 维度 | 状态 |
|------|------|
| 核心创作引擎 | ✅ 完成 — 三层智能路由 + 9 大分类专家提示词 |
| 知识库系统 | ✅ 完成 — Claude 风格提取 + 智能注入 + 前端开关 |
| 素材工坊 | ✅ 完成 — 文件上传/解析/预览，支持 txt/docx/pdf |
| 项目管理 | ✅ 完成 — 分类对话历史持久化 + 继续创作 |
| 封面设计 | ⬜ 待开发 |
| 发布中心 | ⬜ 待开发 |
| 多人协作 | ⬜ 待开发 |
| 性能优化 | ⬜ 待评估 |
| 测试体系 | ⬜ 待建立 |

---

## 五、版本里程碑

| 版本 | 日期 | 关键特性 |
|------|------|---------|
| v1.0 | 2026-06-03 | 基础框架：Express + 前端 SPA + Claude 接入 |
| v2.0 | 2026-06-05 | 三层智能路由 + 分类体系 + 项目管理 |
| v3.0-kb | 2026-06-08 | 知识库全链路 Claude 改造 + 素材上传优化 |
| v4.0 | 计划中 | 封面设计 + 发布中心 + 前端模块化拆分 |

---

## 六、关键决策记录

| 决策 | 原因 |
|------|------|
| 前端用原生 JS 而非框架 | 项目初期快速迭代，后续可迁移到 React/Vue |
| AI 调用走 unity2.ai 代理 | 降低成本，使用 Anthropic 兼容接口 |
| 知识库风格提取放上传时 | 一次性消耗 Token，创作时节省成本 |
| 暂不拆分 index.html | 功能还在快速迭代，稳定后再拆分 |

---

*本文档是项目的"宪法"，所有模块对话都应先读取此文了解全局上下文。*
