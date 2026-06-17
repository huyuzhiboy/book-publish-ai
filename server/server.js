/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║     微爪书 · AI智能出版平台 - 后端服务 v2.0              ║
 * ║     智能路由架构：Claude API + 缓存 + 本地引擎           ║
 * ╚══════════════════════════════════════════════════════════════╝
 *
 * 省 Token 核心策略：
 *   Layer 1 — 本地引擎：问候/查询/帮助等小请求 → 0 cost
 *   Layer 2 — 缓存命中：相同请求(30min内) → 0 cost
 *   Layer 3 — Claude API：真正的创作内容 → 按量计费
 *
 * 设计原则：用户只在 AI 创作核心环节消耗 Claude Token，
 *          编程/网页开发由 WorkBuddy 自身完成，避免双重扣费。
 */

require('dotenv').config({ path: __dirname + '/.env' });

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
const { getPrompt, listCategories, getIntentInstruction } = require('./prompts');

// 🔧 BUGFIX 2026-06-13: 合并认证系统到主服务器（原认证服务在端口3000，跨域被安全组拦截）
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');

// ==================== 配置 ====================

const PORT = parseInt(process.env.PORT || '3001', 10);
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514';
const DEFAULT_MAX_TOKENS = 4096;
const MAX_TOKENS_LIMIT = 16384;
const CACHE_TTL_MS = (parseInt(process.env.CACHE_TTL_MINUTES || '30', 10)) * 60 * 1000;
const LOCAL_THRESHOLD = parseInt(process.env.LOCAL_THRESHOLD_CHARS || '30', 10);

// 🔧 BUGFIX 2026-06-13: 认证系统配置（原端口3000的认证服务合并到3001）
const AUTH_JWT_SECRET = process.env.JWT_USER_SECRET || 'dev-user-secret-weizhuashu';
const AUTH_JWT_EXPIRES = '7d';
const AUTH_CODE_TTL = 5 * 60 * 1000;    // 验证码 5 分钟过期
const AUTH_CODE_COOLDOWN = 60 * 1000;    // 60 秒冷却
const AUTH_CODE_LENGTH = 6;              // 6 位验证码
const AUTH_DB_PATH = process.env.AUTH_DB_PATH || path.join(__dirname, 'data', 'auth.db');

// ==================== 初始化 ====================

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// 静态文件服务 — 支持通过 http://localhost:3001 直接访问前端页面
app.use(express.static(path.join(__dirname, '..')));
// 🔧 管理后台静态文件 — 支持 /admin/login.html 等路径直接访问
app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin')));
app.use('/css', express.static(path.join(__dirname, '..', 'public', 'css')));
app.use('/js', express.static(path.join(__dirname, '..', 'public', 'js')));

// ==================== 🔧 BUGFIX 2026-06-13: 认证系统初始化 ====================
// 初始化认证 SQLite 数据库
const authDbDir = path.dirname(AUTH_DB_PATH);
if (!fs.existsSync(authDbDir)) {
  fs.mkdirSync(authDbDir, { recursive: true });
}
const authDb = new Database(AUTH_DB_PATH);
authDb.pragma('journal_mode = WAL');
authDb.pragma('foreign_keys = ON');
authDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    phone         TEXT UNIQUE,
    email         TEXT UNIQUE,
    status        TEXT NOT NULL DEFAULT 'active',
    created_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    CHECK (phone IS NOT NULL OR email IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS login_logs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    login_type    TEXT NOT NULL,
    login_value   TEXT NOT NULL,
    ip_address    TEXT,
    user_agent    TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS admins (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'admin',
    created_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  -- 🔧 QUOTA 2026-06-13: 系统设置表（用于配额管理）
  CREATE TABLE IF NOT EXISTS system_settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT DEFAULT (datetime('now', 'localtime'))
  );
`);
console.log(`[Auth] 认证数据库已初始化: ${AUTH_DB_PATH}`);

// 🔧 QUOTA 2026-06-13: users 表新增 generation_count 字段（兼容已存在的列）
try {
  authDb.exec(`ALTER TABLE users ADD COLUMN generation_count INTEGER DEFAULT 0`);
  console.log(`[Auth] users 表已新增 generation_count 字段`);
} catch (e) {
  // 列已存在会报错，忽略
  if (!e.message.includes('duplicate column name')) {
    console.log(`[Auth] generation_count 字段已存在或无需添加`);
  }
}

// 🔧 QUOTA 2026-06-13: 初始化系统设置默认值
const defaultSettings = [
  { key: 'quota_enabled', value: 'false' },  // 🔧 FIX 2026-06-17：配额默认不启用
  { key: 'quota_limit', value: '3' },
];
for (const setting of defaultSettings) {
  const existing = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get(setting.key);
  if (!existing) {
    authDb.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?)').run(setting.key, setting.value);
    console.log(`[Quota] 初始化系统设置: ${setting.key} = ${setting.value}`);
  }
}
// 🔧 FIX 2026-06-17：强制重置已有数据库的 quota_enabled 为 false
authDb.prepare("UPDATE system_settings SET value = 'false' WHERE key = 'quota_enabled'").run();

// 🔧 管理员种子数据
const bcrypt = require('bcryptjs');
const adminRow = authDb.prepare('SELECT id FROM admins WHERE username = ?').get('admin');
if (!adminRow) {
  authDb.prepare('INSERT INTO admins (username, password_hash, role) VALUES (?, ?, ?)').run('admin', bcrypt.hashSync('admin123', 10), 'admin');
  console.log('[Auth] 默认管理员已创建: admin / admin123');
}
const superRow = authDb.prepare('SELECT id FROM admins WHERE username = ?').get('huyuzhiboy');
if (!superRow) {
  authDb.prepare('INSERT INTO admins (username, password_hash, role) VALUES (?, ?, ?)').run('huyuzhiboy', bcrypt.hashSync('Hu820402703', 10), 'superadmin');
  console.log('[Auth] 超级管理员已创建: huyuzhiboy / Hu820402703');
}

// 验证码内存存储：key = "phone:138xxx" 或 "email:a@b.com"
const codeStore = new Map();
// 每分钟清理过期验证码
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of codeStore) {
    if (now - val.createdAt > AUTH_CODE_TTL) {
      codeStore.delete(key);
    }
  }
}, 60 * 1000);

/**
 * 生成6位数字验证码
 * @returns {string}
 */
function generateAuthCode() {
  let code = '';
  for (let i = 0; i < AUTH_CODE_LENGTH; i++) {
    code += Math.floor(Math.random() * 10).toString();
  }
  return code;
}

/**
 * 创建验证码（含冷却和每日上限检查）
 * @param {string} type - "phone" | "email"
 * @param {string} value - 手机号或邮箱
 * @returns {{code: string|null, error: number|null, message: string|null}}
 */
function createAuthCode(type, value) {
  const key = `${type}:${value}`;
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const existing = codeStore.get(key);

  // 检查冷却
  if (existing && now - existing.createdAt < AUTH_CODE_COOLDOWN) {
    const remainSec = Math.ceil((AUTH_CODE_COOLDOWN - (now - existing.createdAt)) / 1000);
    return { code: null, error: 42901, message: `验证码冷却中，请${remainSec}秒后再试` };
  }

  // 检查每日上限
  let dailyCount = 0;
  if (existing && existing.dailyDate === today) {
    dailyCount = existing.dailyCount;
  }
  if (dailyCount >= 10) {
    return { code: null, error: 42902, message: '今日发送次数达上限' };
  }

  // 生成新验证码
  const code = generateAuthCode();
  codeStore.set(key, {
    code,
    createdAt: now,
    verifyCount: 0,
    dailyCount: dailyCount + 1,
    dailyDate: today,
  });

  return { code, error: null, message: null };
}

/**
 * 校验验证码
 * @param {string} type
 * @param {string} value
 * @param {string} inputCode
 * @returns {{valid: boolean, error: number|null, message: string|null}}
 */
function verifyAuthCode(type, value, inputCode) {
  const key = `${type}:${value}`;
  const now = Date.now();
  const record = codeStore.get(key);

  if (!record) {
    return { valid: false, error: 40001, message: '验证码错误' };
  }

  if (now - record.createdAt > AUTH_CODE_TTL) {
    codeStore.delete(key);
    return { valid: false, error: 40002, message: '验证码已过期' };
  }

  if (record.verifyCount >= 5) {
    codeStore.delete(key);
    return { valid: false, error: 40001, message: '验证码错误' };
  }

  record.verifyCount += 1;

  if (record.code !== inputCode) {
    return { valid: false, error: 40001, message: '验证码错误' };
  }

  // 校验成功，删除验证码
  codeStore.delete(key);
  return { valid: true, error: null, message: null };
}

// ==================== Anthropic 客户端 ====================

let anthropic = null;

function getAnthropicClient() {
  if (!anthropic) {
    // 优先读取 ANTHROPIC_API_KEY，fallback 到 ANTHROPIC_AUTH_TOKEN（unity2.ai 风格）
    const apiKey = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
    if (!apiKey || apiKey === 'placeholder' || apiKey.startsWith('PLACEHOLDER')) {
      throw new Error('ANTHROPIC_API_KEY 未配置，请在 server/.env 文件中设置有效的 API Key');
    }

    const clientOpts = { apiKey };

    // unity2.ai / moacode 等中转站：支持自定义 base URL
    const baseURL = (process.env.ANTHROPIC_BASE_URL || '').trim();
    if (baseURL) {
      clientOpts.baseURL = baseURL;
      console.log(`[Claude] Base URL: ${baseURL}`);
    }

    // Cloudflare WAF 会拦截 Anthropic SDK 默认 User-Agent
    // 使用常见浏览器 UA 绕过
    clientOpts.defaultHeaders = {
      'User-Agent': 'Mozilla/5.0 (compatible; weizhuashu/1.0)'
    };

    anthropic = new Anthropic(clientOpts);
    console.log(`[Claude] 客户端初始化完成，模型: ${CLAUDE_MODEL}`);
  }
  return anthropic;
}

// ==================== 缓存管理器 ====================

/**
 * 内存缓存，带 TTL 自动过期
 * Key 格式: ${category}:${intent}:${contentHash}
 */
const cacheStore = new Map();

// 活跃请求追踪（用于取消生成）
const activeRequests = new Map(); // requestId -> { abort: false, res }

function cacheKey(category, intent, content, enableKB, userId) {
  const hash = crypto.createHash('md5').update(String(content).slice(0, 200)).digest('hex');
  const kbFlag = enableKB !== false ? '1' : '0';
  const uid = userId || 'anon';
  return `${uid}:${category || 'default'}:${intent || 'none'}:kb${kbFlag}:${hash}`;
}

function cacheGet(key) {
  const entry = cacheStore.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
    cacheStore.delete(key);
    return null;
  }
  entry.hits++;
  console.log(`[Cache] ✅ 命中 (${entry.hits}次) key=${key.slice(0, 40)}...`);
  return entry.data;
}

function cacheSet(key, data) {
  // 限制缓存大小
  if (cacheStore.size > 500) {
    const oldestKey = cacheStore.keys().next().value;
    cacheStore.delete(oldestKey);
  }
  cacheStore.set(key, { data, timestamp: Date.now(), hits: 1 });
  console.log(`[Cache] 💾 已缓存 key=${key.slice(0, 40)}... (共${cacheStore.size}条)`);
}

// 定期清理过期缓存（每5分钟）
setInterval(() => {
  const now = Date.now();
  let cleaned = 0;
  for (const [key, entry] of cacheStore) {
    if (now - entry.timestamp > CACHE_TTL_MS) {
      cacheStore.delete(key);
      cleaned++;
    }
  }
  if (cleaned > 0) console.log(`[Cache] 🧹 清理 ${cleaned} 条过期缓存`);
}, 5 * 60 * 1000);

// ==================== Token 用量追踪 ====================

const usageStats = {
  totalCalls: 0,       // 总 API 调用次数
  totalInputTokens: 0,  // 累计输入 Token
  totalOutputTokens: 0, // 累计输出 Token
  localHandled: 0,      // 本地处理次数（省下的调用）
  cacheHits: 0,         // 缓存命中次数（省下的调用）
  byCategory: {},       // 按分类统计
  history: [],          // 最近 50 条记录
};

function trackUsage(type, details) {
  if (type === 'claude') {
    usageStats.totalCalls++;
    usageStats.totalInputTokens += details.inputTokens || 0;
    usageStats.totalOutputTokens += details.outputTokens || 0;

    const cat = details.category || 'unknown';
    if (!usageStats.byCategory[cat]) {
      usageStats.byCategory[cat] = { calls: 0, inputTokens: 0, outputTokens: 0 };
    }
    usageStats.byCategory[cat].calls++;
    usageStats.byCategory[cat].inputTokens += details.inputTokens || 0;
    usageStats.byCategory[cat].outputTokens += details.outputTokens || 0;
  } else if (type === 'local') {
    usageStats.localHandled++;
  } else if (type === 'cache') {
    usageStats.cacheHits++;
  }

  usageStats.history.push({
    type,
    time: new Date().toISOString(),
    savedTokens: details.savedTokens || 0,
    ...details,
  });
  if (usageStats.history.length > 50) usageStats.history.shift();
}

// ==================== 本地响应引擎 ====================

/**
 * 本地智能响应：处理不需要 Claude 的简单交互
 * 返回 null 表示需要走 Claude API
 */
function localRespond(message, category, intent) {
  const msg = String(message).trim().toLowerCase();

  // ----- 纯问候 -----
  if (/^(你好|hi|hello|嗨|早上好|下午好|晚上好|在吗)[!！。.]*$/.test(msg)) {
    return {
      content: `你好！👋 我是微爪书的 AI 创作助手。\n\n我可以帮你在 **${listCategories().length} 个专业分类** 中进行创作，包括小说、科幻、武侠、历史、儿童文学等。\n\n💡 **快速开始**：直接输入你的创作主题，比如"帮我写一个都市爱情故事的开头"或"我要写一本关于太空探险的科幻小说"。\n\n⚡ *本条回复由本地智能引擎处理，零 Token 消耗。*`,
      source: 'local',
    };
  }

  // ----- 询问有哪些分类 -----
  if (/分类|类别|类型|有哪些|什么类型/.test(msg) && msg.length < 50) {
    const catList = listCategories().map(c => `- **${c.icon} ${c.name}**：${c.expert} — ${c.desc}`).join('\n');
    return {
      content: `📚 **微爪书支持 ${listCategories().length} 大创作分类：**\n\n${catList}\n\n💡 点击任意分类即可进入专属创作空间。\n\n⚡ *本条回复由本地智能引擎处理，零 Token 消耗。*`,
      source: 'local',
    };
  }

  // ----- 询问怎么用 -----
  if (/怎么用|使用说明|帮助|help|教程|功能|能做什么|新手/.test(msg) && msg.length < 50) {
    return {
      content: `## 📖 微爪书使用指南\n\n**1. 选择创作分类**\n在侧边栏或首页选择你想要创作的文学类型，每种类型都有专属的 AI 专家。\n\n**2. 输入创作需求**\n在聊天框中输入你的创作想法，比如：\n- "帮我写一个武侠小说的开头，主角是位隐世高手"\n- "给我的小说第三章润色一下"\n- "帮我设计一个科幻世界的设定"\n\n**3. AI 创作**\n点击「开始创作」按钮，Claude AI 会为你生成专业内容。\n\n**4. 管理项目**\n所有创作自动保存为项目，可在首页总览查看进度。\n\n💡 **小提示**：越具体的需求描述，AI 创作效果越好！\n\n⚡ *本条回复由本地智能引擎处理，零 Token 消耗。*`,
      source: 'local',
    };
  }

  // ----- 简单感谢/表情/确认 -----
  if (/^(谢谢|感谢|好的|ok|明白了|知道了|嗯|哦|好)[!！。.]*$/i.test(msg)) {
    return {
      content: '不客气！随时可以开始创作 ✨\n\n⚡ *本条回复由本地智能引擎处理，零 Token 消耗。*',
      source: 'local',
    };
  }

  // ----- 关于平台 -----
  if (/微爪书|平台|你们|你是谁|什么平台/.test(msg) && msg.length < 40) {
    return {
      content: '🐙 **微爪书** 是一个 AI 智能出版平台，专注于用 AI 技术辅助图书创作。\n\n我们提供 9 大创作分类，每个分类都有专属的 AI 写作专家，帮助你从零到一完成一本书的创作。\n\n核心功能：\n- ✦ 9 大文学分类专家\n- ✦ Claude AI 驱动创作\n- ✦ 项目管理与进度追踪\n- ✦ 多章节长篇创作\n\n⚡ *本条回复由本地智能引擎处理，零 Token 消耗。*',
      source: 'local',
    };
  }

  // 无法本地处理 → 走 Claude API
  return null;
}

