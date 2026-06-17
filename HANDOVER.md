# 微爪书 AI 出版平台 · 项目交接文档

> 生成日期：2026-06-17
> 项目版本：v2.0

---

## 一、项目概述

**微爪书**是一个 AI 驱动的在线图书创作与出版平台，用户选择分类后，AI（Claude）辅助生成完整书籍内容，支持在线编辑、预览、封面生成和发布。

**核心体验**：选分类 → AI 创作章节 → 在线编辑 → 预览成书

---

## 二、架构概览

```
┌─────────────────────────────────────────────┐
│  前端 SPA (index.html, ~7200行)              │
│  - 全部 UI 逻辑在单文件中                     │
│  - CSS + HTML + JS 一体                       │
│  - 无构建工具，直接浏览器运行                   │
└──────────────────┬──────────────────────────┘
                   │ HTTP API
┌──────────────────▼──────────────────────────┐
│  后端 (server/server.js, ~2665行)            │
│  - Express + better-sqlite3 + JWT            │
│  - Claude API 智能三层路由                     │
│  - 认证系统 / 配额管理 / 知识库               │
└──────────────────┬──────────────────────────┘
                   │
        ┌──────────┼──────────┐
        ▼          ▼          ▼
   Claude API   智谱CogView-4  SQLite
   (AI创作)     (封面生成)     (数据存储)
```

**技术栈**：
- 前端：原生 HTML/CSS/JS（无框架、无构建）
- 后端：Node.js 22 + Express 4 + better-sqlite3
- AI：Anthropic Claude（创作）+ 智谱 CogView-4（封面）
- 部署：腾讯云 Ubuntu 22.04 + PM2

---

## 三、关键文件清单

| 文件 | 行数 | 说明 |
|------|------|------|
| `index.html` | ~7200 | **核心前端**，全部 SPA 逻辑 |
| `server/server.js` | ~2665 | **核心后端**，API + 认证 + 缓存 |
| `server/package.json` | 22 | npm 依赖配置 |
| `server/.env` | — | ⚠️ **不进 Git**，需手动配置 |
| `server/prompts/index.js` | — | 9 大分类提示词入口 |
| `server/prompts/*.js` | — | 各分类专家提示词（romance/scifi/mystery/wuxia/literary/children/history/nonfiction/politics） |
| `server/data/auth.db` | — | SQLite 用户数据库（不进 Git） |
| `public/admin/` | — | 管理后台 HTML |
| `public/css/` + `public/js/` | — | 管理后台样式与逻辑 |
| `assets/covers/` | — | 默认封面图 |
| `assets/templates/` | — | 书籍模板 |
| `versions.html` | — | 版本历史页面 |

---

## 四、本地开发启动

```bash
# 1. 进入项目目录
cd book-publish-ai

# 2. 安装后端依赖
cd server && npm install && cd ..

# 3. 配置 .env（首次需要）
cp server/.env.example server/.env  # 如果有模板
# 或手动创建，见下方"环境变量"章节

# 4. 启动后端
cd server && node server.js

# 5. 访问前端
# 浏览器打开 http://localhost:3001/index.html
```

---

## 五、环境变量（server/.env）

```env
# ⚠️ 必须配置，不进 Git
ANTHROPIC_API_KEY=sk-xxxx           # Claude API Key
ANTHROPIC_BASE_URL=https://xxx      # API 代理地址（如用代理）
PORT=3001                           # 服务端口
CLAUDE_MODEL=claude-sonnet-4-5-20250929  # 使用的 Claude 模型
CACHE_TTL_MINUTES=30                # 缓存过期时间
LOCAL_THRESHOLD_CHARS=30            # 本地引擎阈值
USAGE_STATS_ENABLED=true            # 使用统计开关
JWT_USER_SECRET=xxx                 # JWT 密钥
```

**外部 API Key（写在 server.js 中）**：
- 智谱 CogView-4：`03d0a2e01a8f4291869d822bb921278c.B2H8T0NNlJ1rTWgY`
  - 模型：`cogview-4-250304`
  - 用途：AI 封面生成
  - 费用：¥0.06/张

