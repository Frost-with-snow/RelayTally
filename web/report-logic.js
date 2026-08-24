let ALL=[];const PS=20;let CP=1,F=[];
let chart=null,curGran="hour";let timer=null;

function fmtUnit(n){return n>=1e8?(n/1e8).toFixed(1)+"亿":(n/10000).toFixed(1)+"万"}
function fmtMoney(n){return n.toFixed(4).replace(/.?0+$/,"")}
function lr(r){
  const t=r.t?new Date(r.t).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"-";
  const ca=r.cached_tokens||0,re=r.reasoning_tokens||0;
  return '<tr data-model="'+r.model+'"><td>'+t+'<\/td><td><span class=model-tag>'+r.model+'<\/span><\/td><td class=num-cell>'+(r.prompt_tokens||0).toLocaleString()+(ca?'<span class=cached-sub>ca:'+ca.toLocaleString()+'<\/span>':'')+'<\/td><td class=num-cell>'+(r.completion_tokens||0).toLocaleString()+(re?'<span class=cached-sub>re:'+re.toLocaleString()+'<\/span>':'')+'<\/td><td class=num-cell>'+ca.toLocaleString()+'<\/td><td class=num-cell>'+re.toLocaleString()+'<\/td><td class=num-cell><b>'+(r.total_tokens||0).toLocaleString()+'<\/b><\/td><td class=status-ok>200<\/td><\/tr>';
}
function filterTable(){const m=document.getElementById("modelFilter").value;F=ALL.slice().reverse().filter(r=>!m||r.model===m);CP=1;rp()}
function rp(){const tp=Math.ceil(F.length/PS),s=(CP-1)*PS,p=F.slice(s,s+PS);
document.getElementById("logBody").innerHTML=p.map(lr).join("");
document.getElementById("pageInfo").textContent="共 "+F.length+" 条 | 第 "+CP+"/"+Math.max(1,tp)+" 页";
let b="";b+="<button class=page-btn onclick=goPage("+Math.max(1,CP-1)+") "+(CP<=1?"disabled":"") +">&lt;<\/button>";
for(let i=Math.max(1,CP-2);i<=Math.min(tp,CP+2);i++)b+="<button class='page-btn"+(i===CP?" active":"")+"' onclick=goPage("+i+")>"+i+"<\/button>";
b+="<button class=page-btn onclick=goPage("+Math.min(tp,CP+1)+") "+(CP>=tp?"disabled":"")+">&gt;<\/button>";
document.getElementById("pageBtns").innerHTML=b}
function goPage(p){CP=p;rp()}
function showTab(n){
  var tabs=document.getElementById("viewTabs").querySelectorAll(".tab");
  tabs.forEach(function(t,i){t.classList.toggle("active",(n==="log"&&i===0)||(n==="model"&&i===1));});
  document.getElementById("tab-log").style.display=n==="log"?"":"none";
  document.getElementById("tab-model").style.display=n==="model"?"":"none";
}

