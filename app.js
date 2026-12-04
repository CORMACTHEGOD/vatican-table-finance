'use strict';
const $ = id => document.getElementById(id);
const config = window.VATICAN_CONFIG || {};
const ready = Boolean(window.supabase && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.url || '') && config.publishableKey);
const db = ready ? window.supabase.createClient(config.url, config.publishableKey) : null;
let signedIn = false, currentView = 'home', revision = 0;
const views = [...document.querySelectorAll('[data-view]')];
function show(page) {
  if (!views.some(v => v.id === page)) page = 'home';
  if (page === 'dashboard' && !signedIn) page = 'login';
  if (signedIn && ['login','register'].includes(page)) page = 'dashboard';
  currentView = page;
  views.forEach(v => v.hidden = v.id !== page);
  document.querySelectorAll('nav [data-page]').forEach(b => {
    if (b.dataset.page === page) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  });
  window.scrollTo(0,0);
}
document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => show(b.dataset.page)));
function feedback(form, msg, error=false) {
  const el=form.querySelector('.status'); el.textContent=msg; el.classList.toggle('error',error);
}
function identity(value) {
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(name)) throw Error('Use 3–24 letters, numbers or underscores.');
  return name + '@accounts.vatican-table.example';
}
function clearProfile() {
  $('welcome').textContent='My account';
  $('account-state').textContent='—';
  $('account-role').textContent='Role: —';
  $('admin').hidden=true;
  $('profile-status').textContent='Loading your account…';
}
function navigation() {
  document.querySelectorAll('[data-guest]').forEach(b => b.hidden=signedIn);
  document.querySelectorAll('[data-member]').forEach(b => b.hidden=!signedIn);
}
async function syncSession(session, navigate=false) {
  const token=++revision;
  signedIn=Boolean(session);
  navigation(); clearProfile();
  if (!session) { if(currentView==='dashboard') show('login'); return; }
  if(navigate || ['login','register'].includes(currentView)) show('dashboard');
  const {data:userData,error:userError}=await db.auth.getUser();
  if(token!==revision) return;
  if(userError || !userData.user || userData.user.id!==session.user.id) {
    $('profile-status').textContent='Session verification failed. Please sign out and sign in again.';
    return;
  }
  const {data:profile,error}=await db.from('profiles').select('username,role,status').eq('id',userData.user.id).maybeSingle();
  if(token!==revision) return;
  if(error || !profile) {
    $('profile-status').textContent='Your profile could not be loaded. Please try refreshing.';
    return;
  }
  const roles={citizen:'Citizen',head_of_finance:'Head of Finance',president:'President',finance_official:'Finance Official'};
  $('welcome').textContent='Welcome, '+profile.username;
  $('account-state').textContent=profile.status==='approved'?'Approved':profile.status==='frozen'?'Frozen':profile.status==='rejected'?'Rejected':'Pending';
  $('account-role').textContent='Role: '+(roles[profile.role]||'Citizen');
  $('profile-status').textContent=({pending:'Your application is awaiting approval. Banking is unavailable.',approved:'Your account is approved. Banking features will be added in later stages.',frozen:'Your account is frozen. Contact a finance official.',rejected:'Your application has not been approved.'})[profile.status]||'Account access unavailable.';
  $('admin').hidden=!(profile.status==='approved'&&['head_of_finance','president','finance_official'].includes(profile.role));
}
function bindAuth(id,register) {
  const form=$(id);
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();
    if(!db){feedback(form,'Database setup is not complete yet.',true);return;}
    const fields=new FormData(form);
    let email;
    try { email=identity(String(fields.get('username'))); } catch(e){feedback(form,e.message,true);return;}
    const password=String(fields.get('password'));
    if(register&&(password!==fields.get('confirm')||password.length<12||new TextEncoder().encode(password).length>72)){
      feedback(form,'Passwords must match, have at least 12 characters and be at most 72 UTF-8 bytes.',true);return;
    }
    const submit=form.querySelector('button[type=submit]');
    submit.disabled=true;feedback(form,register?'Submitting application…':'Signing in…');
    try {
      const {data,error}=register?await db.auth.signUp({email,password}):await db.auth.signInWithPassword({email,password});
      if(error){feedback(form,register?'Registration failed. Try another nickname or try again later.':'Sign-in failed. Check your nickname and password, or try again later.',true);return;}
      form.reset();feedback(form,'');
      if(data.session) await syncSession(data.session,true);
      else feedback(form,'Account setup requires administrator attention. Contact the site operator.');
    } catch {feedback(form,'Unable to connect. Try again later.',true);}
    finally {submit.disabled=false;}
  });
}
bindAuth('register-form',true);bindAuth('login-form',false);
$('setup').hidden=ready;
$('signout').addEventListener('click',async()=>{
  if(!db)return;
  try{const {error}=await db.auth.signOut(); if(error)throw error; await syncSession(null); show('home');}catch{$('profile-status').textContent='Could not sign out. Please try again.';}
});
$('refresh').addEventListener('click',async()=>{if(db){const {data}=await db.auth.getSession();await syncSession(data.session,true);}});
navigation();show('home');
if(db){
  db.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT'||event==='SIGNED_IN'||event==='TOKEN_REFRESHED'||event==='INITIAL_SESSION') setTimeout(()=>{syncSession(session).catch(()=>{$('profile-status').textContent='Unable to verify your account. Try refreshing.';});},0);
  });
}
