'use strict';
const $ = id => document.getElementById(id);
const config = window.VATICAN_CONFIG || {};
const ready = Boolean(window.supabase && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.url || '') && config.publishableKey);
const db = ready ? window.supabase.createClient(config.url, config.publishableKey) : null;
let signedIn = false, currentView = 'home', revision = 0, applicationRevision = 0, historyRevision = 0;
let pendingTransfer=null, activeUser=null, sending=false;
let treasuryRevision=0, treasuryBusy=false, treasuryReady=false;
let activeRole=null, governmentTarget=null, governmentBusy=false, governmentRevision=0, auditRevision=0;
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
  $('treasury-tools').hidden=true;treasuryReady=false;treasuryRevision++;
  $('treasury-form').reset();feedback($('treasury-form'),'');
  $('treasury-submit').disabled=true;
  $('treasury-balance').textContent='—';$('treasury-status').textContent='';
  $('department-list').replaceChildren();$('treasury-history').replaceChildren();$('treasury-department').replaceChildren();
  $('government-tools').hidden=true;
  $('government-dialog').close();
  $('government-form').reset();
  $('citizen-list').replaceChildren();
  $('audit-list').replaceChildren();
  $('citizen-status').textContent='';
  $('audit-status').textContent='';
  governmentTarget=null;activeRole=null;governmentRevision++;auditRevision++;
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
  const roles={citizen:'Citizen',head_of_finance:'Head of Finance',president:'Head of State',finance_official:'Finance Official'};
  $('welcome').textContent='Welcome, '+profile.username;
  $('account-state').textContent=profile.status==='approved'?'Approved':profile.status==='frozen'?'Frozen':profile.status==='rejected'?'Rejected':'Pending';
  $('account-role').textContent='Role: '+(roles[profile.role]||'Citizen');
  $('profile-status').textContent=({pending:'Your application is awaiting approval. Banking is unavailable.',approved:'Your account is approved. Your starting balance has been issued.',frozen:'Your account is frozen. Contact a finance official.',rejected:'Your application has not been approved.'})[profile.status]||'Account access unavailable.';
  $('admin').hidden=!(profile.status==='approved'&&['head_of_finance','president','finance_official'].includes(profile.role));
  activeUser=userData.user.id;
  activeRole=profile.role;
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
    $('government-tools').hidden=false;
    $('treasury-tools').hidden=false;
    updateTreasuryFields();
    await Promise.all([loadApplications(),loadGovernmentAccounts(),loadGovernmentAudit(),loadTreasury()]);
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
      name.textContent=({grant:'Starting grant · ',sent:'Sent to ',received:'Received from ',issued:'Currency issued · ',removed:'Currency removed · '})[item.direction]+item.counterparty;
      date.textContent=new Date(item.occurred_at).toLocaleString();date.className='muted';date.style.display='block';
      amount.textContent=(['sent','removed'].includes(item.direction)?'−':'+')+'T '+String(item.amount);amount.style.whiteSpace='nowrap';amount.style.color=['sent','removed'].includes(item.direction)?'var(--ink)':'#176b49';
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
const governmentLabels={issue:'Issue new Tables',remove:'Remove Tables',freeze:'Freeze account',unfreeze:'Unfreeze account',set_role:'Change role'};
const roleLabels={citizen:'Citizen',finance_official:'Finance Official',president:'Head of State',head_of_finance:'Head of Finance'};
function seniorAccess(){return activeUser&&['head_of_finance','president'].includes(activeRole)&&!$('government-tools').hidden;}
async function loadGovernmentAccounts(){
  if(!seniorAccess())return;
  const token=++governmentRevision,status=$('citizen-status'),list=$('citizen-list');
  status.textContent='Loading citizens…';list.replaceChildren();
  try{
    const {data,error}=await db.rpc('finance_admin_accounts',{search_term:$('citizen-filter').value.trim()});
    if(token!==governmentRevision)return;
    if(error)throw error;
    status.textContent=data.length?data.length+' account(s) shown · maximum 200':'No matching accounts.';
    for(const row of data){
      const card=document.createElement('article');card.className='card';
      const name=document.createElement('h3');name.textContent=row.username;
      const detail=document.createElement('p');detail.textContent=(roleLabels[row.role]||row.role)+' · '+row.status;
      const balance=document.createElement('strong');balance.textContent='T '+String(row.balance);
      card.append(name,detail,balance);
      if(['approved','frozen'].includes(row.status)){
        const actions=document.createElement('div');actions.className='actions';
        const manage=document.createElement('button');manage.type='button';manage.textContent='Manage account';
        manage.addEventListener('click',()=>openGovernmentDialog(row));
        actions.append(manage);card.append(actions);
      }
      list.append(card);
    }
  }catch{if(token===governmentRevision)status.textContent='Citizen management unavailable. Check Stage 4 database setup.';}
}
async function loadGovernmentAudit(){
  if(!seniorAccess())return;
  const token=++auditRevision,status=$('audit-status'),list=$('audit-list');
  status.textContent='Loading log…';list.replaceChildren();
  try{
    const {data,error}=await db.rpc('finance_admin_audit');
    if(token!==auditRevision)return;
    if(error)throw error;
    status.textContent=data.length?'Showing latest '+data.length+' government actions.':'No government actions recorded yet.';
    for(const row of data){
      const item=document.createElement('article');item.style.cssText='border-top:1px solid var(--line);padding:12px 0';
      const heading=document.createElement('strong');heading.textContent=(governmentLabels[row.action]||row.action)+' · '+row.subject+(row.amount===null?'':' · T '+row.amount)+(row.new_role?' · '+roleLabels[row.new_role]:'');
      const details=document.createElement('p');details.style.margin='4px 0';details.textContent='Reason: '+row.reason;
      const time=document.createElement('small');time.className='muted';time.textContent='By '+row.actor+' · '+new Date(row.occurred_at).toLocaleString();
      item.append(heading,details,time);list.append(item);
    }
  }catch{if(token===auditRevision)status.textContent='Action log unavailable. Check Stage 4 database setup.';}
}
function setOptions(select,values,labels){
  select.replaceChildren();
  for(const value of values){const opt=document.createElement('option');opt.value=value;opt.textContent=labels[value]||value;select.append(opt);}
}
function updateGovernmentFields(){
  const action=$('government-action').value,money=['issue','remove'].includes(action);
  $('government-amount-wrap').hidden=!money;$('government-amount').required=money;$('government-amount').disabled=!money;
  $('government-role-wrap').hidden=action!=='set_role';$('government-role').required=action==='set_role';$('government-role').disabled=action!=='set_role';
}
function openGovernmentDialog(row){
  if(!seniorAccess()||governmentBusy)return;
  governmentTarget=row;
  const form=$('government-form');form.reset();feedback(form,'');
  const allowed=['issue','remove'];
  if(row.id!==activeUser&&!['head_of_finance','president'].includes(row.role))allowed.push(row.status==='frozen'?'unfreeze':'freeze');
  if(row.id!==activeUser&&row.status==='approved'&&row.role!=='head_of_finance'&&!(activeRole==='president'&&row.role==='president'))allowed.push('set_role');
  setOptions($('government-action'),allowed,governmentLabels);
  setOptions($('government-role'),(activeRole==='head_of_finance'?['citizen','finance_official','president']:['citizen','finance_official']).filter(x=>x!==row.role),roleLabels);
  $('government-target').textContent=row.username+' · '+roleLabels[row.role]+' · T '+row.balance;
  updateGovernmentFields();$('government-dialog').showModal();
}
$('government-action').addEventListener('change',updateGovernmentFields);
$('government-cancel').addEventListener('click',()=>{if(!governmentBusy){governmentTarget=null;$('government-dialog').close();}});
$('government-dialog').addEventListener('cancel',ev=>{if(governmentBusy)ev.preventDefault();else governmentTarget=null;});
$('citizen-search').addEventListener('submit',ev=>{ev.preventDefault();loadGovernmentAccounts();});
$('reload-audit').addEventListener('click',loadGovernmentAudit);
$('government-form').addEventListener('submit',async ev=>{
  ev.preventDefault();
  if(!seniorAccess()||!governmentTarget||governmentBusy)return;
  const form=ev.currentTarget,actor=activeUser,target=governmentTarget,action=$('government-action').value;
  const amount=['issue','remove'].includes(action)?Number($('government-amount').value):null;
  const role=action==='set_role'?$('government-role').value:null;
  const reason=$('government-reason').value.trim();
  if((amount!==null&&(!Number.isSafeInteger(amount)||amount<1||amount>1000000000))||reason.length<3||reason.length>200){feedback(form,'Enter a valid amount and a reason of 3–200 characters.',true);return;}
  const payload={target_id:target.id,action_name:action,table_amount:amount,requested_role:role,action_reason:reason};
  const key='vatican-government:'+actor;
  let prior=null;
  try{prior=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
  if(prior&&JSON.stringify(prior.payload)!==JSON.stringify(payload)){feedback(form,'An earlier action has an unconfirmed result. Retry the identical action, amount, role and reason in this tab first.',true);return;}
  const request=prior?.id||crypto.randomUUID();
  if(!confirm(governmentLabels[action]+' for '+target.username+(amount===null?'':' · T '+amount)+(role?' · '+roleLabels[role]:'')+'?'))return;
  try{sessionStorage.setItem(key,JSON.stringify({id:request,payload}));}catch{feedback(form,'Browser storage unavailable. No action was sent.',true);return;}
  governmentBusy=true;const token=revision;
  const controls=[...form.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);feedback(form,'Saving action…');
  try{
    const {data,error}=await db.rpc('finance_admin_action',{...payload,client_request_id:request});
    if(error){
      const rejected=['Not authorized','Invalid action','Invalid amount','Invalid role','Account unavailable','Request already used','Balance limit exceeded','Insufficient Tables','Protected account','Account status changed','Role unchanged'].includes(error.message);
      if(rejected)sessionStorage.removeItem(key);
      if(token===revision)feedback(form,rejected?error.message:'Action outcome unconfirmed. Retry the identical action in this tab.',true);
      return;
    }
    if(!data)throw Error('Missing confirmation');
    sessionStorage.removeItem(key);
    if(activeUser!==actor)return;
    $('government-dialog').close();
    const {data:sessionData}=await db.auth.getSession();
    if(activeUser!==actor)return;
    await syncSession(sessionData.session,true);
    if(activeUser===actor)$('citizen-status').textContent='Action saved successfully. See the government log.';
  }catch{if(activeUser===actor)feedback(form,'Action outcome unconfirmed. Check the log and retry the identical action.',true);}
  finally{governmentBusy=false;controls.forEach(b=>b.disabled=false);}
});
const treasuryLabels={issue:'Issue Tables into treasury',remove:'Remove Tables from treasury',create_department:'Create department',allocate:'Allocate funds',return:'Return unused funds',pay_treasury:'Treasury payment',pay_department:'Department payment'};
function updateTreasuryFields(){
  const action=$('treasury-action').value;
  for(const [name,visible] of [['name',action==='create_department'],['department',['allocate','return','pay_department'].includes(action)],['recipient',['pay_treasury','pay_department'].includes(action)],['amount',action!=='create_department']]){
    $('treasury-'+name+'-wrap').hidden=!visible;
    $('treasury-'+name).required=visible;$('treasury-'+name).disabled=!visible;
  }
  $('treasury-submit').disabled=!treasuryReady||treasuryBusy||(!$('treasury-department-wrap').hidden&&!$('treasury-department').value);
}
async function loadTreasury(){
  if(!seniorAccess()||$('treasury-tools').hidden)return;
  const token=++treasuryRevision,status=$('treasury-status'),list=$('department-list'),history=$('treasury-history'),select=$('treasury-department'),selected=select.value;
  treasuryReady=false;updateTreasuryFields();status.textContent='Loading treasury…';
  try{
    const {data,error}=await db.rpc('treasury_snapshot');
    if(token!==treasuryRevision)return;
    if(error||!data)throw Error('Unavailable');
    $('treasury-balance').textContent='T '+String(data.balance);
    list.replaceChildren();history.replaceChildren();select.replaceChildren();
    for(const d of data.departments){
      const option=document.createElement('option');option.value=d.id;option.textContent=d.name;select.append(option);
      const card=document.createElement('article');card.className='card';
      const name=document.createElement('h3');name.textContent=d.name;
      const available=document.createElement('strong');available.textContent='T '+d.balance+' remaining';
      const detail=document.createElement('p');detail.textContent='Allocated: T '+d.allocated+' · Spent: T '+d.spent+' · Returned: T '+d.returned;
      card.append(name,available,detail);list.append(card);
    }
    if([...select.options].some(o=>o.value===selected))select.value=selected;
    status.textContent=data.departments.length?data.departments.length+' department(s)':'No departments yet. Create one using the form.';
    for(const item of data.history){
      const entry=document.createElement('article');entry.style.cssText='border-top:1px solid var(--line);padding:12px 0';
      const title=document.createElement('strong');title.textContent=(treasuryLabels[item.action]||item.action)+(item.department?' · '+item.department:'')+(item.recipient?' · '+item.recipient:'')+(item.payload.amount===null?'':' · T '+item.payload.amount);
      const reason=document.createElement('p');reason.style.margin='4px 0';reason.textContent='Reason: '+item.payload.reason;
      const date=document.createElement('small');date.className='muted';date.textContent='By '+item.actor+' · '+new Date(item.created_at).toLocaleString();
      entry.append(title,reason,date);history.append(entry);
    }
    if(!data.history.length)history.textContent='No treasury activity yet.';
    treasuryReady=true;updateTreasuryFields();
  }catch{if(token===treasuryRevision){status.textContent='Treasury unavailable. Run Stage 5 SQL in Supabase.';treasuryReady=false;updateTreasuryFields();}}
}
$('treasury-action').addEventListener('change',updateTreasuryFields);
$('treasury-department').addEventListener('change',updateTreasuryFields);
$('reload-treasury').addEventListener('click',loadTreasury);
$('treasury-form').addEventListener('submit',async ev=>{
  ev.preventDefault();if(!seniorAccess()||!treasuryReady||treasuryBusy)return;
  const form=ev.currentTarget,actor=activeUser,action=$('treasury-action').value;
  const amount=action==='create_department'?null:Number($('treasury-amount').value);
  const department=['allocate','return','pay_department'].includes(action)?$('treasury-department').value:null;
  const name=action==='create_department'?$('treasury-name').value.trim():null;
  const recipient=['pay_treasury','pay_department'].includes(action)?$('treasury-recipient').value.trim().toLowerCase():null;
  const reason=$('treasury-reason').value.trim();
  if((amount!==null&&(!Number.isSafeInteger(amount)||amount<1||amount>1000000000))||(name!==null&&!/^[A-Za-z0-9][A-Za-z0-9 &-]{2,59}$/.test(name))||(recipient!==null&&!/^[a-z0-9_]{3,24}$/.test(recipient))||reason.length<3||reason.length>200){feedback(form,'Check amount, name, nickname and reason.',true);return;}
  const payload={action_name:action,table_amount:amount,department_key:department,department_name:name,recipient_name:recipient,action_reason:reason};
  const key='vatican-treasury:'+actor;
  let previous=null;try{previous=JSON.parse(sessionStorage.getItem(key)||'null');}catch{}
  if(previous&&JSON.stringify(previous.payload)!==JSON.stringify(payload)){feedback(form,'An earlier action is unconfirmed. Retry the exact same action and reason in this tab.',true);return;}
  const request=previous?.id||crypto.randomUUID();
  if(!confirm(treasuryLabels[action]+(amount===null?'':' · T '+amount)+(name?' · '+name:'')+(department?' · '+$('treasury-department').selectedOptions[0]?.textContent:'')+(recipient?' · '+recipient:'')+'?'))return;
  try{sessionStorage.setItem(key,JSON.stringify({id:request,payload}));}catch{feedback(form,'Browser storage unavailable. No action sent.',true);return;}
  treasuryBusy=true;updateTreasuryFields();feedback(form,'Saving action…');
  try{
    const {data,error}=await db.rpc('treasury_action',{...payload,client_request_id:request});
    if(error){
      const rejected=['Not authorized','Invalid action','Invalid department name','Invalid amount','Invalid recipient','Request already used','Balance limit exceeded','Department unavailable','Department limit reached','Department already exists','Insufficient treasury funds','Insufficient department funds'].includes(error.message);
      if(rejected)sessionStorage.removeItem(key);
      if(activeUser===actor)feedback(form,rejected?error.message:'Outcome unconfirmed. Check history and retry the identical action.',true);
      return;
    }
    if(!data)throw Error('Missing confirmation');
    sessionStorage.removeItem(key);
    if(activeUser!==actor)return;
    form.reset();updateTreasuryFields();
    const {data:sessionData}=await db.auth.getSession();
    if(activeUser!==actor)return;
    await syncSession(sessionData.session,true);
    if(activeUser===actor)feedback(form,'Treasury action saved.');
  }catch{if(activeUser===actor)feedback(form,'Outcome unconfirmed. Check history and retry the identical action.',true);}
  finally{treasuryBusy=false;updateTreasuryFields();}
});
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
