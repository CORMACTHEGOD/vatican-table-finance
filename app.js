'use strict';
const $ = id => document.getElementById(id);
const config = window.VATICAN_CONFIG || {};
const ready = Boolean(window.supabase && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.url || '') && config.publishableKey);
const db = ready ? window.supabase.createClient(config.url, config.publishableKey) : null;
let signedIn = false, currentView = 'home', revision = 0, applicationRevision = 0, historyRevision = 0;
let pendingTransfer=null, activeUser=null, sending=false;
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
  $('banking').hidden=true;
  $('transfer-card').hidden=true;
  $('history-list').replaceChildren();
  $('history-status').textContent='';
  historyRevision++;
  $('transfer-confirm').close();
  activeUser=null;
  pendingTransfer=null;
  $('transfer-form').reset();
  feedback($('transfer-form'),'');
  $('approvals').hidden=true;
  $('balance').textContent='—';
  $('balance-description').textContent='Available after approval.';
  $('application-list').replaceChildren();
  $('application-status').textContent='';
  applicationRevision++;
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
  const {data:profile,error}=await db.from('profiles').select('username,role,status,balance').eq('id',userData.user.id).maybeSingle();
  if(token!==revision) return;
  if(error || !profile) {
    $('profile-status').textContent='Your profile could not be loaded. Please try refreshing.';
    return;
  }
  const roles={citizen:'Citizen',head_of_finance:'Head of Finance',president:'President',finance_official:'Finance Official'};
  $('welcome').textContent='Welcome, '+profile.username;
  $('account-state').textContent=profile.status==='approved'?'Approved':profile.status==='frozen'?'Frozen':profile.status==='rejected'?'Rejected':'Pending';
  $('account-role').textContent='Role: '+(roles[profile.role]||'Citizen');
  $('profile-status').textContent=({pending:'Your application is awaiting approval. Banking is unavailable.',approved:'Your account is approved. Your starting balance has been issued.',frozen:'Your account is frozen. Contact a finance official.',rejected:'Your application has not been approved.'})[profile.status]||'Account access unavailable.';
  $('admin').hidden=!(profile.status==='approved'&&['head_of_finance','president','finance_official'].includes(profile.role));
  activeUser=userData.user.id;
  if(profile.status==='approved'||profile.status==='frozen') {
    $('balance').textContent='T '+String(profile.balance);
    $('balance-description').textContent=profile.status==='frozen'?'Frozen — unavailable for spending.':'Fictional Tables. No real monetary value.';
    $('banking').hidden=false;
    $('transfer-card').hidden=profile.status!=='approved';
    await loadHistory();
    if(token!==revision)return;
  }
  if(profile.status==='approved'&&['head_of_finance','president'].includes(profile.role)) {
    $('approvals').hidden=false;
    await loadApplications();
  }
}
async function loadHistory(){
  if(!db||$('banking').hidden)return;
  const token=++historyRevision,list=$('history-list'),status=$('history-status');
  status.textContent='Loading history…';list.replaceChildren();
  try{
    const {data,error}=await db.rpc('my_table_history');
    if(token!==historyRevision)return;
    if(error)throw error;
    status.textContent=data.length?'':'No transactions yet.';
    for(const item of data){
      const entry=document.createElement('div');entry.style.cssText='border-top:1px solid var(--line);padding:12px 0;display:flex;justify-content:space-between;gap:10px';
      const description=document.createElement('div'), name=document.createElement('strong'), date=document.createElement('small'),amount=document.createElement('strong');
      name.textContent=(item.direction==='grant'?'Starting grant · ':item.direction==='sent'?'Sent to ':'Received from ')+item.counterparty;
      date.textContent=new Date(item.occurred_at).toLocaleString();date.className='muted';date.style.display='block';
      amount.textContent=(item.direction==='sent'?'−':'+')+'T '+String(item.amount);amount.style.whiteSpace='nowrap';amount.style.color=item.direction==='sent'?'var(--ink)':'#176b49';
      description.append(name,date);entry.append(description,amount);list.append(entry);
    }
  }catch{if(token===historyRevision)status.textContent='History unavailable. Check that the Stage 3 database migration was run.';}
}
$('reload-history').addEventListener('click',loadHistory);
$('transfer-form').addEventListener('submit',ev=>{
  ev.preventDefault();const form=ev.currentTarget;if(!activeUser||$('transfer-card').hidden||sending)return;
  const fields=new FormData(form),recipient=String(fields.get('recipient')).trim().toLowerCase(),amount=Number(fields.get('amount'));
  if(!/^[a-z0-9_]{3,24}$/.test(recipient)||!Number.isSafeInteger(amount)||amount<1||amount>1000000000){feedback(form,'Enter a valid nickname and whole number of Tables.',true);return;}
  // Reuse the same request identifier after an uncertain network response.
  const key='vatican-transfer:'+activeUser;
  let previous=null;
  try{previous=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
  if(previous&&(previous.recipient!==recipient||previous.amount!==amount)){
    feedback(form,'A previous transfer has an unconfirmed result. Retry that exact recipient and amount before starting another transfer.',true);return;
  }
  if(previous&&typeof previous.id!=='string'){feedback(form,'Transfer retry data is invalid. Contact the site operator.',true);return;}
  pendingTransfer={recipient,amount,id:previous?.id||crypto.randomUUID(),user:activeUser,key};
  $('transfer-summary').textContent='Send T '+amount+' to '+recipient+'?';
  $('transfer-confirm').showModal();
});
$('cancel-send').addEventListener('click',()=>{if(!sending){pendingTransfer=null;$('transfer-confirm').close();}});
$('confirm-send').addEventListener('click',async()=>{
  if(sending||!pendingTransfer||pendingTransfer.user!==activeUser)return;
  const transfer=pendingTransfer,form=$('transfer-form'),token=revision;
  try{sessionStorage.setItem(transfer.key,JSON.stringify({recipient:transfer.recipient,amount:transfer.amount,id:transfer.id}));}
  catch{feedback(form,'Browser storage is unavailable. Transfer was not sent.',true);$('transfer-confirm').close();return;}
  sending=true;$('confirm-send').disabled=true;$('cancel-send').disabled=true;
  try{
    const {data,error,status}=await db.rpc('send_tables',{recipient_name:transfer.recipient,transfer_amount:transfer.amount,client_request_id:transfer.id});
    if(error){
      // Only an explicit database rejection confirms that no transfer was committed.
      const rejected=['Invalid transfer','Invalid recipient','Both accounts must be approved','Insufficient Tables','Not authorized','Request already used'].includes(error.message);
      if(rejected)sessionStorage.removeItem(transfer.key);
      if(token===revision)feedback(form,rejected?error.message:'Transfer outcome unconfirmed. Check history and retry the same nickname and amount.',true);
      return;
    }
    if(!data)throw Error('Missing confirmation');
    sessionStorage.removeItem(transfer.key);
    if(token!==revision)return;
    const {data:sessionData}=await db.auth.getSession();
    if(token!==revision)return;
    await syncSession(sessionData.session,true);
    if(activeUser===transfer.user)feedback(form,'Successfully sent T '+transfer.amount+' to '+transfer.recipient+'.');
  }catch{if(activeUser===transfer.user)feedback(form,'Transfer outcome unconfirmed. Check history and retry the same nickname and amount.',true);}
  finally{sending=false;$('confirm-send').disabled=false;$('cancel-send').disabled=false;pendingTransfer=null;$('transfer-confirm').close();}
});
$('transfer-confirm').addEventListener('cancel',ev=>{if(sending)ev.preventDefault();else pendingTransfer=null;});
async function loadApplications() {
  if(!db||$('approvals').hidden)return;
  const token=++applicationRevision;
  const list=$('application-list'), status=$('application-status');
  list.replaceChildren();status.textContent='Loading applications…';
  try {
    const {data,error}=await db.rpc('list_vatican_pending');
    if(token!==applicationRevision)return;
    if(error)throw error;
    status.textContent=data.length?data.length+' pending application(s)':'No pending applications.';
    for(const row of data) {
      const card=document.createElement('article');card.className='card';
      const name=document.createElement('h3');name.textContent=row.username;
      const date=document.createElement('p');date.textContent='Applied '+new Date(row.created_at).toLocaleDateString();
      const controls=document.createElement('div');controls.className='actions';
      for(const decision of ['approve','reject']){
        const button=document.createElement('button');button.type='button';button.className=decision==='reject'?'secondary':'';
        button.textContent=decision==='approve'?'Approve + 100 T':'Reject';
        button.addEventListener('click',async()=>{
          if(!confirm((decision==='approve'?'Approve and grant 100 Tables to ':'Reject application from ')+row.username+'?'))return;
          controls.querySelectorAll('button').forEach(b=>b.disabled=true);
          status.textContent='Saving decision…';
          try {
            const {error}=await db.rpc('decide_vatican_application',{target_id:row.id,decision});
            if(token!==applicationRevision)return;
            if(error)throw error;
            await loadApplications();
          } catch {
            if(token!==applicationRevision)return;
            status.textContent='Could not save the decision. Refresh to check current application status.';
            controls.querySelectorAll('button').forEach(b=>b.disabled=false);
          }
        });
        controls.append(button);
      }
      card.append(name,date,controls);list.append(card);
    }
  }catch{if(token===applicationRevision)status.textContent='Applications unavailable. Check database setup and permissions.';}
}
$('reload-applications').addEventListener('click',loadApplications);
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