---

## 六、服务器部署

### 服务器信息

| 项目 | 值 |
|------|-----|
| 公网 IP | **119.29.61.188** |
| 实例 ID | **ins-qs5kedvu** |
| 用户 | `ubuntu` |
| 密码 | ⚠️ 请向前任开发者获取 |
| 应用目录 | `/home/ubuntu/weizhuashu` |
| 端口 | 3001 |
| 进程管理 | PM2（进程名 `weizhuashu`） |
| 访问地址 | http://119.29.61.188:3001/index.html |

### 部署铁律 ⚠️

1. **本地优先**：所有代码改动必须在本地完成，先在 `localhost:3001` 测试验证
2. **用户说了才同步**：只有用户明确说"同步到服务器"/"部署"时才推
3. **严禁擅自动服务器**

### 部署方式

**方式一：一键部署脚本**（推荐，如果本地有 WorkBuddy）
```bash
bash ~/.workbuddy/skills/weizhuashu-deploy/scripts/deploy.sh
```

**方式二：手动部署**
```bash
# 1. 本地打包
cd book-publish-ai
tar -czf weizhuashu.tar.gz \
    --exclude='server/node_modules' \
    --exclude='server/.env' \
    --exclude='server/knowledge-base' \
    --exclude='.git' \
    server/ index.html assets/ versions.html public/

# 2. 上传
scp weizhuashu.tar.gz ubuntu@119.29.61.188:/home/ubuntu/

# 3. SSH 登录服务器
ssh ubuntu@119.29.61.188

# 4. 解压 + 重启
cd /home/ubuntu/weizhuashu
tar -xzf /home/ubuntu/weizhuashu.tar.gz --overwrite
pm2 restart weizhuashu
rm /home/ubuntu/weizhuashu.tar.gz
```

**方式三：仅更新前端**（快速，只改了 index.html）
```bash
scp index.html ubuntu@119.29.61.188:/home/ubuntu/weizhuashu/
ssh ubuntu@119.29.61.188 "pm2 restart weizhuashu"
```

### 常用运维命令

```bash
ssh ubuntu@119.29.61.188 "pm2 status"              # 服务状态
ssh ubuntu@119.29.61.188 "pm2 logs weizhuashu"      # 查看日志
ssh ubuntu@119.29.61.188 "pm2 restart weizhuashu"   # 重启
ssh ubuntu@119.29.61.188 "ss -tlnp | grep 3001"     # 端口检查
ssh ubuntu@119.29.61.188 "df -h"                    # 磁盘空间
```

> 💡 当前 SSH 用密码认证，建议配置 SSH 公钥免密：
> ```bash
> ssh-keygen -t ed25519
> ssh-copy-id ubuntu@119.29.61.188
> ```

---

## 七、核心功能模块

### 7.1 AI 创作三层路由（省 Token 核心）

```
用户请求 → Layer 1: 本地引擎（问候/查询→0成本）
                    ↓ 不命中
         → Layer 2: 缓存（30min内相同请求→0成本）
                    ↓ 不命中
         → Layer 3: Claude API（真正的创作→按量计费）
```

- 本地引擎阈值：`LOCAL_THRESHOLD_CHARS=30`（30字符以内的请求走本地）
- 缓存 TTL：`CACHE_TTL_MINUTES=30`

### 7.2 九大分类系统

前端分类 ID：`romance` / `scifi` / `mystery` / `wuxia` / `literary` / `children` / `history` / `nonfiction` / `politics`

每个分类对应：
- `server/prompts/{id}.js`：专家提示词
- `TOPIC_SUGGESTIONS[id]`：推荐话题卡片
- 独立的对话会话（`catSessions[id]`）

### 7.3 认证系统

- 手机号 + 验证码登录
- JWT 鉴权（7天有效期）
- 开发模式：API 返回 `dev_code`，可直接用验证码登录
- 管理后台：`/admin/`，管理员可管理用户和配额

### 7.4 配额管理

- 默认每个用户 3 次 AI 创作额度
- 管理后台可开关配额限制（`quota_enabled`，当前默认**关闭**）
- 管理员可自定义单个用户额度

