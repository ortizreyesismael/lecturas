'use strict';
/* =====================================================================
   Mis Lecturas · versión 2
   ===================================================================== */
const APP_VERSION = '4.0';
const STORE = 'mislecturas.v1';      // misma clave que la v1: los datos se migran solos
const K_PRIOR = 50;                  // páginas a partir de las cuales el libro actual pesa igual que tu historial
const HALF_LIFE_DAYS = 14;           // una sesión de hace 14 días pesa la mitad que una de hoy
const DAY = 86400000;
// Único permiso de Google: crear/editar SOLO los archivos que esta app crea. Sin Gmail, sin el resto de tu Drive.
const SCOPES = 'https://www.googleapis.com/auth/drive.file';
const SHEET_TITLE = 'Registro de lectura';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const BOOKS_API = 'https://www.googleapis.com/books/v1/volumes';   // búsqueda pública, sin tu cuenta
const COVER_HOSTS = ['books.google.com', 'books.googleusercontent.com', 'covers.openlibrary.org'];
const OPENLIB = 'https://openlibrary.org';                                     // segunda fuente pública, sin cuenta
const STATUS_LBL = {toread:'Por leer', reading:'Leyendo', finished:'Terminado', abandoned:'Abandonado'};
const STATUS_FROM = Object.fromEntries(Object.entries(STATUS_LBL).map(([k,v])=>[v,k]));

/* ================= Estado y migración ================= */
function defaults(){return{schema:2,rev:0,books:[],sessions:[],timer:null,
  sync:{spreadsheetId:null,email:null,lastSync:null,syncedRev:0},
  settings:{clientId:'',goals:{dailyMin:30,yearBooks:12},reminder:'21:00'}}}
function migrate(d){
  const b=defaults();
  const S={...b,...d,sync:{...b.sync,...(d.sync||{})},settings:{...b.settings,...(d.settings||{}),goals:{...b.settings.goals,...((d.settings||{}).goals||{})}}};
  delete S.sync.token;delete S.sync.tokenExp;                // la v1 guardaba el token: se elimina
  for(const s of S.sessions){
    if(s.seconds==null&&s.minutes!=null)s.seconds=Math.round(s.minutes*60);   // v1 → segundos
    delete s.minutes;if(s.note==null)s.note='';
  }
  for(const k of S.books){
    if(k.startedAt===undefined)k.startedAt=k.status==='toread'?null:k.createdAt;
    if(k.isbn==null)k.isbn='';if(k.cover==null)k.cover='';if(k.rating===undefined)k.rating=null;if(k.review==null)k.review='';
  }
  // tonos de identidad: se asignan en orden de alta a los libros que aún no tienen
  S.books.slice().sort((a,b)=>a.createdAt-b.createdAt).forEach((k,i)=>{if(!(Number.isInteger(k.hue)&&k.hue>=0&&k.hue<4))k.hue=i%4});
  S.schema=2;return S;
}
let S=(()=>{try{const d=JSON.parse(localStorage.getItem(STORE));if(d)return migrate(d)}catch(_){}return defaults()})();
const persist=()=>localStorage.setItem(STORE,JSON.stringify(S));
persist();
// El token de acceso vive SOLO en memoria; nunca se guarda en el dispositivo.
const MEM={token:null,tokenExp:0};
const isDirty=()=>S.rev!==S.sync.syncedRev;
function changed(){S.rev++;persist();render();autoSync()}

/* ================= Utilidades ================= */
const $=s=>document.querySelector(s);
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const dateKey=ms=>{const d=new Date(ms);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`};
const timeStr=ms=>{const d=new Date(ms);return `${pad(d.getHours())}:${pad(d.getMinutes())}`};
const startOfDay=ms=>{const d=new Date(ms);d.setHours(0,0,0,0);return d.getTime()};
const addDays=(ms,n)=>{const d=new Date(ms);d.setDate(d.getDate()+n);return d.getTime()};
const fmtDay=ms=>{const s=new Date(ms).toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'long'});return s[0].toUpperCase()+s.slice(1)};
const fmtShort=ms=>new Date(ms).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'});
const fmtDM=ms=>new Date(ms).toLocaleDateString('es-MX',{day:'numeric',month:'short'});
const plural=(n,a,b)=>`${n} ${n===1?a:b}`;
function fmtDur(min){if(min==null||!isFinite(min))return '—';min=Math.round(min);if(min<60)return `${min} min`;
  const h=Math.floor(min/60),m=min%60;return m?`${h} h ${m} min`:`${h} h`}
// 33:33 · 1:05:09
function fmtHMS(sec){sec=Math.max(0,Math.round(sec));const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return h?`${h}:${pad(m)}:${pad(s)}`:`${m}:${pad(s)}`}
const fmtHMSfull=sec=>{sec=Math.max(0,Math.round(sec));return `${Math.floor(sec/3600)}:${pad(Math.floor(sec%3600/60))}:${pad(sec%60)}`};
// velocidad (min/pág) → "1:19 min/pág" o "47 s/pág"
function fmtPace(minPerPage){if(minPerPage==null||!isFinite(minPerPage))return '—';const s=Math.round(minPerPage*60);
  return s<60?`${s} s/pág`:`${Math.floor(s/60)}:${pad(s%60)} min/pág`}
const fmtPaceShort=m=>{const s=Math.round(m*60);return s<60?`${s}s`:`${Math.floor(s/60)}:${pad(s%60)}`};
const fmtClock=ms=>fmtHMS(ms/1000);
const stars=n=>n?'★'.repeat(n)+'☆'.repeat(5-n):'';
let toastT;function toast(m,ok=true){const t=$('#toast');t.innerHTML=(ok?icon('check'):'')+'<span>'+esc(m)+'</span>';t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),2600)}
// Vibración muy breve como confirmación táctil (Android); se ignora si el sistema no la permite.
const haptic=(ms=8)=>{try{navigator.vibrate&&navigator.vibrate(ms)}catch(_){}};
const int=v=>{const n=parseInt(v,10);return isNaN(n)?null:n};
// Texto limpio: sin caracteres de control (se permiten saltos de línea en notas) y con largo máximo.
const cleanText=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const cleanMultiline=(v,max)=>String(v??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,' ').trim().slice(0,max);
const cleanIsbn=v=>String(v??'').toUpperCase().replace(/[^0-9X]/g,'').slice(0,13);
// ISBN-10 o ISBN-13 (con o sin guiones/espacios) → ISBN-13 válido, o null si el dígito verificador no cuadra.
function normalizeIsbn(v){
  const s=String(v??'').toUpperCase().replace(/[^0-9X]/g,'');
  if(/^\d{9}[\dX]$/.test(s)){let sum=0;for(let i=0;i<10;i++)sum+=(s[i]==='X'?10:+s[i])*(10-i);if(sum%11)return null;
    const b='978'+s.slice(0,9);let t=0;for(let i=0;i<12;i++)t+=(+b[i])*(i%2?3:1);return b+((10-t%10)%10)}
  if(/^97[89]\d{10}$/.test(s)){let t=0;for(let i=0;i<12;i++)t+=(+s[i])*(i%2?3:1);return (10-t%10)%10===+s[12]?s:null}
  return null;
}
const looksLikeIsbn=v=>/^[\dXx][\d\sXx-]{8,16}$/.test(String(v||'').trim());
function cleanCover(u){try{const x=new URL(String(u||''));if(x.protocol!=='https:'||!COVER_HOSTS.includes(x.hostname))return '';return x.href.slice(0,500)}catch(_){return ''}}


/* ================= Íconos de línea (heredan el color de los tokens) ================= */
const ICON_PATHS={
  book:'<path d="M3 5.5c2.7-1 5.7-1 9 1 3.3-2 6.3-2 9-1V19c-2.7-1-5.7-1-9 1-3.3-2-6.3-2-9-1z"/><path d="M12 6.5V20"/>',
  bookmark:'<path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z"/>',
  chart:'<path d="M3 20.5h18"/><path d="M6 20V14"/><path d="M12 20V8"/><path d="M18 20V4"/>',
  user:'<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1.2-3.8 4-5.5 7.5-5.5s6.3 1.7 7.5 5.5"/>',
  cloud:'<path d="M7 18.5h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6-1.3A4.7 4.7 0 0 0 7 18.5z"/>',
  play:'<path class="f" d="M8 5.2v13.6L19 12z"/>',
  pause:'<rect class="f" x="6.5" y="5" width="3.8" height="14" rx="1.2"/><rect class="f" x="13.7" y="5" width="3.8" height="14" rx="1.2"/>',
  stop:'<rect class="f" x="6" y="6" width="12" height="12" rx="2.5"/>',
  timer:'<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2"/><path d="M9.5 2.8h5"/>',
  check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  warn:'<path d="M12 4.2 21 19.8H3z"/><path d="M12 10v4.2"/><path d="M12 17.2v.1"/>',
  sync:'<path d="M19.5 12a7.5 7.5 0 0 1-13.4 4.6"/><path d="M4.5 12a7.5 7.5 0 0 1 13.4-4.6"/><path d="M18.2 3.5v4.3h-4.3"/><path d="M5.8 20.5v-4.3h4.3"/>',
  bell:'<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.8a2 2 0 0 0 4 0"/>',
  flame:'<path d="M12 3c.8 3 4.5 4.6 4.5 9.3a4.5 4.5 0 0 1-9 0c0-2.2 1-3.4 2.1-4.4.1 1.9 1 3 2.1 3.2C11 8.5 11 5.8 12 3z"/>',
  plus:'<path d="M12 5v14"/><path d="M5 12h14"/>',
  back:'<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  camera:'<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.5"/>',
  scan:'<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8"/><path d="M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8"/><path d="M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16"/><path d="M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M7.5 8.5v7"/><path d="M10.5 8.5v7"/><path d="M13 8.5v7"/><path d="M16.5 8.5v7"/>',
  home:'<path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H5.5A1.5 1.5 0 0 1 4 19z"/>',
  calendar:'<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16"/><path d="M8.5 3.5v4"/><path d="M15.5 3.5v4"/>',
  more:'<circle cx="12" cy="12" r="8.5"/><circle class="f" cx="8.3" cy="12" r="1.15"/><circle class="f" cx="12" cy="12" r="1.15"/><circle class="f" cx="15.7" cy="12" r="1.15"/>',
  sliders:'<path d="M4 7h9"/><path d="M17 7h3"/><circle cx="15" cy="7" r="2"/><path d="M4 17h3"/><path d="M11 17h9"/><circle cx="9" cy="17" r="2"/>',
  award:'<circle cx="12" cy="9.5" r="5.5"/><path d="M9 14.3 7.5 21l4.5-2.4 4.5 2.4-1.5-6.7"/>',
  spark:'<path d="M12 3.5c.6 4.3 2.2 5.9 6.5 6.5-4.3.6-5.9 2.2-6.5 6.5-.6-4.3-2.2-5.9-6.5-6.5 4.3-.6 5.9-2.2 6.5-6.5z"/><path d="M18.5 16.5c.2 1.4.7 1.9 2 2-1.3.2-1.8.7-2 2-.2-1.3-.7-1.8-2-2 1.3-.1 1.8-.6 2-2z"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  share:'<path d="M12 3.5v11"/><path d="M8 7.5l4-4 4 4"/><path d="M6 11.5H5v8.5h14v-8.5h-1"/>',
  trash:'<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l.9 12.2a1.5 1.5 0 0 0 1.5 1.3h6.2a1.5 1.5 0 0 0 1.5-1.3L17.5 7"/>',
};
const icon=(n,cls='')=>`<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON_PATHS[n]||''}</svg>`;

/* ================= Libros y sesiones ================= */
const bookById=id=>S.books.find(b=>b.id===id);
const pagesOf=s=>s.toPage-s.fromPage+1;
const minOf=s=>s.seconds/60;
const sessionsOf=id=>S.sessions.filter(s=>s.bookId===id).sort((a,b)=>a.start-b.start);
const totalPages=b=>b.endPage-b.startPage+1;
function currentPage(b){const ss=sessionsOf(b.id);return ss.length?Math.max(b.startPage-1,...ss.map(s=>s.toPage)):b.startPage-1}
const nextPage=b=>Math.min(currentPage(b)+1,b.endPage);
const progress=b=>Math.max(0,Math.min(1,(currentPage(b)-b.startPage+1)/totalPages(b)));
function lastActivity(b){const ss=sessionsOf(b.id);return ss.length?ss[ss.length-1].start:(b.startedAt||b.createdAt)}

/* ================= Predicción (con segundos) =================
   1) Historial: min/pág de todos tus OTROS libros.
   2) Este libro: min/pág con más peso a las sesiones recientes (vida media 14 días).
   3) velocidad = (50·historial + páginasLeídas·esteLibro) / (50 + páginasLeídas)
   4) Fecha fin: tiempo restante ÷ minutos promedio al día que le dedicas a este libro. */
function historicalSpeed(excludeId){
  let m=0,p=0;const ids=new Set();
  for(const s of S.sessions){if(s.bookId===excludeId)continue;const pg=pagesOf(s);if(pg<=0)continue;m+=minOf(s);p+=pg;ids.add(s.bookId)}
  return p>=20?{speed:m/p,books:ids.size}:null;
}
function predict(b){
  const ss=sessionsOf(b.id).filter(s=>pagesOf(s)>0);
  const P=ss.reduce((a,s)=>a+pagesOf(s),0),SEC=ss.reduce((a,s)=>a+s.seconds,0),M=SEC/60;
  const now=Date.now();let num=0,den=0;
  for(const s of ss){const w=Math.pow(.5,Math.max(0,now-s.start)/DAY/HALF_LIFE_DAYS);num+=minOf(s)*w;den+=pagesOf(s)*w}
  const cur=den>0?num/den:null,hist=historicalSpeed(b.id);
  let speed=null,basis='none';
  if(cur!=null&&hist){speed=(K_PRIOR*hist.speed+P*cur)/(K_PRIOR+P);basis='mix'}
  else if(cur!=null){speed=cur;basis='book'}else if(hist){speed=hist.speed;basis='hist'}
  const remPages=b.status==='toread'?totalPages(b):Math.max(0,b.endPage-currentPage(b));
  const remMin=speed!=null?remPages*speed:null;
  let daily=null,finish=null;
  if(ss.length){const days=Math.max(1,Math.round((startOfDay(now)-startOfDay(ss[0].start))/DAY)+1);daily=M/days}
  if(remMin!=null&&daily>0)finish=addDays(startOfDay(now),Math.ceil(remMin/daily));
  return {P,SEC,M,cur,avg:P?M/P:null,hist,speed,basis,remPages,remMin,daily,finish,count:ss.length};
}

/* ================= Metas y racha ================= */
function streaks(){
  const days=new Set(S.sessions.map(s=>dateKey(s.start)));
  let cur=0,d=startOfDay(Date.now());
  if(!days.has(dateKey(d)))d=addDays(d,-1);                 // si hoy aún no lees, la racha sigue viva desde ayer
  while(days.has(dateKey(d))){cur++;d=addDays(d,-1)}
  const sorted=[...days].sort();let best=0,run=0,prev=null;
  for(const k of sorted){const t=new Date(k+'T00:00').getTime();run=prev!=null&&dateKey(addDays(prev,1))===k?run+1:1;best=Math.max(best,run);prev=t}
  return {cur,best,readToday:days.has(dateKey(Date.now()))};
}
const secondsOnDay=ms=>{const k=dateKey(ms);return S.sessions.filter(s=>dateKey(s.start)===k).reduce((a,s)=>a+s.seconds,0)};
function yearStats(){
  const y=new Date().getFullYear(),y0=new Date(y,0,1).getTime(),y1=new Date(y+1,0,1).getTime();
  const done=S.books.filter(b=>b.status==='finished'&&b.finishedAt>=y0&&b.finishedAt<y1).length;
  const frac=(Date.now()-y0)/(y1-y0);
  return {y,done,projected:frac>0.02?Math.round(done/frac):null};
}

/* ================= Cronómetro (precisión de segundos) ================= */
const timerElapsed=()=>{const t=S.timer;if(!t)return 0;return (t.pausedAt||Date.now())-t.startedAt-t.pausedTotal};
function startTimer(bookId){
  if(S.timer){
    if(S.timer.bookId===bookId){if(S.timer.pausedAt){togglePause()}go('#/leer');return}   // reanudar la misma sesión
    return askSwitch(bookId)}
  const b=bookById(bookId);
  if(b&&b.status==='toread'){b.status='reading';b.startedAt=Date.now();S.rev++}
  S.timer={bookId,startedAt:Date.now(),pausedTotal:0,pausedAt:null};persist();haptic(12);go('#/leer');
}
// Hay una sesión corriendo en otro libro: no se pierde tiempo por accidente.
function askSwitch(newId){
  const t=S.timer,ob=bookById(t.bookId),nb=bookById(newId);
  const f=openDialog(`<h2>Tienes una sesión en curso</h2>
    <p class="muted">${esc(ob?ob.title:'Otro libro')} · ${fmtClock(timerElapsed())}${t.pausedAt?' (en pausa)':''}</p>
    <div class="switch-opts">
      <button type="button" class="btn primary block" data-sw="save">Guardar esa sesión y empezar ${esc(nb?nb.title:'este libro')}</button>
      <button type="button" class="btn block" data-sw="keep">Seguir con ${esc(ob?ob.title:'la sesión actual')}</button>
      <button type="button" class="btn ghost block" data-sw="discard">Descartar esa sesión y empezar este libro</button></div>`,null,{bare:true});
  f.querySelector('.switch-opts').addEventListener('click',e=>{const b=e.target.closest('[data-sw]');if(!b)return;const k=b.dataset.sw;dlg.close();
    if(k==='keep')setTimeout(()=>go('#/leer'),30);
    else if(k==='discard'){if(confirm('¿Descartar la sesión sin guardarla? Ese tiempo no se registrará.')){S.timer=null;persist();setTimeout(()=>startTimer(newId),30)}}
    else setTimeout(()=>{const tt=S.timer;if(!tt)return startTimer(newId);if(!tt.pausedAt){tt.pausedAt=Date.now();persist()}
      openSessionDialog({bookId:tt.bookId,start:tt.startedAt,seconds:Math.max(1,Math.round(timerElapsed()/1000)),fromTimer:true,after:()=>startTimer(newId)})},30)});
}
function togglePause(){const t=S.timer;if(!t)return;
  if(t.pausedAt){t.pausedTotal+=Date.now()-t.pausedAt;t.pausedAt=null}else t.pausedAt=Date.now();persist();render()}
function stopTimer(){const t=S.timer;if(!t)return;if(!t.pausedAt){t.pausedAt=Date.now();persist();render()}
  openSessionDialog({bookId:t.bookId,start:t.startedAt,seconds:Math.max(1,Math.round(timerElapsed()/1000)),fromTimer:true})}
function discardTimer(){if(confirm('¿Descartar esta lectura sin guardarla?')){S.timer=null;persist();go('#/')}}

/* ================= Diálogos ================= */
const dlg=$('#dlg');
dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close()});
function openDialog(html,onSubmit,{submit='Guardar',danger=null,onCancel=null,cancel='Cancelar',bare=false,extra=null}={}){
  const f=$('#dlgForm');
  if(bare){f.innerHTML=html+`<div class="dlg-actions"><span class="sp"></span><button type="button" class="btn ghost" id="dlgCancel">Cerrar</button></div>`;
    f.onsubmit=e=>e.preventDefault();$('#dlgCancel').onclick=()=>dlg.close();dlg.showModal();return f}
  f.innerHTML=html+`<p class="err" id="dlgErr" hidden></p><div class="dlg-actions">
    ${danger?`<button type="button" class="btn danger" id="dlgDanger">${esc(danger.label)}</button>`:''}${extra?`<button type="button" class="btn ghost" id="dlgExtra">${esc(extra.label)}</button>`:''}<span class="sp"></span>
    ${cancel?`<button type="button" class="btn ghost" id="dlgCancel">${esc(cancel)}</button>`:''}<button type="submit" class="btn primary">${esc(submit)}</button></div>`;
  f.onsubmit=e=>{e.preventDefault();const r=onSubmit(new FormData(f));
    if(typeof r==='string'){const er=$('#dlgErr');er.textContent=r;er.hidden=false;er.scrollIntoView({block:'nearest'});return}dlg.close()};
  if(cancel)$('#dlgCancel').onclick=()=>{dlg.close();onCancel&&onCancel()};
  if(danger)$('#dlgDanger').onclick=()=>{if(danger.run()!==false)dlg.close()};
  if(extra)$('#dlgExtra').onclick=()=>{dlg.close();setTimeout(extra.run,30)};
  dlg.showModal();return f;
}
const coverImg=(url,cls='cover',b=null)=>url?`<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer"${b?` style="--bk:var(--bk${hueOf(b)})"`:''}>`
  :`<div class="${cls} nocover"${b?` style="--bk:var(--bk${hueOf(b)})"`:''}>${icon('book')}</div>`;