/* ---- 多粒度聚合 ---- */
function aggKey(d,gran){
  const y=d.getFullYear(),mo=d.getMonth(),dd=d.getDate(),h=d.getHours();
  if(gran==="hour") return y+"-"+String(mo+1).padStart(2,"0")+"-"+String(dd).padStart(2,"0")+" "+String(h).padStart(2,"0")+":00";
  if(gran==="day") return y+"-"+String(mo+1).padStart(2,"0")+"-"+String(dd).padStart(2,"0");
  if(gran==="week"){const jan1=new Date(y,0,1);const wk=Math.ceil(((d-jan1)/864e5+jan1.getDay()+1)/7);return y+"-W"+String(wk).padStart(2,"0");}
  /* month */ return y+"-"+String(mo+1).padStart(2,"0");
}
function aggLabel(k,gran){
  if(gran==="hour") return k.slice(5);          // "08-13 14:00"
  if(gran==="day") return k.slice(5);            // "08-13"
  if(gran==="week") return k.slice(5);           // "W32"
  if(gran==="month") return k.slice(2);          // "26-08"
  return k;
}
function aggregate(gran){
  const map={};
  ALL.forEach(r=>{if(!r.t)return;const k=aggKey(new Date(r.t),gran);if(!map[k])map[k]={count:0,prompt:0,completion:0,cached:0,reasoning:0};const g=map[k];g.count++;g.prompt+=r.prompt_tokens||0;g.completion+=r.completion_tokens||0;g.cached+=r.cached_tokens||0;g.reasoning+=r.reasoning_tokens||0;});
  return Object.keys(map).sort().map(k=>({key:k,label:aggLabel(k,gran),...map[k],
    input:map[k].prompt-map[k].cached   /* 新增输入(扣除缓存) = prompt - cached */
  }));
}
function drawChart(gran){
  if(typeof Chart==="undefined"){
    var canvas=document.getElementById("trendChart");canvas.style.display="none";
    var container=canvas.parentNode;var old=document.getElementById("chartFallback");if(old)old.remove();
    var fd=aggregate(gran);
    var h='<div id="chartFallback" style="padding:8px 0;font-size:13px;color:var(--text2)">';
    h+='<table style="width:100%;border-collapse:collapse;font-size:12px">';
    h+='<tr style="background:var(--bg)"><th style="padding:6px 8px;text-align:left">时段<\/th><th style="padding:6px 8px;text-align:right">输入<\/th><th style="padding:6px 8px;text-align:right">输出<\/th><th style="padding:6px 8px;text-align:right">缓存命中<\/th><th style="padding:6px 8px;text-align:right">推理<\/th><th style="padding:6px 8px;text-align:right">请求数<\/th><\/tr>';
    fd.slice(-20).forEach(function(d){
      h+='<tr><td style="padding:4px 8px;border-top:1px solid var(--border)">'+d.label+'<\/td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.input.toLocaleString()+'<\/td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.completion.toLocaleString()+'<\/td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.cached.toLocaleString()+'<\/td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.reasoning.toLocaleString()+'<\/td>';
      h+='<td style="padding:4px 8px;text-align:right;border-top:1px solid var(--border)">'+d.count+'<\/td><\/tr>';
    });
    h+='<\/table><\/div>';container.insertAdjacentHTML("beforeend",h);return;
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
    scales:{x:{grid:{display:false},ticks:{font:{size:11},color:"#9ca3af",maxRotation:0,autoSkipPadding:20}},y:{beginAtZero:true,grid:{color:"#f3f4f6"},border:{display:false},ticks:{font:{size:11},color:"#9ca3af",callback:function(v){return v>=1e8?(v/1e8).toFixed(0)+"亿":v>=10000?(v/10000).toFixed(0)+"万":v>=1000?(v/1000).toFixed(0)+"k":v.toLocaleString();}}}}}});
}
function setGran(g){
  curGran=g;
  document.querySelectorAll("#granTabs .tab").forEach(t=>t.classList.toggle("active",t.textContent.includes({hour:"小时",day:"天",week:"周",month:"月"}[g])));
  drawChart(g);
}
/* ---- 初始化：rp() 先执行确保表格功能，Chart.js 已内联可直接使用 ---- */
rp();
try{drawChart("hour");}catch(e){console.warn("Chart init failed:",e);}
try{renderModelCards();}catch(e){console.warn("Model cards init failed:",e);}
try{setRefresh();}catch(e){console.warn("setRefresh init failed:",e);refreshStateFallback();}

/* ---- 小眼睛：按住显示按官方定价的等价费用 ---- */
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

