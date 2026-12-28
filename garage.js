/*! © 2026-2027 American Dirt™ (American Dirt Media). All Rights Reserved. */
/* ===== TEAM GARAGE PRO v30: PROFILES, PIT VIEW, CALCULATORS, PHOTOS, PARTS, CSV IMPORT/EXPORT & CLOUD HOOK ===== */

const SF_FIELDS=[
  "track","date","event","car","class","session","cond","temp",
  "gear","fuel","aero","wb",
  "lfBar","rfBar","lrBar","rrBar",
  "lfShock","rfShock","lrShock","rrShock",
  "lfHeight","rfHeight","lrHeight","rrHeight",
  "lfPsi","rfPsi","lrPsi","rrPsi",
  "lfOffset","rfOffset","lrOffset","rrOffset",
  "tire","rrCirc","lrCirc","stagger","fStagger",
  "totalWt","leftPct","rearPct","crossPct",
  "pill","qualPos","qualTime","heat","start","finish","bestLap","laps",
  "feel","changes","notes"
];

const SESSION_ORDER={"Hot Laps":1,"Qualifying":2,"Heat":3,"B-Main":4,"Feature":5,"Full Night":6,"Test & Tune":0};

/* Backward-compat migration for v22/v23 logs where leftPct held "53.1 / 54.4" */
function migrateSetupLog(raw){
  if(!raw||typeof raw!=="object")return raw;
  const l={...raw};
  if(!l.rearPct&&typeof l.leftPct==="string"&&l.leftPct.includes("/")){
    const parts=l.leftPct.split("/").map(s=>s.trim());
    if(parts.length>=2){l.leftPct=parts[0];l.rearPct=parts[1];}
  }
  return l;
}
teamLogs=teamLogs.map(migrateSetupLog);

/* ===== INDEXEDDB PHOTO STORAGE (offline-first, resized client-side) ===== */
let __idbPromise=null;
let __photoCounts={};
let __pendingPhotos=[];
let __pendingDeleteLogIds=new Set();
let garagePageLimit=60;
let __setupCardTheme="dark";
let __lastSetupCardUrl="";
let __lastSetupCardFile="setup-sheet.png";

function openGarageDB(){
  if(__idbPromise)return __idbPromise;
  __idbPromise=new Promise((resolve,reject)=>{
    if(!("indexedDB" in window)){reject(new Error("IndexedDB unavailable"));return;}
    const req=indexedDB.open("AmericanDirtGarageDB",1);
    req.onupgradeneeded=(e)=>{
      const db=e.target.result;
      if(!db.objectStoreNames.contains("photos")){
        const st=db.createObjectStore("photos",{keyPath:"id"});
        st.createIndex("logId","logId",{unique:false});
      }
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||new Error("IDB error"));
  });
  return __idbPromise;
}
async function idbGetPhotosByLog(logId){
  try{
    const db=await openGarageDB();
    return await new Promise((res,rej)=>{
      const tx=db.transaction("photos","readonly");
      const req=tx.objectStore("photos").index("logId").getAll(logId);
      req.onsuccess=()=>res(req.result||[]);
      req.onerror=()=>rej(req.error);
    });
  }catch(e){return [];}
}
async function idbPutPhoto(rec){
  const db=await openGarageDB();
  return await new Promise((res,rej)=>{
    const tx=db.transaction("photos","readwrite");
    tx.objectStore("photos").put(rec);
    tx.oncomplete=()=>res(true);
    tx.onerror=()=>rej(tx.error);
  });
}
async function idbDeletePhoto(photoId){
  try{
    const db=await openGarageDB();
    await new Promise((res,rej)=>{
      const tx=db.transaction("photos","readwrite");
      tx.objectStore("photos").delete(photoId);
      tx.oncomplete=()=>res(true);
      tx.onerror=()=>rej(tx.error);
    });
  }catch(e){}
}
async function idbDeletePhotosForLog(logId){
  const list=await idbGetPhotosByLog(logId);
  for(const p of list)await idbDeletePhoto(p.id);
}
async function refreshPhotoCounts(){
  __photoCounts={};
  try{
    const db=await openGarageDB();
    const all=await new Promise((res,rej)=>{
      const tx=db.transaction("photos","readonly");
      const req=tx.objectStore("photos").getAll();
      req.onsuccess=()=>res(req.result||[]);
      req.onerror=()=>rej(req.error);
    });
    all.forEach(p=>{if(p&&p.logId)__photoCounts[p.logId]=(__photoCounts[p.logId]||0)+1;});
  }catch(e){}
}
async function idbGetAllPhotos(){
  try{
    const db=await openGarageDB();
    return await new Promise((res,rej)=>{
      const tx=db.transaction("photos","readonly");
      const req=tx.objectStore("photos").getAll();
      req.onsuccess=()=>res((req.result||[]).filter(p=>p&&p.id&&p.logId&&p.dataUrl));
      req.onerror=()=>rej(req.error);
    });
  }catch(e){return [];}
}
async function idbRestorePhotos(list,isMerge){
  if(!Array.isArray(list))return;
  const db=await openGarageDB();
  if(!isMerge){
    await new Promise((res,rej)=>{
      const tx=db.transaction("photos","readwrite");
      tx.objectStore("photos").clear();
      tx.oncomplete=()=>res(true);
      tx.onerror=()=>rej(tx.error);
    });
  }
  const existingIds=isMerge?new Set((await idbGetAllPhotos()).map(p=>p.id)):new Set();
  for(const p of list){
    if(!p||!p.id||!p.logId||typeof p.dataUrl!=="string"||!/^data:image\//i.test(p.dataUrl))continue;
    if(isMerge&&existingIds.has(p.id))continue;
    try{await idbPutPhoto({id:String(p.id),logId:String(p.logId),dataUrl:p.dataUrl,createdAt:Number(p.createdAt)||Date.now()});}catch(e){}
  }
}
async function sweepOrphanPhotos(){
  try{
    const all=await idbGetAllPhotos();
    if(!all.length)return;
    const validIds=new Set(teamLogs.map(l=>l.id));
    for(const p of all){
      if(!validIds.has(p.logId)&&!__pendingDeleteLogIds.has(p.logId)){
        await idbDeletePhoto(p.id);
      }
    }
  }catch(e){}
}

function compressImageFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("Read failed"));
    reader.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error("Decode failed"));
      img.onload=()=>{
        const maxDim=1280;
        let w=img.width,h=img.height;
        if(w>maxDim||h>maxDim){
          if(w>=h){h=Math.round(h*maxDim/w);w=maxDim;}
          else{w=Math.round(w*maxDim/h);h=maxDim;}
        }
        const cv=document.createElement("canvas");cv.width=w;cv.height=h;
        cv.getContext("2d").drawImage(img,0,0,w,h);
        resolve(cv.toDataURL("image/jpeg",0.78));
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}
function openPhotoLightbox(dataUrl){
  $("lb-img").src=dataUrl;
  $("photo-lightbox").classList.add("open");
  if(typeof pushLightboxHistory==="function")pushLightboxHistory();
}
function closePhotoLightbox(){
  if(typeof popLightboxHistory==="function")popLightboxHistory(false);
  else $("photo-lightbox").classList.remove("open");
}
$("lb-close").addEventListener("click",closePhotoLightbox);
$("photo-lightbox").addEventListener("click",(e)=>{if(e.target===$("photo-lightbox"))closePhotoLightbox();});

async function renderEditPhotoStrip(logId){
  const strip=$("sf-photo-strip");if(!strip)return;
  const saved=logId?await idbGetPhotosByLog(logId):[];
  const all=[...saved.map(p=>({...p,persisted:true})),...__pendingPhotos.map(p=>({...p,persisted:false}))];
  strip.innerHTML=all.map(p=>`<div class="photo-thumb"><img src="${p.dataUrl}" alt="Attached setup photo" data-lb-src="${p.dataUrl}"><button type="button" class="photo-del" data-del-photo="${esc(p.id)}" data-persisted="${p.persisted?"1":"0"}" aria-label="Remove photo">×</button></div>`).join("");
  const hint=$("sf-photo-hint");if(hint){const allPh=await idbGetAllPhotos();const kb=Math.round((allPh.reduce((s,x)=>s+((x.dataUrl||"").length*0.75),0))/1024);hint.textContent=allPh.length?`${allPh.length} photo${allPh.length>1?"s":""} stored offline (~${kb>=1024?(kb/1024).toFixed(1)+" MB":kb+" KB"})`:"Auto-resized to keep offline storage light";}
}

/* ===== HELPERS ===== */
function updateGarageBadge(){
  const b=$("nav-garage-badge");
  if(b){b.textContent=String(teamLogs.length);b.classList.toggle("show",teamLogs.length>0);}
}
function isCoilClass(cls){return /Late Model|Modified|Micro|SxS|UTV|Motocross|Supercross|ATV|Quad|Flat Track/i.test(cls||"");}
function syncSetupClassLabels(cls){
  const isMx=/Motocross|Supercross/i.test(cls||"");
  const isSxs=/SxS|UTV/i.test(cls||"");
  const isAtv=/ATV|Quad/i.test(cls||"");
  const isFt=/Flat Track/i.test(cls||"");
  const isCoil=isCoilClass(cls);
  const bl=$("sf-bar-lbl"),hl=$("sf-ht-lbl"),al=$("sf-aero-lbl");
  if(bl)bl.textContent=(isMx||isFt)?"Fork / Clicks":(isAtv?"Shock / Spring":(isCoil?"Spring Rate":"Torsion Bar"));
  if(hl)hl.textContent=isMx?"Sag / Ht (mm)":(isCoil?"Ride Ht (in)":"Block / Ht (in)");
  if(al)al.textContent=isMx?"Map / Gearing":(isFt?"Sprocket / Rake":(isSxs?"Clutch / Turbo":(isAtv?"Sprocket / Jet":(/Non-Wing|Midget|Silver Crown/i.test(cls)?"Nose / Aero Note":(isCoil?"Spoiler / Nose / Aero":"Wing / Slider")))));
}
function mapRaceDiscToGarageClass(disc,series){
  const d=String(disc||""),s=String(series||"");
  if(d.includes("Flat Track"))return "Flat Track";
  if(d.includes("SxS / UTV"))return "SxS / UTV";
  if(d.includes("Motocross"))return "Motocross / Supercross";
  if(d.includes("ATV Racing"))return "ATV / Quad";
  if(d.includes("410 Non-Wing"))return "410 Non-Wing";
  if(d.includes("410 Winged"))return "410 Winged";
  if(d.includes("Silver Crown"))return "Silver Crown";
  if(d.includes("Late Models"))return /Crate|604|602/i.test(s)?"Crate / Pro Late Model":"Super Late Model";
  if(d.includes("Dirt Modifieds"))return /Super DIRTcar|STSS|Short Track Super/i.test(s)?"Big Block Modified":"UMP / USMTS Modified";
  if(d.includes("Midgets"))return "Midget";
  if(d.includes("Micro")||d.includes("Junior")||d.includes("Lightning"))return "Micro / Jr / Lightning";
  if(d.includes("Pavement"))return "Pavement Sprint";
  if(d.includes("360")||d.includes("305"))return "360 / 305";
  return garageDefaults.carClass||"410 Non-Wing";
}
function populateSetupTrackLists(){
  const dl=$("sf-track-list");if(!dl)return;
  const names=[...new Set([...Object.keys(TRACK_COORDS),...teamLogs.map(l=>l.track).filter(Boolean)])].sort();
  dl.innerHTML=names.map(t=>`<option value="${esc(t)}"></option>`).join("");
  const sel=$("g-track");
  if(sel){
    const prev=sel.value;
    const logged=[...new Set(teamLogs.map(l=>l.track).filter(Boolean))].sort();
    sel.innerHTML='<option value="">All Tracks</option>'+logged.map(t=>{
      const cnt=teamLogs.filter(x=>x.track===t).length;
      return `<option value="${esc(t)}">${esc(t)} (${cnt})</option>`;
    }).join("");
    if(logged.includes(prev))sel.value=prev;
  }
  const csel=$("g-car");
  if(csel){
    const prev=csel.value;
    const cars=[...new Set([...teamLogs.map(l=>l.car).filter(Boolean),...carProfiles.map(p=>p.car||p.name).filter(Boolean)])].sort();
    csel.innerHTML='<option value="">All Cars</option>'+cars.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join("");
    if(cars.includes(prev))csel.value=prev;
  }
}
function parseFinishNum(val){
  const s=String(val||"").trim().toUpperCase().replace(/^P/,"");
  if(!s||/DNF|DNS|DQ|DNQ|B-|C-/.test(s))return null;
  const m=s.match(/^\d+/);if(!m)return null;
  const n=Number(m[0]);return n>=1&&n<=60?n:null;
}
function parseLapNum(val){
  const s=String(val||"").trim().replace(/s$/i,"");
  const n=parseFloat(s);return Number.isFinite(n)&&n>0&&n<120?n:null;
}
function finishBadgeMeta(fin){
  const raw=String(fin||"").trim();if(!raw)return{val:"—",cls:""};
  if(/DNF|DNS|DQ|DNQ/i.test(raw))return{val:raw.slice(0,4).toUpperCase(),cls:"dnf"};
  const n=parseFinishNum(raw);
  if(n===1)return{val:"P1",cls:"win"};
  if(n!==null&&n<=5)return{val:`P${n}`,cls:"top5"};
  if(n!==null)return{val:`P${n}`,cls:""};
  return{val:raw.slice(0,5),cls:""};
}
function formatGarageStagger(overwrite){
  const rr=parseFloat($("sf-rrCirc").value),lr=parseFloat($("sf-lrCirc").value);
  const auto=$("sf-stag-auto");
  if(Number.isFinite(rr)&&Number.isFinite(lr)&&rr>lr){
    const diff=(rr-lr).toFixed(3).replace(/\.?0+$/,"");
    const cur=$("sf-stagger").value.trim();
    if(overwrite||!cur)$("sf-stagger").value=diff;
    if(auto)auto.textContent=(overwrite||!cur||cur===diff)?`Auto: ${diff}" (RR − LR)`:`RR − LR: ${diff}" (manual kept)`;
  }else if(auto){auto.textContent="";}
}
function getActiveProfile(){
  if(!garageDefaults.activeProfileId)return null;
  return carProfiles.find(p=>p.id===garageDefaults.activeProfileId)||null;
}
function renderProfilesBar(){
  const bar=$("gar-profiles-bar");if(!bar)return;
  if(!carProfiles.length){bar.style.display="none";return;}
  bar.style.display="flex";
  const aid=garageDefaults.activeProfileId||"";
  bar.innerHTML=`<button type="button" class="qchip ${!aid?"active-gold":""}" data-prof-pick="">All Cars</button>`+
    carProfiles.map(p=>`<button type="button" class="qchip ${aid===p.id?"active-gold":""}" data-prof-pick="${esc(p.id)}">${esc(p.name)}</button>`).join("");
}


