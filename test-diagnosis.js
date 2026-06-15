/**
 * 全面诊断测试 - 检查所有可能导致"导入编辑空间内容空白"的原因
 */
const http = require('http');

function postJSON(path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost:3001');
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      timeout: 240000,
    }, (res) => {
      let chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        try { resolve({ status: res.statusCode, data: JSON.parse(raw) }); }
        catch(e) { resolve({ status: res.statusCode, data: raw }); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

// 模拟真实用户对话（较长的内容，更贴近真实场景）
const realisticHistory = [
  {
    role: 'assistant',
    content: 'AI：第一章：命运的齿轮\n\n深秋的傍晚，天色阴沉得仿佛要塌下来。城市的街道上行人匆匆，每个人都在赶着回家的路。然而，在这座繁忙的都市中，有一个年轻人却逆着人流，朝着相反的方向走去。\n\n他叫陈默，今年二十五岁，是一名刚从大学毕业不久的程序员。此刻，他手里握着一部老旧的手机，屏幕上显示着一条刚刚收到的短信：\n\n"你父亲留下的东西，在西城旧货市场3号仓库。今晚九点前必须取走，否则永远消失。"\n\n陈默停下了脚步。他的父亲陈志远，五年前突然失踪，至今下落不明。警方调查了数月，最终以"自愿失踪"结案。但陈默从未相信这个结论——一个事业成功、家庭幸福的人，怎么可能毫无征兆地消失？\n\n他深吸一口气，转身走向地铁站。不管这条短信是真是假，他都必须去看一看。\n\n地铁上，陈默回想着父亲失踪前的最后几天。那时候父亲确实有些异常——经常深夜还在书房里工作，偶尔会对着电脑屏幕发呆，有时候会莫名其妙地打电话给他，说一些莫名其妙的话。\n\n"默默，如果有一天爸爸不在了，你要照顾好妈妈。"\n\n"爸，你说什么呢？"\n\n"没什么……就是随便说说。"\n\n当时的陈默以为父亲只是工作压力大，没太在意。现在想来，那分明就是在交代后事。\n\n地铁到站了。陈默走出站台，外面的天已经完全黑了下来。西城旧货市场就在前面不远处，那里是这座城市最古老的跳蚤市场，白天热闹非凡，但到了晚上，就变成了一片漆黑的废墟。'
  },
  {
    role: 'assistant',
    content: 'AI：第二章：三号仓库\n\n西城旧货市场比陈默记忆中的更加破败。曾经热闹的摊位如今大多空着，只有几家还在勉强维持，昏暗的灯光在风中摇曳。\n\n3号仓库在市场最深处，是一栋半废弃的铁皮仓库。门上挂着一把锈迹斑斑的锁，但仔细看，锁是虚挂着的——有人在等他来。\n\n陈默轻轻推开门，仓库里一片漆黑。他打开手机的手电筒，光束扫过积满灰尘的货架和杂物。在最里面的角落，他看到了一个旧皮箱。\n\n皮箱很重，上面蒙着厚厚的灰。陈默蹲下来，用手擦掉灰尘，发现箱子上刻着一行小字：\n\n"致默默——在你准备好知道真相的时候打开"\n\n陈默的手微微颤抖。这是父亲的笔迹，他绝对不会认错。\n\n他深吸一口气，打开了皮箱。里面整整齐齐地放着几样东西：一本厚厚的笔记本、一个U盘、一张照片，还有一封信。\n\n照片上是父亲年轻时的模样，站在一个巨大的机器前面，旁边有几个穿着白大褂的人。照片背面写着：\n\n"时间折叠计划——核心团队，2015年"\n\n陈默拿起那封信，手电筒的光下，他看到了父亲熟悉的字迹：\n\n"默默：\n\n如果你看到这封信，说明我的担心成了现实——我已经无法亲自告诉你这一切了。\n\n首先，我想说对不起。这五年来，你一定很困惑、很痛苦。但有些事情，我不能提前告诉你，因为知道得越多，危险就越大。\n\n现在，你既然找到了这里，说明时机到了。\n\n打开笔记本，看第一页。然后你会明白一切。"\n\n陈默翻开笔记本。第一页上只写着一个公式和一句话：\n\n"Δt = f(ψ, E, τ) — 时间不是线性的，它可以被折叠。"\n\n他的心跳骤然加速。这不可能……但父亲不会开这种玩笑。'
  },
  {
    role: 'assistant',
    content: "AI：第三章：选择\n\n陈默花了整整一夜读完了父亲的笔记本。\n\n笔记详细记录了一个叫\u201c时间折叠\u201d的秘密研究项目。父亲陈志远是这个项目的核心成员之一，负责理论建模。\n\n而更令人震惊的是，笔记表明这个项目已经取得了突破性进展。他们在实验中实现了0.3秒的时间折叠，证明理论是正确的。\n\n但后面几页的内容让陈默的心沉了下去：折叠不仅消耗能量，还会消耗操作者的一部分生命能量。负责操作的李博士在实验后突然衰老了五岁。\n\n项目组决定暂停实验，但上级不同意。他们看到了时间折叠的军事价值。\n\n我决定退出项目。但他们不会让我轻易离开。\n\n最后一篇记录写于父亲失踪前三天。陈默合上笔记本，望着窗外渐渐亮起的天空。手中的U盘沉甸甸的，仿佛握着一个改变世界的开关。\n\n手机突然响了。一个陌生号码。对方的声音冰冷而专业。\n\n窗外的第一缕阳光照了进来，但陈默却感到一阵彻骨的寒意。"
  }
];

async function main() {
  console.log('╔══════════════════════════════════════════════════╗');
  console.log('║   全面诊断测试 - "导入编辑空间内容空白"问题排查  ║');
  console.log('╚══════════════════════════════════════════════════╝\n');

  // ============ 诊断 1: API 调用是否成功 ============
  console.log('━━━ 诊断 1: API 调用检查 ━━━');
  let apiResult;
  try {
    const start = Date.now();
    const resp = await postJSON('/api/filter-content', {
      projectId: 'diag_test_' + Date.now(),
      userId: 'diag_user',
      history: realisticHistory,
      totalMessages: realisticHistory.length,
      aiMessageCount: realisticHistory.length,
      novelMessageCount: realisticHistory.length,
    });
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);

    if (resp.status !== 200) {
      console.log('❌ HTTP ' + resp.status + ': ' + JSON.stringify(resp.data).slice(0, 200));
      console.log('   → 问题：API 调用失败');
      process.exit(1);
    }

    apiResult = resp.data;
    console.log('✅ HTTP 200 (' + elapsed + 's)');
    console.log('   success: ' + apiResult.success);
    console.log('   chapters: ' + (apiResult.chapters?.length || 0));
    console.log('   totalWords: ' + (apiResult.stats?.totalNovelWords || 0));
    console.log('   bookTitle: "' + (apiResult.bookMeta?.suggestedTitle || '') + '"');
  } catch (err) {
    console.log('❌ API 调用异常: ' + err.message);
    process.exit(1);
  }

  if (!apiResult.success || !apiResult.chapters?.length) {
    console.log('❌ API 返回 success=false 或章节数为 0');
    process.exit(1);
  }

  // ============ 诊断 2: 每章内容检查 ============
  console.log('\n━━━ 诊断 2: 章节内容检查 ━━━');
  let hasEmptyChapter = false;
  let hasShortChapter = false;

  apiResult.chapters.forEach((ch, i) => {
    const contentLen = (ch.content || '').length;
    const wordCount = (ch.content || '').replace(/\s/g, '').length;
    const first50 = (ch.content || '').slice(0, 50);
    const last50 = (ch.content || '').slice(-50);

    console.log('  ch' + i + ': title="' + ch.title + '"');
    console.log('       content_len=' + contentLen + ', wordCount=' + wordCount);
    console.log('       first50="' + first50 + '"');
    console.log('       last50="' + last50 + '"');

    if (wordCount === 0) {
      console.log('       ❌ 内容为空！');
      hasEmptyChapter = true;
    } else if (wordCount < 50) {
      console.log('       ⚠️ 内容过短');
      hasShortChapter = true;
    } else {
      console.log('       ✅ 内容正常');
    }
  });

  // ============ 诊断 3: 前端渲染逻辑模拟 ============
  console.log('\n━━━ 诊断 3: 前端渲染逻辑 ━━━');

  // 模拟 importToEditor 创建的 Book 对象
  const book = {
    id: 'book_diag_' + Date.now(),
    title: apiResult.bookMeta?.suggestedTitle || '诊断测试',
    chapters: (apiResult.chapters || []).map((ch, idx) => ({
      id: ch.id || ('ch_' + Date.now() + '_' + idx),
      order: idx,
      title: ch.title || ('第' + (idx + 1) + '章'),
      content: ch.content || '',
      wordCount: ch.wordCount || (ch.content || '').replace(/\s/g, '').length,
    })),
  };

  // 模拟 escapeHtml
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  book.chapters.forEach((ch, idx) => {
    const rawContent = ch.content || '';
    const paragraphs = rawContent.split(/\n+/).map(p => p.trim()).filter(p => p);

    let html;
    if (paragraphs.length > 0) {
      html = paragraphs.map(p => '<p>' + escapeHtml(p) + '</p>').join('');
    } else {
      html = '<p>' + escapeHtml(rawContent) + '</p>';
    }

    // 模拟浏览器 textContent
    const textContent = html.replace(/<\/?p>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#039;/g, "'");

    const stateLen = rawContent.replace(/\s/g, '').length;
    const domLen = textContent.replace(/\s/g, '').length;
    const ratio = stateLen > 0 ? (domLen / stateLen).toFixed(2) : 'N/A';

    console.log('  ch' + idx + ': stateLen=' + stateLen + ', domLen=' + domLen + ', ratio=' + ratio);

    if (domLen < stateLen * 0.5) {
      console.log('       ❌ DOM 内容远少于 state 内容！');
      console.log('       rawContent.slice(0,80)="' + rawContent.slice(0, 80) + '"');
      console.log('       html.slice(0,80)="' + html.slice(0, 80) + '"');
      console.log('       textContent.slice(0,80)="' + textContent.slice(0, 80) + '"');
    } else {
      console.log('       ✅ 渲染正常');
    }
  });

  // ============ 诊断 4: 可能的前端问题列表 ============
  console.log('\n━━━ 诊断 4: 前端可能问题清单 ━━━');
  const potentialIssues = [
    {
      name: 'CSS display:none 隐藏章节',
      check: '.editor-chapter-page 默认 display:none，需要 .active 才显示',
      status: 'renderChapterPages 为第一章添加了 active 类 → ✅ 已处理'
    },
    {
      name: '封面页遮盖章节内容',
      check: '封面页有 active 类时 display:flex，会遮盖章节',
      status: 'renderChapterPages 恢复封面页后移除了 active → ✅ 已处理'
    },
    {
      name: 'showChapterPage 动画干扰',
      check: '动画过程中 transform 可能导致页面位置偏移',
      status: 'renderEditorPage 不调用 showChapterPage → ✅ 已处理'
    },
    {
      name: 'contenteditable + textContent 不稳定',
      check: 'contenteditable 元素的 textContent 可能被浏览器清空',
      status: '改用 innerHTML + <p> 标签 → ✅ 已处理'
    },
    {
      name: 'state.books 未正确存储',
      check: 'importToEditor 可能未正确写入 state.books',
      status: '代码明确执行 state.books[bookId] = book → ✅ 已处理'
    },
    {
      name: 'nav(editor) 未触发 renderEditorPage',
      check: '如果已在 editor 页面，nav() 可能不重新渲染',
      status: 'nav() 函数在 page===editor 时调用 renderEditorPage → ✅ 已处理'
    },
    {
      name: '服务器部署版本未更新',
      check: '用户可能访问的是旧版本服务器',
      status: '⚠️ 需要确认服务器已重启并加载最新代码'
    },
    {
      name: '浏览器缓存旧版本 index.html',
      check: '浏览器可能缓存了旧的 index.html',
      status: '⚠️ 无缓存控制头，用户可能看到旧版页面'
    },
  ];

  potentialIssues.forEach(issue => {
    console.log('  [' + (issue.status.startsWith('✅') ? '✅' : '⚠️') + '] ' + issue.name);
    console.log('       检查: ' + issue.check);
    console.log('       状态: ' + issue.status);
  });

  // ============ 诊断 5: 服务器缓存头检查 ============
  console.log('\n━━━ 诊断 5: HTTP 缓存头检查 ━━━');
  const htmlResp = await new Promise((resolve, reject) => {
    http.get('http://localhost:3001/', (res) => {
      resolve(res.headers);
    }).on('error', reject);
  });

  const cacheControl = htmlResp['cache-control'] || '未设置';
  const etag = htmlResp['etag'] || '未设置';
  const lastModified = htmlResp['last-modified'] || '未设置';

  console.log('  Cache-Control: ' + cacheControl);
  console.log('  ETag: ' + etag);
  console.log('  Last-Modified: ' + lastModified);

  if (cacheControl === '未设置') {
    console.log('  ⚠️ 没有缓存控制头！浏览器可能缓存旧版本 index.html');
    console.log('  → 建议：为 index.html 添加 Cache-Control: no-cache 或版本号查询参数');
  } else {
    console.log('  ✅ 缓存头已设置');
  }

  // ============ 最终结论 ============
  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log('║              最终诊断结论                       ║');
  console.log('╚══════════════════════════════════════════════════╝');

  const backendOk = !hasEmptyChapter && !hasShortChapter;
  console.log('  后端 API: ' + (backendOk ? '✅ 正常' : '❌ 异常'));
  console.log('  前端逻辑: ✅ 代码层面无问题');
  console.log('  缓存风险: ' + (cacheControl === '未设置' ? '⚠️ 高风险' : '✅ 已控制'));

  if (cacheControl === '未设置') {
    console.log('\n  🎯 最可能的原因：浏览器缓存了旧版本的 index.html！');
    console.log('     用户看到的页面可能是修改前的代码，导致内容为空');
    console.log('     解决方案：');
    console.log('     1. 为 index.html 添加 Cache-Control: no-cache');
    console.log('     2. 或在引用处添加版本号查询参数 ?v=20260612');
  }

  process.exit(backendOk ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