### 7.5 封面生成

- API：`/api/generate-cover`
- 模型：智谱 CogView-4（`cogview-4-250304`）
- 同步接口，约 10-20 秒返回
- 支持 Chinese 文字渲染
- Prompt 自动加入"平面封面正视图，不要3D书本展示效果，不要书脊"

### 7.6 编辑器

- 悬浮工具面板（右下角笔 icon，bottom:80px）
- 阅读全屏模式（ESC 退出）
- 导入清理（导入外部文档时自动清理格式）
- 默认首页为封面页（`editorCurrentChapterIndex = -1`）

### 7.7 预览模式

- 三态封面：AI 生成图片 / 渐变色 / 无封面
- 夜间模式文字提亮：`--reader-text: #e8dcc8`

---

## 八、已知问题 & 待开发功能

### 已知 Bug

| # | 描述 | 状态 | 位置 |
|---|------|------|------|
| 1 | 选择"悬疑推理"分类，推荐卡片显示科幻内容 | 🔴 未修复 | `renderTopicCards()` / `setChip()` / `switchCatSession()` 调用链 |

### 待开发功能

| 优先级 | 功能 | 说明 |
|--------|------|------|
| P0 | 分类推荐 Bug 修复 | 悬疑推理显示错误推荐 |
| P1 | 素材工坊 | 用户可管理/上传素材 |
| P1 | 知识库切换 | 不同分类关联不同知识库 |
| P1 | 分类风格路由 | 各分类使用不同的创作风格 |
| P2 | 多创作者支持 | 多人协作创作 |
| P2 | 发布流程完善 | 一键发布到平台 |

---

## 九、代码风格与约定

- **代码标记**：`🔧 标签名 日期`（如 `🔧 BUGFIX 2026-06-13`）
- **单文件 SPA**：所有前端代码在 `index.html` 中，无模块化
- **CSS 变量**：使用 `--var-name` 定义主题色
- **状态管理**：全局 `state` 对象，所有组件共享
- **API 路径**：所有后端 API 路径以 `/api/` 开头
- **`.env` 不进 Git**：敏感配置只存在服务器和本地

---

## 十、WorkBuddy 集成（如使用）

如果你也用 WorkBuddy 进行开发，可以把以下内容复制到你的 workspace：

### 10.1 Memory 文件

复制以下文件到你的 `.workbuddy/memory/` 目录：
- `MEMORY.md`：项目长期记忆
- `YYYY-MM-DD.md`：每日工作日志

### 10.2 部署技能

复制 `~/.workbuddy/skills/weizhuashu-deploy/` 整个目录到你的 WorkBuddy skills 目录。

### 10.3 给 AI 的上下文提示

在 WorkBuddy 中新开项目时，可以这样告诉 AI：

> 这是微爪书 AI 出版平台，单文件 SPA（index.html ~7200行）+ Express 后端（server.js ~2665行）。项目已部署在腾讯云 119.29.61.188:3001。请先阅读项目交接文档 `HANDOVER.md` 和 `.workbuddy/memory/MEMORY.md` 了解全貌。

---

## 十一、联系方式

- 前任开发者：微信 **Markyu93**
- 服务器问题：腾讯云控制台 → 实例 ins-qs5kedvu

---

## 十二、快速验证清单

新接手后，按此清单验证环境：

- [ ] `git clone` 代码到本地
- [ ] `cd server && npm install` 安装依赖
- [ ] 创建 `server/.env`（参考第五章）
- [ ] `node server.js` 启动后端，确认 `localhost:3001` 可访问
- [ ] 选择分类 → 输入话题 → AI 创作正常
- [ ] 编辑器打开 → 编辑 → 预览正常
- [ ] 封面生成功能正常
- [ ] 管理后台 `/admin/` 可访问
- [ ] SSH 登录服务器 → `pm2 status` 确认服务正常
- [ ] 访问 `http://119.29.61.188:3001/index.html` 线上正常

---

*本文档由项目交接流程自动生成，如有疑问请联系前任开发者。*