/* ---- 自动刷新：定时从中转 /api/usage 拉取最新数据重渲染（服务模式） ---- */
function setRefresh(){
  clearInterval(timer);
  
  const v=parseInt(document.getElementById("refreshSel").value,10);
  if(!(v>0)){document.getElementById("refreshState").textContent="自动刷新已关闭";return;}
  timer=setInterval(refreshFromServer,v*1000);
  refreshFromServer();
  document.getElementById("refreshState").textContent="每 "+v+" 秒刷新…";
}
function refreshStateFallback(){
  const el=document.getElementById("refreshState");
  if(!el)return;
  el.textContent="数据服务未响应 · 将自动重试";
  el.style.color="#b45309";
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
    
    document.getElementById("refreshState").textContent="已更新 "+new Date().toLocaleTimeString("zh-CN",{hour12:false})+" ("+ALL.length+" 条)";
  }catch(e){
    clearTimeout(timeout);
    refreshStateFallback();
  }
}
function rebuildModelFilter(){
  const sel=document.getElementById("modelFilter");
  const cur=sel.value;
  const models={};
  ALL.forEach(r=>{if(r.model)models[r.model]=1;});
  sel.innerHTML='<option value="">全部模型<\/option>'+Object.keys(models).sort().map(m=>'<option value="'+m+'">'+m+'<\/option>').join("");
  sel.value=cur;
}
function updateSummary(){
  const a={total:0,prompt:0,completion:0,cached:0,reasoning:0,cost:0,count:0};
  ALL.forEach(r=>{a.total+=r.total_tokens||0;a.prompt+=r.prompt_tokens||0;a.completion+=r.completion_tokens||0;a.cached+=r.cached_tokens||0;a.reasoning+=r.reasoning_tokens||0;a.cost+=parseFloat(r.cost)||0;a.count++;});
  const cr=a.prompt>0?((a.cached/a.prompt)*100).toFixed(1):"0.0";
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
  set("ovTotal",a.total.toLocaleString());set("ovTotalWan",fmtUnit(a.total));
  set("ovCount",a.count.toLocaleString());set("ovCost","¥"+a.cost.toFixed(4));
  set("ovCache",cr+"%");set("ovCacheBar","width:"+cr+"%");
  set("ovPromptNew",fmtUnit(a.prompt-a.cached));set("ovCompletion",fmtUnit(a.completion));
  set("ovCached",fmtUnit(a.cached));set("ovReasoning",fmtUnit(a.reasoning));set("ovCount2",a.count);
}
function renderModelCards(){
  const by={};
  ALL.forEach(r=>{const m=r.model||"unknown";if(!by[m])by[m]={count:0,prompt:0,completion:0,cached:0,reasoning:0,total:0,cost:0};const d=by[m];d.count++;d.prompt+=r.prompt_tokens||0;d.completion+=r.completion_tokens||0;d.cached+=r.cached_tokens||0;d.reasoning+=r.reasoning_tokens||0;d.total+=r.total_tokens||0;d.cost+=parseFloat(r.cost)||0;});
  const keys=Object.keys(by).sort((a,b)=>by[b].total-by[a].total);
  const grid=document.querySelector("#tab-model .model-grid");
  if(!grid)return;
  grid.innerHTML=keys.map(m=>{const d=by[m];const cr=d.prompt>0?((d.cached/d.prompt)*100).toFixed(1):"0.0";
    return '<div class="model-card"><div class="model-name">'+m+'<\/div><div class="model-stats"><div><span class="label">请求数<\/span><\/div><div class="val">'+d.count+'<\/div><div><span class="label">总 Tokens<\/span><\/div><div class="val">'+d.total.toLocaleString()+'<\/div><div><span class="label">输入<\/span><\/div><div class="val">'+d.prompt.toLocaleString()+'<\/div><div><span class="label">输出<\/span><\/div><div class="val">'+d.completion.toLocaleString()+'<\/div><div><span class="label">缓存命中<\/span><\/div><div class="val">'+d.cached.toLocaleString()+'<\/div><div><span class="label">缓存命中率<\/span><\/div><div class="val">'+cr+'%<\/div><div><span class="label">推理 Token<\/span><\/div><div class="val">'+d.reasoning.toLocaleString()+'<\/div><\/div><\/div>';
  }).join("");
}