function renderSetupWearList(isNewOrDup){
  const sec=$("sf-parts-section"),box=$("sf-parts-list");if(!sec||!box)return;
  if(!isNewOrDup||!garageParts.length){sec.style.display="none";box.innerHTML="";return;}
  sec.style.display="block";
  const lapVal=Math.max(1,parseInt($("sf-laps").value,10)||0);
  box.innerHTML=garageParts.map(pt=>{
    const defStep=pt.unit==="laps"?(lapVal||10):1;
    const used=Number(pt.used)||0,max=Math.max(1,Number(pt.max)||15);
    return `<div class="wear-row"><label><input type="checkbox" data-wear-id="${esc(pt.id)}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(pt.name)} <span style="color:var(--muted);font-weight:600;font-size:11px;">(${used}/${max} ${esc(pt.unit)})</span></span></label><input type="number" min="1" step="1" value="${defStep}" data-wear-step="${esc(pt.id)}" aria-label="Increment for ${esc(pt.name)}"></div>`;
  }).join("");
}

/* ===== SETUP EDIT SHEET ===== */
function openSetupSheet(prefill,mode){
  const form=$("setup-form");if(form)form.reset();
  __pendingPhotos=[];
  populateSetupTrackLists();
  const isEdit=mode==="edit",isDup=mode==="dup";
  const prof=getActiveProfile();
  const d=prefill?migrateSetupLog(prefill):{};
  $("sf-id").value=isEdit?(d.id||""):"";
  $("sf-title").textContent=isEdit?"Edit Setup & Result":(isDup?"Duplicate Setup to Tweak":"Log Team Setup & Result");
  SF_FIELDS.forEach(f=>{
    const el=$(`sf-${f}`);if(!el)return;
    if(f==="date")el.value=isDup?getTodayISO():(d.date||getTodayISO());
    else if(f==="class")el.value=d.class||(prof&&prof.carClass)||garageDefaults.carClass||"410 Non-Wing";
    else if(f==="car")el.value=d.car!==undefined?d.car:((prof&&prof.car)||garageDefaults.carLabel||"");
    else if(f==="gear")el.value=d.gear!==undefined?d.gear:((prof&&!isEdit&&!isDup&&prof.gear)||"");
    else if(f==="session")el.value=d.session||"Full Night";
    else if(isDup&&["pill","qualPos","qualTime","heat","start","finish","bestLap","laps","feel"].includes(f))el.value="";
    else el.value=d[f]!==undefined?String(d[f]):"";
  });
  syncSetupClassLabels($("sf-class").value);
  formatGarageStagger(false);
  renderSetupWearList(!isEdit);
  renderEditPhotoStrip(isEdit?d.id:"");
  openSheet("setup-sheet");
}

function formatSetupSummaryText(l){
  l=migrateSetupLog(l);
  const isCoil=isCoilClass(l.class),barLbl=isCoil?"Springs":"Bars",htLbl=isCoil?"Heights":"Blocks";
  const dom=getCleanDomain()||"americandirtmedia.github.io";
  const lines=[`${l.track} — ${l.date}${l.event?" | "+l.event:""}`,`${l.class||""}${l.car?" • "+l.car:""}${l.session?" • "+l.session:""}${l.cond?" • "+l.cond:""}${l.temp?" • "+l.temp:""}`];
  if(l.start||l.finish||l.qualTime||l.bestLap||l.heat||l.pill){
    const r=[];
    if(l.pill)r.push(`Pill ${l.pill}`);
    if(l.qualPos||l.qualTime)r.push(`Q: ${l.qualPos?"P"+l.qualPos+" ":""}${l.qualTime||""}`.trim());
    if(l.heat)r.push(`Heat: ${l.heat}`);
    if(l.start||l.finish)r.push(`Feat: ${l.start||"?"} → ${l.finish||"?"}`);
    if(l.bestLap)r.push(`Best Lap: ${l.bestLap}s`);
    if(l.laps)r.push(`Laps: ${l.laps}`);
    lines.push("RESULTS: "+r.join(" | "));
  }
  const dt=[];
  if(l.gear)dt.push(`Gear ${l.gear}`);
  if(l.fuel)dt.push(`Fuel/Jet ${l.fuel}`);
  if(l.aero)dt.push(`Aero/Wing ${l.aero}`);
  if(l.wb)dt.push(`WB/Link ${l.wb}`);
  if(dt.length)lines.push("CHASSIS: "+dt.join(" • "));
  const cStr=(lbl,a,b,c,d)=>(a||b||c||d)?`${lbl}: LF ${a||"-"} / RF ${b||"-"} / LR ${c||"-"} / RR ${d||"-"}`:"";
  [cStr(barLbl,l.lfBar,l.rfBar,l.lrBar,l.rrBar),cStr("Shocks",l.lfShock,l.rfShock,l.lrShock,l.rrShock),cStr(htLbl,l.lfHeight,l.rfHeight,l.lrHeight,l.rrHeight),cStr("PSI",l.lfPsi,l.rfPsi,l.lrPsi,l.rrPsi),cStr("Offset",l.lfOffset,l.rfOffset,l.lrOffset,l.rrOffset)].filter(Boolean).forEach(s=>lines.push(s));
  const tr=[];
  if(l.tire)tr.push(`Tires ${l.tire}`);
  if(l.stagger)tr.push(`Rear Stag ${l.stagger}"`);
  if(l.fStagger)tr.push(`Front Stag ${l.fStagger}"`);
  if(l.totalWt)tr.push(`Wt ${l.totalWt} lb`);
  if(l.leftPct)tr.push(`Left ${l.leftPct}%`);
  if(l.rearPct)tr.push(`Rear ${l.rearPct}%`);
  if(l.crossPct)tr.push(`Cross ${l.crossPct}%`);
  if(tr.length)lines.push("TIRES/SCALES: "+tr.join(" • "));
  if(l.feel)lines.push(`FEEL: ${l.feel}`);
  if(l.changes)lines.push(`CHANGES: ${l.changes}`);
  if(l.notes)lines.push(`NOTES: ${l.notes}`);
  lines.push(`Logged via American Dirt™ Garage (${dom})`);
  return lines.join("\n");
}

/* ===== READ-ONLY PIT SHEET VIEW (protects numbers from accidental thumb edits) ===== */
async function openViewSetupSheet(logId){
  const l=teamLogs.find(x=>x.id===logId);if(!l)return;
  const ml=migrateSetupLog(l);
  activeViewLogId=ml.id;
  const isCoil=isCoilClass(ml.class);
  const fm=finishBadgeMeta(ml.finish);
  $("vs-title").textContent=`${ml.track}${fm.val!=="—"?" • "+fm.val:""}`;
  $("vs-sub").textContent=`${ml.date} • ${ml.class||""}${ml.car?" • "+ml.car:""}${ml.session?" • "+ml.session:""}`;
  const cell=(k,v)=>v?`<div class="ps-cell"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`:"";
  const resCells=[cell("Pill Draw",ml.pill),cell("Qual Pos / Time",`${ml.qualPos?"P"+ml.qualPos+" ":""}${ml.qualTime?ml.qualTime+"s":""}`.trim()),cell("Heat",ml.heat),cell("Start → Finish",`${ml.start||"-"} → ${ml.finish||"-"}`),cell("Best Lap",ml.bestLap?ml.bestLap+"s":""),cell("Laps Done",ml.laps),cell("Driver Feel",ml.feel),cell("Condition",ml.cond)].filter(Boolean).join("");
  const chCells=[cell("Event",ml.event),cell("Weather",ml.temp),cell("Gear Ratio",ml.gear),cell("Fuel / Jet",ml.fuel),cell("Wing / Aero",ml.aero),cell("WB / Link",ml.wb)].filter(Boolean).join("");
  const row=(lbl,a,b,c,d)=>(a||b||c||d)?`<tr><td>${esc(lbl)}</td><td>${esc(a||"—")}</td><td>${esc(b||"—")}</td><td>${esc(c||"—")}</td><td>${esc(d||"—")}</td></tr>`:"";
  const tRows=[row(isCoil?"Spring Rate":"Torsion Bar",ml.lfBar,ml.rfBar,ml.lrBar,ml.rrBar),row("Shocks",ml.lfShock,ml.rfShock,ml.lrShock,ml.rrShock),row(isCoil?"Ride Ht":"Block Ht",ml.lfHeight,ml.rfHeight,ml.lrHeight,ml.rrHeight),row("Tire PSI",ml.lfPsi,ml.rfPsi,ml.lrPsi,ml.rrPsi),row("Offset / Spc",ml.lfOffset,ml.rfOffset,ml.lrOffset,ml.rrOffset)].filter(Boolean).join("");
  const tireCells=[cell("Compound",ml.tire),cell("RR / LR Circ",(ml.rrCirc||ml.lrCirc)?`${ml.rrCirc||"-"} / ${ml.lrCirc||"-"}`:""),cell("Rear Stagger",ml.stagger?`${ml.stagger}"`:""),cell("Front Stagger",ml.fStagger?`${ml.fStagger}"`:""),cell("Total Weight",ml.totalWt?`${ml.totalWt} lb`:""),cell("Left %",ml.leftPct?`${ml.leftPct}%`:""),cell("Rear %",ml.rearPct?`${ml.rearPct}%`:""),cell("Cross / Bite %",ml.crossPct?`${ml.crossPct}%`:"")].filter(Boolean).join("");
  const photos=await idbGetPhotosByLog(ml.id);
  const pHtml=photos.length?`<div class="section-lbl">Attached Photos (${photos.length})</div><div class="photo-strip">${photos.map(p=>`<div class="photo-thumb"><img src="${p.dataUrl}" alt="Setup photo" data-lb-src="${p.dataUrl}"></div>`).join("")}</div>`:"";
  $("vs-body").innerHTML=
    (ml.isSample?'<div style="margin-bottom:8px;"><span class="rtag t-crown">SAMPLE ENTRY</span></div>':'')+
    (resCells?`<div class="section-lbl" style="margin-top:0;">Results &amp; Conditions</div><div class="ps-grid">${resCells}</div>`:"")+
    (chCells?`<div class="section-lbl">Chassis &amp; Drivetrain</div><div class="ps-grid">${chCells}</div>`:"")+
    (tRows?`<div class="section-lbl">Four-Corner Matrix</div><table class="ps-tbl"><thead><tr><th>Item</th><th>LF</th><th>RF</th><th>LR</th><th>RR</th></tr></thead><tbody>${tRows}</tbody></table>`:"")+
    (tireCells?`<div class="section-lbl">Tires, Stagger &amp; Scales</div><div class="ps-grid">${tireCells}</div>`:"")+
    (ml.changes?`<div class="section-lbl">Key Changes Made</div><div class="ps-cell" style="margin-bottom:8px;"><strong>${esc(ml.changes)}</strong></div>`:"")+
    (ml.notes?`<div class="section-lbl">Pit Notes &amp; Next Visit</div><div class="ps-cell"><strong style="font-weight:600;white-space:pre-wrap;">${esc(ml.notes)}</strong></div>`:"")+
    pHtml;
  openSheet("view-setup-sheet");
}

