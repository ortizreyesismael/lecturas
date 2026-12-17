'use strict';
/* ================= Configuración ================= */
const STORE = 'mislecturas.v1';
const K_PRIOR = 50;          // páginas a partir de las cuales el libro actual pesa más que tu historial
const HALF_LIFE_DAYS = 14;   // una sesión de hace 14 días pesa la mitad que una de hoy
const DAY = 86400000;
// Único permiso: crear/editar SOLO los archivos que esta app crea. Sin Gmail, sin acceso al resto de tu Drive.
const SCOPES = 'https://www.googleapis.com/auth/drive.file';
const SHEET_TITLE = 'Registro de lectura';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const STATUS_LBL = {reading:'Leyendo', finished:'Terminado', abandoned:'Abandonado'};
const STATUS_FROM = {Leyendo:'reading', Terminado:'finished', Abandonado:'abandoned'};

/* ================= Estado ================= */
function defaults(){return{rev:0,books:[],sessions:[],timer:null,
  sync:{spreadsheetId:null,email:null,lastSync:null,syncedRev:0},settings:{clientId:''}}}
let S = (()=>{try{const d=JSON.parse(localStorage.getItem(STORE));if(d){const b=defaults();
  return {...b,...d,sync:{...b.sync,...d.sync},settings:{...b.settings,...d.settings}}}}catch(e){}return defaults()})();
// Seguridad: el token de acceso vive solo en memoria (MEM), nunca se guarda en el dispositivo.
const MEM={token:null,tokenExp:0};
delete S.sync.token;delete S.sync.tokenExp; // limpia versiones anteriores
queueMicrotask(()=>persist());
const persist=()=>localStorage.setItem(STORE,JSON.stringify(S));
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
const fmtDay=ms=>{const s=new Date(ms).toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'long'});return s[0].toUpperCase()+s.slice(1)};
const fmtShort=ms=>new Date(ms).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'});
const fmtSoon=ms=>new Date(ms).toLocaleDateString('es-MX',{weekday:'short',day:'numeric',month:'short'});
const r2=x=>x==null?'':Math.round(x*100)/100;
function fmtDur(min){if(min==null||!isFinite(min))return '—';min=Math.round(min);if(min<60)return `${min} min`;
  const h=Math.floor(min/60),m=min%60;return m?`${h} h ${m} min`:`${h} h`}
function fmtClock(ms){const s=Math.max(0,Math.floor(ms/1000));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;
  return h?`${h}:${pad(m)}:${pad(x)}`:`${pad(m)}:${pad(x)}`}
let toastT;function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),2800)}

/* ================= Libros y sesiones ================= */
const bookById=id=>S.books.find(b=>b.id===id);
const pagesOf=s=>s.toPage-s.fromPage+1;
const sessionsOf=id=>S.sessions.filter(s=>s.bookId===id).sort((a,b)=>a.start-b.start);
const totalPages=b=>b.endPage-b.startPage+1;
function currentPage(b){const ss=sessionsOf(b.id);return ss.length?Math.max(b.startPage-1,...ss.map(s=>s.toPage)):b.startPage-1}
const nextPage=b=>Math.min(currentPage(b)+1,b.endPage);
const progress=b=>Math.max(0,Math.min(1,(currentPage(b)-b.startPage+1)/totalPages(b)));
function lastActivity(b){const ss=sessionsOf(b.id);return ss.length?ss[ss.length-1].start:b.createdAt}

/* ================= Predicción =================
   1) Tu historial: min/pág de todos tus OTROS libros.
   2) Este libro: min/pág con más peso a las sesiones recientes (vida media 14 días).
   3) Se combinan: al inicio manda el historial; conforme lees, manda este libro.
      velocidad = (50·historial + páginasLeídas·esteLibro) / (50 + páginasLeídas)
   4) Fecha fin: tiempo restante ÷ minutos promedio al día que le dedicas a este libro. */
function historicalSpeed(excludeId){
  let m=0,p=0;const ids=new Set();
  for(const s of S.sessions){if(s.bookId===excludeId)continue;const pg=pagesOf(s);if(pg<=0)continue;m+=s.minutes;p+=pg;ids.add(s.bookId)}
  return p>=20?{speed:m/p,books:ids.size}:null;
}
function predict(b){
  const ss=sessionsOf(b.id).filter(s=>pagesOf(s)>0);
  const P=ss.reduce((a,s)=>a+pagesOf(s),0), M=ss.reduce((a,s)=>a+s.minutes,0);
  const now=Date.now();let num=0,den=0;
  for(const s of ss){const w=Math.pow(.5,Math.max(0,now-s.start)/DAY/HALF_LIFE_DAYS);num+=s.minutes*w;den+=pagesOf(s)*w}
  const cur=den>0?num/den:null, hist=historicalSpeed(b.id);
  let speed=null,basis='none';
  if(cur!=null&&hist){speed=(K_PRIOR*hist.speed+P*cur)/(K_PRIOR+P);basis=P<K_PRIOR?'mix-hist':'mix-book'}
  else if(cur!=null){speed=cur;basis='book'} else if(hist){speed=hist.speed;basis='hist'}
  const remPages=Math.max(0,b.endPage-currentPage(b));
  const remMin=speed!=null?remPages*speed:null;
  let daily=null,finish=null;
  if(ss.length){const days=Math.max(1,Math.round((startOfDay(now)-startOfDay(ss[0].start))/DAY)+1);daily=M/days}
  if(remMin!=null&&daily>0)finish=startOfDay(now)+Math.ceil(remMin/daily)*DAY;
  return {P,M,cur,avg:P?M/P:null,hist,speed,basis,remPages,remMin,daily,finish,count:ss.length};
}