// Cada libro recibe uno de 4 tonos fijos (petróleo, naranja quemado, vino, lima) según su ID: el color sigue al libro, nunca a su posición.
function hueOf(b){if(b&&Number.isInteger(b.hue)&&b.hue>=0&&b.hue<4)return b.hue;
  let h=0;const id=String(b&&b.id||'');for(let i=0;i<id.length;i++)h=(h*31+id.charCodeAt(i))>>>0;return h%4}
// Libro nuevo: el tono menos usado; en empate, el que sigue al del último libro agregado (se reparten parejo).
function nextHue(){const c=[0,0,0,0];for(const b of S.books)c[hueOf(b)]++;const last=S.books.length?hueOf(S.books[S.books.length-1]):-1;
  let best=null;for(let k=1;k<=4;k++){const h=(last+k)%4;if(best===null||c[h]<c[best])best=h}return best}
const bkStyle=b=>`style="--bk:var(--bk${hueOf(b)})"`;

/* ---------- Libro: alta/edición con búsqueda de portada ---------- */
function openBookDialog(id,{status='reading'}={}){
  const b=id?bookById(id):null;
  const f=openDialog(`<h2>${b?'Editar libro':status==='toread'?'Agregar a “Por leer”':'Nuevo libro'}</h2>
    <div class="search">
      <label>Buscar por título o ISBN<input id="bkQ" placeholder="Título o ISBN (10 o 13 dígitos)" autocomplete="off" enterkeyhint="search"></label>
      <button type="button" class="btn" id="bkGo">Buscar</button>
    </div>
    <button type="button" class="btn ghost scanbtn" id="bkScan">${icon('scan')}Escanear código de barras</button>
    <div id="bkRes" role="status" aria-live="polite"></div>
    <div class="pick">${coverImg(b?.cover,'cover')}<div style="flex:1">
      <label>Título<input name="title" maxlength="200" value="${esc(b?.title)}" autocomplete="off"></label>
      <label>Autor (opcional)<input name="author" maxlength="120" value="${esc(b?.author)}" autocomplete="off"></label></div></div>
    <div class="row2">
      <label>Página donde empieza<input name="start" type="number" inputmode="numeric" value="${b?b.startPage:1}"></label>
      <label>Página donde termina<input name="end" type="number" inputmode="numeric" value="${b?b.endPage:''}"></label>
    </div>
    <p class="help">Revisa la página final: si el libro trae índice, notas o apéndices, pon la última página del texto que sí vas a leer.</p>
    <label>ISBN (opcional)<input name="isbn" inputmode="numeric" maxlength="17" value="${esc(b?.isbn)}" autocomplete="off" placeholder="Al escribirlo se completan los datos"></label>
    <p class="help" id="isbnMsg" hidden></p>
    <input type="hidden" name="cover" value="${esc(b?.cover)}">
    ${b?'':`<label>¿Dónde lo agrego?</label><div class="seg">
      <label class="segopt"><input type="radio" name="status" value="reading" ${status!=='toread'?'checked':''}><span>Lo estoy leyendo</span></label>
      <label class="segopt"><input type="radio" name="status" value="toread" ${status==='toread'?'checked':''}><span>Por leer</span></label></div>`}`,
  fd=>{
    const title=cleanText(fd.get('title'),200),author=cleanText(fd.get('author'),120);
    const start=int(fd.get('start')),end=int(fd.get('end'));
    const rawIsbn=String(fd.get('isbn')||'').trim(),isbn=rawIsbn?normalizeIsbn(rawIsbn):'',cover=cleanCover(fd.get('cover'));
    if(rawIsbn&&!isbn)return 'Revisa el ISBN: debe tener 10 o 13 dígitos válidos (los guiones no importan).';
    if(!title)return 'Escribe el título.';
    if(start==null||start<1)return 'La página de inicio debe ser 1 o mayor.';
    if(end==null||end<start||end>20000)return 'La página final debe ser mayor que la de inicio (máx. 20000).';
    if(b){const maxRead=Math.max(0,...sessionsOf(b.id).map(s=>s.toPage));
      if(maxRead>end)return `Ya registraste lectura hasta la página ${maxRead}; la página final no puede ser menor.`;
      Object.assign(b,{title,author,startPage:start,endPage:end,isbn,cover})}
    else{const st=fd.get('status')==='toread'?'toread':'reading';
      const nb={id:uid(),hue:nextHue(),title,author,startPage:start,endPage:end,isbn,cover,status:st,rating:null,review:'',
        createdAt:Date.now(),startedAt:st==='reading'?Date.now():null,finishedAt:null};
      S.books.push(nb);location.hash='#/libro/'+nb.id}
    changed();
  },{submit:b?'Guardar':'Agregar libro'});
  let results=[];
  const isbnIn=f.elements.isbn,msg=$('#isbnMsg'),box=$('#bkRes'),q=$('#bkQ');
  const userIsbn=()=>normalizeIsbn(isbnIn.value);
  // Completa los campos con un resultado. Si la persona ya escribió un ISBN válido, se CONSERVA (es su edición).
  const fill=r=>{f.elements.title.value=r.title;f.elements.author.value=r.author||'';if(r.pages)f.elements.end.value=r.pages;
    const mine=userIsbn();if(!mine&&r.isbn)isbnIn.value=r.isbn;f.elements.cover.value=r.cover||'';
    f.querySelector('.pick').firstElementChild.outerHTML=coverImg(r.cover,'cover');return !!(mine&&(!r.isbn||mine!==r.isbn))};
  const state=(kind,html)=>{box.innerHTML=`<div class="st st-${kind}">${kind==='load'?'<span class="spin" aria-hidden="true"></span>':kind==='ok'?icon('check','ic-sage'):kind==='err'||kind==='off'?icon('warn','ic-accent'):icon('book')}<div>${html}</div></div>`};
  const OFFLINE='<b>Sin conexión.</b> Buscar libros necesita internet. Puedes escribir los datos a mano y guardar; todo lo demás funciona sin conexión.';
  const notFoundIsbn=n=>`<b>No encontré el ISBN ${n} en los catálogos.</b> Lo dejé en el campo ISBN para que se guarde con tu edición. Prueba buscando por título:<button type="button" class="btn sm inline" data-title-search>Buscar por título</button>`;
  const showResults=(res,label)=>{results=res.items;
    if(res.invalidIsbn)return state('err','<b>Ese ISBN no es válido.</b> Revisa los dígitos: el último se calcula con los demás, así que un número mal escrito se detecta.');
    if(res.failed)return state(navigator.onLine?'err':'off',navigator.onLine?'<b>El servicio de búsqueda no respondió.</b> Intenta en un minuto o escribe los datos a mano.':OFFLINE);
    if(!results.length)return label?state('none',notFoundIsbn(label)):state('none','<b>No encontré resultados.</b> Prueba con menos palabras (solo el título) o escribe los datos a mano.');
    box.innerHTML=(label?`<p class="muted sm keepnote">No apareció tu edición exacta. Si eliges uno, conservo tu ISBN ${label}.</p>`:'')+results.map((r,i)=>`<button type="button" class="result" data-pick="${i}">${coverImg(r.cover,'thumb')}
        <span><b>${esc(r.title)}</b><br><span class="muted sm">${esc(r.author||'Autor desconocido')}${r.pages?' · '+r.pages+' págs':''}</span></span></button>`).join('')};
  const run=async()=>{
    const text=cleanText(q.value,120);if(text.length<2){q.focus();return}
    if(!navigator.onLine)return state('off',OFFLINE);
    const asIsbn=looksLikeIsbn(text)?normalizeIsbn(text):null;
    if(looksLikeIsbn(text)&&!asIsbn)return showResults({items:[],invalidIsbn:true});
    if(asIsbn)isbnIn.value=asIsbn;                 // el ISBN que escribió se guarda aunque no aparezca
    state('load','Buscando…');
    const res=await searchBooks(text);showResults(res,asIsbn&&!res.items.length?asIsbn:null);
  };
  $('#bkGo').onclick=run;
  q.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();run()}});
  box.addEventListener('click',e=>{
    if(e.target.closest('[data-title-search]')){q.value='';q.placeholder='Escribe el título, por ejemplo: La tregua';q.focus();box.innerHTML='';return}
    const el=e.target.closest('[data-pick]');if(!el)return;const r=results[+el.dataset.pick];if(!r)return;
    const kept=fill(r);state('ok',kept?`<b>Datos cargados.</b> Conservé tu ISBN ${userIsbn()}. Revisa la página final: tu edición puede tener otro número de páginas.`:'<b>Datos cargados.</b> Revisa la página final.')});
  // ISBN escrito (o escaneado) en su campo → se buscan y completan los datos solos
  let lastIsbn='';
  const isbnMsg=(kind,html)=>{msg.hidden=false;msg.className='help st-'+kind;msg.innerHTML=html};
  const lookup=async()=>{const n=userIsbn();
    if(!n){if(isbnIn.value.replace(/[^0-9Xx]/g,'').length>=10)isbnMsg('err','Ese ISBN no es válido. Revisa los dígitos.');else msg.hidden=true;return}
    if(n===lastIsbn)return;lastIsbn=n;isbnIn.value=n;
    if(!navigator.onLine)return isbnMsg('off','ISBN válido y guardado. Sin conexión no puedo buscar sus datos: escríbelos a mano.');
    isbnMsg('load','Buscando datos del ISBN…');
    const res=await searchBooks(n);
    if(res.items.length){fill(res.items[0]);isbnMsg('ok',`${icon('check','ic-sage')} Datos completados. Revisa la página final.`)}
    else if(res.failed)isbnMsg('err','El servicio de búsqueda no respondió. Tu ISBN quedó guardado; intenta en un minuto o escribe los datos.');
    else{isbnMsg('none',`No encontré este ISBN en los catálogos. Quedó guardado con tu libro. <button type="button" class="btn sm inline" data-title-search2>Buscar por título</button>`)}};
  isbnIn.addEventListener('input',()=>{const len=isbnIn.value.replace(/[^0-9Xx]/g,'').length;if(len===10||len===13)lookup();else msg.hidden=true});
  isbnIn.addEventListener('change',lookup);
  msg.addEventListener('click',e=>{if(e.target.closest('[data-title-search2]')){q.value='';q.placeholder='Escribe el título, por ejemplo: La tregua';q.scrollIntoView({block:'center'});q.focus()}});
  // Escáner: la cámara se pide SOLO al tocar este botón
  $('#bkScan').onclick=()=>openScanner(code=>{isbnIn.value=code;lastIsbn='';lookup()});
}

