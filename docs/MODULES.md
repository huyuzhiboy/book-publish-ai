# 模块拆分方案

> 最后更新：2026-06-08 | 版本：v3.0-kb

本文档定义项目中每个**可独立开发的功能模块**。每个模块 = 一个 WorkBuddy 对话，模块间通过明确的接口契约协作。

---

## 模块总览

```
                    ┌──────────────┐
                    │  M0: 核心框架 │ ← 所有模块的基础
                    └──────┬───────┘
                           │
        ┌──────┬──────┬────┼────┬──────┬──────┐
        │      │      │    │    │      │      │
   ┌────▼──┐┌──▼──┐┌─▼──┐│┌───▼──┐┌─▼──┐┌──▼───┐
   │M1:创作││M2:分││M3: │││M4:素││M5: ││M6:  │
   │ 引擎  ││类系统││知识│││材工坊││封面││发布  │
   │       ││     ││库  │││     ││设计││中心  │
   └───────┘└─────┘└────┘│└─────┘└────┘└──────┘
                          │
                     ┌────▼────┐
                     │M7: 前端 │
                     │   重构  │
                     └─────────┘
```

---

## M0: 核心框架（已有，需维护）

**归属**：`server/server.js`(路由/中间件部分) + `server/.env`

**职责**：
- Express 服务器启停
- 全局中间件（CORS, JSON body, 静态文件, 请求日志, 错误处理）
- 环境变量管理
- Anthropic 客户端初始化

**关键代码位置**：
- `server/server.js` L1-L310（配置、中间件、Anthropic客户端）
- `server/server.js` L264-L313（请求日志）
- `server/server.js` L1232-L1255（全局错误处理）
- `server/.env`（API密钥、模型配置）

**依赖**：无外部模块依赖
**被依赖**：所有模块

**当前状态**：✅ 稳定

---

## M1: AI 创作引擎（已有，需维护+增强）

**归属**：`server/server.js`(AI相关部分) + `index.html`(前端创作部分)

**职责**：
- 三层智能路由（本地引擎 → 缓存 → Claude API）
- SSE 流式响应推送
- Token 用量追踪
- 停止生成（/api/cancel）
- 前端对话管理（发送消息、滚动、typewriter）

**关键代码位置**：
- `server/server.js` L48-L49（getAnthropicClient）
- `server/server.js` L82-L104（缓存系统）
- `server/server.js` L168-L262（本地引擎）
- `server/server.js` L658-L871（/api/chat）
- `server/server.js` L873-L956（/api/generate）
- `server/server.js` L1190-L1221（/api/cancel）
- `index.html` L2013-L2097（sendMessage）
- `index.html` L2099-L2338（callClaudeAPI + typewriter）

**依赖**：M0（核心框架）、M2（分类系统prompts）、M3（知识库注入）

**当前状态**：✅ 稳定

---

## M2: 分类系统（已有，需微调）

**归属**：`server/prompts/` 目录 + `index.html`(分类UI)

**职责**：
- 9大分类的 Claude 提示词模板
- 分类检测（detectCat）
- 意图识别（detectIntent）
- 分类UI（网格、筛选、切换）

**关键代码位置**：
- `server/prompts/index.js`（提示词入口）
- `server/prompts/*.js`（9个分类提示词文件）
- `index.html` L1592-L1612（detectCat）
- `index.html` L1614-L1624（detectIntent）
- `index.html` L2582-L2633（分类网格UI）

**依赖**：M0（核心框架）
**被依赖**：M1（创作引擎使用提示词）

**当前状态**：✅ 稳定，提示词需持续优化

---

## M3: 知识库系统（已完成，需维护）

**归属**：`server/server.js`(KB部分) + `server/knowledge-base/`

**职责**：
- 素材上传（multer, txt/docx/pdf 解析）
- Claude 风格提取（extractStyleProfile）
- 内容摘要生成（generateKBSummary）
- 智能风格注入（getSmartKBContext）
- 素材相关性评估（/api/kb/relevance）
- 素材列表/删除/统计

