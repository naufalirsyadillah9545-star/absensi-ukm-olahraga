// app.js - Sistem Absensi Sekolah (SPA)
import { openDB } from 'https://cdn.jsdelivr.net/npm/idb@8/+esm';

const DB_NAME = 'absensi-db';
const DB_VER = 2;
let db;

const STORES = ['users','classes','students','schedules','attendance','settings'];

async function initDB(){
  db = await openDB(DB_NAME, DB_VER, {
    upgrade(db){
      for(const s of STORES){
        if(!db.objectStoreNames.contains(s)){
          const st = db.createObjectStore(s, { keyPath: 'id', autoIncrement: true });
          if(s==='users') st.createIndex('username','username',{unique:true});
          if(s==='students') st.createIndex('classId','classId');
          if(s==='attendance'){ st.createIndex('studentId','studentId'); st.createIndex('date','date'); st.createIndex('classId','classId'); }
          if(s==='schedules') st.createIndex('classId','classId');
        }
      }
    }
  });
  await seed();
  await cleanupDemoStudents();
  await migrateRoles();
}

// guru -> pelatih, siswa -> anggota (data lama) + pelatih per cabor
async function migrateRoles(){
  const map={guru:'pelatih',siswa:'anggota'};
  const users=await db.getAll('users');
  for(const u of users){
    if(map[u.role]){ u.role=map[u.role]; await db.put('users',u); }
    // bersihkan nama demo di akun lama
    if(u.username==='siswa1' && u.name==='Andi Pratama'){ u.name='Anggota Satu'; await db.put('users',u); }
  }
  // pastikan tiap cabor punya akun pelatih sendiri
  const classes=await db.getAll('classes');
  const cur=await db.getAll('users');
  for(const c of classes){
    if(!cur.find(u=>u.role==='pelatih'&&u.classId===c.id)){
      const uname=c.name.toLowerCase();
      if(!cur.find(u=>u.username===uname)){
        await db.add('users',{username:uname,password:'pelatih123',name:'Pelatih '+c.name,role:'pelatih',classId:c.id,createdAt:Date.now()});
      }
    }
  }
  const me=JSON.parse(localStorage.getItem('absensi_user')||'null');
  if(me){
    let changed=false;
    if(map[me.role]){ me.role=map[me.role]; changed=true; }
    // sinkronkan classId pelatih dari DB (sesi lama tidak menyimpannya)
    const fresh=users.find(x=>x.id===me.id) || (await db.getAll('users')).find(x=>x.id===me.id);
    const freshClass = fresh ? (fresh.classId??null) : null;
    if((me.classId??null)!==freshClass){ me.classId=freshClass; changed=true; }
    if(changed){ localStorage.setItem('absensi_user',JSON.stringify(me)); state.user=me; }
  }
}

// cabor yang boleh dikelola user ini (null = semua / admin)
function myClassId(){ const u=state.user; return (u&&u.role==='pelatih'&&u.classId!=null)?u.classId:null; }
function inMyCabor(cid){ const m=myClassId(); return m==null||String(m)===String(cid); }
function isAdmin(){ return !!(state.user && state.user.role==='admin'); }

async function seed(){
  // hanya sekali di DB baru; DB lama tidak ditimpa
  if((await db.getAll('classes')).length) return;
  for(const s of STORES){ const rows=await db.getAll(s); for(const r of rows) await db.delete(s,r.id); }
  // admin
  await db.add('users',{username:'admin',password:'admin123',name:'Administrator',role:'admin',createdAt:Date.now()});
  await db.add('users',{username:'guru1',password:'guru123',name:'Budi Santoso',role:'pelatih',createdAt:Date.now()});
  await db.add('users',{username:'siswa1',password:'siswa123',name:'Anggota Satu',role:'anggota',createdAt:Date.now()});
  // cabors (sports)
  const sports = ['Archery','Badminton','Voli','Futsal','Basket','Rugby','Taekwondo'];
  const caborIds = [];
  for(const sp of sports){
    const id = await db.add('classes',{name:sp,grade:'Cabor',homeroom:'Pelatih '+sp,createdAt:Date.now()});
    caborIds.push(id);
  }
  // pelatih per cabor (satu akun untuk tiap cabor)
  for(let i=0;i<sports.length;i++){
    await db.add('users',{username:sports[i].toLowerCase(),password:'pelatih123',name:'Pelatih '+sports[i],role:'pelatih',classId:caborIds[i],createdAt:Date.now()});
  }
  // TANPA data atlet contoh — atlet diinput sendiri lewat menu Atlet
  // schedules
  for(const cid of caborIds){
    await db.add('schedules',{classId:cid,subject:'Latihan Rutin',day:'Senin',start:'16:00',end:'18:00',teacher:'Pelatih',createdAt:Date.now()});
  }
  // settings
  await db.put('settings',{id:1,key:'school',value:{name:'Universitas Muhammadiyah Cirebon',lat:-6.2,lng:106.8,radius:200},createdAt:Date.now()});
}

// hapus atlet contoh bawaan lama (nama+nim seed) beserta riwayat absensinya
const DEMO_STUDENT_NAMES=['Andi Pratama','Siti Nurhaliza','Rudi Hartono','Dewi Lestari','Eko Prasetyo','Fitri Handayani','Gilang Ramadhan','Hana Pertiwi','Joko Widodo','Kartika Sari','Lukman Hakim','Maya Indah'];
async function cleanupDemoStudents(){
  const studs=await db.getAll('students');
  const demo=studs.filter(s=>DEMO_STUDENT_NAMES.includes(s.name) && /^2024\d{3}$/.test(String(s.nim||s.nis||'')));
  if(!demo.length) return;
  const ids=new Set(demo.map(s=>s.id));
  for(const s of demo) await db.delete('students',s.id);
  const att=await db.getAll('attendance');
  for(const a of att){ if(ids.has(a.studentId)) await db.delete('attendance',a.id); }
}

// ---------- State ----------
const state = {
  user: JSON.parse(localStorage.getItem('absensi_user')||'null'),
  route: location.hash.replace('#','')||'dashboard',
  theme: localStorage.getItem('absensi_theme')||'light',
};

function setTheme(t){ state.theme=t; document.documentElement.setAttribute('data-theme',t); localStorage.setItem('absensi_theme',t); }

// ---------- Utils ----------
function toast(msg,type='info'){
  const c=document.getElementById('toast-container');
  const el=document.createElement('div');
  el.className='toast'; el.textContent=msg;
  if(type==='error') el.style.background='var(--danger)';
  if(type==='success') el.style.background='var(--success)';
  c.appendChild(el);
  setTimeout(()=>el.remove(),3000);
}
function showModal(html){
  const root=document.getElementById('modal-root');
  root.innerHTML=`<div class="modal-backdrop" id="mb"><div class="modal">${html}</div></div>`;
  document.getElementById('mb').addEventListener('click',e=>{ if(e.target.id==='mb') closeModal(); });
}
function closeModal(){ document.getElementById('modal-root').innerHTML=''; }

function esc(s){ return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtDate(d){ return d||''; }
function today(){ return new Date().toISOString().slice(0,10); }
function uid(){ return crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2); }

// ---------- Auth ----------
async function login(username,password){
  const idx = db.transaction('users').store.index('username');
  const u = await idx.get(username);
  if(!u || u.password!==password) throw new Error('Username atau password salah');
  state.user={id:u.id,username:u.username,name:u.name,role:u.role,classId:u.classId??null};
  localStorage.setItem('absensi_user',JSON.stringify(state.user));
  return state.user;
}
function logout(){ state.user=null; localStorage.removeItem('absensi_user'); route('login'); }

// ---------- DB helpers ----------
const all = s => db.getAll(s);
const get = (s,id) => db.get(s,id);
const add = (s,obj) => db.add(s,obj);
const put = (s,obj) => db.put(s,obj);
const del = (s,id) => db.delete(s,id);

