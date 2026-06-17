# 微爪书 AI 出版平台 · WorkBuddy 上下文包

> 本文件是为接手同事准备的 WorkBuddy 记忆上下文，包含跨多个 WorkBuddy 工作区累积的项目知识。
> 同事使用方式：将本文档内容复制到自己 WorkBuddy 项目的 `.workbuddy/memory/MEMORY.md` 中。

---

## 一、项目基本信息

- **项目名**：微爪书 (WeiZhuaShu / book-publish-ai)
- **GitHub 仓库**：https://github.com/huyuzhiboy/book-publish-ai
- **架构**：单文件 SPA (`index.html` ~7200行) + Node.js/Express 后端 (`server/server.js` ~2665行)
- **技术栈**：纯 HTML/CSS/JS 前端 + Express + better-sqlite3 + JWT + Anthropic Claude API
- **本地开发**：localhost:3001
- **线上部署**：腾讯云 119.29.61.188:3001，PM2 管理进程 `weizhuashu`
- **管理后台**：`/admin/` 路径
- **交接文档**：项目根目录 `HANDOVER.md`

## 二、核心架构

### 前端 SPA（index.html）
- **所有 UI + JS 在单文件中**，无构建工具，无框架
- 全局 `state` 对象管理所有状态
- 页面路由通过 `nav()` 函数切换
- CSS 变量定义主题色

### 后端（server/server.js）
- Express 4 + better-sqlite3 + JWT
- Claude API 智能三层路由（本地引擎→缓存→API）
- 认证系统（手机号+验证码，开发模式返回 dev_code）
- 配额管理（默认3次/用户，管理后台可开关）
- AI 封面生成（智谱 CogView-4，同步接口）

### 九大分类系统
分类 ID：`romance` / `scifi` / `mystery` / `wuxia` / `literary` / `children` / `history` / `nonfiction` / `politics`

每个分类对应：
- `server/prompts/{id}.js`：专家提示词
- `TOPIC_SUGGESTIONS[id]`：推荐话题卡片（前端）
- 独立的对话会话 `catSessions[id]`

## 三、关键代码位置

| 功能 | 文件 | 行号范围 |
|------|------|---------|
| 前端全局状态 `state` | index.html | ~3002 |
| 分类推荐 `renderTopicCards()` | index.html | ~2975 |
| 分类切换 `setChip()` / `switchCatSession()` | index.html | ~3185 / ~3859 |
| 页面路由 `nav()` | index.html | ~3130 |
| 导入编辑器 `importToEditor()` | index.html | ~5106 |
| 编辑器渲染 `renderEditorPage()` | index.html | ~5319 |
| 章节渲染 `renderChapterPages()` | index.html | ~5508 |
| 封面页渲染 `renderCoverPage()` | index.html | ~6030 |
| 预览模式 `openPreviewMode()` | index.html | ~6633 |
| 三层路由（后端） | server.js | /api/chat + /api/generate |
| 知识库注入 `getKBContext()` | server.js | AI调用时自动注入同分类最近3条素材 |
| 封面生成 API | server.js | /api/generate-cover (CogView-4) |
| 导入解析 API | server.js | /api/filter-content |

## 四、核心功能详解

### 4.1 AI 创作三层路由（省 Token 核心）

```
用户请求 → Layer 1: 本地引擎（问候/查询→0成本，阈值30字符）
                    ↓ 不命中
         → Layer 2: 缓存（30min TTL，相同问题复用→0成本）
                    ↓ 不命中
         → Layer 3: Claude API（真正的创作→按量计费）
```

### 4.2 封面生成
- 模型：智谱 CogView-4（`cogview-4-250304`）
- 同步接口，约 10-20 秒返回
- 支持 Chinese 文字渲染
- Prompt 自动加入"平面封面正视图，不要3D书本展示效果，不要书脊"
- 按需生成，编辑器默认不自动调用 API

### 4.3 知识库 AI 注入
- `getKBContext(category)` 在 AI 调用时自动注入同分类最近 3 条素材（每条前 1500 字）
- 追加到 system prompt 末尾，指导 Claude 学习用户文章风格

### 4.4 编辑器
- 悬浮工具面板（右下角笔 icon，bottom:80px）
- 阅读全屏模式（ESC 退出）
- 默认首页=封面页（`editorCurrentChapterIndex = -1`）
- 导入时自动清理格式

### 4.5 预览模式
- 三态封面：AI 生成图片 / 渐变色 / 无封面
- 夜间模式文字提亮：`--reader-text: #e8dcc8`