/* ================= Cronómetro ================= */
const timerElapsed=()=>{const t=S.timer;if(!t)return 0;return (t.pausedAt||Date.now())-t.startedAt-t.pausedTotal};
function startTimer(bookId){
  if(S.timer){if(S.timer.bookId===bookId){go('#/leer');return}
    const ob=bookById(S.timer.bookId);
    if(!confirm(`Ya tienes una lectura en curso${ob?' de “'+ob.title+'”':''}. ¿Descartarla y empezar esta?`))return}
  S.timer={bookId,startedAt:Date.now(),pausedTotal:0,pausedAt:null};persist();go('#/leer');
}
function togglePause(){const t=S.timer;if(!t)return;
  if(t.pausedAt){t.pausedTotal+=Date.now()-t.pausedAt;t.pausedAt=null}else t.pausedAt=Date.now();persist();render()}
function stopTimer(){const t=S.timer;if(!t)return;if(!t.pausedAt){t.pausedAt=Date.now();persist();render()}
  openSessionDialog({bookId:t.bookId,start:t.startedAt,minutes:Math.max(1,Math.round(timerElapsed()/60000)),fromTimer:true})}
function discardTimer(){if(confirm('¿Descartar esta lectura sin guardarla?')){S.timer=null;persist();go('#/')}}

/* ================= Diálogos ================= */
const dlg=$('#dlg');
function openDialog(html,onSubmit,{submit='Guardar',danger=null,onCancel=null}={}){
  const f=$('#dlgForm');
  f.innerHTML=html+`<p class="err" id="dlgErr" hidden></p><div class="dlg-actions">
    ${danger?`<button type="button" class="btn danger" id="dlgDanger">${esc(danger.label)}</button>`:''}<span class="sp"></span>
    <button type="button" class="btn ghost" id="dlgCancel">Cancelar</button><button type="submit" class="btn primary">${esc(submit)}</button></div>`;
  f.onsubmit=e=>{e.preventDefault();const r=onSubmit(new FormData(f));
    if(typeof r==='string'){const er=$('#dlgErr');er.textContent=r;er.hidden=false;return}dlg.close()};
  $('#dlgCancel').onclick=()=>{dlg.close();onCancel&&onCancel()};
  if(danger)$('#dlgDanger').onclick=()=>{if(danger.run()!==false)dlg.close()};
  dlg.showModal();
}
const int=v=>{const n=parseInt(v,10);return isNaN(n)?null:n};
// Texto limpio: sin caracteres de control y con largo máximo.
const cleanText=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);

function openBookDialog(id){
  const b=id?bookById(id):null;
  openDialog(`<h2>${b?'Editar libro':'Nuevo libro'}</h2>
    <label>Título<input name="title" maxlength="200" required value="${esc(b?.title)}" autocomplete="off"></label>
    <label>Autor (opcional)<input name="author" maxlength="120" value="${esc(b?.author)}" autocomplete="off"></label>
    <div class="row2">
      <label>Página donde empieza<input name="start" type="number" inputmode="numeric" value="${b?b.startPage:1}"></label>
      <label>Página donde termina<input name="end" type="number" inputmode="numeric" value="${b?b.endPage:''}"></label>
    </div>
    <p class="help">Tip: si el libro tiene índice, notas o apéndices al final, pon la última página del texto que sí vas a leer.</p>`,
  fd=>{
    const title=cleanText(fd.get('title'),200),author=cleanText(fd.get('author'),120);
    const start=int(fd.get('start')),end=int(fd.get('end'));
    if(!title)return 'Escribe el título.';
    if(start==null||start<1)return 'La página de inicio debe ser 1 o mayor.';
    if(end==null||end<start||end>20000)return 'La página final debe ser mayor que la de inicio (máx. 20000).';
    if(b){const maxRead=Math.max(0,...sessionsOf(b.id).map(s=>s.toPage));
      if(maxRead>end)return `Ya registraste lectura hasta la página ${maxRead}; la página final no puede ser menor.`;
      Object.assign(b,{title,author,startPage:start,endPage:end})}
    else{const nb={id:uid(),title,author,startPage:start,endPage:end,status:'reading',createdAt:Date.now(),finishedAt:null};
      S.books.push(nb);location.hash='#/libro/'+nb.id}
    changed();
  },{submit:b?'Guardar':'Agregar libro'});
}