/* ===== PRINTABLE 4:5 PNG SETUP SHEET WITH QR CODE ===== */
function renderSetupSheetCanvas(logId,theme){
  const l=teamLogs.find(x=>x.id===logId);if(!l)return;
  const ml=migrateSetupLog(l);
  const isPrint=theme==="print";
  const W=1080,H=1350;
  const cv=document.createElement("canvas");cv.width=W;cv.height=H;
  const ctx=cv.getContext("2d");
  const DF='"Barlow Condensed","Arial Narrow",system-ui,sans-serif';
  const BF='"Inter",system-ui,sans-serif';
  const bg=isPrint?"#ffffff":"#07090f",card=isPrint?"#f8fafc":"#0e131d",bd=isPrint?"#cbd5e1":"rgba(148,163,184,0.28)",tx=isPrint?"#0b1120":"#f8fafc",mu=isPrint?"#475569":"#8fa0b8",ac=isPrint?"#b45309":"#fbbf24",tl=isPrint?"#0f766e":"#5eead4";
  ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
  ctx.fillStyle="#dc2626";ctx.fillRect(0,0,W*0.26,12);ctx.fillStyle="#f5b700";ctx.fillRect(W*0.26,0,W*0.28,12);ctx.fillStyle="#3b82f6";ctx.fillRect(W*0.54,0,W*0.24,12);ctx.fillStyle="#14b8a6";ctx.fillRect(W*0.78,0,W*0.22,12);
  ctx.fillStyle=tl;ctx.font=`800 20px ${DF}`;const _cbLine=(typeof cardBrand==="object"&&cardBrand&&(cardBrand.num||cardBrand.team))?`${[cardBrand.num,cardBrand.team].filter(Boolean).join(" ").toUpperCase()}  •  SETUP SHEET`:"AMERICAN DIRT™  •  TEAM GARAGE SETUP SHEET";ctx.fillText(fitText(ctx,_cbLine,800),48,54);
  ctx.fillStyle=tx;ctx.font=`800 italic 48px ${DF}`;ctx.fillText(fitText(ctx,ml.track.toUpperCase(),820),48,108);
  ctx.fillStyle=mu;ctx.font=`600 20px ${BF}`;ctx.fillText(fitText(ctx,`${ml.date} • ${ml.class||""}${ml.car?" • "+ml.car:""}${ml.session?" • "+ml.session:""}`,820),48,140);
  // Finish pill top-right
  const fm=finishBadgeMeta(ml.finish);
  roundRect(ctx,W-188,42,140,104,14);ctx.fillStyle=card;ctx.fill();ctx.strokeStyle=fm.cls==="win"?"#10b981":ac;ctx.lineWidth=3;ctx.stroke();
  ctx.textAlign="center";ctx.fillStyle=mu;ctx.font=`800 16px ${DF}`;ctx.fillText("FINISH",W-118,72);
  ctx.fillStyle=tx;ctx.font=`800 44px ${DF}`;ctx.fillText(fm.val,W-118,120);ctx.textAlign="left";
  let y=172;
  // Section helper
  const drawStrip=(title,items)=>{
    ctx.fillStyle=ac;ctx.font=`800 18px ${DF}`;ctx.fillText(title,48,y);y+=12;
    const cols=4,bw=(W-96-30)/cols,bh=74;
    items.forEach(([k,v],idx)=>{
      const cx=48+(idx%cols)*(bw+10),cy=y+Math.floor(idx/cols)*(bh+8);
      roundRect(ctx,cx,cy,bw,bh,9);ctx.fillStyle=card;ctx.fill();ctx.strokeStyle=bd;ctx.lineWidth=1.5;ctx.stroke();
      ctx.fillStyle=mu;ctx.font=`700 13px ${DF}`;ctx.fillText(k.toUpperCase(),cx+12,cy+22);
      ctx.fillStyle=tx;ctx.font=`800 20px ${BF}`;ctx.fillText(fitText(ctx,String(v||"—"),bw-22),cx+12,cy+53);
    });
    y+=Math.ceil(items.length/cols)*(bh+8)+18;
  };
  drawStrip("EVENT, CONDITIONS & RESULTS",[
    ["Event",ml.event||"—"],["Condition",ml.cond||"—"],["Weather",ml.temp||"—"],["Driver Feel",ml.feel||"—"],
    ["Pill / Qual",`${ml.pill||"-"} / ${ml.qualTime?ml.qualTime+"s":"-"}`],["Heat",ml.heat||"—"],["Start → Fin",`${ml.start||"-"} → ${ml.finish||"-"}`],["Best Lap / Laps",`${ml.bestLap?ml.bestLap+"s":"-"} / ${ml.laps||"-"}`]
  ]);
  drawStrip("DRIVETRAIN, AERO & CHASSIS",[
    ["Gear Ratio",ml.gear||"—"],["Fuel / Jet",ml.fuel||"—"],["Wing / Aero",ml.aero||"—"],["WB / Link",ml.wb||"—"]
  ]);
  // 4-Corner table
  ctx.fillStyle=ac;ctx.font=`800 18px ${DF}`;ctx.fillText("FOUR-CORNER SETUP MATRIX",48,y);y+=12;
  const isCoil=isCoilClass(ml.class);
  const cHeaders=["ITEM","LF","RF","LR","RR"];
  const colW=[236,187,187,187,187];
  const rh=50;
  let tx0=48;
  cHeaders.forEach((h,i)=>{roundRect(ctx,tx0,y,colW[i],42,0);ctx.fillStyle=isPrint?"#e2e8f0":"#172030";ctx.fill();ctx.strokeStyle=bd;ctx.stroke();ctx.fillStyle=ac;ctx.font=`800 18px ${DF}`;ctx.textAlign=i===0?"left":"center";ctx.fillText(h,i===0?tx0+12:tx0+colW[i]/2,y+28);tx0+=colW[i];});
  y+=42;
  const rows=[[isCoil?"Spring Rate":"Torsion Bar",ml.lfBar,ml.rfBar,ml.lrBar,ml.rrBar],["Shock / Valving",ml.lfShock,ml.rfShock,ml.lrShock,ml.rrShock],[isCoil?"Ride Height":"Block / Ht",ml.lfHeight,ml.rfHeight,ml.lrHeight,ml.rrHeight],["Tire PSI",ml.lfPsi,ml.rfPsi,ml.lrPsi,ml.rrPsi],["Offset / Spacing",ml.lfOffset,ml.rfOffset,ml.lrOffset,ml.rrOffset]];
  rows.forEach(rw=>{
    tx0=48;
    rw.forEach((val,i)=>{ctx.fillStyle=i===0?(isPrint?"#f1f5f9":"#090d16"):card;ctx.fillRect(tx0,y,colW[i],rh);ctx.strokeStyle=bd;ctx.strokeRect(tx0,y,colW[i],rh);ctx.fillStyle=i===0?mu:tx;ctx.font=`${i===0?700:800} 19px ${BF}`;ctx.textAlign=i===0?"left":"center";ctx.fillText(fitText(ctx,String(val||"—"),colW[i]-16),i===0?tx0+12:tx0+colW[i]/2,y+32);tx0+=colW[i];});
    y+=rh;
  });
  ctx.textAlign="left";y+=24;
  drawStrip("TIRES, STAGGER & SCALES",[
    ["Compound",ml.tire||"—"],["RR / LR Circ",`${ml.rrCirc||"-"} / ${ml.lrCirc||"-"}`],["Rear Stagger",ml.stagger?`${ml.stagger}"`:"—"],["Front Stagger",ml.fStagger?`${ml.fStagger}"`:"—"],
    ["Total Weight",ml.totalWt?`${ml.totalWt} lb`:"—"],["Left %",ml.leftPct?`${ml.leftPct}%`:"—"],["Rear %",ml.rearPct?`${ml.rearPct}%`:"—"],["Cross / Bite %",ml.crossPct?`${ml.crossPct}%`:"—"]
  ]);
  // Changes & Notes box
  roundRect(ctx,48,y,W-96,178,12);ctx.fillStyle=card;ctx.fill();ctx.strokeStyle=bd;ctx.lineWidth=1.5;ctx.stroke();
  ctx.fillStyle=ac;ctx.font=`800 17px ${DF}`;ctx.fillText("CHANGES & PIT NOTES",66,y+30);
  ctx.fillStyle=tx;ctx.font=`600 18px ${BF}`;
  const noteStr=[ml.changes?"Changes: "+ml.changes:"",ml.notes||""].filter(Boolean).join(" | ").replace(/\s+/g," ").trim()||"—";
  let line="",ly=y+62;
  noteStr.split(" ").forEach(word=>{const test=line?line+" "+word:word;if(ctx.measureText(test).width>W-140){if(ly<y+162){ctx.fillText(line,66,ly);ly+=26;}line=word;}else line=test;});
  if(line&&ly<y+165)ctx.fillText(line,66,ly);
  // Footer + scannable QR code
  const dom=getCleanDomain()||"americandirtmedia.github.io";
  const fy=H-134;
  roundRect(ctx,48,fy,W-96,98,12);ctx.fillStyle=isPrint?"#f1f5f9":"#0e131d";ctx.fill();ctx.strokeStyle=ac;ctx.lineWidth=2;ctx.stroke();
  ctx.fillStyle=tx;ctx.font=`800 26px ${DF}`;ctx.fillText("AMERICAN DIRT™ • TEAM GARAGE PRO",70,fy+42);
  ctx.fillStyle=mu;ctx.font=`600 18px ${BF}`;const _scTag=(typeof cardBrand==="object"&&cardBrand&&cardBrand.tag)?`${cardBrand.tag}  •  ${dom}`:`Scan for 2027 Race Schedule & Garage • ${dom}`;ctx.fillText(fitText(ctx,_scTag,760),70,fy+74);
  try{drawQrOnCanvas(ctx,getLiveSiteUrl()||CONFIG.siteUrl,W-48-84-8,fy+7,84);}catch(e){}
  __lastSetupCardUrl=cv.toDataURL("image/png");
  __lastSetupCardFile=`setup-${(ml.track||"track").toLowerCase().replace(/[^a-z0-9]+/g,"-")}-${ml.date||"log"}.png`;
  $("sc-preview-img").src=__lastSetupCardUrl;
  $("sc-dl-link").href=__lastSetupCardUrl;
  $("sc-dl-link").download=__lastSetupCardFile;
}

