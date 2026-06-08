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
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
const { getPrompt, listCategories, getIntentInstruction } = require('./prompts');

// ==================== 配置 ====================

const PORT = parseInt(process.env.PORT || '3001', 10);
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514';
const DEFAULT_MAX_TOKENS = 4096;
const MAX_TOKENS_LIMIT = 8192;
const CACHE_TTL_MS = (parseInt(process.env.CACHE_TTL_MINUTES || '30', 10)) * 60 * 1000;
const LOCAL_THRESHOLD = parseInt(process.env.LOCAL_THRESHOLD_CHARS || '30', 10);

// ==================== 初始化 ====================

const app = express();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// 静态文件服务 — 支持通过 http://localhost:3001 直接访问前端页面
app.use(express.static(path.join(__dirname, '..')));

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

function cacheKey(category, intent, content) {
  const hash = crypto.createHash('md5').update(String(content).slice(0, 200)).digest('hex');
  return `${category || 'default'}:${intent || 'none'}:${hash}`;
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
const fs = require('fs');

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
    cb(null, `${id}_${file.originalname}`);
  },
});

const upload = multer({
  storage: kbStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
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

// 获取知识库上下文 — AI 创作时自动注入
function getKBContext(category) {
  if (!category) return '';
  const index = readKBIndex();
  const items = index.filter(i => i.category === category);
  if (items.length === 0) return '';

  // 取最近 3 条素材
  const recent = items.slice(-3).reverse();
  let context = '\n\n## 知识库参考素材\n';
  context += '以下是用户过往的相关文章内容，请学习其风格和知识进行创作：\n\n';

  for (const item of recent) {
    const textPath = path.join(KB_DIR, `${item.id}.txt`);
    if (fs.existsSync(textPath)) {
      try {
        const text = fs.readFileSync(textPath, 'utf-8').slice(0, 1500);
        context += `### 素材：${item.filename}\n${text}\n\n---\n\n`;
      } catch (e) {
        console.log(`[KB] 读取素材文本失败: ${item.id}`);
      }
    }
  }

  context += '请参考以上素材的风格、用词和知识，但不要直接复制内容。根据用户的新需求进行创作。';
  return context;
}

// ==================== 工具函数 ====================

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

function buildSystemPrompt(category, intent) {
  let systemPrompt = '你是一位经验丰富的图书创作助手，擅长各类文学创作。请根据用户的需求，创作高质量的文字内容。';

  const expert = getPrompt(category);
  if (expert) {
    systemPrompt = expert.systemPrompt;
    console.log(`[Prompt] 使用专家: ${expert.name} (${expert.id})`);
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
    const { messages: rawMessages, category, intent, maxTokens, requestId } = req.body;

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
    const cKey = cacheKey(category, intent, lastUserMsg);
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

    // ============ 路径 3：调用 Claude API（非流式，手动分块输出） ============
    console.log(`[Router] 🤖 路由到 Claude API — category=${category || 'default'}, intent=${intent || 'none'}`);

    let systemPrompt = buildSystemPrompt(category || null, intent || null);
    // 注入知识库上下文
    const kbContext = getKBContext(category);
    if (kbContext) {
      systemPrompt += kbContext;
      console.log(`[KB] 已注入知识库上下文 (${category})`);
    }
    const safeMaxTokens = sanitizeMaxTokens(maxTokens);

    const client = getAnthropicClient();

    console.log(`[Chat] 调用 Claude: model=${CLAUDE_MODEL}, maxTokens=${safeMaxTokens}`);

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
      try {
        const msg = await client.messages.create({
          model: CLAUDE_MODEL,
          max_tokens: safeMaxTokens,
          system: systemPrompt,
          messages: formattedMessages,
        });

        const fullContent = msg.content
          .filter(c => c.type === 'text')
          .map(c => c.text)
          .join('');

        const inputTokens = msg.usage?.input_tokens || 0;
        const outputTokens = msg.usage?.output_tokens || 0;

        console.log(`[Chat] 完成: input=${inputTokens}, output=${outputTokens}, 内容长度=${fullContent.length}`);

        // 缓存结果
        cacheSet(cKey, {
          content: fullContent,
          timestamp: Date.now(),
          usage: { input_tokens: inputTokens, output_tokens: outputTokens },
        });

        // 追踪用量
        trackUsage('claude', { category: category || 'unknown', inputTokens, outputTokens });

        // 检查是否已被取消
        if (requestId && activeRequests.get(requestId)?.abort) {
          console.log(`[Cancel] 请求已被取消，跳过 SSE 输出: ${requestId}`);
          if (!res.writableEnded) res.end();
          return;
        }

        // 手动分块输出 SSE
        const chunkSize = 5;
        for (let i = 0; i < fullContent.length; i += chunkSize) {
          const chunk = fullContent.slice(i, i + chunkSize);
          res.write(`data: ${JSON.stringify({ content: chunk, done: false, source: 'claude' })}\n\n`);
        }

        const endChunk = JSON.stringify({
          content: '',
          done: true,
          source: 'claude',
          usage: { estimatedInputTokens: inputTokens, estimatedOutputTokens: outputTokens },
        });
        res.write(`data: ${endChunk}\n\n`);
        res.end();
      } catch (err) {
        console.error('[Chat] Claude API 调用错误:', err.message);
        if (res.writableEnded) return;
        const errorChunk = JSON.stringify({ error: err.message || 'Claude API 调用失败', done: true });
        res.write(`data: ${errorChunk}\n\n`);
        res.end();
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
    const { messages: rawMessages, category, intent, maxTokens, forceClaude } = req.body;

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
    const cKey = cacheKey(category, intent, lastUserMsg);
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

    // ============ 路径 3：Claude API ============
    let systemPrompt = buildSystemPrompt(category || null, intent || null);
    // 注入知识库上下文
    const kbContext = getKBContext(category);
    if (kbContext) {
      systemPrompt += kbContext;
      console.log(`[KB] 已注入知识库上下文 (${category})`);
    }
    const safeMaxTokens = sanitizeMaxTokens(maxTokens);

    const client = getAnthropicClient();

    console.log(`[Generate] 调用 Claude: model=${CLAUDE_MODEL}, maxTokens=${safeMaxTokens}`);

    const response = await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: safeMaxTokens,
      system: systemPrompt,
      messages: formattedMessages,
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
    const ext = path.extname(req.file.originalname).toLowerCase();
    const id = path.basename(req.file.filename, path.extname(req.file.filename)).split('_')[0];

    // 提取文本内容
    console.log(`[KB] 开始提取文本: ${req.file.originalname} (${ext})`);
    const textContent = await extractText(req.file.path, ext);

    if (!textContent || textContent.trim().length === 0) {
      return res.status(400).json({ error: '无法从文件中提取文本内容，请确认文件包含可读文字' });
    }

    // 保存提取的文本
    const textPath = path.join(KB_DIR, `${id}.txt`);
    fs.writeFileSync(textPath, textContent, 'utf-8');

    // 更新索引
    const index = readKBIndex();
    const item = {
      id,
      filename: req.file.originalname,
      category: category || '',
      note: note || '',
      fileSize: req.file.size,
      textLength: textContent.length,
      createdAt: new Date().toISOString(),
    };
    index.push(item);
    writeKBIndex(index);

    console.log(`[KB] ✅ 素材已入库: ${item.filename}, ${item.textLength} 字符, 分类=${category || '未分类'}`);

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
    let index = readKBIndex();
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
    const index = readKBIndex();
    const item = index.find(i => i.id === req.params.id);
    if (!item) {
      return res.status(404).json({ error: '素材不存在' });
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
    const index = readKBIndex();
    const idx = index.findIndex(i => i.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: '素材不存在' });
    }

    const item = index[idx];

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

// ==================== 404 处理 ====================

app.use((req, res) => {
  res.status(404).json({ error: '接口不存在', path: req.originalUrl });
});

// ==================== 全局错误处理 ====================

app.use((err, req, res, _next) => {
  console.error('[Server] 未捕获的错误:', err);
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