// ---------- Camera / Geo ----------
async function capturePhoto(){
  return new Promise((resolve,reject)=>{
    showModal(`
      <h2>Ambil Foto Selfie</h2>
      <div class="camera-box"><video id="vid" autoplay playsinline muted></video></div>
      <div class="footer">
        <button class="btn ghost" id="cancelCam">Batal</button>
        <button class="btn primary" id="snap">Ambil Foto</button>
      </div>`);
    const video=document.getElementById('vid');
    let stream;
    navigator.mediaDevices.getUserMedia({video:{facingMode:'user'}}).then(s=>{
      stream=s; video.srcObject=s;
    }).catch(err=>{ closeModal(); reject(err); });
    document.getElementById('snap').onclick=()=>{
      const canvas=document.createElement('canvas');
      canvas.width=video.videoWidth||640; canvas.height=video.videoHeight||480;
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',0.7);
      stream?.getTracks().forEach(t=>t.stop());
      closeModal(); resolve(data);
    };
    document.getElementById('cancelCam').onclick=()=>{ stream?.getTracks().forEach(t=>t.stop()); closeModal(); reject(new Error('cancelled')); };
  });
}
function getLocation(){
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation) return reject(new Error('Geolocation tidak didukung'));
    navigator.geolocation.getCurrentPosition(p=>resolve({lat:p.coords.latitude,lng:p.coords.longitude,acc:p.coords.accuracy}),err=>reject(err),{enableHighAccuracy:true,timeout:10000});
  });
}
function distanceMeters(a,b){
  const R=6371000; const toRad=x=>x*Math.PI/180;
  const dLat=toRad(b.lat-a.lat); const dLng=toRad(b.lng-a.lng);
  const h=Math.sin(dLat/2)**2+Math.cos(toRad(a.lat))*Math.cos(toRad(b.lat))*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}

// ---------- Router ----------
function route(r){ if(r) state.route=r; location.hash=state.route; render(); }
window.addEventListener('hashchange',()=>{ state.route=location.hash.replace('#','')||'dashboard'; render(); });

const ALL_ROUTES=['dashboard','attendance','history','myhistory','classes','students','schedules','users','reports','settings'];
const ROUTE_GUARD={
  admin:null, // akses penuh
  pelatih:['dashboard','attendance','history','classes','students','schedules','reports'],
  anggota:['dashboard','attendance','myhistory']
};
function routeAllowed(r){
  if(!ALL_ROUTES.includes(r)) return false;
  const allow=ROUTE_GUARD[state.user.role];
  return !allow || allow.includes(r);
}

async function render(){
  if(state._attTimer && state.route!=='attendance'){ clearInterval(state._attTimer); state._attTimer=null; }
  const app=document.getElementById('app');
  if(!state.user){ app.innerHTML=loginView(); bindLogin(); return; }
  // route guard: cek akses per role, selain itu tendang ke dashboard
  if(!routeAllowed(state.route)){
    state.route='dashboard';
    if(location.hash!=='dashboard') location.hash='dashboard';
  }
  app.innerHTML=shellView();
  bindShell();
  const content=document.getElementById('content');
  content.innerHTML=await viewFor(state.route);
  bindView(state.route);
}

async function viewFor(r){
  const role=state.user.role;
  if(r==='login') return loginView();
  if(r==='dashboard') return dashboardView();
  if(r==='attendance') return attendanceView();
  if(r==='history'){
    if(role!=='admin'&&role!=='pelatih') return dashboardView();
    return attendanceHistoryView();
  }
  if(r==='myhistory') return myHistoryView();
  if(r==='classes') return classesView();
  if(r==='students') return studentsView();
  if(r==='schedules') return schedulesView();
  if(r==='users') return usersView();
  if(r==='reports') return reportsView();
  if(r==='settings') return settingsView();
  return dashboardView();
}

// ---------- Login ----------
function loginView(){
  return `<div class="sso-wrap">
    <header class="sso-header"><h3>UMC</h3><nav><a href="#">Home</a><a href="#">Privacy</a><a href="#">Terms</a><a href="#">Disclaimer</a></nav></header>
    <main class="sso-main">
      <img src="https://sso.umc.ac.id/assets/images/logo_250.png" alt="Logo" class="sso-logo" onerror="this.style.display='none'">
      <h1>Absensi Cabor</h1>
      <p class="sso-tagline">Unggul, Islami, Profesional, dan Mandiri</p>
      <p class="sso-sub">Single Sign On</p>
      <div class="sso-card">
        <div class="field"><label>Username</label><input id="u" autocomplete="username"></div>
        <div class="field"><label>Password</label><input id="p" type="password" autocomplete="current-password"></div>
        <button class="btn primary w-full" id="loginBtn">Masuk</button>
      </div>
    </main>
    <footer class="sso-footer"><p>&copy; ${new Date().getFullYear()} Absensi Cabor &middot; Sistem Kehadiran Atlet Mahasiswa</p></footer>
  </div>`;
}
function bindLogin(){
  const btn=document.getElementById('loginBtn');
  if(!btn) return;
  const doLogin=async()=>{
    try{ await login(document.getElementById('u').value,document.getElementById('p').value); toast('Login berhasil','success'); route('dashboard'); }
    catch(e){ toast(e.message,'error'); }
  };
  btn.onclick=doLogin;
  document.getElementById('p').addEventListener('keydown',e=>{ if(e.key==='Enter') doLogin(); });
}

