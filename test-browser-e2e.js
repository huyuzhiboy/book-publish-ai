/**
 * 浏览器端到端验证测试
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
      timeout: 120000,
    }, (res) => {
      let chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch(e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function main() {
  console.log('═══════════════════════════════════════');
  console.log('  浏览器端到端验证测试');
  console.log('═══════════════════════════════════════');

  const mockHistory = [
    { role: 'assistant', content: 'AI：第一章：迷雾\n\n夜色如墨，细雨斜织在这座古老的小镇上。青石板路面上泛着幽幽的水光，仿佛一面被打碎的镜子。林远站在巷口，手里攥着一张皱巴巴的纸条。' },
    { role: 'assistant', content: 'AI：第二章：追踪\n\n林远从那间老屋出来时，雨已经停了。空气中弥漫着泥土和草木的气息。他要去找父亲最后出现的地方。' },
    { role: 'assistant', content: 'AI：第三章：真相\n\n那个身影缓缓转过身来。不是他的父亲。是一个穿白色实验服的年轻人。他叫秦书，说是父亲的继任者。' },
  ];

  console.log('1. 调用 /api/filter-content ...');
  const result = await postJSON('/api/filter-content', {
    projectId: 'test_browser_' + Date.now(),
    userId: 'test',
    history: mockHistory,
    totalMessages: 3,
    aiMessageCount: 3,
    novelMessageCount: 3,
  });

  console.log('   success:', result.success);
  console.log('   chapters:', result.chapters?.length);

  if (!result.success || !result.chapters?.length) {
    console.log('❌ API 调用失败');
    process.exit(1);
  }

  // 2. 模拟 importToEditor 创建 Book
  console.log('\n2. 模拟 Book 对象创建...');
  const bookId = 'book_' + Date.now();
  const book = {
    id: bookId,
    title: result.bookMeta?.suggestedTitle || '测试书',
    chapters: (result.chapters || []).map((ch, idx) => ({
      id: ch.id || ('ch_' + Date.now() + '_' + idx),
      order: idx,
      title: ch.title || ('第' + (idx + 1) + '章'),
      content: ch.content || '',
      wordCount: ch.wordCount || (ch.content || '').replace(/\s/g, '').length,
    })),
  };

  console.log('   Book:', book.id, 'chapters:', book.chapters.length);
  let emptyChapters = 0;
  book.chapters.forEach((ch, i) => {
    const wc = ch.content.replace(/\s/g, '').length;
    console.log('   ch' + i + ': title="' + ch.title + '", content_len=' + ch.content.length + ', wordCount=' + wc + ', first40="' + ch.content.slice(0, 40) + '"');
    if (wc === 0) emptyChapters++;
  });

  // 3. 模拟 renderChapterPages 渲染
  console.log('\n3. 模拟渲染逻辑...');
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  let allOk = true;
  book.chapters.forEach((ch, idx) => {
    const rawContent = ch.content || '';
    const paragraphs = rawContent.split(/\n+/).map(p => p.trim()).filter(p => p);
    let html;
    if (paragraphs.length > 0) {
      html = paragraphs.map(p => '<p>' + escapeHtml(p) + '</p>').join('');
    } else {
      html = '<p>' + escapeHtml(rawContent) + '</p>';
    }
    const textContent = html.replace(/<\/?p>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'");
    const stateLen = rawContent.replace(/\s/g, '').length;
    const domLen = textContent.replace(/\s/g, '').length;
    const ok = domLen > 0 && domLen >= stateLen * 0.5;
    console.log('   ch' + idx + ': stateLen=' + stateLen + ', domLen=' + domLen + ', ok=' + ok);
    if (!ok) allOk = false;
  });

  if (emptyChapters > 0) {
    console.log('\n❌ 存在 ' + emptyChapters + ' 个空章节');
    allOk = false;
  }

  console.log('\n═══════════════════════════════════════');
  console.log(allOk ? '✅ 所有检查通过' : '❌ 存在问题');
  process.exit(allOk ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
