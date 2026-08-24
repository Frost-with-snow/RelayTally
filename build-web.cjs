#!/usr/bin/env node
/* ============================================================
 * build-web.cjs — 装配 app.html
 *
 * 源文件 (web/):
 *   template.html      页面骨架 (占位符 {{...}})
 *   report.css         使用统计样式 (浅色主题 :root)
 *   report-body.html   使用统计面板 markup
 *   report-logic.js    使用统计逻辑 (let ALL=[] + /api/usage 实时拉取)
 *   app.css            导航/实时日志/配置样式 (深色变量作用域于 .nav,#tl,#tc2)
 *   app-panels.html    实时日志 + 配置面板 markup
 *   app.js             导航切换 + 日志 + 配置逻辑
 *   chart.umd.js       (仓库根目录) Chart.js v4, 内联进产物
 *
 * 用法: node build-web.cjs   → 生成 app.html (relay.cjs 直接读盘, 刷新即生效)
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const W = f => fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
const CHART = fs.readFileSync(path.join(ROOT, 'chart.umd.js'), 'utf8');

const template = W('template.html');
const parts = {
  REPORT_CSS: W('report.css'),
  REPORT_BODY: W('report-body.html'),
  REPORT_LOGIC: W('report-logic.js'),
  APP_CSS: W('app.css'),
  APP_PANELS: W('app-panels.html'),
  APP_JS: W('app.js'),
  CHART_JS: CHART
};

/* ---- 校验 1: JS 载荷不得含 </script ---- */
for (const name of ['REPORT_LOGIC', 'APP_JS', 'CHART_JS']) {
  if (parts[name].includes('</script')) throw new Error(name + ' 含有字面 </script>, 会截断 HTML script 块');
}

/* ---- 装配 (函数替换器, 避免 $& 等特殊序列被展开) ---- */
let out = template;
for (const [key, val] of Object.entries(parts)) {
  const ph = '{{' + key + '}}';
  if (!out.includes(ph)) throw new Error('模板缺少占位符 ' + ph);
  out = out.split(ph).join(val);
}
if (/\{\{[A-Z_]+\}\}/.test(out)) throw new Error('存在未替换占位符: ' + out.match(/\{\{[A-Z_]+\}\}/g).join(', '));

/* ---- 校验 2: script 配对 ---- */
const opens = (out.match(/<script[^>]*>/g) || []).length;
const closes = (out.match(/<\/script>/g) || []).length;
if (opens !== closes) throw new Error('script 配对失败: ' + opens + ' 开 / ' + closes + ' 闭');
console.log('script 配对: ' + opens + ' 开 / ' + closes + ' 闭 ✓');

/* ---- 校验 3: 逐块 vm.Script 语法解析 ---- */
const blockRe = /<script[^>]*>([\s\S]*?)<\/script>/g;
let bm, blocks = [];
while ((bm = blockRe.exec(out))) blocks.push(bm[1]);
blocks.forEach((code, i) => {
  try {
    new vm.Script(code, { filename: 'app.html#script' + i });
    console.log('script#' + i + ' 语法 ✓ (' + code.length + ' chars)');
  } catch (e) {
    throw new Error('script#' + i + ' 语法错误: ' + e.message + '\n头部: ' + JSON.stringify(code.substring(0, 120)));
  }
});

/* ---- 校验 4: JS 引用的元素 ID 必须存在于 markup ---- */
const idRe = /\bid="([\w-]+)"/g;
const ids = new Set();
let im;
while ((im = idRe.exec(out))) ids.add(im[1]);
const DYNAMIC = new Set(['chartFallback']); /* 运行时动态创建 */
const refRe = /getElementById\("([\w-]+)"\)/g;
const qsaRe = /querySelector(?:All)?\("#([\w-]+)/g;
const missing = new Set();
let rm;
const jsAll = parts.REPORT_LOGIC + '\n' + parts.APP_JS;
while ((rm = refRe.exec(jsAll))) if (!ids.has(rm[1]) && !DYNAMIC.has(rm[1])) missing.add(rm[1]);
while ((rm = qsaRe.exec(jsAll))) if (!ids.has(rm[1]) && !DYNAMIC.has(rm[1])) missing.add(rm[1]);
if (missing.size) throw new Error('JS 引用了不存在的 ID: ' + [...missing].join(', '));
console.log('ID 交叉检查 ✓ (' + ids.size + ' 个 id, 引用全部存在)');

/* ---- 写出 ---- */
fs.writeFileSync(path.join(ROOT, 'app.html'), out);
console.log('\napp.html 已生成: ' + out.length + ' bytes');