function openSessionDialog(o){
  const ed=o.id?S.sessions.find(s=>s.id===o.id):null;
  const b=bookById(ed?ed.bookId:o.bookId);if(!b)return;
  const from=ed?ed.fromPage:nextPage(b), to=ed?ed.toPage:'';
  const start=ed?ed.start:(o.start||Date.now()), minutes=ed?ed.minutes:(o.minutes||'');
  openDialog(`<h2>${ed?'Editar sesión':o.fromTimer?'¿Hasta qué página llegaste?':'Agregar sesión'}</h2>
    <p class="muted">${esc(b.title)}</p>
    <div class="row2">
      <label>De la página<input name="from" type="number" inputmode="numeric" value="${from}"></label>
      <label>A la página<input name="to" type="number" inputmode="numeric" value="${to}" ${ed?'':'autofocus'}></label>
    </div>
    <label>Minutos leídos<input name="minutes" type="number" inputmode="numeric" value="${minutes}"></label>
    <div class="row2">
      <label>Fecha<input name="date" type="date" value="${dateKey(start)}"></label>
      <label>Hora de inicio<input name="time" type="time" value="${timeStr(start)}"></label>
    </div>`,
  fd=>{
    const f=int(fd.get('from')),t=int(fd.get('to')),m=int(fd.get('minutes'));
    const d=String(fd.get('date')),tm=String(fd.get('time'));
    if(f==null||t==null)return 'Escribe la página inicial y la final.';
    if(f<b.startPage||t>b.endPage)return `Las páginas deben estar entre ${b.startPage} y ${b.endPage}.`;
    if(t<f)return 'La página final no puede ser menor que la inicial.';
    if(m==null||m<1||m>1440)return 'Escribe cuántos minutos leíste (entre 1 y 1440).';
    const st=new Date(`${d}T${tm||'00:00'}`).getTime();if(isNaN(st))return 'Revisa la fecha y la hora.';
    if(ed)Object.assign(ed,{fromPage:f,toPage:t,minutes:m,start:st});
    else{S.sessions.push({id:uid(),bookId:b.id,start:st,minutes:m,fromPage:f,toPage:t,manual:!o.fromTimer});
      if(o.fromTimer){S.timer=null;location.hash='#/libro/'+b.id}}
    if(!ed&&t>=b.endPage&&b.status==='reading'&&confirm('¡Llegaste a la última página! 🎉 ¿Marcar el libro como terminado?')){
      b.status='finished';b.finishedAt=Date.now()}
    changed();toast(ed?'Sesión actualizada':`Guardado: ${t-f+1} páginas en ${fmtDur(m)}`);
  },{submit:'Guardar',danger:ed?{label:'Eliminar',run:()=>{if(!confirm('¿Eliminar esta sesión?'))return false;
      S.sessions=S.sessions.filter(s=>s.id!==ed.id);changed()}}:null});
}