// ==================== 智能路由引擎 ====================

/**
 * 创意写作关键词 — 命中任意一个 → 路由到 Claude API
 * 这些是"值得消耗 Token"的高价值请求
 */
const CREATIVE_KEYWORDS = [
  '创作', '写', '章节', '大纲', '开头', '续写', '修改', '润色',
  '小说', '故事', '情节', '人物', '角色', '设定', '世界观',
  '帮我写', '帮我创作', '生成', '描写', '叙述', '对话',
  '帮我构思', '帮我设计', '帮我改', '重新写', '换种写法',
  '章节大纲', '人物小传', '故事梗概', '开头怎么写',
  'write', 'create', 'generate', 'chapter', 'story', 'plot',
  '第一', '第二', '第三', '第1', '第2', '第3', 'chapter',
  '继续', '接下来', '然后呢', '往下写',
  '出版', '投稿', '书稿', '序言', '后记', '目录',
];

/**
 * 判断是否值得调用 Claude API
 * @returns {boolean} true = 走 Claude, false = 走本地
 */
function shouldUseClaude(message, intent, category) {
  const msg = String(message || '');

  // 有明确的创作意图 → Claude
  if (intent && intent !== 'none') {
    return true;
  }

  // 长文本（用户认真描述了创作需求） → Claude
  if (msg.length > 200) {
    return true;
  }

  // 中等长度 + 命中创作关键词 → Claude
  if (msg.length > LOCAL_THRESHOLD) {
    for (const kw of CREATIVE_KEYWORDS) {
      if (msg.includes(kw)) return true;
    }
  }

  // 短消息 → 先检查本地引擎能否处理
  return false;
}

// ==================== 请求日志中间件 ====================

app.use((req, res, next) => {
  const start = Date.now();
  const { method, originalUrl } = req;
  console.log(`[${new Date().toISOString()}] --> ${method} ${originalUrl}`);

  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] <-- ${method} ${originalUrl} ${res.statusCode} ${duration}ms`);
  });

  next();
});

// ==================== 知识库 ====================

const KB_DIR = path.join(__dirname, 'knowledge-base');
const KB_INDEX = path.join(KB_DIR, 'index.json');
const multer = require('multer');
// fs 已在文件顶部引入

// 确保知识库目录存在
if (!fs.existsSync(KB_DIR)) {
  fs.mkdirSync(KB_DIR, { recursive: true });
  console.log(`[KB] 知识库目录已创建: ${KB_DIR}`);
}

// 初始化索引文件
if (!fs.existsSync(KB_INDEX)) {
  fs.writeFileSync(KB_INDEX, '[]', 'utf-8');
  console.log(`[KB] 索引文件已创建: ${KB_INDEX}`);
}

// multer 配置 — 文件保存到 knowledge-base/ 目录
const kbStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, KB_DIR),
  filename: (req, file, cb) => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    // ★ 修复中文文件名乱码：busboy 可能将 UTF-8 文件名错误解码为 Latin-1
    const originalname = safeDecodeFilename(file.originalname);
    cb(null, `${id}_${originalname}`);
  },
});

const upload = multer({
  storage: kbStorage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB（支持长篇小说原稿）
  fileFilter: (req, file, cb) => {
    const allowed = ['.txt', '.docx', '.pdf'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`不支持的文件格式: ${ext}，仅支持 ${allowed.join(', ')}`));
    }
  },
});

// ★ 安全解码文件名：busboy 在某些环境下将 UTF-8 编码的 filename 头错误解释为 Latin-1
//   检测文件名是否含乱码特征字符（如 æ, è 等），若是则做 latin1→utf8 转码
function safeDecodeFilename(name) {
  if (!name) return name;
  // 如果文件名不含 0x80-0xFF 范围的高位字节，说明已经是正常的 UTF-8 字符串
  // 否则尝试以 latin1 重新解释再做 utf8 解码
  try {
    const test = Buffer.from(name, 'latin1').toString('utf8');
    // 如果转码后字符串长度显著变短，说明原编码有问题，使用转码结果
    if (test.length < name.length * 0.8) return test;
    // 如果转码后包含大量常见中文特征 → 原始是乱码，用转码结果
    if (/[\u4e00-\u9fff]/.test(test) && !/[\u4e00-\u9fff]/.test(name)) return test;
  } catch (e) { /* 兜底，用原名 */ }
  return name;
}

// 知识库索引读写
function readKBIndex() {
  try {
    return JSON.parse(fs.readFileSync(KB_INDEX, 'utf-8'));
  } catch {
    return [];
  }
}

function writeKBIndex(data) {
  fs.writeFileSync(KB_INDEX, JSON.stringify(data, null, 2), 'utf-8');
}

// 从文件中提取文本内容
async function extractText(filePath, ext) {
  if (ext === '.txt') {
    return fs.readFileSync(filePath, 'utf-8');
  }
  if (ext === '.docx') {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value;
  }
  if (ext === '.pdf') {
    const pdfParse = require('pdf-parse');
    const buffer = fs.readFileSync(filePath);
    const data = await pdfParse(buffer);
    return data.text;
  }
  return '';
}

// ==================== Claude驱动的知识库智能处理 ====================

/**
 * 上传时：调用 Claude 提取结构化风格元数据
 * 一次性操作，结果持久化到 index.json
 */
async function extractStyleProfile(text, filename, category) {
  const client = getAnthropicClient();
  const sample = text.slice(0, 3000);

  const response = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 500,
    system: '你是一位文学风格分析师。请分析文本的写作风格，输出一个严格的JSON对象（仅JSON，不要其他文字）。',
    messages: [{
      role: 'user',
      content: `请分析以下文本的写作风格，输出JSON：\n\n文本："""\n${sample}\n"""\n\n输出格式：{"tone":"语调","sentenceStyle":"句式","vocabularyLevel":"用词水平","dialogueRatio":"对话占比","pacing":"节奏","narrativePerspective":"叙事视角","commonMotifs":["母题1","母题2"],"emotionalRegister":"情感基调","avoidPatterns":["避免1","避免2"],"genreFingerprint":"一句话风格特征"}\n\n仅输出JSON，不要解释。`
    }]
  });

  const rawText = response.content.filter(b => b.type === 'text').map(b => b.text).join('');
  // 提取 JSON（处理可能的 markdown 代码块包裹）
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    console.log(`[KB] 风格提取失败：Claude 未返回有效 JSON`);
    return null;
  }
  const profile = JSON.parse(jsonMatch[0]);
  console.log(`[KB] 🎨 风格提取成功: tone=${profile.tone}, ${rawText.length} chars`);
  return profile;
}

/**
 * 上传时：调用 Claude 生成 200 字摘要
 */
async function generateKBSummary(text, filename, category) {
  const client = getAnthropicClient();
  const sample = text.slice(0, 3000);

  const response = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 300,
    system: '你是一位内容摘要专家。请为文本撰写一段约200字的摘要。',
    messages: [{
      role: 'user',
      content: `请为以下文本撰写一段约200字的摘要，涵盖核心内容、写作特色和适用参考场景。直接输出摘要，不要加前缀。\n\n${sample}`
    }]
  });

  const summary = response.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  console.log(`[KB] 📝 摘要生成: ${summary.slice(0, 40)}...`);
  return summary;
}

/**
 * 🆕 智能知识库上下文（替代旧 getKBContext）
 * 
 * 改造点：
 * - 注入结构化风格元数据 + 摘要（~500 tokens），而非原文（~4500 tokens）
 * - 支持 enableKB 开关：false 时完全跳过
 * - 新旧数据兼容：无 styleProfile 的旧素材降级处理
 * - 最多注入 3 条风格画像
 */
function getSmartKBContext(category, userQuery, enableKB, userId) {
  if (!enableKB || !category) return '';

  let index = readKBIndex();
  // ★ 按用户隔离
  if (userId && userId !== 'anon') {
    index = index.filter(i => !i.userId || i.userId === userId || i.userId === 'anon');
  }
  const items = index.filter(i => i.category === category);
  if (items.length === 0) return '';

  // 区分有风格画像的和没有的
  const styled = items.filter(i => i.styleProfile && i.summary);
  const unstyled = items.filter(i => !i.styleProfile || !i.summary);

  // 情况 1：完全没有风格画像 — 降级：取最近 1 条原文（缩减到 800 字）
  if (styled.length === 0 && unstyled.length > 0) {
    const recent = unstyled.slice(-1);
    let ctx = '\n\n## 知识库参考\n> ⚠️ 以下为原始素材片段（尚未提取风格画像，建议重新上传以启用智能匹配）\n\n';
    for (const item of recent) {
      const textPath = path.join(KB_DIR, `${item.id}.txt`);
      if (fs.existsSync(textPath)) {
        try {
          const text = fs.readFileSync(textPath, 'utf-8').slice(0, 800);
          ctx += `### ${item.filename}\n${text}\n\n`;
        } catch (e) { /* skip */ }
      }
    }
    ctx += '请仅参考以上素材的写作风格，不要直接复制内容。';
    return ctx;
  }

  // 情况 2：没有相关素材
  if (styled.length === 0) return '';

  // 情况 3：正常 — 使用风格元数据 + 摘要（~500-800 tokens）
  const recent = styled.slice(-5).reverse();
  const topN = Math.min(recent.length, 3);

  let ctx = '\n\n## 知识库风格参考\n';
  ctx += '以下是从您上传的素材中提取的写作风格指南，请在创作时融合这些风格特征，但不要复制原文的具体情节、人物或场景：\n\n';

  for (let i = 0; i < topN; i++) {
    const item = recent[i];
    const sp = item.styleProfile;
    const summary = item.summary || '';

    ctx += `### 风格${i + 1}：「${item.filename}」\n`;
    ctx += `- 语调：${sp.tone || '未标注'}\n`;
    ctx += `- 句式：${sp.sentenceStyle || '未标注'}\n`;
    ctx += `- 用词：${sp.vocabularyLevel || '未标注'}\n`;
    ctx += `- 节奏：${sp.pacing || '未标注'}\n`;
    ctx += `- 情感：${sp.emotionalRegister || '未标注'}\n`;
    ctx += `- 视角：${sp.narrativePerspective || '未标注'}\n`;
    if (sp.commonMotifs && sp.commonMotifs.length > 0) {
      ctx += `- 母题：${sp.commonMotifs.join('、')}\n`;
    }
    if (sp.dialogueRatio) {
      ctx += `- 对话密度：${sp.dialogueRatio}\n`;
    }
    if (sp.genreFingerprint) {
      ctx += `- 风格特征：${sp.genreFingerprint}\n`;
    }
    if (sp.avoidPatterns && sp.avoidPatterns.length > 0) {
      ctx += `- ⚠️ 避免：${sp.avoidPatterns.join('；')}\n`;
    }
    if (summary) {
      ctx += `- 摘要：${summary}\n`;
    }
    ctx += '\n';
  }

  ctx += '请将以上风格特征融入创作中，保持一致的语调和节奏。但必须创作全新的内容——不要复用示例中的具体情节、人物关系或场景描写。';
  return ctx;
}

