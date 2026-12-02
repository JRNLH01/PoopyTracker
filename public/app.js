const $ = (s) => document.querySelector(s);
let csrfToken = "", currentUser = null, mode = "login", period = "week", leaderPeriod = "week", editingId = null;
let range = { from: new Date(Date.now()-7*86400000), to: new Date() };
const iso = d => d.toISOString();
const localInput = d => { const x=new Date(d.getTime()-d.getTimezoneOffset()*60000); return x.toISOString().slice(0,16); };
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url, options={}) {
  const headers = {...(options.headers||{})};
  if (options.body) headers["Content-Type"]="application/json";
  if (options.method && options.method!=="GET") headers["X-CSRF-Token"]=csrfToken;
  const r=await fetch(url,{...options,headers,credentials:"same-origin"});
  const data=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error||"Something went wrong.");
  return data;
}
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2400)}
async function init(){
  const s=await fetch("/api/session").then(r=>r.json()); csrfToken=s.csrfToken; currentUser=s.user;
  updateAccount(); if(currentUser){await refresh();} else {renderLoggedOut();}
  await loadLeaderboard();
}
function updateAccount(){
  $("#userLabel").textContent=currentUser?`Hi, ${currentUser.username}`:"";
  $("#logoutBtn").classList.toggle("hidden",!currentUser);
  $("#loginNav").classList.toggle("hidden",!!currentUser);
}
function renderLoggedOut(){
  $("#totalStat").textContent="—";$("#difficultyStat").textContent="—";$("#wateryStat").textContent="—";$("#formedStat").textContent="—";
  $("#logsList").innerHTML='<div class="empty-state">Sign in to start building your history.</div>';
  $("#entryCount").textContent="Private to your account";
  $("#leaderRows").innerHTML='<div class="empty-state">Sign in to view the leaderboard.</div>';
}
function openAuth(m="login"){mode=m;$("#authPanel").classList.remove("hidden");$("#authTitle").textContent=m==="login"?"Welcome back":"Create your account";$("#authSubmit").textContent=m==="login"?"Sign in":"Create account";document.querySelectorAll(".auth-tabs button").forEach(b=>b.classList.toggle("active",b.dataset.mode===m));$("#authError").textContent="";$("#authPanel").scrollIntoView({behavior:"smooth",block:"center"});}
async function refresh(){
  if(!currentUser)return;
  const [stats,logs]=await Promise.all([
    api(`/api/stats?from=${encodeURIComponent(iso(range.from))}&to=${encodeURIComponent(iso(range.to))}`),
    api(`/api/logs?from=${encodeURIComponent(iso(range.from))}&to=${encodeURIComponent(iso(range.to))}`)
  ]);
  const s=stats.stats;$("#totalStat").textContent=s.total;$("#difficultyStat").textContent=s.avg_difficulty??"—";$("#wateryStat").textContent=s.watery;$("#formedStat").textContent=s.formed;
  $("#periodLabel").textContent=`${logs.logs.length===1?"One entry":"Entries"} in selected period`;
  $("#entryCount").textContent=`${logs.logs.length} ${logs.logs.length===1?"entry":"entries"}`;
  $("#logsList").innerHTML=logs.logs.length?logs.logs.map(l=>{
    const date=new Date(l.logged_at);const details=[l.consistency,l.duration,l.difficulty?`Difficulty ${l.difficulty}/10`:null].filter(Boolean).join(" · ");
    return `<div class="log-row"><div><div class="log-date">${date.toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"})} · ${date.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}</div><div class="log-meta">${esc(details||"No optional details")}</div></div><span class="log-count">${l.notes?esc(l.notes):""}</span><button class="edit-btn" data-edit="${l.id}">Edit</button></div>`;
  }).join(""):'<div class="empty-state">No entries in this period yet. Log your first one.</div>';
  document.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editLog(logs.logs.find(l=>String(l.id)===b.dataset.edit))));
}
async function loadLeaderboard(){
  if(!currentUser)return;
  try{const data=await api(`/api/leaderboard?period=${leaderPeriod}`);
    $("#leaderRows").innerHTML=data.entries.length?data.entries.map((e,i)=>`<div class="leader-row"><span class="rank ${i<3?"top":""}">${String(i+1).padStart(2,"0")}</span><span class="leader-name">${esc(e.username)}${e.username===currentUser.username?" (you)":""}</span><span class="leader-score">${e.total} <small>logs</small></span></div>`).join(""):'<div class="empty-state">No entries yet. Be the first regular.</div>';
  }catch(e){$("#leaderRows").innerHTML=`<div class="empty-state">${esc(e.message)}</div>`}
}
function setPeriod(p){
  period=p;document.querySelectorAll("#periods button").forEach(b=>b.classList.toggle("active",b.dataset.period===p));
  $("#customDates").classList.toggle("hidden",p!=="custom");
  if(p==="custom")return;
  const now=new Date(), days=p==="day"?1:p==="week"?7:p==="month"?30:p==="six"?183:365;
  range={from:p==="day"?new Date(now.getFullYear(),now.getMonth(),now.getDate()):new Date(now.getTime()-days*86400000),to:now};
  $("#periodLabel").textContent=p==="day"?"Today":p==="week"?"In the last 7 days":p==="month"?"In the last 30 days":p==="six"?"In the last 6 months":"In the last year";
  if(currentUser)refresh();
}
function showLog(log){
  editingId=log?log.id:null;$("#dialogTitle").textContent=log?"Edit entry":"Log a poop";
  const f=$("#logForm");f.reset();$("#loggedAt").value=log?localInput(new Date(log.logged_at)):localInput(new Date());
  $("#difficultyInput").value=log?.difficulty??1;$("#difficultyValue").textContent=log?.difficulty?`${log.difficulty} / 10`:"Skip";
  f.elements.duration.value=log?.duration||"";f.elements.consistency.value=log?.consistency||"";f.elements.notes.value=log?.notes||"";
  $("#deleteLog").classList.toggle("hidden",!log);$("#logError").textContent="";$("#logDialog").showModal();
}
function editLog(log){showLog(log)}
$("#difficultyInput").addEventListener("input",e=>$("#difficultyValue").textContent=`${e.target.value} / 10`);
$("#heroLog").addEventListener("click",()=>currentUser?showLog():openAuth("login"));
$("#addLog").addEventListener("click",()=>currentUser?showLog():openAuth("login"));
$("#loginNav").addEventListener("click",()=>openAuth("login"));
$("#closeAuth").addEventListener("click",()=>$("#authPanel").classList.add("hidden"));
document.querySelectorAll(".auth-tabs button").forEach(b=>b.addEventListener("click",()=>openAuth(b.dataset.mode)));
$("#authForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=new FormData(e.target);
  try{const data=await api(`/api/auth/${mode}`,{method:"POST",body:JSON.stringify({username:f.get("username"),password:f.get("password")})});
    currentUser=data.user;csrfToken=data.csrfToken;updateAccount();$("#authPanel").classList.add("hidden");await refresh();await loadLeaderboard();toast(mode==="login"?"Welcome back":"Account created");
  }catch(err){$("#authError").textContent=err.message}
});
$("#logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST",body:"{}"});currentUser=null;updateAccount();renderLoggedOut();toast("Signed out");}catch(e){toast(e.message)}});
$("#closeDialog").addEventListener("click",()=>$("#logDialog").close());
$("#cancelLog").addEventListener("click",()=>$("#logDialog").close());
$("#logForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=new FormData(e.target);
  const body={loggedAt:new Date(f.get("loggedAt")).toISOString(),difficulty:f.get("difficulty"),duration:f.get("duration"),consistency:f.get("consistency"),notes:f.get("notes")};
  try{await api(editingId?`/api/logs/${editingId}`:"/api/logs",{method:editingId?"PATCH":"POST",body:JSON.stringify(body)});
    $("#logDialog").close();await refresh();await loadLeaderboard();toast(editingId?"Entry updated":"Entry saved");
  }catch(err){$("#logError").textContent=err.message}
});
$("#deleteLog").addEventListener("click",async()=>{if(!editingId||!confirm("Delete this entry permanently?"))return;try{await api(`/api/logs/${editingId}`,{method:"DELETE"});$("#logDialog").close();await refresh();await loadLeaderboard();toast("Entry deleted")}catch(e){$("#logError").textContent=e.message}});
document.querySelectorAll("#periods button").forEach(b=>b.addEventListener("click",()=>setPeriod(b.dataset.period)));
$("#applyDates").addEventListener("click",()=>{const a=$("#fromDate").value,b=$("#toDate").value;if(!a||!b||a>b){toast("Choose a valid date range");return}range={from:new Date(a+"T00:00:00"),to:new Date(b+"T23:59:59")};if(currentUser)refresh()});
document.querySelectorAll("#leaderTabs button").forEach(b=>b.addEventListener("click",()=>{leaderPeriod=b.dataset.period;document.querySelectorAll("#leaderTabs button").forEach(x=>x.classList.toggle("active",x===b));loadLeaderboard()}));
init().catch(e=>toast(e.message));