/* ===== PIT MATH CALCULATORS ===== */
function calcQC(){
  const rp=parseFloat($("c-qc-rp").value)||4.12;
  const hi=parseFloat($("c-qc-hi").value)||25;
  const lo=parseFloat($("c-qc-lo").value)||18;
  const rpm=parseFloat($("c-qc-rpm").value)||8400;
  const circ=parseFloat($("c-qc-circ").value)||105;
  const ratio=rp*(lo/hi);
  const mph=(rpm*circ)/(ratio*1056);
  const mphUp=(rpm*circ)/((rp*(lo/(hi+1)))*1056);
  const mphDn=(rpm*circ)/((rp*((lo+1)/hi))*1056);
  $("c-qc-out").innerHTML=`<div class="calc-kpi"><strong>${ratio.toFixed(2)}</strong><span>Final Ratio</span></div><div class="calc-kpi"><strong>${mph.toFixed(1)}</strong><span>Est. MPH</span></div><div class="calc-kpi"><strong>${(rp*(lo/(hi+1))).toFixed(2)}</strong><span>+1 Hi (${mphUp.toFixed(0)} mph)</span></div><div class="calc-kpi"><strong>${(rp*((lo+1)/hi)).toFixed(2)}</strong><span>+1 Lo (${mphDn.toFixed(0)} mph)</span></div>`;
  return ratio.toFixed(2);
}
function calcSpr(){
  const f=Math.max(1,parseFloat($("c-sp-f").value)||15);
  const r=Math.max(1,parseFloat($("c-sp-r").value)||48);
  const circ=parseFloat($("c-sp-circ").value)||58;
  const rpm=parseFloat($("c-sp-rpm").value)||13500;
  const ratio=r/f;
  const mph=(rpm*circ)/(ratio*1056);
  $("c-sp-out").innerHTML=`<div class="calc-kpi"><strong>${ratio.toFixed(2)}</strong><span>Gear Ratio</span></div><div class="calc-kpi"><strong>${mph.toFixed(1)}</strong><span>Est. MPH</span></div><div class="calc-kpi"><strong>${((r+1)/f).toFixed(2)}</strong><span>+1 Rear Tooth</span></div><div class="calc-kpi"><strong>${((r-1)/f).toFixed(2)}</strong><span>−1 Rear Tooth</span></div>`;
  const rows=[-2,-1,0,1,2].map(d=>{const rt=r+d;const rat=rt/f;const m=(rpm*circ)/(rat*1056);return `<tr class="${d===0?"diff-changed":""}"><td>${f} / ${rt}</td><td>${rat.toFixed(2)}</td><td>${m.toFixed(1)} mph</td></tr>`;}).join("");
  $("c-sp-table").innerHTML=`<table class="diff-tbl"><thead><tr><th>Front / Rear</th><th>Ratio</th><th>Est. MPH</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function calcWt(){
  const lf=parseFloat($("c-wt-lf").value)||0,rf=parseFloat($("c-wt-rf").value)||0,lr=parseFloat($("c-wt-lr").value)||0,rr=parseFloat($("c-wt-rr").value)||0;
  const tot=lf+rf+lr+rr;
  if(tot<=0){$("c-wt-out").innerHTML="";return null;}
  const leftP=((lf+lr)/tot*100),rearP=((lr+rr)/tot*100),crossP=((rf+lr)/tot*100),bite=lr-rr;
  $("c-wt-out").innerHTML=`<div class="calc-kpi"><strong>${tot.toFixed(0)} lb</strong><span>Total Weight</span></div><div class="calc-kpi"><strong>${leftP.toFixed(1)}%</strong><span>Left %</span></div><div class="calc-kpi"><strong>${rearP.toFixed(1)}%</strong><span>Rear %</span></div><div class="calc-kpi"><strong>${crossP.toFixed(1)}%</strong><span>Cross (${bite>=0?"+":""}${bite.toFixed(0)} lb bite)</span></div>`;
  return{tot:Math.round(tot),leftP:leftP.toFixed(1),rearP:rearP.toFixed(1),crossP:crossP.toFixed(1)};
}
function calcStag(){
  const dm=parseFloat($("c-st-diam").value);
  const rr=Number.isFinite(dm)&&dm>0?(dm*Math.PI):(parseFloat($("c-st-rr").value)||0);
  const lr=parseFloat($("c-st-lr").value)||0;
  const tgt=parseFloat($("c-st-target").value)||0;
  $("c-st-out").innerHTML=`<div class="calc-kpi"><strong>${rr.toFixed(2)}"</strong><span>RR Circ</span></div><div class="calc-kpi"><strong>${(rr-lr).toFixed(2)}"</strong><span>Rear Stagger</span></div><div class="calc-kpi"><strong>${(rr-tgt).toFixed(2)}"</strong><span>LR Needed</span></div><div class="calc-kpi"><strong>${(rr/Math.PI).toFixed(2)}"</strong><span>RR Diameter</span></div>`;
}
["c-qc-rp","c-qc-hi","c-qc-lo","c-qc-rpm","c-qc-circ"].forEach(id=>$(id).addEventListener("input",calcQC));
["c-sp-f","c-sp-r","c-sp-circ","c-sp-rpm"].forEach(id=>$(id).addEventListener("input",calcSpr));
["c-wt-lf","c-wt-rf","c-wt-lr","c-wt-rr"].forEach(id=>$(id).addEventListener("input",calcWt));
["c-st-rr","c-st-lr","c-st-diam","c-st-target"].forEach(id=>$(id).addEventListener("input",calcStag));
document.querySelectorAll(".calc-tab").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll(".calc-tab").forEach(x=>x.classList.toggle("active",x===b));
  document.querySelectorAll(".calc-pane").forEach(p=>p.classList.toggle("active",p.id===`calc-${b.dataset.calc}`));
}));
$("c-qc-apply").addEventListener("click",()=>{const val=calcQC();$("sf-gear").value=val;closeSheet("calc-sheet");if(!$("setup-sheet").classList.contains("open"))openSetupSheet({gear:val},"new");showToast(`Applied gear ratio ${val}!`);});
$("c-wt-apply").addEventListener("click",()=>{const w=calcWt();if(!w)return;$("sf-totalWt").value=String(w.tot);$("sf-leftPct").value=w.leftP;$("sf-rearPct").value=w.rearP;$("sf-crossPct").value=w.crossP;closeSheet("calc-sheet");if(!$("setup-sheet").classList.contains("open"))openSetupSheet({totalWt:String(w.tot),leftPct:w.leftP,rearPct:w.rearP,crossPct:w.crossP},"new");showToast("Applied scale numbers to Setup Sheet!");});

/* ===== CAR PROFILES MANAGER ===== */
function renderProfilesList(){
  const list=$("prof-list");if(!list)return;
  if(!carProfiles.length){list.innerHTML='<div style="font-size:12.5px;color:var(--muted);">No car profiles saved yet. Add your primary car below to switch fast between setups!</div>';return;}
  list.innerHTML=carProfiles.map(p=>{
    const on=garageDefaults.activeProfileId===p.id;
    return `<div class="mini-row ${on?"selected":""}"><div style="min-width:0;flex:1;"><div style="font-size:13.5px;font-weight:800;color:var(--text);">${esc(p.name)}</div><div style="font-size:11.5px;color:var(--muted);">${esc(p.carClass)}${p.car?" • "+esc(p.car):""}${p.gear?" • Base Gear "+esc(p.gear):""}</div>${p.note?`<div style="font-size:11px;color:var(--text-2);">${esc(p.note)}</div>`:""}</div><div style="display:flex;gap:5px;"><button type="button" class="gbtn-sm" data-prof-set="${esc(p.id)}">${on?"Active":"Use"}</button><button type="button" class="gbtn-sm danger" data-prof-del="${esc(p.id)}">Del</button></div></div>`;
  }).join("");
}
$("prof-form").addEventListener("submit",(e)=>{
  e.preventDefault();
  const name=$("pf-name").value.trim();if(!name)return;
  const p={id:"prof_"+Date.now(),name,carClass:$("pf-class").value,car:$("pf-car").value.trim()||name,gear:$("pf-gear").value.trim(),note:$("pf-note").value.trim()};
  carProfiles.push(p);garageDefaults.activeProfileId=p.id;garageDefaults.carClass=p.carClass;garageDefaults.carLabel=p.car;
  saveCarProfiles();saveGarageDefaults();$("prof-form").reset();
  renderProfilesList();renderProfilesBar();populateSetupTrackLists();renderGarageTab();
  showToast(`Added car profile "${name}"!`);
});
$("prof-list").addEventListener("click",(e)=>{
  const setB=e.target.closest("[data-prof-set]");
  if(setB){const p=carProfiles.find(x=>x.id===setB.dataset.profSet);if(p){garageDefaults.activeProfileId=p.id;garageDefaults.carClass=p.carClass;garageDefaults.carLabel=p.car;saveGarageDefaults();renderProfilesList();renderProfilesBar();$("g-car").value=p.car;renderGarageTab();showToast(`Switched to ${p.name}`);}return;}
  const delB=e.target.closest("[data-prof-del]");
  if(delB){const id=delB.dataset.profDel;carProfiles=carProfiles.filter(x=>x.id!==id);if(garageDefaults.activeProfileId===id)garageDefaults.activeProfileId="";saveCarProfiles();saveGarageDefaults();renderProfilesList();renderProfilesBar();renderGarageTab();showToast("Removed car profile");}
});

/* ===== PARTS & COMPONENT LIFE TRACKER ===== */
function renderPartsList(){
  const box=$("parts-list");if(!box)return;
  if(!garageParts.length){box.innerHTML='<div style="font-size:12.5px;color:var(--muted);">No components tracked yet. Add tires, shocks, or motors below to track cycles and rebuild intervals!</div>';return;}
  box.innerHTML=garageParts.map(pt=>{
    const used=Number(pt.used)||0,max=Math.max(1,Number(pt.max)||15);
    const pct=Math.min(100,Math.round(used/max*100));
    const barCls=pct>=100?"over":(pct>=80?"warn":"");
    const step=pt.unit==="laps"?10:1;
    return `<div class="part-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><div style="min-width:0;"><div style="font-size:13.5px;font-weight:800;color:var(--text);">${esc(pt.name)}</div><div style="font-size:11px;color:var(--muted);">${esc(pt.type)} • <strong>${used} / ${max}</strong> ${esc(pt.unit)} (${pct}%)${pt.note?" • "+esc(pt.note):""}</div></div><span class="rtag ${pct>=100?"t-rain":(pct>=80?"t-post":"t-log")}">${pct>=100?"REBUILD":(pct>=80?"SOON":"OK")}</span></div><div class="part-bar-bg"><div class="part-bar-fill ${barCls}" style="width:${pct}%;"></div></div><div style="display:flex;gap:5px;flex-wrap:wrap;"><button type="button" class="gbtn-sm" data-pt-add="${esc(pt.id)}" data-pt-step="${step}">+${step} ${esc(pt.unit)}</button><button type="button" class="gbtn-sm" data-pt-reset="${esc(pt.id)}">Reset (Rebuilt)</button><button type="button" class="gbtn-sm danger" data-pt-del="${esc(pt.id)}">Delete</button></div></div>`;
  }).join("");
}
$("parts-form").addEventListener("submit",(e)=>{
  e.preventDefault();
  const name=$("pt-name").value.trim();if(!name)return;
  garageParts.unshift({id:"part_"+Date.now(),type:$("pt-type").value,unit:$("pt-unit").value,name,used:Math.max(0,Number($("pt-used").value)||0),max:Math.max(1,Number($("pt-max").value)||15),note:$("pt-note").value.trim()});
  saveGarageParts();$("parts-form").reset();renderPartsList();showToast(`Tracking "${name}"`);
});
$("parts-list").addEventListener("click",(e)=>{
  const add=e.target.closest("[data-pt-add]");
  if(add){const pt=garageParts.find(x=>x.id===add.dataset.ptAdd);if(pt){pt.used=(Number(pt.used)||0)+Number(add.dataset.ptStep||1);saveGarageParts();renderPartsList();}return;}
  const rst=e.target.closest("[data-pt-reset]");
  if(rst){const pt=garageParts.find(x=>x.id===rst.dataset.ptReset);if(pt){const prev=pt.used;pt.used=0;saveGarageParts();renderPartsList();showToast(`Reset ${pt.name}`,()=>{pt.used=prev;saveGarageParts();renderPartsList();});}return;}
  const dl=e.target.closest("[data-pt-del]");
  if(dl){const id=dl.dataset.ptDel;const prev=garageParts.map(x=>({...x}));garageParts=garageParts.filter(x=>x.id!==id);saveGarageParts();renderPartsList();showToast("Removed part",()=>{garageParts=prev;saveGarageParts();renderPartsList();});}
});