/* ================= Escáner de código de barras (ISBN = EAN-13 que empieza con 978/979) =================
   1) BarcodeDetector del sistema si existe (Chrome en Android).
   2) Si no, ZXing incluido en la app (zxing.min.js, se carga solo al abrir el escáner; sin internet).
   3) Respaldo: tomar una foto del código. La cámara se pide únicamente al tocar "Escanear". */
let zxingP=null;
function loadZXing(){if(window.ZXing)return Promise.resolve(window.ZXing);
  if(!zxingP)zxingP=new Promise((ok,ko)=>{const sc=document.createElement('script');sc.src='zxing.min.js';sc.onload=()=>ok(window.ZXing);sc.onerror=()=>{zxingP=null;ko(new Error('ZXING_LOAD'))};document.head.appendChild(sc)});
  return zxingP}
async function makeDecoder(){
  try{if('BarcodeDetector' in window){const fm=await BarcodeDetector.getSupportedFormats();if(fm.includes('ean_13')){const d=new BarcodeDetector({formats:['ean_13']});
    return {kind:'native',decode:async src=>{const r=await d.detect(src);return r.length?r[0].rawValue:null}}}}}catch(_){}
  const Z=await loadZXing();const reader=new Z.MultiFormatReader();const hints=new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS,[Z.BarcodeFormat.EAN_13]);hints.set(Z.DecodeHintType.TRY_HARDER,true);reader.setHints(hints);
  const cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true});
  return {kind:'zxing',decode:async src=>{const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height;if(!w||!h)return null;
    const sc=Math.min(1,1280/Math.max(w,h));cv.width=Math.round(w*sc);cv.height=Math.round(h*sc);cx.drawImage(src,0,0,cv.width,cv.height);
    try{const lum=new Z.HTMLCanvasElementLuminanceSource(cv);return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(lum))).getText()}catch(_){return null}}};
}
const isbnFromCode=c=>{const s=String(c||'').replace(/\D/g,'');return /^97[89]\d{10}$/.test(s)?normalizeIsbn(s):null};
function openScanner(onCode){
  const sd=$('#scanDlg');let stream=null,timer=null,dec=null,done=false;
  sd.innerHTML=`<div class="scan"><div class="scan-h"><h2>Escanear ISBN</h2><button type="button" class="iconbtn" data-close aria-label="Cerrar escáner">${icon('plus','x')}</button></div>
    <div class="scan-v"><video playsinline muted aria-label="Vista de la cámara"></video><div class="scan-frame" aria-hidden="true"></div></div>
    <p class="scan-s" role="status">Apunta al código de barras de la contraportada (el que empieza con 978 o 979).</p>
    <div class="btns two"><label class="btn"><input type="file" accept="image/*" capture="environment" hidden>${icon('camera')}Tomar foto</label>
    <button type="button" class="btn" data-close>Escribir a mano</button></div></div>`;
  const video=sd.querySelector('video'),status=sd.querySelector('.scan-s'),file=sd.querySelector('input[type=file]');
  const say=t=>{status.textContent=t};
  const stop=()=>{done=true;clearInterval(timer);timer=null;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}};
  const close=()=>{stop();sd.close();document.removeEventListener('visibilitychange',onVis)};
  const found=code=>{const n=isbnFromCode(code);
    if(!n){say('Ese código no es un ISBN. Busca el que empieza con 978 o 979 (no el del precio).');return false}
    haptic(15);close();onCode(n);return true};
  const onVis=()=>{if(document.hidden)close()};document.addEventListener('visibilitychange',onVis);
  sd.querySelectorAll('[data-close]').forEach(b=>b.onclick=close);
  sd.addEventListener('cancel',e=>{e.preventDefault();close()},{once:true});
  file.onchange=async()=>{const fl=file.files[0];file.value='';if(!fl)return;say('Leyendo la foto…');
    try{dec=dec||await makeDecoder();const img=new Image();img.src=URL.createObjectURL(fl);await img.decode();
      const code=await dec.decode(img);URL.revokeObjectURL(img.src);
      if(!code)say('No pude leer el código en la foto. Acércate, que el código ocupe casi todo el ancho y haya buena luz.');else found(code)}
    catch(e){safeLog('scan',e);say('No pude leer la foto. Intenta de nuevo o escribe el ISBN a mano.')}};
  sd.showModal();
  (async()=>{
    try{dec=await makeDecoder()}catch(e){safeLog('scan',e);say('No pude iniciar el lector. Puedes escribir el ISBN a mano.');return}
    if(!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia)){say('Este navegador no permite usar la cámara en vivo. Usa “Tomar foto”.');return}
    say('Pidiendo permiso para usar la cámara…');
    try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false})}
    catch(e){safeLog('camera',{name:e&&e.name});say(e&&e.name==='NotAllowedError'?'Sin permiso de cámara. Puedes usar “Tomar foto” o escribir el ISBN; el permiso se cambia en los ajustes del navegador.':'No pude abrir la cámara. Usa “Tomar foto” o escribe el ISBN.');return}
    if(done){stop();return}
    video.srcObject=stream;try{await video.play()}catch(_){}
    say('Apunta al código de barras de la contraportada (el que empieza con 978 o 979).');
    let busy=false;timer=setInterval(async()=>{if(busy||done||video.readyState<2)return;busy=true;
      try{const c=await dec.decode(video);if(c)found(c)}catch(_){}busy=false},dec.kind==='native'?180:320);
  })();
}