/* ================= Vistas ================= */
function bookCard(b){
  const p=predict(b),pct=Math.round(progress(b)*100),running=S.timer&&S.timer.bookId===b.id;
  return `<article class="card book" data-act="open" data-id="${b.id}">
    <h2>${esc(b.title)}</h2>${b.author?`<p class="muted">${esc(b.author)}</p>`:''}
    <div class="bar"><span style="width:${pct}%"></span></div>
    <p class="small muted">Página ${Math.max(currentPage(b),b.startPage-1)} de ${b.endPage} · ${pct}%</p>
    <div class="kpis">
      <div><span class="lbl">Te faltan</span><b>${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</b></div>
      <div><span class="lbl">Terminarías</span><b>${p.finish?fmtSoon(p.finish):'—'}</b></div>
    </div>
    <button class="btn primary block" data-act="read" data-id="${b.id}">${running?'⏱ Ver cronómetro':'▶ Empezar a leer'}</button>
  </article>`;
}
function viewHome(){
  const reading=S.books.filter(b=>b.status==='reading').sort((a,b)=>lastActivity(b)-lastActivity(a));
  let h=reading.length?reading.map(bookCard).join(''):`<div class="empty"><div class="big">📚</div>
    <p><b>Aún no tienes libros en curso.</b></p><p class="muted">Toca <b>＋ Agregar libro</b> para registrar el que estás leyendo.</p></div>`;
  return h+`<button class="fab" data-act="addBook">＋ Agregar libro</button>`;
}
function basisNote(p){
  switch(p.basis){
    case 'hist':return `Estimado con tu ritmo en libros anteriores (${r2(p.hist.speed)} min/pág). Se ajustará en cuanto registres tu primera sesión.`;
    case 'mix-hist':case 'mix-book':return `Estimado combinando tu ritmo en este libro (${r2(p.cur)} min/pág, con más peso a tus sesiones recientes) y tu historial (${r2(p.hist.speed)} min/pág). Ahora este libro pesa ${Math.round(p.P/(K_PRIOR+p.P)*100)}%; entre más leas, más pesa.`;
    case 'book':return `Estimado con tu ritmo en este libro, dando más peso a tus sesiones recientes. Desde tu segundo libro también usaré tu historial.`;
    default:return 'Registra tu primera sesión para ver estimaciones.';
  }
}
function sessionsHtml(b){
  const ss=sessionsOf(b.id).reverse();if(!ss.length)return '<p class="muted">Todavía no hay sesiones.</p>';
  const groups=new Map();for(const s of ss){const k=dateKey(s.start);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s)}
  let h='';for(const [,arr] of groups){const pg=arr.reduce((a,s)=>a+pagesOf(s),0),mn=arr.reduce((a,s)=>a+s.minutes,0);
    h+=`<div class="day">${fmtDay(arr[0].start)}<span>${pg} págs · ${fmtDur(mn)}</span></div>`;
    h+=arr.map(s=>`<div class="sess" data-act="editSession" data-id="${s.id}">
      <div><b>Pág. ${s.fromPage}–${s.toPage}</b><br><span class="muted small">${timeStr(s.start)} · ${pagesOf(s)} págs${s.manual?' · manual':''}</span></div>
      <div class="r">${fmtDur(s.minutes)}<br>${r2(s.minutes/pagesOf(s))} min/pág</div></div>`).join('')}
  return h;
}
function viewBook(id){
  const b=bookById(id);if(!b)return '<p>Libro no encontrado.</p><a class="back" href="#/">← Volver</a>';
  const p=predict(b),pct=Math.round(progress(b)*100),running=S.timer&&S.timer.bookId===b.id;
  let h=`<a class="back" href="${b.status==='reading'?'#/':'#/historial'}">← Volver</a>
    <div class="card"><h2>${esc(b.title)}</h2>${b.author?`<p class="muted">${esc(b.author)}</p>`:''}
    <span class="badge ${b.status==='reading'?'':'gray'}">${STATUS_LBL[b.status]}</span>
    <div class="bar"><span style="width:${pct}%"></span></div>
    <p class="small muted">Página ${Math.max(currentPage(b),b.startPage-1)} de ${b.endPage} · ${pct}% · faltan ${p.remPages} págs</p>`;
  if(b.status==='reading'){
    h+=`<div class="kpis">
      <div><span class="lbl">Te faltan</span><b>${p.remMin!=null?'~'+fmtDur(p.remMin):'—'}</b></div>
      <div><span class="lbl">Terminarías</span><b>${p.finish?fmtSoon(p.finish):'—'}</b></div>
      <div><span class="lbl">Velocidad estimada</span><b>${p.speed!=null?r2(p.speed)+' min/pág':'—'}</b></div>
      <div><span class="lbl">Llevas leído</span><b>${fmtDur(p.M)}</b></div></div>
      <p class="note">${basisNote(p)}${p.finish&&p.daily?` La fecha supone que sigues leyendo ~${fmtDur(p.daily)} al día este libro.`:''}</p>
      <div class="btns"><button class="btn primary" data-act="read" data-id="${b.id}">${running?'⏱ Ver cronómetro':'▶ Empezar a leer'}</button>
      <button class="btn" data-act="manual" data-id="${b.id}">＋ Sesión manual</button></div>`;
  }else{
    const ss=sessionsOf(b.id),days=ss.length?Math.round((startOfDay(ss[ss.length-1].start)-startOfDay(ss[0].start))/DAY)+1:0;
    h+=`<div class="kpis">
      <div><span class="lbl">Tiempo total</span><b>${fmtDur(p.M)}</b></div>
      <div><span class="lbl">Velocidad promedio</span><b>${p.avg!=null?r2(p.avg)+' min/pág':'—'}</b></div>
      <div><span class="lbl">${b.status==='finished'?'Terminado':'Abandonado'}</span><b>${b.finishedAt?fmtShort(b.finishedAt):'—'}</b></div>
      <div><span class="lbl">Días de lectura</span><b>${days||'—'}</b></div></div>`;
  }
  h+=`</div><h3>Sesiones</h3>${sessionsHtml(b)}<h3>Opciones</h3><div class="btns">
    <button class="btn" data-act="editBook" data-id="${b.id}">Editar libro</button>
    ${b.status==='reading'?`<button class="btn" data-act="finish" data-id="${b.id}">Marcar terminado</button>
      <button class="btn" data-act="abandon" data-id="${b.id}">Abandonar</button>`
      :`<button class="btn" data-act="resume" data-id="${b.id}">Volver a “Leyendo”</button>`}
    <button class="btn danger" data-act="deleteBook" data-id="${b.id}">Eliminar libro</button></div>`;
  return h;
}
function viewTimer(){
  const t=S.timer;if(!t){setTimeout(()=>go('#/'));return ''}
  const b=bookById(t.bookId);if(!b){S.timer=null;persist();setTimeout(()=>go('#/'));return ''}
  return `<a class="back" href="#/libro/${b.id}">← ${esc(b.title)}</a>
    <div class="card center"><p class="muted">Empiezas en la página <b>${nextPage(b)}</b></p>
    <div class="clock" data-clock>${fmtClock(timerElapsed())}</div>
    <p class="muted">${t.pausedAt?'⏸ En pausa':'Leyendo… puedes bloquear el celular, el tiempo sigue contando.'}</p>
    <div class="btns"><button class="btn" data-act="pause">${t.pausedAt?'▶ Continuar':'⏸ Pausa'}</button>
    <button class="btn primary" data-act="stop">⏹ Terminar sesión</button></div>
    <button class="btn ghost" data-act="discard">Descartar</button></div>`;
}
function viewHistory(){
  const done=S.books.filter(b=>b.status==='finished').sort((a,b)=>(b.finishedAt||0)-(a.finishedAt||0));
  const ab=S.books.filter(b=>b.status==='abandoned');
  const P=S.sessions.reduce((a,s)=>a+pagesOf(s),0),M=S.sessions.reduce((a,s)=>a+s.minutes,0);
  const now=new Date(),mStart=new Date(now.getFullYear(),now.getMonth(),1).getTime();
  const ms=S.sessions.filter(s=>s.start>=mStart),mP=ms.reduce((a,s)=>a+pagesOf(s),0),mM=ms.reduce((a,s)=>a+s.minutes,0);
  const mDays=new Set(ms.map(s=>dateKey(s.start))).size;
  const item=b=>{const p=predict(b);return `<div class="card book list-item" data-act="open" data-id="${b.id}">
    <div><b>${esc(b.title)}</b><br><span class="muted small">${b.author?esc(b.author)+' · ':''}${b.finishedAt?fmtShort(b.finishedAt):''}</span></div>
    <div class="muted small" style="text-align:right">${fmtDur(p.M)}<br>${p.avg!=null?r2(p.avg)+' min/pág':''}</div></div>`};
  return `<div class="kpis">
    <div><span class="lbl">Libros terminados</span><b>${done.length}</b></div>
    <div><span class="lbl">Páginas leídas</span><b>${P.toLocaleString('es-MX')}</b></div>
    <div><span class="lbl">Tiempo total</span><b>${fmtDur(M)}</b></div>
    <div><span class="lbl">Velocidad promedio</span><b>${P?r2(M/P)+' min/pág':'—'}</b></div></div>
    <h3>Este mes</h3><div class="kpis">
    <div><span class="lbl">Páginas</span><b>${mP}</b></div><div><span class="lbl">Tiempo</span><b>${fmtDur(mM)}</b></div>
    <div><span class="lbl">Días con lectura</span><b>${mDays}</b></div><div><span class="lbl">Sesiones</span><b>${ms.length}</b></div></div>
    <h3>Terminados</h3>${done.length?done.map(item).join(''):'<p class="muted">Aún no terminas ningún libro. ¡Ya llegará!</p>'}
    ${ab.length?`<h3>Abandonados</h3>${ab.map(item).join('')}`:''}`;
}
function viewAccount(){
  const cid=clientId();let g;
  if(!cid){g=`<p>Para guardar tu registro en Google Drive, pega aquí el <b>ID de cliente</b> que creaste en Google Cloud (viene en la guía).</p>
    <label>ID de cliente de Google<input id="cidIn" placeholder="xxxx.apps.googleusercontent.com" autocomplete="off"></label>
    <div class="btns"><button class="btn primary" data-act="saveCid">Guardar</button></div>`}
  else if(!S.sync.email){g=`<p>Inicia sesión con tu cuenta de Gmail. La app creará una hoja llamada <b>“${SHEET_TITLE}”</b> en tu Drive y la actualizará después de cada sesión.</p>
    <div class="btns"><button class="btn primary" data-act="connect">Conectar con Google</button></div>
    ${!(window.APP_CONFIG&&APP_CONFIG.GOOGLE_CLIENT_ID)?`<button class="btn ghost" data-act="clearCid">Cambiar ID de cliente</button>`:''}`}
  else{g=`<p>Conectado como <b>${esc(S.sync.email)}</b></p>
    <p class="muted small">${S.sync.lastSync?'Última sincronización: '+fmtShort(S.sync.lastSync)+' '+timeStr(S.sync.lastSync):'Aún no se sincroniza.'}${isDirty()?' · Hay cambios pendientes.':''}</p>
    <div class="btns"><button class="btn primary" data-act="syncNow">↻ Sincronizar ahora</button>
    ${S.sync.spreadsheetId?`<a class="btn" style="text-align:center;text-decoration:none;line-height:24px" target="_blank" rel="noopener" href="https://docs.google.com/spreadsheets/d/${S.sync.spreadsheetId}">Abrir hoja</a>`:''}</div>
    <button class="btn ghost" data-act="disconnect">Desconectar</button>`}
  return `<div class="card"><h2>Google Drive</h2>${g}</div>
  <div class="card"><h2>Respaldo manual</h2><p class="muted small">Un archivo con todos tus datos, por si quieres guardarlo aparte o pasarlo a otro celular.</p>
    <div class="btns"><button class="btn" data-act="export">Descargar respaldo</button><button class="btn" data-act="import">Cargar respaldo</button></div></div>
  <div class="card"><h2>Privacidad</h2><p class="muted small">Tus datos viven en este celular y en la hoja de tu Drive. La app solo puede ver los archivos que ella misma crea.</p>
    <button class="btn danger" data-act="wipe">Borrar todos los datos de este celular</button></div>
  <div class="card"><h2>¿Cómo se calcula “Te faltan”?</h2><p class="small muted">
    Al empezar un libro uso tu ritmo en libros anteriores. Cada página que lees le da más peso al ritmo real de ese libro
    (a partir de ~${K_PRIOR} páginas ya manda el libro). Las sesiones recientes cuentan más que las viejas.
    La fecha estimada usa cuántos minutos al día le dedicas a ese libro.</p></div>`;
}

