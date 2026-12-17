'use strict';
/* =====================================================================
   Mis Lecturas · versión 2
   ===================================================================== */
const APP_VERSION = '2.2';
const STORE = 'mislecturas.v1';      // misma clave que la v1: los datos se migran solos
const K_PRIOR = 50;                  // páginas a partir de las cuales el libro actual pesa igual que tu historial
const HALF_LIFE_DAYS = 14;           // una sesión de hace 14 días pesa la mitad que una de hoy
const DAY = 86400000;
// Único permiso de Google: crear/editar SOLO los archivos que esta app crea. Sin Gmail, sin el resto de tu Drive.
const SCOPES = 'https://www.googleapis.com/auth/drive.file';
const SHEET_TITLE = 'Registro de lectura';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const BOOKS_API = 'https://www.googleapis.com/books/v1/volumes';   // búsqueda pública, sin tu cuenta
const COVER_HOSTS = ['books.google.com', 'books.googleusercontent.com'];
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
const fmtSoon=ms=>new Date(ms).toLocaleDateString('es-MX',{weekday:'short',day:'numeric',month:'short'});
const fmtDM=ms=>new Date(ms).toLocaleDateString('es-MX',{day:'numeric',month:'short'});
const r2=x=>x==null?'':Math.round(x*100)/100;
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
let toastT;function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),2800)}
const int=v=>{const n=parseInt(v,10);return isNaN(n)?null:n};
// Texto limpio: sin caracteres de control (se permiten saltos de línea en notas) y con largo máximo.
const cleanText=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const cleanMultiline=(v,max)=>String(v??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,' ').trim().slice(0,max);
const cleanIsbn=v=>String(v??'').toUpperCase().replace(/[^0-9X]/g,'').slice(0,13);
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
  if(S.timer){if(S.timer.bookId===bookId){go('#/leer');return}
    const ob=bookById(S.timer.bookId);
    if(!confirm(`Ya tienes una lectura en curso${ob?' de “'+ob.title+'”':''}. ¿Descartarla y empezar esta?`))return}
  const b=bookById(bookId);
  if(b&&b.status==='toread'){b.status='reading';b.startedAt=Date.now();S.rev++}
  S.timer={bookId,startedAt:Date.now(),pausedTotal:0,pausedAt:null};persist();go('#/leer');
}
function togglePause(){const t=S.timer;if(!t)return;
  if(t.pausedAt){t.pausedTotal+=Date.now()-t.pausedAt;t.pausedAt=null}else t.pausedAt=Date.now();persist();render()}
function stopTimer(){const t=S.timer;if(!t)return;if(!t.pausedAt){t.pausedAt=Date.now();persist();render()}
  openSessionDialog({bookId:t.bookId,start:t.startedAt,seconds:Math.max(1,Math.round(timerElapsed()/1000)),fromTimer:true})}
function discardTimer(){if(confirm('¿Descartar esta lectura sin guardarla?')){S.timer=null;persist();go('#/')}}