// ---------- Shell ----------
const ICONS={
  dashboard:'<path d="M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z"/>',
  attendance:'<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z"/>',
  classes:'<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27Z"/>',
  students:'<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4Zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4Z"/>',
  schedules:'<path d="M17 12h-5v5h5v-5ZM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2Zm3 18H5V8h14v11Z"/>',
  reports:'<path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2ZM9 17H7v-7h2v7Zm4 0h-2V7h2v10Zm4 0h-2v-4h2v4Z"/>',
  users:'<path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3Zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3Zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5Zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5Z"/>',
  settings:'<path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58ZM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6Z"/>',
  history:'<path d="M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9Zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12Z"/>',
  sun:'<path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5ZM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1Zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1ZM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1Zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1ZM5.99 4.58c-.39-.39-1.03-.39-1.41 0-.39.39-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0 .39-.39.39-1.03 0-1.41L5.99 4.58Zm12.37 12.37c-.39-.39-1.03-.39-1.41 0-.39.39-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0 .39-.39.39-1.03 0-1.41l-1.06-1.06Zm1.06-10.96c.39-.39.39-1.03 0-1.41-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41.39.39 1.03.39 1.41 0l1.06-1.06ZM7.05 18.36c.39-.39.39-1.03 0-1.41-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41.39.39 1.03.39 1.41 0l1.06-1.06Z"/>',
  moon:'<path d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-5.4-5.4c0-1.81.9-3.42 2.26-4.4A9.355 9.355 0 0 0 12 3Z"/>',
  menu:'<path d="M3 18h18v-2H3v2Zm0-5h18v-2H3v2Zm0-7v2h18V6H3Z"/>',
  logout:'<path d="M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5-5-5ZM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5Z"/>'
};
function icon(name,size=16){
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[name]||''}</svg>`;
}
function shellView(){
  const u=state.user;
  const links = navLinks(u.role);
  return `<div class="app-shell">
    <aside class="sidebar" id="sidebar">
      <div class="brand">
        <span class="brand-title">Absensi Cabor</span>
        <span class="brand-sub">Sistem Kehadiran Atlet Mahasiswa</span>
      </div>
      <nav class="nav">
        ${links.map(l=>`<button data-route="${l.r}" class="${state.route===l.r?'active':''}">${icon(l.icon)} ${l.label}</button>`).join('')}
      </nav>
      <div class="userbox">
        <div class="user-info">
          <div class="name">${esc(u.name)}</div>
          <div class="role">${u.role}</div>
        </div>
        ${(u.role==='admin'||u.role==='pelatih')?`<button class="btn ghost sm w-full" id="editAccBtn">${icon('settings',14)} Ubah Akun</button>`:''}
        <button class="btn ghost sm w-full" id="logoutBtn">${icon('logout',14)} Keluar</button>
      </div>
    </aside>
    <main class="main">
      <div class="topbar">
        <div style="display:flex;align-items:center;gap:10px">
          <button class="iconbtn" id="menuBtn" style="display:none" aria-label="Buka menu">${icon('menu')}</button>
          <h1 id="pageTitle">${titleFor(state.route)}</h1>
        </div>
        <div class="actions">
          <button class="iconbtn" id="themeBtn" title="Ganti tema" aria-label="Ganti tema">${icon(state.theme==='dark'?'sun':'moon')}</button>
        </div>
      </div>
      <div id="content"></div>
    </main>
  </div>`;
}
function navLinks(role){
  const base=[{r:'dashboard',label:'Dashboard',icon:'dashboard'}];
  if(role==='admin'||role==='pelatih'){
    base.push({r:'attendance',label:'Absensi',icon:'attendance'},{r:'history',label:'Riwayat Absensi',icon:'history'},{r:'classes',label:'Cabor',icon:'classes'},{r:'students',label:'Atlet',icon:'students'},{r:'schedules',label:'Jadwal',icon:'schedules'},{r:'reports',label:'Laporan',icon:'reports'});
  }
  if(role==='anggota'){ base.push({r:'attendance',label:'Absen',icon:'attendance'},{r:'myhistory',label:'Riwayat Saya',icon:'history'}); }
  if(role==='admin'){ base.push({r:'users',label:'Pengguna',icon:'users'},{r:'settings',label:'Pengaturan',icon:'settings'}); }
  return base;
}
function titleFor(r){ const m={dashboard:'Dashboard',attendance:'Absensi',history:'Riwayat Absensi',myhistory:'Riwayat Saya',classes:'Cabor',students:'Atlet',schedules:'Jadwal',users:'Pengguna',reports:'Laporan',settings:'Pengaturan'}; return m[r]||'Dashboard'; }
function bindShell(){
  document.querySelectorAll('.nav button').forEach(b=>b.onclick=()=>{ closeSidebar(); route(b.dataset.route); });
  document.getElementById('logoutBtn').onclick=logout;
  const accBtn=document.getElementById('editAccBtn');
  if(accBtn) accBtn.onclick=openAccountForm;
  document.getElementById('themeBtn').onclick=()=>{ setTheme(state.theme==='dark'?'light':'dark'); render(); };
  syncMenuBtn();
  window.removeEventListener('resize',syncMenuBtn);
  window.addEventListener('resize',syncMenuBtn);
}
function isMobile(){ return window.innerWidth<=720; }
function syncMenuBtn(){
  const mb=document.getElementById('menuBtn');
  if(!mb) return;
  mb.style.display=isMobile()?'inline-flex':'none';
  mb.onclick=()=>{
    const sb=document.getElementById('sidebar');
    if(sb?.classList.contains('open')) closeSidebar(); else openSidebar();
  };
  if(!isMobile()) closeSidebar();
}
function openSidebar(){
  const sb=document.getElementById('sidebar'); if(!sb) return;
  sb.classList.add('open');
  let bd=document.getElementById('sidebarBackdrop');
  if(!bd){
    bd=document.createElement('div');
    bd.id='sidebarBackdrop'; bd.className='sidebar-backdrop';
    bd.addEventListener('click',closeSidebar);
    document.body.appendChild(bd);
  }
  requestAnimationFrame(()=>bd.classList.add('show'));
}
function closeSidebar(){
  document.getElementById('sidebar')?.classList.remove('open');
  const bd=document.getElementById('sidebarBackdrop');
  if(bd){
    bd.classList.remove('show');
    let done=false;
    const kill=()=>{ if(done) return; done=true; bd.remove(); };
    bd.addEventListener('transitionend',kill,{once:true});
    setTimeout(kill,300);
  }
}

// ---------- Dashboard ----------
async function dashboardView(){
  await refreshCaches();
  const u=state.user;
  let att=await all('attendance');
  let students=await all('students');
  let classes=await all('classes');
  const cid=myClassId();
  if(cid!=null){
    att=att.filter(a=>String(a.classId)===String(cid));
    students=students.filter(s=>String(s.classId)===String(cid));
    classes=classes.filter(c=>String(c.id)===String(cid));
  }
  const todayStr=today();
  const todayAtt=att.filter(a=>a.date===todayStr);
  const showCabor=isAdmin();
  let html=`<div class="grid ${showCabor?'cols-4':'cols-3'} mb">
    <div class="card stat"><span class="lbl">Total Atlet Mahasiswa</span><span class="val">${students.length}</span></div>
    ${showCabor?`<div class="card stat"><span class="lbl">Total Cabor</span><span class="val">${classes.length}</span></div>`:''}
    <div class="card stat"><span class="lbl">Absen Hari Ini</span><span class="val">${todayAtt.length}</span></div>
    <div class="card stat"><span class="lbl">Hadir</span><span class="val">${todayAtt.filter(a=>a.status==='hadir').length}</span></div>
  </div>`;
  if(u.role==='anggota'){
    const st=await getStudentByUser(u.id);
    const myAtt=att.filter(a=>a.studentId===st?.id);
    html+=`<div class="card"><h3>Riwayat Terakhir</h3><div class="mt">${renderAttTable(myAtt.slice(-5).reverse())}</div></div>`;
  } else {
    html+=`<div class="card"><h3>Absensi Hari Ini</h3><div class="mt">${renderAttTable(todayAtt)}</div></div>`;
  }
  return html;
}
async function getStudentByUser(userId){ const sts=await all('students'); return sts.find(s=>s.userId===userId); }

function badgeColorClass(status){
  const s=(status||'').toLowerCase();
  if(s.startsWith('hadir')) return 'success';
  if(s==='terlambat') return 'warning';
  if(s==='izin'||s==='sakit') return 'info';
  return 'danger';
}

function renderAttTable(rows, allowQuickEdit=false){
  if(!rows.length) return `<div class="empty">Belum ada data</div>`;
  const canEdit = allowQuickEdit && state.user && state.user.role !== 'anggota';
  return `<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Atlet</th><th>Cabor</th><th>Status</th></tr></thead><tbody>
  ${rows.map(a=>{
    const editable = canEdit && inMyCabor(a.classId);
    return `<tr>
    <td>${esc(a.date)}</td>
    <td>${esc(studentName(a.studentId))}</td>
    <td>${esc(className(a.classId))}</td>
    <td>
      <span class="badge ${badgeColorClass(a.status)} ${editable?'status-badge-interactive':''}"
            data-att-id="${a.id}"
            title="${editable?'Klik kanan untuk ubah: Hadir / Izin / Alpha / Sakit':''}">
        ${esc(a.status)}
      </span>
    </td>
  </tr>`;}).join('')}
  </tbody></table></div>`;
}

function closeStatusContextMenu(){
  const existing = document.getElementById('statusContextMenu');
  if(existing) existing.remove();
}

function setupStatusContextMenu(){
  closeStatusContextMenu();
  document.addEventListener('click', e => {
    if(!e.target.closest('#statusContextMenu')) closeStatusContextMenu();
  });
  window.addEventListener('scroll', closeStatusContextMenu, true);
  window.addEventListener('resize', closeStatusContextMenu);

  document.addEventListener('contextmenu', async e => {
    const badge = e.target.closest('.status-badge-interactive');
    if(!badge) return;
    if(!state.user || state.user.role === 'anggota') return;
    e.preventDefault();

    const attId = parseInt(badge.dataset.attId);
    const newSid = parseInt(badge.dataset.newStudent);
    if(!attId && !newSid) return;

    closeStatusContextMenu();

    const menu = document.createElement('div');
    menu.id = 'statusContextMenu';
    menu.className = 'context-menu';

    const options = [
      { status: 'hadir', label: 'Hadir', color: 'var(--success)' },
      { status: 'izin', label: 'Izin', color: 'var(--info)' },
      { status: 'alpha', label: 'Alpha', color: 'var(--danger)' },
      { status: 'sakit', label: 'Sakit', color: 'var(--warning)' }
    ];

    menu.innerHTML = `
      <div class="context-menu-title">Ubah Status</div>
      ${options.map(o => `
        <button type="button" class="context-menu-item" data-new-status="${o.status}">
          <span class="dot" style="background:${o.color}"></span>
          <span>${o.label}</span>
        </button>
      `).join('')}
    `;

    document.body.appendChild(menu);

    const x = Math.min(e.clientX, window.innerWidth - menu.offsetWidth - 10);
    const y = Math.min(e.clientY, window.innerHeight - menu.offsetHeight - 10);
    menu.style.left = `${Math.max(10, x)}px`;
    menu.style.top = `${Math.max(10, y)}px`;

    menu.querySelectorAll('[data-new-status]').forEach(btn => {
      btn.onclick = async () => {
        const newStatus = btn.dataset.newStatus;
        try {
          if(newSid){
            // catat kehadiran baru dari roster "Belum absen"
            const classId=parseInt(badge.dataset.newClass);
            const date=badge.dataset.newDate;
            if(!inMyCabor(classId)) throw new Error('Hanya bisa mengubah status cabor sendiri');
            await add('attendance',{studentId:newSid,classId,date,status:newStatus,photo:null,lat:null,lng:null,createdAt:Date.now()});
            toast(`Status diatur: ${newStatus.toUpperCase()}`, 'success');
            closeStatusContextMenu();
            loadAttTable();
            return;
          }
          const record = await get('attendance', attId);
          if(!record) throw new Error('Data absensi tidak ditemukan');
          if(!inMyCabor(record.classId)) throw new Error('Hanya bisa mengubah status cabor sendiri');
          record.status = newStatus;
          await put('attendance', record);
          badge.className = `badge ${badgeColorClass(newStatus)} status-badge-interactive`;
          badge.textContent = newStatus;
          toast(`Status diubah jadi ${newStatus.toUpperCase()}`, 'success');
          closeStatusContextMenu();
          if(state.route === 'attendance') loadAttTable();
          else if(state.route === 'dashboard') render();
          else if(state.route === 'reports') loadReport();
        } catch(err) {
          toast(err.message || 'Gagal mengubah status', 'error');
        }
      };
    });
  });
}

// caches populated during bind
let _studentsCache=[], _classesCache=[];
async function refreshCaches(){ _studentsCache=await all('students'); _classesCache=await all('classes'); }
function studentName(id){ const s=_studentsCache.find(x=>x.id===id); return s?s.name:'-'; }
function className(id){ const c=_classesCache.find(x=>x.id===id); return c?c.name:'-'; }

function bindView(r){
  refreshCaches().then(()=>{ /* re-render tables if needed */ });
  if(r==='attendance') bindAttendance();
  if(r==='classes') bindClasses();
  if(r==='students') bindStudents();
  if(r==='schedules') bindSchedules();
  if(r==='users') bindUsers();
  if(r==='reports') bindReports();
  if(r==='settings') bindSettings();
  if(r==='myhistory') {}
  if(r==='history'){
    const apply=async()=>{
      await refreshCaches();
      let rows=await all('attendance');
      const cid=myClassId();
      if(cid!=null) rows=rows.filter(a=>String(a.classId)===String(cid));
      const from=document.getElementById('histFrom').value;
      const to=document.getElementById('histTo').value;
      if(from) rows=rows.filter(a=>a.date>=from);
      if(to) rows=rows.filter(a=>a.date<=to);
      rows.sort((a,b)=> (b.date||'').localeCompare(a.date||'') || (b.createdAt||0)-(a.createdAt||0));
      document.getElementById('histTable').innerHTML=renderAttTable(rows);
    };
    document.getElementById('histFilter')?.addEventListener('click',apply);
  }
}

// ---------- Attendance ----------
const WEEKDAYS=['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
// kelas yang punya jadwal pada tanggal tsb (hari dalam seminggu)
async function scheduledClassIds(dateStr){
  const wd=WEEKDAYS[new Date(dateStr+'T00:00:00').getDay()];
  const scheds=await all('schedules');
  const ids=new Set();
  for(const s of scheds){
    const days=Array.isArray(s.days)?s.days:(s.day?[s.day]:[]);
    if(days.includes(wd)) ids.add(String(s.classId));
  }
  return ids;
}
// window jam latihan [mulai, selesai] utk cabor pada tanggal tsb; null bila tdk ada jadwal
async function schedWindow(classId, dateStr){
  const wd=WEEKDAYS[new Date(dateStr+'T00:00:00').getDay()];
  const scheds=await all('schedules');
  let start=null,end=null;
  for(const s of scheds){
    if(String(s.classId)!==String(classId)) continue;
    const days=Array.isArray(s.days)?s.days:(s.day?[s.day]:[]);
    if(!days.includes(wd)) continue;
    if(start===null||s.start<start) start=s.start;
    if(end===null||s.end>end) end=s.end;
  }
  return start?{start,end}:null;
}
function nowHM(){ const d=new Date(); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }

// sesi absensi manual per cabor+tanggal: 'open'|'closed' (diatur pelatih/admin lewat tombol Buka/Tutup Absen)
async function getAttSessions(){ const r=await db.get('settings',2); return r?.value||{}; }
async function setAttSession(classId,date,state){
  const r=await db.get('settings',2)||{id:2,key:'attSessions',value:{}};
  r.value=r.value||{};
  const k=`${classId}|${date}`;
  if(state) r.value[k]=state; else delete r.value[k];
  await db.put('settings',r);
}
// true bila absen efektif terbuka: override pelatih ATAU dalam jam jadwal
async function attEffectiveOpen(classId,date){
  const sess=(await getAttSessions())[`${classId}|${date}`];
  if(sess==='open') return true;
  if(sess==='closed') return false;
  if(date!==today()) return false;
  const w=await schedWindow(classId,date);
  if(!w) return false;
  const now=nowHM();
  return now>=w.start && now<=w.end;
}
async function attendanceView(){
  await refreshCaches();
  const u=state.user;
  let classes=await all('classes');
  const cid=myClassId();
  if(cid!=null) classes=classes.filter(c=>String(c.id)===String(cid));
  if(u.role==='anggota'){
    const me=_studentsCache.find(s=>s.userId===u.id);
    if(me) classes=classes.filter(c=>String(c.id)===String(me.classId));
  }
  let html=`<div class="card mb"><div class="flex between">
    <div class="chip-row" id="classFilter">
      ${classes.map((c,i)=>`<span class="chip ${i===0?'active':''}" data-id="${c.id}">${esc(c.name)}</span>`).join('')}
    </div>
    <div class="flex">
      <input type="date" id="attDate" value="${today()}" style="width:auto">
      ${(u.role==='admin'||u.role==='pelatih')?`<button class="btn success" id="sessionBtn" style="display:none"></button>`:''}
      ${u.role!=='anggota'?`<button class="btn primary" id="manualBtn">+ Manual</button>`:''}
    </div>
  </div></div>`;
  if(u.role==='anggota'){
    html+=`<div class="card mb">
      <h3>Absen Sekarang</h3>
      <p class="small">Ambil selfie & verifikasi lokasi untuk absensi cabor hari ini.</p>
      <div class="flex mt">
        <button class="btn success" id="absenBtn">Absen Sekarang</button>
      </div>
    </div>`;
  }
  html+=`<div class="card"><h3>Absensi Hari Ini</h3><div id="attTable" class="mt"></div></div>`;
  return html;
}
function bindAttendance(){
  const cf=document.getElementById('classFilter');
  if(cf){ cf.querySelectorAll('.chip').forEach(ch=>ch.onclick=()=>{ cf.querySelectorAll('.chip').forEach(x=>x.classList.remove('active')); ch.classList.add('active'); loadAttTable(); }); }
  const dateInput=document.getElementById('attDate');
  const syncChips=async()=>{
    if(!cf||!dateInput) return;
    const date=dateInput.value||today();
    const sched=await scheduledClassIds(date);
    const sessions=await getAttSessions();
    const chips=Array.from(cf.querySelectorAll('.chip'));
    chips.forEach(ch=>{ const open=sessions[`${ch.dataset.id}|${date}`]==='open'; ch.style.display=(sched.has(String(ch.dataset.id))||open)?'':'none'; });
    const visible=chips.filter(ch=>ch.style.display!=='none');
    if(visible.length && !visible.some(ch=>ch.classList.contains('active'))){
      chips.forEach(x=>x.classList.remove('active'));
      visible[0].classList.add('active');
    }
    loadAttTable();
  };
  dateInput?.addEventListener('change',syncChips);
  syncChips();
  // cek berkala supaya nama muncul saat jam mulai & hilang saat jam selesai
  if(state._attTimer) clearInterval(state._attTimer);
  state._attTimer=setInterval(()=>{ if(state.route==='attendance') syncChips(); },30000);
  const ab=document.getElementById('absenBtn'); if(ab) ab.onclick=()=>doSelfAttendance();
  document.getElementById('manualBtn')?.addEventListener('click',openManualAttendance);
  // buka/tutup absen oleh pelatih/admin
  document.getElementById('sessionBtn')?.addEventListener('click',async()=>{
    const date=dateInput?.value||today();
    if(date!==today()){ toast('Buka/tutup absen hanya untuk hari ini','error'); return; }
    const chip=document.querySelector('#classFilter .chip.active');
    let classId=chip?.dataset.id;
    const cid=myClassId(); if(cid!=null) classId=String(cid);
    if(!classId){ toast('Pilih cabor dulu','error'); return; }
    const sess=(await getAttSessions())[`${classId}|${date}`];
    const w=await schedWindow(classId,date);
    const now=nowHM();
    const effOpen = sess==='open' || (sess!=='closed' && w && now>=w.start && now<=w.end);
    await setAttSession(classId,date,effOpen?'closed':'open');
    toast(effOpen?'Absen ditutup':'Absen dibuka','success');
    syncChips();
  });
}
// update label/tombol Buka–Tutup Absen sesuai state sesi
function updateSessionBtn(ctx){
  const sb=document.getElementById('sessionBtn');
  if(!sb) return;
  const u=state.user;
  if(!u || (u.role!=='admin'&&u.role!=='pelatih') || !ctx || ctx.date!==today()){ sb.style.display='none'; return; }
  const {w,sess}=ctx;
  const now=nowHM();
  const effOpen = sess==='open' || (sess!=='closed' && w && now>=w.start && now<=w.end);
  sb.style.display='';
  sb.textContent = effOpen?'Tutup Absen':'Buka Absen';
  sb.className = 'btn '+(effOpen?'danger':'success');
}
async function loadAttTable(){
  await refreshCaches();
  const el=document.getElementById('attTable');
  if(!el) return;
  const date=document.getElementById('attDate')?.value||today();
  const chip=document.querySelector('#classFilter .chip.active');
  let classId=chip?.dataset.id;
  const cid=myClassId();
  if(cid!=null) classId=String(cid);
  const u=state.user;
  let me=null;
  if(u.role==='anggota'){
    me=await getStudentByUser(u.id);
    if(me) classId=String(me.classId);
  }
  const empty=m=>`<div class="empty">${m}</div>`;
  if(!classId){ el.innerHTML=empty('Tidak ada jadwal cabor pada tanggal ini'); updateSessionBtn(null); return; }
  const w=await schedWindow(classId,date);
  const sess=(await getAttSessions())[`${classId}|${date}`];
  updateSessionBtn({classId,date,w,sess});
  if(date!==today()){
    el.innerHTML=empty('Absensi hanya ditampilkan pada hari & jam latihan berlangsung. Data lampau ada di menu Riwayat Absensi.');
    return;
  }
  if(sess==='closed'){
    el.innerHTML=empty('Absen ditutup oleh pelatih. Hubungi pelatih untuk membuka kembali.');
    return;
  }
  if(sess!=='open'){
    if(!w){ el.innerHTML=empty('Tidak ada jadwal cabor pada tanggal ini'); return; }
    const now=nowHM();
    if(now<w.start){ el.innerHTML=empty(`Nama atlet muncul pada pukul ${w.start}`); return; }
    if(now>w.end){ el.innerHTML=empty(`Jam latihan selesai (pukul ${w.end}). Data absensi ada di menu Riwayat Absensi.`); return; }
  }
  // roster atlet live dari data Atlet — ikut bertambah/berkurang saat pelatih ubah data
  let roster=_studentsCache.filter(s=>String(s.classId)===String(classId));
  if(me) roster=roster.filter(s=>s.id===me.id);
  if(!roster.length){ el.innerHTML=empty('Belum ada atlet pada cabor ini'); return; }
  const recs=(await db.getAll('attendance')).filter(a=>a.date===date);
  const bySid=new Map(recs.map(a=>[a.studentId,a]));
  const canEdit=u.role!=='anggota';
  el.innerHTML=`<div class="table-wrap"><table><thead><tr><th>NIM</th><th>Atlet</th><th>Status ${canEdit?'<span class="small">(klik kanan ubah)</span>':''}</th></tr></thead><tbody>
  ${roster.map(s=>{
    const rec=bySid.get(s.id);
    const editable=canEdit&&inMyCabor(s.classId);
    if(rec) return `<tr><td>${esc(s.nim||s.nis||'')}</td><td>${esc(s.name)}</td><td><span class="badge ${badgeColorClass(rec.status)} ${editable?'status-badge-interactive':''}" data-att-id="${rec.id}" title="${editable?'Klik kanan untuk ubah: Hadir / Izin / Alpha / Sakit':''}">${esc(rec.status)}</span></td></tr>`;
    return `<tr><td>${esc(s.nim||s.nis||'')}</td><td>${esc(s.name)}</td><td>${editable?`<span class="badge muted status-badge-interactive" data-new-student="${s.id}" data-new-class="${s.classId}" data-new-date="${date}" title="Klik kanan untuk set status">Belum absen</span>`:`<span class="badge muted">Belum absen</span>`}</td></tr>`;
  }).join('')}
  </tbody></table></div>`;
}
async function doSelfAttendance(){
  const u=state.user;
  const st=await getStudentByUser(u.id);
  if(!st){ toast('Akun siswa belum terhubung ke data siswa. Hubungi admin.','error'); return; }
  if(!(await attEffectiveOpen(st.classId,today()))){ toast('Absen belum dibuka untuk cabor ini','error'); return; }
  try{
    const photo=await capturePhoto();
    const loc=await getLocation();
    const settings=await db.get('settings',1);
    const center=settings?.value;
    let outside=false;
    if(center){ const d=distanceMeters({lat:loc.lat,lng:loc.lng},center); if(d>center.radius) outside=true; }
    const date=today();
    const existing=(await db.getAll('attendance')).find(a=>a.studentId===st.id && a.date===date);
    if(existing){ toast('Sudah melakukan absensi hari ini','warning'); return; }
    await add('attendance',{studentId:st.id,classId:st.classId,date,status:outside?'hadir (luar zona)':'hadir',photo,lat:loc.lat,lng:loc.lng,outside,createdAt:Date.now()});
    toast(outside?'Absen berhasil (di luar zona)':'Absen berhasil','success');
    loadAttTable();
  }catch(e){ toast(e.message||'Gagal','error'); }
}
function openManualAttendance(){
  showModal(`
    <h2>Absensi Manual</h2>
    <div class="form-grid">
      <div class="field full"><label>Atlet Mahasiswa</label><select id="mStudent"></select></div>
      <div class="field"><label>Tanggal</label><input type="date" id="mDate" value="${document.getElementById('attDate')?.value||today()}"></div>
      <div class="field"><label>Status</label><select id="mStatus"><option value="hadir">Hadir</option><option value="izin">Izin</option><option value="alpha">Alpha</option><option value="sakit">Sakit</option></select></div>
    </div>
    <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveManual">Simpan</button></div>`);
  const fillStudents=async()=>{
    const sel=document.getElementById('mStudent');
    if(!sel) return;
    const date=document.getElementById('mDate').value||today();
    const sched=await scheduledClassIds(date);
    const cid=myClassId();
    let list=_studentsCache.filter(s=>sched.has(String(s.classId)));
    if(cid!=null) list=list.filter(s=>String(s.classId)===String(cid));
    sel.innerHTML=list.length
      ? list.map(s=>`<option value="${s.id}">${esc(s.name)} (${esc(className(s.classId))})</option>`).join('')
      : `<option value="">Tidak ada jadwal cabor di hari ini</option>`;
  };
  refreshCaches().then(fillStudents);
  document.getElementById('mDate').addEventListener('change',fillStudents);
  document.getElementById('saveManual').onclick=async()=>{
    const sid=parseInt(document.getElementById('mStudent').value);
    if(!sid){ toast('Tidak ada atlet terjadwal pada tanggal tersebut','error'); return; }
    const st=_studentsCache.find(s=>s.id===sid);
    await add('attendance',{studentId:sid,classId:st.classId,date:document.getElementById('mDate').value,status:document.getElementById('mStatus').value,photo:null,lat:null,lng:null,createdAt:Date.now()});
    closeModal(); toast('Tersimpan','success'); loadAttTable();
  };
}
window.closeModal=closeModal;