/* ================= Render y navegación ================= */
function go(h){if(location.hash===h)render();else location.hash=h}
function render(){
  const h=location.hash||'#/';let html,title='Mis lecturas',tab='home';
  if(h.startsWith('#/libro/')){html=viewBook(h.slice(8));const b=bookById(h.slice(8));title=b&&b.status!=='reading'?'Historial':'Mis lecturas';tab=b&&b.status!=='reading'?'hist':'home'}
  else if(h==='#/leer'){html=viewTimer();title='Leyendo ahora'}
  else if(h==='#/historial'){html=viewHistory();title='Historial';tab='hist'}
  else if(h==='#/cuenta'){html=viewAccount();title='Cuenta';tab='acct'}
  else html=viewHome();
  $('#view').innerHTML=html;$('#pageTitle').textContent=title;
  document.querySelectorAll('nav.tabs a').forEach(a=>a.classList.toggle('on',a.dataset.tab===tab));
  const tb=$('#timerBar');
  if(S.timer&&h!=='#/leer'){const b=bookById(S.timer.bookId);tb.hidden=false;
    tb.innerHTML=`<span>${S.timer.pausedAt?'⏸':'⏱'}</span><span class="t" data-clock>${fmtClock(timerElapsed())}</span><span class="n">${esc(b?b.title:'')}</span><span>Ver ›</span>`;
    document.body.style.paddingBottom='calc(150px + env(safe-area-inset-bottom))'}
  else{tb.hidden=true;document.body.style.paddingBottom=''}
  renderChip();
}
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0)});
setInterval(()=>{if(!S.timer)return;const t=fmtClock(timerElapsed());document.querySelectorAll('[data-clock]').forEach(e=>e.textContent=t)},1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)render()});

