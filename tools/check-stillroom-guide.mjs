#!/usr/bin/env node
/**
 * 指南页 /stillroom/ 的确定性接线检查（零依赖，只读产品文件）。
 * 用法：node tools/check-stillroom-guide.mjs
 *
 * 任一条不满足即以非零码退出：
 *   1. public/stillroom/index.html 存在；
 *   2. 该页 [data-stillroom-intro] 段落在 40-60 词之间；
 *   3. 该页链回首页 /；
 *   4. public/quiet.html（正式 3D 首页）含指向 /stillroom/ 的入口链接；
 *   5. public/quiet.html 和/或 public/practice.mjs 出现 task_start、
 *      task_complete、export 三个埋点字面量；
 *   6. public/sitemap.xml 收录 /stillroom/。
 */
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

function check(name, ok, detail) {
  results.push({name, ok: !!ok, detail});
}

function readText(rel) {
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) return null;
  try {
    return readFileSync(abs, 'utf8');
  } catch (e) {
    return null;
  }
}

/* 词数按去标签后的空白切分统计，只算含字母或数字的 token */
function wordCount(html) {
  const text = String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.split(' ').filter(function(t) { return /[0-9a-z]/i.test(t); }).length : 0;
}

/* 1-3：指南页本体 */
const GUIDE = 'public/stillroom/index.html';
const guide = readText(GUIDE);
check(GUIDE + ' exists', guide !== null, guide === null ? 'file not found' : 'ok');

const introMatch = guide && guide.match(/<p\b[^>]*data-stillroom-intro[^>]*>([\s\S]*?)<\/p>/i);
const introWords = introMatch ? wordCount(introMatch[1]) : 0;
check(
  'data-stillroom-intro paragraph is 40-60 words',
  introMatch !== null && introWords >= 40 && introWords <= 60,
  introMatch ? introWords + ' words' : 'paragraph not found'
);

const linksHome = !!(guide && /href\s*=\s*["']\/["']/i.test(guide));
check('guide links to /', linksHome, linksHome ? 'ok' : 'no href="/" found');

/* 4：正式首页（3D 版）上指向指南页的入口 */
const QUIET = 'public/quiet.html';
const quiet = readText(QUIET);
check(QUIET + ' exists', quiet !== null, quiet === null ? 'file not found' : 'ok');

/* quiet.html 在文档头脚本里建入口（link.href = '/stillroom/'），静态锚点形式也接受 */
const quietEntry = !!(quiet && /(?:href\s*=\s*["']\/stillroom\/["'])|(?:\.href\s*=\s*['"]\/stillroom\/['"])/.test(quiet));
check(
  'quiet.html links to /stillroom/',
  quietEntry,
  quietEntry ? 'ok' : 'no /stillroom/ entry link found'
);

/* 5：首页主工具的三个埋点字面量（页面内联脚本或练习模块都算） */
const PRACTICE = 'public/practice.mjs';
const practice = readText(PRACTICE);
const analyticsSource = (quiet || '') + '\n' + (practice || '');
['task_start', 'task_complete', 'export'].forEach(function(eventName) {
  const found = analyticsSource.indexOf(eventName) >= 0;
  check('analytics event ' + eventName + ' referenced', found, found ? 'ok' : 'literal not found');
});

/* 6：sitemap 收录 */
const SITEMAP = 'public/sitemap.xml';
const sitemap = readText(SITEMAP);
const sitemapEntry = !!(sitemap && /\/stillroom\//.test(sitemap));
check(SITEMAP + ' lists /stillroom/', sitemapEntry, sitemapEntry ? 'ok' : '/stillroom/ not listed');

const failed = results.filter(function(r) { return !r.ok; });
results.forEach(function(r) {
  console.log((r.ok ? 'PASS' : 'FAIL') + ': ' + r.name + (r.ok ? '' : ' (' + r.detail + ')'));
});
console.log('---');
console.log('stillroom-guide-check: ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed');
process.exit(failed.length ? 1 : 0);