// ---------- Classes ----------
async function classesView(){
  await refreshCaches();
  let classes=await all('classes');
  const cid=myClassId();
  const isPelatih = cid!=null;
  if(isPelatih) classes=classes.filter(c=>String(c.id)===String(cid));
  return `<div class="card mb flex between">
    <h3>Daftar Cabor</h3>
    ${isAdmin()?`<button class="btn primary" id="addClassBtn">+ Tambah Cabor</button>`:''}
  </div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>Nama Cabor</th><th>Kategori</th><th>Pelatih</th><th>Jumlah Atlet</th><th>Aksi</th></tr></thead><tbody>
  ${classes.map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(c.grade)}</td><td>${esc(c.homeroom||'-')}</td><td>${_studentsCache.filter(s=>s.classId===c.id).length}</td><td><button class="btn ghost sm" data-edit="${c.id}">Edit</button>${isAdmin()?` <button class="btn danger sm" data-del="${c.id}">Hapus</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">Belum ada kelas</td></tr>'}
  </tbody></table></div></div>`;
}
function bindClasses(){
  const ab=document.getElementById('addClassBtn');
  if(ab) ab.onclick=()=>openClassForm();
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openClassForm(parseInt(b.dataset.edit)));
  if(isAdmin()) document.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{ if(confirm('Hapus kelas?')){ await del('classes',parseInt(b.dataset.del)); toast('Dihapus','success'); route('classes'); }});
}
function openClassForm(id=null){
  const c = id? _classesCache.find(x=>x.id===id):null;
  showModal(`<h2>${id?'Edit':'Tambah'} Kelas</h2>
  <div class="form-grid">
    <div class="field"><label>Nama Cabor</label><input id="cName" value="${esc(c?.name||'')}"></div>
    <div class="field"><label>Kategori</label><input id="cGrade" value="${esc(c?.grade||'')}"></div>
    <div class="field full"><label>Pelatih</label><input id="cHomeroom" value="${esc(c?.homeroom||'')}"></div>
  </div>
  <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveClass">Simpan</button></div>`);
  document.getElementById('saveClass').onclick=async()=>{
    const obj={name:document.getElementById('cName').value,grade:document.getElementById('cGrade').value,homeroom:document.getElementById('cHomeroom').value,createdAt:Date.now()};
    if(id){ obj.id=id; await put('classes',obj); } else await add('classes',obj);
    closeModal(); toast('Tersimpan','success'); route('classes');
  };
}