const ACT={
  open:id=>go('#/libro/'+id), read:id=>startTimer(id), goTimer:()=>go('#/leer'),
  addBook:()=>openBookDialog(), editBook:id=>openBookDialog(id),
  manual:id=>openSessionDialog({bookId:id}), editSession:id=>openSessionDialog({id}),
  pause:togglePause, stop:stopTimer, discard:discardTimer,
  finish:id=>{const b=bookById(id);if(confirm('¿Marcar como terminado?')){b.status='finished';b.finishedAt=Date.now();changed();toast('¡Felicidades! 🎉')}},
  abandon:id=>{const b=bookById(id);if(confirm('¿Abandonar este libro? Podrás retomarlo después.')){b.status='abandoned';b.finishedAt=Date.now();changed()}},
  resume:id=>{const b=bookById(id);b.status='reading';b.finishedAt=null;changed()},
  deleteBook:id=>{const b=bookById(id);if(!confirm(`¿Eliminar “${b.title}” y todas sus sesiones? No se puede deshacer.`))return;
    S.books=S.books.filter(x=>x.id!==id);S.sessions=S.sessions.filter(s=>s.bookId!==id);if(S.timer&&S.timer.bookId===id)S.timer=null;
    location.hash='#/';changed()},
  saveCid:()=>{const v=$('#cidIn').value.trim();if(!/\.apps\.googleusercontent\.com$/.test(v)){toast('Ese no parece un ID de cliente válido');return}
    S.settings.clientId=v;tokenClient=null;persist();render()},
  clearCid:()=>{S.settings.clientId='';tokenClient=null;persist();render()},
  connect:()=>connectGoogle(), syncNow:()=>syncNow(), disconnect:disconnectGoogle,
  chip:()=>{if(!clientId()||!S.sync.email)go('#/cuenta');else syncNow()},
  export:exportBackup, import:()=>$('#fileIn').click(),
  wipe:()=>{if(!confirm('¿Borrar TODOS los datos de este celular? Lo que ya esté en tu Drive no se toca.'))return;
    try{if(MEM.token&&window.google)google.accounts.oauth2.revoke(MEM.token,()=>{})}catch(_){}
    MEM.token=null;localStorage.removeItem(STORE);S=defaults();tokenClient=null;location.hash='#/';render();toast('Datos borrados')},
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-act]');if(!el)return;
  if(el.tagName==='A'&&el.getAttribute('href'))return;e.preventDefault();e.stopPropagation();
  const f=ACT[el.dataset.act];f&&f(el.dataset.id,el)});

