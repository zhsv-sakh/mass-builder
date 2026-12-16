/* ============================================================
   app.js — вся логика приложения
   ============================================================
   Зависит от data.js (MEALS, VITAMINS, BASE_FOODS, GOALS).
   Подключается ПОСЛЕ data.js.
   v7.9: добавлен режим тренера + синхронизация GitHub
   ============================================================ */

const LS_KEY = 'massBuilderV6';
const LS_LAST_BACKUP = 'massBuilderV6_lastBackup';
const LS_AUTO = 'massBuilderV6_autobackup';
const LS_BEFORE_IMPORT = 'massBuilderV6_before_import';
const ONBOARD_KEY = 'massBuilderV7_onboarded';
const STATE_VERSION = '8.9';

const LS_SYNC = 'massBuilderV6_sync';
const LS_CLIENTS = 'massBuilderV6_clients';
const LS_TRAINER_TOKEN = 'massBuilderV6_trainerToken';
const LS_TRAINER_MODE = 'massBuilderV6_trainerMode';
const LS_ACTIVE_CLIENT = 'massBuilderV6_activeClient';

const MONTHS_SHORT = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
const MONTHS_FULL  = ['Январь','Февраль','Март','Апрель','Май','Июнь',
                      'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const WEEKDAYS_SHORT = ['вс','пн','вт','ср','чт','пт','сб'];

/* ============================================================
   STATE
   ============================================================ */
let state = {
  _v: STATE_VERSION,
  meals:{}, extras:{}, water:{}, vitamins:{}, weights:{}, modes:{},
  profile:{ name:'Виталик', height:180, target:75, weight:67.5, startWeight:67.5, goal:'gain', theme:'dark', shift:0 },
  customFoods:[]
};

let activeDate = null;
let stripAnchor = null;
let calYear, calMonth;
let chartScale = (()=>{ try{ return Number(localStorage.getItem('massBuilderV6_chartScale') ?? 28); }catch(e){ return 28; } })();
let editingExtra = null;
let portionFood = null;
let portionMealId = null;
let currentMealId = null;
let monthPickerOpen = false;
let obIdx = 0;

let saveTimer = null;
function scheduleSave(){
  if(saveTimer) return;
  saveTimer = setTimeout(()=>{ saveTimer=null; writeLS(); }, 300);
}
function saveStateImmediate(){
  if(isReadOnly()) return;
  if(saveTimer){ clearTimeout(saveTimer); saveTimer=null; }
  writeLS();
}
function writeLS(){
  try{ localStorage.setItem(LS_KEY, JSON.stringify(state)); }catch(e){console.error('Storage save failed',e);toast('Не удалось сохранить данные на устройстве. Сделайте резервную копию.');return;}
  scheduleSync();
}
function saveState(){ scheduleSave(); }

/* ============================================================
   TRAINER MODE
   ============================================================ */
let trainerMode = false;
let clients = [];
let activeClient = null;
let trainerData = null;
let trainerRequest=0;

function loadTrainerSettings(){
  try{
    trainerMode = localStorage.getItem(LS_TRAINER_MODE) === '1';
    clients = JSON.parse(localStorage.getItem(LS_CLIENTS) || '[]');
    activeClient = JSON.parse(localStorage.getItem(LS_ACTIVE_CLIENT) || 'null');
  }catch(e){ trainerMode=false; clients=[]; activeClient=null; }
}
function saveTrainerSettings(){
  try{
    localStorage.setItem(LS_TRAINER_MODE, trainerMode?'1':'0');
    localStorage.setItem(LS_CLIENTS, JSON.stringify(clients));
    localStorage.setItem(LS_ACTIVE_CLIENT, JSON.stringify(activeClient));
  }catch(e){}
}
function getTrainerToken(){
  try{ return localStorage.getItem(LS_TRAINER_TOKEN) || ''; }catch(e){ return ''; }
}
function setTrainerToken(t){
  try{ localStorage.setItem(LS_TRAINER_TOKEN, t||''); }catch(e){}
}
function getActiveState(){
  return (trainerMode && activeClient && trainerData) ? trainerData : state;
}
function isReadOnly(){
  return !!(trainerMode && activeClient && trainerData);
}

async function loadClientData(client){
  const token = getTrainerToken();
  if(!token) throw new Error('Нет токена тренера');
  const url = `https://api.github.com/repos/${client.owner}/${client.repo}/contents/${client.file}?ref=main`;
  const r = await fetch(url, {
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json'
    }
  });
  if(!r.ok) throw new Error('GET ' + r.status);
  const j = await r.json();
  const txt = b64decode(j.content);
  return JSON.parse(txt);
}

async function enterTrainerMode(client){
  if(!client) return;
  const request=++trainerRequest;
  try{
    const data=await loadClientData(client);
    if(request!==trainerRequest||!trainerMode||!clients.some(c=>c.owner===client.owner&&c.repo===client.repo&&c.file===client.file))return;
    if(!data||typeof data!=='object'||!data.profile||!data.meals||!data.weights)throw new Error('Неверный формат дневника');
    activeClient=client;trainerData=data;
    saveTrainerSettings();
    applyTrainerView();
    toast('Данные: ' + client.name);
  }catch(e){
    if(request!==trainerRequest)return;
    applyTrainerView();
    console.warn('load client fail', e);
    toast('Не удалось загрузить: ' + e.message);
  }
}
function exitTrainerMode(){
  trainerRequest++;
  trainerData = null;
  activeClient = null;
  saveTrainerSettings();
  applyTrainerView();
  toast('Свои данные');
}
function applyTrainerView(){
  const banner = document.getElementById('trainerBanner');
  const picker = document.getElementById('clientPicker');
  const inTrainer = trainerMode && activeClient && trainerData;
  if(banner){
    banner.classList.toggle('hidden', !inTrainer);
    if(inTrainer) document.getElementById('trainerClient').textContent = activeClient.name;
  }
  if(picker){
    picker.classList.toggle('hidden', !(trainerMode && clients.length));
    picker.innerHTML = '<option value="">— свои —</option>' +
      clients.map(c=>`<option value="${safeText(c.owner+'/'+c.repo+'/'+c.file)}" ${activeClient && activeClient.owner===c.owner && activeClient.repo===c.repo && activeClient.file===c.file ? 'selected':''}>${safeText(c.name)}</option>`).join('');
  }
  // Если шторка настроек открыта — перерисовать её
  const menu = document.getElementById('menuOverlay');
  if(menu && menu.classList.contains('on')){
    openMenu();
  }
  renderAll();
}

function renderClientsList(boxId){
  const box = document.getElementById(boxId || 'clientsList');
  if(!box) return;
  if(!clients.length){ box.innerHTML = '<div class="empty">Клиентов нет</div>'; return; }
  box.innerHTML = clients.map((c,i)=>`
    <div class="profrow" style="padding:8px 0">
      <span><b>${safeText(c.name)}</b><br><small style="color:var(--muted);font-size:11px">${safeText(c.owner+'/'+c.repo+'/'+c.file)}</small></span>
      <button class="iconbtn" style="width:34px;height:34px;font-size:14px" data-del-client="${i}">✕</button>
    </div>`).join('');
  box.querySelectorAll('[data-del-client]').forEach(btn=>{
    btn.onclick = ()=>{
      const i = +btn.dataset.delClient;
      trainerRequest++;
      if(activeClient && activeClient.owner===clients[i].owner && activeClient.repo===clients[i].repo && activeClient.file === clients[i].file){ activeClient=null; trainerData=null; trainerRequest++; }
      clients.splice(i,1);
      saveTrainerSettings();
      renderClientsList('clientsList');
      applyTrainerView();
    };
  });
}

/* ============================================================
   GITHUB SYNC (свой дневник)
   ============================================================ */
let syncTimer = null;
let syncInProgress = false;

function getSyncCfg(){
  try{ return JSON.parse(localStorage.getItem(LS_SYNC) || 'null') || {}; }catch(e){ return {}; }
}
function setSyncCfg(cfg){
  try{ localStorage.setItem(LS_SYNC, JSON.stringify(cfg)); }catch(e){}
}
function syncConfigured(){
  const c = getSyncCfg();
  return !!(c.owner && c.repo && c.file && c.token);
}
function syncApiUrl(cfg){
  return `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.file}`;
}
function b64encode(str){
  return btoa(unescape(encodeURIComponent(str)));
}
function b64decode(b64){
  return decodeURIComponent(escape(atob(b64.replace(/\n/g,''))));
}

async function ghGetFile(cfg){
  const r = await fetch(syncApiUrl(cfg) + '?ref=main', {
    headers: {
      'Authorization': 'Bearer ' + cfg.token,
      'Accept': 'application/vnd.github+json'
    }
  });
  if(r.status === 404) return { sha:null, content:null };
  if(!r.ok) throw new Error('GET ' + r.status);
  const j = await r.json();
  return { sha: j.sha, content: j.content ? b64decode(j.content) : null };
}

