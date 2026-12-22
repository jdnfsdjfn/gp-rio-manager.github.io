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
function status(t){msg=t;let el=document.getElementById("gp-sync-status");if(el)el.textContent=t;let first=document.getElementById("gp-first-status");if(first)first.textContent=t;}
function draw(){let el=document.getElementById("gp-sync-status");if(el)el.textContent=msg;}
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
function dirty(){return meta&&snapshot()!==meta.base;}
function showFirstGate(){if(firstGate)firstGate.classList.toggle("hidden",!firstRun);}
function finishFirstGate(){firstRun=false;showFirstGate();}
async function restoreFirstData(){if(!firstRun||!client||!uid)return false;status("Đang tải dữ liệu đã lưu trên cloud…");let r=await row();if(!r)throw Error("Chưa có bản dữ liệu cloud. Liên hệ quản trị viên, không tạo dữ liệu trống.");pull(r);finishFirstGate();return true;}
async function row(){let r=await client.from("gp_rio_sync").select("revision,payload").eq("user_id",uid).maybeSingle();if(r.error)throw r.error;return r.data;}
function fail(e){status("Đồng bộ lỗi: "+(e.message||String(e))+" — dữ liệu máy vẫn được giữ.");}
function block(){conflict=true;status("Có thay đổi trên máy khác. Sao lưu JSON trước khi chọn tải bản cloud.");}
function pull(r){
 if(!validData(r.payload))throw Error("Dữ liệu cloud không đúng cấu trúc");
 if(hasLocalBusiness(state.db))put(BACKUP,state.db);
 let old=state.db;state.db=r.payload;
 try{localStorage.setItem(STORAGE_KEY,snapshot());remember(r.revision,snapshot());}catch(e){state.db=old;try{localStorage.setItem(STORAGE_KEY,JSON.stringify(old));}catch(_){}throw e;}
 conflict=false;render();status("Đã đồng bộ • phiên bản "+meta.revision);
}
function isEditing(){return !!document.querySelector("#modal-root .modal")||state.tab==="settings"||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||"");}
async function tick(manual){
 if(!client||!uid||busy||conflict)return;
 if(firstRun){busy=true;try{await restoreFirstData();}catch(e){fail(e);}finally{busy=false;}return;}
 if(!meta)return;
 busy=true;
 try{
   let r=await row();
   if(!r){block();return;}
   if(Number(r.revision)!==meta.revision){
     if(dirty()){block();return;}
     if(manual||!isEditing())pull(r);else status("Có bản mới trên cloud — sẽ cập nhật khi thoát chỉnh sửa");
     return;
   }
   if(!dirty()){status("Đã đồng bộ • phiên bản "+meta.revision);return;}
   let sent=snapshot();
   let res=await client.from("gp_rio_sync").update({payload:JSON.parse(sent),revision:meta.revision+1,updated_at:new Date().toISOString()}).eq("user_id",uid).eq("revision",meta.revision).select("revision").maybeSingle();
   if(res.error)throw res.error;if(!res.data){block();return;}
   remember(res.data.revision,sent);status(dirty()?"Có thay đổi chờ đồng bộ":"Đã đồng bộ • phiên bản "+meta.revision);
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
 if(!confirm("Tải dữ liệu cloud và thay thế dữ liệu hiện tại trên máy? Hãy tải Backup JSON trước nếu có thay đổi chưa đồng bộ."))return;
 busy=true;try{let before=snapshot(),r=await row();if(!r)throw Error("Chưa có bản cloud");if(snapshot()!==before)throw Error("Dữ liệu máy vừa thay đổi; thử lại");closeModal();pull(r);finishFirstGate();toast("Đã tải dữ liệu cloud");}catch(e){fail(e);toast(msg,"err");}finally{busy=false;}
}
async function logout(){
 if(!client||busy)return;
 if(!confirm("Đăng xuất đồng bộ? Dữ liệu trên máy vẫn được giữ."))return;
 busy=true;try{let r=await client.auth.signOut({scope:"local"});if(r.error)throw r.error;uid=null;meta=null;conflict=false;status("Đã đăng xuất — dữ liệu lưu trên máy");closeModal();}catch(e){fail(e);}finally{busy=false;}
}
async function originalSeed(){if(!client||uid!=="04b30c6c-2b43-40f3-95fb-79a37da2aa6b")throw Error("Cần đăng nhập tài khoản Admin");let r=await client.from("gp_rio_original_seed").select("payload").eq("id",1).single();if(r.error)throw r.error;if(!validData(r.data.payload))throw Error("Dữ liệu gốc không hợp lệ");return r.data.payload;}
window.gpSync={open,login,initCloud,loadCloud,logout,originalSeed,now:()=>tick(true)};
const previousSave=saveDB;saveDB=function(){if(firstRun){toast("Hãy đăng nhập và tải dữ liệu cloud trước.","warn");return;}previousSave();if(meta&&uid&&!conflict){status("Có thay đổi chờ đồng bộ");clearTimeout(timer);timer=setTimeout(()=>tick(false),800);}};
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