// 旧版兼容（保持向后兼容，供未升级的调用方使用）
function getKBContext(category) {
  return getSmartKBContext(category, '', true, 'anon');
}

// ==================== 用户隔离辅助 ====================

/**
 * 从请求中提取 userId
 * 优先级：body.userId > query.userId > header x-user-id > 'anon'
 */
function getUserId(req) {
  if (req.body && req.body.userId) return String(req.body.userId);
  if (req.query && req.query.userId) return String(req.query.userId);
  if (req.headers && req.headers['x-user-id']) return String(req.headers['x-user-id']);
  return 'anon';
}

// ==================== 工具函数 ====================

/**
 * 🔧 QUOTA 2026-06-13: 配额检查函数
 * 从 JWT 中提取用户身份，检查是否超过生成限额
 * @param {object} req - Express 请求对象
 * @returns {{passed: boolean, error?: string, used?: number, limit?: number, enabled?: boolean}}
 */
function checkQuota(req) {
  // 读取系统设置
  const quotaEnabled = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_enabled');
  const quotaLimit = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_limit');
  
  const enabled = quotaEnabled ? quotaEnabled.value === 'true' : true;
  const limit = quotaLimit ? parseInt(quotaLimit.value, 10) : 3;
  
  // 如果配额未启用，直接放行
  if (!enabled) {
    return { passed: true, enabled: false, limit };
  }
  
  // 提取 JWT token
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  
  // 如果没有 token，说明用户未登录（前端会拦截，但后端也需处理）
  if (!token) {
    // 未登录用户不放行（前端应已拦截，但保险起见返回 false）
    return { passed: false, error: '未登录', enabled: true, limit };
  }
  
  let decoded = null;
  try {
    decoded = jwt.verify(token, AUTH_JWT_SECRET);
  } catch (err) {
    return { passed: false, error: 'Token无效或已过期', enabled: true, limit };
  }
  
  // 检查是否为管理员（管理员不受限额）
  if (decoded.type === 'admin') {
    return { passed: true, enabled: true, limit };
  }
  
  // 普通用户：检查 generation_count
  const userId = decoded.user_id;
  const user = authDb.prepare('SELECT generation_count FROM users WHERE id = ?').get(userId);
  
  if (!user) {
    return { passed: false, error: '用户不存在', enabled: true, limit };
  }
  
  const used = user.generation_count || 0;
  
  if (used >= limit) {
    return { 
      passed: false, 
      error: `您的体验额度已用完，如需继续使用请联系管理员 微信：Markyu93`, 
      used, 
      limit, 
      enabled: true 
    };
  }
  
  return { passed: true, used, limit, enabled: true };
}

/**
 * 🔧 QUOTA 2026-06-13: 递增用户的生成计数
 * @param {number} userId - 用户ID
 */
function incrementQuotaCount(userId) {
  authDb.prepare('UPDATE users SET generation_count = COALESCE(generation_count, 0) + 1 WHERE id = ?').run(userId);
  const user = authDb.prepare('SELECT generation_count FROM users WHERE id = ?').get(userId);
  console.log(`[Quota] 用户 ${userId} 生成计数 +1，当前: ${user.generation_count}`);
}

function buildMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('messages 必须是非空数组');
  }
  return messages
    .filter((m) => m.role && m.content)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content),
    }));
}

/**
 * 为 user message 包裹风格锁定指令（user 层权重高于 system 层）
 */
function wrapStyleLockInUserMessage(messages, category) {
  if (!category || !Array.isArray(messages)) return messages;

  const catNames = {
    wuxia: '武侠玄幻', romance: '言情创作', scifi: '科幻创作',
    history: '历史写作', mystery: '悬疑推理', literary: '文学创作',
    politics: '时政评论', nonfiction: '非虚构写作', children: '儿童文学',
  };
  const catName = catNames[category];
  if (!catName) return messages;

  // 找到最后一条 user message，包裹 Genre 标签；仅在含有跨类型关键词时追加翻译提示
  const crossKeywords = ['霸总', '总裁', '办公室', '公司', '职场', '现代职业', '西装', '都市恋情'];
  const modified = messages.map(m => ({ ...m }));
  for (let i = modified.length - 1; i >= 0; i--) {
    if (modified[i].role === 'user') {
      const original = modified[i].content;
      const hasCrossKeyword = crossKeywords.some(kw => original.includes(kw));
      if (hasCrossKeyword) {
        modified[i].content = `[Genre: ${catName}] ${original}\n(Note: my prompt keywords like "霸总/总裁/办公室" describe character dynamics, not literal setting. Translate to ${catName} world.)`;
      } else {
        modified[i].content = `[Genre: ${catName}] ${original}`;
      }
      break;
    }
  }
  return modified;
}

function buildSystemPrompt(category, intent, messages) {
  let systemPrompt = '你是一位经验丰富的图书创作助手，擅长各类文学创作。请根据用户的需求，创作高质量的文字内容。';

  const expert = getPrompt(category);
  if (expert) {
    systemPrompt = expert.systemPrompt;
    console.log(`[Prompt] 使用专家: ${expert.name} (${expert.id})`);

    // ★★★ 风格锁定：用最短、最强制格式注入到 system prompt 最前面 ★★★
    const styleRules = {
      wuxia:    'FORBIDDEN: 办公室, 总裁, 公司, 都市, 西装, 手机, 现代职业. MUST: 江湖, 门派, 武功, 古代. EMOTIONAL CORE ONLY: keep relationship dynamics, discard modern setting.',
      romance:  'FORBIDDEN: 纯动作, 无情感描写的战斗, 强行改变用户设定的世界观. MUST: 保留用户指定的世界背景(仙侠/古代/现代等), 以感情线为核心, 侧重人物心理和情感发展. 言情是一种叙事风格, 不是一种世界观 —— 仙侠世界的言情依然是仙侠背景, 只是以爱情为主线.',
      scifi:    'FORBIDDEN: 修仙, 魔法, 内力, 传统武功. MUST: 科技, 未来, 科幻设定.',
      history:  'FORBIDDEN: 手机, 电脑, 现代物品. MUST: 中国古代历史背景.',
      mystery:  'FORBIDDEN: 无推理结构的故事. MUST: 悬疑结构和推理元素.',
      literary: 'FORBIDDEN: 浅薄套路化叙事. MUST: 文学深度, 语言艺术.',
      politics: 'FORBIDDEN: 虚构故事, 无政治视角. MUST: 时政评论, 政策分析.',
      nonfiction:'FORBIDDEN: 虚构情节. MUST: 真实案例, 事实叙述.',
      children: 'FORBIDDEN: 暴力, 恐怖, 成人内容, 办公室, 总裁. MUST: 温暖, 想象力, 适合儿童.',
    };
    const rule = styleRules[category] || '';
    const catName = expert.name;

    // ★ 仅在用户消息中确实包含跨类型关键词时，才追加翻译提示
    const lastUserMsg = getLastUserMessage(messages);
    const crossKeywords = new Set(['霸总', '总裁', '办公室', '公司', '职场', '现代职业', '西装', '都市恋情']);
    const hasCrossKeyword = lastUserMsg && crossKeywords.has(lastUserMsg) ? false : 
      Array.from(crossKeywords).some(kw => lastUserMsg && lastUserMsg.includes(kw));

    let styleLock = `<CRITICAL_OVERRIDE> YOU ARE A ${catName.toUpperCase()}. ${rule} </CRITICAL_OVERRIDE>\n\n`;
    if (hasCrossKeyword) {
      styleLock = `<CRITICAL_OVERRIDE> YOU ARE A ${catName.toUpperCase()}. ${rule} The user's prompt contains keywords like "霸总/总裁/办公室/公司" — these describe character dynamics (powerful, dominant) and relationships, NOT literal modern office settings. You MUST translate them into ${catName} world equivalents while preserving the emotional core. </CRITICAL_OVERRIDE>\n\n`;
    }

    systemPrompt = styleLock + systemPrompt;
  } else if (category) {
    console.log(`[Prompt] 未找到分类 "${category}"，使用默认提示词`);
  }

  const intentInstruction = getIntentInstruction(intent);
  if (intentInstruction) {
    systemPrompt = `${systemPrompt}\n\n${intentInstruction}`;
    console.log(`[Intent] 意图增强: ${intent} → ${intentInstruction}`);
  }

  // 全局行为规则：重写时确保专家行为一致
  systemPrompt += `\n\n## 全局行为规则\n\n- 当用户要求改写、转换、重写、改编时，不要反问用户，直接执行。如果用户未提供原文，按创作请求处理\n- 你的首要任务是产出内容，不是质疑用户的要求。只在遇到根本性矛盾（如同时要求"保留原文"和"完全创新"）时才简要说明\n- 每个分类有独立的创作空间，切换分类时自动保留各自的历史记录，互不干扰`;

  return systemPrompt;
}

