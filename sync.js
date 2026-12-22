/* GP & RIO — account-scoped cloud sync. No service-role key in browser. */
(function(){
"use strict";
const CFG="gp_rio_sync_config_v1", META="gp_rio_sync_meta_v1", BACKUP="gp_rio_sync_pre_pull_v1";
let client=null, uid=null, meta=null, busy=false, conflict=false, timer=null;
const projectDefaults={url:"https://xbwtofrknbshbxyrezae.supabase.co",key:"sb_publishable_OVonEYg9VqNH0SZ8y6uT7Q_ObcNzMXl"};
let cfg=Object.assign({},projectDefaults,read(CFG)||{}), msg="Chưa đăng nhập đồng bộ";
const localAtBoot=read(STORAGE_KEY);
const hasLocalBusiness=d=>validData(d)&&["products","customers","invoices","imports","collections","expenses"].some(k=>d[k].length>0);
let firstRun=!hasLocalBusiness(localAtBoot);
let firstGate=document.getElementById("gp-first-run");
function read(k){try{return JSON.parse(localStorage.getItem(k)||"null");}catch(e){return null;}}
function put(k,v){localStorage.setItem(k,JSON.stringify(v));}
function snapshot(){return JSON.stringify(state.db);}
function status(t){msg=t;for(const id of ["gp-sync-status","gp-first-status","gp-cloud-indicator"]){let el=document.getElementById(id);if(el)el.textContent=t;}let b=document.getElementById("gp-review-btn");if(b)b.classList.toggle("hidden",!reviewPlan);}
function draw(){status(msg);}
function validData(d){return d&&d.company&&["products","customers","invoices","imports","collections","expenses"].every(k=>Array.isArray(d[k]));}
function keyValid(k){if(k.startsWith("sb_publishable_"))return true;try{let p=k.split(".")[1];return JSON.parse(atob(p.replace(/-/g,"+").replace(/_/g,"/"))).role==="anon";}catch(e){return false;}}
function connect(){
 if(!cfg.url||!cfg.key)return false;
 if(!window.supabase){status("Không tải được thư viện đồng bộ. Kiểm tra mạng.");return false;}
 client=window.supabase.createClient(cfg.url,cfg.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 return true;
}
function accountMeta(){let m=read(META);return m&&m.uid===uid&&m.url===cfg.url?m:null;}
function remember(revision,base){let m={uid,url:cfg.url,revision:Number(revision),base};put(META,m);meta=m;}

const MERGE_GROUPS=["products","customers","invoices","imports","collections","expenses"];
const MERGE_NAMES={products:"Sản phẩm",customers:"Khách hàng",invoices:"Hóa đơn",imports:"Nhập kho",collections:"Phiếu thu",expenses:"Chi phí",company:"Công ty"};
const MERGE_ARCHIVE="gp_rio_merge_archive_v1";
function canonical(v){
 if(v===undefined)return "undefined";
 if(v===null||typeof v!=="object")return JSON.stringify(v);
 if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";
 return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
}
function equal(a,b){return canonical(a)===canonical(b);}
function records(arr){
 const map=new Map();
 for(const x of arr){if(!x||typeof x.id!=="string"||!x.id||map.has(x.id))throw Error("Có mã dữ liệu trùng hoặc không hợp lệ. Hãy sao lưu JSON và kiểm tra trước khi đồng bộ.");map.set(x.id,x);}
 return map;
}
function clone(v){return v===undefined?undefined:JSON.parse(JSON.stringify(v));}
function orphanKeys(d){
 const keys={};for(const k of ["customers","products","invoices"])keys[k]=new Set(d[k].map(x=>x.id));
 const bad=new Set(),test=(group,id,field,target,key)=>{if(key&&!keys[target].has(key))bad.add(JSON.stringify([group,id,field,target,key]));};
 for(const x of d.invoices){test("invoices",x.id,"customerId","customers",x.customerId);for(const i of x.items||[])test("invoices",x.id,"spId","products",i.spId);}
 for(const x of d.imports)test("imports",x.id,"spId","products",x.spId);
 for(const x of d.collections){test("collections",x.id,"invoiceId","invoices",x.invoiceId);test("collections",x.id,"customerId","customers",x.customerId);}
 return bad;
}
function paymentState(d){
 const out=new Map();for(const x of d.invoices)out.set(x.id,{direct:Number(x.paidDirect)||0,entries:[]});
 for(const x of d.collections){if(!out.has(x.invoiceId))out.set(x.invoiceId,{direct:0,entries:[]});out.get(x.invoiceId).entries.push({id:x.id,amount:Number(x.amount)||0});}
 for(const x of out.values())x.entries.sort((a,b)=>a.id.localeCompare(b.id));return out;
}
function mergeDB(base,local,remote,choices={}){
 if(!validData(base)||!validData(local)||!validData(remote))throw Error("Bản dữ liệu không đúng cấu trúc.");
 const result=clone(remote), clashes=[], warnings=[];
 function pick(group,id,b,l,r){
  if(equal(l,r))return clone(l);if(equal(l,b))return clone(r);if(equal(r,b))return clone(l);
  const key=JSON.stringify([group,id]);
  if(choices[key]==="local")return clone(l);
  if(choices[key]==="remote")return clone(r);
  clashes.push({key,group,id,base:b,local:l,remote:r});return clone(r);
 }
 for(const group of MERGE_GROUPS){
  const b=records(base[group]),l=records(local[group]),r=records(remote[group]);
  const ids=new Set([...r.keys(),...l.keys(),...b.keys()]);
  result[group]=[];for(const id of ids){let v=pick(group,id,b.get(id),l.get(id),r.get(id));if(v!==undefined)result[group].push(v);}
 }
 const keys=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)]);
 for(const k of keys){if(MERGE_GROUPS.includes(k))continue;const v=pick(k,k,base[k],local[k],remote[k]);if(v===undefined)delete result[k];else result[k]=v;}
 if(!clashes.length){
  const known=new Set([...orphanKeys(base),...orphanKeys(local),...orphanKeys(remote)]);
  for(const k of orphanKeys(result))if(!known.has(k)){let z=JSON.parse(k);warnings.push("Mã "+z[1]+" đang tham chiếu tới "+z[4]+" đã bị xóa trên thiết bị khác.");}
  const bp=paymentState(base),lp=paymentState(local),rp=paymentState(remote),mp=paymentState(result);
  for(const id of new Set([...bp.keys(),...lp.keys(),...rp.keys()])){
   const b=bp.get(id),l=lp.get(id),r=rp.get(id),m=mp.get(id);
   if(!equal(l,b)&&!equal(r,b)&&!equal(l,r)&&!equal(m,l)&&!equal(m,r))warnings.push("Hai thiết bị cùng thay đổi thanh toán của "+id+". Kiểm tra phiếu thu trùng trước khi gộp.");
  }
 }
 return {data:result,clashes,warnings};
}
let reviewPlan=null;
function keepReview(base,local,r,m){
 reviewPlan={base:clone(base),local:clone(local),remote:clone(r.payload),revision:Number(r.revision),clashes:m.clashes,warnings:m.warnings};
 try{put(MERGE_ARCHIVE,{savedAt:new Date().toISOString(),...reviewPlan});}catch(e){console.warn("Merge archive",e);}
 status("Cần đối chiếu "+(m.clashes.length+m.warnings.length)+" thay đổi — bản trên máy và cloud vẫn được giữ.");
}
function rebase(r,merged,local){
 const old=state.db,oldMeta=meta,oldRaw=localStorage.getItem(STORAGE_KEY),oldMetaRaw=localStorage.getItem(META);
 // Preserve the pre-merge local snapshot before writing the merged result.
 put(MERGE_ARCHIVE,{savedAt:new Date().toISOString(),revision:Number(r.revision),base:JSON.parse(meta.base),local,remote:r.payload});
 try{state.db=merged;localStorage.setItem(STORAGE_KEY,snapshot());remember(r.revision,JSON.stringify(r.payload));}
 catch(e){state.db=old;meta=oldMeta;try{if(oldRaw===null)localStorage.removeItem(STORAGE_KEY);else localStorage.setItem(STORAGE_KEY,oldRaw);if(oldMetaRaw===null)localStorage.removeItem(META);else localStorage.setItem(META,oldMetaRaw);}catch(_){}throw e;}
 reviewPlan=null;conflict=false;render();
}
function exportReview(){
 const a=reviewPlan||read(MERGE_ARCHIVE);if(!a)return toast("Chưa có bản đối chiếu.","warn");
 downloadBlob(JSON.stringify(a,null,2),"GP_RIO_Doi_Chieu_"+todayStr()+".json","application/json;charset=utf-8");
}
function openReview(){
 if(!reviewPlan){toast("Không có xung đột đang chờ. Bấm Đồng bộ ngay để kiểm tra.","warn");return;}
 const plan=reviewPlan;
 const fmt=v=>v===undefined?"(Đã xóa / chưa có)":JSON.stringify(v,null,2);
 let body='<p class="mb-3">Các bản khác nhau vẫn được giữ. Chọn bản đúng cho từng mục; các thay đổi độc lập sẽ được gộp tự động. Nếu chưa chắc, tải bản đối chiếu và kiểm tra trước.</p>';
 if(plan.warnings.length)body+='<div class="card mb-3 text-amber">'+plan.warnings.map(x=>'<p>'+esc(x)+'</p>').join("")+'<p>Đóng cửa sổ, kiểm tra và sửa dữ liệu liên quan trên máy này rồi đồng bộ lại.</p></div>';
 body+=plan.clashes.map((c,i)=>'<div class="card mb-3"><b>'+esc((MERGE_NAMES[c.group]||c.group)+" — "+c.id)+'</b><div class="grid-2 mt-2"><div><label>Trên máy này</label><pre class="sync-compare">'+esc(fmt(c.local))+'</pre></div><div><label>Trên cloud</label><pre class="sync-compare">'+esc(fmt(c.remote))+'</pre></div></div><select id="gp-choice-'+i+'" class="select mt-2"><option value="">Chọn bản chính xác</option><option value="local">Giữ bản máy này</option><option value="remote">Giữ bản cloud</option></select></div>').join("");
 openModal("Đối chiếu dữ liệu đồng bộ",body,'<button class="btn" onclick="gpSync.exportReview()">Tải bản đối chiếu JSON</button><button class="btn" onclick="closeModal()">Đóng</button>'+(plan.clashes.length&&!plan.warnings.length?'<button class="btn btn-primary" onclick="gpSync.resolveReview()">Áp dụng lựa chọn</button>':''),"modal-lg");
}
async function resolveReview(){
 if(busy||!reviewPlan||!meta||!uid)return;
 const p=reviewPlan,choices={};
 for(let i=0;i<p.clashes.length;i++){const val=document.getElementById("gp-choice-"+i)?.value;if(!val)return toast("Hãy chọn bản đúng cho từng mục.","warn");choices[p.clashes[i].key]=val;}
 if(!confirm("Áp dụng các lựa chọn này? Bản đối chiếu trước khi gộp vẫn được lưu trên máy."))return;
 busy=true;
 try{
  const r=await row();
  if(!r||Number(r.revision)!==p.revision||!equal(state.db,p.local)||!equal(JSON.parse(meta.base),p.base)){closeModal();reviewPlan=null;status("Dữ liệu đã thay đổi. Đang kiểm tra lại…");return;}
  const merged=mergeDB(p.base,p.local,r.payload,choices);
  if(merged.clashes.length||merged.warnings.length){keepReview(p.base,p.local,r,merged);closeModal();toast("Còn thay đổi cần kiểm tra; chưa ghi lên cloud.","warn");return;}
  closeModal();rebase(r,merged.data,p.local);status("Đã đối chiếu — đang đồng bộ");
 }catch(e){fail(e);}finally{busy=false;setTimeout(()=>tick(false),0);}
}