/* ===== CSV IMPORT (RFC 4180 parser + fuzzy column map + strips formula-guard apostrophe) ===== */
function parseCsvText(txt){
  const src=String(txt||"").replace(/^\uFEFF/,"");
  const rows=[];let row=[],cur="",inQ=false;
  for(let i=0;i<src.length;i++){
    const ch=src[i];
    if(inQ){
      if(ch==='"'){if(src[i+1]==='"'){cur+='"';i++;}else inQ=false;}
      else cur+=ch;
    }else{
      if(ch==='"')inQ=true;
      else if(ch===","){row.push(cur);cur="";}
      else if(ch==="\n"){row.push(cur);rows.push(row);row=[];cur="";}
      else if(ch!=="\r")cur+=ch;
    }
  }
  if(cur||row.length){row.push(cur);rows.push(row);}
  return rows.filter(r=>r.some(c=>c.trim()!==""));
}
function mapCsvHeader(h){
  const k=String(h||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const direct=SF_FIELDS.find(f=>f.toLowerCase()===k);if(direct)return direct;
  const alias={trackname:"track",venue:"track",circuit:"track",racedate:"date",carclass:"class",division:"class",trackcondition:"cond",condition:"cond",weather:"temp",gearratio:"gear",gearset:"gear",rearstagger:"stagger",frontstagger:"fStagger",totalweight:"totalWt",weight:"totalWt",left:"leftPct",rear:"rearPct",cross:"crossPct",bite:"crossPct",qualifyingtime:"qualTime",qual:"qualTime",featurestart:"start",featurefinish:"finish",pos:"finish",result:"finish",fastlap:"bestLap",driverfeel:"feel",comments:"notes",pitnotes:"notes"};
  return alias[k]||null;
}
$("gar-btn-csv-import").addEventListener("click",()=>$("csv-import-input").click());
$("csv-import-input").addEventListener("change",async(e)=>{
  const file=e.target.files&&e.target.files[0];if(!file)return;
  try{
    const rows=parseCsvText(await file.text());
    if(rows.length<2){showToast("CSV has no data rows");return;}
    const hdrs=rows[0].map(mapCsvHeader);
    if(!hdrs.includes("track")){showToast("CSV needs a 'track' column header");return;}
    pendingCsvRows=[];
    for(let i=1;i<rows.length;i++){
      const obj={id:"csv_"+Date.now()+"_"+i,updatedAt:Date.now()};
      hdrs.forEach((f,ci)=>{
        if(!f)return;
        let v=String(rows[i][ci]||"").trim();
        if(/^'[=+\-@\t\r]/.test(v))v=v.slice(1);
        obj[f]=v;
      });
      if(obj.track)pendingCsvRows.push(migrateSetupLog(obj));
    }
    $("csv-imp-summary").innerHTML=`<strong>File:</strong> ${esc(file.name)}<br>Found <strong>${pendingCsvRows.length}</strong> setup &amp; result row${pendingCsvRows.length!==1?"s":""} mapped across <strong>${hdrs.filter(Boolean).length}</strong> columns.<br><span style="font-size:11.5px;color:var(--muted);">Importing merges rows into your existing Garage without deleting current logs.</span>`;
    openSheet("csv-import-sheet");
  }catch(err){showToast("Could not parse CSV file");}
  e.target.value="";
});
$("csv-imp-confirm").addEventListener("click",()=>{
  if(!pendingCsvRows.length)return;
  const prev=teamLogs.map(x=>({...x}));
  pendingCsvRows.reverse().forEach(r=>teamLogs.unshift(r));
  const added=pendingCsvRows.length;pendingCsvRows=[];
  saveTeamLogs();closeSheet("csv-import-sheet");renderGarageTab();if(currentTab==="tracks")renderTracksTab();
  showToast(`Imported ${added} CSV setup log${added!==1?"s":""}!`,()=>{teamLogs=prev;saveTeamLogs();renderGarageTab();if(currentTab==="tracks")renderTracksTab();});
});

/* ===== FORMULA-SAFE CSV EXPORT (UTF-8 BOM + escapes =, +, -, @, tab, CR) ===== */
function exportGarageCsv(){
  if(!teamLogs.length){showToast("No setup logs to export yet!");return;}
  const qCsv=(v)=>{
    let s=String(v===undefined||v===null?"":v);
    if(/^[=+\-@\t\r]/.test(s))s="'"+s;
    return `"${s.replace(/"/g,'""')}"`;
  };
  const header=SF_FIELDS.join(",");
  const lines=teamLogs.map(l=>SF_FIELDS.map(f=>qCsv(migrateSetupLog(l)[f])).join(","));
  const blob=new Blob(["\uFEFF"+header+"\r\n"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`american-dirt-team-setups-${getTodayISO()}.csv`;
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  trackEvent("/event/export-garage-csv","CSV Export",{gaEvent:"export_garage_csv",log_count:teamLogs.length});
  showToast(`Exported ${teamLogs.length} log${teamLogs.length>1?"s":""} to CSV!`);
}


async function parseSupabaseAuthHash(){
  try{
    const h=window.location.hash||"";
    if(!h.includes("access_token="))return;
    const cfg=CONFIG.cloudSync||{};
    if(!cfg.enabled||!cfg.url||!cfg.anonKey)return;
    const sp=new URLSearchParams(h.slice(1));
    const tok=sp.get("access_token");
    if(!tok)return;
    localStorage.setItem("sprint2027_cloud_token",tok);
    let uid="";
    try{
      const r=await fetch(`${cfg.url.replace(/\/+$/,"")}/auth/v1/user`,{headers:{apikey:cfg.anonKey,Authorization:"Bearer "+tok}});
      if(r.ok){const u=await r.json();uid=u.id||"";if(u.email)localStorage.setItem("sprint2027_cloud_email",u.email);}
    }catch(e){}
    if(!uid){
      try{const b64=tok.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");const claims=JSON.parse(atob(b64));uid=claims.sub||"";}catch(e){}
    }
    if(uid)localStorage.setItem("sprint2027_cloud_uid",uid);
    try{if(typeof replaceCurrentUrl==="function")replaceCurrentUrl(window.location.pathname+window.location.search);else window.history.replaceState(window.history.state,"",window.location.pathname+window.location.search);}catch(e){}
    showToast("Signed in to Team Garage Cloud!");
    switchTab("garage");renderCloudSheet();openSheet("cloud-sheet");
  }catch(e){}
}

/* ===== OPTIONAL SUPABASE CLOUD SYNC ADAPTER ===== */
function renderCloudSheet(){
  const body=$("cloud-body");const cfg=CONFIG.cloudSync||{};
  if(!cfg.enabled||!cfg.url||!cfg.anonKey){
    body.innerHTML=`<div class="sf-section"><div class="section-lbl">Local-Only Mode Active</div><p style="font-size:13px;color:var(--text-2);line-height:1.55;">All setups, profiles, photos &amp; parts counters are currently stored privately on this device ($0, zero login).<br><br>To enable multi-device crew sync with <strong>Supabase</strong>, run <code>supabase/schema.sql</code> from your v30 ZIP and set <code>CONFIG.cloudSync = { enabled: true, provider: "supabase", url, anonKey }</code> inside <code>app.js</code>.</p></div>`;
    return;
  }
  const tok=localStorage.getItem("sprint2027_cloud_token")||"";
  const uid=localStorage.getItem("sprint2027_cloud_uid")||"";
  body.innerHTML=tok
    ?`<div class="sf-section"><div class="section-lbl">Connected to Cloud</div><p style="font-size:12.5px;color:var(--green-text);margin-bottom:10px;">Signed in (${esc(uid.slice(0,8))}…)</p><div style="display:flex;gap:8px;flex-wrap:wrap;"><button type="button" class="btn btn-gold" style="flex:1;" id="cl-push">Push Local → Cloud</button><button type="button" class="btn btn-blue" style="flex:1;" id="cl-pull">Pull Cloud → Local</button></div><button type="button" class="btn btn-ghost" style="width:100%;margin-top:8px;" id="cl-out">Sign Out</button></div>`
    :`<div class="sf-section"><div class="section-lbl">Sign In (Magic Link)</div><div style="display:flex;gap:8px;"><input type="text" id="cl-email" placeholder="team@example.com" style="flex:1;"><button type="button" class="btn btn-gold" id="cl-login">Send Link</button></div></div>`;
  if($("cl-login"))$("cl-login").onclick=async()=>{
    const email=$("cl-email").value.trim();if(!email)return;
    const redir=encodeURIComponent(getLiveSiteUrl()||CONFIG.siteUrl);
    try{const r=await fetch(`${cfg.url.replace(/\/+$/,"")}/auth/v1/otp?redirect_to=${redir}`,{method:"POST",headers:{"Content-Type":"application/json",apikey:cfg.anonKey},body:JSON.stringify({email,create_user:true})});if(!r.ok)throw new Error("HTTP "+r.status);showToast("Magic link sent to "+email);}catch(err){showToast("Cloud login failed");}
  };
  if($("cl-out"))$("cl-out").onclick=()=>{localStorage.removeItem("sprint2027_cloud_token");localStorage.removeItem("sprint2027_cloud_uid");localStorage.removeItem("sprint2027_cloud_email");renderCloudSheet();};
  if($("cl-push"))$("cl-push").onclick=async()=>{
    try{const r=await fetch(`${cfg.url.replace(/\/+$/,"")}/rest/v1/team_garage_state`,{method:"POST",headers:{"Content-Type":"application/json",apikey:cfg.anonKey,Authorization:"Bearer "+tok,Prefer:"resolution=merge-duplicates"},body:JSON.stringify({user_id:uid,updated_at:new Date().toISOString(),team_logs:teamLogs,car_profiles:carProfiles,garage_parts:garageParts,pit_notes:pitNotes,fav_tracks:[...favTracks],pick_ids:[...picks].map(i=>IDX_TO_ID[i]).filter(Boolean)})});if(r.status===401){localStorage.removeItem("sprint2027_cloud_token");localStorage.removeItem("sprint2027_cloud_uid");renderCloudSheet();showToast("Session expired — sign in again");return;}if(!r.ok)throw new Error("HTTP "+r.status);showToast("Synced Garage to cloud!");}catch(err){showToast("Cloud push failed");}
  };
  if($("cl-pull"))$("cl-pull").onclick=async()=>{
    try{const r=await fetch(`${cfg.url.replace(/\/+$/,"")}/rest/v1/team_garage_state?user_id=eq.${encodeURIComponent(uid)}&select=*`,{headers:{apikey:cfg.anonKey,Authorization:"Bearer "+tok}});if(r.status===401){localStorage.removeItem("sprint2027_cloud_token");localStorage.removeItem("sprint2027_cloud_uid");renderCloudSheet();showToast("Session expired — sign in again");return;}const arr=await r.json();if(!arr||!arr[0]){showToast("No cloud backup found yet");return;}const d=arr[0];if(Array.isArray(d.team_logs)){teamLogs=d.team_logs.map(migrateSetupLog);saveTeamLogs();}if(Array.isArray(d.car_profiles)){carProfiles=d.car_profiles;saveCarProfiles();}if(Array.isArray(d.garage_parts)){garageParts=d.garage_parts;saveGarageParts();}renderGarageTab();showToast("Pulled Garage from cloud!");}catch(err){showToast("Cloud pull failed");}
  };
}

/* ===== TRACK DETAIL SHEET GARAGE PREVIEW (adds Delete + race-day forecast prefill!) ===== */
function renderDetailGarageSection(trackName){
  const box=$("ds-garage-section"),lbl=$("ds-garage-lbl"),list=$("ds-garage-list");if(!box||!lbl||!list)return;
  const isTba=!trackName||/Venue TB[AD]/i.test(trackName);box.style.display=isTba?"none":"block";if(isTba)return;
  const matching=teamLogs.filter(l=>l.track===trackName).sort((a,b)=>(b.date||"").localeCompare(a.date||"")||(b.updatedAt||0)-(a.updatedAt||0));
  lbl.textContent=`Team Setup & Results (${matching.length})`;
  if(!matching.length){list.innerHTML='<div style="font-size:12px;color:var(--muted);">No setups or results saved for this track yet. Tap <strong>+ Log Setup / Result</strong> to record bars, springs, stagger, gears &amp; finish offline.</div>';return;}
  list.innerHTML=matching.slice(0,3).map(l=>{
    const fm=finishBadgeMeta(l.finish);
    const specs=[l.gear?`Gear ${l.gear}`:"",l.stagger?`Stag ${l.stagger}"`:"",l.rrBar?(isCoilClass(l.class)?`RR ${l.rrBar}#`:`RR ${l.rrBar}`):"",l.cond||""].filter(Boolean).join(" • ");
    return `<div class="mini-row" style="cursor:pointer;" data-ds-view-log="${esc(l.id)}"><div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:800;color:var(--text);">${esc(l.date)}${l.class?" • "+esc(l.class):""}${fm.val!=="—"?" • "+esc(fm.val):""}</div><div style="font-size:11.5px;color:var(--muted);">${esc(specs||l.event||l.notes||"Tap to view pit sheet")}</div></div><div style="display:flex;gap:4px;"><button type="button" class="gbtn-sm" data-ds-dup-log="${esc(l.id)}">Clone</button><button type="button" class="gbtn-sm danger" data-ds-del-log="${esc(l.id)}" aria-label="Delete setup">✕</button></div></div>`;
  }).join("")+(matching.length>3?`<button type="button" class="btn btn-ghost" style="width:100%;padding:6px;font-size:11.5px;" id="ds-view-all-logs">View all ${matching.length} logs in Garage →</button>`:"");
  const va=$("ds-view-all-logs");if(va)va.onclick=()=>{closeSheet("detail-sheet");$("g-track").value=trackName;switchTab("garage");};
}

/* ===== GARAGE RENDERER (Cards / By Track / Night Progression) ===== */
async function renderGarageTab(){
  await sweepOrphanPhotos();
  await refreshPhotoCounts();
  populateSetupTrackLists();renderProfilesBar();updateGarageBadge();
  const q=($("gq").value||"").trim().toLowerCase();
  const fTr=$("g-track").value,fCar=$("g-car").value,fCl=$("g-class").value,fCd=$("g-cond").value,sort=$("g-sort").value;
  let list=teamLogs.map(migrateSetupLog).filter(l=>{
    if(fTr&&l.track!==fTr)return false;
    if(fCar&&l.car!==fCar)return false;
    if(fCl&&l.class!==fCl)return false;
    if(fCd&&l.cond!==fCd)return false;
    if(q){
      const stFull=Object.keys(STATE_NAMES).filter(k=>STATE_NAMES[k].toLowerCase().includes(q)).join(" ");
      const hay=`${l.track} ${l.date} ${l.event||""} ${l.car||""} ${l.class||""} ${l.cond||""} ${l.gear||""} ${l.tire||""} ${l.fuel||""} ${l.feel||""} ${l.changes||""} ${l.notes||""} ${stFull}`.toLowerCase();
      if(!hay.includes(q))return false;
    }
    return true;
  });
  if(sort==="track")list.sort((a,b)=>a.track.localeCompare(b.track)||(b.date||"").localeCompare(a.date||""));
  else if(sort==="finish")list.sort((a,b)=>(parseFinishNum(a.finish)??999)-(parseFinishNum(b.finish)??999)||(b.date||"").localeCompare(a.date||""));
  else if(sort==="lap")list.sort((a,b)=>(parseLapNum(a.bestLap)??999)-(parseLapNum(b.bestLap)??999)||(b.date||"").localeCompare(a.date||""));
  else list.sort((a,b)=>(b.date||"").localeCompare(a.date||"")||(b.updatedAt||0)-(a.updatedAt||0));

  const finNums=list.map(l=>parseFinishNum(l.finish)).filter(n=>n!==null);
  $("gk-logs").textContent=String(list.length);
  $("gk-tracks").textContent=String(new Set(list.map(l=>l.track)).size);
  $("gk-wins").textContent=String(finNums.filter(n=>n===1).length);
  $("gk-top5").textContent=String(finNums.filter(n=>n<=5).length);
  $("gk-avg").textContent=finNums.length?(finNums.reduce((a,b)=>a+b,0)/finNums.length).toFixed(1):"—";
  const gAny=Boolean(q||fTr||fCar||fCl||fCd||sort!=="newest");
  if($("gar-btn-reset"))$("gar-btn-reset").style.display=gAny?"inline-flex":"none";
  $("gar-count-label").textContent=`${list.length} setup & result log${list.length!==1?"s":""}${list.length!==teamLogs.length?" (filtered)":""}`;
  document.querySelectorAll(".gar-vbtn").forEach(b=>b.classList.toggle("active",b.dataset.gview===garageViewMode));

  compareIds=compareIds.filter(id=>teamLogs.some(l=>l.id===id));
  const cb=$("gar-cmp-bar");cb.classList.toggle("show",compareIds.length>0&&garageViewMode==="cards");
  $("gar-cmp-msg").textContent=compareIds.length===1?"Select 1 more entry to compare side-by-side":`Ready to compare ${compareIds.length} setups side-by-side`;
  $("gar-btn-compare").disabled=compareIds.length!==2;$("gar-btn-compare").style.opacity=compareIds.length===2?"1":"0.5";

  const grid=$("garage-grid");
  if(!list.length){
    grid.innerHTML=`<div class="empty">${teamLogs.length?"No saved logs match these filters.":"<strong>Your Team Garage is empty.</strong><br>Log chassis setups (bars/springs, shocks, stagger, gears, PSI, photos) and race results for any of the "+Object.keys(TRACK_COORDS).length+" tracks—or import your existing CSV sheet."}<br><button type="button" class="btn btn-gold" style="margin-top:11px;" id="gar-empty-new">+ Log First Setup</button></div>`;
    const en=$("gar-empty-new");if(en)en.onclick=()=>openSetupSheet(null,"new");if($("gar-load-more-wrap"))$("gar-load-more-wrap").style.display="none";return;
  }

  /* VIEW 2: BY TRACK SUMMARY & BEST SETUP */
  if(garageViewMode==="tracks"){
    const byT=new Map();
    list.forEach(l=>{if(!byT.has(l.track))byT.set(l.track,[]);byT.get(l.track).push(l);});
    grid.innerHTML=[...byT.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([tName,arr])=>{
      const fn=arr.map(x=>parseFinishNum(x.finish)).filter(n=>n!==null);
      const wins=fn.filter(n=>n===1).length,t5=fn.filter(n=>n<=5).length;
      const avg=fn.length?(fn.reduce((s,v)=>s+v,0)/fn.length).toFixed(1):"—";
      const best=[...arr].sort((a,b)=>(parseFinishNum(a.finish)??999)-(parseFinishNum(b.finish)??999)||(parseLapNum(a.bestLap)??999)-(parseLapNum(b.bestLap)??999))[0];
      const fm=finishBadgeMeta(best.finish);
      return `<article class="gcard"><div class="gcard-top"><div class="gcard-fin ${fm.cls}"><span class="gf-lbl">BEST</span><span class="gf-val">${esc(fm.val)}</span><span class="gf-sub">${arr.length} log${arr.length>1?"s":""}</span></div><div style="min-width:0;flex:1;"><div class="rtitle">${esc(tName)}</div><div class="rtrack">Wins: ${wins} • Top 5s: ${t5} • Avg Fin: ${avg}</div><div class="rmeta">Best setup: ${esc(best.date)}${best.gear?" • Gear "+esc(best.gear):""}${best.stagger?' • Stag '+esc(best.stagger)+'"':""}${best.bestLap?" • "+esc(best.bestLap)+"s":""}</div></div></div><div class="gcard-foot"><button type="button" class="gbtn-sm" data-filter-track="${esc(tName)}">Show All (${arr.length})</button><div class="gcard-btns"><button type="button" class="gbtn-sm" data-log-view="${esc(best.id)}">View Best</button><button type="button" class="gbtn-sm" data-log-dup="${esc(best.id)}">Clone Best</button></div></div></article>`;
    }).join("");
    if($("gar-load-more-wrap"))$("gar-load-more-wrap").style.display="none";
    return;
  }

  /* VIEW 3: SINGLE-NIGHT SESSION PROGRESSION */
  if(garageViewMode==="prog"){
    const byNight=new Map();
    list.forEach(l=>{const k=`${l.track}|${l.date}`;if(!byNight.has(k))byNight.set(k,[]);byNight.get(k).push(l);});
    grid.innerHTML=[...byNight.values()].map(arr=>{
      arr.sort((a,b)=>(SESSION_ORDER[a.session]??9)-(SESSION_ORDER[b.session]??9)||(a.updatedAt||0)-(b.updatedAt||0));
      const t0=arr[0];
      const fields=[["Cond",x=>x.cond],["Gear",x=>x.gear],["LR/RR Bar",x=>(x.lrBar||x.rrBar)?`${x.lrBar||"-"} / ${x.rrBar||"-"}`:""],["LR/RR PSI",x=>(x.lrPsi||x.rrPsi)?`${x.lrPsi||"-"} / ${x.rrPsi||"-"}`:""],["Rear Stag",x=>x.stagger?x.stagger+'"':""],["Best Lap",x=>x.bestLap?x.bestLap+"s":""],["Finish",x=>x.finish],["Feel",x=>x.feel],["Changes",x=>x.changes]];
      const rowsHtml=fields.map(([lbl,fn])=>{
        const vals=arr.map(x=>fn(x)||"—");
        if(vals.every(v=>v==="—"))return "";
        const chg=new Set(vals).size>1;
        return `<tr class="${chg?"prog-chg":""}"><td>${esc(lbl)}</td>${vals.map(v=>`<td>${esc(v)}</td>`).join("")}</tr>`;
      }).join("");
      return `<div style="grid-column:1 / -1;"><div class="section-lbl" style="margin-top:4px;">${esc(t0.track)} — ${esc(t0.date)} (${arr.length} session${arr.length>1?"s":""})</div><div class="prog-wrap"><table class="prog-tbl"><thead><tr><th>Field</th>${arr.map(x=>`<th>${esc(x.session||"Session")}</th>`).join("")}</tr></thead><tbody>${rowsHtml}</tbody></table></div></div>`;
    }).join("");
    if($("gar-load-more-wrap"))$("gar-load-more-wrap").style.display="none";
    return;
  }

  /* VIEW 1: CARDS (clamped pit notes, read-only tap-to-view, photo count badge) */
  const gSlice=list.slice(0,garagePageLimit);
  grid.innerHTML=gSlice.map(l=>{
    const isCoil=isCoilClass(l.class),fm=finishBadgeMeta(l.finish),cmpOn=compareIds.includes(l.id),pCnt=__photoCounts[l.id]||0;
    const rearBar=l.rrBar||l.lrBar?`${l.lrBar||"-"} / ${l.rrBar||"-"}`:"";
    const specTiles=[{lbl:"Gear",val:l.gear},{lbl:isCoil?"LR/RR Spr":"LR/RR Bar",val:rearBar},{lbl:"Stagger",val:l.stagger?`${l.stagger}"`:""},{lbl:"LR/RR PSI",val:(l.lrPsi||l.rrPsi)?`${l.lrPsi||"-"} / ${l.rrPsi||"-"}`:""},{lbl:"Best Lap",val:l.bestLap?l.bestLap+"s":""},{lbl:"Tires",val:l.tire},{lbl:"Feel",val:l.feel},{lbl:"Heat",val:l.heat}].filter(s=>s.val).slice(0,8);
    return `<article class="gcard ${cmpOn?"cmp-on":""}" data-log-id="${esc(l.id)}"><div class="gcard-main" role="button" tabindex="0" data-log-view="${esc(l.id)}"><div class="gcard-top"><div class="gcard-fin ${fm.cls}"><span class="gf-lbl">FIN</span><span class="gf-val">${esc(fm.val)}</span><span class="gf-sub">${l.start?"St "+esc(l.start):esc(l.session||"")}</span></div><div style="min-width:0;flex:1;"><div class="rcard-kicker"><span class="rk-series">${esc(l.class||"Race Car")}</span>${l.cond?`<span class="rtag t-note">${esc(l.cond)}</span>`:""}${pCnt?`<span class="g-photo-badge">${pCnt} Photo${pCnt>1?"s":""}</span>`:""}${l.isSample?'<span class="rtag t-crown">SAMPLE</span>':""}</div><div class="rtitle">${esc(l.track)}</div><div class="rtrack">${esc(l.date)}${l.car?" • "+esc(l.car):""}</div>${l.event?`<div class="rmeta">${esc(l.event)}</div>`:""}</div></div>${specTiles.length?`<div class="gcard-specs" style="margin-top:8px;">${specTiles.map(t=>`<div class="gspec"><span>${esc(t.lbl)}</span><strong>${esc(t.val)}</strong></div>`).join("")}</div>`:""}${l.changes?`<div class="rmeta g-note-clamp" style="margin-top:6px;"><strong style="color:var(--gold-text);">Changes:</strong> ${esc(l.changes)}</div>`:""}${l.notes?`<div class="rmeta g-note-clamp" style="margin-top:3px;">${esc(l.notes)}</div>`:""}</div><div class="gcard-foot"><label class="g-cmp-lbl"><input type="checkbox" data-cmp-id="${esc(l.id)}" ${cmpOn?"checked":""}> Compare</label><div class="gcard-btns"><button type="button" class="gbtn-sm" data-log-view="${esc(l.id)}">View</button><button type="button" class="gbtn-sm" data-log-edit="${esc(l.id)}">Edit</button><button type="button" class="gbtn-sm" data-log-dup="${esc(l.id)}">Clone</button><button type="button" class="gbtn-sm" data-log-share="${esc(l.id)}">Share</button><button type="button" class="gbtn-sm danger" data-log-del="${esc(l.id)}">Del</button></div></div></article>`;
  }).join("");
  const gWrap=$("gar-load-more-wrap"),gMore=$("gar-btn-more");
  if(gWrap&&gMore){const rem=list.length-gSlice.length;if(rem>0){gWrap.style.display="flex";gMore.textContent=`Show ${Math.min(60,rem)} More (${rem} left)`;}else{gWrap.style.display="none";}}
}

/* ===== COMPARE DIFF SHEET (adds Event, splits Class & Car, adds units!) ===== */
function openCompareSheet(){
  if(compareIds.length!==2)return;
  const rawA=teamLogs.find(l=>l.id===compareIds[0]),rawB=teamLogs.find(l=>l.id===compareIds[1]);
  if(!rawA||!rawB)return;
  const a=migrateSetupLog(rawA),b=migrateSetupLog(rawB);
  const unit=(v,u)=>(v!==undefined&&v!==null&&String(v).trim()!=="")?`${String(v).trim()}${u}`:"";
  const rows=[
    ["Track",a.track,b.track],["Date",a.date,b.date],["Event",a.event,b.event],
    ["Class",a.class,b.class],["Car / Chassis",a.car,b.car],["Session",a.session,b.session],
    ["Condition",a.cond,b.cond],["Air Temp",a.temp,b.temp],
    ["Finish (St → Fin)",`${a.start||"-"} → ${a.finish||"-"}`,`${b.start||"-"} → ${b.finish||"-"}`],
    ["Pill Draw",a.pill,b.pill],
    ["Qual Pos / Time",`${a.qualPos||"-"} / ${unit(a.qualTime,"s")||"-"}`,`${b.qualPos||"-"} / ${unit(b.qualTime,"s")||"-"}`],
    ["Heat",a.heat,b.heat],["Laps Done",a.laps,b.laps],["Best Lap",unit(a.bestLap,"s"),unit(b.bestLap,"s")],
    ["Gear Ratio",a.gear,b.gear],["Fuel / Jet / Pill",a.fuel,b.fuel],["Wing / Aero",a.aero,b.aero],["WB / Link",a.wb,b.wb],
    ["LF / RF Bar or Spr",`${a.lfBar||"-"} / ${a.rfBar||"-"}`,`${b.lfBar||"-"} / ${b.rfBar||"-"}`],
    ["LR / RR Bar or Spr",`${a.lrBar||"-"} / ${a.rrBar||"-"}`,`${b.lrBar||"-"} / ${b.rrBar||"-"}`],
    ["LF / RF Shocks",`${a.lfShock||"-"} / ${a.rfShock||"-"}`,`${b.lfShock||"-"} / ${b.rfShock||"-"}`],
    ["LR / RR Shocks",`${a.lrShock||"-"} / ${a.rrShock||"-"}`,`${b.lrShock||"-"} / ${b.rrShock||"-"}`],
    ["LF / RF Height",`${a.lfHeight||"-"} / ${a.rfHeight||"-"}`,`${b.lfHeight||"-"} / ${b.rfHeight||"-"}`],
    ["LR / RR Height",`${a.lrHeight||"-"} / ${a.rrHeight||"-"}`,`${b.lrHeight||"-"} / ${b.rrHeight||"-"}`],
    ["LF / RF PSI",`${a.lfPsi||"-"} / ${a.rfPsi||"-"}`,`${b.lfPsi||"-"} / ${b.rfPsi||"-"}`],
    ["LR / RR PSI",`${a.lrPsi||"-"} / ${a.rrPsi||"-"}`,`${b.lrPsi||"-"} / ${b.rrPsi||"-"}`],
    ["LF / RF Offset",`${a.lfOffset||"-"} / ${a.rfOffset||"-"}`,`${b.lfOffset||"-"} / ${b.rfOffset||"-"}`],
    ["LR / RR Offset",`${a.lrOffset||"-"} / ${a.rrOffset||"-"}`,`${b.lrOffset||"-"} / ${b.rrOffset||"-"}`],
    ["Tire Compound",a.tire,b.tire],["Rear Stagger",unit(a.stagger,'"'),unit(b.stagger,'"')],["Front Stagger",unit(a.fStagger,'"'),unit(b.fStagger,'"')],
    ["Total Weight",unit(a.totalWt," lb"),unit(b.totalWt," lb")],["Left %",unit(a.leftPct,"%"),unit(b.leftPct,"%")],["Rear %",unit(a.rearPct,"%"),unit(b.rearPct,"%")],["Cross / Bite %",unit(a.crossPct,"%"),unit(b.crossPct,"%")],
    ["Driver Feel",a.feel,b.feel],["Changes",a.changes,b.changes],["Notes",a.notes,b.notes]
  ];
  const head=`<thead><tr><th>Field</th><th>${esc(a.track)}<br><span style="color:var(--muted);font-weight:600;font-size:10.5px;">${esc(a.date)}</span></th><th>${esc(b.track)}<br><span style="color:var(--muted);font-weight:600;font-size:10.5px;">${esc(b.date)}</span></th></tr></thead>`;
  const body=rows.map(([lbl,v1,v2])=>{
    const s1=String(v1||"—").trim()||"—",s2=String(v2||"—").trim()||"—";
    if(s1==="—"&&s2==="—"&&!/^(Finish|Gear|LR \/ RR Bar|Rear Stagger)/.test(lbl))return "";
    return `<tr class="${s1!==s2?"diff-changed":""}"><td>${esc(lbl)}</td><td>${esc(s1)}</td><td>${esc(s2)}</td></tr>`;
  }).join("");
  $("cmp-table").innerHTML=head+`<tbody>${body}</tbody>`;
  trackEvent("/event/compare-setups",`${a.track} vs ${b.track}`,{gaEvent:"compare_setups"});
  openSheet("compare-sheet");
}

/* ===== DELETE HELPER WITH UNDO + PHOTO CLEANUP ===== */
function deleteSetupLogWithUndo(id){
  const prev=teamLogs.map(l=>({...l}));
  teamLogs=teamLogs.filter(l=>l.id!==id);
  compareIds=compareIds.filter(x=>x!==id);
  saveTeamLogs();
  trackEvent("/event/delete-setup",id,{gaEvent:"delete_setup"});
  if($("view-setup-sheet").classList.contains("open"))closeSheet("view-setup-sheet");
  renderGarageTab();if(currentTab==="tracks")renderTracksTab();
  if($("detail-sheet").classList.contains("open")&&activeDetailTrack)renderDetailGarageSection(activeDetailTrack);
  __pendingDeleteLogIds.add(id);
  let undone=false;
  showToast("Deleted setup log",()=>{undone=true;__pendingDeleteLogIds.delete(id);teamLogs=prev;saveTeamLogs();renderGarageTab();if(currentTab==="tracks")renderTracksTab();if($("detail-sheet").classList.contains("open")&&activeDetailTrack)renderDetailGarageSection(activeDetailTrack);showToast("Restored setup log");});
  setTimeout(()=>{__pendingDeleteLogIds.delete(id);if(!undone)idbDeletePhotosForLog(id);},5200);
}

/* ===== EVENT WIRING ===== */
$("sf-class").addEventListener("change",(e)=>syncSetupClassLabels(e.target.value));
if($("sf-laps"))$("sf-laps").addEventListener("input",()=>{
  const lv=Math.max(1,parseInt($("sf-laps").value,10)||0);if(!lv||!$("sf-parts-list"))return;
  garageParts.filter(p=>p.unit==="laps").forEach(pt=>{
    const cb=$("sf-parts-list").querySelector(`input[data-wear-id="${pt.id}"]`);
    const st=$("sf-parts-list").querySelector(`input[data-wear-step="${pt.id}"]`);
    if(st&&cb&&!cb.checked)st.value=String(lv);
  });
});
$("sf-rrCirc").addEventListener("input",()=>formatGarageStagger(true));
$("sf-lrCirc").addEventListener("input",()=>formatGarageStagger(true));
$("sf-open-calc").addEventListener("click",()=>{calcQC();calcSpr();calcWt();calcStag();openSheet("calc-sheet");});
$("gar-btn-new").addEventListener("click",()=>openSetupSheet(null,"new"));
$("gar-btn-csv").addEventListener("click",exportGarageCsv);
$("gar-btn-backup").addEventListener("click",()=>$("btn-export-backup").click());
$("gar-btn-restore").addEventListener("click",()=>$("import-file-input").click());
$("gar-btn-calc").addEventListener("click",()=>{calcQC();calcSpr();calcWt();calcStag();openSheet("calc-sheet");});
$("gar-btn-profiles").addEventListener("click",()=>{renderProfilesList();openSheet("profiles-sheet");});
$("gar-btn-parts").addEventListener("click",()=>{renderPartsList();openSheet("parts-sheet");});
$("gar-btn-cloud").addEventListener("click",()=>{renderCloudSheet();openSheet("cloud-sheet");});
$("gar-profiles-bar").addEventListener("click",(e)=>{
  const b=e.target.closest("[data-prof-pick]");if(!b)return;
  const pid=b.dataset.profPick;garageDefaults.activeProfileId=pid;
  const p=carProfiles.find(x=>x.id===pid);
  if(p){garageDefaults.carClass=p.carClass;garageDefaults.carLabel=p.car;$("g-car").value=p.car;}else{$("g-car").value="";}
  saveGarageDefaults();renderGarageTab();
});
document.querySelectorAll(".gar-vbtn").forEach(b=>b.addEventListener("click",()=>{garageViewMode=b.dataset.gview;renderGarageTab();}));

/* Duplicate-sample guard on + Sample Sheet */
$("gar-btn-sample").addEventListener("click",()=>{
  const existing=teamLogs.find(l=>l.isSample);
  if(existing){
    openViewSetupSheet(existing.id);
    showToast("Sample sheet already loaded — delete it to add fresh!");
    return;
  }
  const sample={id:"log_sample_"+Date.now(),updatedAt:Date.now(),isSample:true,track:"Kokomo Speedway",date:"2027-07-24",event:"40th Indiana Sprint Week — Night 3 (SAMPLE)",car:"#14 DRC / Claxton 410",class:"410 Non-Wing",session:"Feature",cond:"Slick / Dry",temp:"82°F, calm",gear:"5.83",fuel:".135 pill / 110 main",aero:"Non-Wing",wb:'86" / bottom cage hole',lfBar:".975",rfBar:".975",lrBar:"1.000",rrBar:"1.025",lfShock:"4/2",rfShock:"5/3",lrShock:"3/5",rrShock:"4/4",lfHeight:"3.5",rfHeight:"3.5",lrHeight:"4.0",rrHeight:"4.5",lfPsi:"8.5",rfPsi:"9.5",lrPsi:"7.5",rrPsi:"9.0",lfOffset:'3"',rfOffset:'4"',lrOffset:'4"',rrOffset:'6"',tire:"Hoosier H15 / RD12",rrCirc:"105.0",lrCirc:"94.5",stagger:"10.5",fStagger:"1.5",totalWt:"1398",leftPct:"53.1",rearPct:"54.4",crossPct:"51.2",pill:"18",qualPos:"5",qualTime:"12.642",heat:"3 → 1",start:"6",finish:"2",bestLap:"12.488",laps:"30",feel:"Neutral / Fast",changes:"+0.025 RR bar & moved RR in 0.5\" after heat",notes:"SAMPLE ENTRY — Delete anytime. Car rolled the cushion cleanly on exit; try 10.75\" stagger if track stays slicker."};
  teamLogs.unshift(sample);saveTeamLogs();renderGarageTab();if(currentTab==="tracks")renderTracksTab();
  showToast("Added sample 410 setup (marked SAMPLE)!");
});

$("m-garage").addEventListener("click",()=>{closeSheet("menu-sheet");switchTab("garage");});

/* Race-day forecast prefill (falls back to current weather if event date outside 16-day window) */
$("ds-log-setup-btn").addEventListener("click",()=>{
  const ev=activeDetailEvent;const wx=getWxData(activeDetailTrack);let wxStr="";
  if(wx&&wx.daily&&ev&&ev.startIso){
    const di=wx.daily.time.indexOf(ev.startIso);
    if(di>=0){
      const hi=Math.round(wx.daily.temperature_2m_max[di]),lo=Math.round(wx.daily.temperature_2m_min[di]),rn=wx.daily.precipitation_probability_max[di]??0;
      wxStr=`Forecast: ${hi}°/${lo}°F, ${rn}% rain`;
    }
  }
  if(!wxStr&&wx&&wx.current){wxStr=`${Math.round(wx.current.temperature_2m)}°F, wind ${Math.round(wx.current.wind_speed_10m)} mph`;}
  const sample=ev?RACES[ev.indices[0]]:RACES.find(r=>r[3]===activeDetailTrack);
  openSetupSheet({track:activeDetailTrack,date:ev?ev.startIso:getTodayISO(),event:ev?ev.title:"",class:sample?mapRaceDiscToGarageClass(sample[7],sample[6]):garageDefaults.carClass,temp:wxStr},"new");
});

$("ds-garage-list").addEventListener("click",(e)=>{
  const del=e.target.closest("[data-ds-del-log]");if(del){e.stopPropagation();deleteSetupLogWithUndo(del.dataset.dsDelLog);return;}
  const dup=e.target.closest("[data-ds-dup-log]");if(dup){e.stopPropagation();const it=teamLogs.find(l=>l.id===dup.dataset.dsDupLog);if(it)openSetupSheet(it,"dup");return;}
  const vw=e.target.closest("[data-ds-view-log]");if(vw)openViewSetupSheet(vw.dataset.dsViewLog);
});

/* Photo upload / lightbox / delete inside Edit & View sheets */
$("sf-photo-input").addEventListener("change",async(e)=>{
  const files=[...(e.target.files||[])];if(!files.length)return;
  const curId=$("sf-id").value.trim();
  for(const f of files.slice(0,6)){
    try{
      const dataUrl=await compressImageFile(f);
      const rec={id:"ph_"+Date.now()+"_"+Math.random().toString(36).slice(2,6),logId:curId,dataUrl,createdAt:Date.now()};
      if(curId){await idbPutPhoto(rec);}else{__pendingPhotos.push(rec);}
    }catch(err){showToast("Could not attach one photo");}
  }
  await renderEditPhotoStrip(curId);
  e.target.value="";
  showToast("Photo(s) attached offline!");
});
$("sf-photo-strip").addEventListener("click",async(e)=>{
  const dl=e.target.closest("[data-del-photo]");
  if(dl){
    const pid=dl.dataset.delPhoto;
    if(dl.dataset.persisted==="1")await idbDeletePhoto(pid);
    else __pendingPhotos=__pendingPhotos.filter(p=>p.id!==pid);
    await renderEditPhotoStrip($("sf-id").value.trim());return;
  }
  const im=e.target.closest("[data-lb-src]");if(im)openPhotoLightbox(im.dataset.lbSrc);
});
$("vs-body").addEventListener("click",(e)=>{const im=e.target.closest("[data-lb-src]");if(im)openPhotoLightbox(im.dataset.lbSrc);});

/* Read-only Pit Sheet View action buttons */
$("vs-edit-btn").addEventListener("click",()=>{const it=teamLogs.find(l=>l.id===activeViewLogId);if(it){closeSheet("view-setup-sheet");openSetupSheet(it,"edit");}});
$("vs-dup-btn").addEventListener("click",()=>{const it=teamLogs.find(l=>l.id===activeViewLogId);if(it){closeSheet("view-setup-sheet");openSetupSheet(it,"dup");}});
$("vs-print-btn").addEventListener("click",()=>window.print());
$("vs-del-btn").addEventListener("click",()=>{if(activeViewLogId)deleteSetupLogWithUndo(activeViewLogId);});
$("vs-share-btn").addEventListener("click",()=>{const it=teamLogs.find(l=>l.id===activeViewLogId);if(!it)return;const txt=formatSetupSummaryText(it);trackEvent("/event/share-setup",it.track,{gaEvent:"share_setup",track_name:it.track});if(navigator.share)navigator.share({title:`${it.track} Setup (${it.date})`,text:txt}).catch(()=>{});else copyTextSafe(txt,"Setup sheet copied — ready to text/paste!");});
$("vs-png-btn").addEventListener("click",()=>{if(!activeViewLogId)return;if(typeof syncCardBrandInputs==="function")syncCardBrandInputs();renderSetupSheetCanvas(activeViewLogId,__setupCardTheme);openSheet("setup-card-sheet");});
$("sc-theme-dark").addEventListener("click",()=>{__setupCardTheme="dark";$("sc-theme-dark").classList.add("active");$("sc-theme-print").classList.remove("active");renderSetupSheetCanvas(activeViewLogId,"dark");});
$("sc-theme-print").addEventListener("click",()=>{__setupCardTheme="print";$("sc-theme-print").classList.add("active");$("sc-theme-dark").classList.remove("active");renderSetupSheetCanvas(activeViewLogId,"print");});
$("sc-share-btn").addEventListener("click",async()=>{if(!__lastSetupCardUrl)return;try{const blob=await(await fetch(__lastSetupCardUrl)).blob();const file=new File([blob],__lastSetupCardFile,{type:"image/png"});if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:"Team Garage Setup Sheet"});return;}}catch(err){if(err&&err.name==="AbortError")return;}copyTextSafe("Setup PNG ready — tap Download PNG to save/share!","Download PNG to share!");});

/* Save Setup Form (binds any pending photos to new log ID!) */
$("setup-form").addEventListener("submit",async(e)=>{
  e.preventDefault();
  const track=$("sf-track").value.trim();if(!track){showToast("Enter a track name");$("sf-track").focus();return;}
  const existingId=$("sf-id").value.trim();
  const logId=existingId||("log_"+Date.now()+"_"+Math.random().toString(36).slice(2,6));
  const entry={id:logId,updatedAt:Date.now()};
  SF_FIELDS.forEach(f=>{const el=$(`sf-${f}`);entry[f]=el?String(el.value||"").trim():"";});
  entry.track=track;
  if(existingId){
    const idx=teamLogs.findIndex(l=>l.id===existingId);
    if(idx>=0){entry.isSample=false;teamLogs[idx]=entry;}else teamLogs.unshift(entry);
  }else{teamLogs.unshift(entry);}
  if(__pendingPhotos.length){
    for(const p of __pendingPhotos){try{await idbPutPhoto({...p,logId});}catch(err){}}
    __pendingPhotos=[];
  }
  let wearUpdated=0;
  if(!existingId&&$("sf-parts-list")){
    $("sf-parts-list").querySelectorAll("input[data-wear-id]:checked").forEach(cb=>{
      const pid=cb.dataset.wearId;const pt=garageParts.find(x=>x.id===pid);if(!pt)return;
      const stEl=$("sf-parts-list").querySelector(`input[data-wear-step="${pid}"]`);
      const step=Math.max(1,parseInt((stEl&&stEl.value)||"1",10)||1);
      pt.used=(Number(pt.used)||0)+step;wearUpdated++;
    });
    if(wearUpdated)saveGarageParts();
  }
  garageDefaults={...garageDefaults,carLabel:entry.car||garageDefaults.carLabel,carClass:entry.class||garageDefaults.carClass};
  saveGarageDefaults();saveTeamLogs();
  trackEvent("/event/log-setup",track,{gaEvent:"log_setup",track_name:track,car_class:entry.class||"",action:existingId?"edit":"create"});
  closeSheet("setup-sheet");updateGarageBadge();if(typeof checkInstallNudge==="function")checkInstallNudge();
  if(currentTab==="garage")renderGarageTab();
  if(currentTab==="tracks")renderTracksTab();
  if($("detail-sheet").classList.contains("open")&&activeDetailTrack===track)renderDetailGarageSection(track);
  showToast(existingId?"Setup & result updated!":`Saved setup for ${track}${wearUpdated?` (+${wearUpdated} part${wearUpdated>1?"s":""} updated)`:""}!`);
});

["gq","g-track","g-car","g-class","g-cond","g-sort"].forEach(id=>{$(id).addEventListener("input",()=>{garagePageLimit=60;renderGarageTab();});$(id).addEventListener("change",()=>{garagePageLimit=60;renderGarageTab();});});
if($("gar-btn-more"))$("gar-btn-more").addEventListener("click",()=>{garagePageLimit+=60;renderGarageTab();});
if($("gar-btn-all"))$("gar-btn-all").addEventListener("click",()=>{garagePageLimit=99999;renderGarageTab();});
$("gar-btn-reset").addEventListener("click",()=>{$("gq").value="";$("g-track").value="";$("g-car").value="";$("g-class").value="";$("g-cond").value="";$("g-sort").value="newest";renderGarageTab();});
$("gar-btn-compare").addEventListener("click",openCompareSheet);
$("gar-btn-cmp-clear").addEventListener("click",()=>{compareIds=[];renderGarageTab();});
$("garage-grid").addEventListener("change",(e)=>{
  const chk=e.target.closest("[data-cmp-id]");if(!chk)return;
  const id=chk.dataset.cmpId;
  if(chk.checked){if(compareIds.length>=2){chk.checked=false;showToast("Max 2 setups — uncheck one first");return;}if(!compareIds.includes(id))compareIds.push(id);}
  else{compareIds=compareIds.filter(x=>x!==id);}
  renderGarageTab();
});
$("garage-grid").addEventListener("click",(e)=>{
  const ft=e.target.closest("[data-filter-track]");if(ft){$("g-track").value=ft.dataset.filterTrack;garageViewMode="cards";renderGarageTab();return;}
  const del=e.target.closest("[data-log-del]");if(del){deleteSetupLogWithUndo(del.dataset.logDel);return;}
  const sh=e.target.closest("[data-log-share]");if(sh){const it=teamLogs.find(l=>l.id===sh.dataset.logShare);if(!it)return;const txt=formatSetupSummaryText(it);trackEvent("/event/share-setup",it.track,{gaEvent:"share_setup",track_name:it.track});if(navigator.share)navigator.share({title:`${it.track} Setup (${it.date})`,text:txt}).catch(()=>{});else copyTextSafe(txt,"Setup sheet copied — ready to text/paste!");return;}
  const dup=e.target.closest("[data-log-dup]");if(dup){const it=teamLogs.find(l=>l.id===dup.dataset.logDup);if(it)openSetupSheet(it,"dup");return;}
  const ed=e.target.closest("[data-log-edit]");if(ed){const it=teamLogs.find(l=>l.id===ed.dataset.logEdit);if(it)openSetupSheet(it,"edit");return;}
  const vw=e.target.closest("[data-log-view]");if(vw)openViewSetupSheet(vw.dataset.logView);
});
$("garage-grid").addEventListener("keydown",(e)=>{
  if((e.key==="Enter"||e.key===" ")&&e.target.matches("[data-log-view]")){e.preventDefault();openViewSetupSheet(e.target.dataset.logView);}
});

if($("h-tool-calc"))$("h-tool-calc").addEventListener("click",()=>{calcQC();calcSpr();calcWt();calcStag();openSheet("calc-sheet");});
if($("h-tool-parts"))$("h-tool-parts").addEventListener("click",()=>{renderPartsList();openSheet("parts-sheet");});
if($("h-tool-profiles"))$("h-tool-profiles").addEventListener("click",()=>{renderProfilesList();openSheet("profiles-sheet");});

/* Boot the entire app once BOTH app.js and garage.js are loaded! */
boot();