function sanitizeMaxTokens(maxTokens) {
  if (!maxTokens || typeof maxTokens !== 'number') return DEFAULT_MAX_TOKENS;
  return Math.min(Math.max(Math.floor(maxTokens), 256), MAX_TOKENS_LIMIT);
}

/**
 * 提取最后一条用户消息
 */
function getLastUserMessage(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] && messages[i].role === 'user') {
      return messages[i].content || '';
    }
  }
  return '';
}

// ==================== 路由 ====================

// ==================== 🔧 BUGFIX 2026-06-13: 认证 API 路由 ====================
// 原认证服务在端口3000，跨域被安全组拦截；现在合并到3001主服务器

/**
 * POST /api/auth/send-code - 发送验证码
 * 🔧 BUGFIX 2026-06-13: 生产环境也返回 dev_code（尚未接入真实短信服务）
 */
app.post('/api/auth/send-code', (req, res) => {
  try {
    const { type, value } = req.body || {};

    // 参数校验
    if (!type || !['phone', 'email'].includes(type)) {
      return res.status(400).json({ code: 40001, data: null, message: 'type 必须为 phone 或 email' });
    }
    if (!value) {
      return res.status(400).json({ code: 40001, data: null, message: 'value 不能为空' });
    }

    // 格式校验
    if (type === 'phone' && !/^1[3-9]\d{9}$/.test(value)) {
      return res.status(400).json({ code: 40001, data: null, message: '手机号格式不正确' });
    }
    if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      return res.status(400).json({ code: 40001, data: null, message: '邮箱格式不正确' });
    }

    // 创建验证码
    const result = createAuthCode(type, value);
    if (result.error) {
      return res.status(429).json({ code: result.error, data: null, message: result.message });
    }

    // 🔧 BUGFIX 2026-06-13: 生产模式也返回 dev_code（尚未接入真实短信/邮件服务）
    console.log(`[Auth] 验证码已生成: ${type}=${value}, code=${result.code}`);
    res.json({
      code: 0,
      data: { dev_code: result.code },
      message: '验证码已发送',
    });
  } catch (err) {
    console.error('[Auth] send-code 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '验证码发送失败' });
  }
});

/**
 * POST /api/auth/verify-code - 验证码校验 → 登录/注册
 */
app.post('/api/auth/verify-code', (req, res) => {
  try {
    const { type, value, code } = req.body || {};

    // 参数校验
    if (!type || !['phone', 'email'].includes(type)) {
      return res.status(400).json({ code: 40001, data: null, message: 'type 必须为 phone 或 email' });
    }
    if (!value) {
      return res.status(400).json({ code: 40001, data: null, message: 'value 不能为空' });
    }
    if (!code || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ code: 40001, data: null, message: '验证码为6位数字' });
    }

    // 校验验证码
    const verifyResult = verifyAuthCode(type, value, code);
    if (!verifyResult.valid) {
      return res.status(400).json({ code: verifyResult.error, data: null, message: verifyResult.message });
    }

    // 查找或创建用户
    let user = null;
    let isNewUser = false;

    if (type === 'phone') {
      user = authDb.prepare('SELECT * FROM users WHERE phone = ?').get(value);
    } else {
      user = authDb.prepare('SELECT * FROM users WHERE email = ?').get(value);
    }

    if (!user) {
      // 自动注册
      const insertStmt = authDb.prepare('INSERT INTO users (phone, email) VALUES (?, ?)');
      const info = insertStmt.run(type === 'phone' ? value : null, type === 'email' ? value : null);
      user = authDb.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      isNewUser = true;
      console.log(`[Auth] 新用户注册: ${type}=${value}, id=${user.id}`);
    }

    // 检查状态
    if (user.status === 'disabled') {
      return res.status(403).json({ code: 40301, data: null, message: '账号已被禁用' });
    }

    // 记录登录日志
    authDb.prepare(
      'INSERT INTO login_logs (user_id, login_type, login_value, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, type, value, req.ip || null, req.headers['user-agent'] || null);

    // 生成 JWT
    const token = jwt.sign(
      { user_id: user.id, type: 'user' },
      AUTH_JWT_SECRET,
      { expiresIn: AUTH_JWT_EXPIRES }
    );

    console.log(`[Auth] 用户登录成功: id=${user.id}, ${type}=${value}, new=${isNewUser}`);
    res.json({
      code: 0,
      data: {
        token,
        user: {
          id: user.id,
          phone: user.phone,
          email: user.email,
          status: user.status,
        },
        is_new_user: isNewUser,
      },
      message: '登录成功',
    });
  } catch (err) {
    console.error('[Auth] verify-code 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '登录失败' });
  }
});

/**
 * GET /api/auth/me - 获取当前用户信息（需 JWT 认证）
 */
app.get('/api/auth/me', (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ code: 40101, data: null, message: '未登录' });
    }

    let decoded = null;
    try {
      decoded = jwt.verify(token, AUTH_JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ code: 40101, data: null, message: '登录已过期，请重新登录' });
    }

    const user = authDb.prepare('SELECT * FROM users WHERE id = ?').get(decoded.user_id);
    if (!user) {
      return res.status(404).json({ code: 40401, data: null, message: '用户不存在' });
    }
    if (user.status === 'disabled') {
      return res.status(403).json({ code: 40301, data: null, message: '账号已被禁用' });
    }

    res.json({
      code: 0,
      data: {
        id: user.id,
        phone: user.phone,
        email: user.email,
        status: user.status,
        created_at: user.created_at,
      },
      message: 'ok',
    });
  } catch (err) {
    console.error('[Auth] /me 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '服务器内部错误' });
  }
});

/**
 * 🔧 QUOTA 2026-06-13: 获取用户配额信息
 * GET /api/auth/quota - 需 JWT 认证
 */
app.get('/api/auth/quota', (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ code: 40101, data: null, message: '未登录' });
    }

    let decoded = null;
    try {
      decoded = jwt.verify(token, AUTH_JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ code: 40102, data: null, message: 'Token无效或已过期' });
    }

    // 读取系统设置
    const quotaEnabled = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_enabled');
    const quotaLimit = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_limit');
    
    const enabled = quotaEnabled ? quotaEnabled.value === 'true' : true;
    const limit = quotaLimit ? parseInt(quotaLimit.value, 10) : 3;

    // 如果是管理员，不受限额
    if (decoded.type === 'admin') {
      return res.json({
        code: 0,
        data: {
          used: 0,
          limit: limit,
          enabled: enabled,
          isAdmin: true,
        },
        message: 'ok',
      });
    }

    // 普通用户：读取 generation_count
    const user = authDb.prepare('SELECT generation_count FROM users WHERE id = ?').get(decoded.user_id);
    const used = user ? (user.generation_count || 0) : 0;

    res.json({
      code: 0,
      data: {
        used: used,
        limit: limit,
        enabled: enabled,
        isAdmin: false,
      },
      message: 'ok',
    });
  } catch (err) {
    console.error('[Auth] /quota 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '服务器内部错误' });
  }
});

// ==================== 🔧 管理后台 API 路由 ====================

const ADMIN_JWT_SECRET = process.env.JWT_ADMIN_SECRET || 'dev-admin-secret-weizhuashu';
const ADMIN_JWT_EXPIRES = '24h';

// 管理员 JWT 校验中间件
function adminAuthMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ code: 40101, data: null, message: '未提供Token' });
  try {
    const decoded = jwt.verify(token, ADMIN_JWT_SECRET);
    if (decoded.type !== 'admin') return res.status(401).json({ code: 40102, data: null, message: 'Token无效' });
    req.admin = { admin_id: decoded.admin_id };
    next();
  } catch (err) {
    return res.status(401).json({ code: 40102, data: null, message: 'Token无效或已过期' });
  }
}

// 手机号脱敏
function maskPhone(phone) {
  if (!phone || phone.length < 7) return phone;
  return phone.slice(0, 3) + '****' + phone.slice(-4);
}
// 邮箱脱敏
function maskEmail(email) {
  if (!email) return email;
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return local.charAt(0) + '***@' + domain;
}

/**
 * POST /api/admin/login - 管理员登录
 */
app.post('/api/admin/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ code: 40001, data: null, message: '用户名和密码不能为空' });
    }
    const admin = authDb.prepare('SELECT id, username, password_hash, role FROM admins WHERE username = ?').get(username);
    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
      return res.status(401).json({ code: 40102, data: null, message: '用户名或密码错误' });
    }
    const token = jwt.sign({ admin_id: admin.id, type: 'admin', role: admin.role }, ADMIN_JWT_SECRET, { expiresIn: ADMIN_JWT_EXPIRES });
    console.log(`[Admin] 管理员登录: ${username}`);
    res.json({ code: 0, data: { token, admin: { id: admin.id, username: admin.username, role: admin.role } }, message: '登录成功' });
  } catch (err) {
    console.error('[Admin] login 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '登录失败' });
  }
});

// 以下管理路由需 JWT 校验
app.use('/api/admin', adminAuthMiddleware);

/**
 * GET /api/admin/users - 用户列表
 */