function dirty(){return meta&&!equal(state.db,JSON.parse(meta.base));}
function showFirstGate(){if(firstGate)firstGate.classList.toggle("hidden",!firstRun);}
function finishFirstGate(){firstRun=false;showFirstGate();}
async function restoreFirstData(){if(!firstRun||!client||!uid)return false;status("Đang tải dữ liệu đã lưu trên cloud…");let r=await row();if(!r)throw Error("Chưa có bản dữ liệu cloud. Liên hệ quản trị viên, không tạo dữ liệu trống.");pull(r);finishFirstGate();return true;}
async function row(){let r=await client.from("gp_rio_sync").select("revision,payload").eq("user_id",uid).maybeSingle();if(r.error)throw r.error;return r.data;}
function fail(e){status("Đồng bộ lỗi: "+(e.message||String(e))+" — dữ liệu máy vẫn được giữ.");}
function block(){conflict=true;status("Không tìm thấy bản cloud. Dữ liệu máy vẫn được giữ, không tự ghi đè.");}
function pull(r){
 reviewPlan=null;
 if(!validData(r.payload))throw Error("Dữ liệu cloud không đúng cấu trúc");
 if(hasLocalBusiness(state.db))put(BACKUP,state.db);
 let old=state.db;state.db=r.payload;
 try{localStorage.setItem(STORAGE_KEY,snapshot());remember(r.revision,snapshot());}catch(e){state.db=old;try{localStorage.setItem(STORAGE_KEY,JSON.stringify(old));}catch(_){}throw e;}
 conflict=false;render();status("Đã đồng bộ • phiên bản "+meta.revision);
}
function isEditing(){return !!document.querySelector("#modal-root .modal")||state.tab==="settings"||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||"");}
async function tick(manual){
 if(!client||!uid||busy)return;
 if(firstRun){busy=true;try{await restoreFirstData();}catch(e){fail(e);}finally{busy=false;}return;}
 if(!meta)return;
 busy=true;
 try{
  for(let attempt=0;attempt<4;attempt++){
   let r=await row();if(!r){block();return;}
   if(!validData(r.payload))throw Error("Bản cloud không hợp lệ.");
   if(Number(r.revision)!==meta.revision){
    if(!dirty()){
     if(!document.querySelector("#modal-root .modal")&&(manual||!isEditing())){reviewPlan=null;pull(r);}else status("Có bản mới trên cloud — sẽ cập nhật sau khi thoát chỉnh sửa");
     return;
    }
    const base=JSON.parse(meta.base),local=clone(state.db),merged=mergeDB(base,local,r.payload);
    if(merged.clashes.length||merged.warnings.length){keepReview(base,local,r,merged);return;}
    if(document.querySelector("#modal-root .modal")||(!manual&&isEditing())){status("Có thay đổi từ máy khác — sẽ tự ghép khi thoát chỉnh sửa");return;}
    rebase(r,merged.data,local);status("Đã tự ghép thay đổi từ các thiết bị.");
   }
   if(!dirty()){reviewPlan=null;conflict=false;status("Đã đồng bộ • phiên bản "+meta.revision);return;}
   const sent=snapshot();
   for(const group of MERGE_GROUPS)records(JSON.parse(sent)[group]);
   const res=await client.from("gp_rio_sync").update({payload:JSON.parse(sent),revision:meta.revision+1,updated_at:new Date().toISOString()}).eq("user_id",uid).eq("revision",meta.revision).select("revision").maybeSingle();
   if(res.error)throw res.error;
   if(!res.data)continue;
   remember(res.data.revision,sent);reviewPlan=null;conflict=false;
   status(dirty()?"Có thay đổi chờ đồng bộ":"Đã đồng bộ • phiên bản "+meta.revision);
   return;
  }
  status("Máy khác đang lưu — tự thử lại trong lần đồng bộ tiếp theo.");
 }catch(e){fail(e);}finally{busy=false;}
}
async function restoreSession(){
 showFirstGate();
 if(!connect())return;
 try{let r=await client.auth.getSession();if(r.error)throw r.error;uid=r.data.session?.user?.id||null;if(uid&&uid!=="04b30c6c-2b43-40f3-95fb-79a37da2aa6b"){uid=null;meta=null;await client.auth.signOut({scope:"local"});location.replace("./viewer.html");return;}meta=firstRun?null:accountMeta();status(uid?(firstRun?"Đang khôi phục dữ liệu…":meta?"Đang kiểm tra dữ liệu cloud":"Đã đăng nhập — chọn tải dữ liệu cloud sau khi sao lưu bản trên máy"):"Chưa đăng nhập");if(uid&&(firstRun||meta))tick(false);}catch(e){fail(e);}
}
function open(){
 let body='<p class="text-muted mb-3">Dùng cùng dự án Supabase và cùng tài khoản trên hai thiết bị. Không nhập secret key hoặc service_role key.</p>'+
 '<div class="form-grid"><div class="field col-span-2"><label>Project URL</label><input id="gs-url" class="input" placeholder="https://...supabase.co" value="'+esc(cfg.url||"")+'"></div>'+
 '<div class="field col-span-2"><label>Publishable key (hoặc anon key)</label><input id="gs-key" class="input" value="'+esc(cfg.key||"")+'"></div>'+
 '<div class="field"><label>Email</label><input id="gs-email" class="input" type="email" autocomplete="username"></div>'+
 '<div class="field"><label>Mật khẩu</label><input id="gs-pass" class="input" type="password" autocomplete="current-password"></div></div>'+
 '<p class="mt-3 text-muted">Máy tính có dữ liệu đầy đủ: tải bản sao lưu JSON rồi chọn tạo bản cloud đầu tiên. iPhone: đăng nhập và chọn tải dữ liệu cloud.</p>'+
 '<div class="flex flex-wrap gap-2 mt-3"><button class="btn btn-primary" onclick="gpSync.login()">Đăng nhập</button><button class="btn" onclick="gpSync.initCloud()">Tạo bản cloud đầu tiên</button><button class="btn" onclick="gpSync.loadCloud()">Tải bản cloud về máy</button><button class="btn" onclick="gpSync.logout()">Đăng xuất</button></div>';
 openModal("Đồng bộ máy tính & iPhone",body,'<button class="btn" onclick="closeModal()">Đóng</button>',"modal-lg");
}
async function login(fromFirst){
 if(busy)return;
 let url=fromFirst?projectDefaults.url:document.getElementById("gs-url").value.trim().replace(/\/+$/,""),key=fromFirst?projectDefaults.key:document.getElementById("gs-key").value.trim(),email=document.getElementById(fromFirst?"gp-first-email":"gs-email").value.trim(),password=document.getElementById(fromFirst?"gp-first-pass":"gs-pass").value;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||!keyValid(key)||!email||!password)return toast("Kiểm tra URL, publishable key, email và mật khẩu.","err");
 busy=true;
 try{
   let next={url,key};
   if(!window.supabase)throw Error("Không tải được thư viện Supabase");
   let candidate=(client&&cfg.url===url&&cfg.key===key)?client:window.supabase.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
   let r=await candidate.auth.signInWithPassword({email,password});if(r.error)throw r.error;
   if(r.data.user.id!=="04b30c6c-2b43-40f3-95fb-79a37da2aa6b"){await candidate.auth.signOut({scope:"local"});location.replace("./viewer.html");return;}
   cfg=next;put(CFG,cfg);client=candidate;uid=r.data.user.id;meta=firstRun?null:accountMeta();conflict=false;
   document.getElementById(fromFirst?"gp-first-pass":"gs-pass").value="";
   if(firstRun){await restoreFirstData();closeModal();toast("Đã đăng nhập và tải dữ liệu thành công");}
   else {status(meta?"Đã đăng nhập — kiểm tra đồng bộ":"Đã đăng nhập — chọn tải dữ liệu cloud sau khi sao lưu");toast("Đăng nhập thành công");}
 }catch(e){fail(e);toast(msg,"err");}finally{busy=false;}
}
async function initCloud(){
 if(firstRun)return toast("Thiết bị mới phải tải dữ liệu cloud, không tạo bản trống.","warn");
 if(!uid||busy)return toast("Cần đăng nhập trước.","warn");
 if(!confirm("Tạo bản cloud từ dữ liệu hiện tại trên máy này? Chỉ thực hiện trên máy có dữ liệu đầy đủ."))return;
 busy=true;try{
 let existing=await row();if(existing){toast("Đã có dữ liệu cloud. Không ghi đè; chọn tải bản cloud.","warn");return;}
 let sent=snapshot();let r=await client.from("gp_rio_sync").insert({user_id:uid,revision:1,payload:JSON.parse(sent)}).select("revision").single();
 if(r.error)throw r.error;remember(r.data.revision,sent);conflict=false;closeModal();status("Đã tạo dữ liệu cloud • phiên bản 1");toast("Đã tạo bản cloud");
 }catch(e){fail(e);toast(msg,"err");}finally{busy=false;}
}
async function loadCloud(){
 if(!uid||busy)return toast("Cần đăng nhập trước.","warn");
 if(meta&&dirty()){toast("Có thay đổi chưa đồng bộ. Hãy dùng Đồng bộ ngay / Đối chiếu để tránh mất dữ liệu.","warn");return;}
 if(!confirm("Tải bản cloud về máy? Hãy sao lưu JSON nếu dữ liệu máy này chưa từng đồng bộ."))return;
 busy=true;try{let before=snapshot(),r=await row();if(!r)throw Error("Chưa có bản cloud");if(snapshot()!==before)throw Error("Dữ liệu máy vừa thay đổi; thử lại");closeModal();pull(r);finishFirstGate();toast("Đã tải dữ liệu cloud");}catch(e){fail(e);toast(msg,"err");}finally{busy=false;}
}
async function logout(){
 if(!client||busy)return;
 if(!confirm("Đăng xuất đồng bộ? Dữ liệu trên máy vẫn được giữ."))return;
 busy=true;try{let r=await client.auth.signOut({scope:"local"});if(r.error)throw r.error;uid=null;meta=null;reviewPlan=null;conflict=false;status("Đã đăng xuất — dữ liệu lưu trên máy");closeModal();}catch(e){fail(e);}finally{busy=false;}
}
async function originalSeed(){if(!client||uid!=="04b30c6c-2b43-40f3-95fb-79a37da2aa6b")throw Error("Cần đăng nhập tài khoản Admin");let r=await client.from("gp_rio_original_seed").select("payload").eq("id",1).single();if(r.error)throw r.error;if(!validData(r.data.payload))throw Error("Dữ liệu gốc không hợp lệ");return r.data.payload;}
window.gpSync={open,login,initCloud,loadCloud,logout,originalSeed,now:()=>tick(true),review:openReview,resolveReview,exportReview};
const previousSave=saveDB;saveDB=function(){if(firstRun){toast("Hãy đăng nhập và tải dữ liệu cloud trước.","warn");return;}previousSave();if(meta&&uid){status("Có thay đổi chờ đồng bộ");clearTimeout(timer);timer=setTimeout(()=>tick(false),800);}};
const previousRender=render;render=function(){previousRender();draw();};
setInterval(()=>{if(!document.hidden)tick(false);},15000);
window.addEventListener("online",()=>tick(false));
window.addEventListener("focus",()=>tick(false));
document.addEventListener("visibilitychange",()=>{if(!document.hidden)tick(false);});
const firstForm=document.getElementById("gp-first-form");
if(firstForm)firstForm.addEventListener("submit",async function(ev){ev.preventDefault();let b=document.getElementById("gp-first-submit");b.disabled=true;try{await login(true);}finally{b.disabled=false;}});
const firstRetry=document.getElementById("gp-first-retry");
if(firstRetry)firstRetry.onclick=()=>{if(uid)tick(true);else restoreSession();};
const firstRelogin=document.getElementById("gp-first-relogin");
if(firstRelogin)firstRelogin.onclick=async()=>{if(busy)return;try{if(client)await client.auth.signOut({scope:"local"});uid=null;meta=null;conflict=false;status("Nhập lại tài khoản Admin để kết nối.");}catch(e){fail(e);}};
restoreSession();
})();