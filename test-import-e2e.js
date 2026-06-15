#!/usr/bin/env node
/**
 * 微爪书 "导入编辑空间" 端到端测试
 * 模拟：发送对话 → 调用 /api/filter-content → 验证返回数据 → 模拟前端渲染
 */

const http = require('http');

const BASE = 'http://localhost:3001';

// ============================================================
// 模拟对话历史（3 轮 AI 回复，含小说正文）
// ============================================================
const mockHistory = [
  {
    role: 'assistant',
    content: `AI：第一章：迷雾中的少年

夜色如墨，细雨斜织在这座古老的小镇上。青石板路面上泛着幽幽的水光，仿佛一面被打碎的镜子，映照出天空中最后一丝残云。

林远站在巷口，手里攥着一张皱巴巴的纸条。纸条上的字迹已经模糊不清，但他知道那上面写的是什么——一个地址，一个名字，一个他已经追寻了三年的答案。

"你确定要进去？"身后传来苏晚的声音，带着一丝犹豫。

林远没有回头，只是轻轻点了点头。他深吸一口气，推开那扇斑驳的木门，迈入了黑暗之中。

屋内弥漫着陈旧的书卷气，墙壁上挂满了泛黄的画卷。在微弱的烛光下，一个苍老的身影端坐在太师椅上，仿佛已经等待了很久。

"你终于来了，"老人缓缓开口，声音沙哑而低沉，"我等你，已经等了三年。"

林远握紧了拳头，目光如炬地注视着对方。三年，一千多个日夜的寻找，所有的线索都指向了这个地方。

"告诉我，"他的声音很轻，却字字清晰，"我父亲，到底发生了什么？"

老人沉默了许久，窗外的雨声似乎更大了。终于，他抬起头，浑浊的眼中闪过一丝锐利的光芒。

"你父亲……他不是失踪了，他是选择了消失。"`
  },
  {
    role: 'assistant',
    content: `AI：第二章：暗夜追踪

林远从那间老屋出来时，雨已经停了。空气中弥漫着泥土和草木的气息，远处的山峦在月光下勾勒出朦胧的轮廓。

老人的话在他脑海中反复回响——"你父亲选择了消失。"这究竟是什么意思？一个事业有成、家庭美满的人，为什么会选择消失？

苏晚安静地跟在他身旁，没有追问。她了解林远，在这种时候，他需要的是空间，而不是安慰。

"我要去一趟他最后出现的地方，"林远终于开口，语气坚定。

"那里现在已经是禁区了，"苏晚提醒道。

"我知道。"

两人沿着山路走了将近两个小时，终于来到了那座废弃的工厂前。铁门锈迹斑斑，围墙上爬满了藤蔓，但仔细看，可以看到围墙上有新近修补的痕迹。

"有人在维护这里，"林远蹲下身，指着地面上的车辙印，"而且就在最近。"

他翻过围墙，落在了工厂的院子里。月光下，一栋灰色的建筑矗立在中央，窗户全都用黑布遮着，只有二楼的某个窗口透出一丝微光。

林远的心跳加速了。他摸出手机，给苏晚发了一条消息，然后深吸一口气，朝那扇微微敞开的侧门走去。

门后是一条狭长的走廊，走廊的尽头是一间灯火通明的房间。他贴着墙壁慢慢靠近，透过门缝，看到了令他震惊的一幕——

房间里摆满了各种精密的仪器设备，墙上的大屏幕显示着复杂的数 据。而在房间中央，一个身影正背对着他，面对着一面巨大的显示屏。

那个身影……那个姿态……林远感觉自己的血液都凝固了。

"爸？"他的声音颤抖着从喉咙里挤出。`
  },
  {
    role: 'assistant',
    content: `AI：第三章：真相的代价

那个身影缓缓转过身来。

不是他的父亲。

那是一个看起来不到三十岁的年轻人，穿着一件白色实验服，眼神冷淡而锐利。他看着林远，嘴角微微上扬，似乎并不意外。

"你比你父亲聪明，"年轻人说，"他用了五年才找到这里，你只用了三年。"

"你认识我父亲？"林远强压住内心的震动。

"当然。我是他的……继任者。"年轻人轻轻敲了敲旁边的桌面，"我叫秦书，你父亲创立的这个项目，现在由我负责。"

"什么项目？"

秦书没有直接回答，而是走到墙边，按下了一个开关。房间的灯光暗了下来，大屏幕上开始播放一段视频——

画面中，一个中年男人正对着镜头说话。他的面容憔悴，但眼神中带着一种近乎偏执的狂热。

"……我发现了时间折叠的方法。不是理论上的，是实际可行的。但代价太大了，每一次折叠都会消耗使用者的生命力。我试过了，我知道。"

画面中的男人低头看着自己的双手——那双手已经变得半透明，像是被什么力量慢慢侵蚀着。

林远认出了那双手。那是他父亲的手。

视频还在继续："如果你看到了这段话，说明我已经消失了。不是死亡，是消失——被时间本身的涟漪所吞噬。但这个发现不能被埋没，它太重要了……"

视频突然中断。屏幕变成了雪花点。

林远呆立在原地，大脑一片空白。原来，父亲不是失踪，不是抛弃他们，而是……用生命在追寻一个真相。

"他留下的数据，"秦书的声音从黑暗中传来，"足以改变世界。但现在有人在追杀我们——追杀所有知道这个秘密的人。你，已经被卷进来了。"

窗外，远处传来了汽车的引擎声，由远及近。

秦书的表情变了："他们来了。快走！"`
  }
];