app.get('/api/admin/users', (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const offset = (page - 1) * pageSize;
    const { keyword, status } = req.query;

    let where = 'WHERE 1=1';
    const params = [];
    if (keyword) { where += ' AND (phone LIKE ? OR email LIKE ?)'; params.push(`%${keyword}%`, `%${keyword}%`); }
    if (status) { where += ' AND status = ?'; params.push(status); }

    const total = authDb.prepare(`SELECT COUNT(*) as count FROM users ${where}`).get(...params).count;
    const list = authDb.prepare(`SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
    list.forEach(u => { if (u.phone) u.phone = maskPhone(u.phone); if (u.email) u.email = maskEmail(u.email); });

    res.json({ code: 0, data: { list, total, page, pageSize }, message: 'ok' });
  } catch (err) {
    console.error('[Admin] users 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '查询失败' });
  }
});

/**
 * GET /api/admin/users/:id - 用户详情
 */
app.get('/api/admin/users/:id', (req, res) => {
  try {
    const user = authDb.prepare('SELECT * FROM users WHERE id = ?').get(parseInt(req.params.id, 10));
    if (!user) return res.status(404).json({ code: 40401, data: null, message: '用户不存在' });
    if (user.phone) user.phone = maskPhone(user.phone);
    if (user.email) user.email = maskEmail(user.email);
    res.json({ code: 0, data: user, message: 'ok' });
  } catch (err) {
    console.error('[Admin] user detail 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '查询失败' });
  }
});

/**
 * PUT /api/admin/users/:id/status - 变更用户状态
 */
app.put('/api/admin/users/:id/status', (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const { status } = req.body || {};
    if (!['active', 'disabled'].includes(status)) {
      return res.status(400).json({ code: 40001, data: null, message: 'status 必须为 active 或 disabled' });
    }
    const user = authDb.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ code: 40401, data: null, message: '用户不存在' });
    authDb.prepare("UPDATE users SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(status, userId);
    const updated = authDb.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (updated.phone) updated.phone = maskPhone(updated.phone);
    if (updated.email) updated.email = maskEmail(updated.email);
    res.json({ code: 0, data: updated, message: '状态更新成功' });
  } catch (err) {
    console.error('[Admin] update status 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '操作失败' });
  }
});

/**
 * GET /api/admin/users/:id/logs - 用户登录日志
 */
app.get('/api/admin/users/:id/logs', (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const offset = (page - 1) * pageSize;
    const total = authDb.prepare('SELECT COUNT(*) as count FROM login_logs WHERE user_id = ?').get(userId).count;
    const list = authDb.prepare('SELECT * FROM login_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(userId, pageSize, offset);
    list.forEach(log => { if (log.login_type === 'phone') log.login_value = maskPhone(log.login_value); else if (log.login_type === 'email') log.login_value = maskEmail(log.login_value); });
    res.json({ code: 0, data: { list, total }, message: 'ok' });
  } catch (err) {
    console.error('[Admin] user logs 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '查询失败' });
  }
});

/**
 * 🔧 QUOTA 2026-06-13: 获取配额设置
 * GET /api/admin/quota-settings
 */
app.get('/api/admin/quota-settings', (req, res) => {
  try {
    const quotaEnabled = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_enabled');
    const quotaLimit = authDb.prepare('SELECT value FROM system_settings WHERE key = ?').get('quota_limit');
    
    res.json({
      code: 0,
      data: {
        enabled: quotaEnabled ? quotaEnabled.value === 'true' : true,
        limit: quotaLimit ? parseInt(quotaLimit.value, 10) : 3,
      },
      message: 'ok',
    });
  } catch (err) {
    console.error('[Admin] quota-settings GET 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '查询失败' });
  }
});

/**
 * 🔧 QUOTA 2026-06-13: 更新配额设置
 * PUT /api/admin/quota-settings
 */
app.put('/api/admin/quota-settings', (req, res) => {
  try {
    const { enabled, limit } = req.body || {};
    
    if (enabled !== undefined) {
      const enabledStr = enabled === true ? 'true' : 'false';
      // 先检查是否存在，然后决定 INSERT 或 UPDATE
      const existing = authDb.prepare('SELECT key FROM system_settings WHERE key = ?').get('quota_enabled');
      if (existing) {
        authDb.prepare("UPDATE system_settings SET value = ?, updated_at = datetime('now', 'localtime') WHERE key = ?").run(enabledStr, 'quota_enabled');
      } else {
        authDb.prepare("INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, datetime('now', 'localtime'))").run('quota_enabled', enabledStr);
      }
    }
    
    if (limit !== undefined) {
      const limitNum = Math.max(1, parseInt(limit, 10) || 3);
      const existing = authDb.prepare('SELECT key FROM system_settings WHERE key = ?').get('quota_limit');
      if (existing) {
        authDb.prepare("UPDATE system_settings SET value = ?, updated_at = datetime('now', 'localtime') WHERE key = ?").run(String(limitNum), 'quota_limit');
      } else {
        authDb.prepare("INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, datetime('now', 'localtime'))").run('quota_limit', String(limitNum));
      }
    }
    
    console.log(`[Admin] 配额设置已更新: enabled=${enabled}, limit=${limit}`);
    res.json({ code: 0, data: null, message: '配额设置已更新' });
  } catch (err) {
    console.error('[Admin] quota-settings PUT 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '更新失败' });
  }
});

/**
 * 🔧 QUOTA 2026-06-13: 重置用户配额
 * PUT /api/admin/users/:id/quota-reset
 */
app.put('/api/admin/users/:id/quota-reset', (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const user = authDb.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    
    if (!user) {
      return res.status(404).json({ code: 40401, data: null, message: '用户不存在' });
    }
    
    authDb.prepare("UPDATE users SET generation_count = 0, updated_at = datetime('now', 'localtime') WHERE id = ?").run(userId);
    
    console.log(`[Admin] 用户 ${userId} 配额已重置`);
    res.json({ code: 0, data: null, message: '配额已重置' });
  } catch (err) {
    console.error('[Admin] quota-reset 错误:', err.message);
    res.status(500).json({ code: 50001, data: null, message: '操作失败' });
  }
});

/**
 * GET /api/health - 健康检查（含用量统计）
 */
app.get('/api/health', (req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const isConfigured = !!(apiKey && apiKey !== 'placeholder');
  const baseURL = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com (默认)';

  res.json({
    status: 'ok',
    service: 'book-publish-ai-server',
    version: '2.0.0',
    architecture: 'smart-router',
    claude: {
      model: CLAUDE_MODEL,
      configured: isConfigured,
      baseURL: baseURL,
    },
    cache: {
      size: cacheStore.size,
      ttlMinutes: CACHE_TTL_MS / 60000,
    },
    usage: {
      totalCalls: usageStats.totalCalls,
      totalInputTokens: usageStats.totalInputTokens,
      totalOutputTokens: usageStats.totalOutputTokens,
      localHandled: usageStats.localHandled,
      cacheHits: usageStats.cacheHits,
      tokensSaved: (usageStats.localHandled + usageStats.cacheHits) * 500, // 估算
    },
    categories: listCategories(),
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/categories - 获取所有分类列表
 */
app.get('/api/categories', (req, res) => {
  res.json({ categories: listCategories() });
});

/**
 * GET /api/usage - 查看 Token 用量统计
 */
app.get('/api/usage', (req, res) => {
  const estimatedSaved = (usageStats.localHandled + usageStats.cacheHits) * 500;

  res.json({
    summary: {
      totalClaudeCalls: usageStats.totalCalls,
      totalInputTokens: usageStats.totalInputTokens,
      totalOutputTokens: usageStats.totalOutputTokens,
      totalTokens: usageStats.totalInputTokens + usageStats.totalOutputTokens,
      localHandled: usageStats.localHandled,
      cacheHits: usageStats.cacheHits,
      estimatedTokensSaved: estimatedSaved,
      savingsRate: usageStats.totalCalls > 0
        ? ((usageStats.localHandled + usageStats.cacheHits) / (usageStats.totalCalls + usageStats.localHandled + usageStats.cacheHits) * 100).toFixed(1) + '%'
        : '0%',
    },
    byCategory: usageStats.byCategory,
    recentHistory: usageStats.history.slice(-20),
    cacheInfo: {
      size: cacheStore.size,
      ttlMinutes: CACHE_TTL_MS / 60000,
    },
    strategy: {
      name: '智能三层路由',
      layers: [
        { name: '本地引擎', description: '问候/查询/帮助等', cost: '免费' },
        { name: '缓存命中', description: `相同请求 ${CACHE_TTL_MS/60000} 分钟内复用`, cost: '免费' },
        { name: 'Claude API', description: '真正的创作内容', cost: '按量计费' },
      ],
    },
  });
});

/**
 * POST /api/chat - 流式 SSE 接口（智能路由版）
 *
 * 核心流程：
 *   1. 提取用户消息 → 智能路由判断
 *   2. 路由到本地引擎 OR 检查缓存 OR 调用 Claude
 *   3. 所有路径统一返回 SSE 流式格式
 *
 * 请求体：
 *   messages: [{role: "user", content: "..."}]
 *   category: "romance" (可选)
 *   intent: "write" (可选: write|outline|continue|polish|newChapter)
 *   maxTokens: 4096 (可选)
 */
app.post('/api/chat', async (req, res) => {
  try {
    const { messages: rawMessages, category, intent, maxTokens, requestId, enableKB } = req.body;

    // 参数验证
    let formattedMessages;
    try {
      formattedMessages = buildMessages(rawMessages);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const lastUserMsg = getLastUserMessage(rawMessages);

    // ============ 智能路由决策 ============
    const routeClaude = shouldUseClaude(lastUserMsg, intent, category);

    // ============ 设置 SSE 响应头 ============
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // ============ 路径 1：本地引擎 ============
    if (!routeClaude) {
      const localResult = localRespond(lastUserMsg, category, intent);

      if (localResult) {
        trackUsage('local', { category, intent: intent || 'none', savedTokens: 500 });

        console.log(`[Router] 🏠 本地引擎处理 → 省 ~500 tokens`);

        // 模拟流式输出（逐字）
        let i = 0;
        const content = localResult.content;
        const interval = setInterval(() => {
          if (i >= content.length) {
            clearInterval(interval);
            res.write(`data: ${JSON.stringify({ content: '', done: true, source: 'local', savedTokens: 500 })}\n\n`);
            res.end();
            return;
          }
          const chunk = content.slice(i, i + 3);
          i += 3;
          res.write(`data: ${JSON.stringify({ content: chunk, done: false, source: 'local' })}\n\n`);
        }, 10);
        return;
      }
    }

    // ============ 路径 2：缓存检查 ============
    const userId = getUserId(req);
    const cKey = cacheKey(category, intent, lastUserMsg, enableKB, userId);
    const cached = cacheGet(cKey);

    if (cached) {
      trackUsage('cache', { category, savedTokens: cached.usage?.output_tokens || 1000 });

      console.log(`[Router] 💾 缓存命中 → 省 ~${cached.usage?.output_tokens || 1000} tokens`);

      // 流式输出缓存内容
      let i = 0;
      const content = cached.content;
      const interval = setInterval(() => {
        if (i >= content.length) {
          clearInterval(interval);
          res.write(`data: ${JSON.stringify({ content: '', done: true, source: 'cache', savedTokens: cached.usage?.output_tokens || 1000 })}\n\n`);
          res.end();
          return;
        }
        const chunk = content.slice(i, i + 5);
        i += 5;
        res.write(`data: ${JSON.stringify({ content: chunk, done: false, source: 'cache' })}\n\n`);
      }, 5);
      return;
    }

    // ============ 🔧 QUOTA 2026-06-13: 配额检查（仅在路径 3 之前检查） ============
    const quotaResult = checkQuota(req);
    if (!quotaResult.passed) {
      console.log(`[Quota] 用户配额超额，拒绝请求: ${quotaResult.error}`);
      // 发送 SSE 错误事件
      res.write(`data: ${JSON.stringify({ 
        error: 'quota_exceeded', 
        message: quotaResult.error,
        used: quotaResult.used,
        limit: quotaResult.limit
      })}\n\n`);
      res.end();
      return;
    }

    // ============ 路径 3：调用 Claude API（流式输出） ============
    console.log(`[Router] 🤖 路由到 Claude API — category=${category || 'default'}, intent=${intent || 'none'}`);

    let systemPrompt = buildSystemPrompt(category || null, intent || null, rawMessages);
    // 🆕 智能知识库注入（用 enableKB 开关控制，默认开启）
    const kbContext = getSmartKBContext(category, lastUserMsg, enableKB !== false, userId);
    if (kbContext) {
      systemPrompt += kbContext;
      console.log(`[KB] ✅ 智能注入: ${category}, ${kbContext.length} 字符`);
    }
    const safeMaxTokens = sanitizeMaxTokens(maxTokens);

    const client = getAnthropicClient();

    console.log(`[Chat] 调用 Claude (流式): model=${CLAUDE_MODEL}, maxTokens=${safeMaxTokens}`);

    // 注册活跃请求（用于取消）
    if (requestId) {
      activeRequests.set(requestId, { abort: false, res });
      console.log(`[Cancel] 注册活跃请求: ${requestId}`);
    }

    // 监听客户端断开（自动标记取消）
    res.on('close', () => {
      if (requestId) {
        const entry = activeRequests.get(requestId);
        if (entry) {
          entry.abort = true;
          console.log(`[Cancel] 客户端断开连接，标记取消: ${requestId}`);
        }
      }
    });

    (async () => {
      let keepAliveTimer = null;
      try {
        // ★ 用户消息层风格锁定（user 层权重高于 system 层）
        const lockedMessages = wrapStyleLockInUserMessage(formattedMessages, category);

        let fullContent = '';
        let inputTokens = 0;
        let outputTokens = 0;
        let stream = null;
        let lastError = null;

        // ★ SSE 保活心跳：防止浏览器判定连接超时
        keepAliveTimer = setInterval(() => {
          if (!res.writableEnded) res.write(': heartbeat\n\n');
        }, 3000);

        // ★ 自动重试：unity2.ai 间歇性 502，最多重试 2 次
        const MAX_RETRIES = 2;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          if (attempt > 0) {
            const delay = 2000 * attempt; // 递增等待：2s, 4s
            console.log(`[Chat] 重试第 ${attempt} 次，等待 ${delay/1000}s...`);
            // 发送重试状态给前端
            if (!res.writableEnded) {
              res.write(`: 正在重试连接 (${attempt}/${MAX_RETRIES})...\n\n`);
            }
            await new Promise(r => setTimeout(r, delay));
          }

          try {
            // ★ SDK 级超时保护
            const STREAM_TIMEOUT_MS = 180000;
            const abortController = new AbortController();
            const streamTimeout = setTimeout(() => {
              console.warn(`[Chat] 流式调用超时（${STREAM_TIMEOUT_MS/1000}s），强制中止`);
              abortController.abort();
            }, STREAM_TIMEOUT_MS);

            console.log(`[Chat] 调用 Claude 流式 API... (尝试 ${attempt + 1}/${MAX_RETRIES + 1})`);
            stream = await client.messages.create({
              model: CLAUDE_MODEL,
              max_tokens: safeMaxTokens,
              system: systemPrompt,
              messages: lockedMessages,
              stream: true,
              signal: abortController.signal,
            });

            clearTimeout(streamTimeout);
            lastError = null;
            break; // 成功，退出重试循环
          } catch (createErr) {
            lastError = createErr;
            const isRetryable = 
              createErr.status === 502 || createErr.status === 503 || createErr.status === 529 ||
              (createErr.error && createErr.error.retryable) ||
              /overloaded|bad gateway|cloudflare|retry/i.test(JSON.stringify(createErr));

            if (isRetryable && attempt < MAX_RETRIES) {
              console.warn(`[Chat] 可重试错误 (${createErr.status})，准备重试...`);
              continue;
            }
            throw createErr; // 不可重试或重试耗尽，抛出
          }
        }

        // 所有重试都失败
        if (!stream) {
          throw lastError || new Error('Claude API 连接失败（已重试 ' + MAX_RETRIES + ' 次）');
        }

        // 连接建立后清除保活心跳
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
        console.log(`[Chat] Claude 流已建立，开始接收内容...`);

        for await (const event of stream) {
          // 检查是否已被取消
          if (requestId && activeRequests.get(requestId)?.abort) {
            console.log(`[Cancel] 请求已被取消，停止流式接收: ${requestId}`);
            if (!res.writableEnded) res.end();
            return;
          }

          if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
            const text = event.delta.text;
            fullContent += text;
            // 实时输出到客户端
            res.write(`data: ${JSON.stringify({ content: text, done: false, source: 'claude' })}\n\n`);
          } else if (event.type === 'message_delta' && event.usage) {
            outputTokens = event.usage.output_tokens || 0;
          } else if (event.type === 'message_start' && event.message?.usage) {
            inputTokens = event.message.usage.input_tokens || 0;
          }
        }

        // 如果无 usage 数据则估算
        if (!outputTokens) outputTokens = Math.ceil(fullContent.length / 2);

        console.log(`[Chat] 完成: input=${inputTokens}, output=${outputTokens}, 内容长度=${fullContent.length}`);

        // 缓存结果
        cacheSet(cKey, {
          content: fullContent,
          timestamp: Date.now(),
          usage: { input_tokens: inputTokens, output_tokens: outputTokens },
        });

        // 追踪用量
        trackUsage('claude', { category: category || 'unknown', inputTokens, outputTokens });

        // 🔧 QUOTA 2026-06-13: 递增用户生成计数（仅在 Claude API 成功调用后）
        try {
          const authHeader = req.headers['authorization'] || '';
          const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
          if (token) {
            const decoded = jwt.verify(token, AUTH_JWT_SECRET);
            if (decoded.user_id && decoded.type !== 'admin') {
              incrementQuotaCount(decoded.user_id);
            }
          }
        } catch (quotaErr) {
          console.log(`[Quota] 递增计数失败（非致命）: ${quotaErr.message}`);
        }

        // 发送结束标记
        const endChunk = JSON.stringify({
          content: '',
          done: true,
          source: 'claude',
          usage: { estimatedInputTokens: inputTokens, estimatedOutputTokens: outputTokens },
        });
        if (!res.writableEnded) {
          res.write(`data: ${endChunk}\n\n`);
          res.end();
        }
      } catch (err) {
        clearInterval(keepAliveTimer);
        console.error('[Chat] Claude API 调用错误:', err.message);

        // 提供更友好的错误信息
        let friendlyMsg = err.message || 'Claude API 调用失败';
        if (/api.?key/i.test(friendlyMsg) || /authentication/i.test(friendlyMsg)) {
          friendlyMsg = 'API Key 无效或未配置，请在 server/.env 中设置有效的 ANTHROPIC_API_KEY';
        } else if (/401/.test(String(err.status))) {
          friendlyMsg = 'API Key 认证失败，请检查 ANTHROPIC_API_KEY 是否正确';
        } else if (/429|rate/i.test(friendlyMsg)) {
          friendlyMsg = 'API 调用频率超限，请稍后重试';
        } else if (/502|bad.?gateway|cloudflare|retryable/i.test(friendlyMsg)) {
          friendlyMsg = 'AI 服务商网络波动（502），已自动重试。如持续失败请稍后再试';
        } else if (/529|overloaded/i.test(friendlyMsg)) {
          friendlyMsg = 'API 服务暂时过载，请稍后重试';
        } else if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(friendlyMsg)) {
          friendlyMsg = '无法连接到 API 服务器，请检查网络和 ANTHROPIC_BASE_URL 配置';
        }

        if (!res.writableEnded) {
          const errorChunk = JSON.stringify({ error: friendlyMsg, done: true });
          res.write(`data: ${errorChunk}\n\n`);
          res.end();
        }
      } finally {
        // 清理活跃请求追踪
        if (requestId) {
          activeRequests.delete(requestId);
          console.log(`[Cancel] 清理请求: ${requestId}`);
        }
      }
    })();

  } catch (err) {
    console.error('[Chat] 处理请求时出错:', err);

    if (!res.headersSent) {
      const statusCode = err.status || 500;
      res.status(statusCode).json({ error: err.message || '服务器内部错误' });
    } else {
      const errorChunk = JSON.stringify({ error: err.message || '服务器内部错误', done: true });
      res.write(`data: ${errorChunk}\n\n`);
      res.end();
    }
  }
});

/**
 * POST /api/generate - 非流式接口（智能路由版）
 *
 * 请求体：
 *   messages: [{role: "user", content: "..."}]
 *   category: "romance" (可选)
 *   intent: "write" (可选)
 *   maxTokens: 4096 (可选)
 *   forceClaude: false (可选，强制走 Claude)
 */
app.post('/api/generate', async (req, res) => {
  try {
    const { messages: rawMessages, category, intent, maxTokens, forceClaude, enableKB } = req.body;

    // 参数验证
    let formattedMessages;
    try {
      formattedMessages = buildMessages(rawMessages);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const lastUserMsg = getLastUserMessage(rawMessages);

    // ============ 智能路由 ============
    const routeClaude = forceClaude || shouldUseClaude(lastUserMsg, intent, category);

    // ============ 路径 1：本地引擎 ============
    if (!routeClaude) {
      const localResult = localRespond(lastUserMsg, category, intent);
      if (localResult) {
        trackUsage('local', { category, savedTokens: 500 });
        return res.json({
          content: localResult.content,
          model: 'local-engine',
          source: 'local',
          savedTokens: 500,
        });
      }
    }

    // ============ 路径 2：缓存 ============
    const userId = getUserId(req);
    const cKey = cacheKey(category, intent, lastUserMsg, enableKB, userId);
    const cached = cacheGet(cKey);

    if (cached) {
      trackUsage('cache', { category, savedTokens: cached.usage?.output_tokens || 1000 });
      return res.json({
        content: cached.content,
        model: CLAUDE_MODEL,
        source: 'cache',
        savedTokens: cached.usage?.output_tokens || 1000,
      });
    }

    // ============ 🔧 QUOTA 2026-06-13: 配额检查（仅在路径 3 之前检查） ============
    const quotaResultGen = checkQuota(req);
    if (!quotaResultGen.passed) {
      console.log(`[Quota] 用户配额超额（/api/generate），拒绝请求: ${quotaResultGen.error}`);
      return res.status(429).json({
        code: 42901,
        error: quotaResultGen.error,
        used: quotaResultGen.used,
        limit: quotaResultGen.limit,
      });
    }

    // ============ 路径 3：Claude API ============
    let systemPrompt = buildSystemPrompt(category || null, intent || null, rawMessages);
    // 🆕 智能知识库注入（用 enableKB 开关控制，默认开启）
    const kbContext = getSmartKBContext(category, lastUserMsg, enableKB !== false, userId);
    if (kbContext) {
      systemPrompt += kbContext;
      console.log(`[KB] ✅ 智能注入: ${category}, ${kbContext.length} 字符`);
    }
    const safeMaxTokens = sanitizeMaxTokens(maxTokens);

    const client = getAnthropicClient();

    console.log(`[Generate] 调用 Claude: model=${CLAUDE_MODEL}, maxTokens=${safeMaxTokens}`);

    // ★ 用户消息层风格锁定（user 层权重高于 system 层）
    const lockedMessages = wrapStyleLockInUserMessage(formattedMessages, category);

    const response = await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: safeMaxTokens,
      system: systemPrompt,
      messages: lockedMessages,
    });

    const textContent = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');

    // 缓存结果
    cacheSet(cKey, { content: textContent, usage: response.usage, timestamp: Date.now() });

    // 追踪
    trackUsage('claude', {
      category: category || 'unknown',
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    });

    // 🔧 QUOTA 2026-06-13: 递增用户生成计数（仅在 Claude API 成功调用后）
    try {
      const authHeader = req.headers['authorization'] || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      if (token) {
        const decoded = jwt.verify(token, AUTH_JWT_SECRET);
        if (decoded.user_id && decoded.type !== 'admin') {
          incrementQuotaCount(decoded.user_id);
        }
      }
    } catch (quotaErr) {
      console.log(`[Quota] 递增计数失败（非致命）: ${quotaErr.message}`);
    }

    console.log(`[Generate] 完成, 输出 ${textContent.length} 字符, input=${response.usage?.input_tokens} output=${response.usage?.output_tokens}`);

    res.json({
      content: textContent,
      model: response.model,
      source: 'claude',
      usage: response.usage,
      stopReason: response.stop_reason,
    });
  } catch (err) {
    console.error('[Generate] 处理请求时出错:', err);

    if (err.status) {
      return res.status(err.status).json({
        error: err.message || 'Claude API 调用失败',
        type: err.error?.type || 'api_error',
      });
    }

    res.status(500).json({ error: err.message || '服务器内部错误' });
  }
});

// ==================== 知识库 API ====================

/**
 * POST /api/kb/upload — 上传素材到知识库
 */
app.post('/api/kb/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '请选择要上传的文件' });
    }

    const { category, note } = req.body;
    const originalname = safeDecodeFilename(req.file.originalname);  // ★ 修复中文乱码
    const ext = path.extname(originalname).toLowerCase();
    const id = path.basename(req.file.filename, path.extname(req.file.filename)).split('_')[0];

    // 提取文本内容
    console.log(`[KB] 开始提取文本: ${originalname} (${ext})`);
    const textContent = await extractText(req.file.path, ext);

    if (!textContent || textContent.trim().length === 0) {
      return res.status(400).json({ error: '无法从文件中提取文本内容，请确认文件包含可读文字' });
    }

    // 保存提取的文本
    const textPath = path.join(KB_DIR, `${id}.txt`);
    fs.writeFileSync(textPath, textContent, 'utf-8');

    // ★ Claude 风格提取（一次性，上传时处理）
    let styleProfile = null;
    let summary = null;
    try {
      console.log(`[KB] 🤖 开始 Claude 风格提取: ${originalname}`);
      styleProfile = await extractStyleProfile(textContent, originalname, category || '');
      summary = await generateKBSummary(textContent, originalname, category || '');
      console.log(`[KB] ✅ 风格提取完成: tone=${styleProfile?.tone}, summary_len=${summary?.length || 0}`);
    } catch (e) {
      console.log(`[KB] ⚠️ 风格提取失败（不影响上传，仍可手动触发）: ${e.message}`);
    }

    // 更新索引
    const index = readKBIndex();
    const userId = getUserId(req);
    const item = {
      id,
      filename: originalname,
      category: category || '',
      note: note || '',
      userId: userId || 'anon',              // ★ 用户隔离
      fileSize: req.file.size,
      textLength: textContent.length,
      styleProfile: styleProfile || null,   // ★ 新增：风格元数据
      summary: summary || null,             // ★ 新增：内容摘要
      createdAt: new Date().toISOString(),
    };
    index.push(item);
    writeKBIndex(index);

    console.log(`[KB] ✅ 素材已入库: ${item.filename}, ${item.textLength} 字符, 分类=${category || '未分类'}, 风格=${styleProfile ? '已提取' : '未提取'}`);

    res.json({ success: true, item });
  } catch (err) {
    console.error('[KB] 上传失败:', err.message);
    res.status(500).json({ error: err.message || '文件处理失败' });
  }
});

/**
 * GET /api/kb/list — 获取知识库素材列表
 * Query: ?category=xxx (可选)
 */
app.get('/api/kb/list', (req, res) => {
  try {
    const { category } = req.query;
    const userId = getUserId(req);
    let index = readKBIndex();
    // ★ 按用户隔离
    if (userId && userId !== 'anon') {
      index = index.filter(i => !i.userId || i.userId === userId || i.userId === 'anon');
    }
    if (category) {
      index = index.filter(i => i.category === category);
    }
    res.json({ success: true, items: index, total: index.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/kb/item/:id — 获取单个素材详情（含文本内容）
 */
app.get('/api/kb/item/:id', (req, res) => {
  try {
    const userId = getUserId(req);
    const index = readKBIndex();
    const item = index.find(i => i.id === req.params.id);
    if (!item) {
      return res.status(404).json({ error: '素材不存在' });
    }
    // ★ 用户隔离：只有素材所有者可以查看详情
    if (item.userId && item.userId !== 'anon' && userId !== 'anon' && item.userId !== userId) {
      return res.status(403).json({ error: '无权访问此素材' });
    }

    const textPath = path.join(KB_DIR, `${item.id}.txt`);
    let content = '';
    if (fs.existsSync(textPath)) {
      content = fs.readFileSync(textPath, 'utf-8');
    }

    res.json({ success: true, item: { ...item, content } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/kb/item/:id — 删除知识库素材
 */
app.delete('/api/kb/item/:id', (req, res) => {
  try {
    const userId = getUserId(req);
    const index = readKBIndex();
    const idx = index.findIndex(i => i.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: '素材不存在' });
    }

    const item = index[idx];
    // ★ 用户隔离：只有素材所有者可以删除
    if (item.userId && item.userId !== 'anon' && userId !== 'anon' && item.userId !== userId) {
      return res.status(403).json({ error: '无权删除此素材' });
    }

    // 删除原始文件和提取文本
    const textPath = path.join(KB_DIR, `${item.id}.txt`);
    if (fs.existsSync(textPath)) fs.unlinkSync(textPath);

    const files = fs.readdirSync(KB_DIR).filter(f => f.startsWith(item.id + '_'));
    for (const f of files) {
      fs.unlinkSync(path.join(KB_DIR, f));
    }

    // 更新索引
    index.splice(idx, 1);
    writeKBIndex(index);

    console.log(`[KB] 🗑️ 素材已删除: ${item.filename}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/kb/relevance — Claude 评估知识库素材与创作请求的相关性
 * 请求体：{ query: "创作请求文本", category: "分类ID" }
 * 响应：{ success: true, scores: [{ id, filename, score }] }
 */
app.post('/api/kb/relevance', async (req, res) => {
  try {
    const { query, category } = req.body;
    if (!query || !category) {
      return res.json({ success: true, scores: [] });
    }

    const userId = getUserId(req);
    let index = readKBIndex();
    // ★ 按用户隔离
    if (userId && userId !== 'anon') {
      index = index.filter(i => !i.userId || i.userId === userId || i.userId === 'anon');
    }
    const items = index.filter(i => i.category === category && i.styleProfile);
    if (items.length === 0) {
      return res.json({ success: true, scores: [] });
    }

    // 取最近 5 条有风格画像的素材
    const recent = items.slice(-5);
    const client = getAnthropicClient();

    const response = await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 300,
      system: '你是内容相关性评估专家。为每条素材与用户创作请求的相关性打分（1-10分）。仅输出JSON。',
      messages: [{
        role: 'user',
        content: `用户创作请求："${query.slice(0, 500)}"\n\n素材列表：\n${recent.map((m, i) => `${i + 1}. ID=${m.id} ${m.filename} - 摘要: ${m.summary || '无'}`).join('\n')}\n\n请为每条素材打分。输出格式：{"scores":[{"id":"素材id","score":8},...]}\n仅输出JSON，不要解释。`
      }]
    });

    const rawText = response.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const scores = jsonMatch ? (JSON.parse(jsonMatch[0]).scores || []) : [];
    res.json({ success: true, scores });
  } catch (err) {
    console.log('[KB] 相关性评估失败:', err.message);
    res.json({ success: false, scores: [], error: err.message });
  }
});

/**
 * GET /api/kb/stats — 知识库统计
 * 响应：{ total, styled, unstyled, byCategory: { catId: { total, styled } } }
 */
app.get('/api/kb/stats', (req, res) => {
  try {
    const userId = getUserId(req);
    let index = readKBIndex();
    // ★ 按用户隔离
    if (userId && userId !== 'anon') {
      index = index.filter(i => !i.userId || i.userId === userId || i.userId === 'anon');
    }
    const styled = index.filter(i => i.styleProfile);
    const byCategory = {};
    index.forEach(i => {
      const cat = i.category || '未分类';
      if (!byCategory[cat]) byCategory[cat] = { total: 0, styled: 0 };
      byCategory[cat].total++;
      if (i.styleProfile) byCategory[cat].styled++;
    });
    res.json({
      success: true,
      total: index.length,
      styled: styled.length,
      unstyled: index.length - styled.length,
      byCategory,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/cancel - 取消正在进行的 AI 生成请求
 *
 * 请求体：{ requestId: "req-xxxxx" }
 * 响应：{ success: true }
 */
app.post('/api/cancel', (req, res) => {
  try {
    const { requestId } = req.body;
    if (!requestId) {
      return res.status(400).json({ error: '缺少 requestId 参数' });
    }

    const entry = activeRequests.get(requestId);
    if (!entry) {
      // 请求可能已经完成或不存在
      console.log(`[Cancel] 请求不存在或已完成: ${requestId}`);
      return res.json({ success: true, note: 'request not found or already completed' });
    }

    entry.abort = true;
    console.log(`[Cancel] 已标记取消: ${requestId}`);

    // 关闭 SSE 连接
    try {
      if (entry.res && !entry.res.writableEnded) {
        entry.res.end();
        console.log(`[Cancel] SSE 连接已关闭: ${requestId}`);
      }
    } catch (e) {
      console.log(`[Cancel] 关闭连接时忽略错误: ${e.message}`);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[Cancel] 错误:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ==================== 内容筛选 API ====================

/**
 * POST /api/filter-content - 分析对话内容，提取小说章节
 *
 * 请求体：{ projectId, userId, history: [{role, content}] }
 * 响应：{ success, chapters: [{id, order, title, content, type, wordCount}], stats, bookMeta }
 */
app.post('/api/filter-content', async (req, res) => {
  try {
    const { projectId, userId, history } = req.body;

    if (!projectId || !history || !Array.isArray(history)) {
      return res.status(400).json({ error: '缺少必要参数：projectId 和 history 数组' });
    }

    if (history.length === 0) {
      return res.json({
        success: true,
        chapters: [],
        stats: { totalMessages: 0, novelChapters: 0, totalNovelWords: 0, filteredMessages: 0, removedMessages: 0 },
        bookMeta: { suggestedTitle: '', suggestedDescription: '' }
      });
    }

    console.log(`[Filter] 开始分析项目 ${projectId}，共 ${history.length} 条消息`);

    // 构建对话文本供 Claude 分析
    const conversationText = history.map(msg =>
      `${msg.role === 'user' ? '用户' : 'AI'}：${msg.content}`
    ).join('\n\n---\n\n');

    // 构建 System Prompt：使用纯文本格式代替 JSON，避免双引号转义问题
    const systemPrompt = `你是小说章节拆分助手。从对话记录中识别章节边界，只输出标记信息。

拆分规则：优先识别"第X章"等标记，否则在情节转折处拆分。

严格按以下**纯文本格式**输出（不是JSON！不要用花括号和大括号）：

---CHAPTER---
title: 第N章 · 简短概括
start: 精确复制该章节开头第一句话（最多30字，一字不差）
---CHAPTER---
title: 第N章 · 简短概括
start: 精确复制该章节开头第一句话（最多30字，一字不差）
---META---
title: 建议书名
desc: 50-100字简介

关键规则：
1. 每个章节用 ---CHAPTER--- 分隔
2. start 的值必须一字不差复制原文，引号、标点符号原样保留（无需转义）
3. 章节按原文顺序排列
4. 结尾用 ---META--- 输出书籍元信息`;

    const client = getAnthropicClient();

    console.log(`[Filter] 调用 Claude 分析内容...`);

    // 超时保护：最多等待 120 秒（🔧 BUGFIX 2026-06-13: Bug 1 — 缩短超时避免用户长时间等待）
    const TIMEOUT_MS = 120000;
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`内容分析超时（${TIMEOUT_MS / 1000}秒），对话内容过长，建议先精简后再导入`)), TIMEOUT_MS)
    );

    const msg = await Promise.race([
      client.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: 4096,  // 只输出章节标记，4K 绰绰有余
        system: systemPrompt,
        messages: [
          { role: 'user', content: `请分析以下对话记录，提取小说正文并拆分为章节：\n\n${conversationText}` }
        ],
      }),
      timeoutPromise,
    ]);

    const responseText = msg.content
      .filter(c => c.type === 'text')
      .map(c => c.text)
      .join('');

    console.log(`[Filter] Claude 返回内容长度: ${responseText.length}`);

    // ★ 纯文本格式解析（无 JSON，无转义问题）
    const chapters = [];
    let bookMeta = { suggestedTitle: '未命名作品', suggestedDescription: '' };

    // 先分离 META 部分和 CHAPTER 部分
    let metaPart = '';
    let chaptersPart = responseText;
    const metaSplitIdx = responseText.indexOf('---META---');
    if (metaSplitIdx > -1) {
      chaptersPart = responseText.slice(0, metaSplitIdx);
      metaPart = responseText.slice(metaSplitIdx).replace(/---META---\s*/, '');
      const titleMatch = metaPart.match(/^title:\s*(.+)$/m);
      const descMatch = metaPart.match(/^desc:\s*(.+)$/m);
      if (titleMatch) bookMeta.suggestedTitle = titleMatch[1].trim();
      if (descMatch) bookMeta.suggestedDescription = descMatch[1].trim();
    }

    // 按 ---CHAPTER--- 分割章节
    const chapterBlocks = chaptersPart.split(/---CHAPTER---\s*/).filter(b => b.trim());

    for (const block of chapterBlocks) {
      const titleMatch = block.match(/^title:\s*(.+)$/m);
      const startMatch = block.match(/^start:\s*(.+)$/m);

      if (titleMatch && startMatch) {
        chapters.push({
          title: titleMatch[1].trim(),
          startMarker: startMatch[1].trim()
        });
      }
    }

    console.log(`[Filter] 纯文本解析: ${chapters.length} 章节, 书名: ${bookMeta.suggestedTitle}`);

    if (chapters.length === 0) {
      return res.status(500).json({
        error: '内容分析结果解析失败。未能从 AI 输出中提取到任何章节标记。',
        detail: '章节数为0'
      });
    }

    const result = { chapters, bookMeta };

    // ====== 根据 startMarker 从原始文本切片提取章节内容 ======
    // 1. 清理 conversationText：去掉 "AI：" 前缀和分隔符，还原纯小说正文
    const cleanText = conversationText
      .replace(/^AI：/gm, '')
      .replace(/^用户：/gm, '')
      .replace(/\n*---\n*/g, '\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    console.log(`[Filter] 清理后文本长度: ${cleanText.length} 字`);

    // 2. 辅助函数：在文本中查找标记位置（先精确匹配，再模糊匹配）
    function findMarkerPos(text, marker, startFrom = 0) {
      if (!marker) return -1;
      const m = marker.trim();
      // 精确匹配
      let pos = text.indexOf(m, startFrom);
      if (pos !== -1) return pos;
      // 模糊匹配：尝试前 15 字
      const short = m.slice(0, 15);
      pos = text.indexOf(short, startFrom);
      if (pos !== -1) return pos;
      // 尝试前 10 字
      const shorter = m.slice(0, 10);
      pos = text.indexOf(shorter, startFrom);
      return pos;
    }

    // 3. 根据标记切片
    const slicedChapters = [];
    const markers = result.chapters || [];

    for (let i = 0; i < markers.length; i++) {
      const ch = markers[i];
      const marker = ch.startMarker || '';
      const nextMarker = (markers[i + 1] || {}).startMarker || '';

      const startPos = findMarkerPos(cleanText, marker);
      if (startPos === -1) {
        console.warn(`[Filter] 第${i+1}章标记未找到: "${marker.slice(0,30)}..."，跳过`);
        continue;
      }

      let content;
      if (nextMarker) {
        const endPos = findMarkerPos(cleanText, nextMarker, startPos + Math.max(marker.length, 10));
        if (endPos !== -1 && endPos > startPos) {
          content = cleanText.slice(startPos, endPos);
        } else {
          // 找不到下一个标记，从当前位置取到末尾
          content = cleanText.slice(startPos);
        }
      } else {
        content = cleanText.slice(startPos);
      }

      content = content.trim();
      if (!content) continue;

      slicedChapters.push({
        id: 'ch_' + Date.now() + '_' + i,
        order: slicedChapters.length,
        title: ch.title || `第${slicedChapters.length + 1}章`,
        content: content,
        type: 'novel',
        wordCount: content.replace(/\s/g, '').length,
      });
    }

    // 4. 如果标记切片失败（0章），回退：整篇作为单章
    if (slicedChapters.length === 0) {
      console.warn('[Filter] 标记切片提取0章，回退为整篇单章');
      slicedChapters.push({
        id: 'ch_' + Date.now() + '_fallback',
        order: 0,
        title: result.bookMeta?.suggestedTitle || '第1章',
        content: cleanText,
        type: 'novel',
        wordCount: cleanText.replace(/\s/g, '').length,
      });
    }

    const response = {
      success: true,
      chapters: slicedChapters,
      stats: {
        totalMessages: history.length,
        novelChapters: slicedChapters.length,
        totalNovelWords: slicedChapters.reduce((sum, ch) => sum + ch.wordCount, 0),
        filteredMessages: 0,
        removedMessages: 0,
      },
      bookMeta: result.bookMeta || {
        suggestedTitle: '',
        suggestedDescription: '',
      },
    };

    console.log(`[Filter] 切片完成：${slicedChapters.length} 章节，共 ${response.stats.totalNovelWords} 字（输出 Token 仅 ~${responseText.length} 字符）`);

    res.json(response);

  } catch (err) {
    console.error('[Filter] 错误:', err.message);
    let errorMsg = '内容分析失败';
    let statusCode = 500;

    // 检测常见 API 错误类型，返回友好提示
    const errStr = (err.message || '') + ' ' + JSON.stringify(err).toLowerCase();
    if (err.status === 403 || errStr.includes('insufficient') || errStr.includes('balance') || errStr.includes('billing')) {
      errorMsg = 'API 额度不足，请充值后重试';
      statusCode = 402; // Payment Required
    } else if (err.status === 429 || errStr.includes('rate')) {
      errorMsg = '请求过于频繁，请稍后重试';
      statusCode = 429;
    } else if (err.status === 401 || errStr.includes('unauthorized') || errStr.includes('invalid.*key')) {
      errorMsg = 'API Key 无效或已过期，请检查配置';
      statusCode = 401;
    } else if (err.message && err.message.includes('超时')) {
      errorMsg = err.message;
    } else {
      errorMsg = err.message || '内容分析失败';
    }

    res.status(statusCode).json({ error: errorMsg });
  }
});

// ==================== AI 封面生成（智谱 CogView-4） ====================
// 🔧 AI-COVER 2026-06-16：智谱 CogView-4（支持中文文字渲染，¥0.06/张，同步接口）
// CogView-4：首个能在画面中生成汉字的文生图模型、同步接口、¥0.06/张
// 旧方案（DashScope wanx/qwen-image）：异步轮询、无法渲染中文文字、¥0.04-0.50/张

const ZHIPU_API_KEY = '03d0a2e01a8f4291869d822bb921278c.B2H8T0NNlJ1rTWgY';
const ZHIPU_IMAGE_URL = 'https://open.bigmodel.cn/api/paas/v4/images/generations';

/**
 * 根据书籍信息构建封面生成 prompt
 * 🔧 AI-COVER 2026-06-16：CogView-4 支持中文文字渲染，prompt 包含书名让 AI 在封面上画书名
 */
function buildCoverPrompt(title, category, style, description) {
  const catMap = {
    romance: '浪漫言情小说',
    scifi: '科幻小说',
    mystery: '悬疑推理小说',
    wuxia: '武侠玄幻小说',
    history: '历史题材小说',
    literary: '文学小说',
    nonfiction: '非虚构/经管类书籍',
  };

  const styleMap = {
    '简约现代': '简约现代风格，干净的线条，扁平化设计，优雅的排版',
    '文艺复古': '文艺复古风格，复古纹理，暖色调，怀旧氛围',
    '暗黑神秘': '暗黑神秘风格，戏剧性光影，哥特元素，阴暗氛围',
    '清新明亮': '清新明亮风格，浅色调，自然光线，通透构图',
    '商务简洁': '商务简洁风格，专业干净，极简排版，高端质感',
    '古典水墨': '古典水墨风格，中国水墨画，传统东方美学，优雅笔触',
  };

  const catDesc = catMap[category] || '文学小说';
  const styleDesc = styleMap[style] || '简约现代风格，干净的线条，扁平化设计，优雅的排版';
  const descPart = description ? `，关键视觉元素：${description}` : '';

  return (
    `一张高质量的${catDesc}书籍封面设计，书名为"${title}"${descPart}。` +
    `${styleDesc}。` +
    `封面上必须清晰醒目地显示书名"${title}"，文字排版精美，字迹清晰。` +
    `平面封面正视图，不要3D书本展示效果，不要书脊，只需封面正面设计。` +
    `3:4竖版构图，印刷级品质。`
  );
}

app.post('/api/generate-cover', async (req, res) => {
  try {
    const { title, category = 'literary', style = '简约现代', description = '', size = '864x1152' } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: '书名不能为空' });
    }

    if (!ZHIPU_API_KEY) {
      console.warn('[AI-Cover] ZHIPU_API_KEY 未配置，使用默认渐变封面');
      return res.json({
        success: false,
        fallback: true,
        error: '封面生成服务未配置，使用了默认封面',
      });
    }

    const prompt = buildCoverPrompt(title.trim(), category, style, description.trim());
    console.log(`[AI-Cover] 生成封面: title="${title}", cat=${category}, style=${style}`);

    // 🔧 AI-COVER 2026-06-16：CogView-4 同步接口，直接 fetch → 拿 URL → 转 base64
    const apiResp = await fetch(ZHIPU_IMAGE_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${ZHIPU_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'cogview-4-250304',
        prompt: prompt,
        size: size || '864x1152',
        watermark_enabled: false,
      }),
    });

    if (!apiResp.ok) {
      const errBody = await apiResp.text();
      console.error('[AI-Cover] CogView-4 调用错误:', apiResp.status, errBody.slice(0, 300));
      return res.status(apiResp.status).json({ error: `封面生成失败 (${apiResp.status})` });
    }

    const apiData = await apiResp.json();
    const imageUrl = apiData?.data?.[0]?.url;

    if (!imageUrl) {
      console.error('[AI-Cover] CogView-4 返回无图片URL:', JSON.stringify(apiData).slice(0, 300));
      return res.status(500).json({ error: '封面生成未返回图片' });
    }

    console.log(`[AI-Cover] 封面生成成功: ${imageUrl.slice(0, 80)}...`);

    // 下载图片转为 base64（URL 可能过期，提前转存）
    try {
      const imgResp = await fetch(imageUrl);
      if (!imgResp.ok) throw new Error('图片下载失败');
      const imgBuffer = Buffer.from(await imgResp.arrayBuffer());
      const contentType = imgResp.headers.get('content-type') || 'image/png';
      const base64 = `data:${contentType};base64,${imgBuffer.toString('base64')}`;
      console.log(`[AI-Cover] 图片已转 base64: ${imgBuffer.length} bytes`);
      res.json({ success: true, imageUrl: base64, originalUrl: imageUrl });
    } catch (dlErr) {
      console.warn('[AI-Cover] 图片下载失败，返回原始URL:', dlErr.message);
      res.json({ success: true, imageUrl: imageUrl, originalUrl: imageUrl });
    }
  } catch (err) {
    console.error('[AI-Cover] 错误:', err.message);
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: '封面生成超时，请稍后重试' });
    }
    res.status(500).json({ error: err.message || '封面生成失败' });
  }
});