async function ghPutFile(cfg, contentStr, sha){
  const body = {
    message: 'sync ' + new Date().toISOString(),
    content: b64encode(contentStr),
    branch: 'main'
  };
  if(sha) body.sha = sha;
  const r = await fetch(syncApiUrl(cfg), {
    method: 'PUT',
    headers: {
      'Authorization': 'Bearer ' + cfg.token,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  if(!r.ok){
    const t = await r.text();
    throw new Error('PUT ' + r.status + ' ' + t.slice(0,200));
  }
  const j = await r.json();
  return j.content.sha;
}

function syncErrorText(e){
  const m = (e && e.message) || '';
  if(m.includes('401')) return 'Токен недействителен (401). Проверь токен в настройках.';
  if(m.includes('404')) return 'Репозиторий или файл не найден (404).';
  if(m.includes('403')) return 'Нет прав на запись (403). Проверь scope токена.';
  if(m.includes('422')) return 'Файл слишком большой или устаревший SHA (422). Попробуй ещё раз.';
  return 'Ошибка: ' + m;
}

async function syncNow(silent){
  if(isReadOnly()) return;
  if(syncInProgress) return;
  const cfg = getSyncCfg();
  if(!cfg.owner || !cfg.repo || !cfg.file || !cfg.token){
    if(!silent) toast('Синхронизация не настроена');
    return;
  }
  syncInProgress = true;
  updateSyncInfo('Синхронизация...');
  try{
    const cur = await ghGetFile(cfg);
    const payload=JSON.stringify(state);
    if(cur.sha && cur.sha!==cfg.lastSha && cur.content!==payload){try{localStorage.setItem('massBuilder89_conflict',JSON.stringify({owner:cfg.owner,repo:cfg.repo,file:cfg.file,sha:cur.sha,content:cur.content}));}catch{}throw new Error('Конфликт синхронизации: удалённый дневник отличается. Скачайте обе копии в настройках.');}
    const nowCfg=getSyncCfg();if(['owner','repo','file','token'].some(k=>nowCfg[k]!==cfg[k])||isReadOnly())throw new Error('Настройки изменились, повторите синхронизацию');
    const newSha = cur.content===payload?cur.sha:await ghPutFile(cfg,payload,cur.sha);
    cfg.lastSha = newSha;
    cfg.lastSync = new Date().toISOString();
    setSyncCfg(cfg);
    updateSyncInfo(null);
    if(!silent) toast('Синхронизировано ✓');
  }catch(e){
    console.warn('sync fail', e);
    const msg = syncErrorText(e);
    updateSyncInfo(msg);
    if(!silent) toast(msg);
  }finally{
    syncInProgress = false;
  }
}

function scheduleSync(){
  if(!syncConfigured()) return;
  if(isReadOnly()) return;
  if(syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(()=>{ syncTimer=null; syncNow(true); }, 10000);
}

function updateSyncInfo(errMsg){
  const info = document.getElementById('syncInfo');
  if(!info) return;
  if(errMsg){ info.textContent = errMsg; info.className = 'backupinfo warn'; return; }
  const cfg = getSyncCfg();
  if(!cfg.owner || !cfg.repo || !cfg.file || !cfg.token){
    info.textContent = 'Синхронизация не настроена';
    info.className = 'backupinfo warn';
    return;
  }
  if(!cfg.lastSync){
    info.textContent = 'Настроено, но ещё не отправлялось';
    info.className = 'backupinfo';
    return;
  }
  const d = new Date(cfg.lastSync);
  const diff = Math.floor((Date.now() - d.getTime())/1000);
  let txt;
  if(diff < 60) txt = 'только что';
  else if(diff < 3600) txt = Math.floor(diff/60) + ' мин назад';
  else if(diff < 86400) txt = Math.floor(diff/3600) + ' ч назад';
  else txt = Math.floor(diff/86400) + ' дн назад';
  info.textContent = 'Последняя синхронизация: ' + txt;
  info.className = 'backupinfo';
}

/* ============================================================
   ДАТЫ
   ============================================================ */
function pad2(n){ return String(n).padStart(2,'0'); }
function fmtDateShort(iso){
  const [y,m,d] = iso.split('-');
  return d + '.' + m + '.' + y;
}
function dateKey(d){
  const dt = d || new Date();
  return dt.getFullYear()+'-'+pad2(dt.getMonth()+1)+'-'+pad2(dt.getDate());
}
function todayKey(){ return dateKey(new Date()); }
function currentKey(){ return activeDate || todayKey(); }
function parseKey(k){
  const [y,m,d] = k.split('-').map(Number);
  return new Date(y, m-1, d);
}
function addDays(k, n){
  const d = parseKey(k); d.setDate(d.getDate()+n);
  return dateKey(d);
}
function isSaturday(key){ return parseKey(key).getDay() === 6; }
function fmtDateRu(iso){
  const d = parseKey(iso);
  const mn = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  return d.getDate() + ' ' + mn[d.getMonth()];
}

/* ============================================================
   ЗАГРУЗКА / МИГРАЦИЯ
   ============================================================ */
function cleanEmptyDays(){
  let changed = false;

  // meals
  Object.keys(state.meals).forEach(date => {
    const day = state.meals[date];
    if(!day) return;
    Object.keys(day).forEach(mealId => {
      const md = day[mealId];
      if(!md){ delete day[mealId]; changed = true; return; }
      let hasAny = false;
      for(const vId in md){
        if(vId === '_activeVariant') continue;
        const checks = md[vId];
        if(checks && Object.keys(checks).some(k => checks[k])){ hasAny = true; break; }
      }
      const variantChanged = md._activeVariant && md._activeVariant !== 'v1';
      if(!hasAny && !variantChanged){
        delete day[mealId];
        changed = true;
      }
    });
    if(!Object.keys(day).length){ delete state.meals[date]; changed = true; }
  });

  // extras
  Object.keys(state.extras).forEach(date => {
    const day = state.extras[date];
    if(!day) return;
    Object.keys(day).forEach(mealId => {
      if(!(day[mealId]||[]).length){ delete day[mealId]; changed = true; }
    });
    if(!Object.keys(day).length){ delete state.extras[date]; changed = true; }
  });

  // water
  Object.keys(state.water).forEach(date => {
    const day = state.water[date];
    if(!day) return;
    Object.keys(day).forEach(mealId => {
      if(!(day[mealId] > 0)){ delete day[mealId]; changed = true; }
    });
    if(!Object.keys(day).length){ delete state.water[date]; changed = true; }
  });

  // vitamins
  Object.keys(state.vitamins).forEach(date => {
    const v = state.vitamins[date];
    if(!v || !Object.values(v).some(Boolean)){ delete state.vitamins[date]; changed = true; }
  });

  return changed;
}

function loadState(){
  try{
    const raw = localStorage.getItem(LS_KEY);
    if(raw){
      const p = JSON.parse(raw);
      state = Object.assign(state, p);
      state.profile = Object.assign({name:'Виталик',height:180,target:75,weight:67.5,startWeight:67.5,goal:'gain',theme:'dark',shift:0}, p.profile||{});
      state.customFoods = p.customFoods || [];
      state._v = STATE_VERSION;
      const migrated = migrateWater();
      const cleaned = cleanEmptyDays();
      if(migrated || cleaned) saveStateImmediate();
    }
  }catch(e){ console.warn('load fail', e); }
}
function migrateWater(){
  if(!state.water) { state.water = {}; return false; }
  let changed = false;
  Object.keys(state.water).forEach(date => {
    const dayW = state.water[date];
    if(!dayW || typeof dayW !== 'object') return;
    Object.keys(dayW).forEach(mealId => {
      const v = dayW[mealId];
      if(typeof v === 'number' && !isNaN(v)) return;
      const meal = meals88().find(m => m.id === mealId);
      if(v === true){ dayW[mealId] = meal ? meal.water : 0; changed = true; }
      else if(typeof v === 'string' && !isNaN(+v)){ dayW[mealId] = Math.max(0, Math.round(+v)); changed = true; }
      else { dayW[mealId] = 0; changed = true; }
    });
  });
  return changed;
}

/* ============================================================
   ХЕЛПЕРЫ
   ============================================================ */
function getMealData(date, mealId){
  const S = getActiveState();
  const meal = meals88().find(x=>x.id===mealId);
  // читаем без записи в state
  if(!S.meals[date] || !S.meals[date][mealId]){
    const temp = { _activeVariant:'v1', v1:{}, v2:{}, v3:{} };
    meal.variants.forEach(v=>{ temp[v.id] = {}; });
    return temp;
  }
  const m = S.meals[date][mealId];
  meal.variants.forEach(v=>{ if(!m[v.id]) m[v.id]={}; });
  if(!m._activeVariant) m._activeVariant='v1';
  return m;
}
function ensureMealData(date, mealId){
  const S = getActiveState();
  const meal = meals88().find(x=>x.id===mealId);
  if(!S.meals[date]) S.meals[date] = {};
  if(!S.meals[date][mealId]){
    S.meals[date][mealId] = { _activeVariant:'v1', v1:{}, v2:{}, v3:{} };
  }
  const m = S.meals[date][mealId];
  meal.variants.forEach(v=>{ if(!m[v.id]) m[v.id]={}; });
  if(!m._activeVariant) m._activeVariant='v1';
  return m;
}
function getWater(date, mealId){
  const S = getActiveState();
  const day = S.water[date];
  if(!day) return 0;
  const v = day[mealId];
  return typeof v === 'number' && !isNaN(v) ? v : 0;
}
function setWater(date, mealId, val){
  if(isReadOnly()) return;
  const S = getActiveState();
  if(!S.water[date]) S.water[date]={};
  S.water[date][mealId] = Math.max(0, Math.round(val || 0));
  saveState();
}
function getExtras(date, mealId){
  const S = getActiveState();
  const day = S.extras[date];
  if(!day) return [];
  return day[mealId] || [];
}
function getVitamins(date){
  const S = getActiveState();
  return S.vitamins[date] || { d3:false, omega:false, multi:false, magnesium:false, zinc:false, creatine:false };
}
function ensureVitamins(date){
  const S = getActiveState();
  if(!S.vitamins[date]){
    S.vitamins[date] = { d3:false, omega:false, multi:false, magnesium:false, zinc:false, creatine:false };
  }
  return S.vitamins[date];
}
function getMode(date){
  const S = getActiveState();
  return S.modes[date] || 'rest';
}
function setMode(date, mode){
  if(isReadOnly()) return;
  const S = getActiveState();
  S.modes[date]=mode; saveState();
}

function sumMeal(meal, variant, checked, extras, waterMl){
  let k=0,p=0,f=0,c=0;
  const v = meal.variants.find(x=>x.id===variant);
  if(v) v.items.forEach(it=>{ if(checked[it.id]){ k+=it.k; p+=it.p; f+=it.f; c+=it.c; } });
  (extras||[]).forEach(e=>{ k+=e.kcal||0; p+=e.protein||0; f+=e.fat||0; c+=e.carbs||0; });
  return {k,p,f,c,w: waterMl||0};
}
function sumDay(date){
  let total = {k:0,p:0,f:0,c:0,w:0};
  meals88().forEach(m=>{
    const md = getMealData(date, m.id);
    const v = md._activeVariant;
    const checked = md[v] || {};
    const ex = getExtras(date, m.id);
    const w = getWater(date, m.id);
    const s = sumMeal(m, v, checked, ex, w);
    total.k+=s.k; total.p+=s.p; total.f+=s.f; total.c+=s.c; total.w+=s.w;
  });
  return total;
}
function targets(date){
  const S = getActiveState();
  const goal = S.profile.goal || 'gain';
  const g = GOALS[goal] || GOALS.gain;
  if(goal === "gain") {const history=(S.normHistory89||[]).filter(x=>x.date<=(date||currentKey())).sort((a,b)=>a.date.localeCompare(b.date));return history.length?nutritionTargets({profile:{nutrition:history.at(-1).norm}}):nutritionTargets(S);}
  const mode = getMode(date || currentKey());
  const train = mode==='train';
  return {
    k: train?g.kTrain:g.kRest,
    p: train?g.pTrain:g.pRest,
    f: train?g.fTrain:g.fRest,
    c: Math.max(0, Math.round(((train?g.kTrain:g.kRest)-4*(train?g.pTrain:g.pRest)-9*(train?g.fTrain:g.fRest))/4)),
    w: g.w
  };
}
function pct(v, max){ return Math.max(0, Math.min(100, Math.round(v/max*100))); }
function goalColor(v, max){
  const p = pct(v, max);
  // опорные точки: [процент, R, G, B]
  const stops = [
    [  0, 239,  48,  62], // красный
    [ 60, 242,  65,  70], // оранжевый
    [ 80, 246, 145,  52], // жёлтый
    [ 90, 143, 227, 107], // салатовый
    [100,  53, 199,  89]  // зелёный
  ];
  if(p <= stops[0][0]) return `rgb(${stops[0][1]},${stops[0][2]},${stops[0][3]})`;
  if(p >= stops[stops.length-1][0]) return `rgb(${stops[stops.length-1][1]},${stops[stops.length-1][2]},${stops[stops.length-1][3]})`;
  for(let i=1;i<stops.length;i++){
    const [p0,r0,g0,b0] = stops[i-1];
    const [p1,r1,g1,b1] = stops[i];
    if(p <= p1){
      const t = (p - p0) / (p1 - p0);
      const r = Math.round(r0 + (r1-r0)*t);
      const g = Math.round(g0 + (g1-g0)*t);
      const b = Math.round(b0 + (b1-b0)*t);
      return `rgb(${r},${g},${b})`;
    }
  }
  return '#ff453a';
}
function barColor(p){
  if(p>=100) return 'linear-gradient(90deg,#35c759,#8fe36b)';
  if(p>=70) return 'linear-gradient(90deg,#ffcc00,#35c759)';
  if(p>=40) return 'linear-gradient(90deg,#ff8a3d,#ffcc00)';
  return 'linear-gradient(90deg,#ff453a,#ff8a3d)';
}
function fmt(n){ return Math.round(n); }
function toast(msg){
  const t=document.getElementById('toast');
  t.textContent=msg; t.classList.add('on');
  clearTimeout(t._t); t._t=setTimeout(()=>t.classList.remove('on'),1500);
}
function vibrate(ms){ if(prefGet('mb85haptic',true)&&navigator.vibrate) try{ navigator.vibrate(ms||8); }catch(_){} }
function mealTime(meal){
  const S = getActiveState();
  const shift = S.profile.shift || 0;
  const [h,m] = meal.time.split(':').map(Number);
  let total = h*60 + m + shift;
  const nextDay = total >= 1440;
  total = ((total % 1440) + 1440) % 1440;
  const hh = Math.floor(total/60), mm = total%60;
  return pad2(hh)+':'+pad2(mm) + (nextDay ? ' (+1)' : '');
}
function latestWeight(){
  const S = getActiveState();
  const keys = Object.keys(S.weights).sort();
  return keys.length ? S.weights[keys[keys.length-1]] : (S.profile.weight || 67.5);
}

function gainStats(){
  const S = getActiveState();
  const p = S.profile || {};
  const cur = latestWeight();
  const start = +p.startWeight || cur;
  const target = +p.target || 0;
  
  // Защита: если стартовый вес больше текущего, набор считаем как 0
  const gained = Math.round((cur - start) * 10) / 10;
  
  const toGo = Math.max(0, Math.round((target - cur) * 10) / 10);
  const total = target > start ? (target - start) : 0;
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((cur - start) / total * 100))) : 0;
  
  return { start, cur, target, gained, toGo, total, pct };
}

function applyTheme(){ document.documentElement.setAttribute('data-theme', state.profile.theme || 'dark'); }
function allFoods(){ const seen=new Set();return BASE_FOODS.concat(state.customFoods||[]).filter(f=>!foodInvalid(f)).filter(f=>{const key=foodKey89(f);if(seen.has(key))return false;seen.add(key);return true;}); }

/* ============================================================
   DAY STRIP
   ============================================================ */
function renderDayStrip(){
  const S = getActiveState();
  const strip = document.getElementById('dayStrip');
  strip.innerHTML = '';
  if(!stripAnchor) stripAnchor = todayKey();
  const cur = currentKey();
  if(cur < stripAnchor) stripAnchor = cur;
  if(cur > addDays(stripAnchor,6)) stripAnchor = addDays(cur,-6);

  for(let i=0;i<7;i++){
    const key = addDays(stripAnchor, i);
    const d = parseKey(key);
    const isToday = key===todayKey();
    const hasData = dayHasData(key);
    const isPast = key < todayKey();
    const noMode = !S.modes[key];
    const missed = isPast && !hasData && noMode;
    const el = document.createElement('div');
    el.className = 'day' + (key===cur?' on':'') + (isToday?' today':'') + (hasData?' has':'') + (missed?' missed':'');
    el.innerHTML = `
      <div class="dw">${isToday?'сег':WEEKDAYS_SHORT[d.getDay()]}</div>
      <div class="dn">${d.getDate()}</div>
      <div class="dm">${MONTHS_SHORT[d.getMonth()]}</div>
    `;
    el.onclick = ()=>{ activeDate = key; renderAll(); };
    strip.appendChild(el);
  }
}
function dayHasData(key){
  const S = getActiveState();
  if(S.weights[key]) return true;

  // ищем реальную галочку в любом приёме
  const m = S.meals[key];
  if(m){
    for(const mealId in m){
      const md = m[mealId];
      if(!md) continue;
      for(const vId in md){
        if(vId === '_activeVariant') continue;
        const checks = md[vId];
        if(checks && Object.keys(checks).some(k => checks[k])) return true;
      }
    }
  }

  // extras — есть ли хоть одна запись
  if(S.extras[key]){
    for(const mealId in S.extras[key]){
      if((S.extras[key][mealId]||[]).length) return true;
    }
  }

  // вода
  if(S.water[key] && Object.values(S.water[key]).some(v => (typeof v==='number'?v:0) > 0)) return true;

  // витамины
  if(S.vitamins[key] && Object.values(S.vitamins[key]).some(Boolean)) return true;

  return false;
}

/* ============================================================
   BARS / TOTALS
   ============================================================ */
function renderBars(){
  const date = currentKey();
  const total = sumDay(date);
  const t = targets(date);
  const bars = [
    {n:'🔥 Калории', v:total.k, max:t.k, u:'ккал'},
    {n:'🥩 Белки', v:total.p, max:t.p, u:'г'},
    {n:'🥑 Жиры', v:total.f, max:t.f, u:'г'},
    {n:'🍚 Углеводы', v:total.c, max:t.c, u:'г'},
    {n:'💧 Вода', v:total.w, max:t.w, u:'мл'}
  ];
  document.getElementById('bars').innerHTML = bars.map(b=>{
    const p = pct(b.v,b.max);
    const cls = b.v === 0 ? 'fill zero' : 'fill';
    const style = b.v === 0 ? '' : `width:${p}%;background:${b.v>b.max*1.1?"var(--warn)":barColor(p)}`;
    return `<div class="bar">
      <div class="barhead"><b>${b.n}</b><span>${fmt(b.v)} / ${b.max} ${b.u} · ${Math.round(b.v/b.max*100)}%</span></div>
      <div class="track"><div class="${cls}" style="${style}"></div></div>
    </div>`;
  }).join('');
}
function renderTotals(){
  const date = currentKey();
  const total = sumDay(date);
  const t = targets(date);
  const cells = [
    {l:'ккал', v:fmt(total.k), max:t.k},
    {l:'Б', v:fmt(total.p), max:t.p},
    {l:'Ж', v:fmt(total.f), max:t.f},
    {l:'У', v:fmt(total.c), max:t.c},
    {l:'вода', v:fmt(total.w), max:t.w}
  ];
  document.getElementById('totalsGrid').innerHTML = cells.map(c=>{
    const p = pct(c.v,c.max);
    const col = p>=100?'var(--good)':p>=70?'var(--warn)':'var(--txt)';
    return `<div class="cell"><div class="v" style="color:${col}">${c.v}</div><div class="l">${c.l}</div></div>`;
  }).join('');
}
function renderBarsAndTotals(){ renderBars(); renderTotals(); renderNutrition(); }

function mealStatus881(variant, checked, extras, kcal, protein){
  const items=variant?.items||[];
  if(!items.some(it=>checked[it.id])&&!extras.length) return ['empty','Не заполнено'];
  const goalK=items.reduce((a,it)=>a+it.k,0),goalP=items.reduce((a,it)=>a+it.p,0);
  if(!goalK) return ['free','Без плана'];
  return kcal<goalK*.8||protein<goalP*.8?['low','Ниже плана']:['ok','По плану'];
}
function paintMeal881(card, variant, checked, extras, kcal, protein){
  const [status,label]=mealStatus881(variant,checked,extras,kcal,protein);
  card.dataset.status881=status;
  const node=card.querySelector('.meal-status881');if(node)node.textContent=label;
}
function updateMealKcal(mealId){
  const meal = meals88().find(m=>m.id===mealId);
  if(!meal) return;
  const card = document.querySelector(`.meal[data-meal-id="${mealId}"]`);
  if(!card) return;
  const md = getMealData(currentKey(), mealId);
  const active = md._activeVariant;
  const checked = md[active] || {};
  const extras = getExtras(currentKey(), mealId);
  const v = meal.variants.find(x=>x.id===active);
  let k=0,p=0,f=0,c=0;
  if(v) v.items.forEach(it=>{ if(checked[it.id]){ k+=it.k;p+=it.p;f+=it.f;c+=it.c; } });
  extras.forEach(e=>{ k+=e.kcal||0;p+=e.protein||0;f+=e.fat||0;c+=e.carbs||0; });
  const kcalEl = card.querySelector('.mealhead .kcal');
  if(kcalEl) kcalEl.innerHTML = `<b>${fmt(k)}</b><span>ккал</span>`;
  const line2 = card.querySelector('.mealhead .line2');
  if(line2) line2.textContent = mealTime(meal) + ' · Б' + fmt(p) + ' Ж' + fmt(f) + ' У' + fmt(c);
  paintMeal881(card,v,checked,extras,k,p);
}

/* ============================================================
   MEALS
   ============================================================ */
function renderMeals(){
  const date = currentKey();
  const wrap = document.getElementById('mealsWrap');
  wrap.innerHTML = '';
  meals88().forEach(meal=>{
    const md = getMealData(date, meal.id);
    const active = md._activeVariant;
    const checked = md[active] || {};
    const extras = getExtras(date, meal.id);
    const waterMl = getWater(date, meal.id);

    const v = meal.variants.find(x=>x.id===active)||meal.variants[0];
    let k=0,p=0,f=0,c=0;
    v.items.forEach(it=>{ if(checked[it.id]){ k+=it.k;p+=it.p;f+=it.f;c+=it.c; } });
    extras.forEach(e=>{ k+=e.kcal||0;p+=e.protein||0;f+=e.fat||0;c+=e.carbs||0; });

    const full = meal.water>0&&waterMl >= meal.water;
    const over = meal.water>0&&waterMl > meal.water;

    const card = document.createElement('div');
    card.className='meal';
    card.dataset.mealId = meal.id;
    const expanded=expanded88.has(date+'|'+meal.id);
    card.classList.toggle('collapsed88',!expanded);
    card.innerHTML = `
      <div class="mealhead">
        <div class="emoji">${safeText(meal.emoji)}</div>
        <div class="meta">
          <div class="title">${safeText(meal.title)}</div>
          <div class="line2">${mealTime(meal)} · Б${fmt(p)} Ж${fmt(f)} У${fmt(c)}</div><span class="meal-status881"></span>
        </div>
        <div class="kcal">
          <b>${fmt(k)}</b>
          <span>ккал</span>
        </div>
        <button class="toggle88" aria-expanded="${expanded}" aria-label="Развернуть или свернуть приём">${expanded?"▴":"▾"}</button>
      </div>
      <div class="variants">
        ${meal.variants.map(vr=>`<div class="pill ${vr.id===active?'on':''}" data-meal="${meal.id}" data-variant="${vr.id}">${vr.name}</div>`).join('')}
      </div>
      <div class="items">
        ${v.items.map(it=>`
          <div class="item ${checked[it.id]?'done':''}" data-meal="${meal.id}" data-item="${it.id}">
            <div class="chk">✓</div>
            <div class="nm">${it.n}</div>
            <div class="kbju">${it.k} ккал · Б${it.p} Ж${it.f} У${it.c}</div>
          </div>`).join('')}
      </div>
      ${extras.length? `<div class="extras">
        ${extras.map((e,i)=>`<div class="extra">
          <div class="nm" data-edit-meal="${meal.id}" data-edit-idx="${i}">${safeText(e.name)}${e.portion ? ' · '+e.portion+' г' : ''}</div>
          <div class="kbju">${fmt(e.kcal)} ккал · Б${fmt(e.protein)} Ж${fmt(e.fat)} У${fmt(e.carbs)}</div>
          <button class="del" data-meal="${meal.id}" data-idx="${i}">✕</button>
        </div>`).join('')}
      </div>`:''}
      <div class="mealwater">
        <div class="wico">💧</div>
        <div class="wlbl">Вода</div>
        <div class="wval ${full?'full':''}">
          <b>${waterMl}</b>${meal.water?` / ${meal.water}`:""} мл
          ${over ? `<small>+${waterMl-meal.water} сверх</small>` : ''}
        </div>
        <div class="wbtns">
          <button class="wbtn" data-wa="${meal.id}" data-delta="-200" aria-label="−200 мл">−</button>
          <button class="wbtn plus" data-wa="${meal.id}" data-delta="+200" aria-label="+200 мл">+</button>
        </div>
      </div>
      <div class="mealactions">
        <button class="btn add" data-meal="${meal.id}" data-add="1">+ Добавить еду</button>
      </div>
    `;
    paintMeal881(card,v,checked,extras,k,p);
    wrap.appendChild(card);
    card.querySelector('.toggle88').onclick=()=>{const key=date+'|'+meal.id; if(expanded88.has(key))expanded88.delete(key);else expanded88.add(key);renderMeals();};
    if(!isReadOnly()&&date<=todayKey()){const b=document.createElement('button');b.className='quickadd88';b.textContent='+ Еда';b.onclick=()=>openFoodModal(meal.id);card.querySelector('.mealhead').append(b);}
  });
}
function updateMealWaterRow(mealId){
  const meal = meals88().find(m => m.id === mealId);
  if(!meal) return;
  const card = document.querySelector(`.meal[data-meal-id="${mealId}"]`);
  if(!card) return;
  const waterMl = getWater(currentKey(), mealId);
  const full = meal.water>0&&waterMl >= meal.water;
  const over = meal.water>0&&waterMl > meal.water;
  const val = card.querySelector('.mealwater .wval');
  if(val){
    val.classList.toggle('full', full);
    val.innerHTML = `<b>${waterMl}</b>${meal.water?` / ${meal.water}`:""} мл` +
      (over ? `<small>+${waterMl-meal.water} сверх</small>` : '');
  }
}

/* ============================================================
   ВИТАМИНЫ
   ============================================================ */
function renderVitamins(){
  const date = currentKey();
  const v = getVitamins(date);
  const mode = getMode(date);
  const wrap = document.getElementById('vitsWrap');
  wrap.innerHTML = vitamins89(getActiveState()).map(vt=>{
    const hide = vt.creatine && mode!=='train';
    return `<div class="vit ${v[vt.id]?'done':''} ${vt.creatine?'creatine':''} ${hide?'hide':''}" data-vit="${vt.id}">
      <div class="chk">✓</div>
      <span>${safeText(vt.n)}</span>
      <span class="tag">${safeText(vt.tag)}</span>
    </div>`;
  }).join('');
  wrap.querySelectorAll('.vit').forEach(el=>{
    el.onclick = ()=>{
      if(isReadOnly()) return;
      const id = el.dataset.vit;
      const vv = ensureVitamins(currentKey());
      vv[id] = !vv[id]; saveState(); renderAll();
    };
  });
}

/* ============================================================
   РЕЖИМ
   ============================================================ */
function renderMode(){
  const date = currentKey();
  const S = getActiveState();
  const mode = S.modes[date];          // ← именно так, без дефолта 'train'
  const seg = document.getElementById('modeSeg');
  seg.classList.toggle('unset', !mode);
  document.querySelectorAll('#modeSeg button').forEach(b=>{
    b.classList.toggle('on', b.dataset.mode===mode);
    b.classList.toggle('rest', b.dataset.mode==='rest' && b.classList.contains('on'));
  });
}

/* ============================================================
   МОДАЛКА ЕДЫ
   ============================================================ */
function openFoodModal(mealId){
  if(isReadOnly()){ toast('Режим просмотра'); return; }
  currentMealId = mealId;
  document.getElementById('foodOverlay').classList.add('on');
  document.getElementById('foodSearch').value='';
  document.getElementById('customBlock').style.display='none';
  renderFoodList('');
  setTimeout(()=>document.getElementById('foodSearch').focus(), 250);
}
function closeFoodModal(){ document.getElementById('foodOverlay').classList.remove('on'); }
function renderFoodList(q){
  const list = document.getElementById('foodList');
  const query = (q||'').toLowerCase().trim();
  const arr = allFoods().filter(f=> !query || f.name.toLowerCase().includes(query)).sort((a,b)=>foodRank(b.name)-foodRank(a.name));
  if(!arr.length){ list.innerHTML='<div class="empty">Ничего не найдено</div>'; return; }
  list.innerHTML = arr.map((f,i)=>`
    <div class="foodrow" data-idx="${i}">
      <div class="nm">${safeText(f.name)}</div><button data-star="${i}" class="food-star" aria-label="Избранное">${(state.favoriteFoods||[]).includes(f.name)?'★':'☆'}</button>
      <div class="kbju">${f.kcal} ккал / 100 г<br>Б ${f.protein} · Ж ${f.fat} · У ${f.carbs}<br>порция ≈ ${f.defaultPortion||100} г</div>
    </div>`).join('');
  list.querySelectorAll('[data-star]').forEach(b=>b.onclick=e=>{e.stopPropagation();const n=arr[+b.dataset.star].name;state.favoriteFoods??=[];state.favoriteFoods=state.favoriteFoods.includes(n)?state.favoriteFoods.filter(x=>x!==n):[...state.favoriteFoods,n];saveStateImmediate();renderFoodList(q);});
  list.querySelectorAll('.foodrow').forEach(el=>{
    el.onclick = ()=>{
      const f = arr[+el.dataset.idx];
      openPortion(f);
    };
  });
}
function openPortion(food){
  portionFood = food;
  portionMealId = currentMealId;
  document.getElementById('portionName').textContent = food.name;
  document.getElementById('portionInput').value = state.recentFoods?.find(x=>x.name===food.name)?.portion || food.defaultPortion || 100;
  updatePortionPreview();
  document.getElementById('portionOverlay').classList.add('on');
}
function closePortion(){
  document.getElementById('portionOverlay').classList.remove('on');
  portionFood = null; portionMealId = null;
}
function updatePortionPreview(){
  if(!portionFood) return;
  let p = +document.getElementById('portionInput').value || 100;
  if(p > 5000) p = 5000;
  if(p < 1) p = 1;
  const coef = p/100;
  document.getElementById('pvKcal').textContent = fmt(portionFood.kcal * coef);
  document.getElementById('pvProtein').textContent = fmt(portionFood.protein * coef);
  document.getElementById('pvFat').textContent = fmt(portionFood.fat * coef);
  document.getElementById('pvCarbs').textContent = fmt(portionFood.carbs * coef);
}
function addExtra(mealId, name, kcal, protein, fat, carbs, portion){
  if(isReadOnly()) return;
  const date = currentKey();
  const S = getActiveState();
  if(!S.extras[date]) S.extras[date] = {};
  if(!S.extras[date][mealId]) S.extras[date][mealId] = [];
  S.extras[date][mealId].push({
    name,
    kcal: Math.round(kcal),
    protein: Math.round(protein * 10) / 10,
    fat: Math.round(fat * 10) / 10,
    carbs: Math.round(carbs * 10) / 10,
    portion: portion ? Math.round(portion) : null
  });
  rememberFood(name,portion); expanded88.add(date+"|"+mealId); invalidateComplete(); saveState(); renderAll();
}

/* ============================================================
   РЕДАКТИРОВАНИЕ ВНЕПЛАНОВОГО
   ============================================================ */
function openEditExtra(mealId, idx){
  if(isReadOnly()) return;
  const date = currentKey();
  const arr = getExtras(date, mealId);
  const e = arr[idx];
  if(!e) return;
  editingExtra = { mealId, idx };
  document.getElementById('edName').value = e.name;
  document.getElementById('edKcal').value = e.kcal;
  document.getElementById('edProtein').value = e.protein;
  document.getElementById('edFat').value = e.fat;
  document.getElementById('edCarbs').value = e.carbs;
  document.getElementById('editOverlay').classList.add('on');
}
function closeEditExtra(){ document.getElementById('editOverlay').classList.remove('on'); editingExtra = null; }

/* ============================================================
   ГРАФИКИ
   ============================================================ */
function niceStep(range, targetTicks){
  if(range <= 0) return 1;
  const rough = range / targetTicks;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow;
  let nice;
  if(norm < 1.5) nice = 1;
  else if(norm < 3) nice = 2;
  else if(norm < 7) nice = 5;
  else nice = 10;
  return nice * pow;
}
/* ============================================================
   ПОДПИСИ ЗНАЧЕНИЙ НА ГРАФИКЕ
   ============================================================ */
function drawValueLabels(ctx, series, xAt, yAt, isPoints, pad, w, total){
  if(!series.length) return;
  if(series.length > 30) return; // слишком много точек — не подписываем

  const step = series.length > 14 ? 2 : 1;

  const muted = getComputedStyle(document.documentElement)
                  .getPropertyValue('--muted').trim();
  ctx.save();
  ctx.fillStyle = muted;
  ctx.font = '9px sans-serif';
  ctx.textAlign = 'center';

  if(isPoints){
    // вес — подпись СНИЗУ от точки
    ctx.textBaseline = 'top';
    series.forEach((p, i)=>{
      if(p._ghost) return;                              // призрачную точку не подписываем
      if(i % step !== 0 && i !== series.length - 1) return;
      const x = xAt(p.x);
      const y = yAt(p.y);
      if(x < pad.l + 12 || x > w - pad.r - 12) return;
      ctx.fillText(Number(p.y).toFixed(1), x, y + 6);
    });
  } else {
    // ккал/белок — подпись СВЕРХУ от точки
    ctx.textBaseline = 'bottom';
    series.forEach((v, i)=>{
      if(i % step !== 0 && i !== series.length - 1) return;
      if(v === null || v === 0) return;
      const x = xAt(i);
      const y = yAt(v);
      if(y - 4 < pad.t) return;                        // не вылезаем сверху
      if(x < pad.l + 12 || x > w - pad.r - 12) return; // не вылезаем по краям
      ctx.fillText(String(Math.round(v)), x, y - 4);
    });
  }
  ctx.restore();
}

function drawLine(canvas, series, color, labels, selectedIdx, second, refLine, pointColors, axisOverride){
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio||1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w*dpr; canvas.height = h*dpr;
  ctx.scale(dpr,dpr);
  ctx.clearRect(0,0,w,h);

  const narrow = w < 380;
  const pad = {l: narrow ? 34 : 42, r: second ? (narrow ? 34 : 42) : 12, t: 16, b: 40};
  const cw = w - pad.l - pad.r;
  const ch = h - pad.t - pad.b;
  const total = labels.length;
  const xAt = i => pad.l + (total===1 ? cw/2 : cw*i/(total-1));

  function computeAxis(ser){
    let mx = 0, mn = Infinity;
    ser.forEach(el => {
      const v = (el && typeof el === 'object') ? el.y : el;
      if(typeof v !== 'number' || isNaN(v)) return;
      if(v > mx) mx = v;
      if(v < mn) mn = v;
    });
    const pts = ser.some(v=>v!==null && typeof v === 'object');
    if(!ser.length || mx === 0){ mx = 1; mn = 0; }
    if(mn === Infinity) mn = 0;

    if(pts && mn > 0){
      mn = mn - 0.2;
      mx = mx + 0.2;
    } else if(!pts) {
      mn = Math.max(0, mn);
    }

    const tTicks = narrow ? 4 : 5;
    let sp = mx - mn;
    if(sp <= 0){ sp = 1; mx = mn + sp; }

    let st = niceStep(sp, tTicks);
    let nMin = Math.floor(mn / st) * st;
    let nMax = Math.ceil(mx / st) * st;
    if(nMax === nMin) nMax = nMin + st;

    let tk = Math.round((nMax - nMin) / st);

    while(tk > tTicks + 1){
      st = st * 2;
      nMin = Math.floor(mn / st) * st;
      nMax = Math.ceil(mx / st) * st;
      tk = Math.round((nMax - nMin) / st);
    }
    while(tk < 3 && st > 0.001){
      st = st / 2;
      nMin = Math.floor(mn / st) * st;
      nMax = Math.ceil(mx / st) * st;
      tk = Math.round((nMax - nMin) / st);
    }
    if(tk < 1) tk = 1;

    return { yMin: nMin, yMax: nMax, step: st, ticks: tk };
  }

  // норма НЕ добавляется в ось — ось строится только по данным
  let axis1;
  if(axisOverride && typeof axisOverride.yMin === 'number' && typeof axisOverride.yMax === 'number'){
    const span = axisOverride.yMax - axisOverride.yMin;
    const tTicks = narrow ? 4 : 5;
    let st = niceStep(span, tTicks);
    let tk = Math.round(span / st);
    while(tk > tTicks + 1){ st = st * 2; tk = Math.round(span / st); }
    while(tk < 3 && st > 0.001){ st = st / 2; tk = Math.round(span / st); }
    axis1 = { yMin: axisOverride.yMin, yMax: axisOverride.yMax, step: st, ticks: tk };
  } else {
    axis1 = computeAxis(refLine?.series ? series.concat(refLine.series) : series);
  }

  const yMin = axis1.yMin, yMax = axis1.yMax;
  const yAt = v => pad.t + ch * (1 - (v - yMin) / (yMax - yMin));

  let axis2 = null, yAt2 = null;
  if(second && second.series && second.series.length){
    const s2WithRef = (refLine && refLine.axis === 'second' && refLine.value > 0)
      ? second.series.concat(refLine.value)
      : second.series;
    axis2 = computeAxis(s2WithRef);
    yAt2 = v => pad.t + ch * (1 - (v - axis2.yMin) / (axis2.yMax - axis2.yMin));
  }

  const isPoints = series.some(v=>v!==null && typeof v === 'object');
  const decimals = isPoints ? 1 : (Math.abs(axis1.step - Math.round(axis1.step)) < 0.0001 ? 0 : 1);

  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--line').trim();
  ctx.lineWidth = 1;
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  ctx.font = (narrow ? '9.5px' : '10px') + ' sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  let lastLabel = null;
  for(let i = 0; i <= axis1.ticks; i++){
    const v = yMin + axis1.step * i;
    const y = yAt(v);
    if(y < pad.t - 1 || y > pad.t + ch + 1) continue;

    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(w - pad.r, y);
    ctx.stroke();

    const label = v.toFixed(decimals);
    if(label !== lastLabel){
      ctx.fillText(label, pad.l - 6, y);
      lastLabel = label;
    }
  }

  if(axis2){
    ctx.textAlign = 'left';
    ctx.fillStyle = second.color || color;
    for(let i = 0; i <= axis2.ticks; i++){
      const v = axis2.yMin + axis2.step * i;
      const y = yAt2(v);
      if(y < pad.t - 1 || y > pad.t + ch + 1) continue;
      ctx.fillText(v.toFixed(decimals), w - pad.r + 6, y);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  }

  if(refLine?.series?.length){
    ctx.save();ctx.strokeStyle=refLine.color||'#35c759';ctx.lineWidth=1.5;ctx.setLineDash([6,4]);ctx.beginPath();refLine.series.forEach((v,i)=>{if(i===0)ctx.moveTo(xAt(i),yAt(v));else{ctx.lineTo(xAt(i),yAt(refLine.series[i-1]));ctx.lineTo(xAt(i),yAt(v));}});ctx.stroke();ctx.restore();
  } else if(refLine && refLine.value > 0){
    const useAxis2 = (refLine.axis === 'second' && yAt2);
    const yRef = useAxis2 ? yAt2(refLine.value) : yAt(refLine.value);

    ctx.save();
    ctx.strokeStyle = refLine.color || '#35c759';
    ctx.fillStyle = refLine.color || '#35c759';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'right';

    if(yRef >= pad.t && yRef <= pad.t + ch){
      // цель в оси — обычный пунктир
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, yRef);
      ctx.lineTo(w - pad.r, yRef);
      ctx.stroke();
      ctx.setLineDash([]);
      if(refLine.label){
        ctx.textBaseline = 'bottom';
        ctx.fillText(refLine.label, w - pad.r - 4, yRef - 3);
      }
    } else if(yRef < pad.t){
      // цель выше графика — пунктир у верхнего края + стрелка вверх
      const yTop = pad.t + 2;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, yTop);
      ctx.lineTo(w - pad.r, yTop);
      ctx.stroke();
      ctx.setLineDash([]);

      const ax = w - pad.r - 8;
      ctx.beginPath();
      ctx.moveTo(ax, yTop - 8);
      ctx.lineTo(ax - 4, yTop - 2);
      ctx.lineTo(ax + 4, yTop - 2);
      ctx.closePath();
      ctx.fill();

      if(refLine.label){
        ctx.textBaseline = 'top';
        ctx.fillText('↑ ' + refLine.label, w - pad.r - 4, yTop + 3);
      }
    } else {
      // цель ниже графика — пунктир у нижнего края + стрелка вниз
      const yBot = pad.t + ch - 2;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, yBot);
      ctx.lineTo(w - pad.r, yBot);
      ctx.stroke();
      ctx.setLineDash([]);

      const ax = w - pad.r - 8;
      ctx.beginPath();
      ctx.moveTo(ax, yBot + 8);
      ctx.lineTo(ax - 4, yBot + 2);
      ctx.lineTo(ax + 4, yBot + 2);
      ctx.closePath();
      ctx.fill();

      if(refLine.label){
        ctx.textBaseline = 'bottom';
        ctx.fillText('↓ ' + refLine.label, w - pad.r - 4, yBot - 3);
      }
    }
    ctx.restore();
  }   
  if(selectedIdx !== undefined && selectedIdx >= 0 && selectedIdx < total){
    const x = xAt(selectedIdx);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, pad.t);
    ctx.lineTo(x, pad.t + ch);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  if(isPoints){
    if(series.length >= 2){
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      series.forEach((p, i)=>{
        const x = xAt(p.x), y = yAt(p.y);
        if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
    ctx.fillStyle = color;
    series.forEach(p=>{
      if(p._ghost) return;                              // призрачную точку не рисуем
      const x = xAt(p.x), y = yAt(p.y);
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI*2);
      ctx.fill();
    });

    drawValueLabels(ctx, series, xAt, yAt, true, pad, w, total);
     
    } else {
       
    if(pointColors && pointColors.length === series.length){
      ctx.lineWidth = 2;
      for(let i=1;i<series.length;i++){
        if(series[i-1]===null || series[i]===null) continue;
        const x1 = xAt(i-1), y1 = yAt(series[i-1]);
        const x2 = xAt(i),   y2 = yAt(series[i]);
        const c1 = pointColors[i-1] || color;
        const c2 = pointColors[i]   || color;
        // градиент от цвета точки i-1 к цвету точки i
        const grad = ctx.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, c1);
        grad.addColorStop(1, c2);
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      const r = total > 60 ? 1.5 : 2.5;
      series.forEach((v, i)=>{
        if(v===null)return;
        const x = xAt(i), y = yAt(v);
        ctx.fillStyle = pointColors[i] || color;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI*2);
        ctx.fill();
      });
    } else {

        
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      series.forEach((v, i)=>{
        if(v===null)return;
        const x = xAt(i), y = yAt(v);
        if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = color;
      const r = total > 60 ? 1.5 : 2.5;
      series.forEach((v, i)=>{
        if(v===null)return;
        const x = xAt(i), y = yAt(v);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI*2);
        ctx.fill();
      });
    }
    drawValueLabels(ctx, series, xAt, yAt, false, pad, w, total);
  }   

  if(second && second.series && second.series.length){
    const s2 = second.series;
    const isPts2 = typeof s2[0] === 'object';

    if(isPts2){
      if(s2.length >= 2){
        ctx.strokeStyle = second.color || color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        s2.forEach((p, i)=>{
          const x = xAt(p.x), y = yAt2(p.y);
          if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
      ctx.fillStyle = second.color || color;
      s2.forEach(p=>{
        const x = xAt(p.x), y = yAt2(p.y);
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI*2);
        ctx.fill();
      });
    } else {
      ctx.strokeStyle = second.color || color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      s2.forEach((v, i)=>{
        const x = xAt(i), y = yAt2(v);
        if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.fillStyle = second.color || color;
      const r = total > 60 ? 1.5 : 2.5;
      s2.forEach((v, i)=>{
        const x = xAt(i), y = yAt2(v);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI*2);
        ctx.fill();
      });
    }
  }

  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  ctx.font = '9.5px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const stepX = Math.max(1, Math.ceil((total-1) / Math.max(1,Math.floor(cw/55))));
  labels.forEach((l, i)=>{
    if(i !== total-1 && (i % stepX !== 0 || (total-1-i)*cw/Math.max(1,total-1)<42)) return;
    ctx.fillText(l, Math.min(w-22,Math.max(22,xAt(i))), h - 7);
  });
}



function rangeAround(dateKeyStr, back, forward){
  const out = [];
  for(let i=-back;i<=forward;i++) out.push(addDays(dateKeyStr, i));
  return out;
}

/* ============================================================
   PROGRESS
   ============================================================ */
function renderProgress(){
  const cur = currentKey();
  const S = getActiveState();
  const goal = S.profile.goal || 'gain';
  const g = GOALS[goal] || GOALS.gain;
  const sat = isSaturday(cur);
  const existing = S.weights[cur];
  const box = document.getElementById('weightBoxDate');
  const now = document.getElementById('weightBoxNow');
  const input = document.getElementById('weightInput');
  const btn = document.getElementById('btnSaveWeight');
  const note = document.getElementById('weightNote');
  // === блок прогресса набора ===
  const gs = gainStats();
  let gainBox = document.getElementById('gainBox');
  if(!gainBox){
    gainBox = document.createElement('div');
    gainBox.id = 'gainBox';
    gainBox.className = 'gainbox';
    const anchor = document.getElementById('chartWeight');
    if(anchor && anchor.parentElement) anchor.parentElement.insertBefore(gainBox, anchor);
  }
  gainBox.innerHTML = `
    <div class="gain-row">
      <div class="gain-cell"><div class="gv">${gs.gained >= 0 ? '+' : ''}${gs.gained}</div><div class="gl">набрано, кг</div></div>
      <div class="gain-cell"><div class="gv">${gs.toGo}</div><div class="gl">до цели, кг</div></div>
      <div class="gain-cell"><div class="gv">${gs.pct}%</div><div class="gl">путь</div></div>
    </div>
    <div class="track gain-track"><div class="fill" style="width:${gs.pct}%;background:${barColor(gs.pct)}"></div></div>
    <div class="gain-sub">старт ${gs.start} кг → сейчас ${gs.cur} кг → цель ${gs.target} кг</div>
  `;
   
  const d = parseKey(cur);
  const wd = ['вс','пн','вт','ср','чт','пт','сб'][d.getDay()];
  box.textContent = `${fmtDateShort(cur)} (${wd})`;
  now.textContent = existing ? existing+' кг' : 'нет записи';

  if(existing){
    input.value = existing;
    btn.textContent = 'Изменить';
    btn.classList.remove('hint');
    note.className = 'weightnote';
    note.textContent = 'Запись есть. Можно изменить значение.';
  } else {
    input.value = '';
    btn.textContent = 'Записать';
    if(sat){
      btn.classList.remove('hint');
      note.className = 'weightnote';
      note.textContent = 'Суббота — рекомендуемый день взвешивания.';
    } else {
      btn.classList.add('hint');
      note.className = 'weightnote lock';
      note.textContent = 'Суббота — обычный день взвешивания. Можно записать и сегодня.';
    }
  }
  if(isReadOnly()){
    input.disabled = true;
    btn.disabled = true;
    btn.classList.add('hint');
    note.textContent = 'Режим просмотра';
  } else {
    input.disabled = false;
    btn.disabled = false;
  }

  let end = cur > todayKey() ? todayKey() : cur;
  const days = [];
  for(let i=progressLength(end)-1;i>=0;i--) days.push(addDays(end, -i));

  const labels = days.map(k=>{
    const d = parseKey(k);
    return d.getDate() + '.' + pad2(d.getMonth()+1);
  });
  const kcals = days.map(k=> hasFood89(k)?sumDay(k).k:null);
  const proteins = days.map(k=> hasFood89(k)?sumDay(k).p:null);
  const carbs = days.map(k=> hasFood89(k)?sumDay(k).c:null);

  const wPoints = [];
  let selIdx = -1;
  days.forEach((k,i)=>{
    if(k===cur) selIdx = i;
    if(S.weights[k]) wPoints.push({x:i, y:S.weights[k]});
  });

  // --- Дополняем линию веса слева, чтобы она шла с левого края ---
  // 1) Если первая точка не на x=0 — ищем взвешивание ДО начала периода.
  // 2) Если такое есть — ставим его на x=0 (как «призрак», без подписи и точки).
  // 3) Если взвешиваний до начала нет — тянем первую точку периода ровно до x=0.
  const firstX = wPoints.length ? wPoints[0].x : -1;
  if(false && firstX > 0){
    // ищем самое позднее взвешивание строго раньше начала периода
    const periodStartKey = days[0];
    const olderKeys = Object.keys(S.weights)
      .filter(k => k < periodStartKey)
      .sort();
    let yLeft = wPoints[0].y; // по умолчанию — вес первой точки
    if(olderKeys.length){
      yLeft = S.weights[olderKeys[olderKeys.length - 1]];
    }
    wPoints.unshift({ x: 0, y: yLeft, _ghost: true });
  }

  drawLine(
    document.getElementById('chartWeight'),
    wPoints,
    '#00cfa0',
    labels,
    selIdx,
    null,
    { value: S.profile.target || 75, color: '#35c759', label: 'цель ' + (S.profile.target || 75) + ' кг' }
  );

  drawWeightTrend(wPoints,labels);
  const wtLabel = document.getElementById('weightTargetLabel');
  if(wtLabel) wtLabel.textContent = S.profile.target || 75;

  const hist = document.getElementById('weightHist');
  const allKeys = Object.keys(S.weights).sort();        // старые → новые
  const entries = allKeys.filter(k=>k>=days[0]&&k<=end).reverse(); // свежие сверху, лимит 20

  hist.innerHTML = entries.length
    ? entries.map((k, i)=>{
        const dd = parseKey(k);
        const wday = ['вс','пн','вт','ср','чт','пт','сб'][dd.getDay()];

        // дельта к предыдущей по дате (более старой) записи
        let deltaHtml = '';
        const idxAll = allKeys.indexOf(k);
        if(idxAll > 0){
          const prevKey = allKeys[idxAll - 1];
          const diffKg = S.weights[k] - S.weights[prevKey];
          const days = Math.round((parseKey(k) - parseKey(prevKey)) / 86400000);
          const sign = diffKg > 0.0001 ? '+' : (diffKg < -0.0001 ? '−' : '');
          const abs = Math.abs(diffKg).toFixed(1);
          const cls = diffKg > 0.0001 ? 'up' : (diffKg < -0.0001 ? 'down' : 'flat');
          const dayWord = days === 1 ? 'день' : (days >= 2 && days <= 4 ? 'дня' : 'дней');
          const val = diffKg === 0 ? '0.0' : sign + abs;
          deltaHtml = `<span class="delta ${cls}">${val} за ${days} ${dayWord}</span>`;
        } else {
          deltaHtml = `<span class="delta flat">—</span>`;
        }

        return `<div data-hist-key="${k}">
          <span class="hleft">${fmtDateShort(k)} (${wday})</span>
          <b>${S.weights[k]} кг</b>
          ${deltaHtml}
        </div>`;
      }).join('')
    : '<div class="empty">Пока нет записей веса</div>';

  hist.querySelectorAll('[data-hist-key]').forEach(el=>{
    el.onclick = ()=>{
      activeDate = el.dataset.histKey;
      stripAnchor = activeDate;
      renderAll(); renderProgress();
    };
  });

  document.getElementById('proteinHint').textContent = days.length + ' дней';

  const proteinsColors = proteins.map((v,i) => goalColor(v, targets(days[i]).p));

  drawLine(
    document.getElementById('chartProtein'),
    proteins,
    '#35c759',
    labels,
    selIdx,
    null,
    { series: days.map(d=>targets(d).p), value: targets(cur).p, color: '#35c759', label: 'ориентир выбранного дня ' + targets(cur).p + ' г' },
    proteinsColors
  );

  document.getElementById('carbsHint').textContent = days.length + ' дней';

  const carbsColors = carbs.map((v,i) => goalColor(v, targets(days[i]).c));

  drawLine(
    document.getElementById('chartCarbs'),
    carbs,
    '#00cfa0',
    labels,
    selIdx,
    null,
    { series: days.map(d=>targets(d).c), value: targets(cur).c, color: '#35c759', label: 'ориентир выбранного дня ' + targets(cur).c + ' г' },
    carbsColors
  );

  const kcalsColors = kcals.map((v,i) => goalColor(v, targets(days[i]).k));

  drawLine(
    document.getElementById('chartKcal'),
    kcals,
    '#ff8a3d',
    labels,
    selIdx,
    null,
    { series: days.map(d=>targets(d).k), value: targets(cur).k, color: '#35c759', label: 'ориентир выбранного дня ' + targets(cur).k + ' ккал' },
    kcalsColors
  );

  renderTrainings();
  const chartNote=document.getElementById('chartNote89')||document.createElement('p');chartNote.id='chartNote89';chartNote.className='mb-muted';chartNote.textContent='Пунктир — дневная норма. До первой сохранённой корректировки используется прежняя оценочная норма. Разрыв линии — нет записей.';document.getElementById('chartKcal').after(chartNote);
  renderNutritionProgress();renderForecast85();renderInsights89();
}

/* ============================================================
   ТРЕНИРОВКИ
   ============================================================ */
function renderTrainings(){
  const S = getActiveState();
  const cur = currentKey();
  const today = todayKey();

  // формируем массив дней: последние chartScale дней, заканчивая выбранной датой
  const end = cur > today ? today : cur;
  const days = [];
  for(let i=progressLength(end)-1;i>=0;i--) days.push(addDays(end, -i));

  // заголовок периода
  const first = parseKey(days[0]);
  const last  = parseKey(days[days.length-1]);
  const firstLabel = first.getDate() + '.' + pad2(first.getMonth()+1);
  const lastLabel  = last.getDate()  + '.' + pad2(last.getMonth()+1);
  const periodText = (firstLabel === lastLabel)
    ? firstLabel
    : firstLabel + ' — ' + lastLabel;

  document.getElementById('trainMonth').textContent = periodText;

  let train = 0, rest = 0, empty = 0;

  days.forEach(key => {
    const mode = S.modes[key];
    if(mode === 'train') train++;
    else if(mode === 'rest') rest++;
    
    else empty++;
  });

  const totalPast = days.length;
  const percent = totalPast > 0 ? Math.round(train / totalPast * 100) : 0;

  document.getElementById('trainStats').innerHTML = `
    <div class="ts train">
      <div class="v">${train}</div>
      <div class="l">тренировок</div>
    </div>
    <div class="ts rest">
      <div class="v">${rest}</div>
      <div class="l">отдых</div>
    </div>
    <div class="ts empty ${empty > 0 ? 'warn' : ''}">
      <div class="v">${empty}</div>
      <div class="l">не выбрано</div>
    </div>
  `;

  const statsBox = document.getElementById('trainStats');
  let pctRow = statsBox.parentElement.querySelector('.trainpercent');
  if(!pctRow){
    pctRow = document.createElement('div');
    pctRow.className = 'trainpercent';
    statsBox.parentElement.appendChild(pctRow);
  }
  pctRow.innerHTML = `<b>${percent}%</b> тренировочных дней за период`;
}

let resizeTimer = null;
window.addEventListener('resize', ()=>{
  if(!['tabProgress','tabBody'].some(id=>document.getElementById(id).classList.contains('on'))) return;
  if(resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(()=>{ if(document.getElementById('tabBody').classList.contains('on')) redrawBodyChart(); else if(document.getElementById('tabProgress').classList.contains('on')) renderProgress(); }, 200);
});

/* ============================================================
   КАЛЕНДАРЬ
   ============================================================ */
function openCalendar(){
  const cur = currentKey();
  calYear = parseInt(cur.slice(0,4),10);
  calMonth = parseInt(cur.slice(5,7),10)-1;
  monthPickerOpen = false;
  renderCalendar();
  document.getElementById('calOverlay').classList.add('on');
}
function closeCalendar(){ document.getElementById('calOverlay').classList.remove('on'); }

function renderCalendar(){
  document.getElementById('calTitle').textContent = MONTHS_FULL[calMonth] + ' ' + calYear;

  const picker = document.getElementById('monthPicker');
  picker.classList.toggle('on', monthPickerOpen);
  if(monthPickerOpen){
    picker.innerHTML = MONTHS_FULL.map((m,i)=>
      `<button data-m="${i}" class="${i===calMonth?'on':''}">${m}</button>`
    ).join('');
    picker.querySelectorAll('button').forEach(b=>{
      b.onclick = ()=>{ calMonth = +b.dataset.m; monthPickerOpen = false; renderCalendar(); };
    });
  }

  const grid = document.getElementById('calGrid');
  grid.innerHTML = '';
  ['пн','вт','ср','чт','пт','сб','вс'].forEach(d=>{
    const el = document.createElement('div');
    el.className='dow'; el.textContent=d; grid.appendChild(el);
  });
  const first = new Date(calYear, calMonth, 1);
  let startDow = (first.getDay()+6)%7;
  const daysInMonth = new Date(calYear, calMonth+1, 0).getDate();
  const cur = currentKey();
  for(let i=0;i<startDow;i++){
    const el = document.createElement('div');
    el.className='cd empty'; grid.appendChild(el);
  }
  for(let d=1;d<=daysInMonth;d++){
    const key = calYear+'-'+pad2(calMonth+1)+'-'+pad2(d);
    const el = document.createElement('div');
    el.className = 'cd' + (key===cur?' on':'') + (key===todayKey()?' today':'') + (dayHasData(key)?' has':'');
    el.textContent = d;
    el.onclick = ()=>{
      activeDate = key; stripAnchor = key; closeCalendar(); renderAll();
    };
    grid.appendChild(el);
  }
}

/* ============================================================
   RENDER ALL
   ============================================================ */
function renderAll(){
  freqCounts89=null;
  renderDayStrip();
  renderMode();
  renderBars();
  renderMeals();
  renderVitamins();
  renderTotals();
  renderNutrition();
  renderQuick();
  renderReminder();
  renderHeader();
  renderTodayBtn();
  if(document.getElementById('tabProgress').classList.contains('on')){
    renderProgress();     // внутри уже вызывает renderTrainings
  }
  if(document.getElementById('tabBody').classList.contains('on')) renderBodyProgress();
  if(document.getElementById('tabStrength').classList.contains('on')) renderStrength89();
  renderFinish89();
}
function renderHeader(){
  const S = getActiveState();
  const p = S.profile || state.profile;
  const w = latestWeight();
  document.getElementById('hName').textContent = '💪 ' + (p.name||'Виталик');
  document.getElementById('hWeight').textContent = w;
  const goal = GOALS[p.goal] || GOALS.gain;
  const isToday = currentKey()===todayKey();
  document.getElementById('hSub').textContent = (isToday ? 'сегодня' : fmtDateRu(currentKey())) + ' · ' + goal.label.toLowerCase();
}
function renderTodayBtn(){
  document.getElementById('btnToday').classList.toggle('hidden', currentKey()===todayKey());
}

/* ============================================================
   ОНБОРДИНГ
   ============================================================ */
const OB_STEPS = [
  {icon:'💪', title:'Набор массы', text:'Это твой личный трекер питания. Отмечай съеденное — приложение считает калории, белки, жиры, углеводы и воду за день.'},
  {icon:'✅', title:'Как отмечать', text:'Нажми на строку продукта — появится галочка. Внизу приёма есть «+ Добавить еду», там же указываешь вес порции.'},
  {icon:'💧', title:'Вода и прогресс', text:'В строке воды — кнопки − и + по 200 мл. Долгое нажатие ускоряет. Вода суммируется по всем приёмам.'}
];
function renderOnboard(){
  const step = OB_STEPS[obIdx];
  document.getElementById('obIcon').textContent = step.icon;
  document.getElementById('obTitle').textContent = step.title;
  document.getElementById('obText').textContent = step.text;
  document.querySelectorAll('#obDots .dot').forEach((d,i)=>{ d.classList.toggle('on', i===obIdx); });
  document.getElementById('obNext').textContent = obIdx === OB_STEPS.length-1 ? 'Начать' : 'Далее';
}
function nextOnboard(){
  if(obIdx < OB_STEPS.length-1){ obIdx++; renderOnboard(); }
  else closeOnboard();
}
function closeOnboard(){
  document.getElementById('onboard').classList.add('hide');
  try{ localStorage.setItem(ONBOARD_KEY, '1'); }catch(e){}
  setTimeout(()=>document.getElementById('onboard').style.display='none', 300);
}

/* ============================================================
   БЭКАП
   ============================================================ */
function exportBackup(){
  try{
    const payload = {
      _app: 'massBuilder',
      _v: STATE_VERSION,
      _exported: new Date().toISOString(),
      state: state
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = 'massBuilder-backup-' + d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
    try{ localStorage.setItem(LS_LAST_BACKUP, new Date().toISOString()); }catch(e){}
    toast('Бэкап сохранён');
    updateBackupInfo();
  }catch(e){
    console.warn('export fail', e);
    toast('Не удалось сохранить');
  }
}
function exportClientBackup(){
  if(!isReadOnly() || !trainerData || !activeClient){
    toast('Клиент не выбран');
    return;
  }
  try{
    const payload = {
      _app: 'massBuilder',
      _v: STATE_VERSION,
      _exported: new Date().toISOString(),
      _client: activeClient.name,
      _clientPath: `${activeClient.owner}/${activeClient.repo}/${activeClient.file}`,
      state: trainerData
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const safeName = (activeClient.name || 'client').replace(/[^a-zа-я0-9_-]/gi,'_');
    a.href = url;
    a.download = 'massBuilder-' + safeName + '-' +
      d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(()=>URL.revokeObjectURL(url), 1000);

    const info = document.getElementById('clientBackupInfo');
    if(info){
      info.textContent = 'Бэкап сохранён: ' + a.download;
      info.className = 'backupinfo';
    }
    toast('Бэкап клиента сохранён');
  }catch(e){
    console.warn('export client fail', e);
    toast('Не удалось сохранить');
  }
}

function updateBackupInfo(){
  const info = document.getElementById('backupInfo');
  if(!info) return;
  let last = null;
  try{ last = localStorage.getItem(LS_LAST_BACKUP); }catch(e){}
  if(!last){
    info.textContent = 'Бэкап ещё не делал';
    info.className = 'backupinfo warn';
  } else {
    const d = new Date(last);
    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
    let txt;
    if(days <= 0) txt = 'сегодня, ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    else if(days === 1) txt = 'вчера';
    else if(days < 7) txt = days + ' дн. назад';
    else txt = days + ' дн. назад · пора сделать';
    info.textContent = 'Последний бэкап: ' + txt;
    info.className = 'backupinfo' + (days >= 7 ? ' warn' : '');
  }
  const btn = document.getElementById('btnAutoRestore');
  if(!btn) return;
  let auto = null;
  try{ auto = JSON.parse(localStorage.getItem(LS_AUTO) || 'null'); }catch(e){}
  if(auto && auto._date === todayKey()){
    btn.disabled = true;
    btn.textContent = '⏪ Откатить на утро (недоступно сегодня)';
  } else if(auto && auto.state){
    btn.disabled = false;
    btn.textContent = '⏪ Откатить на ' + (auto._date ? fmtDateShort(auto._date) : 'прошлый раз');
  } else {
    btn.disabled = true;
    btn.textContent = '⏪ Откатить (снимка нет)';
  }
}
function importBackup(file){
  const reader = new FileReader();
  reader.onload = (ev)=>{
    try{
      const data = JSON.parse(ev.target.result);
      if(data && data.profile && data.meals && !data.state){ Object.assign(data,{_app:"massBuilder",state:JSON.parse(JSON.stringify(data))}); }
      if(!data || data._app !== 'massBuilder' || !data.state){
        toast('Это не бэкап massBuilder');
        return;
      }
      const exp = data._exported ? new Date(data._exported).toLocaleString('ru-RU') : 'неизвестно';
      const ok = confirm(
        'Восстановить данные из бэкапа?\n\n' +
        'Файл: ' + file.name + '\n' +
        'Экспортирован: ' + exp + '\n\n' +
        'Все текущие данные будут ЗАМЕНЕНЫ. Продолжить?'
      );
      if(!ok) return;
      try{ localStorage.setItem(LS_BEFORE_IMPORT, JSON.stringify(state)); }catch(e){toast("Не удалось создать резервную копию. Сначала экспортируй дневник.");return;}
      state = Object.assign({
        _v: STATE_VERSION,
        meals:{}, extras:{}, water:{}, vitamins:{}, weights:{}, modes:{},
        profile:{ name:'Виталик', height:180, target:75, weight:67.5, startWeight:67.5, goal:'gain', theme:'dark', shift:0 },
        customFoods:[]
      }, data.state);
      state._v = STATE_VERSION;
      state.profile = Object.assign({name:'Виталик',height:180,target:75,weight:67.5,startWeight:67.5,goal:'gain',theme:'dark',shift:0}, data.state.profile||{});      
      saveStateImmediate();
      applyTheme();
      renderAll();
      toast('Восстановлено');
      closeMenu();
    }catch(e){
      console.warn('import fail', e);
      toast('Ошибка чтения файла');
    }
  };
  reader.readAsText(file);
}
function autoSnapshot(){
  try{
    const last = JSON.parse(localStorage.getItem(LS_AUTO) || 'null');
    if(last && last._date === todayKey()) return;
    const snap = {
      _app: 'massBuilder',
      _auto: true,
      _v: STATE_VERSION,
      _date: todayKey(),
      _savedAt: new Date().toISOString(),
      state: state
    };
    localStorage.setItem(LS_AUTO, JSON.stringify(snap));
  }catch(e){}
}
function autoRestore(){
  try{
    const auto = JSON.parse(localStorage.getItem(LS_AUTO) || 'null');
    if(!auto || !auto.state){ toast('Снимка нет'); return; }
    const ok = confirm(
      'Восстановить данные из автоснимка?\n\n' +
      'Снимок от: ' + (auto._date ? fmtDateShort(auto._date) : '?') + '\n\n' +
      'Все текущие данные будут ЗАМЕНЕНЫ. Продолжить?'
    );
    if(!ok) return;
    try{ localStorage.setItem(LS_BEFORE_IMPORT, JSON.stringify(state)); }catch(e){toast("Не удалось создать резервную копию. Сначала экспортируй дневник.");return;}
    state = Object.assign({}, auto.state, {_v: STATE_VERSION});
   state.profile = Object.assign({name:'Виталик',height:180,target:75,weight:67.5,startWeight:67.5,goal:'gain',theme:'dark',shift:0}, auto.state.profile||{});
    saveStateImmediate();
    applyTheme();
    renderAll();
    toast('Откатились на ' + auto._date);
    closeMenu();
  }catch(e){
    toast('Не удалось');
  }
}

/* ============================================================
   МЕНЮ
   ============================================================ */
function renderFoodAudit(){const S=getActiveState(),ro=isReadOnly(),el=document.getElementById(ro?'foodAuditClient':'foodAuditSelf');if(!el)return;el.innerHTML='';const invalid=(S.customFoods||[]).filter(foodInvalid);if(!invalid.length){el.innerHTML='<details class="chartcard"><summary>Проверка продуктов · ошибок нет</summary><p class="mb-muted">Проверены пользовательские продукты.</p></details>';return;}if(invalid.length){const box=document.createElement('div');box.className='chartcard';box.innerHTML='<h3>⚠️ Проверка продуктов</h3><p class="mb-muted">Ошибочные продукты исключены из выбора. История не изменена. Введи данные с этикетки на 100 г.</p>'+invalid.map((f,i)=>`<details><summary>${safeText(f.name)}</summary><div class="mb-fields">${[['kcal','Ккал'],['protein','Белки'],['fat','Жиры'],['carbs','Углеводы']].map(([k,n])=>`<label>${n}<input type="number" step="0.1" data-fix="${i}-${k}" value="${Number(f[k])||0}" ${ro?'disabled':''}></label>`).join('')}</div><button class="mb-btn" data-fixsave="${i}" ${ro?'disabled':''}>Исправить продукт</button></details>`).join('');el.append(box);box.querySelectorAll('[data-fixsave]').forEach(b=>b.onclick=()=>{if(ro)return;const i=+b.dataset.fixsave,f=invalid[i],n=Object.fromEntries(['kcal','protein','fat','carbs'].map(k=>[k,+box.querySelector(`[data-fix="${i}-${k}"]`).value]));if(!validateFood(n,100))return;Object.assign(f,n);saveStateImmediate();renderAll();renderFoodAudit();});}}
function openMenu(){
  renderFoodAudit();settings89();historicalAudit89();
  const inClient = isReadOnly();
  if(!inClient) renderMealSettings88();

  const selfBox = document.getElementById('settingsSelf');
  const clientBox = document.getElementById('settingsClient');
  if(selfBox) selfBox.style.display = inClient ? 'none' : '';
  if(clientBox) clientBox.style.display = inClient ? '' : 'none';

  if(inClient){
    // Режим клиента
    const tp = (trainerData && trainerData.profile) || {};
    const safeSet = (id, val) => { const el = document.getElementById(id); if(el) el.value = (val==null?'':val); };
    safeSet('pcName',   tp.name   || '—');
    safeSet('pcHeight', tp.height || '');
    safeSet('pcTarget', tp.target || '');
    safeSet('pcWeight', tp.weight || '');
   safeSet('pcStartWeight', tp.startWeight || '');
    const sel = document.getElementById('pcGoal');
    if(sel) sel.value = tp.goal || 'gain';

    const nameEl = document.getElementById('trainerClientName');
    if(nameEl && activeClient) nameEl.textContent = activeClient.name || '—';
    const pathEl = document.getElementById('trainerClientPath');
    if(pathEl && activeClient) pathEl.textContent = `${activeClient.owner}/${activeClient.repo}/${activeClient.file}`;
  } else {
    // Свой режим
    const p = state.profile;
    document.getElementById('pName').value = p.name || 'Виталик';
    document.getElementById('pHeight').value = p.height;
    document.getElementById('pGoal').value = p.goal || 'gain';
    document.getElementById('pTarget').value = p.target;
   document.getElementById('pWeight').value = p.weight || 67.5;
    const pStartEl = document.getElementById('pStartWeight');
    if(pStartEl) pStartEl.value = p.startWeight || p.weight || 67.5;
    document.getElementById('pTheme').value = p.theme || 'dark';
    document.getElementById('pShift').value = p.shift || 0;
    updateBackupInfo();

    const cfg = getSyncCfg();
    if(cfg.owner) document.getElementById('syncOwner').value = cfg.owner;
    if(cfg.repo) document.getElementById('syncRepo').value = cfg.repo;
    if(cfg.file) document.getElementById('syncFile').value = cfg.file;
    if(cfg.token) document.getElementById('syncToken').value = cfg.token;
    updateSyncInfo(null);

    loadTrainerSettings();
    const tmCheck = document.getElementById('trainerMode');
    if(tmCheck) tmCheck.checked = trainerMode;
    const tmBlock = document.getElementById('trainerBlock');
    if(tmBlock) tmBlock.style.display = trainerMode ? 'block' : 'none';
    const tmToken = document.getElementById('trainerToken');
    if(tmToken) tmToken.value = getTrainerToken();
    renderClientsList('clientsList');
  }

  document.getElementById('menuOverlay').classList.add('on');
}
function closeMenu(){ document.getElementById('menuOverlay').classList.remove('on'); }

/* ============================================================
   СОБЫТИЯ
   ============================================================ */
function bindBaseEvents(){
  document.getElementById('dayPrev').onclick = ()=>{
    const d = addDays(currentKey(), -1);
    activeDate = d;
    stripAnchor = d;
    renderAll();
  };
  document.getElementById('dayNext').onclick = ()=>{
    const d = addDays(currentKey(), 1);
    activeDate = d;
    stripAnchor = d;
    renderAll();
  };
  document.getElementById('btnToday').onclick = ()=>{
    activeDate = todayKey();
    stripAnchor = todayKey();
    renderAll();
    toast('Сегодня');
  };

  document.getElementById('scaleSeg').onchange = e=>{chartScale=+e.target.value; prefSet('massBuilderV6_chartScale',chartScale); renderProgress();};

  document.getElementById('btnCalendar').onclick = openCalendar;
  document.getElementById('calClose').onclick = closeCalendar;
  document.getElementById('calOverlay').onclick = (e)=>{ if(e.target.id==='calOverlay') closeCalendar(); };
  document.getElementById('calTitle').onclick = ()=>{ monthPickerOpen = !monthPickerOpen; renderCalendar(); };
  document.getElementById('calPrev').onclick = ()=>{ calMonth--; if(calMonth<0){ calMonth=11; calYear--; } renderCalendar(); };
  document.getElementById('calNext').onclick = ()=>{ calMonth++; if(calMonth>11){ calMonth=0; calYear++; } renderCalendar(); };
  document.getElementById('calToday').onclick = ()=>{ activeDate = todayKey(); stripAnchor = todayKey(); closeCalendar(); renderAll(); };
  document.getElementById('calYesterday').onclick = ()=>{ activeDate = addDays(todayKey(),-1); stripAnchor = activeDate; closeCalendar(); renderAll(); };
  document.getElementById('calTomorrow').onclick = ()=>{ activeDate = addDays(todayKey(),1); stripAnchor = activeDate; closeCalendar(); renderAll(); };

  document.querySelectorAll('#modeSeg button').forEach(b=>{
    b.onclick = ()=>{
      if(isReadOnly()){ toast('Режим просмотра'); return; }
      const date = currentKey();
      setMode(date, b.dataset.mode);
      if(date !== todayKey()) toast('Режим для '+fmtDateShort(date));
      renderAll();
    };
  });

  document.querySelectorAll('.tabbar button').forEach(b=>{
    b.onclick = ()=>{
      const tab = b.dataset.tab;
      if(tab === 'settings'){ openMenu(); return; }
      document.querySelectorAll('.tabbar button').forEach(x=>x.classList.remove('on'));
      document.querySelectorAll('.tabpage').forEach(x=>x.classList.remove('on'));
      b.classList.add('on');
      document.getElementById({today:'tabToday',progress:'tabProgress',body:'tabBody',strength:'tabStrength'}[tab]).classList.add('on');
      window.scrollTo(0, 0);
      if(tab==='progress') renderProgress();
      if(tab==='body') renderBodyProgress();
      if(tab==='strength') renderStrength89();
    };
  });

  document.getElementById('foodClose').onclick = closeFoodModal;
  document.getElementById('foodOverlay').onclick = (e)=>{ if(e.target.id==='foodOverlay') closeFoodModal(); };
  document.getElementById('foodSearch').oninput = (e)=> renderFoodList(e.target.value);
  document.getElementById('btnCustomToggle').onclick = ()=>{
    const b = document.getElementById('customBlock');
    b.style.display = b.style.display==='none'?'block':'none';
  };
  document.getElementById('cfAdd').onclick = ()=>{
    const name = document.getElementById('cfName').value.trim();
    if(['cfKcal','cfProtein','cfFat','cfCarbs'].some(id=>!document.getElementById(id).value.trim())){toast('Заполни все поля КБЖУ, включая нули');return;}
    const kcal = +document.getElementById('cfKcal').value||0;
    const protein = +document.getElementById('cfProtein').value||0;
    const fat = +document.getElementById('cfFat').value||0;
    const carbs = +document.getElementById('cfCarbs').value||0;
    const portion = +document.getElementById('cfPortion').value||100;
    if(!name){ toast('Введи название'); return; }
    if(portion<1||portion>5000){toast("Проверь порцию");return;}
    if(isReadOnly() || !validateFood({kcal,protein,fat,carbs},100)) return;
    const save = document.getElementById('cfSave').checked;
    if(save && allFoods().some(f=>foodKey89(f)===foodKey89({name,kcal,protein,fat,carbs}))){toast('Такой продукт уже есть');return;}
    if(save){ state.customFoods.push({name,kcal,protein,fat,carbs,defaultPortion:portion}); saveState(); }
    closeFoodModal();
    openPortion({name,kcal,protein,fat,carbs,defaultPortion:portion});
    portionMealId = currentMealId;
  };

  document.getElementById('portionClose').onclick = closePortion;
  document.getElementById('portionOverlay').onclick = (e)=>{ if(e.target.id==='portionOverlay') closePortion(); };
  document.getElementById('portionInput').oninput = updatePortionPreview; document.querySelectorAll('[data-factor]').forEach(b=>b.onclick=()=>{if(!portionFood)return;document.getElementById('portionInput').value=Math.round((portionFood.defaultPortion||100)*+b.dataset.factor);updatePortionPreview();});
  document.getElementById('portionInput').addEventListener('keydown', (e)=>{
    if(e.key === 'Enter'){ e.preventDefault(); document.getElementById('portionAdd').click(); }
  });
  document.getElementById('portionPlus').onclick = ()=>{
    const inp = document.getElementById('portionInput');
    const step = (portionFood && portionFood.small) ? 10 : 50;
    inp.value = (+inp.value || 0) + step;
    updatePortionPreview();
  };
  document.getElementById('portionMinus').onclick = ()=>{
    const inp = document.getElementById('portionInput');
    const step = (portionFood && portionFood.small) ? 10 : 50;
    inp.value = Math.max(1, (+inp.value || 0) - step);
    updatePortionPreview();
  };
  document.getElementById('portionAdd').onclick = ()=>{
    if(!portionFood) return;
    let p = Math.max(1, +document.getElementById('portionInput').value || 100);
    if(p > 5000) p = 5000;
    const coef = p/100;
    const addedName = portionFood.name;
    addExtra(portionMealId, portionFood.name,
      portionFood.kcal * coef, portionFood.protein * coef,
      portionFood.fat * coef, portionFood.carbs * coef, p);
    closePortion();
    closeFoodModal();
    toast('Добавлено: '+addedName+' · '+p+' г');
  };

  document.getElementById('editClose').onclick = closeEditExtra;
  document.getElementById('editOverlay').onclick = (e)=>{ if(e.target.id==='editOverlay') closeEditExtra(); };
  document.getElementById('edSave').onclick = ()=>{
    if(!editingExtra) return;
    const { mealId, idx } = editingExtra;
    const date = currentKey();
    const S = getActiveState();
    const day = S.extras[date];
    const arr = day && day[mealId];
    if(!arr || !arr[idx]) return;
    if(isReadOnly() || !validateFood({kcal:+document.getElementById('edKcal').value,protein:+document.getElementById('edProtein').value,fat:+document.getElementById('edFat').value,carbs:+document.getElementById('edCarbs').value},arr[idx].portion||null)) return;
    invalidateComplete();
    arr[idx] = {
      name: document.getElementById('edName').value.trim() || arr[idx].name,
      kcal: Math.round(+document.getElementById('edKcal').value || 0),
      protein: Math.round((+document.getElementById('edProtein').value || 0) * 10) / 10,
      fat: Math.round((+document.getElementById('edFat').value || 0) * 10) / 10,
      carbs: Math.round((+document.getElementById('edCarbs').value || 0) * 10) / 10,
      portion: arr[idx].portion || null
    };
    saveState(); closeEditExtra(); renderAll(); toast('Изменено');
  };

  document.getElementById('menuClose').onclick = closeMenu;
  document.getElementById('menuOverlay').onclick = (e)=>{ if(e.target.id==='menuOverlay') closeMenu(); };
  document.getElementById('profSave').onclick = ()=>{
    if(isReadOnly()){ toast('Режим просмотра'); return; }
    const p = state.profile;
    p.name = document.getElementById('pName').value.trim() || 'Виталик';
    p.height = +document.getElementById('pHeight').value || 180;
    p.goal = document.getElementById('pGoal').value || 'gain';
    p.target = +document.getElementById('pTarget').value || 75;
       p.weight = +document.getElementById('pWeight').value || 67.5;
    const startEl = document.getElementById('pStartWeight');
    p.startWeight = startEl ? (+startEl.value || p.weight) : p.weight;
    p.theme = document.getElementById('pTheme').value || 'dark';
    p.shift = +document.getElementById('pShift').value || 0;
    saveState(); applyTheme(); renderAll();
    closeMenu();
    toast('Сохранено');
  };

  /* --- Sync --- */
  document.getElementById('btnSyncNow').onclick = ()=>{
    const c = getSyncCfg();
    c.owner = document.getElementById('syncOwner').value.trim();
    c.repo = document.getElementById('syncRepo').value.trim();
    c.file = document.getElementById('syncFile').value.trim();
    c.token = document.getElementById('syncToken').value.trim();
    setSyncCfg(c);
    syncNow(false);
  };
  document.getElementById('btnSyncCheck').onclick = async ()=>{
    const c = getSyncCfg();
    c.owner = document.getElementById('syncOwner').value.trim();
    c.repo = document.getElementById('syncRepo').value.trim();
    c.file = document.getElementById('syncFile').value.trim();
    c.token = document.getElementById('syncToken').value.trim();
    setSyncCfg(c);
    try{
      const cur = await ghGetFile(c);
      toast(cur.sha ? 'Связь есть, файл найден ✓' : 'Связь есть, файл пуст');
    }catch(e){
      toast(syncErrorText(e));
    }
  };
  document.getElementById('btnSyncClear').onclick = ()=>{
    if(!confirm('Забыть токен и настройки синхронизации?')) return;
    setSyncCfg({});
    document.getElementById('syncToken').value = '';
    updateSyncInfo(null);
    toast('Токен забыт');
  };

  /* --- Trainer mode --- */
  loadTrainerSettings();
  const tmCheck = document.getElementById('trainerMode');
  const tmBlock = document.getElementById('trainerBlock');
  const tmToken = document.getElementById('trainerToken');
  if(tmCheck) tmCheck.checked = trainerMode;
  if(tmBlock) tmBlock.style.display = trainerMode ? 'block' : 'none';
  if(tmToken) tmToken.value = getTrainerToken();

  if(tmCheck) tmCheck.onchange = ()=>{
    trainerMode = tmCheck.checked;
    if(tmBlock) tmBlock.style.display = trainerMode ? 'block' : 'none';
    if(!trainerMode){ activeClient=null; trainerData=null; trainerRequest++; }
    saveTrainerSettings();
    renderClientsList();
    applyTrainerView();
  };
  if(tmToken) tmToken.onchange = ()=> setTrainerToken(tmToken.value.trim());

  const addClientBtn = document.getElementById('btnAddClient');
  if(addClientBtn) addClientBtn.onclick = ()=>{
    const name = document.getElementById('clientName').value.trim();
    const owner = document.getElementById('clientOwner').value.trim();
    const repo = document.getElementById('clientRepo').value.trim();
    const file = document.getElementById('clientFile').value.trim();
    if(!name || !owner || !repo || !file){ toast('Заполни все поля'); return; }
    clients.push({name, owner, repo, file});
    saveTrainerSettings();
    document.getElementById('clientName').value='';
    document.getElementById('clientOwner').value='';
    document.getElementById('clientRepo').value='';
    document.getElementById('clientFile').value='';
    renderClientsList();
    applyTrainerView();
    toast('Клиент добавлен');
  };

  const clientPicker = document.getElementById('clientPicker');
  if(clientPicker){
    clientPicker.onchange = ()=>{
      const val = clientPicker.value;
      if(!val){ exitTrainerMode(); return; }
      const c = clients.find(x=>`${x.owner}/${x.repo}/${x.file}` === val);
      if(c) enterTrainerMode(c);
    };
  }

  document.getElementById('btnExport').onclick = exportBackup;
  document.getElementById('btnImport').onclick = ()=> document.getElementById('fileInput').click();
  document.getElementById('fileInput').onchange = (e)=>{
    const f = e.target.files && e.target.files[0];
    if(f) importBackup(f);
    e.target.value = '';
  };
  document.getElementById('btnAutoRestore').onclick = autoRestore;

  /* --- Кнопки в режиме клиента --- */
  const btnExportClient = document.getElementById('btnExportClient');
  if(btnExportClient) btnExportClient.onclick = exportClientBackup;

  const btnExitTrainer = document.getElementById('btnExitTrainer');
  if(btnExitTrainer) btnExitTrainer.onclick = ()=>{
    exitTrainerMode();
    closeMenu();
  };
  document.getElementById('btnSaveWeight').onclick = ()=>{
    if(isReadOnly()){ toast('Режим просмотра'); return; }
    const cur = currentKey();
    if(cur>todayKey()){toast('Нельзя записать вес на будущую дату');return;}
    const v = Number(document.getElementById('weightInput').value.replace(',','.'));
    if(!v || v<=0){ toast('Введи вес'); return; }
    if(v < 30 || v > 250){ toast('Вес 30–250 кг'); return; }
    const existing = !!state.weights[cur];
    state.weights[cur] = v;
    state.profile.weight = v;
    saveStateImmediate();
    renderProgress(); renderHeader();
    toast(existing ? 'Вес изменён: '+v+' кг' : 'Вес записан: '+v+' кг'); pulse85(); if(!existing) achievement85();
  };

  document.getElementById('obNext').onclick = nextOnboard;
  document.getElementById('obSkip').onclick = closeOnboard;

  document.querySelectorAll('.sheet').forEach(sheet=>{
    let startY = 0, curY = 0, dragging = false;
    sheet.addEventListener('touchstart', (e)=>{
      if(sheet.scrollTop > 0) return;
      startY = e.touches[0].clientY; dragging = true;
      sheet.style.transition = 'none';
    }, {passive:true});
    sheet.addEventListener('touchmove', (e)=>{
      if(!dragging) return;
      curY = e.touches[0].clientY;
      const dy = curY - startY;
      if(dy > 0) sheet.style.transform = 'translateY('+dy+'px)';
    }, {passive:true});
    sheet.addEventListener('touchend', ()=>{
      if(!dragging) return;
      const dy = curY - startY;
      sheet.style.transition = '';
      sheet.style.transform = '';
      if(dy > 100){
        const ov = sheet.closest('.overlay');
        if(ov) ov.classList.remove('on');
      }
      dragging = false;
    });
  });

  window.addEventListener('beforeunload', ()=>{ saveStateImmediate(); });
  document.addEventListener('visibilitychange', ()=>{
    if(document.visibilityState === 'hidden') saveStateImmediate();
  });
  window.addEventListener('pagehide', ()=>{ saveStateImmediate(); });

  renderClientsList();
  applyTrainerView();
}

/* ============================================================
   СОБЫТИЯ — делегирование на список приёмов
   ============================================================ */
let mealEventsBound = false;
function bindMealEvents(){
  if(mealEventsBound) return;
  mealEventsBound = true;
  const wrap = document.getElementById('mealsWrap');

  wrap.addEventListener('click', (ev)=>{
    if(isReadOnly()) return;
    const t = ev.target;

    const pill = t.closest('.pill');
    if(pill){
      const mealId = pill.dataset.meal;
      const v = pill.dataset.variant;
      const date = currentKey();
      const md = ensureMealData(date, mealId);
      if(md._activeVariant === v) return;
      if(Object.values(md[md._activeVariant]||{}).some(Boolean)&&!confirm('Сменить вариант? Отметки текущего варианта будут сброшены.'))return;
      meals88().find(x=>x.id===mealId).variants.forEach(vr=>{ md[vr.id] = {}; });
      md._activeVariant = v; invalidateComplete();
      saveState(); renderAll();
      const mealName = meals88().find(x=>x.id===mealId).variants.find(x=>x.id===v).name;
      toast('Вариант: '+mealName+' · галочки сброшены');
      return;
    }

    const wbtn = t.closest('[data-wa]');
    if(wbtn && !wbtn._longpressed){
      const mealId = wbtn.dataset.wa;
      const delta = +wbtn.dataset.delta;
      const cur = getWater(currentKey(), mealId);
      const next = Math.max(0, cur + delta);
      setWater(currentKey(), mealId, next);
      updateMealWaterRow(mealId);
      renderBarsAndTotals();
      vibrate(8);
      return;
    }
    if(wbtn) wbtn._longpressed = false;

    const item = t.closest('.item');
    if(item){
      if(t.closest('.del')) return;
      const date = currentKey();
      const mealId = item.dataset.meal;
      const itemId = item.dataset.item;
      const md = ensureMealData(date, mealId);
      const v = md._activeVariant;
      if(!md[v]) md[v]={};
      md[v][itemId] = !md[v][itemId]; invalidateComplete();
      item.classList.toggle('done', !!md[v][itemId]);
      saveState();
      updateMealKcal(mealId);
      renderBarsAndTotals();
      vibrate(5);
      return;
    }

    const del = t.closest('.extra .del');
    if(del){
      ev.stopPropagation();
      const date = currentKey();
      const mealId = del.dataset.meal;
      const idx = +del.dataset.idx;
      const S = getActiveState();
      const day = S.extras[date];
      const arr = day && day[mealId];
      if(!arr) return;
      const removed=arr.splice(idx,1)[0]; if(!removed)return; undo88={date,mealId,idx,removed,owner:S}; invalidateComplete(); saveState(); renderAll(); showUndo88();
      return;
    }

    const edit = t.closest('[data-edit-meal]');
    if(edit){
      openEditExtra(edit.dataset.editMeal, +edit.dataset.editIdx);
      return;
    }

    const addBtn = t.closest('[data-add]');
    if(addBtn){
      openFoodModal(addBtn.dataset.meal);
      return;
    }
  });

  let lpTimer = null, lpInterval = null, lpTarget = null, lpStarted = false;
  const startLP = (el)=>{
    lpStarted = false;
    lpTimer = setTimeout(()=>{
      lpStarted = true;
      el._longpressed = true;
      vibrate(15);
      const delta = +el.dataset.delta;
      lpInterval = setInterval(()=>{
        const mealId = el.dataset.wa;
        const cur = getWater(currentKey(), mealId);
        const next = Math.max(0, cur + delta);
        if(next === cur){ stopLP(); return; }
        setWater(currentKey(), mealId, next);
        updateMealWaterRow(mealId);
        renderBarsAndTotals();
      }, 250);
    }, 500);
  };
  const stopLP = ()=>{
    if(lpTimer){ clearTimeout(lpTimer); lpTimer = null; }
    if(lpInterval){ clearInterval(lpInterval); lpInterval = null; }
    if(lpTarget && lpStarted){ lpTarget._longpressed = true; setTimeout(()=>{ lpTarget._longpressed = false; }, 50); }
    lpTarget = null;
  };

  wrap.addEventListener('touchstart', (ev)=>{
    if(isReadOnly()) return;
    const wbtn = ev.target.closest('[data-wa]');
    if(!wbtn) return;
    lpTarget = wbtn;
    startLP(wbtn);
  }, {passive:true});
  wrap.addEventListener('touchend', stopLP, {passive:true});
  wrap.addEventListener('touchcancel', stopLP, {passive:true});
  wrap.addEventListener('touchmove', stopLP, {passive:true});

  wrap.addEventListener('mousedown', (ev)=>{
    if(isReadOnly()) return;
    const wbtn = ev.target.closest('[data-wa]');
    if(!wbtn) return;
    lpTarget = wbtn;
    startLP(wbtn);
  });
  wrap.addEventListener('mouseup', stopLP);
  wrap.addEventListener('mouseleave', stopLP);
}

/* ============================================================
   INIT
   ============================================================ */
function foodInvalid(f){return [f.kcal,f.protein,f.fat,f.carbs].some(x=>x===null||x===undefined||String(x).trim()===''||!Number.isFinite(+x)||+x<0)||(+f.protein + +f.fat + +f.carbs)>100.1||+f.kcal>900;}
function safeText(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function nutritionTargets(S){const n=S.profile.nutrition||{};const k=+n.k||3000,p=+n.p||150,f=+n.f||90;return {k,p,f,c:Math.max(0,Math.round((k-4*p-9*f)/4)),w:+n.w||2500};}
function validateFood(f,portion){const a=[f.kcal,f.protein,f.fat,f.carbs];if(a.some(x=>!Number.isFinite(x)||x<0)||(portion&&f.kcal>9*portion+1)||(portion&&f.protein+f.fat+f.carbs>portion+0.1)){toast('Проверь БЖУ: масса компонентов превышает порцию или число неверно');return false;}const calc=4*f.protein+9*f.fat+4*f.carbs;return Math.abs(calc-f.kcal)<=Math.max(35*(portion||100)/100,f.kcal*.25)||confirm('Калорийность заметно отличается от БЖУ. Сверь этикетку. Сохранить?');}
function invalidateComplete(){if(!isReadOnly()&&state.completeDays) delete state.completeDays[currentKey()];}
function completeSignature(d){const t=sumDay(d);return [t.k,t.p,t.f,t.c].join('|');}
function isComplete(d){return getActiveState().completeDays?.[d]===completeSignature(d);}
function foodSuggestions(t,goal){let dk=goal.k-t.k,dp=goal.p-t.p,df=goal.f-t.f,dc=goal.c-t.c;if(dk<100)return [];const pool=allFoods().filter(f=>f.kcal>0&&(foodRank(f.name)>0||/Рис \(варёный\)|Овсянка \(сухая\)|Творог 5%|Банан|Гречка \(варёная\)|Куриная грудка|Хлеб ржаной|Молоко/.test(f.name)));return pool.map(f=>{let grams=Math.min(f.defaultPortion||100,Math.floor(dk/f.kcal*100/10)*10);let q=grams/100;return {f,grams,k:f.kcal*q,p:f.protein*q,fat:f.fat*q,c:f.carbs*q,score:Math.min(Math.max(dp,0),f.protein*q)*2+Math.min(Math.max(dc,0),f.carbs*q)-Math.max(0,f.fat*q-Math.max(df,0))*3};}).filter(x=>x.grams>=20&&x.k>=50).sort((a,b)=>b.score-a.score).slice(0,3);}
function renderNutrition(){const el=document.getElementById('nutritionAdvice');if(!el)return;const d=currentKey(),t=sumDay(d),g=targets(d),done=isComplete(d),ro=isReadOnly();const suggestions=d===todayKey()&&!done?foodSuggestions(t,g):[];el.innerHTML=`<h3>🍽️ Помощник питания</h3><div class="mb-muted">${done?'Рацион отмечен полным':'Данные предварительные: учитывается только записанная еда'}</div><label class="mb-check"><input type="checkbox" id="mbComplete" ${done?'checked':''} ${ro||d>todayKey()?'disabled':''}> Вся еда за день внесена</label><div class="mb-summary">${t.k>g.k?`Записано на ${fmt(t.k-g.k)} ккал выше ориентира. Не компенсируй пропуском еды.`:`До ориентира: ${fmt(g.k-t.k)} ккал`} · Б ${fmt(Math.max(0,g.p-t.p))} г · У ${fmt(Math.max(0,g.c-t.c))} г</div>${t.f>g.f?' <p class="mb-muted">Жиры выше ориентира. Для следующего приёма можно выбрать менее жирное блюдо.</p>':''}${suggestions.length?'<div class="mb-muted">Варианты на выбор (не суммируются). Если уже ел — сначала внеси запись. Не обязательно добирать норму любой ценой.</div>'+suggestions.slice(0,2).map(x=>`<div class="mb-line"><span>${safeText(x.f.name)} · ${x.grams} г<small>Б ${fmt(x.p)} · Ж ${fmt(x.fat)} · У ${fmt(x.c)}</small></span><b>${fmt(x.k)} ккал</b></div>`).join(''):''}`;el.querySelector('#mbComplete').onchange=e=>{if(ro)return;state.completeDays??={};if(e.target.checked&&t.k>0)state.completeDays[d]=completeSignature(d);else delete state.completeDays[d];saveState();renderNutrition();renderFinish89();};}
const BODY_FIELDS=[['shoulder','Плечевой обхват'],['chest','Грудь'],['waist','Талия'],['hips','Ягодицы'],['armL','Бицепс левый'],['armR','Бицепс правый'],['foreL','Предплечье левое'],['foreR','Предплечье правое'],['thighL','Бедро левое'],['thighR','Бедро правое'],['calfL','Голень левая'],['calfR','Голень правая']];
function trendAdvice(S,end){const keys=Object.keys(S.weights||{}).filter(d=>d<=end&&d>=addDays(end,-35)&&Number.isFinite(+S.weights[d])).sort();if(keys.length<4)return {msg:'Нужно минимум четыре еженедельных взвешивания.',delta:0};const span=(parseKey(keys.at(-1))-parseKey(keys[0]))/86400000;if(span<21||keys.at(-1)<addDays(end,-10))return {msg:'Нужны свежие записи за 3–5 недель.',delta:0};const rate=(S.weights[keys.at(-1)]-S.weights[keys[0]])*28/span;const days=Array.from({length:28},(_,i)=>addDays(end,-i)).filter(isComplete);let msg=`Темп за 4 недели (оценка): ${rate.toFixed(2)} кг. Полных дней питания: ${days.length}/28.`;if(days.length){const avg=days.reduce((a,d)=>a+sumDay(d).k,0)/days.length;msg+=` Среднее по полным дням: ${Math.round(avg)} ккал.`;}if(rate<.5&&days.length>=21&&days.reduce((a,d)=>a+sumDay(d).k,0)/days.length>=nutritionTargets(S).k*.9&&S.profile.goal==='gain')return {msg:msg+' При подтверждённом застое можно добавить 150 ккал.',delta:150};return {msg:msg+(rate>1.6?' Проверь талию и динамику веса; не увеличивай норму автоматически.':days.length<21?' Недостаточно полных записей для изменения нормы.':' Пока сохрани норму.'),delta:0};}
let bodyMetric='chest';
function redrawBodyChart(){
 const el=document.getElementById('bodyProgress'), canvas=el.querySelector('#mbBodyChart');
 if(!canvas)return;
 const records=getActiveState().bodyMeasures||{}, keys=Object.keys(records).filter(k=>k<=currentKey()&&(bodyPeriod==='all'||k>=monthBack(currentKey(),Number(bodyPeriod)))&&Number(records[k]?.[bodyMetric])>0).sort();
 const vals=keys.map(k=>Number(records[k][bodyMetric]));
 el.querySelector('#bodyChartTitle').textContent=BODY_FIELDS.find(([k])=>k===bodyMetric)[1]+' · см';
 el.querySelector('#bodyChartEmpty').hidden=!!keys.length;canvas.style.display=keys.length?'block':'none';
 if(keys.length&&canvas.clientWidth)drawLine(canvas,vals.map((y,x)=>({x,y})),'#00cfa0',keys.map(fmtDateShort),-1,null,null);
 el.querySelector('#bodyDeleteOne').disabled=isReadOnly()||currentKey()>todayKey()||!(Number(records[currentKey()]?.[bodyMetric])>0);
 el.querySelectorAll('[data-metric]').forEach(b=>b.classList.toggle('on',b.dataset.metric===bodyMetric));
}
let bodyPeriod=prefGet('mb84bodyPeriod','all');
const bodyGroups=[['Плечи',['shoulder'],'По выступающим точкам плеч, руки опущены.'],['Грудь',['chest'],'Горизонтально, после спокойного выдоха.'],['Бицепс',['armL','armR'],'В широкой части напряжённой согнутой руки.'],['Талия',['waist'],'Между нижним ребром и тазовой костью, после выдоха.'],['Предплечье',['foreL','foreR'],'В широкой части расслабленной руки.'],['Ягодицы',['hips'],'По наиболее выступающим точкам.'],['Бедро',['thighL','thighR'],'Посередине между паховой складкой и надколенником.'],['Голень',['calfL','calfR'],'В самой широкой части икры.']];
function bodyStats(records,keys,k){const dates=keys.filter(x=>Number(records[x]?.[k])>0),last=dates.at(-1);if(!last)return {value:null,delta:null};const base=bodyPeriod==='all'?dates[0]:dates.find(x=>x>=monthBack(currentKey(),Number(bodyPeriod)));if(bodyPeriod!=='all'&&last<monthBack(currentKey(),Number(bodyPeriod)))return {value:+records[last][k],delta:null};return {value:+records[last][k],delta:base&&base!==last?Math.round((records[last][k]-records[base][k])*10)/10:null};}
function renderBodyTable(el,records,keys){
 const dates=keys.filter(k=>bodyPeriod==='all'||k>=monthBack(currentKey(),Number(bodyPeriod))).reverse();
 const host=el.querySelector('#bodyHistory');
 if(!dates.length){host.textContent='Нет замеров за выбранный период';return;}
 const val=(d,k)=>Number(records[d]?.[k])>0?Number(records[d][k]):null;
 host.innerHTML=`<p class="mb-muted">См · Δ за период · новые даты слева</p><div class="body-table-scroll" tabindex="0" aria-label="История замеров, прокручиваемая таблица"><table class="body-table"><thead><tr><th scope="col">Показатель</th><th scope="col">Δ, см</th>${dates.map(d=>`<th scope="col">${safeText(d.slice(8,10)+"."+d.slice(5,7)+"."+d.slice(2,4))}</th>`).join('')}</tr></thead><tbody>${BODY_FIELDS.map(([k,n])=>{const ds=dates.filter(d=>val(d,k)!==null),delta=ds.length>1?Math.round((val(ds[0],k)-val(ds.at(-1),k))*10)/10:null;return `<tr><th scope="row">${safeText(n.replace("Плечевой обхват","Плечи").replace(/ лев(ый|ое|ая)$/, " Л").replace(/ прав(ый|ое|ая)$/, " П"))}</th><td>${delta===null?'—':(delta>0?'+':'')+delta.toFixed(1)}</td>${dates.map(d=>`<td>${val(d,k)?.toFixed(1)??'—'}</td>`).join('')}</tr>`;}).join('')}</tbody></table></div>`;
}
function renderBodyProgress(){
 const el=document.getElementById('bodyProgress'), S=getActiveState(),d=currentKey(),ro=isReadOnly(),records=S.bodyMeasures||{},keys=Object.keys(records).filter(k=>k<=d).sort(),disabled=ro||d>todayKey();
 const group=i=>{const [name,fields]=bodyGroups[i];return `<section class="body-group" data-group="${i}"><button class="body-name" data-tip="${i}">${name} <span>ⓘ</span></button>${fields.map((k,j)=>{const st=bodyStats(records,keys,k),side=fields.length>1?(j?'П':'Л'):'';return `<div class="body-entry"><div class="body-value"><span>${side?side+' · ':''}${st.value===null?'—':st.value+' см'}</span><span class="body-delta ${k!=='waist'&&st.delta>0?'positive':''}" data-delta="${k}">${st.delta===null?'—':(st.delta>0?'+':'')+st.delta.toFixed(1)}</span></div><input aria-label="${BODY_FIELDS.find(x=>x[0]===k)[1]}, см" data-body="${k}" type="text" inputmode="decimal" maxlength="6" placeholder="—" value="${Number(records[d]?.[k])||''}" ${disabled?'disabled':''}></div>`;}).join('')}</section>`;};
 el.innerHTML=`<div class="chartcard body-card"><h3>Замеры тела <span class="scalehint">раз в месяц</span></h3><div class="body-meta">Последний: ${keys.length?fmtDateRu(keys.at(-1)):'нет замеров'}</div><select id="bodyPeriodSelect" class="body-select" aria-label="Период замеров">${[[1,'1 месяц'],[2,'2 месяца'],[3,'3 месяца'],[4,'4 месяца'],[5,'5 месяцев'],[6,'Полгода'],[9,'9 месяцев'],[12,'1 год'],['all','Всё время']].map(([v,n])=>`<option value="${v}" ${String(v)===bodyPeriod?'selected':''}>${n}</option>`).join('')}</select><div class="body-legend">Текущий обхват · изменение, см</div><div class="body-map"><svg class="body-connectors" aria-hidden="true"></svg><div class="body-side">${[0,2,4,6].map(group).join('')}</div><div class="body-figure"><svg viewBox="0 0 210 502" role="img" aria-label="Места измерения тела"><g fill="var(--card2)" stroke="var(--muted)" stroke-width="1.7" stroke-linejoin="round"><ellipse cx="105" cy="36" rx="25" ry="32"/><path d="M86 62 L84 78 Q65 83 44 94 Q31 104 28 125 L20 185 L12 226 L8 260 Q10 275 18 270 L30 240 L44 201 L58 146 L64 184 L59 223 Q49 248 55 281 L65 342 L70 394 L70 460 L58 480 Q57 490 83 488 L94 475 L99 400 L105 320 L111 400 L116 475 L127 488 Q153 490 152 480 L140 460 L140 394 L145 342 L155 281 Q161 248 151 223 L146 184 L152 146 L166 201 L180 240 L192 270 Q200 275 202 260 L198 226 L190 185 L182 125 Q179 104 166 94 Q145 83 126 78 L124 62 Q105 76 86 62Z"/></g><g fill="none" stroke="var(--line)" stroke-width="1.5"><path d="M61 108 Q83 96 105 112 Q127 96 149 108 M105 112 L105 235 M70 244 Q105 260 140 244"/></g><g fill="none" stroke="#51d9ef" stroke-width="3" stroke-linecap="round"><path class="measure-mark" data-zone="0" tabindex="0" role="button" aria-label="${bodyGroups[0][0]}" d="M34 104 Q105 123 176 104"/><path class="measure-mark" data-zone="1" tabindex="0" role="button" aria-label="${bodyGroups[1][0]}" d="M58 123 Q105 145 152 123"/><path class="measure-mark" data-zone="2" tabindex="0" role="button" aria-label="${bodyGroups[2][0]}" d="M30 166 Q42 178 54 166 M156 166 Q168 178 180 166"/><path class="measure-mark" data-zone="3" tabindex="0" role="button" aria-label="${bodyGroups[3][0]}" d="M65 193 Q105 203 145 193" stroke="#e6b353"/><path class="measure-mark" data-zone="4" tabindex="0" role="button" aria-label="${bodyGroups[4][0]}" d="M15 225 Q26 235 37 225 M173 225 Q184 235 195 225"/><path class="measure-mark" data-zone="5" tabindex="0" role="button" aria-label="${bodyGroups[5][0]}" d="M57 253 Q105 271 153 253"/><path class="measure-mark" data-zone="6" tabindex="0" role="button" aria-label="${bodyGroups[6][0]}" d="M58 295 Q80 309 102 295 M108 295 Q130 309 152 295"/><path class="measure-mark" data-zone="7" tabindex="0" role="button" aria-label="${bodyGroups[7][0]}" d="M70 400 Q85 410 100 400 M110 400 Q125 410 140 400"/></g></svg></div><div class="body-side">${[1,3,5,7].map(group).join('')}</div></div><p id="bodyTip" class="body-tip" aria-live="polite">Нажми на название, чтобы узнать, как измерять. Л — левая, П — правая.</p><div class="body-date">Дата записи: <b>${fmtDateRu(d)}</b></div><button class="mb-btn" id="mbSaveBody" ${disabled?'disabled':''}>Сохранить замеры</button><p class="mb-muted">Утром, без тренировки, в одинаковых условиях. Пустые поля не меняют сохранённые значения. Обхват не равен массе мышц.</p></div><div class="chartcard body-history-card881"><h3>Динамика и история</h3><div id="bodyHistory" class="body-history"></div><details class="body-chart-detail"><summary>График отдельного показателя</summary><select id="bodyMetricSelect" class="body-select" aria-label="Показатель графика">${BODY_FIELDS.map(([k,n])=>`<option value="${k}" ${k===bodyMetric?'selected':''}>${n}</option>`).join('')}</select><h3 id="bodyChartTitle"></h3><p class="body-empty" id="bodyChartEmpty">Нет замеров для этого показателя</p><canvas id="mbBodyChart"></canvas></details><button class="body-delete" id="bodyDeleteOne" ${disabled||!records[d]?'disabled':''}>Удалить выбранный показатель</button><button class="body-delete" id="bodyDelete" ${disabled||!records[d]?'disabled':''}>Удалить замеры выбранной даты</button></div><div id="photo84"></div>`;
 const formCard=el.querySelector('.body-card'),historyCard=el.querySelector('.body-history-card881');
 const period=el.querySelector('#bodyPeriodSelect');historyCard.querySelector('h3').after(period);el.prepend(historyCard);
 const entry=document.createElement('details');entry.className='body-entry-panel881';const summary=document.createElement('summary');summary.textContent='Схема тела и ввод замеров';entry.append(summary);formCard.before(entry);entry.append(formCard);entry.open=!!records[d] && !ro && d===todayKey();
 el.querySelector('#bodyPeriodSelect').onchange=e=>{bodyPeriod=e.target.value;prefSet('mb84bodyPeriod',bodyPeriod);renderBodyProgress();};
 el.querySelectorAll('[data-body]').forEach(i=>{if(!disabled){const draft=prefGet('mb84draft:'+d+':'+i.dataset.body,null);if(draft!==null)i.value=draft;i.oninput=()=>prefSet('mb84draft:'+d+':'+i.dataset.body,i.value);}i.onfocus=()=>{const j=bodyGroups.findIndex(g=>g[1].includes(i.dataset.body));el.querySelector('#bodyTip').textContent=bodyGroups[j][2];el.querySelectorAll('.body-figure .measure-mark').forEach((p,k)=>p.classList.toggle('highlight',k===j));};});
 el.querySelectorAll('[data-tip]').forEach(b=>b.onclick=()=>{const g=bodyGroups[+b.dataset.tip];el.querySelector('#bodyTip').textContent=g[0]+': '+g[2];bodyMetric=g[1][0];el.querySelector('#bodyMetricSelect').value=bodyMetric;redrawBodyChart();});
 el.querySelector('#bodyMetricSelect').onchange=e=>{bodyMetric=e.target.value;redrawBodyChart();};
 el.querySelector('#mbSaveBody').onclick=()=>{if(disabled)return;const obj={...(records[d]||{})};let count=0;for(const i of el.querySelectorAll('[data-body]')){const raw=i.value.trim().replace(',','.');if(!raw)continue;const v=Number(raw);if(!/^\d+(\.\d+)?$/.test(raw)||!Number.isFinite(v)||v<10||v>(['armL','armR','foreL','foreR','calfL','calfR'].includes(i.dataset.body)?100:250)){toast('Проверь обхват в сантиметрах');i.focus();return;}obj[i.dataset.body]=Math.round(v*10)/10;count++;}if(!count){toast('Введи хотя бы один замер');return;}state.bodyMeasures??={};state.bodyMeasures[d]=obj;clearBodyDraft(d);saveStateImmediate();renderBodyProgress();toast('Замеры сохранены');pulse85();};
 el.querySelector('#bodyDeleteOne').onclick=()=>{if(disabled||!records[d]?.[bodyMetric]||!confirm('Удалить выбранный показатель?'))return;delete state.bodyMeasures[d][bodyMetric];if(!Object.keys(state.bodyMeasures[d]).length)delete state.bodyMeasures[d];clearBodyDraft(d);saveStateImmediate();renderBodyProgress();};
 el.querySelector('#bodyDelete').onclick=()=>{if(disabled||!records[d]||!confirm('Удалить все замеры выбранной даты?'))return;delete state.bodyMeasures[d];clearBodyDraft(d);saveStateImmediate();renderBodyProgress();};renderBodyTable(el,records,keys);renderSymmetry89(el,records,keys);el.querySelector('.body-chart-detail').ontoggle=()=>redrawBodyChart();redrawBodyChart();renderPhotos();enhanceBody85(el,records,keys);
}
function renderNutritionProgress(){const el=document.getElementById('nutritionProgress');if(!el)return;const S=getActiveState(),d=currentKey(),ro=isReadOnly(),g=nutritionTargets(S),ad=trendAdvice(S,d>todayKey()?todayKey():d);el.innerHTML=`<details class="chartcard"><summary>Нормы и анализ питания</summary><p class="mb-muted">${safeText(ad.msg)}</p>${S.profile.goal==='gain'?`<div class="mb-fields">${[['k','Калории',g.k],['p','Белок, г',g.p],['f','Жиры, г',g.f],['w','Вода, мл (ориентир)',g.w]].map(([k,n,v])=>`<label>${n}<input id="mb-${k}" type="number" value="${v}" ${ro?'disabled':''}></label>`).join('')}</div><p>Углеводы: ${g.c} г (расчёт из калорий)</p><button class="mb-btn" id="mbSaveNorm" ${ro?'disabled':''}>Сохранить нормы</button>${ad.delta&&!ro?'<button class="mb-btn" id="mbIncrease">Предложение: +150 ккал</button>':''}`:'<p>Индивидуальные нормы доступны в режиме набора массы.</p>'}</details>`;const norm=el.querySelector('#mbSaveNorm');if(norm)norm.onclick=()=>{if(ro)return;const n=Object.fromEntries(['k','p','f','w'].map(k=>[k,+el.querySelector('#mb-'+k).value]));if(n.k<1800||n.k>4500||n.p<80||n.p>220||n.f<45||n.f>160||n.w<500||n.w>5000||n.k-4*n.p-9*n.f<400){toast('Проверь значения норм');return;}recordNorm89(n);saveStateImmediate();renderAll();toast('Нормы сохранены');};const inc=el.querySelector('#mbIncrease');if(inc)inc.onclick=()=>{if(ro||g.k+150>4500||!confirm('Увеличить дневной ориентир на 150 ккал?'))return;recordNorm89({...g,k:g.k+150});saveStateImmediate();renderAll();};}

function drawWeightTrend(points,labels){document.getElementById('weightTrend84')?.remove();if(points.length<3)return;const c=document.getElementById('chartWeight'),w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;const n=points.length,mx=points.reduce((a,p)=>a+p.x,0)/n,my=points.reduce((a,p)=>a+p.y,0)/n,den=points.reduce((a,p)=>a+(p.x-mx)**2,0);if(!den)return;const slope=points.reduce((a,p)=>a+(p.x-mx)*(p.y-my),0)/den;const trend=document.getElementById('weightTrend84')||document.createElement('p');trend.id='weightTrend84';trend.className='mb-muted';trend.textContent='Линейный тренд: '+(slope>=0?'+':'')+Math.round(slope*7000)+' г/нед. (оценка)';c.after(trend);}
function prefGet(k,d){try{const v=localStorage.getItem(k);return v===null?d:JSON.parse(v);}catch{return d;}}
function prefSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch{}}
function monthBack(key,n){const d=parseKey(key),day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()-n);const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,last));return dateKey(d);}
function progressLength(end){if(chartScale===0){const S=getActiveState(),keys=[...Object.keys(S.weights||{}),...Object.keys(S.meals||{}),...Object.keys(S.extras||{}),...Object.keys(S.modes||{})].filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&k<=end).sort();return keys.length?Math.min(3660,Math.max(1,Math.round((parseKey(end)-parseKey(keys[0]))/86400000)+1)):1;}const m={30:1,60:2,90:3,120:4,150:5,180:6,270:9,365:12}[chartScale];return m?Math.round((parseKey(end)-parseKey(monthBack(end,m)))/86400000)+1:Math.max(1,chartScale);}
function clearBodyDraft(d){BODY_FIELDS.forEach(([k])=>{try{localStorage.removeItem('mb84draft:'+d+':'+k);}catch{}});}
function rememberFood(name,portion){state.recentFoods=[{name,portion},...(state.recentFoods||[]).filter(x=>x.name!==name)].slice(0,20);}
function foodRank(name){return (frequency89()[name]||0)+(state.favoriteFoods||[]).includes(name)*100+Math.max(0,20-(state.recentFoods||[]).findIndex(x=>x.name===name))*((state.recentFoods||[]).some(x=>x.name===name)?1:0);}
function mealSnapshot(d,id){const m=meals88().find(x=>x.id===id),md=getMealData(d,id),v=m.variants.find(x=>x.id===md._activeVariant);return [...(v?.items||[]).filter(x=>md[md._activeVariant]?.[x.id]).map(x=>({name:x.name||x.n||x.label||'Продукт',kcal:x.k,protein:x.p,fat:x.f,carbs:x.c,portion:null})),...getExtras(d,id).map(x=>({...x}))];}
function renderQuick(){const el=document.getElementById('quick84');if(!el)return;if(isReadOnly()||currentKey()>todayKey()){el.hidden=true;return;}el.hidden=false;const foods=allFoods().slice().sort((a,b)=>foodRank(b.name)-foodRank(a.name));const list=foods.filter(f=>foodRank(f.name)>0).slice(0,6);el.innerHTML=`<h3>Быстро добавить</h3><select class="body-select" id="quickMeal">${meals88().map(m=>`<option value="${m.id}">${safeText(m.name||m.title||m.id)}</option>`).join('')}</select><div class="quick-grid">${list.map((f,i)=>`<div class="quick-item"><button data-qfood="${i}">${safeText(f.name)} <small>＋</small></button><button data-fast88="${i}" aria-label="Добавить обычную порцию">${portion88(f)} г ＋</button><button data-qfav="${i}" aria-label="Избранное">${(state.favoriteFoods||[]).includes(f.name)?'★':'☆'}</button></div>`).join('')}</div><div class="quick-actions"><button id="quickSearch">Все продукты</button><button id="quickYesterday">Повторить вчера</button><button id="quickSave">Сохранить приём</button></div><div id="quickTemplates">${(state.mealTemplates||[]).map((x,i)=>`<div class="mb-line"><button data-template="${i}">${safeText(x.name)} ＋</button><button data-remove-template="${i}" aria-label="Удалить шаблон">×</button></div>`).join('')}</div>`;const sel=el.querySelector('#quickMeal');sel.value=prefGet('mb84meal',meals88()[0].id);if(!sel.value)sel.selectedIndex=0;sel.onchange=()=>prefSet('mb84meal',sel.value);const append=items=>{if(!items.length){toast('Нет записанных продуктов');return;}const d=currentKey(),id=sel.value;state.extras[d]??={};state.extras[d][id]??=[];state.extras[d][id].push(...items.map(x=>({...x})));invalidateComplete();saveStateImmediate();renderAll();toast('Приём добавлен');};el.querySelectorAll('[data-qfood]').forEach(b=>b.onclick=()=>{currentMealId=sel.value;openPortion(list[+b.dataset.qfood]);});el.querySelectorAll('[data-fast88]').forEach(b=>b.onclick=()=>{const f=list[+b.dataset.fast88],p=portion88(f),q=p/100;addExtra(sel.value,f.name,f.kcal*q,f.protein*q,f.fat*q,f.carbs*q,p);toast('Добавлено: '+f.name+' · '+p+' г');});el.querySelectorAll('[data-qfav]').forEach(b=>b.onclick=()=>{const n=list[+b.dataset.qfav].name;state.favoriteFoods??=[];state.favoriteFoods=state.favoriteFoods.includes(n)?state.favoriteFoods.filter(x=>x!==n):[...state.favoriteFoods,n];saveStateImmediate();renderQuick();});el.querySelector('#quickSearch').onclick=()=>openFoodModal(sel.value);el.querySelector('#quickYesterday').onclick=()=>{const items=mealSnapshot(addDays(currentKey(),-1),sel.value);if(items.length&&confirm('Добавить вчерашний приём к текущим записям?'))append(items);else if(!items.length)toast('Вчера нет записей');};el.querySelector('#quickSave').onclick=()=>{const items=mealSnapshot(currentKey(),sel.value);if(!items.length){toast('Сначала запиши еду');return;}const name=prompt('Название приёма пищи');if(!name?.trim())return;state.mealTemplates??=[];state.mealTemplates.push({name:name.trim().slice(0,80),items});saveStateImmediate();renderQuick();};el.querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>{if(confirm('Добавить сохранённый приём?'))append(state.mealTemplates[+b.dataset.template].items);});el.querySelectorAll('[data-remove-template]').forEach(b=>b.onclick=()=>{if(confirm('Удалить шаблон?')){state.mealTemplates.splice(+b.dataset.removeTemplate,1);saveStateImmediate();renderQuick();}});}
function renderProgressSummary(days){const el=document.getElementById('progressSummary'),S=getActiveState(),keys=Object.keys(S.weights||{}).filter(k=>k>=days[0]&&k<=days.at(-1)).sort(),span=keys.length>1?(parseKey(keys.at(-1))-parseKey(keys[0]))/86400000:0,delta=span?S.weights[keys.at(-1)]-S.weights[keys[0]]:null,rate=span?delta*7/span:null,full=days.filter(isComplete),avg=full.length?Math.round(full.reduce((a,k)=>a+sumDay(k).k,0)/full.length):null;el.innerHTML=`<div class="chartcard"><h3>Итоги периода</h3><div class="gain-row"><div class="gain-cell"><div class="gv">${delta===null?'—':(delta>0?'+':'')+delta.toFixed(1)}</div><div class="gl">кг за период</div></div><div class="gain-cell"><div class="gv">${rate===null?'—':Math.round(rate*1000)}</div><div class="gl">г / неделю</div></div><div class="gain-cell"><div class="gv">${avg??'—'}</div><div class="gl">ккал / день</div></div></div><p class="mb-muted">Полных дней: ${full.length}/${days.length}. ${span<21?'Для оценки темпа нужны записи минимум за 3 недели.':rate>0.005*S.weights[keys.at(-1)]?'Темп высокий: проверь динамику талии.':rate<0.0025*S.weights[keys.at(-1)]?'Темп ниже ориентира; проверь полноту питания.':'Темп в пределах ориентира.'}</p></div>`;}
function renderReminder(){const el=document.getElementById('reminder84');el.hidden=isReadOnly()||currentKey()!==todayKey();if(el.hidden)return;const on=prefGet('mb84reminders',false),lastW=Object.keys(state.weights||{}).sort().at(-1),lastB=Object.keys(state.bodyMeasures||{}).sort().at(-1),d=todayKey(),notes=[];if(!lastW||lastW<=addDays(d,-7))notes.push('Пора взвеситься');if(!lastB||lastB<=monthBack(d,1))notes.push('Пора сделать замеры');if(new Date().getHours()>=19&&!isComplete(d))notes.push('Проверь дневник питания');el.innerHTML=`<label class="mb-check"><input type="checkbox" ${on?'checked':''}> Напоминания в приложении</label>${on?`<p class="mb-muted">${notes.join(' · ')||'На сегодня всё в порядке'}</p>`:''}`;el.querySelector('input').onchange=e=>{prefSet('mb84reminders',e.target.checked);renderReminder();};}
function renderMonthly(){const el=document.getElementById('monthly84'),S=getActiveState(),end=currentKey()>todayKey()?todayKey():currentKey(),start=monthBack(end,1),keys=Object.keys(S.weights||{}).filter(k=>k>=start&&k<=end).sort(),full=Array.from({length:Math.round((parseKey(end)-parseKey(start))/86400000)+1},(_,i)=>addDays(start,i)).filter(isComplete),gain=gainStats();el.innerHTML=`<details class="chartcard"><summary>Отчёт за месяц и достижения</summary><p>Вес: ${keys.length>1?(S.weights[keys.at(-1)]-S.weights[keys[0]]).toFixed(1)+' кг':'Недостаточно замеров'}</p><p>Полных дней питания: ${full.length}</p><p>Средняя калорийность: ${full.length?Math.round(full.reduce((a,k)=>a+sumDay(k).k,0)/full.length)+' ккал':'—'}</p>${BODY_FIELDS.map(([k,n])=>{const r=S.bodyMeasures||{},ds=Object.keys(r).filter(d=>d>=start&&d<=end&&r[d][k]>0).sort();return ds.length>1?`<div class="mb-line">${n}<b>${(r[ds.at(-1)][k]-r[ds[0]][k]).toFixed(1)} см</b></div>`:'';}).join('')}<p>${gain.gained>=1?'✓ Первый килограмм набран. ':''}${gain.pct>=100?'✓ Цель достигнута. ':''}${full.length>=28?'✓ 28 полных дней питания. ':''}</p><p class="mb-muted">${safeText(trendAdvice(S,end).msg)}</p></details>`;}
function photoOp(mode,fn){return new Promise((resolve,reject)=>{const r=indexedDB.open('massBuilderPhotos84',1);r.onupgradeneeded=()=>r.result.createObjectStore('photos',{keyPath:'id'});r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('photos',mode),req=fn(tx.objectStore('photos'));tx.oncomplete=()=>{db.close();resolve(req.result);};tx.onerror=()=>{db.close();reject(tx.error);};};});}
let photoUrls=[];
async function renderPhotos(){const el=document.getElementById('photo84');if(!el)return;if(isReadOnly()){el.innerHTML='';photoUrls.forEach(URL.revokeObjectURL);photoUrls=[];return;}el.innerHTML='<details class="chartcard"><summary>Фотодневник · только на устройстве</summary><p class="mb-muted">Фото не входят в обычный JSON-бэкап. Экспортируй отдельно.</p><select id="photoPose" class="body-select"><option>Спереди</option><option>Сбоку</option><option>Сзади</option></select><input id="photoFile" type="file" accept="image/*"><button class="mb-btn" id="photoAdd">Сохранить фото за выбранную дату</button><div id="photoList"></div><button class="mb-btn" id="photoExport">Экспорт фото</button><label>Импорт фото <input id="photoImport" type="file" accept="application/json"></label></details>';try{const rows=await photoOp('readonly',s=>s.getAll());if(!el.isConnected||isReadOnly())return;const list=el.querySelector('#photoList'),pose=el.querySelector('#photoPose');const show=()=>{photoUrls.forEach(URL.revokeObjectURL);photoUrls=[];const items=rows.filter(x=>x.pose===pose.value).sort((a,b)=>a.date.localeCompare(b.date));list.innerHTML=items.length?`<select id="photoA" class="body-select">${items.map((x,i)=>`<option value="${i}">${x.date}</option>`).join('')}</select><select id="photoB" class="body-select">${items.map((x,i)=>`<option value="${i}" ${i===items.length-1?'selected':''}>${x.date}</option>`).join('')}</select><div style="position:relative;aspect-ratio:3/4;overflow:hidden"><img id="imgA" style="position:absolute;width:100%;height:100%;object-fit:contain"><img id="imgB" style="position:absolute;width:100%;height:100%;object-fit:contain"></div><input id="photoSlider" type="range" min="0" max="100" value="50" style="width:100%"><button id="photoDelete" class="body-delete">Удалить второе фото</button>`:'<p>Нет фотографий</p>';if(!items.length)return;const update=()=>{photoUrls.forEach(URL.revokeObjectURL);photoUrls=[];['A','B'].forEach(k=>{const u=URL.createObjectURL(items[+list.querySelector('#photo'+k).value].blob);photoUrls.push(u);list.querySelector('#img'+k).src=u;});};list.querySelectorAll('select').forEach(x=>x.onchange=update);list.querySelector('#photoSlider').oninput=e=>list.querySelector('#imgB').style.clipPath=`inset(0 0 0 ${e.target.value}%)`;list.querySelector('#imgB').style.clipPath='inset(0 0 0 50%)';list.querySelector('#photoDelete').onclick=async()=>{if(confirm('Удалить фото?')){await photoOp('readwrite',s=>s.delete(items[+list.querySelector('#photoB').value].id));renderPhotos();}};update();};pose.onchange=show;show();el.querySelector('#photoAdd').onclick=async()=>{try{const f=el.querySelector('#photoFile').files[0],date=currentKey();if(!f||!f.type.startsWith('image/')||f.size>20e6||date>todayKey()){toast('Выбери фото до 20 МБ');return;}const id=date+pose.value;if(rows.some(x=>x.id===id)&&!confirm('Заменить фото?'))return;await photoOp('readwrite',s=>s.put({id,date,pose:pose.value,blob:f}));renderPhotos();}catch{toast('Ошибка сохранения фото');}};el.querySelector('#photoExport').onclick=async()=>{const data=await Promise.all(rows.map(async x=>({date:x.date,pose:x.pose,data:await new Promise((r,j)=>{const f=new FileReader();f.onload=()=>r(f.result);f.onerror=j;f.readAsDataURL(x.blob);})})));const u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='mass-builder-photos.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};el.querySelector('#photoImport').onchange=async e=>{try{const f=e.target.files[0];if(!f||f.size>100e6)return;const data=JSON.parse(await f.text());if(!Array.isArray(data)||!confirm('Импортировать фото? Совпадающие даты заменятся.'))return;for(const x of data){if(!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||!['Спереди','Сбоку','Сзади'].includes(x.pose)||!/^data:image\//.test(x.data))throw Error();const blob=await(await fetch(x.data)).blob();await photoOp('readwrite',s=>s.put({id:x.date+x.pose,date:x.date,pose:x.pose,blob}));}renderPhotos();}catch{toast('Ошибка импорта фото');}};}catch{el.innerHTML='<p>Хранилище фото недоступно.</p>';}}


function forecast85(S,end){const p=S.profile||{},target=Number(p.target),ds=Object.keys(S.weights||{}).filter(d=>d<=end&&d>=addDays(end,-56)&&Number(S.weights[d])>0).sort();if(p.goal!=='gain'||!target||!ds.length)return null;const cur=+S.weights[ds.at(-1)],start=+p.startWeight||cur;const pct=target>start?Math.max(0,Math.min(100,(cur-start)/(target-start)*100)):null;let weeks=null;const span=(parseKey(ds.at(-1))-parseKey(ds[0]))/86400000;if(ds.length>=4&&span>=21&&ds.at(-1)>=addDays(end,-14)&&cur<target){const xs=ds.map(d=>(parseKey(d)-parseKey(ds[0]))/86400000),ys=ds.map(d=>+S.weights[d]),mx=xs.reduce((a,b)=>a+b,0)/xs.length,my=ys.reduce((a,b)=>a+b,0)/ys.length;const slope=xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0)/xs.reduce((a,x)=>a+(x-mx)**2,0);if(slope>0.01&&slope*7<=cur*.01){const w=Math.ceil((target-cur)/(slope*7));if(w<=104)weeks=w;}}return {cur,start,target,pct,weeks};}
function renderForecast85(){const el=document.getElementById('forecast85');if(!el)return;const f=forecast85(getActiveState(),currentKey()>todayKey()?todayKey():currentKey());el.innerHTML=f?`<div class="chartcard forecast85"><h3>Путь к цели</h3><div class="forecast-values"><span>Старт<b>${f.start} кг</b></span><span>Сейчас<b>${f.cur} кг</b></span><span>Цель<b>${f.target} кг</b></span></div>${f.pct===null?'':`<div class="forecast-track"><i style="width:${f.pct}%"></i></div><small>${Math.round(f.pct)}% пути пройдено</small>`}<strong>${f.cur>=f.target?'Цель достигнута':f.weeks?'Около '+f.weeks+' нед. до цели':'Пока нет устойчивого прогноза'}</strong><small>Оценка по тренду веса, не гарантия.</small></div>`:'';}
function pulse85(){vibrate(25);}
function achievement85(){if(!prefGet('mb85animation',true)||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const g=gainStats(),level=g.pct>=100&&g.total>0?'goal':g.gained>=5?'5':g.gained>=1?'1':null;if(!level)return;const key='mb85achievement:'+level;if(prefGet(key,false))return;prefSet(key,true);const n=document.createElement('div');n.className='celebrate85';n.setAttribute('role','status');n.textContent=level==='goal'?'Цель достигнута!':'Новый рубеж: +'+level+' кг';document.body.append(n);setTimeout(()=>n.remove(),2500);}
let bodyObserver85;
function enhanceBody85(el,records,keys){const map=el.querySelector('.body-map'),svg=map.querySelector('.body-connectors'),marks=[...map.querySelectorAll('[data-zone]')];if(bodyObserver85)bodyObserver85.disconnect();const draw=()=>{const r=map.getBoundingClientRect();if(!r.width||!r.height)return;svg.setAttribute('viewBox',`0 0 ${r.width} ${r.height}`);svg.innerHTML=marks.map((m,i)=>{const a=m.getBoundingClientRect(),b=map.querySelector(`[data-group="${i}"] .body-name`).getBoundingClientRect(),left=i%2===0,x=(left?a.left:a.right)-r.left,y=a.top+a.height/2-r.top,tx=(left?b.right:b.left)-r.left,ty=b.top+b.height/2-r.top;return `<path data-link="${i}" d="M${x} ${y} L${(x+tx)/2} ${y} L${tx} ${ty}"/>`;}).join('');};marks.forEach((m,i)=>{const fields=bodyGroups[i][1];if(i!==3&&fields.some(k=>bodyStats(records,keys,k).delta>0))m.classList.add('grown85');const go=()=>{el.querySelector(`[data-tip="${i}"]`).click();el.querySelector('.body-chart-detail').open=true;el.querySelector('#bodyChartTitle').scrollIntoView({block:'nearest'});};m.onclick=go;m.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}};});map.querySelectorAll('[data-body]').forEach(n=>n.addEventListener('focus',()=>{const i=bodyGroups.findIndex(g=>g[1].includes(n.dataset.body));svg.querySelectorAll('path').forEach(p=>p.classList.toggle('active85',+p.dataset.link===i));}));if(typeof ResizeObserver!=='undefined'){bodyObserver85=new ResizeObserver(draw);bodyObserver85.observe(map);}requestAnimationFrame(draw);}
function settings85(){const el=document.getElementById('settings85');if(!el)return;el.innerHTML='<label><input type="checkbox" id="haptic85"> Тактильный отклик</label><label><input type="checkbox" id="animation85"> Анимация достижений</label>';for(const [id,key] of [['haptic85','mb85haptic'],['animation85','mb85animation']]){const n=document.getElementById(id);n.checked=prefGet(key,true);n.onchange=()=>prefSet(key,n.checked);}}

const expanded88=new Set();
let undo88=null;
function meals88(){
 const S=getActiveState(),cfg=S.profile?.mealConfig88||{};
 const base=MEALS.map(m=>({...m,title:cfg[m.id]?.title||m.title,time:/^([01]\d|2[0-3]):[0-5]\d$/.test(cfg[m.id]?.time||'')?cfg[m.id].time:m.time}));
 const extra=Array.isArray(S.profile?.extraMeals88)?S.profile.extraMeals88:[];
 return base.concat(extra.filter(m=>/^extra88_[a-z0-9]+$/.test(m.id)).map(m=>({id:m.id,emoji:'🍽️',title:String(m.title||'Приём пищи'),time:/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time)?m.time:'12:00',water:0,variants:[{id:'v1',name:'Свободный',items:[]}]})));
}
function portion88(f){return Math.max(1,Math.min(5000,Math.round(Number(state.recentFoods?.find(x=>x.name===f.name)?.portion)||Number(f.defaultPortion)||100)));}
function showUndo88(){const box=document.getElementById('undo88');box.hidden=false;box.querySelector('span').textContent='Удалено: '+undo88.removed.name;}
function renderMealSettings88(){const el=document.getElementById('mealSettings88');if(!el)return;el.innerHTML=meals88().map(m=>`<div class="mealconfig88" data-id="${m.id}"><input aria-label="Название приёма" maxlength="60" value="${safeText(m.title)}"><input aria-label="Время до общего сдвига" type="time" value="${safeText(m.time)}"></div>`).join('')+'<button class="mb-btn" id="saveMeals88">Сохранить расписание</button> <button class="mb-btn" id="newMeal88">+ Приём пищи</button><p class="mb-muted">Время указано до общего сдвига расписания. Старые записи сохраняются; дополнительные приёмы не удаляются, чтобы не потерять историю.</p>';
 el.querySelector('#saveMeals88').onclick=()=>{if(isReadOnly())return;const rows=[...el.querySelectorAll('[data-id]')];if(rows.some(r=>!r.children[0].value.trim()||!r.children[1].value)){toast('Заполни название и время');return;}state.profile.mealConfig88??={};rows.forEach(r=>{const id=r.dataset.id,title=r.children[0].value.trim(),time=r.children[1].value;const extra=state.profile.extraMeals88?.find(m=>m.id===id);if(extra)Object.assign(extra,{title,time});else state.profile.mealConfig88[id]={title,time};});saveStateImmediate();renderAll();toast('Расписание сохранено');};
 el.querySelector('#newMeal88').onclick=()=>{if(isReadOnly())return;state.profile.extraMeals88??=[];if(state.profile.extraMeals88.length>=12){toast('Максимум 12 дополнительных приёмов');return;}state.profile.extraMeals88.push({id:'extra88_'+Date.now().toString(36),title:'Дополнительный приём',time:'12:00'});saveStateImmediate();renderMealSettings88();renderAll();};}
function recipeCalc88(rows,weight){if(!Number.isFinite(weight)||weight<=0||!rows.length||rows.some(r=>!Number.isFinite(r.g)||r.g<=0||!r.f||foodInvalid(r.f)))return null;const out={};for(const k of ['kcal','protein','fat','carbs'])out[k]=Math.round(rows.reduce((a,r)=>a+Number(r.f[k])*r.g/weight,0)*100)/100;return out;}
function openRecipe88(){if(isReadOnly())return;const el=document.getElementById('recipe88'),foods=allFoods();let rows=[];const add=()=>{const r=document.createElement('div');r.className='recipeRow88';r.innerHTML='<select aria-label="Ингредиент">'+foods.map((f,i)=>`<option value="${i}">${safeText(f.name)}</option>`).join('')+'</select><input type="number" min="1" placeholder="г" aria-label="Масса ингредиента"><button type="button" aria-label="Убрать ингредиент">×</button>';el.querySelector('#recipeRows88').append(r);rows.push(r);r.querySelector('button').onclick=()=>{rows=rows.filter(x=>x!==r);r.remove();};};el.querySelector('#recipeRows88').innerHTML='';el.querySelector('#recipeName88').value='';el.querySelector('#recipeWeight88').value='';add();el.querySelector('#recipeMore88').onclick=add;el.querySelector('#recipeSave88').onclick=()=>{if(isReadOnly())return;const name=el.querySelector('#recipeName88').value.trim(),weight=Number(el.querySelector('#recipeWeight88').value),ingredients=rows.map(r=>({f:foods[+r.children[0].value],g:Number(r.children[1].value)})),n=recipeCalc88(ingredients,weight);if(!name||!n||weight>100000||foodInvalid(n)){toast('Проверь название, массы и выход блюда');return;}if(allFoods().some(f=>f.name.toLowerCase()===name.toLowerCase())){toast('Такое название уже есть');return;}state.customFoods.push({name,...n,defaultPortion:Math.min(weight,200),recipe88:{weight,ingredients:ingredients.map(r=>({name:r.f.name,grams:r.g,kcal:r.f.kcal,protein:r.f.protein,fat:r.f.fat,carbs:r.f.carbs}))}});saveStateImmediate();el.classList.remove('on');renderFoodList('');renderQuick();toast('Рецепт сохранён в базе');};el.classList.add('on');}
document.getElementById('undo88').querySelector('button').onclick=()=>{if(!undo88||isReadOnly()||undo88.owner!==state)return;const {date,mealId,idx,removed}=undo88;state.extras[date]??={};state.extras[date][mealId]??=[];state.extras[date][mealId].splice(idx,0,removed);if(state.completeDays)delete state.completeDays[date];undo88=null;document.getElementById('undo88').hidden=true;saveStateImmediate();renderAll();toast('Запись восстановлена');};
document.getElementById('undoClose88').onclick=()=>{undo88=null;document.getElementById('undo88').hidden=true;};
document.getElementById('recipeOpen88').onclick=openRecipe88;
document.getElementById('recipeClose88').onclick=()=>document.getElementById('recipe88').classList.remove('on');

// 8.9: additive data model; legacy records remain untouched.
function hasFood89(d){const t=sumDay(d);return t.k>0||t.p>0||t.f>0||t.c>0;}
function foodKey89(f){return [String(f.name).trim().toLowerCase().replace(/\s+/g,' '),...['kcal','protein','fat','carbs'].map(k=>Number(f[k]))].join('|');}
let freqState89=null,freqCounts89=null;
function frequency89(){if(freqState89===state&&freqCounts89)return freqCounts89;const counts=Object.create(null);for(const day of Object.values(state.extras||{}))for(const list of Object.values(day))for(const x of list||[])counts[x.name]=(counts[x.name]||0)+1;freqState89=state;freqCounts89=counts;return counts;}
function recordNorm89(n){state.normHistory89??=[];const d=todayKey();if(!state.normHistory89.length){state.normHistory89.push({date:'0000-01-01',norm:nutritionTargets(state),estimated:true});}state.normHistory89=state.normHistory89.filter(x=>x.date!==d);state.normHistory89.push({date:d,norm:{...n}});state.profile.nutrition=n;}
function renderFinish89(){const e=document.getElementById('finish89'),d=currentKey();if(!e)return;const done=isComplete(d);e.innerHTML=`<button class="mb-btn" ${isReadOnly()||d>todayKey()?'disabled':''}>${done?'✓ День завершён · открыть снова':'На сегодня всё · завершить день'}</button>`;e.querySelector('button').onclick=()=>{if(isReadOnly())return;state.completeDays??={};if(done)delete state.completeDays[d];else if(hasFood89(d)&&confirm('Все продукты за день внесены?'))state.completeDays[d]=completeSignature(d);else return;saveStateImmediate();renderAll();};}
function renderInsights89(){const e=document.getElementById('insights89'),S=getActiveState(),end=currentKey()>todayKey()?todayKey():currentKey(),ds=Object.keys(S.weights||{}).filter(d=>d<=end&&+S.weights[d]>0).sort(),start=+(S.profile.startWeight||S.weights[ds[0]]),cur=+S.weights[ds.at(-1)],goal=+S.profile.target,days=Array.from({length:28},(_,i)=>addDays(end,i-27)),logged=days.filter(hasFood89),complete=days.filter(isComplete),recent=ds.filter(d=>d>=addDays(end,-6));let milestones='';if(goal>start&&cur>0)milestones=Array.from({length:5},(_,i)=>{const v=start+(goal-start)*i/4;return `<span style="color:${cur>=v?'var(--good)':'var(--muted)'}">${cur>=v?'✓':'○'} ${v.toFixed(1)}</span>`;}).join('');const b=S.bodyMeasures||{},bd=Object.keys(b).filter(d=>d<=end).sort();const changes=BODY_FIELDS.map(([k,n])=>{const dates=bd.filter(d=>Number(b[d][k])>0);if(dates.length<2)return '';const a=+b[dates[0]][k],z=+b[dates.at(-1)][k];return `<div class="mb-line"><span>${n}</span><b>${a} → ${z} см</b></div>`;}).join('');const train=Object.keys(S.modes||{}).filter(d=>d<=end&&S.modes[d]==='train').length; e.innerHTML=`<div class="chartcard"><h3>Мои результаты</h3>${Number.isFinite(cur)&&Number.isFinite(start)?`<div class="mb-line"><span>Вес: ${start} → ${cur} кг</span><b>${(cur-start).toFixed(1)} кг</b></div>`:'<p class="mb-muted">Внеси первое взвешивание.</p>'}<div class="milestone89">${milestones}</div>${recent.length?`<p class="mb-muted">Среднее за 7 дней: ${(recent.reduce((a,d)=>a+Number(S.weights[d]),0)/recent.length).toFixed(2)} кг · ${recent.length} записей</p>`:''}<details><summary>Обхваты: было — стало</summary>${changes||'<p class="mb-muted">Для сравнения нужны повторные замеры.</p>'}</details><details><summary>Личные достижения</summary><p>${cur-start>=1?'✓':'○'} Первый килограмм · ${cur-start>=3?'✓':'○'} Три килограмма</p><p>${train>=50?'✓':'○'} 50 тренировок (${train}/50)</p></details></div><div class="chartcard"><h3>Анализ прогресса</h3><p class="mb-muted">${safeText(trendAdvice(S,end).msg)}</p><p>Питание: ${logged.length}/28 дней с записями · ${complete.length} подтверждено.</p>${complete.length?'':'<p class="mb-muted">Нельзя достоверно оценить рацион без подтверждённых полных дней.</p>'}<details><summary>Календарь активности · 28 дней</summary><div class="cal89">${days.map(d=>`<button data-date="${d}" class="${isComplete(d)?'done':hasFood89(d)?'logged':''}" title="${d}">${fmtDateShort(d)}</button>`).join('')}</div><small class="mb-muted">Контур — есть еда; заливка — день завершён.</small></details></div>`;e.querySelectorAll('[data-date]').forEach(x=>x.onclick=()=>{activeDate=x.dataset.date;stripAnchor=activeDate;document.querySelector('[data-tab=today]').click();renderAll();});}
function renderSymmetry89(el,records,keys){const old=el.querySelector('#sym89');if(old)old.remove();const pairs=[['arm','Бицепс'],['fore','Предплечье'],['thigh','Бедро'],['calf','Голень']];const box=document.createElement('details');box.id='sym89';box.className='chartcard';box.innerHTML='<summary>Симметрия тела</summary>'+pairs.map(([k,n])=>{const d=keys.filter(d=>+records[d][k+'L']>0&&+records[d][k+'R']>0).at(-1);if(!d)return `<div class="mb-line">${n}<span>—</span></div>`;const l=+records[d][k+'L'],r=+records[d][k+'R'];return `<div class="mb-line"><span>${n}<small>${fmtDateShort(d)} · Л ${l} / П ${r}</small></span><b>Δ ${Math.abs(l-r).toFixed(1)} см</b></div>`;}).join('')+'<p class="mb-muted">Учитывай погрешность замеров.</p>';el.querySelector('.body-history-card881').after(box);}
function vitamins89(S){return [...VITAMINS,...(S.extraVitamins89||[])].filter(v=>!(S.hiddenVitamins89||[]).includes(v.id));}
function settings89(){const e=document.getElementById('settings89');if(!e)return;const S=getActiveState(),ro=isReadOnly();e.innerHTML=`<details class="chartcard"><summary>Витамины и добавки</summary>${[...VITAMINS,...(S.extraVitamins89||[])].map(v=>`<label class="mb-check"><input type="checkbox" data-vit89="${safeText(v.id)}" ${(S.hiddenVitamins89||[]).includes(v.id)?'':'checked'} ${ro?'disabled':''}>${safeText(v.n)} · ${safeText(v.tag)}</label>`).join('')}<button class="mb-btn" id="vitAdd89" ${ro?'disabled':''}>+ Добавить</button></details><details class="chartcard"><summary>История норм питания</summary>${(S.normHistory89||[]).map(x=>`<div class="mb-line"><span>${x.estimated?'Прежняя норма (дата неизвестна)':safeText(x.date)}</span><b>${x.norm.k} ккал / Б ${x.norm.p}</b></div>`).join('')||'<p class="mb-muted">История начнёт записываться при следующем изменении норм.</p>'}</details><details class="chartcard"><summary>Резервная копия до импорта</summary><button class="mb-btn" id="before89" ${ro?'disabled':''}>Скачать предыдущую копию</button><button class="mb-btn" id="conflict89" ${ro?'disabled':''}>Скачать удалённую копию при конфликте</button></details>`;e.querySelectorAll('[data-vit89]').forEach(x=>x.onchange=()=>{if(ro)return;state.hiddenVitamins89=(state.hiddenVitamins89||[]).filter(v=>v!==x.dataset.vit89);if(!x.checked)state.hiddenVitamins89.push(x.dataset.vit89);saveStateImmediate();renderVitamins();});e.querySelector('#vitAdd89').onclick=()=>{if(ro)return;const n=prompt('Название добавки')?.trim();if(!n)return;const tag=prompt('Время приёма','утро');if(tag===null)return;state.extraVitamins89??=[];state.extraVitamins89.push({id:id89(),n:n.slice(0,80),tag:tag.slice(0,40)});saveStateImmediate();settings89();renderVitamins();};e.querySelector('#conflict89').onclick=()=>{try{const c=JSON.parse(localStorage.getItem('massBuilder89_conflict')||'null');if(!c){toast('Нет сохранённого конфликта');return;}const u=URL.createObjectURL(new Blob([c.content],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='mass-builder-remote-conflict.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}catch{toast('Не удалось прочитать копию');}};e.querySelector('#before89').onclick=()=>{const raw=localStorage.getItem(LS_BEFORE_IMPORT);if(!raw){toast('Копии пока нет');return;}const url=URL.createObjectURL(new Blob([raw],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='mass-builder-before-import.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};}
function historicalAudit89(){const S=getActiveState(),ro=isReadOnly(),anchor=document.getElementById(ro?'foodAuditClient':'foodAuditSelf');if(!anchor)return;const old=document.getElementById('historyAudit89');if(old)old.remove();const rows=[];for(const [d,day] of Object.entries(S.extras||{}))for(const [m,list] of Object.entries(day))for(const [i,x] of (list||[]).entries()){const vals=['kcal','protein','fat','carbs'].map(k=>Number(x[k])),mass=Number(x.portion);if(vals.some(v=>!Number.isFinite(v)||v<0)||(mass>0&&(vals[1]+vals[2]+vals[3]>mass+.1||vals[0]>9*mass+1)))rows.push({d,m,i,x});}const box=document.createElement('details');box.id='historyAudit89';box.className='chartcard';box.innerHTML=`<summary>Проверка истории · ${rows.length} ошибок</summary><p class="mb-muted">Физически невозможные значения. История не меняется автоматически.</p>${rows.map((r,j)=>`<div class="mb-line"><span>${safeText(r.x.name)}<small>${r.d} · ${r.x.portion||'—'} г · Б ${r.x.protein} Ж ${r.x.fat} У ${r.x.carbs}</small></span>${ro?'':`<button data-audit89="${j}">Открыть</button>`}</div>`).join('')}`;anchor.after(box);box.querySelectorAll('[data-audit89]').forEach(b=>b.onclick=()=>{if(isReadOnly())return;const r=rows[+b.dataset.audit89];activeDate=r.d;stripAnchor=r.d;closeMenu();document.querySelector('[data-tab=today]').click();renderAll();openEditExtra(r.m,r.i);});}
function id89(){return 'x'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);}
function exercises89(S){return [{id:'bench',name:'Жим штанги лёжа',group:'Грудь'},{id:'squat',name:'Приседания',group:'Ноги'},{id:'deadlift',name:'Становая тяга',group:'Спина'},{id:'pull',name:'Тяга верхнего блока',group:'Спина'},{id:'press',name:'Жим гантелей',group:'Плечи'},{id:'curl',name:'Сгибание рук',group:'Руки'},{id:'legpress',name:'Жим ногами',group:'Ноги'},{id:'row',name:'Горизонтальная тяга',group:'Спина'},...(S.exercises89||[])];}
function workoutHistory89(S,id){return Object.entries(S.workouts89||{}).sort(([a],[b])=>a.localeCompare(b)).flatMap(([date,w])=>(w.exercises||[]).filter(e=>e.id===id).flatMap(e=>(e.sets||[]).map(s=>({...s,date}))));}
let restTimer89=null,restUntil89=0;
function renderStrength89(){const el=document.getElementById('strength89'),S=getActiveState(),d=currentKey(),ro=isReadOnly()||d>todayKey(),library=exercises89(S),w=S.workouts89?.[d]||{exercises:[]};const name=id=>library.find(e=>e.id===id)?.name||id;el.innerHTML=`<div class="chartcard str89"><h3>Силовые</h3><div class="mb-line"><button id="prevStrength89" aria-label="Предыдущий день">‹</button><input id="strengthDate89" aria-label="Дата тренировки" type="date" value="${d}" max="${todayKey()}"><button id="nextStrength89" aria-label="Следующий день" ${d>=todayKey()?'disabled':''}>›</button></div><p class="mb-muted">${ro?'Режим просмотра':'Вес в кг · повторы · комментарии'}</p>${w.exercises.map((e,i)=>`<section class="card"><div class="mb-line"><b>${safeText(name(e.id))}</b><button data-rmex="${i}" ${ro?'hidden':''}>×</button></div><small class="mb-muted">${safeText(previous89(S,e.id,d))}</small>${e.sets.map((set,j)=>`<div class="set89"><span>${j+1}</span><input aria-label="Вес, кг" type="number" min="0" max="1000" step="0.25" data-set="${i},${j},kg" value="${Number(set.kg)||0}" ${ro?'disabled':''}><input aria-label="Повторы" type="number" min="1" max="1000" step="1" data-set="${i},${j},reps" value="${Number(set.reps)||0}" ${ro?'disabled':''}><button data-rmset="${i},${j}" ${ro?'hidden':''}>×</button></div>`).join('')}<button class="mb-btn" data-addset="${i}" ${ro?'hidden':''}>+ Подход</button><input data-exnote="${i}" placeholder="Комментарий к упражнению" value="${safeText(e.note||'')}" ${ro?'disabled':''}></section>`).join('')}${ro?'':`<select id="ex89">${library.map(e=>`<option value="${safeText(e.id)}">${safeText(e.group)} · ${safeText(e.name)}</option>`).join('')}</select><button class="mb-btn" id="addEx89">+ Упражнение</button><button class="mb-btn" id="customEx89">+ Своё упражнение</button><button class="mb-btn" id="repeat89">Повторить прошлую тренировку</button><div class="mb-line"><span id="timer89">Отдых</span><button id="rest89">90 сек</button><button id="stop89">Стоп</button></div>`}</div><div class="chartcard str89"><h3>История и рекорды</h3><select id="chartEx89">${library.map(e=>`<option value="${safeText(e.id)}">${safeText(e.name)}</option>`).join('')}</select><div id="records89"></div></div><div class="chartcard str89"><h3>Комментарии тренера</h3><div id="coach89"></div></div>`;
const changeDate=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||v>todayKey())return;activeDate=v;stripAnchor=v;renderAll();};el.querySelector('#strengthDate89').onchange=e=>changeDate(e.target.value);el.querySelector('#prevStrength89').onclick=()=>changeDate(addDays(d,-1));el.querySelector('#nextStrength89').onclick=()=>changeDate(addDays(d,1));const save=()=>{state.workouts89??={};state.workouts89[d]=w;if(w.exercises.some(e=>e.sets.length))state.modes[d]='train';saveStateImmediate();};const redraw=()=>{save();renderStrength89();};if(!ro){el.querySelector('#addEx89').onclick=()=>{const id=el.querySelector('#ex89').value;if(w.exercises.some(e=>e.id===id)){toast('Упражнение уже добавлено');return;}w.exercises.push({id,sets:[],note:''});redraw();};el.querySelector('#customEx89').onclick=()=>{const name=prompt('Название упражнения')?.trim();if(!name)return;const group=prompt('Группа мышц','Другое');if(group===null)return;state.exercises89??=[];const id=id89();state.exercises89.push({id,name:name.slice(0,80),group:group.slice(0,40)});w.exercises.push({id,sets:[],note:''});redraw();};el.querySelector('#repeat89').onclick=()=>{const p=Object.keys(S.workouts89||{}).filter(x=>x<d&&S.workouts89[x].exercises?.length).sort().at(-1);if(!p){toast('Нет предыдущей тренировки');return;}if(w.exercises.length&&!confirm('Заменить текущую тренировку списком упражнений без записанных подходов?'))return;w.exercises=S.workouts89[p].exercises.map(e=>({id:e.id,sets:[],note:''}));redraw();};el.querySelectorAll('[data-addset]').forEach(b=>b.onclick=()=>{const e=w.exercises[+b.dataset.addset],last=e.sets.at(-1)||workoutHistory89(S,e.id).filter(x=>x.date<d).at(-1)||{kg:0,reps:10};e.sets.push({kg:last.kg,reps:last.reps});redraw();});el.querySelectorAll('[data-set]').forEach(x=>x.onchange=()=>{const [i,j,k]=x.dataset.set.split(','),v=Number(x.value);if(!x.value.trim()||!Number.isFinite(v)||v< (k==='reps'?1:0)||v>1000||(k==='reps'&&!Number.isInteger(v))){toast('Проверь значение');x.value=w.exercises[i].sets[j][k];return;}w.exercises[i].sets[j][k]=v;save();const c=el.querySelector('#chartEx89');if(c)c.onchange();});el.querySelectorAll('[data-exnote]').forEach(x=>x.onchange=()=>{w.exercises[+x.dataset.exnote].note=x.value.slice(0,500);save();});el.querySelectorAll('[data-rmex]').forEach(b=>b.onclick=()=>{if(confirm('Удалить упражнение из тренировки?')){w.exercises.splice(+b.dataset.rmex,1);redraw();}});el.querySelectorAll('[data-rmset]').forEach(b=>b.onclick=()=>{const [i,j]=b.dataset.rmset.split(',').map(Number);w.exercises[i].sets.splice(j,1);redraw();});el.querySelector('#rest89').onclick=()=>{restUntil89=Date.now()+90000;clearInterval(restTimer89);restTimer89=setInterval(tickRest89,250);tickRest89();};el.querySelector('#stop89').onclick=()=>{restUntil89=0;clearInterval(restTimer89);tickRest89();};tickRest89();}
const select=el.querySelector('#chartEx89');select.onchange=()=>renderRecords89(S,select.value,el.querySelector('#records89'));select.onchange();renderCoach89(el.querySelector('#coach89'),d);}
function previous89(S,id,d){const a=workoutHistory89(S,id).filter(x=>x.date<d);const last=a.at(-1);return last?`Последний подход ${fmtDateShort(last.date)}: ${last.kg} кг × ${last.reps}`:'Первая запись';}
function tickRest89(){const e=document.getElementById('timer89'),n=Math.max(0,Math.ceil((restUntil89-Date.now())/1000));if(e)e.textContent=restUntil89?(n?`${Math.floor(n/60)}:${pad2(n%60)}`:'Отдых завершён'):'Отдых';if(!n&&restUntil89){clearInterval(restTimer89);vibrate(100);restUntil89=0;}}
function renderRecords89(S,id,e){const a=workoutHistory89(S,id);if(!a.length){e.innerHTML='<p class="mb-muted">Нет подходов.</p>';return;}const best=a.reduce((b,x)=>x.kg>b.kg?x:b),dates=[...new Set(a.map(x=>x.date))],points=dates.map((d,i)=>({x:i,y:Math.max(...a.filter(x=>x.date===d).map(x=>x.kg))}));e.innerHTML=`<div class="mb-line"><span>Максимальный записанный вес</span><b>${best.kg} кг × ${best.reps}</b></div><canvas style="width:100%;height:160px"></canvas><p class="mb-muted">Максимальный вес за тренировку; сравнивай с учётом повторений.</p>${dates.slice(-10).reverse().map(d=>`<div class="mb-line"><span>${fmtDateShort(d)}</span><b>${a.filter(x=>x.date===d).map(x=>`${x.kg}×${x.reps}`).join(' · ')}</b></div>`).join('')}`;drawLine(e.querySelector('canvas'),points,'#00cfa0',dates.map(fmtDateShort),-1);}
function readCoach89(k){try{return JSON.parse(localStorage.getItem(k)||'{}')||{};}catch{return {};}}
function renderCoach89(e,d){const ro=isReadOnly(),key='massBuilder89_coach_'+(ro?[activeClient.owner,activeClient.repo,activeClient.file].join('/'):'self'),notes=readCoach89(key);e.innerHTML=`<p class="mb-muted">Локальная заметка на этом устройстве; не отправляется клиенту.</p><textarea maxlength="1000" placeholder="Заметка на выбранную дату">${safeText(notes[d]||'')}</textarea><button class="mb-btn">Сохранить заметку</button>`;e.querySelector('button').onclick=()=>{notes[d]=e.querySelector('textarea').value;try{localStorage.setItem(key,JSON.stringify(notes));toast('Заметка сохранена');}catch{toast('Не удалось сохранить заметку');}};}

loadState();
loadTrainerSettings();
applyTheme();
stripAnchor = todayKey();
autoSnapshot();
bindBaseEvents();
bindMealEvents();
document.getElementById('scaleSeg').value=String(chartScale); if(!document.getElementById('scaleSeg').value){chartScale=28;document.getElementById('scaleSeg').value='28';}
applyTrainerView();
updateBackupInfo();
settings85();settings89();
if(trainerMode&&activeClient){const saved=clients.find(c=>c.owner===activeClient.owner&&c.repo===activeClient.repo&&c.file===activeClient.file);activeClient=null;applyTrainerView();if(saved)enterTrainerMode(saved);}

try{
  if(!localStorage.getItem(ONBOARD_KEY)) renderOnboard();
  else document.getElementById('onboard').style.display = 'none';
}catch(e){ renderOnboard(); }