/* ================= Respaldo ================= */
function exportBackup(){
  const data=JSON.stringify({app:'mislecturas',version:1,exportedAt:new Date().toISOString(),books:S.books,sessions:S.sessions},null,1);
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  a.download=`mis-lecturas-respaldo-${dateKey(Date.now())}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
const okId=v=>typeof v==='string'&&/^[a-z0-9]{1,40}$/i.test(v);
const okNum=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
function sanitizeBook(b){if(!b||!okId(b.id))return null;const st=b.startPage|0,en=b.endPage|0;
  if(!okNum(st,1,20000)||!okNum(en,st,20000))return null;
  return {id:b.id,title:cleanText(b.title,200)||'Sin título',author:cleanText(b.author,120),startPage:st,endPage:en,
    status:STATUS_LBL[b.status]?b.status:'reading',createdAt:okNum(b.createdAt,0,9e15)?b.createdAt:Date.now(),
    finishedAt:okNum(b.finishedAt,0,9e15)?b.finishedAt:null}}
function sanitizeSession(s){if(!s||!okId(s.id)||!okId(s.bookId))return null;const f=s.fromPage|0,t=s.toPage|0,m=s.minutes|0;
  if(!okNum(f,1,20000)||!okNum(t,f,20000)||!okNum(m,1,1440)||!okNum(s.start,0,9e15))return null;
  return {id:s.id,bookId:s.bookId,start:s.start,minutes:m,fromPage:f,toPage:t,manual:!!s.manual}}
function mergeData(books,sessions){let n=0;
  for(const raw of books||[]){const b=sanitizeBook(raw);if(b&&!bookById(b.id)){S.books.push(b);n++}}
  for(const raw of sessions||[]){const s=sanitizeSession(raw);if(s&&bookById(s.bookId)&&!S.sessions.some(x=>x.id===s.id)){S.sessions.push(s);n++}}
  return n}
$('#fileIn').addEventListener('change',async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
  try{const d=JSON.parse(await f.text());if(!Array.isArray(d.books))throw 0;const n=mergeData(d.books,d.sessions);changed();toast(`Se agregaron ${n} registros`)}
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
    body:opt.body?JSON.stringify(opt.body):undefined});
  if(r.status===401){MEM.token=null;throw new Error('AUTH')}
  if(!r.ok)throw new Error('HTTP_'+r.status);
  return r.status===204?null:r.json();
}
function setSyncing(v){syncing=v;renderChip()}
// Log seguro: solo una categoría fija (p. ej. "HTTP_403"). Nunca tokens, correos, títulos ni respuestas de Google.
function safeLog(ctx,e){const code=(e&&/^(AUTH|HTTP_\d{3})$/.test(e.message))?e.message:(e&&e.name)||'ERR';console.warn('[mislecturas]',ctx,code)}
const ERR_MSG={HTTP_403:'Drive negó el permiso',HTTP_404:'No se encontró la hoja',HTTP_429:'Demasiadas solicitudes, intenta en un minuto'};
function handleSyncErr(e){safeLog('sync',e);
  syncError=e.message==='AUTH'?'Toca para reconectar':!navigator.onLine?'Sin internet':'Error al sincronizar';
  if(e.message!=='AUTH'&&navigator.onLine)toast('Drive: '+(ERR_MSG[e.message]||'no se pudo sincronizar'));}
function renderChip(){const c=$('#syncChip');if(!c)return;c.className='chip';
  if(!clientId()||!S.sync.email){c.textContent='☁️ Conectar Drive';return}
  if(syncing){c.textContent='↻ Sincronizando…';return}
  if(syncError){c.textContent='⚠ '+syncError;c.classList.add('warn');return}
  if(isDirty()){c.textContent='↻ Pendiente';c.classList.add('warn');return}
  c.textContent='✓ En Drive';c.classList.add('ok')}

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
    try{await gapi(`${SHEETS}/${S.sync.spreadsheetId}?fields=spreadsheetId`);return}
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
const BOOK_HDR=['Título','Autor','Estado','Pág. inicio','Pág. final','Páginas totales','Página actual','Avance %','Fecha inicio','Fecha fin',
  'Sesiones','Páginas leídas','Tiempo total (min)','Velocidad real (min/pág)','Velocidad estimada (min/pág)','Tiempo restante estimado (min)','Fecha fin estimada','ID'];
const SES_HDR=['Libro','Fecha','Hora inicio','Hora fin','De pág.','A pág.','Páginas','Minutos','Min/pág','Captura','ID','ID libro'];
function bookRows(){return [BOOK_HDR,...S.books.slice().sort((a,b)=>a.createdAt-b.createdAt).map(b=>{const p=predict(b),reading=b.status==='reading';
  return [b.title,b.author||'',STATUS_LBL[b.status],b.startPage,b.endPage,totalPages(b),Math.max(currentPage(b),b.startPage-1),Math.round(progress(b)*100),
    dateKey(b.createdAt),b.finishedAt?dateKey(b.finishedAt):'',p.count,p.P,p.M,p.avg!=null?r2(p.avg):'',
    reading&&p.speed!=null?r2(p.speed):'',reading&&p.remMin!=null?Math.round(p.remMin):'',reading&&p.finish?dateKey(p.finish):'',b.id]})]}
function sessionRows(){return [SES_HDR,...S.sessions.slice().sort((a,b)=>a.start-b.start).map(s=>{const b=bookById(s.bookId);
  return [b?b.title:'',dateKey(s.start),timeStr(s.start),timeStr(s.start+s.minutes*60000),s.fromPage,s.toPage,pagesOf(s),s.minutes,
    r2(s.minutes/Math.max(1,pagesOf(s))),s.manual?'Manual':'Cronómetro',s.id,s.bookId]})]}
async function pushAll(){
  const id=S.sync.spreadsheetId,rev=S.rev;
  await gapi(`${SHEETS}/${id}/values:batchClear`,{method:'POST',body:{ranges:['Libros','Sesiones']}});
  await gapi(`${SHEETS}/${id}/values:batchUpdate`,{method:'POST',body:{valueInputOption:'RAW',
    data:[{range:'Libros!A1',values:bookRows()},{range:'Sesiones!A1',values:sessionRows()}]}});
  gapi(`${SHEETS}/${id}:batchUpdate`,{method:'POST',body:{requests:[0,1].map(sid=>({autoResizeDimensions:{dimensions:{sheetId:sid,dimension:'COLUMNS',startIndex:0,endIndex:18}}}))}}).catch(()=>{});
  S.sync.syncedRev=rev;S.sync.lastSync=Date.now();persist();
}
function parseDay(v){if(v==null||v==='')return null;
  if(typeof v==='number'){const d=new Date(Math.round((v-25569)*DAY));return new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()).getTime()}
  const t=new Date(String(v)+'T00:00').getTime();return isNaN(t)?null:t}
function parseTime(v){if(typeof v==='number')return Math.round(v*DAY);const m=/^(\d{1,2}):(\d{2})/.exec(String(v||''));return m?(+m[1]*3600+ +m[2]*60)*1000:0}
async function pullAndMerge(){
  const r=await gapi(`${SHEETS}/${S.sync.spreadsheetId}/values:batchGet?ranges=Libros&ranges=Sesiones&valueRenderOption=UNFORMATTED_VALUE`);
  const objs=rows=>{if(!rows||!rows.length)return[];const h=rows[0];return rows.slice(1).map(x=>Object.fromEntries(h.map((k,i)=>[k,x[i]])))};
  const [lb,ls]=r.valueRanges.map(v=>v.values);
  const books=objs(lb).filter(o=>o.ID).map(o=>({id:String(o.ID),title:String(o['Título']||'Sin título'),author:String(o['Autor']||''),
    startPage:+o['Pág. inicio']||1,endPage:+o['Pág. final']||1,status:STATUS_FROM[o.Estado]||'reading',
    createdAt:parseDay(o['Fecha inicio'])||Date.now(),finishedAt:parseDay(o['Fecha fin'])}));
  const books2=[...S.books,...books];
  const sessions=objs(ls).filter(o=>o.ID&&o['ID libro']).map(o=>{const d=parseDay(o.Fecha);
    return d==null?null:{id:String(o.ID),bookId:String(o['ID libro']),start:d+parseTime(o['Hora inicio']),minutes:+o.Minutos||1,
      fromPage:+o['De pág.'],toPage:+o['A pág.'],manual:o.Captura==='Manual'}}).filter(s=>s&&books2.some(b=>b.id===s.bookId)&&s.toPage>=s.fromPage);
  const n=mergeData(books,sessions);
  if(n){S.rev++;persist();render();toast(`Se recuperaron ${n} registros de tu Drive`)}
}
window.addEventListener('online',()=>{syncError=null;if(tokenValid()&&isDirty())syncNow();else renderChip()});

/* ================= Arranque ================= */
render();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