## 五、环境变量（server/.env，不进 Git）

```env
ANTHROPIC_API_KEY=        # Claude API Key（需配置）
ANTHROPIC_BASE_URL=       # API 代理地址（如用代理）
PORT=3001                 # 服务端口
CLAUDE_MODEL=claude-sonnet-4-5-20250929
CACHE_TTL_MINUTES=30      # 缓存过期时间
LOCAL_THRESHOLD_CHARS=30  # 本地引擎阈值
USAGE_STATS_ENABLED=true
JWT_USER_SECRET=          # JWT 密钥（需配置）
```

**外部 API（写在 server.js 中）**：
- 智谱 CogView-4 Key：需向前任开发者获取
- 模型：`cogview-4-250304`，费用 ¥0.06/张

## 六、⚠️ 部署工作流铁律（CRITICAL）

1. **本地优先**：所有代码改动必须在本地完成，先在 localhost:3001 测试
2. **用户说了才同步**：只有用户明确说"同步到服务器"/"部署"时才执行
3. **严禁擅自动服务器**
4. **流程**：本地修改 → localhost:3001 测试 → 用户确认 → 用户说同步 → 部署

## 七、已知 Bug 和待开发功能

### 已知 Bug
| # | 描述 | 位置 |
|---|------|------|
| 1 | 选择"悬疑推理"分类，推荐卡片显示科幻内容 | `renderTopicCards()` / `setChip()` / `switchCatSession()` 调用链 |

### 待开发功能
| 优先级 | 功能 | 说明 |
|--------|------|------|
| P0 | 分类推荐 Bug 修复 | 悬疑推理显示错误推荐 |
| P1 | 素材工坊 | 用户可管理/上传素材 |
| P1 | 知识库切换 | 不同分类关联不同知识库 |
| P1 | 分类风格路由 | 各分类使用不同的创作风格 |
| P2 | 多创作者支持 | 多人协作创作 |
| P2 | 发布流程完善 | 一键发布到平台 |

## 八、历史修复记录（重要踩坑）

### 8.1 coverImage 类型 Bug
- `state.currentCover` 可以是 string 或 object `{bg: '...', isAiGenerated: true}`
- 必须在调用 `.startsWith()` 前归一化
- 修复位置：`importToEditor()`、`renderCoverPage()`、`openPreviewMode()`、Canvas 导出

### 8.2 编辑器内容不可见（Bug 0）
- 根因：`.book-slide-container` 用 `position:absolute + inset:0`，但父容器是 flex
- 修复：改为 `position:relative; width:100%; height:100%`

### 8.3 CSS 封面图尺寸
- `.editor-cover-image` 改为 `min-height:340px; height:340px`

### 8.4 夜间模式文字不可见
- `--reader-text: #e8dcc8`，chapter-content/title 明确继承颜色

### 8.5 封面模型切换
- 从 DashScope wanx（异步轮询，无法渲染中文）→ 智谱 CogView-4（同步，支持中文）

## 九、代码风格约定

- **代码标记**：`🔧 标签名 日期`
- **中文注释，英文变量名**
- **函数单一职责**，不超过 80 行
- **所有异步操作必须有 try-catch**
- **前端**：`// ===== 区块名 =====` 分割代码段
- **后端**：JSDoc 风格注释每个端点
- **Git commit**：带模块前缀（如 "M3: xxx"）

## 十、项目文档体系

项目根目录下有完整的文档体系，开发任何模块前请先读取：
- **PROJECT.md** — 项目宪章（目标、规范、技术栈、状态总览）
- **HANDOVER.md** — 交接文档（架构、部署、功能、验证清单）
- **docs/ARCHITECTURE.md** — 架构设计（系统全景、数据流、接口契约）
- **docs/MODULES.md** — 模块拆分（职责、代码位置、依赖矩阵）
- **docs/DEVELOPMENT.md** — WorkBuddy 多对话协作规范
- **docs/PROGRESS.md** — 进度跟踪（已完成/待开发/Bug列表）

## 十一、给新接手者的建议

1. 先读 `HANDOVER.md` 和 `PROJECT.md` 建立全局认知
2. 本地 `git clone` → `cd server && npm install` → 创建 `.env` → `node server.js` 启动
3. 浏览 `index.html` 的关键函数（用搜索跳转），理解 SPA 路由和状态管理
4. 优先修复 P0 Bug（悬疑推理推荐错误）
5. 部署用 `weizhuashu-deploy` skill 或手动 scp（见 HANDOVER.md）
6. 联系前任开发者：微信 Markyu93