// ---------- Students ----------
async function studentsView(){
  await refreshCaches();
  let students=await all('students');
  let classes=await all('classes');
  const cid=myClassId();
  if(cid!=null){
    students=students.filter(s=>String(s.classId)===String(cid));
    classes=classes.filter(c=>String(c.id)===String(cid));
  }
  return `<div class="card mb flex between">
    <h3>Daftar Atlet Mahasiswa</h3>
    <button class="btn primary" id="addStudentBtn">+ Tambah Atlet</button>
  </div>
  <div class="card mb"><div class="flex"><input id="studentSearch" placeholder="Cari nama/NIM..." style="max-width:260px"><select id="classFilterStu" style="width:auto"><option value="all">Semua Cabor</option>${classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div></div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>NIM</th><th>Nama</th><th>Cabor</th><th>JK</th><th>Aksi</th></tr></thead><tbody id="stuBody">
  ${renderStudents(students)}
  </tbody></table></div></div>`;
}
function renderStudents(list){
  return list.map(s=>`<tr><td>${esc(s.nim||s.nis)}</td><td>${esc(s.name)}</td><td>${esc(className(s.classId))}</td><td>${esc(s.gender)}</td><td><button class="btn ghost sm" data-sedit="${s.id}">Edit</button>${isAdmin()?` <button class="btn danger sm" data-sdel="${s.id}">Hapus</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">Belum ada atlet</td></tr>';
}
function bindStudents(){
  document.getElementById('addStudentBtn').onclick=()=>openStudentForm();
  document.querySelectorAll('[data-sedit]').forEach(b=>b.onclick=()=>openStudentForm(parseInt(b.dataset.sedit)));
  if(isAdmin()) document.querySelectorAll('[data-sdel]').forEach(b=>b.onclick=async()=>{ if(confirm('Hapus siswa?')){ await del('students',parseInt(b.dataset.sdel)); toast('Dihapus','success'); route('students'); }});
  const search=document.getElementById('studentSearch'); const filter=document.getElementById('classFilterStu');
  const apply=async()=>{ await refreshCaches(); let list=_studentsCache; const cidMe=myClassId(); if(cidMe!=null) list=list.filter(s=>String(s.classId)===String(cidMe)); const q=search.value.toLowerCase(); const cid=filter.value; if(cid!=='all') list=list.filter(s=>String(s.classId)===cid); if(q) list=list.filter(s=>s.name.toLowerCase().includes(q)||(s.nim||s.nis||'').toLowerCase().includes(q)); document.getElementById('stuBody').innerHTML=renderStudents(list); bindStudentRowEvents(); };
  search?.addEventListener('input',apply); filter?.addEventListener('change',apply);
}
function bindStudentRowEvents(){
  document.querySelectorAll('[data-sedit]').forEach(b=>b.onclick=()=>openStudentForm(parseInt(b.dataset.sedit)));
  if(isAdmin()) document.querySelectorAll('[data-sdel]').forEach(b=>b.onclick=async()=>{ if(confirm('Hapus siswa?')){ await del('students',parseInt(b.dataset.sdel)); toast('Dihapus','success'); route('students'); }});
}
function openStudentForm(id=null){
  const s=id?_studentsCache.find(x=>x.id===id):null;
  Promise.all([all('users'),refreshCaches()]).then(([users])=>{
  let anggota=users.filter(u=>u.role==='anggota');
  // pelatih: hanya akun anggota milik cabornya + akun yang belum terhubung ke atlet mana pun
  const cidMe=myClassId();
  if(cidMe!=null){
    const linkedCabor=new Map();
    _studentsCache.forEach(st=>{ if(st.userId!=null) linkedCabor.set(st.userId,st.classId); });
    anggota=anggota.filter(u=>{ const c=linkedCabor.get(u.id); return c==null||String(c)===String(cidMe); });
  }
  showModal(`<h2>${id?'Edit':'Tambah'} Atlet Mahasiswa</h2>
  <div class="form-grid">
    <div class="field"><label>NIM</label><input id="sNis" value="${esc(s?.nim||s?.nis||'')}"></div>
    <div class="field"><label>Nama</label><input id="sName" value="${esc(s?.name||'')}"></div>
    <div class="field"><label>Cabor</label><select id="sClass"></select></div>
    <div class="field"><label>Jenis Kelamin</label><select id="sGender"><option value="L">Laki-laki</option><option value="P">Perempuan</option></select></div>
    <div class="field full"><label>Akun Anggota (opsional, untuk absen sendiri)</label><select id="sUser"><option value="">- Tidak terhubung -</option>${anggota.map(u=>`<option value="${u.id}" ${s?.userId===u.id?'selected':''}>${esc(u.username)} — ${esc(u.name)}</option>`).join('')}</select></div>
  </div>
  <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveStudent">Simpan</button></div>`);
  const sel=document.getElementById('sClass');
  const cid=myClassId();
  let opts=_classesCache;
  if(cid!=null) opts=opts.filter(c=>String(c.id)===String(cid));
  sel.innerHTML=opts.map(c=>`<option value="${c.id}" ${s?.classId===c.id?'selected':''}>${esc(c.name)}</option>`).join('');
  if(s) document.getElementById('sGender').value=s.gender;
  document.getElementById('saveStudent').onclick=async()=>{
    const uid=document.getElementById('sUser').value;
    const obj={nim:document.getElementById('sNis').value,name:document.getElementById('sName').value,classId:parseInt(document.getElementById('sClass').value),gender:document.getElementById('sGender').value,createdAt:Date.now()};
    if(uid) obj.userId=parseInt(uid);
    if(id){ obj.id=id; if(!uid) delete obj.userId; await put('students',obj); } else await add('students',obj);
    closeModal(); toast('Tersimpan','success'); route('students');
  };
  });
}

// ---------- Schedules ----------
const SCHEDULE_DAYS=['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu','Minggu'];
function schedDays(s){
  const d=Array.isArray(s.days)?s.days:(s.day?[s.day]:[]);
  return d.join(', ')||'-';
}
async function schedulesView(){
  await refreshCaches();
  let schedules=await all('schedules');
  let classes=await all('classes');
  const cid=myClassId();
  if(cid!=null){
    schedules=schedules.filter(s=>String(s.classId)===String(cid));
    classes=classes.filter(c=>String(c.id)===String(cid));
  }
  return `<div class="card mb flex between"><h3>Jadwal Kegiatan</h3><button class="btn primary" id="addSchBtn">+ Tambah Jadwal</button></div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>Cabor</th><th>Hari</th><th>Kegiatan</th><th>Waktu</th><th>Pelatih</th><th>Aksi</th></tr></thead><tbody>
  ${schedules.map(s=>`<tr><td>${esc(className(s.classId))}</td><td>${esc(schedDays(s))}</td><td>${esc(s.subject)}</td><td>${esc(s.start)}-${esc(s.end)}</td><td>${esc(s.teacher)}</td><td><button class="btn ghost sm" data-scedit="${s.id}">Edit</button>${isAdmin()?` <button class="btn danger sm" data-scdel="${s.id}">Hapus</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">Belum ada jadwal</td></tr>'}
  </tbody></table></div></div>`;
}
function bindSchedules(){
  document.getElementById('addSchBtn').onclick=()=>openScheduleForm();
  document.querySelectorAll('[data-scedit]').forEach(b=>b.onclick=()=>openScheduleForm(parseInt(b.dataset.scedit)));
  if(isAdmin()) document.querySelectorAll('[data-scdel]').forEach(b=>b.onclick=async()=>{ if(confirm('Hapus jadwal?')){ await del('schedules',parseInt(b.dataset.scdel)); toast('Dihapus','success'); route('schedules'); }});
}
async function openScheduleForm(id=null){
  await refreshCaches();
  const scheds=await all('schedules');
  const s=id?scheds.find(x=>x.id===id):null;
  let classes=_classesCache;
  const cidMe=myClassId();
  if(cidMe!=null) classes=classes.filter(c=>String(c.id)===String(cidMe));
  showModal(`<h2>${id?'Edit':'Tambah'} Jadwal</h2>
  <div class="form-grid">
    <div class="field"><label>Cabor</label><select id="scClass">${classes.map(c=>`<option value="${c.id}" ${s?.classId===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div class="field full"><label>Hari (boleh lebih dari satu)</label>
      <div class="chip-row" id="scDays">
        ${SCHEDULE_DAYS.map(d=>`<button type="button" class="chip ${(s?schedDays(s).split(', '):[]).includes(d)?'active':''}" data-day="${d}">${d}</button>`).join('')}
      </div>
    </div>
    <div class="field"><label>Kegiatan</label><input id="scSubj" value="${esc(s?.subject||'')}"></div>
    <div class="field"><label>Pelatih</label><input id="scTeacher" value="${esc(s?.teacher||'')}"></div>
    <div class="field"><label>Mulai</label><input type="time" id="scStart" value="${esc(s?.start||'07:00')}"></div>
    <div class="field"><label>Selesai</label><input type="time" id="scEnd" value="${esc(s?.end||'08:30')}"></div>
  </div>
  <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveSch">Simpan</button></div>`);
  document.getElementById('scDays').querySelectorAll('.chip').forEach(ch=>{
    ch.onclick=()=>ch.classList.toggle('active');
  });
  document.getElementById('saveSch').onclick=async()=>{
    const days=Array.from(document.querySelectorAll('#scDays .chip.active')).map(c=>c.dataset.day);
    if(!days.length){ toast('Pilih minimal satu hari','error'); return; }
    const obj={classId:parseInt(document.getElementById('scClass').value),days,day:days.join(', '),subject:document.getElementById('scSubj').value,teacher:document.getElementById('scTeacher').value,start:document.getElementById('scStart').value,end:document.getElementById('scEnd').value,createdAt:Date.now()};
    if(id){ obj.id=id; await put('schedules',obj); } else await add('schedules',obj);
    closeModal(); toast('Tersimpan','success'); route('schedules');
  };
}

// ---------- Users ----------
// ubah username & password sendiri (admin/pelatih) — permanen di IndexedDB
function openAccountForm(){
  Promise.all([db.get('users',state.user.id)]).then(([u])=>{
    if(!u){ toast('Akun tidak ditemukan','error'); return; }
    showModal(`<h2>Ubah Akun</h2>
    <div class="form-grid">
      <div class="field full"><label>Username</label><input id="accUser" value="${esc(u.username||'')}"></div>
      <div class="field full"><label>Password Baru</label><input id="accPass" type="password" placeholder="Kosongkan jika tidak diganti"></div>
      <div class="field full"><label>Konfirmasi Password</label><input id="accPass2" type="password" placeholder="Ulangi password baru"></div>
    </div>
    <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveAcc">Simpan</button></div>`);
    document.getElementById('saveAcc').onclick=async()=>{
      const username=document.getElementById('accUser').value.trim();
      const pass=document.getElementById('accPass').value;
      const pass2=document.getElementById('accPass2').value;
      if(!username){ toast('Username tidak boleh kosong','error'); return; }
      // username unik
      const users=await all('users');
      if(users.some(x=>x.username.toLowerCase()===username.toLowerCase() && x.id!==u.id)){ toast('Username sudah dipakai','error'); return; }
      if(pass || pass2){
        if(pass.length<4){ toast('Password minimal 4 karakter','error'); return; }
        if(pass!==pass2){ toast('Konfirmasi password tidak sama','error'); return; }
        u.password=pass;
      }
      u.username=username;
      await put('users',u);
      // sinkronkan sesi aktif
      state.user.username=username;
      localStorage.setItem('absensi_user',JSON.stringify(state.user));
      closeModal(); toast('Akun diperbarui','success'); render();
    };
  });
}

async function usersView(){
  const users=await all('users');
  await refreshCaches();
  return `<div class="card mb flex between"><h3>Pengguna</h3><button class="btn primary" id="addUserBtn">+ Tambah Pengguna</button></div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>Username</th><th>Nama</th><th>Role</th><th>Cabor</th><th>Aksi</th></tr></thead><tbody>
  ${users.map(u=>`<tr><td>${esc(u.username)}</td><td>${esc(u.name)}</td><td><span class="badge info">${esc(u.role)}</span></td><td>${u.classId?esc(className(u.classId)):'-'}</td><td><button class="btn ghost sm" data-uedit="${u.id}">Edit</button> <button class="btn danger sm" data-udel="${u.id}">Hapus</button></td></tr>`).join('')}
  </tbody></table></div></div>`;
}
function bindUsers(){
  document.getElementById('addUserBtn').onclick=()=>openUserForm();
  document.querySelectorAll('[data-uedit]').forEach(b=>b.onclick=()=>openUserForm(parseInt(b.dataset.uedit)));
  document.querySelectorAll('[data-udel]').forEach(b=>b.onclick=async()=>{ if(confirm('Hapus pengguna?')){ await del('users',parseInt(b.dataset.udel)); toast('Dihapus','success'); route('users'); }});
}
function openUserForm(id=null){
  // load users async
  Promise.all([all('users'),all('classes')]).then(([users,classes])=>{
    const u=id?users.find(x=>x.id===id):null;
    showModal(`<h2>${id?'Edit':'Tambah'} Pengguna</h2>
    <div class="form-grid">
      <div class="field"><label>Username</label><input id="uName" value="${esc(u?.username||'')}"></div>
      <div class="field"><label>Password</label><input id="uPass" value="${esc(u?.password||'')}"></div>
      <div class="field full"><label>Nama</label><input id="uFull" value="${esc(u?.name||'')}"></div>
      <div class="field"><label>Role</label><select id="uRole"><option value="admin">Admin</option><option value="pelatih">Pelatih</option><option value="anggota">Anggota</option></select></div>
      <div class="field" id="uClassField"><label>Cabor</label><select id="uClass"><option value="">- Pilih Cabor -</option>${classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    </div>
    <div class="footer"><button class="btn ghost" onclick="closeModal()">Batal</button><button class="btn primary" id="saveUser">Simpan</button></div>`);
    const roleSel=document.getElementById('uRole');
    const classField=document.getElementById('uClassField');
    const classSel=document.getElementById('uClass');
    const syncRole=()=>{ classField.style.display = roleSel.value==='pelatih'?'':'none'; };
    roleSel.onchange=syncRole;
    if(u){ roleSel.value=u.role; if(u.classId) classSel.value=u.classId; }
    syncRole();
    document.getElementById('saveUser').onclick=async()=>{
      const role=roleSel.value;
      const obj={username:document.getElementById('uName').value,password:document.getElementById('uPass').value,name:document.getElementById('uFull').value,role,createdAt:Date.now()};
      if(role==='pelatih'){ if(!classSel.value){ toast('Pilih cabor untuk pelatih','error'); return; } obj.classId=parseInt(classSel.value); }
      if(id){ obj.id=id; await put('users',obj); } else await add('users',obj);
      closeModal(); toast('Tersimpan','success'); route('users');
    };
  });
}

// ---------- Reports ----------
async function reportsView(){
  let classes=await all('classes');
  const cidMe=myClassId();
  const scoped=cidMe!=null;
  if(scoped) classes=classes.filter(c=>String(c.id)===String(cidMe));
  return `<div class="card mb">
    <div class="form-grid">
      <div class="field"><label>Dari Tanggal</label><input type="date" id="rFrom" value="${today().slice(0,8)+'01'}"></div>
      <div class="field"><label>Sampai Tanggal</label><input type="date" id="rTo" value="${today()}"></div>
      <div class="field"><label>Cabor</label><select id="rClass">${scoped?'':`<option value="all">Semua Cabor</option>`}${classes.map(c=>`<option value="${c.id}" ${scoped?'selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Status</label><select id="rStatus"><option value="all">Semua</option><option value="hadir">Hadir</option><option value="terlambat">Terlambat</option><option value="izin">Izin</option><option value="sakit">Sakit</option><option value="alpha">Alpha</option></select></div>
    </div>
    <div class="flex mt"><button class="btn primary" id="runReport">Tampilkan</button><button class="btn ghost" id="exportCsv">Export CSV</button></div>
  </div>
  <div class="card"><div id="reportTable"></div></div>`;
}
function bindReports(){
  document.getElementById('runReport').onclick=loadReport;
  document.getElementById('exportCsv').onclick=exportReportCsv;
  loadReport();
}
async function loadReport(){
  await refreshCaches();
  const from=document.getElementById('rFrom').value; const to=document.getElementById('rTo').value;
  let cid=document.getElementById('rClass').value; const st=document.getElementById('rStatus').value;
  const cidMe=myClassId(); if(cidMe!=null) cid=String(cidMe);
  let rows=await all('attendance');
  rows=rows.filter(a=>a.date>=from && a.date<=to);
  if(cid!=='all') rows=rows.filter(a=>String(a.classId)===cid);
  if(st!=='all') rows=rows.filter(a=>a.status===st);
  const el=document.getElementById('reportTable');
  el.innerHTML=renderAttTable(rows);
}
async function exportReportCsv(){
  await refreshCaches();
  const from=document.getElementById('rFrom').value; const to=document.getElementById('rTo').value;
  let cid=document.getElementById('rClass').value; const st=document.getElementById('rStatus').value;
  const cidMe=myClassId(); if(cidMe!=null) cid=String(cidMe);
  let rows=await all('attendance');
  rows=rows.filter(a=>a.date>=from && a.date<=to);
  if(cid!=='all') rows=rows.filter(a=>String(a.classId)===cid);
  if(st!=='all') rows=rows.filter(a=>a.status===st);
  const header=['Tanggal','NIM','Nama','Cabor','Status','Lat','Lng'];
  const lines=[header.join(',')];
  for(const a of rows){
    const s=_studentsCache.find(x=>x.id===a.studentId);
    lines.push([a.date,s?.nim||s?.nis||'',`"${s?.name||''}"`,className(a.classId),a.status,a.lat||'',a.lng||''].join(','));
  }
  const blob=new Blob([lines.join('\n')],{type:'text/csv'});
  const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='absensi.csv'; a.click(); URL.revokeObjectURL(url);
}

// ---------- Settings ----------
async function settingsView(){
  const s=await db.get('settings',1);
  const v=s?.value||{};
  return `<div class="card"><h3>Pengaturan Sekolah</h3>
  <div class="form-grid mt">
    <div class="field full"><label>Nama Sekolah</label><input id="schName" value="${esc(v.name||'')}"></div>
    <div class="field"><label>Latitude Pusat</label><input id="schLat" type="number" step="any" value="${v.lat||''}"></div>
    <div class="field"><label>Longitude Pusat</label><input id="schLng" type="number" step="any" value="${v.lng||''}"></div>
    <div class="field"><label>Radius (meter)</label><input id="schRad" type="number" value="${v.radius||200}"></div>
  </div>
  <div class="mt small">Gunakan tombol untuk mengambil lokasi saat ini.</div>
  <div class="flex mt"><button class="btn ghost" id="useCurLoc">Gunakan Lokasi Saat Ini</button><button class="btn primary" id="saveSettings">Simpan</button></div>
  <hr><h3>Tema</h3><div class="flex mt"><button class="btn ghost" onclick="setTheme('light');render()">Terang</button><button class="btn ghost" onclick="setTheme('dark');render()">Gelap</button></div>
  <hr><h3>Reset Data</h3><button class="btn danger" id="resetBtn">Reset Database</button>
  </div>`;
}
function bindSettings(){
  document.getElementById('useCurLoc').onclick=async()=>{ try{ const l=await getLocation(); document.getElementById('schLat').value=l.lat; document.getElementById('schLng').value=l.lng; toast('Lokasi diambil','success'); }catch(e){ toast(e.message,'error'); } };
  document.getElementById('saveSettings').onclick=async()=>{
    const v={name:document.getElementById('schName').value,lat:parseFloat(document.getElementById('schLat').value),lng:parseFloat(document.getElementById('schLng').value),radius:parseInt(document.getElementById('schRad').value)};
    await put('settings',{id:1,key:'school',value:v,createdAt:Date.now()});
    toast('Tersimpan','success');
  };
  document.getElementById('resetBtn').onclick=async()=>{ if(confirm('Reset semua data?')){ indexedDB.deleteDatabase(DB_NAME); localStorage.clear(); location.reload(); } };
}

// ---------- My history ----------
async function myHistoryView(){
  await refreshCaches();
  const u=state.user;
  const st=await getStudentByUser(u.id);
  let rows=[];
  if(st){ rows=(await all('attendance')).filter(a=>a.studentId===st.id); }
  return `<div class="card"><h3>Riwayat Absensi Saya</h3><div class="mt">${renderAttTable(rows.reverse())}</div></div>`;
}

// ---------- Attendance history (admin/pelatih) ----------
async function attendanceHistoryView(){
  await refreshCaches();
  let rows=await all('attendance');
  const cid=myClassId();
  if(cid!=null) rows=rows.filter(a=>String(a.classId)===String(cid));
  rows.sort((a,b)=> (b.date||'').localeCompare(a.date||'') || (b.createdAt||0)-(a.createdAt||0));
  return `<div class="card mb"><div class="flex between">
    <h3>Riwayat Absensi</h3>
    <div class="flex">
      <input type="date" id="histFrom" style="width:auto">
      <input type="date" id="histTo" style="width:auto">
      <button class="btn ghost" id="histFilter">Filter</button>
    </div>
  </div></div>
  <div class="card"><div id="histTable">${renderAttTable(rows)}</div></div>`;
}

// ---------- Boot ----------
async function boot(){
  setTheme(state.theme);
  await initDB();
  setupStatusContextMenu();
  if(!state.user) state.route='login';
  await render();
}
boot().catch(e=>{ console.error('BOOT ERROR', e); document.getElementById('app').innerHTML='<pre>'+e.stack+'</pre>'; });
// expose "untuk bagian close dalanm window"
window.route=route; window.closeModal=closeModal; window.setTheme=setTheme; window.render=render;
