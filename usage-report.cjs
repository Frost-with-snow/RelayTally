#!/usr/bin/env node
/**
 * usage-report.cjs — 从 usage.jsonl 生成使用统计 HTML 报告
 *
 * 用法:
 *   node usage-report.cjs                          # 默认读 usage.jsonl → 输出 usage-report.html
 *   node usage-report.cjs --input stats.jsonl      # 指定输入
 *   node usage-report.cjs --output report.html     # 指定输出
 */

const fs = require("fs");
const path = require("path");
const { parseArgs } = require("node:util");

function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function fmtWan(n) { return (n / 10000).toFixed(1); }
function fmtMoney(n) { return n.toFixed(4).replace(/\.?0+$/, ""); }

function main() {
  let values;
  try {
    const parsed = parseArgs({
      args: process.argv.slice(2), allowPositionals: false,
      options: {
        input: { type: "string", default: "usage.jsonl" },
        output: { type: "string", default: "usage-report.html" },
        help: { type: "boolean", default: false },
      },
    });
    values = parsed.values;
  } catch (e) { console.error(e.message); process.exit(1); }

  if (values.help) {
    console.log("usage-report.cjs — 从 usage.jsonl 生成使用统计 HTML 报告\n\n  node usage-report.cjs [--input usage.jsonl] [--output usage-report.html]");
    process.exit(0);
  }

  const INPUT = values.input;
  const OUTPUT = values.output;

  const os = require("os");
  const sharedDataDir = process.env.RELAYTALLY_DATA || path.join(os.homedir(), "AppData", "Local", "RelayTally");
  if (!fs.existsSync(INPUT) && INPUT === "usage.jsonl" && fs.existsSync(path.join(sharedDataDir, "usage.jsonl"))) {
    values.input = path.join(sharedDataDir, "usage.jsonl");
  }
  const INPUT_FINAL = values.input;
  const OUTPUT_FINAL = path.isAbsolute(OUTPUT) ? OUTPUT : path.join(__dirname, OUTPUT);

  if (!fs.existsSync(INPUT_FINAL)) { console.error(`文件不存在: ${INPUT_FINAL}`); process.exit(1); }

  const lines = fs.readFileSync(INPUT_FINAL, "utf8").split("\n").filter(Boolean);
  const records = [];
  for (const ln of lines) { try { records.push(JSON.parse(ln)); } catch (_) {} }
  if (!records.length) { console.error("usage.jsonl 为空"); process.exit(1); }

  const agg = { total: 0, prompt: 0, completion: 0, cached: 0, reasoning: 0, cost: 0, count: 0 };
  const byModel = {};
  const byDay = {};

  for (const r of records) {
    const pt = r.prompt_tokens || 0, ct = r.completion_tokens || 0, tt = r.total_tokens || 0;
    const ca = r.cached_tokens || 0, re = r.reasoning_tokens || 0, co = parseFloat(r.cost) || 0;
    const m = r.model || "unknown", d = (r.t || "").slice(0, 10) || "?";

    agg.total += tt; agg.prompt += pt; agg.completion += ct;
    agg.cached += ca; agg.reasoning += re; agg.cost += co; agg.count++;

    if (!byModel[m]) byModel[m] = { count: 0, prompt: 0, completion: 0, cached: 0, reasoning: 0, total: 0, cost: 0 };
    const bm = byModel[m];
    bm.count++; bm.prompt += pt; bm.completion += ct; bm.cached += ca;
    bm.reasoning += re; bm.total += tt; bm.cost += co;

    if (!byDay[d]) byDay[d] = { count: 0, prompt: 0, completion: 0, cached: 0, total: 0 };
    const bd = byDay[d];
    bd.count++; bd.prompt += pt; bd.completion += ct; bd.cached += ca; bd.total += tt;
  }

  const cacheRate = agg.prompt > 0 ? ((agg.cached / agg.prompt) * 100).toFixed(1) : "0.0";
  const modelKeys = Object.keys(byModel).sort((a, b) => byModel[b].total - byModel[a].total);

  const initPage = records.slice(-20).reverse();
  const tableRows = initPage.map(r => {
    const t = r.t ? new Date(r.t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "-";
    const ca = r.cached_tokens || 0, re = r.reasoning_tokens || 0;
    return `<tr data-model="${esc(r.model)}"><td>${t}</td><td><span class="model-tag">${esc(r.model)}</span></td><td class="num-cell">${(r.prompt_tokens || 0).toLocaleString()}${ca ? '<span class="cached-sub">ca:' + ca.toLocaleString() + '</span>' : ''}</td><td class="num-cell">${(r.completion_tokens || 0).toLocaleString()}${re ? '<span class="cached-sub">re:' + re.toLocaleString() + '</span>' : ''}</td><td class="num-cell">${ca.toLocaleString()}</td><td class="num-cell">${re.toLocaleString()}</td><td class="num-cell"><b>${(r.total_tokens || 0).toLocaleString()}</b></td><td class="status-ok">200</td></tr>`;
  }).join("\n");

  const modelCards = modelKeys.map(m => {
    const d = byModel[m];
    const cr = d.prompt > 0 ? ((d.cached / d.prompt) * 100).toFixed(1) : "0.0";
    return `<div class="model-card"><div class="model-name">${esc(m)}</div><div class="model-stats"><div><span class="label">请求数</span></div><div class="val">${d.count}</div><div><span class="label">总 Tokens</span></div><div class="val">${d.total.toLocaleString()}</div><div><span class="label">输入</span></div><div class="val">${d.prompt.toLocaleString()}</div><div><span class="label">输出</span></div><div class="val">${d.completion.toLocaleString()}</div><div><span class="label">缓存命中</span></div><div class="val">${d.cached.toLocaleString()}</div><div><span class="label">缓存命中率</span></div><div class="val">${cr}%</div><div><span class="label">推理 Token</span></div><div class="val">${d.reasoning.toLocaleString()}</div></div></div>`;
  }).join("\n");

  const modelOptions = modelKeys.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join("");

  const chartJs = fs.readFileSync(path.join(__dirname, "chart.umd.js"), "utf8");

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>OpenCode Zen 使用统计</title>
<script>
${chartJs}
<\/script>
<style>
:root{--bg:#f5f7fa;--card:#fff;--border:#e8ecf1;--text:#1a1a2e;--text2:#6b7280;--text3:#9ca3af;--accent:#3b82f6;--green:#10b981;--purple:#8b5cf6;--teal:#14b8a6;--shadow:0 1px 3px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.04)}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.5}
.container{max-width:1200px;margin:0 auto;padding:24px 32px}
.header{margin-bottom:24px}.header h1{font-size:22px;font-weight:600}.header p{color:var(--text2);font-size:14px;margin-top:4px}
.summary{display:grid;gap:16px;margin-bottom:24px}
.card{background:var(--card);border-radius:12px;padding:20px;box-shadow:var(--shadow);border:1px solid var(--border)}
.card-label{font-size:12px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px}
.card-value{font-size:28px;font-weight:700;letter-spacing:-.5px}
.card-sub{font-size:12px;color:var(--text2);margin-top:4px}
.card-value.cost{color:var(--green)}.accent{color:var(--accent)}
.main-stat{display:flex;align-items:center;gap:16px}
.main-stat .icon{width:40px;height:40px;background:var(--accent);border-radius:10px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:18px;font-weight:700}
.main-stat .num{font-size:32px}.main-stat .unit{font-size:14px;color:var(--text2);margin-left:4px}
.cache-bar{width:100%;height:8px;background:#e5e7eb;border-radius:4px;overflow:hidden;margin-top:12px}
.cache-bar-fill{height:100%;background:var(--accent);border-radius:4px}
.chart-section{background:var(--card);border-radius:12px;padding:24px;box-shadow:var(--shadow);border:1px solid var(--border);margin-bottom:24px}
.chart-title{font-size:16px;font-weight:600;margin-bottom:16px}
.tabs{display:flex;gap:8px;margin-bottom:16px}
.tab{padding:8px 16px;border-radius:8px;font-size:13px;cursor:pointer;border:1px solid var(--border);background:var(--card);color:var(--text2);transition:all .15s}
.tab.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.tab:hover:not(.active){background:#f0f4ff}
.table-section{background:var(--card);border-radius:12px;padding:24px;box-shadow:var(--shadow);border:1px solid var(--border)}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;padding:10px 12px;border-bottom:2px solid var(--border);color:var(--text3);font-weight:500;font-size:12px;white-space:nowrap}
td{padding:10px 12px;border-bottom:1px solid #f3f4f6;white-space:nowrap}
tr:hover{background:#fafbfc}
.num-cell{text-align:right;font-variant-numeric:tabular-nums}
.model-tag{display:inline-block;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:500;background:#f0f4ff;color:var(--accent)}
.cached-sub{font-size:11px;color:var(--text3);display:block;margin-top:2px}
.pagination{display:flex;align-items:center;justify-content:space-between;margin-top:16px;font-size:13px;color:var(--text2)}
.page-btns{display:flex;gap:4px}
.page-btn{padding:4px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;background:var(--card);font-size:12px}
.page-btn.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.page-btn:disabled{opacity:.4;cursor:default}
.status-ok{color:var(--green);font-weight:600}
.filter-row{display:flex;gap:12px;align-items:center;margin-bottom:16px}
.filter-row select{padding:6px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:var(--card)}
.refresh-box{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text2);background:var(--card);border:1px solid var(--border);border-radius:10px;padding:8px 14px;box-shadow:var(--shadow)}
.refresh-box select{padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:var(--card);color:var(--text)}
.refresh-state{font-size:12px;color:var(--text3);min-width:150px}
.model-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px}
.model-card{background:var(--card);border-radius:12px;padding:20px;box-shadow:var(--shadow);border:1px solid var(--border)}
.model-name{font-size:15px;font-weight:600;margin-bottom:12px}
.model-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:13px}
.model-stats .label{color:var(--text3)}.model-stats .val{font-weight:600;font-variant-numeric:tabular-nums}
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap">
      <div><h1>使用统计</h1><p>OpenCode Zen 免费模型（限时免费 · 请勿上传隐私数据）— 本地中转 token 消耗统计</p></div>
      <div class="refresh-box"><label for="refreshSel">自动刷新</label><select id="refreshSel" onchange="setRefresh()"><option value="10">10 秒</option><option value="30" selected>30 秒</option><option value="60">60 秒</option><option value="0">关闭</option></select><span id="refreshState" class="refresh-state">连接中… · <a href="http://127.0.0.1:22123/" target="_blank" style="color:var(--accent);text-decoration:none">打不开点这里 ↗</a></span></div>
    </div>
  </div>
  <div class="summary" style="grid-template-columns:1fr 1fr 1fr 1fr">
    <div class="card main-stat"><div class="icon">Z</div><div><div class="card-label">真实消耗 Tokens</div><div class="num"><span id="ovTotal">${agg.total.toLocaleString()}</span><span class="unit">≈ <span id="ovTotalWan">${fmtWan(agg.total)}</span>万</span></div></div></div>
    <div class="card"><div class="card-label">总请求数</div><div class="card-value accent" id="ovCount">${agg.count.toLocaleString()}</div></div>
    <div class="card"><div class="card-label">缓存命中率</div><div class="card-value" id="ovCache">${cacheRate}%</div><div class="cache-bar"><div class="cache-bar-fill" id="ovCacheBar" style="width:${cacheRate}%"></div></div></div>
    <div class="card"><div class="card-label">总成本 <span id="costEye" style="cursor:pointer;font-size:14px;opacity:.5" title="按住查看按官方定价的等价费用">👁</span></div><div class="card-value cost" id="ovCost">¥${agg.cost.toFixed(4)}</div></div>
  </div>
  <div class="summary" style="grid-template-columns:1fr 1fr 1fr 1fr 1fr">
    <div class="card"><div class="card-label">新增输入</div><div class="card-value" style="font-size:22px" id="ovPromptNew">${fmtWan(agg.prompt - agg.cached)} 万</div></div>
    <div class="card"><div class="card-label">Output</div><div class="card-value" style="font-size:22px" id="ovCompletion">${fmtWan(agg.completion)} 万</div></div>
    <div class="card"><div class="card-label">缓存命中</div><div class="card-value" style="font-size:22px" id="ovCached">${fmtWan(agg.cached)} 万</div></div>
    <div class="card"><div class="card-label">推理 Token</div><div class="card-value" style="font-size:22px" id="ovReasoning">${fmtWan(agg.reasoning)} 万</div></div>
    <div class="card"><div class="card-label">总请求</div><div class="card-value" style="font-size:22px" id="ovCount2">${agg.count}</div></div>
  </div>
  <div class="chart-section"><div class="chart-title">使用趋势</div><div class="tabs" id="granTabs"><div class="tab active" onclick="setGran('hour')">按小时</div><div class="tab" onclick="setGran('day')">按天</div><div class="tab" onclick="setGran('week')">按周</div><div class="tab" onclick="setGran('month')">按月</div></div><div style="position:relative;height:280px"><canvas id="trendChart"></canvas></div></div>
  <div id="viewTabs" class="tabs"><div class="tab active" onclick="showTab('log')">请求日志</div><div class="tab" onclick="showTab('model')">模型统计</div></div>
  <div id="tab-log" class="table-section">
    <div class="filter-row"><select id="modelFilter" onchange="filterTable()"><option value="">全部模型</option>${modelOptions}</select><span style="color:var(--text3);font-size:13px">共 ${agg.count} 条记录</span></div>
    <table><thead><tr><th>时间</th><th>模型</th><th style="text-align:right">输入</th><th style="text-align:right">输出</th><th style="text-align:right">缓存</th><th style="text-align:right">推理</th><th style="text-align:right">总计</th><th>状态</th></tr></thead><tbody id="logBody">${tableRows}</tbody></table>
    <div class="pagination"><span id="pageInfo"></span><div class="page-btns" id="pageBtns"></div></div>
  </div>
  <div id="tab-model" class="table-section" style="display:none"><div class="model-grid">${modelCards}</div></div>
</div>
<script>
let ALL=${JSON.stringify(records)};const SNAPSHOT_FILE="__SNAPSHOT_FILE__";const PS=20;let CP=1,F=ALL.slice().reverse();
let chart=null,curGran="hour";let timer=null,failCount=0;

function fmtWan(n){return(n/10000).toFixed(1)}
function fmtMoney(n){return n.toFixed(4).replace(/\.?0+$/,"")}
function lr(r){
  const t=r.t?new Date(r.t).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"-";
  const ca=r.cached_tokens||0,re=r.reasoning_tokens||0;
  return '<tr data-model="'+r.model+'"><td>'+t+'</td><td><span class=model-tag>'+r.model+'</span></td><td class=num-cell>'+(r.prompt_tokens||0).toLocaleString()+(ca?'<span class=cached-sub>ca:'+ca.toLocaleString()+'</span>':'')+'</td><td class=num-cell>'+(r.completion_tokens||0).toLocaleString()+(re?'<span class=cached-sub>re:'+re.toLocaleString()+'</span>':'')+'</td><td class=num-cell>'+ca.toLocaleString()+'</td><td class=num-cell>'+re.toLocaleString()+'</td><td class=num-cell><b>'+(r.total_tokens||0).toLocaleString()+'</b></td><td class=status-ok>200</td></tr>';
}
function filterTable(){const m=document.getElementById("modelFilter").value;F=ALL.slice().reverse().filter(r=>!m||r.model===m);CP=1;rp()}
function rp(){const tp=Math.ceil(F.length/PS),s=(CP-1)*PS,p=F.slice(s,s+PS);
document.getElementById("logBody").innerHTML=p.map(lr).join("");
document.getElementById("pageInfo").textContent="共 "+F.length+" 条 | 第 "+CP+"/"+Math.max(1,tp)+" 页";
let b="";b+="<button class=page-btn onclick=goPage("+Math.max(1,CP-1)+") "+(CP<=1?"disabled":"") +">&lt;</button>";
for(let i=Math.max(1,CP-2);i<=Math.min(tp,CP+2);i++)b+="<button class='page-btn"+(i===CP?" active":"")+"' onclick=goPage("+i+")>"+i+"</button>";
b+="<button class=page-btn onclick=goPage("+Math.min(tp,CP+1)+") "+(CP>=tp?"disabled":"")+">&gt;</button>";
document.getElementById("pageBtns").innerHTML=b}
function goPage(p){CP=p;rp()}
function showTab(n){
  var tabs=document.getElementById("viewTabs").querySelectorAll(".tab");
  tabs.forEach(function(t,i){t.classList.toggle("active",(n==="log"&&i===0)||(n==="model"&&i===1));});
  document.getElementById("tab-log").style.display=n==="log"?"":"none";
  document.getElementById("tab-model").style.display=n==="model"?"":"none";
}

function aggKey(d,gran){
  const y=d.getFullYear(),mo=d.getMonth(),dd=d.getDate(),h=d.getHours();
  if(gran==="hour") return y+"-"+String(mo+1).padStart(2,"0")+"-"+String(dd).padStart(2,"0")+" "+String(h).padStart(2,"0")+":00";
  if(gran==="day") return y+"-"+String(mo+1).padStart(2,"0")+"-"+String(dd).padStart(2,"0");
  if(gran==="week"){const jan1=new Date(y,0,1);const wk=Math.ceil(((d-jan1)/864e5+jan1.getDay()+1)/7);return y+"-W"+String(wk).padStart(2,"0");}
  return y+"-"+String(mo+1).padStart(2,"0");
}
function aggLabel(k,gran){
  if(gran==="hour") return k.slice(5);
  if(gran==="day") return k.slice(5);
  if(gran==="week") return k.slice(5);
  if(gran==="month") return k.slice(2);
  return k;
}
function aggregate(gran){
  const map={};
  ALL.forEach(r=>{if(!r.t)return;const k=aggKey(new Date(r.t),gran);if(!map[k])map[k]={count:0,prompt:0,completion:0,cached:0,reasoning:0};const g=map[k];g.count++;g.prompt+=r.prompt_tokens||0;g.completion+=r.completion_tokens||0;g.cached+=r.cached_tokens||0;g.reasoning+=r.reasoning_tokens||0;});
  return Object.keys(map).sort().map(k=>({key:k,label:aggLabel(k,gran),...map[k],
    input:map[k].prompt-map[k].cached
  }));
}
function drawChart(gran){
  if(typeof Chart==="undefined"){
    var canvas=document.getElementById("trendChart");canvas.style.display="none";
    var container=canvas.parentNode;var old=document.getElementById("chartFallback");if(old)old.remove();
    var fd=aggregate(gran);
    var h='<div id="chartFallback" style="padding:8px 0;font-size:13px;color:var(--text2)">';
    h+='<table style="width:100%;border-collapse:collapse;font-size:12px">';
    h+='<tr style="background:var(--bg)"><th style="padding:6px 8px;text-align:left">时段</th><th style="padding:6px 8px;text-align:right">输入</th><th style="padding:6px 8px;text-align:right">输出</th><th style="padding:6px 8px;text-align:right">缓存命中</th><th style="padding:6px 8px;text-align:right">推理</th><th style="padding:6px 8px;text-align:right">请求数</th></tr>';
    fd.slice(-20).forEach(function(d){
      h+='<tr><td style="padding:4px 8px;border-top:1px solid var(--border)">'+d.label+'</td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.input.toLocaleString()+'</td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.completion.toLocaleString()+'</td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.cached.toLocaleString()+'</td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.reasoning.toLocaleString()+'</td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.count+'</td></tr>';
    });
    h+='</table></div>';container.insertAdjacentHTML("beforeend",h);return;
  }
  const dd=aggregate(gran);
  const ctx=document.getElementById("trendChart").getContext("2d");
  if(chart)chart.destroy();
  chart=new Chart(ctx,{type:"line",data:{labels:dd.map(d=>d.label),datasets:[
    {label:"输入",data:dd.map(d=>d.input),borderColor:"#3b82f6",backgroundColor:"rgba(59,130,246,.08)",borderWidth:2,pointRadius:3,pointHoverRadius:6,pointBackgroundColor:"#3b82f6",tension:.3,fill:true},
    {label:"输出",data:dd.map(d=>d.completion),borderColor:"#10b981",backgroundColor:"rgba(16,185,129,.08)",borderWidth:2,pointRadius:3,pointHoverRadius:6,pointBackgroundColor:"#10b981",tension:.3,fill:true},
    {label:"缓存命中",data:dd.map(d=>d.cached),borderColor:"#8b5cf6",backgroundColor:"rgba(139,92,246,.08)",borderWidth:2,pointRadius:3,pointHoverRadius:6,pointBackgroundColor:"#8b5cf6",tension:.3,fill:true},
    {label:"推理",data:dd.map(d=>d.reasoning),borderColor:"#f59e0b",backgroundColor:"rgba(245,158,11,.08)",borderWidth:2,pointRadius:3,pointHoverRadius:6,pointBackgroundColor:"#f59e0b",tension:.3,fill:true}
  ]},options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
    plugins:{legend:{position:"bottom",labels:{usePointStyle:true,padding:20,font:{size:12}}},tooltip:{backgroundColor:"rgba(255,255,255,.96)",titleColor:"#1a1a2e",bodyColor:"#1a1a2e",borderColor:"#e8ecf1",borderWidth:1,padding:12,cornerRadius:8,boxPadding:4,
      titleFont:{size:13,weight:"600"},bodyFont:{size:12},displayColors:true,usePointStyle:true,pointStyleWidth:8,
      callbacks:{title:function(ctx){return ctx[0].label;},
        label:function(ctx){return " "+ctx.dataset.label+": "+ctx.parsed.y.toLocaleString();},
        afterBody:function(ctx){var idx=ctx[0].dataIndex;return " 请求数: "+dd[idx].count;}
    }}},
    scales:{x:{grid:{display:false},ticks:{font:{size:11},color:"#9ca3af",maxRotation:0,autoSkipPadding:20}},y:{beginAtZero:true,grid:{color:"#f3f4f6"},border:{display:false},ticks:{font:{size:11},color:"#9ca3af",callback:function(v){return v>=10000?(v/10000).toFixed(0)+"万":v>=1000?(v/1000).toFixed(0)+"k":v.toLocaleString();}}}}}});
}
function setGran(g){
  curGran=g;
  document.querySelectorAll("#granTabs .tab").forEach(t=>t.classList.toggle("active",t.textContent.includes({hour:"小时",day:"天",week:"周",month:"月"}[g])));
  drawChart(g);
}
rp();
try{drawChart("hour");}catch(e){console.warn("Chart init failed:",e);}
try{renderModelCards();}catch(e){console.warn("Model cards init failed:",e);}
if(location.protocol==="file:"){
  var _el=document.getElementById("refreshState");
  if(_el){_el.innerHTML='本地快照 · <a href="http://127.0.0.1:22123/" target="_blank" style="color:var(--accent);text-decoration:none">打开实时版 ↗</a>';_el.style.color="#b45309";}
}else{
  try{setRefresh();}catch(e){console.warn("setRefresh init failed:",e);refreshStateFallback();}
}

(function(){
  var PRICING={"deepseek-v4-flash-free":{cacheIn:0.02,inNew:1,out:2},"deepseek-v4-flash":{cacheIn:0.02,inNew:1,out:2},"mimo-v2.5-free":{cacheIn:0.02,inNew:1,out:2},"mimo-v2.5":{cacheIn:0.02,inNew:1,out:2},"nemotron-3-ultra-free":{cacheIn:0.7,inNew:3.5,out:15.4},"nemotron-3-ultra":{cacheIn:0.7,inNew:3.5,out:15.4}};
  var eye=document.getElementById("costEye"),costEl=document.getElementById("ovCost");
  if(!eye||!costEl)return;
  var origText=costEl.textContent;
  function calcReal(){
    var total=0;
    ALL.forEach(function(r){
      var p=PRICING[r.model]||PRICING["deepseek-v4-flash-free"];
      var cached=r.cached_tokens||0,newIn=Math.max(0,(r.prompt_tokens||0)-cached),out=r.completion_tokens||0;
      total+=cached/1e6*p.cacheIn+newIn/1e6*p.inNew+out/1e6*p.out;
    });
    return total;
  }
  function showReal(){
    var v=calcReal();
    costEl.textContent="¥"+fmtMoney(v);
    costEl.title="按官方定价的等价费用";
    eye.style.opacity="1";
  }
  function hideReal(){
    costEl.textContent=origText;
    costEl.title="";
    eye.style.opacity=".5";
  }
  eye.addEventListener("mousedown",showReal);
  eye.addEventListener("touchstart",function(e){e.preventDefault();showReal();});
  document.addEventListener("mouseup",hideReal);
  document.addEventListener("touchend",hideReal);
})();

function setRefresh(){
  clearInterval(timer);
  failCount=0;
  const v=parseInt(document.getElementById("refreshSel").value,10);
  if(!(v>0)){document.getElementById("refreshState").textContent="自动刷新已关闭";return;}
  timer=setInterval(refreshFromServer,v*1000);
  refreshFromServer();
  document.getElementById("refreshState").textContent="每 "+v+" 秒刷新…";
}
function refreshStateFallback(){
  const el=document.getElementById("refreshState");
  if(!el)return;
  var p="http://127.0.0.1:22123";
  if(location.protocol==="file:"){
    el.innerHTML='未连接数据服务 · <a href="'+p+'/report" target="_blank" style="color:var(--accent);text-decoration:none">点这里打开实时版 ↗</a>';
    el.style.color="#b45309";
  }else{
    el.innerHTML='数据服务未响应 · <a href="'+p+'/report" target="_blank" style="color:var(--accent);text-decoration:none">点这里重试 ↗</a>';
    el.style.color="#b45309";
  }
}
async function refreshFromServer(){
  const ctrl=new AbortController();
  const timeout=setTimeout(()=>ctrl.abort(),8000);
  try{
    document.getElementById("refreshState").textContent="拉取中…";
    const resp=await fetch("/api/usage?ts="+Date.now(),{cache:"no-store",signal:ctrl.signal});
    clearTimeout(timeout);
    if(!resp.ok)throw new Error("HTTP "+resp.status);
    const data=await resp.json();
    if(!Array.isArray(data))throw new Error("bad data");
    ALL=data;
    rebuildModelFilter();
    const m=document.getElementById("modelFilter").value;
    F=ALL.slice().reverse().filter(r=>!m||r.model===m);
    CP=1;rp();
    try{drawChart(curGran);}catch(e){}
    updateSummary();
    try{renderModelCards();}catch(e){}
    failCount=0;
    document.getElementById("refreshState").textContent="已更新 "+new Date().toLocaleTimeString("zh-CN",{hour12:false})+" ("+ALL.length+" 条)";
  }catch(e){
    clearTimeout(timeout);
    const down = !!(e && e.name==="TypeError");
    if(down) failCount++;
    if(timer && failCount>=2 && SNAPSHOT_FILE.indexOf("__SNAPSHOT_FILE__")<0){
      const st=document.getElementById("refreshState");
      if(st){st.innerHTML='⚠ 服务器已离线 · <a href="'+SNAPSHOT_FILE+'" style="color:var(--accent);text-decoration:none">点这里打开本地快照 ↗</a>';st.style.color="#b45309";}
      clearInterval(timer); timer=null;
      setTimeout(function(){ try{location.href=SNAPSHOT_FILE;}catch(_){} },3000);
      return;
    }
    refreshStateFallback();
  }
}
function rebuildModelFilter(){
  const sel=document.getElementById("modelFilter");
  const cur=sel.value;
  const models={};
  ALL.forEach(r=>{if(r.model)models[r.model]=1;});
  sel.innerHTML='<option value="">全部模型</option>'+Object.keys(models).sort().map(m=>'<option value="'+m+'">'+m+'</option>').join("");
  sel.value=cur;
}
function updateSummary(){
  const a={total:0,prompt:0,completion:0,cached:0,reasoning:0,cost:0,count:0};
  ALL.forEach(r=>{a.total+=r.total_tokens||0;a.prompt+=r.prompt_tokens||0;a.completion+=r.completion_tokens||0;a.cached+=r.cached_tokens||0;a.reasoning+=r.reasoning_tokens||0;a.cost+=parseFloat(r.cost)||0;a.count++;});
  const cr=a.prompt>0?((a.cached/a.prompt)*100).toFixed(1):"0.0";
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
  set("ovTotal",a.total.toLocaleString());set("ovTotalWan",fmtWan(a.total));
  set("ovCount",a.count.toLocaleString());set("ovCost","¥"+a.cost.toFixed(4));
  set("ovCache",cr+"%");set("ovCacheBar","width:"+cr+"%");
  set("ovPromptNew",fmtWan(a.prompt-a.cached)+" 万");set("ovCompletion",fmtWan(a.completion)+" 万");
  set("ovCached",fmtWan(a.cached)+" 万");set("ovReasoning",fmtWan(a.reasoning)+" 万");set("ovCount2",a.count);
}
function renderModelCards(){
  const by={};
  ALL.forEach(r=>{const m=r.model||"unknown";if(!by[m])by[m]={count:0,prompt:0,completion:0,cached:0,reasoning:0,total:0,cost:0};const d=by[m];d.count++;d.prompt+=r.prompt_tokens||0;d.completion+=r.completion_tokens||0;d.cached+=r.cached_tokens||0;d.reasoning+=r.reasoning_tokens||0;d.total+=r.total_tokens||0;d.cost+=parseFloat(r.cost)||0;});
  const keys=Object.keys(by).sort((a,b)=>by[b].total-by[a].total);
  const grid=document.querySelector("#tab-model .model-grid");
  if(!grid)return;
  grid.innerHTML=keys.map(m=>{const d=by[m];const cr=d.prompt>0?((d.cached/d.prompt)*100).toFixed(1):"0.0";
    return '<div class="model-card"><div class="model-name">'+m+'</div><div class="model-stats"><div><span class="label">请求数</span></div><div class="val">'+d.count+'</div><div><span class="label">总 Tokens</span></div><div class="val">'+d.total.toLocaleString()+'</div><div><span class="label">输入</span></div><div class="val">'+d.prompt.toLocaleString()+'</div><div><span class="label">输出</span></div><div class="val">'+d.completion.toLocaleString()+'</div><div><span class="label">缓存命中</span></div><div class="val">'+d.cached.toLocaleString()+'</div><div><span class="label">缓存命中率</span></div><div class="val">'+cr+'%</div><div><span class="label">推理 Token</span></div><div class="val">'+d.reasoning.toLocaleString()+'</div></div></div>';
  }).join("");
}
<\/script>
</body>
</html>`;

  fs.writeFileSync(OUTPUT, html, "utf8");
  console.log(`已生成: ${path.resolve(OUTPUT)}`);
  console.log(`  请求: ${agg.count} | 总tokens: ${agg.total.toLocaleString()} | 缓存命中率: ${cacheRate}%`);
}

main();