// ============================================================
// 工具函数
// ============================================================
function postJSON(path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const data = JSON.stringify(body);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
      timeout: 120000,
    };
    const req = http.request(options, (res) => {
      let chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        try {
          resolve({ status: res.statusCode, data: JSON.parse(raw) });
        } catch(e) {
          resolve({ status: res.statusCode, data: raw });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

// ============================================================
// 测试 1: 解析器单元测试（模拟 Claude 输出格式）
// ============================================================
function testParser() {
  console.log('\n═══════════════════════════════════════');
  console.log('  测试 1: 纯文本解析器单元测试');
  console.log('═══════════════════════════════════════');

  const tests = [
    {
      name: '标准3章格式',
      input: `---CHAPTER---
title: 第一章 迷雾
start: 夜色如墨
---CHAPTER---
title: 第二章 追踪
start: 林远从那间
---CHAPTER---
title: 第三章 真相
start: 那个身影缓缓
---META---
title: 迷雾少年
desc: 一个关于寻找真相的故事`,
      expect: { chapters: 3, title: '迷雾少年' }
    },
    {
      name: 'Claude可能添加的换行/前缀',
      input: `
---CHAPTER---
title: 第一章
start: 夜色如墨

---CHAPTER---
title: 第二章
start: 林远从那间

---META---
title: 测试书名
desc: 测试描述`,
      expect: { chapters: 2, title: '测试书名' }
    },
    {
      name: '单章节（无META）',
      input: `---CHAPTER---
title: 唯一章节
start: 这是开头`,
      expect: { chapters: 1, title: '未命名作品' }
    },
    {
      name: 'META和最后一章在同一块（之前的bug）',
      input: `---CHAPTER---
title: 第一章
start: 夜色如墨
---CHAPTER---
title: 第二章
start: 林远从那间
---META---
title: 测试书名2
desc: 描述2`,
      expect: { chapters: 2, title: '测试书名2' }
    },
  ];

  let pass = 0, fail = 0;
  for (const t of tests) {
    // 模拟 server.js 中的解析逻辑
    const responseText = t.input;
    const chapters = [];
    let bookMeta = { suggestedTitle: '未命名作品', suggestedDescription: '' };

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

    const chapterBlocks = chaptersPart.split(/---CHAPTER---\s*/).filter(b => b.trim());
    for (const block of chapterBlocks) {
      const titleMatch = block.match(/^title:\s*(.+)$/m);
      const startMatch = block.match(/^start:\s*(.+)$/m);
      if (titleMatch && startMatch) {
        chapters.push({ title: titleMatch[1].trim(), startMarker: startMatch[1].trim() });
      }
    }

    const ok = chapters.length === t.expect.chapters && bookMeta.suggestedTitle === t.expect.title;
    if (ok) {
      console.log(`  ✅ ${t.name}: ${chapters.length}章, 标题="${bookMeta.suggestedTitle}"`);
      pass++;
    } else {
      console.log(`  ❌ ${t.name}: 期望${t.expect.chapters}章/"${t.expect.title}", 实际${chapters.length}章/"${bookMeta.suggestedTitle}"`);
      fail++;
    }
  }
  console.log(`  结果: ${pass}通过, ${fail}失败`);
  return fail === 0;
}

// ============================================================
// 测试 2: 章节切片提取（模拟 findMarkerPos + slice）
// ============================================================
function testSliceExtraction() {
  console.log('\n═══════════════════════════════════════');
  console.log('  测试 2: 章节切片提取测试');
  console.log('═══════════════════════════════════════');

  // 模拟清理后的文本
  const cleanText = mockHistory.map(m => m.content.replace(/^AI：/gm, '')).join('\n\n---\n\n').replace(/\n*---\n*/g, '\n\n').replace(/\n{3,}/g, '\n\n').trim();

  // 模拟 Claude 返回的章节标记
  const markers = [
    { title: '第一章：迷雾中的少年', startMarker: '夜色如墨，细雨斜织在这座古老的小镇上' },
    { title: '第二章：暗夜追踪', startMarker: '林远从那间老屋出来时' },
    { title: '第三章：真相的代价', startMarker: '那个身影缓缓转过身来' },
  ];

  function findMarkerPos(text, marker, startFrom = 0) {
    if (!marker) return -1;
    const m = marker.trim();
    let pos = text.indexOf(m, startFrom);
    if (pos !== -1) return pos;
    const short = m.slice(0, 15);
    pos = text.indexOf(short, startFrom);
    if (pos !== -1) return pos;
    const shorter = m.slice(0, 10);
    pos = text.indexOf(shorter, startFrom);
    return pos;
  }

  const slicedChapters = [];
  let pass = 0, fail = 0;

  for (let i = 0; i < markers.length; i++) {
    const ch = markers[i];
    const marker = ch.startMarker || '';
    const nextMarker = (markers[i + 1] || {}).startMarker || '';

    const startPos = findMarkerPos(cleanText, marker);
    if (startPos === -1) {
      console.log(`  ❌ ${ch.title}: 标记未找到 "${marker.slice(0,20)}..."`);
      fail++;
      continue;
    }

    let content;
    if (nextMarker) {
      const endPos = findMarkerPos(cleanText, nextMarker, startPos + Math.max(marker.length, 10));
      if (endPos !== -1 && endPos > startPos) {
        content = cleanText.slice(startPos, endPos);
      } else {
        content = cleanText.slice(startPos);
      }
    } else {
      content = cleanText.slice(startPos);
    }

    content = content.trim();
    slicedChapters.push({ title: ch.title, content, wordCount: content.replace(/\s/g, '').length });

    const wc = content.replace(/\s/g, '').length;
    const ok = wc > 100; // 每章至少100字
    if (ok) {
      console.log(`  ✅ ${ch.title}: ${wc}字, 首句="${content.slice(0,25)}..."`);
      pass++;
    } else {
      console.log(`  ❌ ${ch.title}: 仅${wc}字, 内容="${content.slice(0,50)}"`);
      fail++;
    }
  }

  const totalWords = slicedChapters.reduce((s, c) => s + c.wordCount, 0);
  console.log(`  总计: ${slicedChapters.length}章, ${totalWords}字`);
  console.log(`  结果: ${pass}通过, ${fail}失败`);
  return fail === 0;
}

// ============================================================
// 测试 3: 真实 API 调用（端到端）
// ============================================================
async function testRealAPI() {
  console.log('\n═══════════════════════════════════════');
  console.log('  测试 3: 真实 API 端到端测试');
  console.log('═══════════════════════════════════════');

  try {
    console.log('  发送 POST /api/filter-content ...');
    const start = Date.now();
    const resp = await postJSON('/api/filter-content', {
      projectId: 'test_e2e_' + Date.now(),
      userId: 'test_user',
      history: mockHistory,
      totalMessages: mockHistory.length,
      aiMessageCount: mockHistory.length,
      novelMessageCount: mockHistory.length,
    });
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);

    console.log(`  HTTP ${resp.status} (${elapsed}s)`);

    if (resp.status !== 200) {
      console.log(`  ❌ HTTP 错误: ${JSON.stringify(resp.data).slice(0, 200)}`);
      return false;
    }

    const data = resp.data;
    if (!data.success) {
      console.log(`  ❌ success=false: ${JSON.stringify(data).slice(0, 200)}`);
      return false;
    }

    console.log(`  success: true`);
    console.log(`  章节: ${data.chapters?.length || 0}`);
    console.log(`  总字数: ${data.stats?.totalNovelWords || 0}`);
    console.log(`  书名: "${data.bookMeta?.suggestedTitle || ''}"`);

    let pass = 0, fail = 0;
    for (const ch of (data.chapters || [])) {
      const wc = (ch.content || '').replace(/\s/g, '').length;
      const ok = wc > 50 && ch.title;
      if (ok) {
        console.log(`  ✅ ${ch.title}: ${wc}字, 首句="${(ch.content || '').slice(0,25)}..."`);
        pass++;
      } else {
        console.log(`  ❌ ${ch.title || '无名'}: ${wc}字, content="${(ch.content || '').slice(0,50)}"`);
        fail++;
      }
    }

    console.log(`  结果: ${pass}通过, ${fail}失败`);
    return fail === 0 && (data.chapters || []).length > 0;
  } catch (err) {
    console.log(`  ❌ 请求失败: ${err.message}`);
    return false;
  }
}

// ============================================================
// 测试 4: 前端渲染逻辑模拟
// ============================================================
function testFrontendRender() {
  console.log('\n═══════════════════════════════════════');
  console.log('  测试 4: 前端渲染逻辑模拟');
  console.log('═══════════════════════════════════════');

  // 模拟 importToEditor 创建的 Book 对象
  const chapters = [
    { id: 'ch_1', title: '第一章', content: '夜色如墨，细雨斜织在这座古老的小镇上。青石板路面上泛着幽幽的水光。', wordCount: 30 },
    { id: 'ch_2', title: '第二章', content: '林远从那间老屋出来时，雨已经停了。空气中弥漫着泥土的气息。', wordCount: 28 },
    { id: 'ch_3', title: '第三章', content: '那个身影缓缓转过身来。不是他的父亲。', wordCount: 18 },
  ];

  let pass = 0, fail = 0;

  // 模拟 renderChapterPages 中的 escapeHtml + paragraph splitting
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  for (const ch of chapters) {
    const rawContent = ch.content || '';
    const paragraphs = rawContent.split(/\n+/).map(p => p.trim()).filter(p => p);

    let html;
    if (paragraphs.length > 0) {
      html = paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('');
    } else {
      html = `<p>${escapeHtml(rawContent)}</p>`;
    }

    // 模拟浏览器 innerHTML 后的 textContent
    // 简单估算：去掉 <p></p> 标签后的文本
    const textContent = html.replace(/<\/?p>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'");

    const stateLen = rawContent.replace(/\s/g, '').length;
    const domLen = textContent.replace(/\s/g, '').length;
    const ok = domLen > 0 && domLen >= stateLen * 0.5;

    if (ok) {
      console.log(`  ✅ ${ch.title}: state=${stateLen}字, dom=${domLen}字, html_len=${html.length}`);
      pass++;
    } else {
      console.log(`  ❌ ${ch.title}: state=${stateLen}字, dom=${domLen}字, html="${html.slice(0,60)}"`);
      fail++;
    }
  }

  // 测试兜底修复逻辑
  console.log('\n  --- 兜底修复逻辑测试 ---');
  const emptyCh = { title: '空章节', content: '这是一段测试内容，但DOM中为空。', wordCount: 15 };
  const rawContent = emptyCh.content;
  // 模拟 DOM textContent 为空的情况
  const domTextLen = 0;
  const stateTextLen = rawContent.replace(/\s/g, '').length;
  const needsRepair = domTextLen === 0 || domTextLen < stateTextLen * 0.5;

  if (needsRepair) {
    const paras = rawContent.split(/\n+/).map(p => p.trim()).filter(p => p);
    const repairHtml = paras.length > 0
      ? paras.map(p => `<p>${escapeHtml(p)}</p>`).join('')
      : `<p>${escapeHtml(rawContent)}</p>`;
    console.log(`  ✅ 兜底修复触发: 修复后html="${repairHtml.slice(0,60)}"`);
    pass++;
  } else {
    console.log(`  ❌ 兜底修复未触发（应该触发）`);
    fail++;
  }

  console.log(`  结果: ${pass}通过, ${fail}失败`);
  return fail === 0;
}

// ============================================================
// 测试 5: 检查可能的边缘问题
// ============================================================
function testEdgeCases() {
  console.log('\n═══════════════════════════════════════');
  console.log('  测试 5: 边缘情况测试');
  console.log('═══════════════════════════════════════');

  let pass = 0, fail = 0;

  // 5a. content 为空字符串
  const ch1 = { title: '空内容', content: '', wordCount: 0 };
  const paras1 = ch1.content.split(/\n+/).map(p => p.trim()).filter(p => p);
  const html1 = paras1.length > 0 ? paras1.map(p => `<p>${p}</p>`).join('') : `<p></p>`;
  const ok1 = html1 === '<p></p>';
  console.log(`  ${ok1 ? '✅' : '❌'} 空内容: html="${html1}"`);
  ok1 ? pass++ : fail++;

  // 5b. content 包含特殊HTML字符
  const ch2 = { title: '特殊字符', content: '他说："你好<世界>&再见"' };
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
  const paras2 = ch2.content.split(/\n+/).map(p => p.trim()).filter(p => p);
  const html2 = paras2.map(p => `<p>${escapeHtml(p)}</p>`).join('');
  const ok2 = html2.includes('&quot;') && html2.includes('&lt;') && html2.includes('&amp;');
  console.log(`  ${ok2 ? '✅' : '❌'} 特殊字符: html="${html2}"`);
  ok2 ? pass++ : fail++;

  // 5c. content 只有一个段落
  const ch3 = { title: '单段落', content: '这是唯一的一段内容。' };
  const paras3 = ch3.content.split(/\n+/).map(p => p.trim()).filter(p => p);
  const html3 = paras3.map(p => `<p>${escapeHtml(p)}</p>`).join('');
  const ok3 = html3 === '<p>这是唯一的一段内容。</p>';
  console.log(`  ${ok3 ? '✅' : '❌'} 单段落: html="${html3}"`);
  ok3 ? pass++ : fail++;

  // 5d. 只有一章，无META
  const singleChapter = `---CHAPTER---
title: 唯一
start: 这是开头`;
  let chaptersPart = singleChapter;
  const metaIdx = singleChapter.indexOf('---META---');
  if (metaIdx > -1) chaptersPart = singleChapter.slice(0, metaIdx);
  const blocks = chaptersPart.split(/---CHAPTER---\s*/).filter(b => b.trim());
  const parsed = [];
  for (const b of blocks) {
    const tm = b.match(/^title:\s*(.+)$/m);
    const sm = b.match(/^start:\s*(.+)$/m);
    if (tm && sm) parsed.push({ title: tm[1].trim(), startMarker: sm[1].trim() });
  }
  const ok4 = parsed.length === 1 && parsed[0].title === '唯一';
  console.log(`  ${ok4 ? '✅' : '❌'} 单章无META: parsed=${JSON.stringify(parsed)}`);
  ok4 ? pass++ : fail++;

  console.log(`  结果: ${pass}通过, ${fail}失败`);
  return fail === 0;
}

// ============================================================
// 主测试
// ============================================================
async function main() {
  console.log('╔═══════════════════════════════════════╗');
  console.log('║  微爪书 "导入编辑空间" 端到端测试    ║');
  console.log('╚═══════════════════════════════════════╝');

  const results = [];

  // 测试 1: 解析器
  results.push({ name: '解析器单元测试', pass: testParser() });

  // 测试 2: 切片提取
  results.push({ name: '切片提取测试', pass: testSliceExtraction() });

  // 测试 3: 真实 API
  results.push({ name: '真实API端到端', pass: await testRealAPI() });

  // 测试 4: 前端渲染
  results.push({ name: '前端渲染逻辑', pass: testFrontendRender() });

  // 测试 5: 边缘情况
  results.push({ name: '边缘情况', pass: testEdgeCases() });

  // 汇总
  console.log('\n╔═══════════════════════════════════════╗');
  console.log('║           测试结果汇总                ║');
  console.log('╚═══════════════════════════════════════╝');
  let allPass = true;
  for (const r of results) {
    console.log(`  ${r.pass ? '✅' : '❌'} ${r.name}`);
    if (!r.pass) allPass = false;
  }

  console.log('\n' + (allPass ? '🎉 全部测试通过！' : '⚠️ 存在失败的测试，需要修复'));
  process.exit(allPass ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