// Búsqueda pública de libros: Google Books y, de respaldo, Open Library. Ninguna usa tu cuenta ni tu token;
// solo se envía el título o ISBN que escribes. Si una fuente falla o no encuentra nada, se intenta la otra.
async function fetchJson(url){
  const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!r.ok)throw new Error('HTTP_'+r.status);return r.json();
}
const GB_FIELDS=encodeURIComponent('items(volumeInfo(title,subtitle,authors,pageCount,imageLinks/thumbnail,industryIdentifiers))');
async function gbSearch(query){
  const j=await fetchJson(`${BOOKS_API}?q=${encodeURIComponent(query)}&maxResults=8&printType=books&fields=${GB_FIELDS}`);
  return (j.items||[]).map(it=>{const v=it.volumeInfo||{};const ids=v.industryIdentifiers||[];
    const isbn=(ids.find(x=>x.type==='ISBN_13')||ids.find(x=>x.type==='ISBN_10')||{}).identifier||'';
    const thumb=v.imageLinks&&v.imageLinks.thumbnail?String(v.imageLinks.thumbnail).replace(/^http:/,'https:').replace('&edge=curl',''):'';
    return {title:cleanText(v.title,200),author:cleanText((v.authors||[]).join(', '),120),pages:(v.pageCount|0)>0?v.pageCount|0:null,
      isbn:normalizeIsbn(isbn)||cleanIsbn(isbn),cover:cleanCover(thumb)}}).filter(x=>x.title);
}
async function olIsbn(isbn){
  const j=await fetchJson(`${OPENLIB}/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const v=j['ISBN:'+isbn];if(!v)return [];
  const cover=v.cover&&(v.cover.medium||v.cover.large)?String(v.cover.medium||v.cover.large).replace(/^http:/,'https:'):`https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
  return [{title:cleanText(v.title+(v.subtitle?': '+v.subtitle:''),200),author:cleanText((v.authors||[]).map(a=>a.name).join(', '),120),
    pages:(v.number_of_pages|0)>0?v.number_of_pages|0:null,isbn,cover:cleanCover(cover)}].filter(x=>x.title);
}
async function olSearch(q){
  const j=await fetchJson(`${OPENLIB}/search.json?q=${encodeURIComponent(q)}&limit=8&fields=title,author_name,number_of_pages_median,cover_i,isbn`);
  return (j.docs||[]).map(d=>{const isbn=(d.isbn||[]).map(normalizeIsbn).find(Boolean)||'';
    return {title:cleanText(d.title,200),author:cleanText((d.author_name||[]).slice(0,3).join(', '),120),
      pages:(d.number_of_pages_median|0)>0?d.number_of_pages_median|0:null,isbn,
      cover:d.cover_i?cleanCover(`https://covers.openlibrary.org/b/id/${d.cover_i|0}-M.jpg?default=false`):''}}).filter(x=>x.title);
}
// Devuelve {items, failed}: failed=true si TODAS las fuentes fallaron (sin internet o límite del servicio).
async function searchBooks(q){
  const isbn=looksLikeIsbn(q)?normalizeIsbn(q):null;
  if(looksLikeIsbn(q)&&!isbn)return {items:[],invalidIsbn:true};
  const tries=isbn?[()=>olIsbn(isbn),()=>gbSearch('isbn:'+isbn),()=>gbSearch(isbn)]:[()=>gbSearch(q),()=>olSearch(q)];
  let errors=0;
  for(const t of tries){try{const items=await t();if(items.length)return {items:items.map(x=>isbn&&!x.isbn?{...x,isbn}:x)}}catch(e){errors++;safeLog('books',e)}}
  return {items:[],failed:errors===tries.length};
}

/* ---------- Sesión ---------- */
function openSessionDialog(o){
  const ed=o.id?S.sessions.find(s=>s.id===o.id):null;
  const b=bookById(ed?ed.bookId:o.bookId);if(!b)return;
  const from=ed?ed.fromPage:nextPage(b),to=ed?ed.toPage:'';
  const start=ed?ed.start:(o.start||Date.now());
  const secs=ed?ed.seconds:(o.seconds||null);
  const mm=secs!=null?Math.floor(secs/60):'',ss=secs!=null?secs%60:'';
  openDialog(`<h2>${ed?'Editar sesión':o.fromTimer?'¿Hasta qué página llegaste?':'Agregar sesión'}</h2>
    <p class="muted">${esc(b.title)}</p>
    <div class="row2">
      <label>De la página<input name="from" type="number" inputmode="numeric" value="${from}"></label>
      <label>A la página<input name="to" type="number" inputmode="numeric" value="${to}" ${ed?'':'autofocus'}></label>
    </div>
    <div class="row2">
      <label>Minutos<input name="mm" type="number" inputmode="numeric" min="0" value="${mm}"></label>
      <label>Segundos<input name="ss" type="number" inputmode="numeric" min="0" max="59" value="${ss}"></label>
    </div>
    <div class="row2">
      <label>Fecha<input name="date" type="date" value="${dateKey(start)}"></label>
      <label>Hora de inicio<input name="time" type="time" value="${timeStr(start)}"></label>
    </div>
    <label>Nota (opcional)<textarea name="note" maxlength="1000" rows="3" placeholder="Una frase o idea de esta sesión">${esc(ed?.note)}</textarea></label>`,
  fd=>{
    const f=int(fd.get('from')),t=int(fd.get('to')),m=int(fd.get('mm'))??0,sc=int(fd.get('ss'))??0;
    const d=String(fd.get('date')),tm=String(fd.get('time'));
    if(f==null||t==null)return 'Escribe la página inicial y la final.';
    if(f<b.startPage||t>b.endPage)return `Las páginas deben estar entre ${b.startPage} y ${b.endPage}.`;
    if(t<f)return 'La página final no puede ser menor que la inicial.';
    if(m<0||sc<0||sc>59)return 'Los segundos van de 0 a 59.';
    const total=m*60+sc;if(total<1||total>86400)return 'Escribe cuánto tiempo leíste (entre 0:01 y 24 horas).';
    const st=new Date(`${d}T${tm||'00:00'}`).getTime();if(isNaN(st))return 'Revisa la fecha y la hora.';
    const note=cleanMultiline(fd.get('note'),1000);
    if(ed){Object.assign(ed,{fromPage:f,toPage:t,seconds:total,start:st,note});changed();haptic(10);toast('Sesión corregida');return}
    // Foto "antes" con la MISMA función de predicción de siempre, para el resumen
    const pb=predict(b),before={pct:progress(b),page:Math.max(currentPage(b),b.startPage-1),rem:pb.remMin};
    const sid=uid();S.sessions.push({id:sid,bookId:b.id,start:st,seconds:total,fromPage:f,toPage:t,manual:!o.fromTimer,note});
    if(b.status==='toread'){b.status='reading';b.startedAt=st}
    if(o.fromTimer){S.timer=null;location.hash='#/libro/'+b.id}
    changed();haptic(10);
    setTimeout(()=>openSessionSummary(sid,before,{after:o.after}),60);
  },{submit:'Guardar',danger:ed?{label:'Eliminar',run:()=>{if(!confirm('¿Eliminar esta sesión?'))return false;
      S.sessions=S.sessions.filter(s=>s.id!==ed.id);changed()}}:null});
}

/* ---------- Resumen al terminar una sesión ---------- */
function openSessionSummary(sid,before,{after}={}){
  const s=S.sessions.find(x=>x.id===sid);if(!s)return;const b=bookById(s.bookId);if(!b)return;
  const p=predict(b),pctB=Math.round(before.pct*100),pctA=Math.round(progress(b)*100),pages=pagesOf(s),reachedEnd=s.toPage>=b.endPage&&b.status==='reading';
  const f=openDialog(`<div class="sum-h">${icon('check','ic-sage')}<h2>Sesión guardada</h2></div><p class="muted">${esc(b.title)}</p>
    <div class="statline big3 sum"><div><b>${fmtHMS(s.seconds)}</b><span>Tiempo leído</span></div><div><b>+${pages}</b><span>${pages===1?'Página':'Páginas'}</span></div><div><b>${fmtPace(s.seconds/60/pages).replace(' min/pág','').replace(' s/pág',' s')}</b><span>min por pág.</span></div></div>
    <div class="sum-prog"><div class="list-item"><span>Progreso</span><b class="num">${pctB}% → ${pctA}%</b></div>
      <div class="bar dual"><span class="was" style="width:${pctB}%"></span><span class="now" style="width:${pctA}%"></span></div>
      <p class="muted sm">Pág. ${s.fromPage}–${s.toPage} de ${b.endPage}${reachedEnd?' · ¡llegaste al final!':p.remMin!=null?` · te faltan ~${fmtDur(p.remMin)}${before.rem!=null&&Math.round(before.rem)!==Math.round(p.remMin)?` (antes ~${fmtDur(before.rem)})`:''}`:''}</p></div>
    ${s.note?`<p class="note-q">${esc(s.note)}</p>`:`<label>Nota (opcional)<textarea name="note" maxlength="1000" rows="2" placeholder="Una frase o idea para recordar"></textarea></label>`}`,
  fd=>{const nt=cleanMultiline(fd.get('note'),1000);if(nt&&!s.note){s.note=nt;changed()}
    if(reachedEnd)setTimeout(()=>openFinishDialog(b.id,true),40);else if(after)setTimeout(after,40)},
  {submit:reachedEnd?'Terminar libro':after?'Continuar':'Listo',cancel:null,extra:{label:'Corregir sesión',run:()=>openSessionDialog({id:sid})}});
}

/* ---------- Terminar / reseñar ---------- */
function openFinishDialog(id,finishing){
  const b=bookById(id);if(!b)return;
  const f=openDialog(`<h2>${finishing?'¡Terminaste!':'Tu reseña'}</h2><p class="muted">${esc(b.title)}</p>
    <label>Calificación</label><div class="stars" id="stars">${[1,2,3,4,5].map(n=>`<button type="button" class="star" data-star="${n}" aria-label="${n} estrellas">★</button>`).join('')}</div>
    <input type="hidden" name="rating" value="${b.rating||''}">
    <label>Reseña (opcional)<textarea name="review" maxlength="5000" rows="5" placeholder="¿Qué te pareció? ¿Lo recomendarías?">${esc(b.review)}</textarea></label>`,
  fd=>{
    const r=int(fd.get('rating'));b.rating=r>=1&&r<=5?r:null;b.review=cleanMultiline(fd.get('review'),5000);
    if(finishing&&b.status!=='finished'){b.status='finished';b.finishedAt=Date.now()}
    changed();toast(finishing?'¡Libro terminado!':'Reseña guardada');
  },{submit:finishing?'Terminar libro':'Guardar',cancel:finishing?'Todavía no':'Cancelar'});
  const paint=v=>f.querySelectorAll('.star').forEach(s=>s.classList.toggle('on',+s.dataset.star<=v));
  paint(b.rating||0);
  $('#stars').addEventListener('click',e=>{const s=e.target.closest('.star');if(!s)return;
    const v=+s.dataset.star,cur=int(f.elements.rating.value);const nv=cur===v?0:v;f.elements.rating.value=nv||'';paint(nv)});
}

/* ---------- Metas y recordatorio ---------- */
function openGoalsDialog(){
  const g=S.settings.goals;
  openDialog(`<h2>Metas</h2>
    <label>Minutos de lectura al día<input name="d" type="number" inputmode="numeric" value="${g.dailyMin}"></label>
    <label>Libros a terminar este año<input name="y" type="number" inputmode="numeric" value="${g.yearBooks}"></label>
    <p class="help">Pon 0 para desactivar una meta.</p>`,
  fd=>{const d=int(fd.get('d')),y=int(fd.get('y'));
    if(d==null||d<0||d>720)return 'Minutos al día: entre 0 y 720.';if(y==null||y<0||y>365)return 'Libros al año: entre 0 y 365.';
    S.settings.goals={dailyMin:d,yearBooks:y};persist();render();toast('Metas guardadas')});
}
function openReminderDialog(){
  openDialog(`<h2>Recordatorio diario</h2>
    <p class="small">Se crea un evento diario en el <b>Calendario de tu Samsung</b> con aviso a la hora que elijas. Así te llega la notificación aunque la app esté cerrada.</p>
    <label>Hora<input name="t" type="time" value="${esc(S.settings.reminder)}"></label>
    <p class="help">Al tocar el botón se descarga un archivo .ics. Ábrelo desde la notificación de descarga y elige <b>Calendario</b> → Guardar. Para cambiar la hora después, edita o borra el evento en tu calendario.</p>`,
  fd=>{const t=String(fd.get('t'));if(!/^\d{2}:\d{2}$/.test(t))return 'Elige una hora.';
    S.settings.reminder=t;persist();downloadICS(t);toast('Abre el archivo descargado con Calendario')},{submit:'Agregar a mi calendario'});
}
function downloadICS(t){
  const [h,m]=t.split(':');const d=new Date();if(d.getHours()*60+d.getMinutes()>=(+h)*60+(+m))d.setDate(d.getDate()+1);
  const day=`${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}`;
  const now=new Date(),stamp=`${now.getUTCFullYear()}${pad(now.getUTCMonth()+1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const dur=Math.max(15,S.settings.goals.dailyMin||30);
  const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mis Lecturas//ES','CALSCALE:GREGORIAN','BEGIN:VEVENT',
    `UID:recordatorio-${uid()}@mislecturas`,`DTSTAMP:${stamp}`,`DTSTART:${day}T${h}${m}00`,`DURATION:PT${dur}M`,'RRULE:FREQ=DAILY',
    'SUMMARY:Hora de leer',`DESCRIPTION:Tu meta: ${S.settings.goals.dailyMin||dur} min. Abre Mis Lecturas y toca Empezar a leer.`,
    'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Hora de leer','TRIGGER:PT0M','END:VALARM','END:VEVENT','END:VCALENDAR'].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([ics],{type:'text/calendar;charset=utf-8'}));
  a.download='recordatorio-lectura.ics';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}

/* ================= Gráficas (SVG propio, sin librerías) ================= */
const CW=340;
function niceMax(v){if(!(v>0))return 1;const e=Math.pow(10,Math.floor(Math.log10(v))),f=v/e;return (f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*e}
function chartCard(title,sub,svg,cap,head,rows,style=''){
  return `<div class="card chart" ${style}><h2>${title}</h2>${sub?`<p class="muted sm">${sub}</p>`:''}${svg}
    <p class="cap" data-cap>${esc(cap)}</p>
    <details><summary>Ver datos</summary><table><thead><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details></div>`;
}
function lineChart(pts,avg){
  const H=190,pl=40,pr=62,pt=14,pb=26,w=CW-pl-pr,h=H-pt-pb;
  const xs=pts.map(p=>p.x),x0=Math.min(...xs),x1=Math.max(...xs)===x0?x0+1:Math.max(...xs);
  const ymax=niceMax(Math.max(...pts.map(p=>p.y),...avg.map(p=>p.y))*1.08);
  const sx=x=>pl+(x-x0)/(x1-x0)*w,sy=y=>pt+h-y/ymax*h;
  let g='';
  for(const t of [0,.5,1]){const y=pt+h-h*t;g+=`<line class="c-grid" x1="${pl}" x2="${pl+w}" y1="${y}" y2="${y}"/><text class="c-txt" x="${pl-6}" y="${y+4}" text-anchor="end">${t?fmtPaceShort(ymax*t):'0'}</text>`}
  g+=`<text class="c-txt" x="${pl}" y="${H-6}">pág. ${x0}</text><text class="c-txt" x="${pl+w}" y="${H-6}" text-anchor="end">pág. ${x1}</text>`;
  const path=a=>a.map((p,i)=>`${i?'L':'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
  g+=`<path class="c-avg" d="${path(avg)}"/><path class="c-line" d="${path(pts)}"/>`;
  pts.forEach(p=>{g+=`<circle class="c-dot" cx="${sx(p.x)}" cy="${sy(p.y)}" r="4"/>`});
  // etiquetas directas al final de cada serie, separadas si chocan
  let ly1=sy(pts[pts.length-1].y),ly2=sy(avg[avg.length-1].y);
  if(Math.abs(ly1-ly2)<14){const mid=(ly1+ly2)/2;if(ly1<=ly2){ly1=mid-7;ly2=mid+7}else{ly1=mid+7;ly2=mid-7}}
  g+=`<text class="c-end" x="${pl+w+6}" y="${ly1+4}">sesión</text><text class="c-end muted-t" x="${pl+w+6}" y="${ly2+4}">promedio</text>`;
  pts.forEach(p=>{g+=`<circle class="c-hit" cx="${sx(p.x)}" cy="${sy(p.y)}" r="16" data-tip="${esc(p.tip)}"/>`});
  return `<svg class="svgc" viewBox="0 0 ${CW} ${H}" role="img" aria-label="Velocidad por sesión">${g}</svg>`;
}
function bookSpeedChart(b){
  const ss=sessionsOf(b.id).filter(s=>pagesOf(s)>0);if(ss.length<2)return '';
  let cs=0,cp=0;const pts=[],avg=[],rows=[];
  for(const s of ss){const v=minOf(s)/pagesOf(s);cs+=minOf(s);cp+=pagesOf(s);
    const tip=`${fmtDM(s.start)} · pág. ${s.fromPage}–${s.toPage} · ${fmtPace(v)} (${fmtHMS(s.seconds)})`;
    pts.push({x:s.toPage,y:v,tip});avg.push({x:s.toPage,y:cs/cp});
    rows.push([fmtDM(s.start),`${s.fromPage}–${s.toPage}`,fmtHMS(s.seconds),fmtPace(v),fmtPace(cs/cp)])}
  return chartCard('Ritmo en este libro','Minutos por página en cada sesión · más abajo, más rápido',
    lineChart(pts,avg),'Toca un punto para ver el detalle.',['Fecha','Páginas','Tiempo','Velocidad','Promedio acumulado'],rows,bkStyle(b));
}

/* ================= Vistas =================
   Criterio: cada dato se entiende en 2 segundos. Etiquetas de una o dos palabras, cifras grandes, nada decorativo. */
/* Anillo de progreso (SVG). Se llena con animación al aparecer. */
function ring(pct,{size=88,stroke=9,cls='',inner=''}={}){
  const r=(size-stroke)/2,c=2*Math.PI*r,p=Math.max(0,Math.min(1,pct||0));
  return `<div class="ring ${cls}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="ring-bg" cx="${size/2}" cy="${size/2}" r="${r}" stroke-width="${stroke}"/>
    <circle class="ring-fg" cx="${size/2}" cy="${size/2}" r="${r}" stroke-width="${stroke}" stroke-dasharray="${c.toFixed(1)}"
      stroke-dashoffset="${(c*(1-p)).toFixed(1)}" style="--c:${c.toFixed(1)}" transform="rotate(-90 ${size/2} ${size/2})"/></svg>
    <div class="ring-in">${inner}</div></div>`;
}
const greeting=()=>{const h=new Date().getHours();return h<12?'Buenos días':h<19?'Buenas tardes':'Buenas noches'};
// Meta diaria: cifra principal, barra, y en el pie la racha y lo que falta.
function todayHero(){
  const g=S.settings.goals,st=streaks(),sec=secondsOnDay(Date.now()),goal=g.dailyMin||0;
  const mins=Math.floor(sec/60),pct=goal?Math.min(100,Math.round(sec/60/goal*100)):0,left=goal?Math.max(0,Math.ceil(goal-sec/60)):0;
  return `<section class="card goalcard" data-act="goStats">
    <div class="gc-top"><span class="gc-k">Meta diaria</span>${goal?`<span class="gc-p">${pct}% completado</span>`:''}</div>
    <p class="gc-big">${goal?`${mins} de ${goal} min`:`${mins} min hoy`}</p>
    ${goal?`<div class="bar wine"><span style="width:${pct}%"></span></div>`:''}
    <div class="gc-foot"><span class="inl">${icon('flame','ic-accent')}<b>${st.cur?plural(st.cur,'día seguido','días seguidos'):'Empieza tu racha hoy'}</b></span>
      <span class="muted">${!goal?'Sin meta diaria':left?`Te faltan ${left} min`:'Meta cumplida'}</span></div>
  </section>`;
}
const ctaLabel=b=>S.timer&&S.timer.bookId===b.id?(S.timer.pausedAt?icon('play')+'Reanudar sesión':icon('timer')+'Ver sesión en curso'):icon('play')+(currentPage(b)>=b.startPage?'Retomar lectura':'Empezar a leer');
// Libro actual: portada, autor, avance y el botón principal.
function featuredCard(b){
  const p=predict(b),pct=Math.round(progress(b)*100);
  return `<article class="card book featured" data-act="open" data-id="${b.id}" ${bkStyle(b)}>
    <div class="bk-head">${coverImg(b.cover,'cover xl',b)}<div class="bk-t"><h2>${esc(b.title)}</h2>${b.author?`<p class="muted sub">${esc(b.author)}</p>`:''}
      <p class="fx-prog">${pct}% leído · pág. ${Math.max(currentPage(b),b.startPage-1)} de ${b.endPage}</p>
      <div class="bar teal"><span style="width:${pct}%"></span></div>
      ${p.remMin!=null?`<p class="muted sm fx-left">Te faltan ~${fmtDur(p.remMin)} para terminarlo</p>`:''}</div></div>
    <button class="btn primary block" data-act="read" data-id="${b.id}">${ctaLabel(b)}</button>
  </article>`;
}
function compactRow(b,{toread=false}={}){
  const p=predict(b),pct=Math.round(progress(b)*100);
  const line=toread?`${totalPages(b)} págs${p.remMin!=null?' · ~'+fmtDur(p.remMin):''}`:`${b.author?esc(b.author)+' · ':''}${pct}% leído`;
  return `<div class="row book compact" data-act="open" data-id="${b.id}" ${bkStyle(b)}>${coverImg(b.cover,'thumb',b)}
    <div class="grow"><b class="t1">${esc(b.title)}</b><span class="muted sm t1">${line}</span></div>
    <button class="playbtn" data-act="read" data-id="${b.id}" aria-label="Leer ${esc(b.title)}">${icon(S.timer&&S.timer.bookId===b.id?'timer':'play')}</button></div>`;
}
const emptyState=(ic,title,text,act,label)=>`<div class="empty"><div class="art">${icon(ic)}</div><p class="et">${title}</p><p class="muted">${text}</p>
  <button class="btn primary" data-act="${act}">${icon('plus')}${label}</button></div>`;
function viewHome(){
  const reading=S.books.filter(b=>b.status==='reading').sort((a,b)=>lastActivity(b)-lastActivity(a));
  if(!reading.length)return (S.sessions.length?todayHero():'')+emptyState('book','Tu próxima historia empieza aquí','Agrega el libro que estás leyendo y te diré cuánto te falta.','addBook','Agregar libro');
  const [first,...rest]=S.timer?[bookById(S.timer.bookId)||reading[0],...reading.filter(b=>b.id!==S.timer.bookId)]:reading;
  return todayHero()+insightTeaser()+`<h3>Continúa tu historia</h3>`+featuredCard(first)+(rest.length?`<h3>También leyendo</h3><div class="group">${rest.map(b=>compactRow(b)).join('')}</div>`:'')
    +`<button class="addrow" data-act="addBook">${icon('plus')}Agregar otro libro</button>`;
}
function viewToRead(){
  const list=S.books.filter(b=>b.status==='toread').sort((a,b)=>a.createdAt-b.createdAt);
  if(!list.length)return emptyState('bookmark','Guarda lo que quieres leer','Te diré cuánto tiempo te tomaría cada libro con tu ritmo.','addToRead','Agregar a la lista');
  const hist=historicalSpeed(null);const total=hist?list.reduce((a,b)=>a+totalPages(b)*hist.speed,0):0;
  return `<p class="muted summary">${plural(list.length,'libro','libros')}${total?` · ~${fmtDur(total)} de lectura`:''}</p><div class="group">${list.map(b=>compactRow(b,{toread:true})).join('')}</div>`;
}
function basisShort(p){
  const daily=p.finish&&p.daily?` Fecha según ~${fmtDur(p.daily)} al día.`:'';
  switch(p.basis){
    case 'hist':return `Según tu ritmo en libros anteriores (${fmtPace(p.hist.speed)}).`;
    case 'mix':{const w=Math.round(p.P/(K_PRIOR+p.P)*100);return `Este libro ${w}% · tu historial ${100-w}%. Las sesiones recientes pesan más.${daily}`}
    case 'book':return `Según tu ritmo en este libro; las sesiones recientes pesan más.${daily}`;
    default:return 'Registra una sesión para ver estimaciones.';
  }
}
function sessionsHtml(b){
  const ss=sessionsOf(b.id).reverse();if(!ss.length)return '<p class="muted">Aún no hay sesiones.</p>';
  const groups=new Map();for(const s of ss){const k=dateKey(s.start);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s)}
  let h='';for(const [,arr] of groups){const pg=arr.reduce((a,s)=>a+pagesOf(s),0),sec=arr.reduce((a,s)=>a+s.seconds,0);
    h+=`<div class="day"><span>${fmtDay(arr[0].start)}</span><span class="muted num">${pg} págs · ${fmtHMS(sec)}</span></div><div class="group">`;
    h+=arr.map(s=>`<div class="sess" data-act="editSession" data-id="${s.id}"><div class="sess-row">
      <div><b>Pág. ${s.fromPage}–${s.toPage}</b><span class="muted sm">${timeStr(s.start)} · ${pagesOf(s)} págs${s.manual?' · manual':''}</span></div>
      <div class="r num"><b>${fmtHMS(s.seconds)}</b><span class="muted sm">${fmtPace(minOf(s)/pagesOf(s))}</span></div></div>
      ${s.note?`<p class="note-q">${esc(s.note)}</p>`:''}</div>`).join('')+'</div>'}
  return h;
}
function viewBook(id){
  const b=bookById(id);if(!b)return '<p class="muted">Libro no encontrado.</p>';
  const p=predict(b),pct=Math.round(progress(b)*100),g=S.settings.goals.dailyMin;
  const sessionsLeft=g&&p.remMin!=null?Math.max(1,Math.ceil(p.remMin/g)):null;
  let h=`<div class="card detail" ${bkStyle(b)}><div class="bk-head">${coverImg(b.cover,'cover xl',b)}<div class="bk-t"><h2 class="lg">${esc(b.title)}</h2>${b.author?`<p class="muted sub">${esc(b.author)}</p>`:''}
    <div class="tags"><span class="badge"><i class="dot ${b.status==='reading'?'dot-accent':b.status==='finished'?'dot-sage':b.status==='toread'?'dot-bk':''}"></i>${STATUS_LBL[b.status]}</span>${b.rating?`<span class="stars-s" aria-label="${b.rating} de 5">${stars(b.rating)}</span>`:''}</div></div></div>`;
  if(b.status==='toread'){
    h+=`<div class="headline"><p class="big">${p.remMin!=null?'~'+fmtDur(p.remMin):totalPages(b)+' págs'}</p>
      <p class="muted sm">${p.remMin!=null?`de lectura · ${totalPages(b)} páginas${sessionsLeft?` · ≈ ${plural(sessionsLeft,'sesión','sesiones')} de ${g} min`:''}`:'Registra sesiones de otros libros para estimar'}</p></div>`;
  }else if(b.status==='reading'){
    h+=`<div class="headline"><p class="big">${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</p>
      <p class="muted sm">${p.remMin!=null?`para terminarlo${sessionsLeft?` · ≈ ${plural(sessionsLeft,'sesión','sesiones')} de ${g} min`:''}`:'Registra una sesión para estimar'}</p></div>
      <div class="bar bk lg"><span style="width:${pct}%"></span></div>
      <div class="prow"><span>Pág. ${Math.max(currentPage(b),b.startPage-1)} de ${b.endPage}</span><span>${pct}%</span></div>
      <div class="statline"><div><b>${p.finish?fmtDM(p.finish):'—'}</b><span>Terminas</span></div><div><b>${fmtPace(p.speed).replace(' min/pág','').replace(' s/pág',' s')}</b><span>min por pág.</span></div><div><b>${fmtHMS(p.SEC)}</b><span>Leído</span></div></div>
      <details class="how"><summary>¿Cómo se calcula?</summary><p>${basisShort(p)}</p></details>`;
  }else{
    const ss=sessionsOf(b.id),days=ss.length?Math.round((startOfDay(ss[ss.length-1].start)-startOfDay(ss[0].start))/DAY)+1:0;
    h+=`<div class="bar bk lg"><span style="width:${pct}%"></span></div>
      <div class="statline"><div><b>${fmtHMS(p.SEC)}</b><span>Tiempo total</span></div><div><b>${fmtPace(p.avg).replace(' min/pág','').replace(' s/pág',' s')}</b><span>min por pág.</span></div><div><b>${days||'—'}</b><span>${days===1?'Día':'Días'}</span></div></div>
      <p class="hint">${b.status==='finished'?'Terminado':'Abandonado'} el ${b.finishedAt?fmtShort(b.finishedAt):'—'}</p>`;
  }
  if(b.review||b.status==='finished')h+=`<div class="review">${b.review?`<p>${esc(b.review).replace(/\n/g,'<br>')}</p>`:''}
    <button class="btn ghost sm" data-act="review" data-id="${b.id}">${b.review||b.rating?'Editar reseña':'Escribir reseña'}</button></div>`;
  h+='</div>';
  if(b.status!=='toread')h+=bookSpeedChart(b)+`<h3>Sesiones</h3>${sessionsHtml(b)}`;
  h+=`<h3>Opciones</h3><div class="group">
    ${b.status==='reading'?`<button class="row" data-act="manual" data-id="${b.id}">${icon('plus','ic-accent')}Agregar sesión a mano</button>`:''}
    <button class="row" data-act="editBook" data-id="${b.id}">Editar libro</button>
    ${b.status==='reading'?`<button class="row" data-act="finish" data-id="${b.id}">Marcar como terminado</button>
      <button class="row" data-act="abandon" data-id="${b.id}">Abandonar</button>`
      :b.status==='toread'?'':`<button class="row" data-act="resume" data-id="${b.id}">Volver a Leyendo</button>`}
    <button class="row danger" data-act="deleteBook" data-id="${b.id}">${icon('trash','ic-accent')}Eliminar libro</button></div>`;
  // Acción principal fija en la zona del pulgar
  if(b.status==='reading'||b.status==='toread')h+=`<div class="sticky-cta"><button class="btn primary block" data-act="read" data-id="${b.id}">${ctaLabel(b)}</button></div>`;
  return h;
}
const goalTxt=(t,goal,done)=>t.pausedAt?'En pausa':(done+timerElapsed()/1000>=goal?'Meta de hoy cumplida':'Meta de hoy: '+Math.round(goal/60)+' min');
function viewTimer(){
  const t=S.timer;if(!t){setTimeout(()=>go('#/'));return ''}
  const b=bookById(t.bookId);if(!b){S.timer=null;persist();setTimeout(()=>go('#/'));return ''}
  const goal=(S.settings.goals.dailyMin||30)*60,done=secondsOnDay(Date.now());
  return `<div class="timer" ${bkStyle(b)}>
    <p class="muted center">${esc(b.title)} · desde la pág. ${nextPage(b)}</p>
    <div class="timer-ring">${ring((done+timerElapsed()/1000)/goal,{size:268,stroke:12,cls:'bkring',inner:`<div class="clock" data-clock>${fmtClock(timerElapsed())}</div>
      <p class="muted sm" data-goaltxt>${goalTxt(t,goal,done)}</p>`})}</div>
    <p class="muted sm center">Puedes bloquear el teléfono; el tiempo sigue contando.</p>
    <div class="round-row">
      <button class="roundbtn" data-act="pause" aria-label="${t.pausedAt?'Continuar':'Pausa'}">${icon(t.pausedAt?'play':'pause')}<span>${t.pausedAt?'Continuar':'Pausa'}</span></button>
      <button class="roundbtn main" data-act="stop" aria-label="Terminar sesión">${icon('stop')}<span>Terminar</span></button>
    </div>
    <button class="btn ghost sm center-btn" data-act="discard">Descartar sesión</button></div>`;
}
/* ================= Estadísticas =================
   Cada tarjeta tiene un único mensaje protagonista, una visualización simple y una frase de contexto
   calculada con tus datos. Debajo, un bloque y acciones que cambian según la tarjeta visible. */
let statsIdx=0;
const DAYS_ES=['domingos','lunes','martes','miércoles','jueves','viernes','sábados'];
const partOfDay=ms=>{const h=new Date(ms).getHours();return h<12?'mañana':h<19?'tarde':'noche'};
const pctTxt=(a,b)=>b>0?Math.round((a-b)/b*100):null;
function weekStartMs(ms){const d=new Date(ms);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d.getTime()}
function statsData(){
  const now=Date.now(),thisWeek=weekStartMs(now),weeks=[];for(let i=11;i>=0;i--)weeks.push(addDays(thisWeek,-7*i));
  const per=new Map(weeks.map(w=>[w,{p:0,s:0,byBook:new Map()}]));
  for(const s of S.sessions){const a=per.get(weekStartMs(s.start));if(!a)continue;a.p+=pagesOf(s);a.s+=s.seconds;a.byBook.set(s.bookId,(a.byBook.get(s.bookId)||0)+pagesOf(s))}
  const cur=per.get(thisWeek),prev=weeks.slice(0,-1).map(w=>per.get(w).p).filter(p=>p>0);
  const prevAvg=prev.length?prev.reduce((a,b)=>a+b,0)/prev.length:0;
  // momento más activo (día + parte del día) por tiempo leído
  const slot=new Map();for(const s of S.sessions){const k=new Date(s.start).getDay()+'|'+partOfDay(s.start);slot.set(k,(slot.get(k)||0)+s.seconds)}
  const best=[...slot.entries()].sort((a,b)=>b[1]-a[1])[0];
  // ritmo: últimos 7 días vs los 7 anteriores (min/pág; menor = más rápido)
  const pace=(a,b)=>{let m=0,p=0;for(const s of S.sessions)if(s.start>=a&&s.start<b){m+=minOf(s);p+=pagesOf(s)}return p>=20?m/p:null};
  const p1=pace(now-7*DAY,now+1),p0=pace(now-14*DAY,now-7*DAY);
  // ritmo por parte del día
  const tod={};for(const s of S.sessions){const k=partOfDay(s.start);tod[k]=tod[k]||{m:0,p:0,n:0};tod[k].m+=minOf(s);tod[k].p+=pagesOf(s);tod[k].n++}
  const monthStart=new Date(new Date().getFullYear(),new Date().getMonth(),1).getTime();
  const monthPages=S.sessions.filter(s=>s.start>=monthStart).reduce((a,s)=>a+pagesOf(s),0);
  return {weeks,per,cur,prevAvg,best,p1,p0,tod,monthPages,thisWeek};
}
// Barras semanales apiladas por libro: cada tramo usa el color de su libro (el color significa algo).
/* ================= Insights: mensajes calculados con tus datos =================
   Cada insight aparece solo si hay datos suficientes para afirmarlo. */
function insightsList(){
  const out=[];if(!S.sessions.length)return out;
  const D=statsData(),now=Date.now(),g=S.settings.goals;
  // 1 · Ritmo: esta semana vs la anterior
  if(D.p1&&D.p0){const t=pctTxt(D.p0,D.p1);if(Math.abs(t)>=3){const mx=Math.max(D.p0,D.p1);
    out.push({label:'Tu ritmo',tone:'wine',head:t>0?`Esta semana lees un ${t}% más rápido`:`Esta semana vas un ${-t}% más pausado`,
      viz:`<div class="iv-cmp"><div><span>Semana pasada</span><span class="num">${fmtPace(D.p0)}</span></div><div class="bar teal"><span style="width:${Math.round(D.p0/mx*100)}%"></span></div>
        <div><span>Esta semana</span><span class="num">${fmtPace(D.p1)}</span></div><div class="bar wine"><span style="width:${Math.round(D.p1/mx*100)}%"></span></div></div>`,
      line:t>0?'Barra más corta = más rápido. Mantener sesiones seguidas suele ayudar.':'Ir más despacio también cuenta: a veces el libro lo pide.'})}}
  // 2 · Día favorito (por tiempo leído)
  const byWd=[0,0,0,0,0,0,0];for(const x of S.sessions)byWd[new Date(x.start).getDay()]+=x.seconds;
  const activeDays=byWd.filter(v=>v>0).length;
  if(activeDays>=3){const order=[1,2,3,4,5,6,0],mx=Math.max(...byWd),bi=byWd.indexOf(mx),part=D.best?D.best[0].split('|')[1]:null;
    out.push({label:'Tu momento',tone:'petrol',head:`Lees más los ${DAYS_ES[bi]}${part&&+D.best[0].split('|')[0]===bi?` por la ${part}`:''}`,
      viz:`<div class="iv-wd">${order.map(i=>`<div class="${i===bi?'best':''}"><div class="b" style="height:${Math.max(4,Math.round(byWd[i]/mx*64))}px"></div><span>${'DLMXJVS'[i]}</span></div>`).join('')}</div>`,
      line:`Ese día acumulas ${fmtDur(mx/60)} de lectura en total. Un buen día para libros densos.`})}
  // 3 · Proyección del libro actual
  const cur=S.books.filter(b=>b.status==='reading').sort((a,b)=>lastActivity(b)-lastActivity(a))[0];
  if(cur){const p=predict(cur),pct=Math.round(progress(cur)*100);
    if(p.finish&&p.remMin!=null){out.push({label:'Proyección',tone:'ochre',head:`Terminarías ${cur.title} el ${new Date(p.finish).toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'short'})}`,
      viz:`<div class="bar teal lg"><span style="width:${pct}%"></span></div><div class="prow"><span>Pág. ${Math.max(currentPage(cur),cur.startPage-1)} de ${cur.endPage}</span><span>~${fmtDur(p.remMin)} restantes</span></div>`,
      line:`Si lees ~${fmtDur(p.daily)} al día de este libro, como hasta ahora.`})}}
  // 4 · Constancia: últimos 14 días
  const days=new Set(S.sessions.map(x=>dateKey(x.start)));const last14=[];for(let k=13;k>=0;k--){const d=addDays(startOfDay(now),-k);last14.push({d,on:days.has(dateKey(d))})}
  const n14=last14.filter(x=>x.on).length;
  if(n14>=2)out.push({label:'Constancia',tone:'sage',head:`Leíste ${n14} de los últimos 14 días`,
    viz:`<div class="iv-days">${last14.map((x,i)=>`<span class="${x.on?'on':''}${i===13?' today':''}" title="${fmtDM(x.d)}"></span>`).join('')}</div><div class="prow"><span>${fmtDM(last14[0].d)}</span><span>Hoy</span></div>`,
    line:n14>=10?'Un hábito sólido: casi todos los días tienen su sesión.':n14>=6?'Vas bien: un día más por semana marca la diferencia.':'Sesiones cortas pero diarias construyen el hábito más rápido.'});
  // 5 · Meta anual
  const ys=yearStats();if(g.yearBooks&&ys.projected!=null&&ys.done>0){const ok=ys.projected>=g.yearBooks;
    out.push({label:'Tu año',tone:'petrol',head:ok?`A este paso superas tu meta: ~${ys.projected} libros en ${ys.y}`:`A este paso cerrarías ${ys.y} con ~${plural(ys.projected,'libro','libros')}`,
      viz:`<div class="iv-row">${ring(ys.done/g.yearBooks,{size:84,stroke:9,cls:'tealr',inner:`<b>${ys.done}</b><small>de ${g.yearBooks}</small>`})}<p class="muted sm">${ok?'Vas adelantado respecto a tu meta anual.':`Te faltarían ${plural(Math.max(0,g.yearBooks-ys.projected),'libro','libros')} para tu meta de ${g.yearBooks}.`}</p></div>`,
      line:'La proyección usa los libros terminados en lo que va del año.'})}
  // 6 · Libro más ágil
  const list=S.books.map(b=>({b,p:predict(b)})).filter(x=>x.p.P>=20).sort((a,c)=>a.p.avg-c.p.avg);
  if(list.length>=2){const f=list[0],sl=list[list.length-1],dif=Math.round((sl.p.avg-f.p.avg)/sl.p.avg*100);   // % menos de tiempo por página
    out.push({label:'Tus libros',tone:'wine',head:`${f.b.title} es tu lectura más ágil`,
      viz:`<div class="iv-cmp"><div><span>${esc(f.b.title)}</span><span class="num">${fmtPace(f.p.avg)}</span></div><div class="bar teal"><span style="width:${Math.round(f.p.avg/sl.p.avg*100)}%"></span></div>
        <div><span>${esc(sl.b.title)}</span><span class="num">${fmtPace(sl.p.avg)}</span></div><div class="bar wine"><span style="width:100%"></span></div></div>`,
      line:dif>=10?`Te toma un ${dif}% menos de tiempo por página que ${sl.b.title}: el estilo de cada libro cambia tu ritmo.`:'Tu ritmo es parejo entre libros.'})}
  return out;
}
function insightsDeck(){
  const L=insightsList();if(!L.length)return '';statsIdx=Math.min(statsIdx,L.length-1);
  return `<h3 class="first">Insights de tu lectura</h3>
    <div class="deck" id="deck" role="region" aria-roledescription="carrusel" aria-label="Insights de tu lectura">${L.map((x,i)=>`<section class="flash card ins" role="group" aria-roledescription="tarjeta" aria-label="${i+1} de ${L.length}: ${esc(x.label)}">
      <span class="label ${x.tone}">${esc(x.label)}</span><p class="fh">${esc(x.head)}</p><div class="iv">${x.viz}</div><p class="fi">${esc(x.line)}</p></section>`).join('')}</div>
    ${L.length>1?`<div class="dots" role="tablist">${L.map((x,i)=>`<button class="dot-b${i===statsIdx?' on':''}" data-act="statsGo" data-id="${i}" role="tab" aria-selected="${i===statsIdx}" aria-label="Insight ${i+1}: ${esc(x.label)}"></button>`).join('')}</div>`:''}`;
}
function insightTeaser(){
  const L=insightsList();if(!L.length)return '';const x=L[new Date().getDate()%L.length];
  return `<section class="card teaser" data-act="goStats"><div class="grow"><span class="label ${x.tone}">Insight · ${esc(x.label)}</span><b>${esc(x.head)}</b></div>${icon('back','chev')}</section>`;
}
function statsSeg(active){
  return `<div class="seg-nav" role="tablist" aria-label="Vista de estadísticas">
    <a href="#/estadisticas" role="tab" aria-selected="${active==='metas'}" class="${active==='metas'?'on':''}">Metas de lectura</a>
    <a href="#/estadisticas/constancia" role="tab" aria-selected="${active==='constancia'}" class="${active==='constancia'?'on':''}">Constancia semanal</a></div>`;
}
function goalCardBig(kind){
  const g=S.settings.goals,todaySec=secondsOnDay(Date.now()),ys=yearStats();
  if(kind==='day'){const goal=g.dailyMin;if(!goal)return '';const m=Math.floor(todaySec/60),p=todaySec/60/goal,left=Math.max(0,Math.ceil(goal-todaySec/60));
    return `<section class="card mgoal">${ring(p,{size:96,stroke:10,cls:'wine',inner:`<b>${Math.min(100,Math.round(p*100))}%</b>`})}
      <div class="grow"><span class="mg-k wine-t">Meta diaria</span><b class="mg-big">${m}/${goal} min</b><span class="muted sm">hoy · ${left?`te faltan ${left} min`:'meta cumplida'}</span></div></section>`}
  const goal=g.yearBooks;if(!goal)return '';const p=ys.done/goal;
  return `<section class="card mgoal">${ring(p,{size:96,stroke:10,cls:'tealr',inner:`<b>${Math.min(100,Math.round(p*100))}%</b>`})}
    <div class="grow"><span class="mg-k teal-t">Meta anual</span><b class="mg-big">${ys.done}/${goal} libros</b><span class="muted sm">en ${ys.y} · ${ys.done>=goal?'meta cumplida':`faltan ${plural(goal-ys.done,'libro','libros')}`}</span></div></section>`;
}
function viewStats(sub){
  if(!S.sessions.length&&!S.books.some(b=>b.status==='finished'))return emptyState('chart','Tus estadísticas aparecerán aquí','Registra tu primera sesión y verás tus metas, tu racha y tu semana.','goHome','Ir a Hoy');
  return insightsDeck()+`<h3>Tus números</h3>`+statsSeg(sub)+(sub==='constancia'?viewConstancia():viewMetas());
}
function viewMetas(){
  const st=streaks();
  const done=S.books.filter(b=>b.status==='finished').sort((a,b)=>(b.finishedAt||0)-(a.finishedAt||0));
  const ab=S.books.filter(b=>b.status==='abandoned');
  const ach=st.best>=7?`<b>Logro desbloqueado:</b> ${plural(st.best,'día consecutivo','días consecutivos')}`:`<b>Próximo logro:</b> 7 días consecutivos (llevas ${st.cur})`;
  const item=b=>{const p=predict(b);return `<div class="row book" data-act="open" data-id="${b.id}">
    ${coverImg(b.cover,'thumb',b)}<div class="grow"><b>${esc(b.title)}</b><span class="muted sm">${b.author?esc(b.author)+' · ':''}${b.finishedAt?fmtShort(b.finishedAt):''}</span>
    ${b.rating?`<span class="stars-s sm" aria-label="${b.rating} de 5">${stars(b.rating)}</span>`:''}</div>
    <div class="r num muted sm">${fmtDur(p.M)}<br>${fmtPace(p.avg)}</div></div>`};
  return goalCardBig('day')+goalCardBig('year')+`
    <section class="card streakcard" data-act="streakInfo">
      <div class="sc-head"><div class="sc-ic">${icon('flame')}</div><div class="grow"><span class="mg-k">Racha</span><b class="mg-mid">${plural(st.cur,'día','días')}</b></div>${icon('back','chev')}</div>
      <div class="ach">${icon('award')}<p>${ach}</p></div></section>
    <div class="btns two"><button class="btn" data-act="editGoals">${icon('sliders')}Ajustar metas</button><button class="btn" data-act="reminder">${icon('bell')}Recordatorios</button></div>
    <h3 id="finishedList">Terminados</h3>${done.length?`<div class="group">${done.map(item).join('')}</div>`:'<p class="muted pad">Aún no terminas ningún libro.</p>'}
    ${ab.length?`<h3>Abandonados</h3><div class="group">${ab.map(item).join('')}</div>`:''}`;
}
// Semana actual de lunes a domingo; el día más alto se marca en vino.
function weekDays(){
  const w0=weekStartMs(Date.now()),days=[];
  for(let i=0;i<7;i++){const d=addDays(w0,i),k=dateKey(d);const ss=S.sessions.filter(s=>dateKey(s.start)===k);
    days.push({d,p:ss.reduce((a,s)=>a+pagesOf(s),0),sec:ss.reduce((a,s)=>a+s.seconds,0),future:d>startOfDay(Date.now())})}
  return days;
}
function viewConstancia(){
  const D=statsData(),days=weekDays(),total=days.reduce((a,x)=>a+x.p,0),vs=pctTxt(total,D.prevAvg);
  const max=Math.max(...days.map(x=>x.p)),scale=max?150/max:0,LET=['L','M','X','J','V','S','D'],NAMES=['lunes','martes','miércoles','jueves','viernes','sábado','domingo'];
  const bestIdx=max?days.findIndex(x=>x.p===max):-1;
  const bars=days.map((x,i)=>`<div class="wd${i===bestIdx?' best':''}${x.future?' fut':''}" data-tip="${esc(`${NAMES[i][0].toUpperCase()+NAMES[i].slice(1)} ${fmtDM(x.d)}: ${x.p} págs${x.sec?' · '+fmtHMS(x.sec):''}`)}">
    <span class="wv">${x.future?'':x.p}</span><div class="wb" style="height:${Math.max(x.p?6:2,Math.round(x.p*scale))}px"></div></div>`).join('');
  const best=D.best?(()=>{const [d,part]=D.best[0].split('|');const n=DAYS_ES[+d];return `${n[0].toUpperCase()+n.slice(1)} por la ${part}`})():null;
  const list=S.books.map(b=>({b,p:predict(b)})).filter(x=>x.p.P>=10).sort((a,c)=>lastActivity(c.b)-lastActivity(a.b)).slice(0,4);
  const mx=Math.max(...list.map(x=>x.p.avg),0.01);
  return `<section class="card chart week">
      <span class="mg-k">Esta semana</span><p class="wk-big">${total.toLocaleString('es-MX')} ${total===1?'página':'páginas'}</p>
      <div class="wk-sub">${vs==null?'<span class="muted sm">Tu primera semana con registro</span>':`<span class="pill-t ${vs>=0?'':'neg'}">${vs>=0?'+':''}${vs}% vs. promedio</span><span class="muted sm">Promedio: ${Math.round(D.prevAvg)}</span>`}</div>
      <p class="wk-lbl">Páginas leídas</p>
      <div class="wbars" role="img" aria-label="Páginas leídas por día esta semana: ${days.map((x,i)=>NAMES[i]+' '+x.p).join(', ')}">${bars}</div>
      <div class="wlets" aria-hidden="true">${LET.map((l,i)=>`<span class="${i===bestIdx?'best':''}">${l}</span>`).join('')}</div>
      <p class="cap" data-cap>Toca una barra para ver el detalle.</p>
    </section>
    ${best?`<section class="card bestcard"><div class="sc-ic">${icon('clock')}</div><div class="grow"><span class="muted sm">Tu mejor momento</span><b>${best}</b></div></section>`:''}
    <button class="btn primary block" data-act="breakdown">${icon('calendar')}Ver desglose diario</button>
    ${list.length?`<h3>Ritmo por libro</h3><section class="card chart paces-card"><div class="paces">${list.map(({b,p})=>`<div class="pace" data-tip="${esc(`${b.title}: ${fmtPace(p.avg)} · ${p.P} págs en ${fmtDur(p.M)}`)}">
      <div class="pace-l"><span>${esc(b.title)}</span><span class="num muted">${fmtPace(p.avg)}</span></div>
      <div class="bar teal"><span style="width:${Math.round(p.avg/mx*100)}%"></span></div></div>`).join('')}</div>
      <p class="cap" data-cap>Barra más corta = lectura más rápida.</p></section>`:''}`;
}
// Carrusel: deslizamiento nativo con snap; puntos y bloque inferior se sincronizan con la tarjeta visible.
const prefersReduced=()=>window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
function initDeck(){
  const d=$('#deck');if(!d)return;const cards=[...d.children];
  const step=()=>cards.length>1?cards[1].offsetLeft-cards[0].offsetLeft:d.clientWidth;
  d.scrollLeft=statsIdx*step();
  const sync=i=>{if(i===statsIdx)return;statsIdx=i;
    document.querySelectorAll('.dot-b').forEach((b,k)=>{b.classList.toggle('on',k===i);b.setAttribute('aria-selected',k===i)})};
  let t;d.addEventListener('scroll',()=>{clearTimeout(t);t=setTimeout(()=>sync(Math.max(0,Math.min(cards.length-1,Math.round(d.scrollLeft/step())))),60)},{passive:true});
}
function statsGo(i){const d=$('#deck');if(!d)return;i=+i;const cards=[...d.children];
  d.scrollTo({left:cards[i].offsetLeft-cards[0].offsetLeft,behavior:prefersReduced()?'auto':'smooth'})}
function openBreakdown(){
  const rows=[];let max=1;for(let k=6;k>=0;k--){const day=addDays(startOfDay(Date.now()),-k);const ss=S.sessions.filter(s=>dateKey(s.start)===dateKey(day));
    const p=ss.reduce((a,s)=>a+pagesOf(s),0),sec=ss.reduce((a,s)=>a+s.seconds,0);max=Math.max(max,p);rows.push({day,p,sec})}
  openDialog(`<h2>Últimos 7 días</h2><p class="muted">Páginas y tiempo por día</p><div class="daylist">${rows.map(r=>`<div class="dl">
    <span class="dl-d">${new Date(r.day).toLocaleDateString('es-MX',{weekday:'short',day:'numeric'})}</span>
    <div class="bar"><span style="width:${Math.round(r.p/max*100)}%"></span></div><span class="dl-v num">${r.p} págs<br><small class="muted">${r.sec?fmtHMS(r.sec):'—'}</small></span></div>`).join('')}</div>`,
  ()=>{},{submit:'Listo',cancel:'Cerrar'});
}
async function shareWeek(){
  const D=statsData();const st=streaks();
  const text=`Esta semana leí ${D.cur.p} páginas${st.cur>1?` y llevo ${st.cur} días seguidos leyendo`:''}.`;
  try{if(navigator.share){await navigator.share({text});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(text);toast('Texto copiado para compartir')}catch(_){toast(text)}
}
function openTips(){
  const D=statsData();const tods=Object.entries(D.tod).filter(([,v])=>v.p>=20).map(([k,v])=>[k,v.m/v.p]).sort((a,b)=>a[1]-b[1]);
  const g=S.settings.goals.dailyMin||30;
  const tips=[tods.length>=2?`Tus sesiones más ágiles son por la ${tods[0][0]}. Si puedes, reserva ese momento para los libros más densos.`:'Lee en distintos momentos del día durante una semana para descubrir cuándo te rinde más.',
    `Sesiones de ${g} minutos son fáciles de sostener a diario; la constancia pesa más que la duración.`,
    'Deja el libro en un punto interesante: retomarlo al día siguiente te costará menos.',
    'Si un libro se vuelve muy lento, alternarlo con uno más ligero ayuda a no perder el hábito.'];
  openDialog(`<h2>Consejos de lectura</h2><ol class="tips">${tips.map(t=>`<li>${esc(t)}</li>`).join('')}</ol>`,()=>{},{submit:'Listo',cancel:'Cerrar'});
}
function viewAccount(){
  const cid=clientId();let g;
  if(!cid){g=`<p>Pega el <b>ID de cliente</b> de Google Cloud para guardar tu registro en Drive.</p>
    <label>ID de cliente<input id="cidIn" placeholder="xxxx.apps.googleusercontent.com" autocomplete="off"></label>
    <div class="btns"><button class="btn primary" data-act="saveCid">Guardar</button></div>`}
  else if(!S.sync.email){g=`<p>Inicia sesión para guardar tu registro en la hoja <b>“${SHEET_TITLE}”</b> de tu Drive.</p>
    <div class="btns"><button class="btn primary" data-act="connect">Conectar con Google</button></div>
    ${!(window.APP_CONFIG&&APP_CONFIG.GOOGLE_CLIENT_ID)?`<button class="btn ghost sm" data-act="clearCid">Cambiar ID de cliente</button>`:''}`}
  else{const st=syncState();g=`<div class="list-item"><span class="inl">${icon(st.icon,st.cls)}<b>${esc(st.label)}</b></span></div>
    <p class="muted sm">${esc(S.sync.email)}${S.sync.lastSync?' · '+fmtDM(S.sync.lastSync)+', '+timeStr(S.sync.lastSync):''}</p>
    <div class="btns"><button class="btn" data-act="syncNow">${icon('sync')}Sincronizar</button>
    ${S.sync.spreadsheetId?`<a class="btn" target="_blank" rel="noopener noreferrer" href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(S.sync.spreadsheetId)}">Abrir hoja</a>`:''}</div>
    <button class="btn ghost sm" data-act="disconnect">Desconectar</button>`}
  return `<h3 class="first">Google Drive</h3><div class="card">${g}</div>
  <h3>Pruebas</h3><div class="group">
    <button class="row" data-act="feedback">${icon('spark','ic-accent')}<span class="grow"><b>Enviar comentarios</b><span class="muted sm">Reporta un problema o una idea</span></span></button>
    ${cid?`<button class="row" data-act="invite">${icon('share','ic-accent')}<span class="grow"><b>Invitar testers</b><span class="muted sm">Enlace que deja lista la conexión con Google</span></span></button>`:''}</div>
  <h3>Respaldo</h3><div class="group">
    <button class="row" data-act="export">Descargar respaldo</button><button class="row" data-act="import">Cargar respaldo</button></div>
  <h3>Privacidad</h3><div class="card"><p class="muted sm">Tus datos viven en este teléfono y en tu hoja de Drive. La app solo ve los archivos que ella crea. La búsqueda de libros solo envía el título o ISBN a Google Books y Open Library.</p></div>
  <div class="group"><button class="row danger" data-act="wipe">${icon('trash','ic-accent')}Borrar datos de este teléfono</button></div>
  <h3>Cálculo</h3><div class="card"><p class="muted sm">Se mide al segundo. Al empezar un libro uso tu ritmo histórico; cada página leída da más peso a ese libro (a las ${K_PRIOR} páginas pesan igual). Las sesiones recientes cuentan más.</p></div>
  <p class="center muted sm ver">Mis Lecturas ${APP_VERSION}</p>`;
}

/* ================= Render y navegación ================= */
function go(h){if(location.hash===h)render();else location.hash=h}
const PARENT={reading:['#/','Hoy'],toread:['#/porleer','Por leer'],finished:['#/estadisticas','Estadísticas'],abandoned:['#/estadisticas','Estadísticas']};
function render(){
  const h=location.hash||'#/';let html,title='Hoy',tab='home',back=null,add=null;
  if(h.startsWith('#/libro/')){const id=h.slice(8),b=bookById(id);html=viewBook(id);title='';
    const par=PARENT[b?b.status:'reading'];back=par;tab=b&&b.status==='toread'?'toread':b&&b.status!=='reading'?'stats':'home'}
  else if(h==='#/leer'){html=viewTimer();title='Sesión';const t=S.timer;back=t?['#/libro/'+t.bookId,'Libro']:['#/','Hoy']}
  else if(h==='#/porleer'){html=viewToRead();title='Por leer';tab='toread';add='addToRead'}
  else if(h==='#/estadisticas'||h==='#/historial'){html=viewStats('metas');title='Estadísticas';tab='stats'}
  else if(h==='#/estadisticas/constancia'){html=viewStats('constancia');title='Estadísticas';tab='stats'}
  else if(h==='#/cuenta'){html=viewAccount();title='Cuenta';tab='acct'}
  else{html=viewHome();title='Hoy'}
  $('#view').innerHTML=html;document.body.classList.toggle('has-cta',!!document.querySelector('#view .sticky-cta'));initDeck();
  const tt=$('#pageTitle');tt.textContent=title;tt.hidden=!title;
  const bk=$('#backBtn');bk.hidden=!back;if(back){bk.setAttribute('href',back[0]);bk.innerHTML=icon('back')+'<span>'+esc(back[1])+'</span>'}
  const ad=$('#addBtn');ad.hidden=!add;if(add)ad.dataset.act=add;
  $('#streakChip').hidden=true;$('#calBtn').hidden=true;
  const eb=$('#pageEyebrow');eb.hidden=!(tab==='home'&&!back);if(!eb.hidden)eb.textContent=greeting()+', lector';
  document.title=title?`${title} · Mis Lecturas`:'Mis Lecturas';
  document.querySelectorAll('nav.tabs a').forEach(a=>a.classList.toggle('on',a.dataset.tab===tab));
  const tb=$('#timerBar');
  if(S.timer&&h!=='#/leer'){const b=bookById(S.timer.bookId);tb.hidden=false;
    tb.innerHTML=`<span class="pulse${S.timer.pausedAt?' paused':''}"></span><span class="n">${esc(b?b.title:'')}</span><span class="t" data-clock>${fmtClock(timerElapsed())}</span>`;
    document.body.classList.add('has-timer')}
  else{tb.hidden=true;document.body.classList.remove('has-timer')}
  renderChip();
}
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0)});
window.addEventListener('scroll',()=>document.body.classList.toggle('scrolled',window.scrollY>4),{passive:true});
setInterval(()=>{if(!S.timer)return;const t=fmtClock(timerElapsed());document.querySelectorAll('[data-clock]').forEach(e=>e.textContent=t);
  const fg=document.querySelector('.timer-ring .ring-fg');if(fg){const c=+fg.style.getPropertyValue('--c');const goal=(S.settings.goals.dailyMin||30)*60;
    const p=Math.min(1,(secondsOnDay(Date.now())+timerElapsed()/1000)/goal);fg.setAttribute('stroke-dashoffset',(c*(1-p)).toFixed(1));fg.classList.add('live');
    const gt=document.querySelector('[data-goaltxt]');if(gt)gt.textContent=goalTxt(S.timer,goal,secondsOnDay(Date.now()))}},1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dlg.open)render()});
// Portadas que no cargan → marcador neutro (sin handlers inline, por la CSP)
document.addEventListener('error',e=>{const t=e.target;if(t&&t.tagName==='IMG'){const d=document.createElement('div');d.className=t.className+' nocover';d.innerHTML=icon('book');t.replaceWith(d)}},true);

const ACT={
  open:id=>go('#/libro/'+id), read:id=>startTimer(id), goTimer:()=>go('#/leer'), goStats:()=>go('#/estadisticas'),
  addBook:()=>openBookDialog(null,{status:'reading'}), addToRead:()=>openBookDialog(null,{status:'toread'}), editBook:id=>openBookDialog(id),
  manual:id=>openSessionDialog({bookId:id}), editSession:id=>openSessionDialog({id}),
  pause:togglePause, stop:stopTimer, discard:discardTimer,
  finish:id=>openFinishDialog(id,true), review:id=>openFinishDialog(id,false),
  abandon:id=>{const b=bookById(id);if(confirm('¿Abandonar este libro? Podrás retomarlo después.')){b.status='abandoned';b.finishedAt=Date.now();changed()}},
  resume:id=>{const b=bookById(id);b.status='reading';b.finishedAt=null;changed()},
  deleteBook:id=>{const b=bookById(id);if(!confirm(`¿Eliminar “${b.title}” y todas sus sesiones? No se puede deshacer.`))return;
    S.books=S.books.filter(x=>x.id!==id);S.sessions=S.sessions.filter(s=>s.bookId!==id);if(S.timer&&S.timer.bookId===id)S.timer=null;
    location.hash=b.status==='toread'?'#/porleer':'#/';changed()},
  editGoals:openGoalsDialog, reminder:openReminderDialog,
  statsGo:i=>statsGo(i), breakdown:openBreakdown, shareWeek:()=>shareWeek(), tips:openTips, goHome:()=>go('#/'), goToRead:()=>go('#/porleer'),
  goFinished:()=>{go('#/estadisticas');const el=$('#finishedList');if(el)el.scrollIntoView({behavior:prefersReduced()?'auto':'smooth',block:'start'})},
  saveCid:()=>{const v=$('#cidIn').value.trim();if(!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)){toast('Ese no parece un ID de cliente válido',false);return}
    S.settings.clientId=v;tokenClient=null;persist();render()},
  clearCid:()=>{S.settings.clientId='';tokenClient=null;persist();render()},
  connect:()=>connectGoogle(), syncNow:()=>syncNow(), disconnect:disconnectGoogle,
  chip:openMore, feedback:openFeedback, invite:()=>shareInvite(), streakInfo:()=>{const st=streaks(),m0=new Date(new Date().getFullYear(),new Date().getMonth(),1).getTime();
    const days=new Set(S.sessions.filter(x=>x.start>=m0).map(x=>dateKey(x.start))).size;
    openDialog(`<h2>Tu constancia</h2><p class="muted">Cada día con al menos una sesión cuenta.</p>
      <div class="statline big3"><div><b>${st.cur}</b><span>Racha actual</span></div><div><b>${st.best}</b><span>Mejor racha</span></div><div><b>${days}</b><span>Días este mes</span></div></div>
      <p class="hint">${st.readToday?'Hoy ya sumaste a tu racha.':st.cur?'Lee hoy para mantenerla.':'Una sesión hoy inicia una nueva racha.'}</p>`,null,{bare:true})},
  export:exportBackup, import:()=>$('#fileIn').click(),
  wipe:()=>{if(!confirm('¿Borrar TODOS los datos de este celular? Lo que ya esté en tu Drive no se toca.'))return;
    try{if(MEM.token&&window.google)google.accounts.oauth2.revoke(MEM.token,()=>{})}catch(_){}
    MEM.token=null;localStorage.removeItem(STORE);S=defaults();tokenClient=null;location.hash='#/';render();toast('Datos borrados')},
};
document.addEventListener('click',e=>{
  const tip=e.target.closest('.chart [data-tip]');
  if(tip){const c=tip.closest('.chart'),cap=c.querySelector('[data-cap]');if(cap)cap.textContent=tip.dataset.tip;
    c.querySelectorAll('.c-hit.sel').forEach(x=>x.classList.remove('sel'));tip.classList.add('sel');return}
  const el=e.target.closest('[data-act]');if(!el)return;
  if(el.tagName==='A'&&el.getAttribute('href'))return;e.preventDefault();e.stopPropagation();
  const f=ACT[el.dataset.act];f&&f(el.dataset.id,el)});

/* ================= Testers: invitación, comentarios y estado de conexión ================= */
const CID_RE=/^[\w.-]{8,180}\.apps\.googleusercontent\.com$/;
// Enlace de invitación: #cid=<ID de cliente>. El ID de cliente es un identificador PÚBLICO (no es un secreto);
// el fragmento # no se envía a ningún servidor. Solo se acepta si tiene el formato exacto de un ID de cliente.
function applyInvite(){
  const m=/^#cid=([^&]+)$/.exec(location.hash||'');if(!m)return;
  let v='';try{v=decodeURIComponent(m[1]).trim()}catch(_){}
  history.replaceState(null,'',location.pathname+location.search+'#/');
  if(!CID_RE.test(v)){setTimeout(()=>toast('Ese enlace de invitación no es válido',false),300);return}
  if(window.APP_CONFIG&&APP_CONFIG.GOOGLE_CLIENT_ID){setTimeout(()=>toast('Esta app ya está configurada'),300);return}
  S.settings.clientId=v;tokenClient=null;persist();
  setTimeout(()=>toast('Listo: ya puedes conectar Google Drive en Cuenta'),300);
}
async function shareInvite(){
  const cid=clientId();if(!cid)return toast('Primero configura el ID de cliente',false);
  const url=`${location.origin}${location.pathname}#cid=${encodeURIComponent(cid)}`;
  const text=`Te invito a probar Mis Lecturas. Abre este enlace en Chrome (Android) o Safari (iPhone) e instálala:\n${url}`;
  try{if(navigator.share){await navigator.share({text});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);toast('Enlace copiado')}catch(_){toast(url)}
}
// Datos técnicos del comentario: versión, tipo de teléfono, si está instalada y el modo. Nada de lectura ni correos.
function deviceInfo(){const ua=navigator.userAgent||'';
  const ios=/iPhone|iPad|iPod/.test(ua),v=ios?(/OS (\d+)[._](\d+)/.exec(ua)||[]).slice(1).join('.'):(/Android ([\d.]+)/.exec(ua)||[])[1];
  const os=ios?`iPhone/iPad (iOS ${v||'?'})`:/Android/.test(ua)?`Android ${v||''}`.trim():'Otro dispositivo';
  const inst=(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)||navigator.standalone?'app instalada':'navegador';
  const dark=window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'modo oscuro':'modo claro';
  return `Mis Lecturas ${APP_VERSION} · ${os} · ${inst} · ${dark}`}
function openFeedback(){
  const f=openDialog(`<h2>Enviar comentarios</h2><p class="muted">Cuéntame qué intentabas hacer y qué pasó. Se envía por la app que elijas, con la versión y el tipo de teléfono. No incluye tus libros ni tu correo.</p>
    <label>¿Qué intentabas hacer y qué pasó?<textarea name="msg" maxlength="1500" rows="4" placeholder="Ej.: quise escanear un ISBN y la cámara no abrió"></textarea></label>
    <label>¿Cuánto te estorbó?</label><div class="seg">
      <label class="segopt"><input type="radio" name="sev" value="1"><span>Detalle</span></label>
      <label class="segopt"><input type="radio" name="sev" value="2" checked><span>Molesto</span></label>
      <label class="segopt"><input type="radio" name="sev" value="3"><span>No pude seguir</span></label></div>
    <p class="help">Se agregará: ${esc(deviceInfo())}</p>`,
  fd=>{const m=cleanMultiline(fd.get('msg'),1500);if(m.length<3)return 'Escribe qué pasó, aunque sea en una línea.';
    const sev={1:'1 · Detalle',2:'2 · Molesto',3:'3 · No pude seguir'}[fd.get('sev')]||'2 · Molesto';
    const text=`Comentario de tester\n${deviceInfo()}\nImpacto: ${sev}\n\n${m}`;
    const cfg=window.APP_CONFIG||{},wa=String(cfg.FEEDBACK_WHATSAPP||'').replace(/\D/g,''),mail=String(cfg.FEEDBACK_EMAIL||'').trim();
    if(wa){window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`,'_blank','noopener');return}
    if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)){location.href=`mailto:${mail}?subject=${encodeURIComponent('Mis Lecturas · comentario')}&body=${encodeURIComponent(text)}`;return}
    (async()=>{try{if(navigator.share){await navigator.share({text});toast('Gracias por tu comentario');return}}catch(e){if(e&&e.name==='AbortError')return}
      try{await navigator.clipboard.writeText(text);toast('Comentario copiado: pégalo en tu chat con quien te invitó')}catch(_){toast('No pude compartir; cópialo a mano',false)}})();
  },{submit:'Enviar'});
}
function renderOnline(){const el=$('#offline');if(el)el.hidden=navigator.onLine}
window.addEventListener('offline',()=>{renderOnline();toast('Sin conexión: tus registros se guardan en el teléfono',false)});
window.addEventListener('online',renderOnline);

/* ================= Respaldo (con validación estricta al importar) ================= */
function exportBackup(){
  const data=JSON.stringify({app:'mislecturas',version:2,exportedAt:new Date().toISOString(),books:S.books,sessions:S.sessions,goals:S.settings.goals},null,1);
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  a.download=`mis-lecturas-respaldo-${dateKey(Date.now())}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
const okId=v=>typeof v==='string'&&/^[a-z0-9]{1,40}$/i.test(v);
const okNum=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const okTime=v=>okNum(v,0,9e15)?v:null;
function sanitizeBook(b){if(!b||!okId(b.id))return null;const st=b.startPage|0,en=b.endPage|0;
  if(!okNum(st,1,20000)||!okNum(en,st,20000))return null;
  const status=STATUS_LBL[b.status]?b.status:'reading',r=b.rating|0;
  return {id:b.id,hue:Number.isInteger(b.hue)&&b.hue>=0&&b.hue<4?b.hue:undefined,title:cleanText(b.title,200)||'Sin título',author:cleanText(b.author,120),startPage:st,endPage:en,
    isbn:cleanIsbn(b.isbn),cover:cleanCover(b.cover),status,rating:r>=1&&r<=5?r:null,review:cleanMultiline(b.review,5000),
    createdAt:okTime(b.createdAt)??Date.now(),startedAt:status==='toread'?null:(okTime(b.startedAt)??okTime(b.createdAt)??Date.now()),
    finishedAt:okTime(b.finishedAt)}}
function sanitizeSession(s){if(!s||!okId(s.id)||!okId(s.bookId))return null;const f=s.fromPage|0,t=s.toPage|0;
  const sec=s.seconds!=null?Math.round(+s.seconds):Math.round((+s.minutes||0)*60);
  if(!okNum(f,1,20000)||!okNum(t,f,20000)||!okNum(sec,1,86400)||!okNum(s.start,0,9e15))return null;
  return {id:s.id,bookId:s.bookId,start:s.start,seconds:sec,fromPage:f,toPage:t,manual:!!s.manual,note:cleanMultiline(s.note,1000)}}
function mergeData(books,sessions){let n=0;
  for(const raw of books||[]){const b=sanitizeBook(raw);if(b&&!bookById(b.id)){S.books.push(b);n++}}
  for(const raw of sessions||[]){const s=sanitizeSession(raw);if(s&&bookById(s.bookId)&&!S.sessions.some(x=>x.id===s.id)){S.sessions.push(s);n++}}
  return n}
$('#fileIn').addEventListener('change',async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
  try{if(f.size>5e6)throw 0;const d=JSON.parse(await f.text());if(!Array.isArray(d.books))throw 0;
    const n=mergeData(d.books,d.sessions);
    if(d.goals&&okNum(d.goals.dailyMin,0,720)&&okNum(d.goals.yearBooks,0,365))S.settings.goals={dailyMin:d.goals.dailyMin,yearBooks:d.goals.yearBooks};
    changed();toast(`Se agregaron ${n} registros`)}
  catch(_){toast('Ese archivo no es un respaldo válido',false)}});

/* ================= Google Drive / Sheets ================= */
let tokenClient=null,afterToken=null,syncing=false,syncError=null,resync=false;
const clientId=()=>((window.APP_CONFIG&&APP_CONFIG.GOOGLE_CLIENT_ID)||S.settings.clientId||'').trim();
const tokenValid=()=>!!MEM.token&&Date.now()<MEM.tokenExp;
function ensureTokenClient(){
  if(tokenClient)return true;
  if(!clientId()||!(window.google&&google.accounts&&google.accounts.oauth2))return false;
  tokenClient=google.accounts.oauth2.initTokenClient({client_id:clientId(),scope:SCOPES,
    callback:r=>{if(r.error){afterToken=null;syncError='No se pudo iniciar sesión';renderChip();return}
      if(!google.accounts.oauth2.hasGrantedAllScopes(r,SCOPES)){afterToken=null;syncError='Falta el permiso de Drive';
        toast('Para guardar en Drive debes aceptar el permiso de archivos de esta app',false);renderChip();return}
      MEM.token=r.access_token;MEM.tokenExp=Date.now()+(Number(r.expires_in||3600)-120)*1000;
      const f=afterToken;afterToken=null;f&&f()},
    error_callback:err=>{afterToken=null;syncError=err&&err.type==='popup_failed_to_open'?'Toca para sincronizar':'Inicio de sesión cancelado';renderChip()}});
  return true;
}
function withToken(fn,consent){
  if(tokenValid()&&!consent){fn();return}
  if(!ensureTokenClient()){toast(navigator.onLine?'Google aún está cargando, intenta en un momento':'Sin internet: se sincronizará después',false);renderChip();return}
  afterToken=fn;tokenClient.requestAccessToken({prompt:consent?'consent':'',login_hint:S.sync.email||undefined});
}
async function gapi(url,opt={}){
  const r=await fetch(url,{method:opt.method||'GET',headers:{Authorization:'Bearer '+MEM.token,...(opt.body?{'Content-Type':'application/json'}:{})},
    body:opt.body?JSON.stringify(opt.body):undefined,referrerPolicy:'no-referrer'});
  if(r.status===401){MEM.token=null;throw new Error('AUTH')}
  if(!r.ok)throw new Error('HTTP_'+r.status);   // nunca se lee ni se muestra el cuerpo de error de Google
  return r.status===204?null:r.json();
}
// Log seguro: solo una categoría fija (p. ej. "HTTP_403"). Nunca tokens, correos, títulos, notas ni respuestas de Google.
function safeLog(ctx,e){const code=(e&&/^(AUTH|HTTP_\d{3})$/.test(e.message))?e.message:(e&&e.name)||'ERR';console.warn('[mislecturas]',ctx,code)}
const ERR_MSG={HTTP_403:'Drive negó el permiso',HTTP_404:'No se encontró la hoja',HTTP_429:'Demasiadas solicitudes, intenta en un minuto'};
function setSyncing(v){syncing=v;renderChip()}
function handleSyncErr(e){safeLog('sync',e);
  syncError=e.message==='AUTH'?'Toca para reconectar':!navigator.onLine?'Sin internet':'Error al sincronizar';
  if(e.message!=='AUTH'&&navigator.onLine)toast('Drive: '+(ERR_MSG[e.message]||'no se pudo sincronizar'),false);}
function syncState(){
  if(!clientId()||!S.sync.email)return {key:'off',icon:'cloud',cls:'',label:'Sin conectar'};
  if(syncing)return {key:'busy',icon:'sync',cls:'ic-spin',label:'Sincronizando…'};
  if(syncError)return {key:'err',icon:'warn',cls:'ic-accent',label:syncError};
  if(isDirty())return {key:'pend',icon:'cloud',cls:'',label:'Cambios pendientes'};
  return {key:'ok',icon:'check',cls:'ic-sage',label:'Guardado en Drive'};
}
function renderChip(){const c=$('#syncChip');if(!c)return;const st=syncState();
  c.hidden=false;c.className='iconbtn more '+st.key;c.setAttribute('aria-label','Más opciones · '+st.label);c.title=st.label;
  c.innerHTML=icon('more')+(st.key==='pend'||st.key==='err'?'<i class="badge-dot"></i>':st.key==='busy'?'<i class="badge-dot busy"></i>':'');
  const tab=document.querySelector('nav.tabs a[data-tab="acct"]');if(tab)tab.classList.toggle('alert',st.key==='err'||st.key==='pend')}
function openMore(){
  const st=syncState(),on=st.key!=='off';
  const f=openDialog(`<h2>Opciones</h2><div class="group sheet">
    <button type="button" class="row" data-m="sync">${icon(st.icon,st.cls)}<span class="grow"><b>${on?'Sincronizar con Drive':'Conectar Google Drive'}</b><span class="muted sm">${esc(on?st.label:'Guarda tu registro en una hoja de cálculo')}</span></span></button>
    <button type="button" class="row" data-m="add">${icon('plus','ic-accent')}<span class="grow"><b>Agregar libro</b></span></button>
    <button type="button" class="row" data-m="goals">${icon('sliders')}<span class="grow"><b>Ajustar metas</b></span></button>
    <button type="button" class="row" data-m="rem">${icon('bell')}<span class="grow"><b>Recordatorio diario</b></span></button>
    <button type="button" class="row" data-m="fb">${icon('spark')}<span class="grow"><b>Enviar comentarios</b></span></button>
    <button type="button" class="row" data-m="acct">${icon('user')}<span class="grow"><b>Cuenta y respaldo</b></span></button></div>`,null,{bare:true});
  f.querySelector('.sheet').addEventListener('click',e=>{const b=e.target.closest('[data-m]');if(!b)return;const m=b.dataset.m;
    if(m==='sync'){if(on){dlg.close();syncNow()}else{dlg.close();go('#/cuenta')}}
    else if(m==='add'){dlg.close();setTimeout(()=>openBookDialog(null,{status:'reading'}),30)}
    else if(m==='goals'){dlg.close();setTimeout(openGoalsDialog,30)}
    else if(m==='rem'){dlg.close();setTimeout(openReminderDialog,30)}
    else if(m==='fb'){dlg.close();setTimeout(openFeedback,30)}
    else if(m==='acct'){dlg.close();go('#/cuenta')}});
}
function connectGoogle(){
  withToken(async()=>{setSyncing(true);
    try{const u=await gapi('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');S.sync.email=(u.user&&u.user.emailAddress)||'';persist();
      await ensureSheet(true);await pushAll();syncError=null;toast('Cuenta de Google conectada');render()}
    catch(e){handleSyncErr(e)}finally{setSyncing(false)}},true);
}
function disconnectGoogle(){if(!confirm('¿Desconectar Google? Tus datos siguen en este celular y en tu Drive.'))return;
  try{if(MEM.token&&window.google)google.accounts.oauth2.revoke(MEM.token,()=>{})}catch(_){}
  MEM.token=null;MEM.tokenExp=0;S.sync.email=null;syncError=null;persist();render()}
function autoSync(){if(clientId()&&S.sync.email)syncNow();else renderChip()}
function syncNow(){
  if(!clientId()||!S.sync.email){go('#/cuenta');return}
  if(syncing){resync=true;return}
  const run=async()=>{setSyncing(true);
    try{await ensureSheet(false);await pushAll();syncError=null}
    catch(e){handleSyncErr(e)}
    finally{setSyncing(false);if(location.hash==='#/cuenta')render();
      if(resync){resync=false;if(tokenValid()&&isDirty())syncNow()}}};
  withToken(run,false);
}
async function ensureSheet(merge){
  if(S.sync.spreadsheetId){
    try{await gapi(`${SHEETS}/${encodeURIComponent(S.sync.spreadsheetId)}?fields=spreadsheetId`);return}
    catch(e){if(e.message==='AUTH')throw e;S.sync.spreadsheetId=null}}
  const q=encodeURIComponent(`name='${SHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
  const res=await gapi(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=${encodeURIComponent('modifiedTime desc')}&fields=files(id)`);
  if(res.files&&res.files.length){S.sync.spreadsheetId=res.files[0].id;persist();if(merge)await pullAndMerge();return}
  const c=await gapi(SHEETS,{method:'POST',body:{properties:{title:SHEET_TITLE,locale:'es_MX'},sheets:[
    {properties:{sheetId:0,title:'Libros',gridProperties:{frozenRowCount:1}}},
    {properties:{sheetId:1,title:'Sesiones',gridProperties:{frozenRowCount:1}}}]}});
  S.sync.spreadsheetId=c.spreadsheetId;persist();
  await gapi(`${SHEETS}/${c.spreadsheetId}:batchUpdate`,{method:'POST',body:{requests:[0,1].map(sid=>({repeatCell:{
    range:{sheetId:sid,startRowIndex:0,endRowIndex:1},
    cell:{userEnteredFormat:{textFormat:{bold:true},backgroundColor:{red:.86,green:.94,blue:.91}}},
    fields:'userEnteredFormat(textFormat,backgroundColor)'}}))}});
}
/* Solo campos estructurados del registro de lectura. Nunca se escribe tu correo ni datos de la cuenta. */
const BOOK_HDR=['Título','Autor','ISBN','Estado','Calificación (1-5)','Reseña','Pág. inicio','Pág. final','Páginas totales','Página actual','Avance %',
  'Fecha agregado','Fecha inicio','Fecha fin','Sesiones','Páginas leídas','Tiempo total (h:mm:ss)','Tiempo total (seg)',
  'Velocidad real (min/pág)','Velocidad estimada (min/pág)','Tiempo restante estimado (h:mm:ss)','Fecha fin estimada','Portada','ID'];
const SES_HDR=['Libro','Fecha','Hora inicio','Hora fin','De pág.','A pág.','Páginas','Duración (h:mm:ss)','Segundos','Min/pág','Captura','Nota','ID','ID libro'];
function bookRows(){return [BOOK_HDR,...S.books.slice().sort((a,b)=>a.createdAt-b.createdAt).map(b=>{const p=predict(b),reading=b.status==='reading',started=b.status!=='toread';
  return [b.title,b.author||'',b.isbn||'',STATUS_LBL[b.status],b.rating||'',b.review||'',b.startPage,b.endPage,totalPages(b),
    started?Math.max(currentPage(b),b.startPage-1):'',started?Math.round(progress(b)*100):0,
    dateKey(b.createdAt),b.startedAt?dateKey(b.startedAt):'',b.finishedAt?dateKey(b.finishedAt):'',p.count,p.P,fmtHMSfull(p.SEC),p.SEC,
    p.avg!=null?Math.round(p.avg*1000)/1000:'',(reading||b.status==='toread')&&p.speed!=null?Math.round(p.speed*1000)/1000:'',
    (reading||b.status==='toread')&&p.remMin!=null?fmtHMSfull(p.remMin*60):'',reading&&p.finish?dateKey(p.finish):'',b.cover||'',b.id]})]}
function sessionRows(){return [SES_HDR,...S.sessions.slice().sort((a,b)=>a.start-b.start).map(s=>{const b=bookById(s.bookId);
  return [b?b.title:'',dateKey(s.start),timeStr(s.start),timeStr(s.start+s.seconds*1000),s.fromPage,s.toPage,pagesOf(s),fmtHMSfull(s.seconds),s.seconds,
    Math.round(minOf(s)/Math.max(1,pagesOf(s))*1000)/1000,s.manual?'Manual':'Cronómetro',s.note||'',s.id,s.bookId]})]}
async function pushAll(){
  const id=encodeURIComponent(S.sync.spreadsheetId),rev=S.rev;
  await gapi(`${SHEETS}/${id}/values:batchClear`,{method:'POST',body:{ranges:['Libros','Sesiones']}});
  // RAW: todo se guarda tal cual; un texto que empiece con "=" se queda como texto, nunca como fórmula.
  await gapi(`${SHEETS}/${id}/values:batchUpdate`,{method:'POST',body:{valueInputOption:'RAW',
    data:[{range:'Libros!A1',values:bookRows()},{range:'Sesiones!A1',values:sessionRows()}]}});
  gapi(`${SHEETS}/${id}:batchUpdate`,{method:'POST',body:{requests:[
    ...[0,1].map(sid=>({autoResizeDimensions:{dimensions:{sheetId:sid,dimension:'COLUMNS',startIndex:0,endIndex:BOOK_HDR.length}}})),
    {updateDimensionProperties:{range:{sheetId:0,dimension:'COLUMNS',startIndex:5,endIndex:6},properties:{pixelSize:320},fields:'pixelSize'}},
    {updateDimensionProperties:{range:{sheetId:0,dimension:'COLUMNS',startIndex:22,endIndex:23},properties:{pixelSize:160},fields:'pixelSize'}},
    {updateDimensionProperties:{range:{sheetId:1,dimension:'COLUMNS',startIndex:11,endIndex:12},properties:{pixelSize:320},fields:'pixelSize'}}]}}).catch(()=>{});
  S.sync.syncedRev=rev;S.sync.lastSync=Date.now();persist();
}
function parseDay(v){if(v==null||v==='')return null;
  if(typeof v==='number'){const d=new Date(Math.round((v-25569)*DAY));return new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()).getTime()}
  const t=new Date(String(v)+'T00:00').getTime();return isNaN(t)?null:t}
function parseTime(v){if(typeof v==='number')return Math.round(v*DAY);const m=/^(\d{1,2}):(\d{2})/.exec(String(v||''));return m?(+m[1]*3600+ +m[2]*60)*1000:0}
function parseHMS(v){if(typeof v==='number')return Math.round(v*86400);const m=/^(\d+):(\d{2}):(\d{2})$/.exec(String(v||''));return m?+m[1]*3600+ +m[2]*60+ +m[3]:null}
// Recupera desde la hoja (sirve también con hojas creadas por la v1, que tenían "Minutos").
async function pullAndMerge(){
  const r=await gapi(`${SHEETS}/${encodeURIComponent(S.sync.spreadsheetId)}/values:batchGet?ranges=Libros&ranges=Sesiones&valueRenderOption=UNFORMATTED_VALUE`);
  const objs=rows=>{if(!rows||!rows.length)return[];const h=rows[0];return rows.slice(1).map(x=>Object.fromEntries(h.map((k,i)=>[k,x[i]])))};
  const [lb,ls]=r.valueRanges.map(v=>v.values);
  const books=objs(lb).filter(o=>o.ID).map(o=>({id:String(o.ID),title:o['Título'],author:o['Autor'],isbn:o['ISBN'],
    startPage:+o['Pág. inicio']||1,endPage:+o['Pág. final']||1,status:STATUS_FROM[o.Estado]||'reading',
    rating:+o['Calificación (1-5)']||null,review:o['Reseña'],cover:o['Portada'],
    createdAt:parseDay(o['Fecha agregado'])??parseDay(o['Fecha inicio'])??Date.now(),
    startedAt:parseDay(o['Fecha inicio']),finishedAt:parseDay(o['Fecha fin'])}));
  const sessions=objs(ls).filter(o=>o.ID&&o['ID libro']).map(o=>{const d=parseDay(o.Fecha);if(d==null)return null;
    const sec=o.Segundos!=null&&o.Segundos!==''?+o.Segundos:(parseHMS(o['Duración (h:mm:ss)'])??Math.round((+o.Minutos||0)*60));
    return {id:String(o.ID),bookId:String(o['ID libro']),start:d+parseTime(o['Hora inicio']),seconds:sec,
      fromPage:+o['De pág.'],toPage:+o['A pág.'],manual:o.Captura==='Manual',note:o.Nota}}).filter(Boolean);
  const n=mergeData(books,sessions);
  if(n){S.rev++;persist();render();toast(`Se recuperaron ${n} registros de tu Drive`)}
}
window.addEventListener('online',()=>{syncError=null;if(tokenValid()&&isDirty())syncNow();else renderChip()});

/* ================= Arranque ================= */
applyInvite();
render();renderOnline();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