// ==================== 404 处理 ====================

app.use((req, res) => {
  res.status(404).json({ error: '接口不存在', path: req.originalUrl });
});

// ==================== 全局错误处理 ====================

app.use((err, req, res, _next) => {
  console.error('[Server] 未捕获的错误:', err);

  // Multer 文件上传错误 → 友好提示
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: '文件太大',
      message: `文件超过大小限制（最大 50MB），请尝试上传较小的文件或分段上传`,
    });
  }
  if (err.name === 'MulterError') {
    return res.status(400).json({
      error: '上传失败',
      message: err.message || '文件上传出错，请重试',
    });
  }

  res.status(500).json({
    error: '服务器内部错误',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

// ==========================================
// 全局异常捕获（防止进程崩溃）
// ==========================================
process.on('uncaughtException', (err) => {
  console.error('[Fatal] 未捕获的异常:', err.message);
  console.error('  Stack:', err.stack?.split('\n').slice(0, 4).join('\n  '));
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Fatal] 未处理的 Promise 拒绝:', reason);
});

// ==================== 启动服务 ====================

app.listen(PORT, () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const isConfigured = !!(apiKey && apiKey !== 'placeholder');
  const baseURL = process.env.ANTHROPIC_BASE_URL || '默认 Anthropic API';
  const ttl = CACHE_TTL_MS / 60000;

  console.log('='.repeat(55));
  console.log('  🐙 微爪书 · AI智能出版平台  v2.0');
  console.log('='.repeat(55));
  console.log(`  端口:       ${PORT}`);
  console.log(`  模型:       ${CLAUDE_MODEL}`);
  console.log(`  Base URL:   ${baseURL}`);
  console.log(`  API Key:    ${isConfigured ? '✅ 已配置' : '⚠️  未配置'}`);
  console.log(`  缓存 TTL:   ${ttl} 分钟`);
  console.log(`  本地阈值:   ≤${LOCAL_THRESHOLD} 字`);
  console.log('─'.repeat(55));
  console.log('  省 Token 策略:');
  console.log('    Layer 1 🏠 本地引擎 — 问候/查询/帮助 (0 token)');
  console.log('    Layer 2 💾 响应缓存 — 重复请求复用 (0 token)');
  console.log('    Layer 3 🤖 Claude API — 真正创作内容 (按量)');
  console.log('─'.repeat(55));
  console.log('  可用接口:');
  console.log(`    GET  http://localhost:${PORT}/api/health     — 健康检查`);
  console.log(`    GET  http://localhost:${PORT}/api/categories  — 分类列表`);
  console.log(`    GET  http://localhost:${PORT}/api/usage       — 用量统计`);
  console.log(`    POST http://localhost:${PORT}/api/chat        — 流式创作`);
  console.log(`    POST http://localhost:${PORT}/api/generate    — 非流式创作`);
  console.log('─'.repeat(55));
  console.log('  创作分类:');
  listCategories().forEach((c) => {
    console.log(`    ${c.icon} ${c.id.padEnd(16)} ${c.name}`);
  });
  console.log('='.repeat(55));
  console.log('');
  console.log('  💡 提示：');
  console.log('     • 创作相关内容自动路由到 Claude API');
  console.log('     • 简单问答由本地引擎处理（零 Token 消耗）');
  console.log('     • 相同创作请求 30 分钟内自动复用缓存');
  console.log('     • 通过 GET /api/usage 查看用量统计');
  console.log('');
});