/* ================= Diálogos ================= */
const dlg=$('#dlg');
function openDialog(html,onSubmit,{submit='Guardar',danger=null,onCancel=null,cancel='Cancelar'}={}){
  const f=$('#dlgForm');
  f.innerHTML=html+`<p class="err" id="dlgErr" hidden></p><div class="dlg-actions">
    ${danger?`<button type="button" class="btn danger" id="dlgDanger">${esc(danger.label)}</button>`:''}<span class="sp"></span>
    <button type="button" class="btn ghost" id="dlgCancel">${esc(cancel)}</button><button type="submit" class="btn primary">${esc(submit)}</button></div>`;
  f.onsubmit=e=>{e.preventDefault();const r=onSubmit(new FormData(f));
    if(typeof r==='string'){const er=$('#dlgErr');er.textContent=r;er.hidden=false;er.scrollIntoView({block:'nearest'});return}dlg.close()};
  $('#dlgCancel').onclick=()=>{dlg.close();onCancel&&onCancel()};
  if(danger)$('#dlgDanger').onclick=()=>{if(danger.run()!==false)dlg.close()};
  dlg.showModal();return f;
}
const coverImg=(url,cls='cover')=>url?`<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:`<div class="${cls} nocover">${icon('book')}</div>`;

/* ---------- Libro: alta/edición con búsqueda de portada ---------- */
function openBookDialog(id,{status='reading'}={}){
  const b=id?bookById(id):null;
  const f=openDialog(`<h2>${b?'Editar libro':status==='toread'?'Agregar a “Por leer”':'Nuevo libro'}</h2>
    <div class="search">
      <label>Buscar por título o ISBN<input id="bkQ" placeholder="Ej. Cien años de soledad o 9780307474728" autocomplete="off" enterkeyhint="search"></label>
      <button type="button" class="btn" id="bkGo">Buscar</button>
    </div>
    <div id="bkRes"></div>
    <div class="pick">${coverImg(b?.cover,'cover')}<div style="flex:1">
      <label>Título<input name="title" maxlength="200" value="${esc(b?.title)}" autocomplete="off"></label>
      <label>Autor (opcional)<input name="author" maxlength="120" value="${esc(b?.author)}" autocomplete="off"></label></div></div>
    <div class="row2">
      <label>Página donde empieza<input name="start" type="number" inputmode="numeric" value="${b?b.startPage:1}"></label>
      <label>Página donde termina<input name="end" type="number" inputmode="numeric" value="${b?b.endPage:''}"></label>
    </div>
    <p class="help">Revisa la página final: si el libro trae índice, notas o apéndices, pon la última página del texto que sí vas a leer.</p>
    <label>ISBN (opcional)<input name="isbn" inputmode="numeric" maxlength="17" value="${esc(b?.isbn)}" autocomplete="off"></label>
    <input type="hidden" name="cover" value="${esc(b?.cover)}">
    ${b?'':`<label>¿Dónde lo agrego?</label><div class="seg">
      <label class="segopt"><input type="radio" name="status" value="reading" ${status!=='toread'?'checked':''}><span>Lo estoy leyendo</span></label>
      <label class="segopt"><input type="radio" name="status" value="toread" ${status==='toread'?'checked':''}><span>Por leer</span></label></div>`}`,
  fd=>{
    const title=cleanText(fd.get('title'),200),author=cleanText(fd.get('author'),120);
    const start=int(fd.get('start')),end=int(fd.get('end'));
    const isbn=cleanIsbn(fd.get('isbn')),cover=cleanCover(fd.get('cover'));
    if(!title)return 'Escribe el título.';
    if(start==null||start<1)return 'La página de inicio debe ser 1 o mayor.';
    if(end==null||end<start||end>20000)return 'La página final debe ser mayor que la de inicio (máx. 20000).';
    if(b){const maxRead=Math.max(0,...sessionsOf(b.id).map(s=>s.toPage));
      if(maxRead>end)return `Ya registraste lectura hasta la página ${maxRead}; la página final no puede ser menor.`;
      Object.assign(b,{title,author,startPage:start,endPage:end,isbn,cover})}
    else{const st=fd.get('status')==='toread'?'toread':'reading';
      const nb={id:uid(),title,author,startPage:start,endPage:end,isbn,cover,status:st,rating:null,review:'',
        createdAt:Date.now(),startedAt:st==='reading'?Date.now():null,finishedAt:null};
      S.books.push(nb);location.hash='#/libro/'+nb.id}
    changed();
  },{submit:b?'Guardar':'Agregar libro'});
  let results=[];
  const run=async()=>{
    const q=cleanText($('#bkQ').value,120);if(q.length<2)return;
    const box=$('#bkRes');box.innerHTML='<p class="muted small">Buscando…</p>';
    try{results=await searchBooks(q);
      box.innerHTML=results.length?results.map((r,i)=>`<button type="button" class="result" data-pick="${i}">${coverImg(r.cover,'thumb')}
        <span><b>${esc(r.title)}</b><br><span class="muted small">${esc(r.author||'Autor desconocido')}${r.pages?' · '+r.pages+' págs':''}</span></span></button>`).join('')
        :'<p class="muted small">No encontré resultados. Puedes escribir los datos a mano.</p>'}
    catch(e){safeLog('books',e);box.innerHTML=`<p class="muted small">${navigator.onLine?'No se pudo buscar ahora.':'Sin internet.'} Puedes escribir los datos a mano.</p>`}
  };
  $('#bkGo').onclick=run;
  $('#bkQ').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();run()}});
  $('#bkRes').addEventListener('click',e=>{const el=e.target.closest('[data-pick]');if(!el)return;const r=results[+el.dataset.pick];if(!r)return;
    f.elements.title.value=r.title;f.elements.author.value=r.author||'';if(r.pages)f.elements.end.value=r.pages;
    f.elements.isbn.value=r.isbn||'';f.elements.cover.value=r.cover||'';
    f.querySelector('.pick').firstElementChild.outerHTML=coverImg(r.cover,'cover');
    $('#bkRes').innerHTML=`<p class="small ok inl">${icon('check','ic-sage')}Datos cargados. Revisa la página final antes de guardar.</p>`});
}
// Búsqueda pública en Google Books: no usa tu cuenta ni tu token; solo envía el título o ISBN que escribes.
async function searchBooks(q){
  const digits=q.replace(/[-\s]/g,'');const query=/^(\d{9}[\dXx]|\d{13})$/.test(digits)?'isbn:'+digits:q;
  const url=`${BOOKS_API}?q=${encodeURIComponent(query)}&maxResults=8&printType=books&fields=${encodeURIComponent('items(volumeInfo(title,subtitle,authors,pageCount,imageLinks/thumbnail,industryIdentifiers))')}`;
  const r=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer'});
  if(!r.ok)throw new Error('HTTP_'+r.status);
  const j=await r.json();
  return (j.items||[]).map(it=>{const v=it.volumeInfo||{};const ids=v.industryIdentifiers||[];
    const isbn=(ids.find(x=>x.type==='ISBN_13')||ids.find(x=>x.type==='ISBN_10')||{}).identifier||'';
    const thumb=v.imageLinks&&v.imageLinks.thumbnail?String(v.imageLinks.thumbnail).replace(/^http:/,'https:').replace('&edge=curl',''):'';
    return {title:cleanText(v.title,200),author:cleanText((v.authors||[]).join(', '),120),pages:(v.pageCount|0)>0?v.pageCount|0:null,
      isbn:cleanIsbn(isbn),cover:cleanCover(thumb)}}).filter(x=>x.title);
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
    if(ed)Object.assign(ed,{fromPage:f,toPage:t,seconds:total,start:st,note});
    else{S.sessions.push({id:uid(),bookId:b.id,start:st,seconds:total,fromPage:f,toPage:t,manual:!o.fromTimer,note});
      if(b.status==='toread'){b.status='reading';b.startedAt=st}
      if(o.fromTimer){S.timer=null;location.hash='#/libro/'+b.id}}
    const reachedEnd=!ed&&t>=b.endPage&&b.status==='reading';
    changed();toast(ed?'Sesión actualizada':`Guardado · ${t-f+1} págs · ${fmtHMS(total)}`);
    if(reachedEnd)setTimeout(()=>openFinishDialog(b.id,true),50);
  },{submit:'Guardar',danger:ed?{label:'Eliminar',run:()=>{if(!confirm('¿Eliminar esta sesión?'))return false;
      S.sessions=S.sessions.filter(s=>s.id!==ed.id);changed()}}:null});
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
const roundTop=(x,y,w,h,r)=>{r=Math.min(r,w/2,h);return `M${x},${y+h}V${y+r}Q${x},${y} ${x+r},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h}Z`};
const roundRight=(x,y,w,h,r)=>{r=Math.min(r,h/2,w);return `M${x},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h-r}Q${x+w},${y+h} ${x+w-r},${y+h}H${x}Z`};
function chartCard(title,sub,svg,cap,head,rows){
  return `<div class="card chart"><h2>${title}</h2>${sub?`<p class="muted sm">${sub}</p>`:''}${svg}
    <p class="cap" data-cap>${esc(cap)}</p>
    <details><summary>Ver datos</summary><table><thead><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details></div>`;
}
function barChartV(data,yfmt){
  const H=170,pl=36,pr=6,pt=12,pb=24,w=CW-pl-pr,h=H-pt-pb;
  const max=niceMax(Math.max(0,...data.map(d=>d.value)));const slot=w/data.length,bw=Math.max(4,slot-2);
  let g='';
  for(const t of [0,.5,1]){const y=pt+h-h*t;g+=`<line class="c-grid" x1="${pl}" x2="${CW-pr}" y1="${y}" y2="${y}"/><text class="c-txt" x="${pl-6}" y="${y+4}" text-anchor="end">${yfmt(max*t)}</text>`}
  data.forEach((d,i)=>{const x=pl+i*slot+1,bh=h*d.value/max,y=pt+h-bh;
    if(bh>0)g+=`<path class="c-mark" d="${roundTop(x,y,bw,bh,4)}"/>`;
    if(d.label)g+=`<text class="c-txt" x="${x+bw/2}" y="${H-6}" text-anchor="middle">${esc(d.label)}</text>`;
    g+=`<rect class="c-hit" x="${pl+i*slot}" y="0" width="${slot}" height="${H}" data-tip="${esc(d.tip)}"/>`});
  return `<svg class="svgc" viewBox="0 0 ${CW} ${H}" role="img" aria-label="Gráfica de barras">${g}</svg>`;
}
function barChartH(data){
  const row=42,H=data.length*row+2,vw=64,w=CW-vw;const max=Math.max(...data.map(d=>d.value));let g='';
  data.forEach((d,i)=>{const y=i*row,bw=Math.max(4,w*d.value/max);
    g+=`<text class="c-lbl" x="0" y="${y+13}">${esc(d.label.length>40?d.label.slice(0,39)+'…':d.label)}</text>
      <path class="c-mark" d="${roundRight(0,y+19,bw,14,4)}"/><text class="c-val" x="${bw+6}" y="${y+30}">${esc(d.valueLabel)}</text>
      <rect class="c-hit" x="0" y="${y}" width="${CW}" height="${row}" data-tip="${esc(d.tip)}"/>`});
  return `<svg class="svgc" viewBox="0 0 ${CW} ${H}" role="img" aria-label="Comparación entre libros">${g}</svg>`;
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
    lineChart(pts,avg),'Toca un punto para ver el detalle.',['Fecha','Páginas','Tiempo','Velocidad','Promedio acumulado'],rows);
}
function weeklyChart(){
  const now=new Date();now.setHours(0,0,0,0);now.setDate(now.getDate()-((now.getDay()+6)%7));const thisWeek=now.getTime();
  const weeks=[];for(let i=11;i>=0;i--)weeks.push(addDays(thisWeek,-7*i));
  const wk=ms=>{const d=new Date(ms);d.setHours(0,0,0,0);d.setDate(d.getDate()-((d.getDay()+6)%7));return d.getTime()};
  const agg=new Map(weeks.map(w=>[w,{p:0,s:0}]));
  for(const s of S.sessions){const a=agg.get(wk(s.start));if(a){a.p+=pagesOf(s);a.s+=s.seconds}}
  const data=weeks.map((w,i)=>{const a=agg.get(w);return {value:a.p,label:(11-i)%3===0?fmtDM(w):'',
    tip:`Semana del ${fmtDM(w)}: ${a.p} págs · ${fmtDur(a.s/60)}`}});
  return chartCard('Páginas por semana','Últimas 12 semanas',barChartV(data,v=>Math.round(v)),
    'Toca una barra para ver el detalle.',['Semana','Páginas','Tiempo'],weeks.map(w=>{const a=agg.get(w);return [fmtDM(w),a.p,fmtDur(a.s/60)]}));
}
function compareChart(){
  const list=S.books.map(b=>({b,p:predict(b)})).filter(x=>x.p.P>=10).sort((a,c)=>lastActivity(c.b)-lastActivity(a.b)).slice(0,8)
    .sort((a,c)=>a.p.avg-c.p.avg);
  if(list.length<2)return '';
  const data=list.map(({b,p})=>({label:b.title,value:p.avg,valueLabel:fmtPaceShort(p.avg),
    tip:`${b.title}: ${fmtPace(p.avg)} · ${p.P} págs en ${fmtDur(p.M)}`}));
  return chartCard('Ritmo por libro','Minutos por página · más corto, más rápido',
    barChartH(data),'Toca un libro para ver el detalle.',['Libro','Velocidad','Páginas','Tiempo'],
    list.map(({b,p})=>[b.title,fmtPace(p.avg),p.P,fmtDur(p.M)]));
}

/* ================= Vistas =================
   Criterio: cada dato se entiende en 2 segundos. Etiquetas de una o dos palabras, cifras grandes, nada decorativo. */
const progRow=(b,pct)=>`<div class="prow"><span>Pág. ${Math.max(currentPage(b),b.startPage-1)} de ${b.endPage}</span><span>${pct}%</span></div>`;
function bookCard(b){
  const p=predict(b),pct=Math.round(progress(b)*100),running=S.timer&&S.timer.bookId===b.id;
  return `<article class="card book" data-act="open" data-id="${b.id}">
    <div class="bk-head">${coverImg(b.cover,'cover')}<div class="bk-t"><h2>${esc(b.title)}</h2>${b.author?`<p class="muted sub">${esc(b.author)}</p>`:''}
    <div class="bar"><span style="width:${pct}%"></span></div>${progRow(b,pct)}</div></div>
    <div class="kpis">
      <div><span class="lbl">Restante</span><b>${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</b></div>
      <div><span class="lbl">Fin estimado</span><b>${p.finish?fmtSoon(p.finish):'—'}</b></div>
    </div>
    <button class="btn primary block" data-act="read" data-id="${b.id}">${running?icon('timer')+'Ver sesión':icon('play')+'Empezar a leer'}</button>
  </article>`;
}
function todayStrip(){
  const g=S.settings.goals,st=streaks(),sec=secondsOnDay(Date.now());
  if(!S.sessions.length)return '';
  const pct=g.dailyMin?Math.min(100,Math.round(sec/60/g.dailyMin*100)):0;
  return `<div class="card today" data-act="goStats">
    <div class="list-item"><span class="inl">${icon('flame','ic-accent')}<span>Racha <b>${plural(st.cur,'día','días')}</b></span></span>
    <span class="muted num">Hoy ${fmtHMS(sec)}${g.dailyMin?` / ${g.dailyMin} min`:''}</span></div>
    ${g.dailyMin?`<div class="bar"><span style="width:${pct}%"></span></div>`:''}</div>`;
}
const emptyState=(ic,title,text,act,label)=>`<div class="empty"><div class="art">${icon(ic)}</div><p class="et">${title}</p><p class="muted">${text}</p>
  <button class="btn primary" data-act="${act}">${icon('plus')}${label}</button></div>`;
function viewHome(){
  const reading=S.books.filter(b=>b.status==='reading').sort((a,b)=>lastActivity(b)-lastActivity(a));
  return todayStrip()+(reading.length?reading.map(bookCard).join('')
    :emptyState('book','Sin libros en curso','Agrega el libro que estás leyendo.','addBook','Agregar libro'));
}
function viewToRead(){
  const list=S.books.filter(b=>b.status==='toread').sort((a,b)=>a.createdAt-b.createdAt);
  if(!list.length)return emptyState('bookmark','Tu lista está vacía','Agrega libros y te digo cuánto te tomaría cada uno.','addToRead','Agregar a la lista');
  const hist=historicalSpeed(null);let total=0;
  const cards=list.map(b=>{const est=hist?totalPages(b)*hist.speed:null;if(est)total+=est;
    return `<article class="card book" data-act="open" data-id="${b.id}"><div class="bk-head">${coverImg(b.cover,'cover')}<div class="bk-t">
      <h2>${esc(b.title)}</h2>${b.author?`<p class="muted sub">${esc(b.author)}</p>`:''}
      <p class="meta">${totalPages(b)} págs${est?` · <b>~${fmtDur(est)}</b>`:''}</p></div></div>
      <button class="btn block" data-act="read" data-id="${b.id}">${icon('play')}Empezar a leer</button></article>`}).join('');
  return `<p class="muted summary">${plural(list.length,'libro','libros')}${total?` · ~${fmtDur(total)} en total`:''}</p>`+cards;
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
  const p=predict(b),pct=Math.round(progress(b)*100),running=S.timer&&S.timer.bookId===b.id;
  let h=`<div class="card"><div class="bk-head">${coverImg(b.cover,'cover big')}<div class="bk-t"><h2 class="lg">${esc(b.title)}</h2>${b.author?`<p class="muted sub">${esc(b.author)}</p>`:''}
    <div class="tags"><span class="badge"><i class="dot ${b.status==='reading'?'dot-accent':b.status==='finished'?'dot-sage':''}"></i>${STATUS_LBL[b.status]}</span>${b.rating?`<span class="stars-s" aria-label="${b.rating} de 5">${stars(b.rating)}</span>`:''}</div></div></div>`;
  if(b.status==='toread'){
    h+=`<div class="kpis"><div><span class="lbl">Páginas</span><b>${totalPages(b)}</b></div>
      <div><span class="lbl">Tiempo estimado</span><b>${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</b></div></div>
      ${p.hist?`<p class="hint">Según tu ritmo promedio (${fmtPace(p.hist.speed)}).</p>`:''}
      <button class="btn primary block" data-act="read" data-id="${b.id}">${icon('play')}Empezar a leer</button>`;
  }else{
    h+=`<div class="bar"><span style="width:${pct}%"></span></div>${progRow(b,pct)}`;
    if(b.status==='reading'){
      h+=`<div class="kpis">
        <div><span class="lbl">Restante</span><b>${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</b></div>
        <div><span class="lbl">Fin estimado</span><b>${p.finish?fmtSoon(p.finish):'—'}</b></div>
        <div><span class="lbl">Ritmo</span><b>${fmtPace(p.speed)}</b></div>
        <div><span class="lbl">Leído</span><b>${fmtHMS(p.SEC)}</b></div></div>
        <details class="how"><summary>¿Cómo se calcula?</summary><p>${basisShort(p)}</p></details>
        <div class="btns"><button class="btn primary" data-act="read" data-id="${b.id}">${running?icon('timer')+'Ver sesión':icon('play')+'Empezar a leer'}</button>
        <button class="btn" data-act="manual" data-id="${b.id}">${icon('plus')}Agregar sesión</button></div>`;
    }else{
      const ss=sessionsOf(b.id),days=ss.length?Math.round((startOfDay(ss[ss.length-1].start)-startOfDay(ss[0].start))/DAY)+1:0;
      h+=`<div class="kpis">
        <div><span class="lbl">Tiempo total</span><b>${fmtHMS(p.SEC)}</b></div>
        <div><span class="lbl">Ritmo medio</span><b>${fmtPace(p.avg)}</b></div>
        <div><span class="lbl">${b.status==='finished'?'Terminado':'Abandonado'}</span><b>${b.finishedAt?fmtShort(b.finishedAt):'—'}</b></div>
        <div><span class="lbl">Días</span><b>${days||'—'}</b></div></div>`;
    }
  }
  if(b.review||b.status==='finished')h+=`<div class="review">${b.review?`<p>${esc(b.review).replace(/\n/g,'<br>')}</p>`:''}
    <button class="btn ghost sm" data-act="review" data-id="${b.id}">${b.review||b.rating?'Editar reseña':'Escribir reseña'}</button></div>`;
  h+='</div>';
  if(b.status!=='toread')h+=bookSpeedChart(b)+`<h3>Sesiones</h3>${sessionsHtml(b)}`;
  h+=`<h3>Opciones</h3><div class="group">
    <button class="row" data-act="editBook" data-id="${b.id}">Editar libro</button>
    ${b.status==='reading'?`<button class="row" data-act="finish" data-id="${b.id}">Marcar como terminado</button>
      <button class="row" data-act="abandon" data-id="${b.id}">Abandonar</button>`
      :b.status==='toread'?'':`<button class="row" data-act="resume" data-id="${b.id}">Volver a Leyendo</button>`}
    <button class="row danger" data-act="deleteBook" data-id="${b.id}">${icon('trash','ic-accent')}Eliminar libro</button></div>`;
  return h;
}
function viewTimer(){
  const t=S.timer;if(!t){setTimeout(()=>go('#/'));return ''}
  const b=bookById(t.bookId);if(!b){S.timer=null;persist();setTimeout(()=>go('#/'));return ''}
  return `<div class="card center timer">
    <p class="muted">${esc(b.title)}</p>
    <div class="clock" data-clock>${fmtClock(timerElapsed())}</div>
    <p class="muted sm">${t.pausedAt?'En pausa':`Desde la pág. ${nextPage(b)} · puedes bloquear el teléfono`}</p>
    <div class="btns"><button class="btn" data-act="pause">${t.pausedAt?icon('play')+'Continuar':icon('pause')+'Pausa'}</button>
    <button class="btn primary" data-act="stop">${icon('stop')}Terminar</button></div>
    <button class="btn ghost sm" data-act="discard">Descartar sesión</button></div>`;
}
function goalsCard(){
  const g=S.settings.goals,st=streaks(),todaySec=secondsOnDay(Date.now()),ys=yearStats();
  const dPct=g.dailyMin?Math.min(100,Math.round(todaySec/60/g.dailyMin*100)):0,yPct=g.yearBooks?Math.min(100,Math.round(ys.done/g.yearBooks*100)):0;
  const met=g.dailyMin&&todaySec>=g.dailyMin*60;
  return `<div class="card">
    ${g.dailyMin?`<div class="goal"><div class="list-item"><span class="inl">Hoy${met?icon('check','ic-sage'):''}</span><b class="num">${fmtHMS(todaySec)} / ${g.dailyMin} min</b></div>
      <div class="bar"><span class="${met?'done':''}" style="width:${dPct}%"></span></div></div>`:''}
    ${g.yearBooks?`<div class="goal"><div class="list-item"><span>Libros ${ys.y}</span><b class="num">${ys.done} / ${g.yearBooks}</b></div>
      <div class="bar"><span style="width:${yPct}%"></span></div>${ys.projected!=null?`<p class="hint">A este ritmo: ~${plural(ys.projected,'libro','libros')} al año</p>`:''}</div>`:''}
    <div class="kpis"><div><span class="lbl">Racha</span><b class="inl">${icon('flame','ic-accent')}${plural(st.cur,'día','días')}</b></div>
      <div><span class="lbl">Mejor racha</span><b>${plural(st.best,'día','días')}</b></div></div>
    ${st.cur&&!st.readToday?'<p class="hint">Lee hoy para mantener tu racha.</p>':''}
    <div class="btns"><button class="btn" data-act="editGoals">Editar metas</button><button class="btn" data-act="reminder">${icon('bell')}Recordatorio</button></div></div>`;
}
function viewStats(){
  const done=S.books.filter(b=>b.status==='finished').sort((a,b)=>(b.finishedAt||0)-(a.finishedAt||0));
  const ab=S.books.filter(b=>b.status==='abandoned');
  const P=S.sessions.reduce((a,s)=>a+pagesOf(s),0),SEC=S.sessions.reduce((a,s)=>a+s.seconds,0);
  const item=b=>{const p=predict(b);return `<div class="row book" data-act="open" data-id="${b.id}">
    ${coverImg(b.cover,'thumb')}<div class="grow"><b>${esc(b.title)}</b><span class="muted sm">${b.author?esc(b.author)+' · ':''}${b.finishedAt?fmtShort(b.finishedAt):''}</span>
    ${b.rating?`<span class="stars-s sm" aria-label="${b.rating} de 5">${stars(b.rating)}</span>`:''}</div>
    <div class="r num muted sm">${fmtDur(p.M)}<br>${fmtPace(p.avg)}</div></div>`};
  return `<h3 class="first">Metas</h3>`+goalsCard()+(S.sessions.length?`<h3>Gráficas</h3>`+weeklyChart()+compareChart():'')+
    `<h3>Totales</h3><div class="kpis">
    <div><span class="lbl">Terminados</span><b>${done.length}</b></div>
    <div><span class="lbl">Páginas</span><b>${P.toLocaleString('es-MX')}</b></div>
    <div><span class="lbl">Tiempo</span><b>${fmtDur(SEC/60)}</b></div>
    <div><span class="lbl">Ritmo medio</span><b>${P?fmtPace(SEC/60/P):'—'}</b></div></div>
    <h3>Terminados</h3>${done.length?`<div class="group">${done.map(item).join('')}</div>`:'<p class="muted">Aún no terminas ningún libro.</p>'}
    ${ab.length?`<h3>Abandonados</h3><div class="group">${ab.map(item).join('')}</div>`:''}`;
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
  <h3>Respaldo</h3><div class="group">
    <button class="row" data-act="export">Descargar respaldo</button><button class="row" data-act="import">Cargar respaldo</button></div>
  <h3>Privacidad</h3><div class="card"><p class="muted sm">Tus datos viven en este teléfono y en tu hoja de Drive. La app solo ve los archivos que ella crea. La búsqueda de portadas solo envía el título o ISBN.</p></div>
  <div class="group"><button class="row danger" data-act="wipe">${icon('trash','ic-accent')}Borrar datos de este teléfono</button></div>
  <h3>Cálculo</h3><div class="card"><p class="muted sm">Se mide al segundo. Al empezar un libro uso tu ritmo histórico; cada página leída da más peso a ese libro (a las ${K_PRIOR} páginas pesan igual). Las sesiones recientes cuentan más.</p></div>
  <p class="center muted sm ver">Mis Lecturas ${APP_VERSION}</p>`;
}

/* ================= Render y navegación ================= */
function go(h){if(location.hash===h)render();else location.hash=h}
const PARENT={reading:['#/','Leyendo'],toread:['#/porleer','Por leer'],finished:['#/estadisticas','Estadísticas'],abandoned:['#/estadisticas','Estadísticas']};
function render(){
  const h=location.hash||'#/';let html,title='Leyendo',tab='home',back=null,add=null;
  if(h.startsWith('#/libro/')){const id=h.slice(8),b=bookById(id);html=viewBook(id);title='';
    const par=PARENT[b?b.status:'reading'];back=par;tab=b&&b.status==='toread'?'toread':b&&b.status!=='reading'?'stats':'home'}
  else if(h==='#/leer'){html=viewTimer();title='Sesión';const t=S.timer;back=t?['#/libro/'+t.bookId,'Libro']:['#/','Leyendo']}
  else if(h==='#/porleer'){html=viewToRead();title='Por leer';tab='toread';add='addToRead'}
  else if(h==='#/estadisticas'||h==='#/historial'){html=viewStats();title='Estadísticas';tab='stats'}
  else if(h==='#/cuenta'){html=viewAccount();title='Cuenta';tab='acct'}
  else{html=viewHome();add='addBook'}
  $('#view').innerHTML=html;
  const tt=$('#pageTitle');tt.textContent=title;tt.hidden=!title;
  const bk=$('#backBtn');bk.hidden=!back;if(back){bk.setAttribute('href',back[0]);bk.innerHTML=icon('back')+'<span>'+esc(back[1])+'</span>'}
  const ad=$('#addBtn');ad.hidden=!add;if(add)ad.dataset.act=add;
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
setInterval(()=>{if(!S.timer)return;const t=fmtClock(timerElapsed());document.querySelectorAll('[data-clock]').forEach(e=>e.textContent=t)},1000);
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
  saveCid:()=>{const v=$('#cidIn').value.trim();if(!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)){toast('Ese no parece un ID de cliente válido');return}
    S.settings.clientId=v;tokenClient=null;persist();render()},
  clearCid:()=>{S.settings.clientId='';tokenClient=null;persist();render()},
  connect:()=>connectGoogle(), syncNow:()=>syncNow(), disconnect:disconnectGoogle,
  chip:()=>{if(!clientId()||!S.sync.email)go('#/cuenta');else syncNow()},
  export:exportBackup, import:()=>$('#fileIn').click(),
  wipe:()=>{if(!confirm('¿Borrar TODOS los datos de este celular? Lo que ya esté en tu Drive no se toca.'))return;
    try{if(MEM.token&&window.google)google.accounts.oauth2.revoke(MEM.token,()=>{})}catch(_){}
    MEM.token=null;localStorage.removeItem(STORE);S=defaults();tokenClient=null;location.hash='#/';render();toast('Datos borrados')},
};
document.addEventListener('click',e=>{
  const tip=e.target.closest('.chart [data-tip]');
  if(tip){const c=tip.closest('.chart');c.querySelector('[data-cap]').textContent=tip.dataset.tip;
    c.querySelectorAll('.c-hit.sel').forEach(x=>x.classList.remove('sel'));tip.classList.add('sel');return}
  const el=e.target.closest('[data-act]');if(!el)return;
  if(el.tagName==='A'&&el.getAttribute('href'))return;e.preventDefault();e.stopPropagation();
  const f=ACT[el.dataset.act];f&&f(el.dataset.id,el)});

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
  return {id:b.id,title:cleanText(b.title,200)||'Sin título',author:cleanText(b.author,120),startPage:st,endPage:en,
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
  catch(_){toast('Ese archivo no es un respaldo válido')}});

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
        toast('Para guardar en Drive debes aceptar el permiso de archivos de esta app');renderChip();return}
      MEM.token=r.access_token;MEM.tokenExp=Date.now()+(Number(r.expires_in||3600)-120)*1000;
      const f=afterToken;afterToken=null;f&&f()},
    error_callback:err=>{afterToken=null;syncError=err&&err.type==='popup_failed_to_open'?'Toca para sincronizar':'Inicio de sesión cancelado';renderChip()}});
  return true;
}
function withToken(fn,consent){
  if(tokenValid()&&!consent){fn();return}
  if(!ensureTokenClient()){toast(navigator.onLine?'Google aún está cargando, intenta en un momento':'Sin internet: se sincronizará después');renderChip();return}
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
  if(e.message!=='AUTH'&&navigator.onLine)toast('Drive: '+(ERR_MSG[e.message]||'no se pudo sincronizar'));}
function syncState(){
  if(!clientId()||!S.sync.email)return {key:'off',icon:'cloud',cls:'',label:'Sin conectar'};
  if(syncing)return {key:'busy',icon:'sync',cls:'ic-spin',label:'Sincronizando…'};
  if(syncError)return {key:'err',icon:'warn',cls:'ic-accent',label:syncError};
  if(isDirty())return {key:'pend',icon:'cloud',cls:'',label:'Cambios pendientes'};
  return {key:'ok',icon:'check',cls:'ic-sage',label:'Guardado en Drive'};
}
function renderChip(){const c=$('#syncChip');if(!c)return;const st=syncState();
  c.hidden=st.key==='off';c.className='iconbtn sync '+st.key;c.setAttribute('aria-label',st.label);c.title=st.label;
  c.innerHTML=icon(st.key==='ok'?'cloud':st.icon,st.key==='busy'?'ic-spin':'')+(st.key==='pend'||st.key==='err'?'<i class="badge-dot"></i>':'');
  const tab=document.querySelector('nav.tabs a[data-tab="acct"]');if(tab)tab.classList.toggle('alert',st.key==='err'||st.key==='pend');}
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
render();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