**关键代码位置**：
- `server/server.js` L323-L335（safeDecodeFilename）
- `server/server.js` L338-L350（索引读写）
- `server/server.js` L351-L373（extractText）
- `server/server.js` L375-L402（extractStyleProfile）
- `server/server.js` L404-L430（generateKBSummary）
- `server/server.js` L432-L509（getSmartKBContext）
- `server/server.js` L982-L1039（/api/kb/upload）
- `server/server.js` L1046-L1093（/api/kb/list, /api/kb/item）
- `server/server.js` L1120-L1155（/api/kb/relevance）
- `server/server.js` L1161-L1188（/api/kb/stats）

**依赖**：M0（核心框架）、M1（Claude客户端）
**被依赖**：M1（创作时注入风格）

**当前状态**：✅ 完成

---

## M4: 素材工坊（已完成，需维护）

**归属**：`index.html`(素材工坊部分)

**职责**：
- 文件拖拽/点击上传
- 待上传预览、确认上传流程
- 素材列表渲染（含风格标签）
- 素材删除、手动刷新

**关键代码位置**：
- `index.html` L960-L1034（素材工坊HTML）
- `index.html` L2771-L2918（上传相关函数）
- `index.html` L2919-L2959（renderMatList）
- `index.html` L2960-L2975（deleteMat）
- `index.html` L2977-L2984（refreshMaterials）

**依赖**：M3（知识库API）
**被依赖**：无

**当前状态**：✅ 完成

---

## M5: 封面设计（待开发）⬜

**职责**：
- 封面模板选择（按分类）
- 文字排版编辑（标题、作者、简介）
- 配色方案生成
- AI 生成封面图（ImageGen）
- 导出封面（PNG/PDF）

**预计文件**：
- `server/routes/cover.js`
- `index.html`（封面设计tab重构）
- `src/components/CoverEditor.js`（假设未来前端重构）

**依赖**：M0、M2（分类信息）

---

## M6: 发布中心（待开发）⬜

**职责**：
- 作品导出（EPUB、PDF、DOCX、TXT）
- 章节管理（增删排序）
- 元数据编辑（书名、作者、ISBN、简介）
- 发布预览
- 一键发布到平台（未来）

**预计文件**：
- `server/routes/publish.js`
- `index.html`（发布中心tab）

**依赖**：M0、M1（创作内容）

---

## M7: 前端模块化重构（待开发）⬜

**职责**：
- 将 3156 行 index.html 拆分为独立 JS/CSS 模块
- 引入构建工具（Vite）
- 组件化（简易组件系统或迁移框架）
- 路由优化、性能提升

**预计文件**：
- `src/js/*.js`（模块化JS）
- `src/css/*.css`（模块化CSS）
- `vite.config.js`
- `package.json`（前端依赖）

**依赖**：所有模块

---

## 模块依赖矩阵

|       | M0 | M1 | M2 | M3 | M4 | M5 | M6 | M7 |
|-------|----|----|----|----|----|----|----|-----|
| **M0** | - |    |    |    |    |    |    |     |
| **M1** | ✅ | -  | ✅ | ✅ |    |    |    |     |
| **M2** | ✅ |    | -  |    |    |    |    |     |
| **M3** | ✅ | ✅ |    | -  |    |    |    |     |
| **M4** |    |    |    | ✅ | -  |    |    |     |
| **M5** | ✅ |    | ✅ |    |    | -  |    |     |
| **M6** | ✅ | ✅ |    |    |    |    | -  |     |
| **M7** |    |    |    |    | ✅ | ✅ | ✅ | -   |

> ✅ = 该列模块依赖该行模块

---

## 如何开始新模块开发

1. 阅读本文档，确认模块的依赖列表
2. 阅读 `ARCHITECTURE.md` 了解系统整体设计
3. 阅读依赖模块的接口文档（本文档"关键代码位置"）
4. 在 WorkBuddy 中开启**新对话**，设定对话标题为模块名（如"M5: 封面设计"）
5. 对话开头让 WorkBuddy 先读取 PROJECT.md + ARCHITECTURE.md + 本文档
6. 开发完成后：
   - `git commit` 提交代码
   - 更新本文档"当前状态"
   - 更新 `docs/PROGRESS.md`
