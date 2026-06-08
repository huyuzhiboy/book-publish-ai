/**
 * Prompt 索引文件
 * 汇总所有分类专家 prompt，提供统一查询接口
 */

const romance = require('./romance');
const scifi = require('./scifi');
const mystery = require('./mystery');
const wuxia = require('./wuxia');
const history = require('./history');
const literary = require('./literary');
const children = require('./children');
const nonfiction = require('./nonfiction');
const politics = require('./politics');

/** 所有分类专家列表 */
const prompts = [
  romance,
  scifi,
  mystery,
  wuxia,
  history,
  literary,
  children,
  nonfiction,
  politics,
];

/** 以 id 为 key 的映射表，方便快速查找 */
const promptMap = new Map(prompts.map((p) => [p.id, p]));

/**
 * 根据 category id 获取对应的专家 prompt 对象
 * @param {string} categoryId - 分类 id，如 'romance', 'scifi' 等
 * @returns {object|null} 专家 prompt 对象，包含 id, name, systemPrompt；未找到返回 null
 */
function getPrompt(categoryId) {
  if (!categoryId) {
    return null;
  }
  return promptMap.get(categoryId) || null;
}

/**
 * 获取所有分类的概要信息（不含 systemPrompt，减少体积）
 * @returns {Array<{id: string, name: string}>}
 */
function listCategories() {
  return prompts.map((p) => ({ id: p.id, name: p.name }));
}

/**
 * 根据 intent 类型获取追加指令
 * @param {string} intent - 意图类型：write|outline|continue|polish|newChapter
 * @returns {string} 追加到 system prompt 末尾的指令文本
 */
function getIntentInstruction(intent) {
  const intentMap = {
    outline: '请生成完整的小说大纲，包含章节规划、人物设定、核心卖点',
    continue: '请根据上下文续写，保持风格和人物一致',
    polish: '请润色以下文字，提升文学性和可读性',
    newChapter: '请开始写下一章，注意与上一章的衔接',
    rewrite: '请将提供的原文改写为当前专家风格。保留核心人物关系、情节骨架和情感内核，用本类型的叙事语言和美学重新表达。不要问问题，直接输出改写后的内容',
  };
  return intentMap[intent] || '';
}

module.exports = {
  prompts,
  promptMap,
  getPrompt,
  listCategories,
  getIntentInstruction,
};
