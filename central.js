/* Central account and catalog integration; the static / local prototype remains usable.
 * Only a project's publishable key is used. SQL RLS and RPCs enforce permissions.
 */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const config = window.WP_CENTRAL_CONFIG || {};
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.url || '') &&
    (/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey || '') ||
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(config.publishableKey || ''));
  let client, session, role = 'viewer', hooks, drafts = [], publicRows = [], busy = false, generation = 0, initialized = false;
  const bucket = 'wp-originals';
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const say = (s,kind='') => {
    for(const id of ['centralStatus','accountStatus']){
      const n=el(id); n.textContent=s;
      n.classList.toggle('central-error',kind==='error');n.classList.toggle('central-success',kind==='success');
    }
  };
  const canSave = () => !!session && ['admin','contributor'].includes(role);
  const canPublish = () => !!session && role === 'admin';
  const unwrap = ({data,error}) => {if(error)throw Error(error.message || String(error));return data;};
  const uuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v || '') ? v : null;
  const redirect = () => location.origin+location.pathname;
  // Reject a legacy JWT with a non-anon role before passing it to the browser SDK.
  function safeKey() {
    if(config.publishableKey.startsWith('sb_publishable_'))return true;
    try {return JSON.parse(atob(config.publishableKey.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon'}catch{return false;}
  }

  // Profile is personal to the current authenticated session. Identity metadata is
  // presentation-only; authorization still comes solely from wp_my_role / RLS.
  let profileReady=false, profileHistory={count:null,items:[],status:''}, profileRequest=0;
  const labelRole=r=>({admin:'Administrator',contributor:'Contributor',viewer:'Viewer'})[r]||'Viewer';
  const formatDate=v=>{if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});};
  function profileName(u){
    const m=u?.user_metadata||{};
    return [m.full_name,m.name,m.preferred_username].find(x=>typeof x==='string'&&x.trim())?.trim().slice(0,100)||u?.email?.split('@')[0]||'Member';
  }
  function profileAvatar(u){
    if(!u)return '';
    const m=u.user_metadata||{};
    try {const url=new URL(m.avatar_url||m.picture||'');
      return url.protocol==='https:' && /^(?:[a-z0-9-]+\.)*googleusercontent\.com$/i.test(url.hostname) && !url.username && !url.password?url.href:'';
    }catch{return '';}
  }
  function setAvatar(id,u,name){
    const target=el(id);if(!target)return;
    const initials=Array.from(name.split(/\s+/).filter(Boolean).slice(0,2).map(x=>Array.from(x)[0]||'').join('').toUpperCase()).slice(0,3).join('')||'?';
    const text=target.querySelector('span'), img=target.querySelector('img');
    text.textContent=initials;const url=profileAvatar(u);
    if(url){if(img.getAttribute('src')!==url){img.classList.add('hidden');text.classList.remove('hidden');img.src=url;}}
    else {img.removeAttribute('src');img.classList.add('hidden');text.classList.remove('hidden');}
  }
  function paintProfile(){
    const u=session?.user, name=u?profileName(u):'';
    if(!el('accountName')){el('accountOpen').textContent=u?'Account · '+role:'Sign in';el('accountIdentity').textContent=u?(u.email||'')+' · '+role:'Not signed in';return;}
    el('accountOpen').setAttribute('aria-label',u?'Your account: '+name:'Sign in');el('accountHeaderName').textContent=u?name:'Sign in';el('accountHeaderRole').textContent=u?labelRole(role):'';
    el('accountHeaderAvatar').classList.toggle('hidden',!u);el('accountHeaderRole').classList.toggle('hidden',!u);
    el('accountIdentity').textContent=u?'':'Not signed in';el('accountIdentity').classList.toggle('hidden',!!u);
    setAvatar('accountHeaderAvatar',u,name);setAvatar('accountProfileAvatar',u,name);
    el('accountName').textContent=name;el('accountEmailView').textContent=u?.email||'—';
    el('accountRoleView').textContent=labelRole(role);
    const providers=Array.isArray(u?.app_metadata?.providers)?u.app_metadata.providers:[u?.app_metadata?.provider].filter(Boolean);
    el('accountProviderView').textContent=providers.map(p=>({google:'Google',facebook:'Facebook',email:'Email / password'})[p]||String(p)).join(', ')||'—';
    el('accountCreatedView').textContent=formatDate(u?.created_at);el('accountLastSignInView').textContent=formatDate(u?.last_sign_in_at);
    el('accountVerifiedView').textContent=u?.email_confirmed_at?'Verified':'Unverified';
    const own=u&&profileReady?drafts.filter(d=>d.owner_id===u.id):[];
    el('profileDraftCount').textContent=u&&profileReady?String(own.length):'—';
    el('profileRevisionCount').textContent=canPublish()&&profileHistory.count!==null?String(profileHistory.count):'—';
    el('profileRevisionHint').textContent=canPublish()?(profileHistory.status||'Published by you, not all contributions'):'Publication history is available to administrators';
    const events=[...own.map(d=>({title:d.record?.title||'Untitled photograph',when:d.updated_at,kind:'Private draft updated'})),...(canPublish()?profileHistory.items.map(r=>({title:r.record?.title||'Untitled photograph',when:r.published_at,kind:'Published revision'})):[])].sort((a,b)=>Date.parse(b.when)-Date.parse(a.when)).slice(0,5);
    const list=el('profileActivity');list.replaceChildren();
    if(!events.length){const p=document.createElement('p');p.className='muted';p.textContent=profileReady?'No recorded catalog activity yet.':'Activity not loaded.';list.append(p);}
    else events.forEach(e=>{const row=document.createElement('div');row.className='profile-event';const title=document.createElement('strong');title.textContent=e.title;const desc=document.createElement('small');desc.textContent=e.kind+' · '+formatDate(e.when);row.append(title,desc);list.append(row);});
  }
  async function refreshProfileHistory(){
    const request=++profileRequest, token=generation, uid=session?.user?.id;
    if(!el('accountName')||!uid||!canPublish()){profileHistory={count:null,items:[],status:''};paintProfile();return;}
    profileHistory={count:null,items:[],status:'Loading…'};paintProfile();
    try {const result=await client.from('wp_revisions').select('id,record,published_at',{count:'exact'}).eq('actor',uid).order('published_at',{ascending:false}).limit(5);
      if(request!==profileRequest||token!==generation||uid!==session?.user?.id)return;
      const items=unwrap(result)||[];profileHistory={count:typeof result.count==='number'?result.count:null,items,status:''};
    }catch{if(request!==profileRequest||token!==generation)return;profileHistory={count:null,items:[],status:'Publication history unavailable'};}
    paintProfile();
  }

  let usersToken=0, usersOffset=0, usersBusy=false, usersMore=false;
  const userDialog=()=>el('usersDialog');
  function closeUsers(){
    ++usersToken;usersBusy=false;usersOffset=0;usersMore=false;
    if(userDialog()?.open)userDialog().close();
    el('usersList')?.replaceChildren();el('roleHistoryList')?.replaceChildren();
  }
  function paintUserControls(){
    ['accountManageUsers','centralManageUsers'].forEach(id=>el(id)?.classList.toggle('hidden',!canPublish()));
    if(!canPublish()&&userDialog()?.open)closeUsers();
  }
  function activeUsers(t,g){return t===usersToken&&g===generation&&canPublish()&&userDialog().open}
  function userButtons(){
    el('usersPrevious').disabled=usersBusy||!usersOffset;el('usersNext').disabled=usersBusy||!usersMore;
    el('usersRefresh').disabled=usersBusy;
  }
  function addText(parent,tag,value){const n=document.createElement(tag);n.textContent=value;parent.append(n);return n}
  async function loadUsers(offset=usersOffset,notice=''){
    if(!canPublish()||!userDialog().open||usersBusy)return;
    const t=++usersToken,g=generation;usersBusy=true;usersOffset=Math.max(0,offset);usersMore=false;userButtons();
    el('usersList').replaceChildren();el('roleHistoryList').replaceChildren();el('usersStatus').textContent='Loading accounts…';
    try{
      const rows=unwrap(await client.rpc('wp_list_users',{p_offset:usersOffset}))||[];
      if(!activeUsers(t,g))return;
      usersMore=rows.length>50;
      for(const u of rows.slice(0,50)){
        const row=document.createElement('article');row.className='central-row role-user-row';
        const info=document.createElement('div');info.className='role-user-ident';
        const self=u.user_id===session.user.id;
        addText(info,'strong',(u.display_name||u.email||'Account')+(self?' (you)':''));
        addText(info,'small',u.email||'No email');
        addText(info,'small',labelRole(u.role)+' · '+(u.verified?'Verified':'Unverified')+' · Joined '+formatDate(u.created_at));
        if(self)addText(info,'small','Your own role is protected.');
        const actions=document.createElement('div');actions.className='bar role-user-actions';
        const select=document.createElement('select');select.setAttribute('aria-label','Role for '+(u.email||'account'));
        for(const value of ['viewer','contributor','admin']){
          const option=document.createElement('option');option.value=value;option.textContent=labelRole(value);
          option.disabled=!u.verified&&value!=='viewer';select.append(option);
        }
        select.value=u.role;select.disabled=self;
        const save=document.createElement('button');save.type='button';save.textContent='Save role';save.className='primary';save.disabled=true;
        select.onchange=()=>{save.disabled=self||select.value===u.role};
        save.onclick=()=>changeUserRole(u,select.value);
        actions.append(select,save);row.append(info,actions);el('usersList').append(row);
      }
      el('usersStatus').textContent=(notice?notice+' ':'')+(rows.length?'Showing '+(usersOffset+1)+'–'+(usersOffset+Math.min(rows.length,50))+' registered accounts.':'No accounts on this page.');
      try{
        const history=unwrap(await client.rpc('wp_list_role_changes'))||[];
        if(!activeUsers(t,g))return;
        const list=el('roleHistoryList');
        if(!history.length)addText(list,'p','No role changes recorded through this interface yet.');
        history.forEach(r=>{
          const item=document.createElement('div');item.className='profile-event';
          addText(item,'strong',r.target_email+' · '+labelRole(r.previous_role)+' → '+labelRole(r.new_role));
          addText(item,'small','Changed by '+r.actor_email+' · '+new Date(r.changed_at).toLocaleString());list.append(item);
        });
      }catch(e){if(activeUsers(t,g))addText(el('roleHistoryList'),'p','Unable to load history: '+e.message)}
    }catch(e){if(activeUsers(t,g))el('usersStatus').textContent=(notice?notice+' ':'')+'Unable to load users: '+e.message}
    finally{if(activeUsers(t,g)){usersBusy=false;userButtons()}}
  }
  async function changeUserRole(u,next){
    if(!canPublish()||usersBusy||u.user_id===session.user.id||next===u.role||!['viewer','contributor','admin'].includes(next))return;
    if(!confirm('Change '+(u.email||'this account')+' from '+labelRole(u.role)+' to '+labelRole(next)+'?'+(next==='admin'?' This grants full publication and user-management rights.':'')))return;
    usersBusy=true;const t=++usersToken,g=generation;userButtons();
    el('usersList').querySelectorAll('button,select').forEach(b=>b.disabled=true);
    el('usersStatus').textContent='Saving role…';let notice;
    try{unwrap(await client.rpc('wp_set_user_role',{p_user:u.user_id,p_role:next,p_expected:u.role}));notice='Role saved: '+labelRole(next)+'.'}
    catch(e){notice='Role not saved: '+e.message}
    if(activeUsers(t,g)){usersBusy=false;await loadUsers(usersOffset,notice)}
  }
  function openUsers(){
    if(!canPublish())return;
    if(el('accountDialog').open)el('accountDialog').close();
    if(!userDialog().open)userDialog().showModal();
    loadUsers(0);
  }


  // A local preflight mirrors the server's publication rules; the RPC remains authoritative.
  const approvedRights=new Set(['Public domain','CC0','CC BY','CC BY-SA','Own copyright','Permission granted']);
  const nonempty=v=>String(v??'').trim().length>0;
  const validUrl=v=>{try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)&&!!u.hostname}catch{return false}};
  const validPosition=(a,b)=>nonempty(a)&&nonempty(b)&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a))<=90&&Math.abs(Number(b))<=180;
  const validReviewDate=v=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v||''))return false;
    const d=new Date(v+'T00:00:00Z');
    return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v&&v<=new Date().toISOString().slice(0,10);
  };
  // One validation checklist for central publication and the live editor.
  // Asset flags describe either stored files (central) or selected local files (editor).
  function reviewChecks(r,{historical=false,modern=false}={}){
    const issues=[],linkOnly=r.storageMode==='Link only'||r.rights==='External link only';
    const add=(fields,message)=>issues.push({fields,message});
    if(!nonempty(r.title))add(['title'],'Add a photograph title.');
    if(!validPosition(r.lat,r.lng)&&!validPosition(r.slat,r.slng))add(['lat','lng','slat','slng'],'Set a valid camera viewpoint or subject location.');
    if(linkOnly){
      if(!validUrl(r.source))add(['source'],'Link-only records require the original source URL.');
      if(historical||nonempty(r.url))add(['removeHistorical','url','storageMode'],'Remove the historical image and direct image URL for link-only publication.');
    }else{
      if(!approvedRights.has(r.rights))add(['rights'],'Select an approved image license or Link only; unknown copyright does not permit hosted publication.');
      if(r.rightsReview!=='Verified')add(['rightsReview'],'Set Rights review to Verified only after checking the evidence.');
      if(!validReviewDate(r.rightsCheckedAt))add(['rightsCheckedAt'],'Enter a valid Review date (not in the future).');
      if(!nonempty(r.rightsEvidence))add(['rightsEvidence'],'Add Rights evidence.');
      if(r.rights!=='Own copyright'&&!validUrl(r.source))add(['source'],'Add the original Source URL.');
      if(['CC0','CC BY','CC BY-SA'].includes(r.rights)&&!validUrl(r.licenseUrl))add(['licenseUrl'],'Add the exact License URL.');
      if(['CC BY','CC BY-SA','Permission granted'].includes(r.rights)&&!nonempty(r.credit))add(['credit'],'Add attribution or permission terms.');
      if(r.rights==='Permission granted'&&(!['Public display and AR only','Public display, AR, storage and offline redistribution'].includes(r.permissionScope)||(r.storageMode==='Hosted original'&&r.permissionScope!=='Public display, AR, storage and offline redistribution')))add(['permissionScope'],'Permission must cover display and intended storage.');
      if(r.storageMode==='Hosted original'){if(!historical)add(['file'],'Upload the historical original and save centrally.');}
      else if(r.storageMode==='External image'){
        if(historical)add(['removeHistorical','storageMode'],'External image mode requires removal of the hosted original.');
        if(!validUrl(r.url))add(['url'],'Enter a valid permitted external image URL.');
      }else add(['storageMode'],'Select a valid storage mode.');
    }
    if(nonempty(r.source)&&!validUrl(r.source)&&!issues.some(i=>i.fields.includes('source')))add(['source'],'Enter a valid source URL.');
    if(modern){
      if(!['Own copyright','Permission granted','Public domain'].includes(r.modernRights))add(['modernRights'],'Select valid contemporary image rights.');
      if(r.modernRights==='Permission granted'){
        if(!nonempty(r.modernCredit))add(['modernCredit'],'Add contemporary image attribution.');
        if(!nonempty(r.modernNotes))add(['modernNotes'],'Add contemporary image permission evidence.');
      }
    }
    return issues;
  }
  function publishIssues(d){
    const issues=reviewChecks(d.record||{},{historical:!!d.historical_path,modern:!!d.modern_path}).map(i=>i.message);
    const local=hooks?.localRecord?.(d.id);
    if(local&&local.cloudSavedRevision!==local.revision&&local.syncedRevision!==local.revision)issues.push(local.cloudDraftVersion===d.version?'Local edits are newer. Save them centrally first.':'The local and central copies differ. Reconcile local changes before publishing.');
    return [...new Set(issues)];
  }
  function centralDraftRow(d){
    const r=d.record||{},issues=publishIssues(d),blocked=issues.length>0;
    const review=r.storageMode==='Link only'||r.rights==='External link only'?'Link only':r.rightsReview||'Pending';
    return '<article class="central-row central-draft-row"><div class="central-draft-info"><strong>'+esc(r.title||'Untitled photograph')+'</strong><div class="central-draft-badges"><span class="central-draft-state">Publication: Draft</span><span class="central-review-state '+(review==='Verified'?'verified':'')+'">Copyright review: '+esc(review)+'</span></div><small>'+esc(r.siteName||'')+(r.siteName?' · ':'')+esc(r.rights||'Unknown rights')+'</small><small>Saved centrally '+esc(new Date(d.updated_at).toLocaleString())+'</small><div class="central-preflight '+(blocked?'blocked':'ready')+'"><strong>'+ (blocked?'Not ready to publish':'Ready for publication')+'</strong>'+ (blocked?'<ul>'+issues.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><small>Open Edit copy, complete the fields, then Save centrally.</small>':'<small>Administrator checks and confirms before publication.</small>')+'</div></div><div class="bar"><button data-central-action="edit" data-id="'+esc(d.id)+'">Edit copy</button>'+(canPublish()?'<button class="primary" data-central-action="publish" data-id="'+esc(d.id)+'" '+(blocked?'disabled data-publish-blocked="true" title="Complete the publication requirements first"':'')+'>Publish</button>':'')+'<button data-central-action="discard" data-id="'+esc(d.id)+'">Discard central draft</button></div></article>';
  }

  function paint() {
    const enabled = !!client;
    paintProfile();paintUserControls();
    el('centralIdentity').textContent = session ? session.user.email+' · '+role : (configured?'Sign in to use the central catalog.':'Central catalog awaiting setup. Local drafts and JSON export still work.');
    el('accountAuth').classList.toggle('hidden',!enabled || !!session);
    el('accountSigned').classList.toggle('hidden',!session);
    el('centralSignIn').classList.toggle('hidden',!!session);
    el('centralReload').disabled = busy || !canSave();
    el('centralHistoryReload').classList.toggle('hidden',!canPublish());
    el('centralGoogle').classList.toggle('hidden',!config.google);
    el('centralFacebook').classList.toggle('hidden',!config.facebook);
    el('centralDraftList').innerHTML = !canSave() ? (session?'This account has browsing access. An administrator must grant contributor or administrator permission.':'') :
      drafts.length ? drafts.map(centralDraftRow).join('') :
      '<p class="muted">No central drafts yet. Use “Save centrally” on a local draft below.</p>';
    el('centralDraftList').querySelectorAll('button').forEach(b=>b.disabled=busy||b.hasAttribute('data-publish-blocked'));
    if(!canPublish())el('centralHistory').innerHTML='';
    hooks?.refreshButtons?.();
  }
  async function run(f) {
    if(busy)return false;
    busy=true;paint();
    try {return await f()} catch(e){say(e.message || String(e),'error');return false} finally {busy=false;paint()}
  }
  async function readAll(table, columns, order='id') {
    const all=[];
    for(let offset=0;;) {
      const rows=unwrap(await client.from(table).select(columns).order(order).range(offset,offset+199))||[];
      all.push(...rows);
      if(rows.length<200)return all;
      offset+=200;
    }
  }
  async function referenceList(){
    if(!canSave())throw Error('Contributor permission required.');
    const token=generation;
    const rows=await readAll('wp_reference_catalog','id,kind,name,creator_id,details,revision,updated_at');
    if(token!==generation||!canSave())throw Error('Account changed; reload sources.');
    return rows;
  }
  async function saveReference(record,expected){
    if(!canPublish())throw Error('Administrator permission required.');
    const token=generation;
    const payload={kind:record.kind,name:record.name,creator_id:record.creator_id||null,details:record.details,revision:crypto.randomUUID(),updated_at:new Date().toISOString()};
    let result;
    if(expected) result=unwrap(await client.from('wp_reference_catalog').update(payload).eq('id',record.id).eq('revision',expected).select('id,revision'));
    else result=unwrap(await client.from('wp_reference_catalog').insert({id:record.id,...payload}).select('id,revision'));
    if(token!==generation||!canPublish())throw Error('Account changed; reload sources to check whether save completed.');
    if(!result?.length)throw Error('This source changed or is unavailable. Reload before editing.');
    return result[0];
  }
  async function publicRecords() {
    if(!client)return [];
    const rows=await readAll('wp_photos','id,revision,record,historical_path,modern_path,published_at');
    const paths=[...new Set(rows.flatMap(r=>[r.historical_path,r.modern_path]).filter(Boolean))], urls=new Map();
    // Signed URLs expire; cache only metadata in application memory, renew on refresh.
    for(let i=0;i<paths.length;i+=50) {
      const signed=unwrap(await client.storage.from(bucket).createSignedUrls(paths.slice(i,i+50),3600))||[];
      signed.forEach(x=>{if(x.path && x.signedUrl && !x.error)urls.set(x.path,x.signedUrl)});
    }
    publicRows=rows;
    return rows.map(r=>({...r.record,id:r.id,revision:r.revision,history:[],image:'',modernImage:'',
      _cloudHistoricalUrl:urls.get(r.historical_path)||'',_cloudModernUrl:urls.get(r.modern_path)||'',
      _centralPublic:true}));
  }
  async function reviewRecords() {
    if(!canPublish())throw Error('Administrator only.');
    const my=generation;
    const rows=await readAll('wp_drafts','id,owner_id,version,base_revision,record,historical_path,modern_path,updated_at');
    if(my!==generation||!canPublish())throw Error('Account changed. Reopen Review Map.');
    const paths=[...new Set(rows.flatMap(r=>[r.historical_path,r.modern_path]).filter(Boolean))],urls=new Map();
    for(let i=0;i<paths.length;i+=50){
      const result=unwrap(await client.storage.from(bucket).createSignedUrls(paths.slice(i,i+50),3600))||[];
      if(my!==generation||!canPublish())throw Error('Account changed. Reopen Review Map.');
      result.forEach(x=>{if(x.path&&x.signedUrl&&!x.error)urls.set(x.path,x.signedUrl)});
    }
    drafts=rows;
    return rows.map(d=>({...d.record,id:d.id,revision:d.version,history:[],image:d.historical_path?'':(d.record.image||''),modernImage:d.modern_path?'':(d.record.modernImage||''),
      _cloudHistoricalUrl:urls.get(d.historical_path)||'',_cloudModernUrl:urls.get(d.modern_path)||'',
      _state:'centralDraft',_centralDraft:true}));
  }
  async function editDraft(id){
    if(!canPublish())throw Error('Administrator only.');
    const my=generation;
    const rows=unwrap(await client.from('wp_drafts').select('id,owner_id,version,base_revision,record,historical_path,modern_path,updated_at').eq('id',id).limit(1))||[];
    if(my!==generation||!canPublish())throw Error('Account changed.');
    if(!rows.length)throw Error('Draft no longer exists. Refresh Review Map.');
    await editCloud(rows[0]);
  }
  async function loadDrafts() {
    const my=generation;
    if(!canSave()){drafts=[];profileReady=true;paint();return;}
    const rows=await readAll('wp_drafts','id,owner_id,version,base_revision,record,historical_path,modern_path,updated_at');
    if(my!==generation)return;
    drafts=rows;profileReady=true;paint();
  }
  async function accountChanged(next) {
    closeUsers();
    const sameUser=!!next?.user?.id&&session?.user?.id===next.user.id;
    const token=++generation;session=next;hooks?.positionAccountChanged?.();if(!sameUser)role='viewer';drafts=[];profileReady=false;profileHistory={count:null,items:[],status:''};++profileRequest;paint();
    try {
      if(session){
        const myRole=unwrap(await client.rpc('wp_my_role'))||'viewer';
        if(token!==generation)return;
        role=['admin','contributor'].includes(myRole)?myRole:'viewer';
        paint();
        await loadDrafts();
        if(el('accountDialog').open)await refreshProfileHistory();
      }
      if(token!==generation)return;
      say(session?'Signed in · '+role:'Not signed in. Public photographs remain available.');
      await hooks.refreshPublic();
    }catch(e){if(token===generation){role='viewer';drafts=[];say('Central catalog: '+e.message);}}
    finally {if(token===generation){paint();if(el('accountDialog').open&&canSuggest())hooks?.refreshPositionProfile?.();}}
  }
  async function init(h) {
    hooks=h;
    if(initialized)return;initialized=true;
    ['accountHeaderAvatar','accountProfileAvatar'].forEach(id=>{const a=el(id);if(!a)return;const img=a.querySelector('img'),fallback=a.querySelector('span');img.onload=()=>{if(img.getAttribute('src')){img.classList.remove('hidden');fallback.classList.add('hidden');}};img.onerror=()=>{img.classList.add('hidden');fallback.classList.remove('hidden');};});
    el('accountOpen').onclick=()=>{if(!el('accountDialog').open)el('accountDialog').showModal();if(session)refreshProfileHistory();};
    if(el('profileRefresh'))el('profileRefresh').onclick=()=>run(async()=>{if(session)await accountChanged(session);});
    el('accountClose').onclick=()=>el('accountDialog').close();
    if(userDialog()){
    el('accountManageUsers').onclick=openUsers;el('centralManageUsers').onclick=openUsers;
    el('usersClose').onclick=closeUsers;userDialog().addEventListener('close',()=>{if(!userDialog().open)closeUsers()});
    el('usersRefresh').onclick=()=>loadUsers(0);el('usersPrevious').onclick=()=>loadUsers(usersOffset-50);el('usersNext').onclick=()=>loadUsers(usersOffset+50);
    }
    el('centralSignIn').onclick=el('accountOpen').onclick;
    el('accountSignIn').onclick=()=>run(async()=>{
      const email=el('accountEmail').value.trim(),password=el('accountPassword').value;
      if(!email||!password)throw Error('Enter email and password.');
      unwrap(await client.auth.signInWithPassword({email,password}));
      el('accountPassword').value='';el('accountDialog').close();
    });
    el('accountSignUp').onclick=()=>run(async()=>{
      const email=el('accountEmail').value.trim(),password=el('accountPassword').value;
      if(!email||password.length<8)throw Error('Enter an email and a password of at least 8 characters.');
      const data=unwrap(await client.auth.signUp({email,password,options:{emailRedirectTo:redirect()}}));
      el('accountPassword').value='';say(data.session?'Account created.':'Check your email to confirm your new account.');
    });
    el('accountReset').onclick=()=>run(async()=>{
      const email=el('accountEmail').value.trim();if(!email)throw Error('Enter your email address first.');
      unwrap(await client.auth.resetPasswordForEmail(email,{redirectTo:redirect()}));say('If the account exists, a password recovery email will be sent.');
    });
    el('accountSignOut').onclick=()=>run(async()=>{unwrap(await client.auth.signOut());el('accountDialog').close()});
    for(const [id,provider] of [['centralGoogle','google'],['centralFacebook','facebook']])el(id).onclick=()=>run(async()=>unwrap(await client.auth.signInWithOAuth({provider,options:{redirectTo:redirect()}})));
    el('centralReload').onclick=()=>run(async()=>{await loadDrafts();await hooks.refreshPublic();say('Central catalog refreshed.')});
    el('centralHistoryReload').onclick=()=>run(loadHistory);
    el('centralDraftList').onclick=e=>{const b=e.target.closest('[data-central-action]');if(!b)return;const d=drafts.find(x=>x.id===b.dataset.id);if(!d)return;run(async()=>{
      if(b.dataset.centralAction==='edit')await editCloud(d);
      else if(b.dataset.centralAction==='publish')await publish(d);
      else if(b.dataset.centralAction==='discard'&&confirm('Discard this central draft? Local copies and published revisions will not be deleted.')){
        unwrap(await client.rpc('wp_discard_draft',{p_id:d.id,p_expected:d.version}));await loadDrafts();say('Central draft discarded.');
      }
    })};
    el('centralHistory').onclick=e=>{const b=e.target.closest('[data-restore]');if(!b)return;run(async()=>{
      if(!confirm('Restore this published revision as a new private draft? It will not replace the public version until reviewed and published.'))return;
      unwrap(await client.rpc('wp_restore_revision',{p_id:b.dataset.id,p_revision:b.dataset.restore}));await loadDrafts();say('Revision restored as a central draft.');
    })};
    paint();
    if(!configured||!safeKey()){say('Central service is not configured. Local storage is unchanged.');return;}
    try {
      // Pin the client dependency; no external SDK is loaded until a project is configured.
      if(!window.supabase)await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.js';s.onload=resolve;s.onerror=()=>reject(Error('Authentication library unavailable.'));document.head.appendChild(s)});
      client=window.supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'wp-central-auth-v1'}});
      client.auth.onAuthStateChange((event,s)=>{setTimeout(async()=>{
        await accountChanged(s);
        if(event==='PASSWORD_RECOVERY'){
          if(!el('accountDialog').open)el('accountDialog').showModal();el('accountRecovery').classList.remove('hidden');el('accountSigned').classList.add('hidden');
        }
      },0)});
      el('accountSetPassword').onclick=()=>run(async()=>{
        const password=el('accountNewPassword').value;if(password.length<8)throw Error('Use at least 8 characters.');
        unwrap(await client.auth.updateUser({password}));el('accountNewPassword').value='';el('accountRecovery').classList.add('hidden');paint();say('Password updated.');
      });
      paint();
    }catch(e){client=null;say(e.message);paint()}
  }
  const toDataUrl = blob => new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(blob)});
  async function assetData(path) {return path ? toDataUrl(unwrap(await client.storage.from(bucket).download(path))) : '';}
  async function editCloud(d) {
    const local=hooks.localRecord(d.id);
    const dirty=!!local&&local.cloudSavedRevision!==local.revision&&local.syncedRevision!==local.revision;
    if(dirty&&local.cloudDraftVersion===d.version){
      await hooks.editLocal(local);
      say('Resumed your newer local changes. Save centrally to synchronize them.');
      return;
    }
    if(dirty&&local.cloudDraftVersion!==d.version){
      if(confirm('The central draft changed since your local edit. Keep and reopen your local changes? You will need to reconcile them with the latest central copy before saving centrally.')){
        await hooks.editLocal(local);
        say('Local changes preserved. The central version has changed; do not overwrite it. Back up your changes and reopen the latest central copy.','error');
        return;
      }
      if(!confirm('Discard the unsynchronized local changes and open the latest central draft?'))return;
    }
    const my=generation;
    const [image,modernImage]=await Promise.all([d.historical_path?assetData(d.historical_path):d.record.image||'',d.modern_path?assetData(d.modern_path):d.record.modernImage||'']);
    if(my!==generation||!canSave())throw Error('Account changed.');
    const revision=crypto.randomUUID();
    await hooks.editLocal({...d.record,id:d.id,image,modernImage,history:[],revision,
      baseRevision:d.base_revision,cloudDraftVersion:d.version,cloudSavedRevision:revision});
    say('Central draft opened. Save centrally (private draft) to synchronize updates, or save locally only.');
  }
  async function loadHistory() {
    if(!canPublish())throw Error('Administrator only.');
    const rows=unwrap(await client.from('wp_revisions').select('id,revision,record,published_at').order('published_at',{ascending:false}).limit(100))||[];
    el('centralHistory').innerHTML=rows.length?rows.map(r=>'<article class="central-row"><div><strong>'+esc(r.record.title)+'</strong><small>'+esc(new Date(r.published_at).toLocaleString())+' · '+esc(r.revision.slice(0,8))+'</small></div><button data-id="'+esc(r.id)+'" data-restore="'+esc(r.revision)+'">Restore as draft</button></article>').join(''):'<p class="muted">No published revisions yet.</p>';
  }
  async function upload(data) {
    if(!data)return null;
    if(!/^data:image\/(jpeg|png|webp|gif);base64,/i.test(data))throw Error('Unsupported image. Upload a local JPEG, PNG, WebP or GIF.');
    const blob=await (await fetch(data)).blob();
    if(!['image/jpeg','image/png','image/webp','image/gif'].includes(blob.type)||blob.size>20*1024*1024)throw Error('Image must be JPEG, PNG, WebP or GIF, up to 20 MB.');
    const path=session.user.id+'/'+crypto.randomUUID()+'.'+blob.type.split('/')[1];
    unwrap(await client.storage.from(bucket).upload(path,blob,{contentType:blob.type,upsert:false}));
    return path;
  }
  async function saveRecord(r) {
    if(!canSave())throw Error('Contributor or admin account required.');
    const p=hooks.publicationRecord(r);
    // Always send the complete original when a hosted photo has a local image; never send private history.
    const existing=drafts.find(d=>d.id===r.id);
    if(existing && existing.version!==r.cloudDraftVersion)throw Error('A different central draft exists. Open the central editing copy to avoid overwriting it.');
    if(r.cloudDraftVersion && !existing)throw Error('Central draft has already changed or was published. Refresh before editing.');
    const cloudPublic=publicRows.find(x=>x.id===r.id);
    if((cloudPublic?.revision||null)!==(r.baseRevision||null))throw Error('Published version has changed, or this is a legacy GitHub record. Refresh and edit the latest central version.');
    if((p.imagePath||p.modernImagePath) && (!p.image&&p.imagePath || !p.modernImage&&p.modernImagePath))throw Error('Download the original images into the local record before central migration.');
    // Any known central paths may be reused only for an unmodified public photo copied to editor; edits upload new originals.
    let historical=null,modern=null;
    if(p.storageMode==='Hosted original'){
      if(p.image)historical=await upload(p.image);
      else if(r._centralPublic && cloudPublic)historical=cloudPublic.historical_path;
    }
    if(p.modernImage)modern=await upload(p.modernImage);
    else if(r._centralPublic && cloudPublic)modern=cloudPublic.modern_path;
    const version=unwrap(await client.rpc('wp_save_draft',{
      p_record:Object.fromEntries(Object.entries(p).filter(([k])=>!['image','modernImage','imagePath','modernImagePath','history'].includes(k))),p_historical:historical,p_modern:modern,p_expected:uuid(r.cloudDraftVersion),p_base:uuid(r.baseRevision)
    }));
    await hooks.markSaved(r.id,r.revision,version);
    await loadDrafts();say('Saved centrally as a private draft. It is not published.');
  }
  function saveLocal(id) {return run(async()=>{
    const r=hooks.localRecord(id);if(!r)throw Error('Save a local draft first.');
    if(!canSave())throw Error('Sign in with contributor or administrator permission.');
    if(!confirm('Save this record and any attached original images to the private central archive? Only proceed if you are allowed to store these copies in the cloud. This does not make them public.'))return;
    await saveRecord(r);return true;
  })}
  async function publish(d) {
    if(!canPublish())throw Error('Admin permission required.');
    const issues=publishIssues(d);
    if(issues.length)throw Error('Publication blocked: '+issues.join(' '));
    if(!confirm('Publish “'+d.record.title+'” and authorized images for EVERYONE? You confirm the recorded rights evidence and permission.')){say('Publication canceled. Draft unchanged.');return;}
    say('Publishing “'+d.record.title+'”…');
    let revision;
    try{revision=unwrap(await client.rpc('wp_publish',{p_id:d.id,p_expected:d.version}));}
    catch(e){throw Error('Publication failed for “'+d.record.title+'”: '+e.message);}
    try{
      await hooks.markPublished(d.id,d.version,revision);
      await loadDrafts();if(el('accountDialog').open)await refreshProfileHistory();await hooks.refreshPublic();
      say('Published successfully: “'+d.record.title+'”. The shared catalog has been updated.','success');
    }catch(e){say('“'+d.record.title+'” was published centrally. Refresh the catalog to update this device. '+e.message,'success');}
  }
  async function editPublished(id) {
    return run(async()=>{
      if(!canSave())throw Error('Sign in as contributor or admin first.');
      const r=publicRows.find(x=>x.id===id);if(!r)throw Error('Refresh the central catalog first.');
      if(!confirm('Create a local editing copy of the published record? Any existing local copy will be replaced.'))return;
      const [image,modernImage]=await Promise.all([assetData(r.historical_path),assetData(r.modern_path)]);
      await hooks.editLocal({...r.record,id:r.id,image,modernImage,revision:crypto.randomUUID(),baseRevision:r.revision,history:[]});
      say('Editing copy opened. Save locally, then Save centrally.');
    });
  }
  const canSuggest=()=>!!session?.user?.id&&!session.user.is_anonymous;
  async function submitPosition(p){
    if(!canSuggest())throw Error('Sign in with a registered account.');
    const my=generation;
    const result=unwrap(await client.rpc('wp_suggest_position',{p_photo_id:p.photo_id,p_base:p.base_revision,p_lat:p.lat,p_lng:p.lng,p_heading:p.heading,p_gps_accuracy:p.gps_accuracy,p_heading_accuracy:p.heading_accuracy,p_note:p.note||''}));
    if(my!==generation)throw Error('Account changed; check My suggestions to verify submission.');
    return result;
  }
  async function positionSuggestions(own=false){
    if(own?!canSuggest():!canSave())throw Error('Sign in with the appropriate permission.');
    const my=generation;
    let q=client.from('wp_position_suggestions').select('id,photo_id,base_revision,photo_title,original_position,submitter_id,submitter_name,lat,lng,heading,gps_accuracy,heading_accuracy,note,status,created_at,reviewed_at,review_note,draft_version,points,published_revision,published_at').order('created_at',{ascending:false}).limit(100);
    q=own?q.eq('submitter_id',session.user.id):q.eq('status','pending');
    const rows=unwrap(await q)||[];
    if(my!==generation)throw Error('Account changed; reload suggestions.');
    return rows;
  }
  async function positionPoints(){
    if(!canSuggest())return 0;const my=generation;
    const n=unwrap(await client.rpc('wp_my_position_points'));
    if(my!==generation)throw Error('Account changed.');return Number(n)||0;
  }
  async function reviewPosition(id,accept,note){
    if(!canSave())throw Error('Contributor permission required.');
    const my=generation;
    const v=unwrap(await client.rpc('wp_review_position',{p_id:id,p_accept:!!accept,p_note:note||''}));
    if(my===generation){try{await loadDrafts();}catch(e){say('Review saved. Refresh central drafts: '+e.message);}}
    return v;
  }
  window.WPCentral={init,referenceList,saveReference,publicRecords,reviewRecords,editDraft,reviewChecks,canSave,canPublish,configured,saveLocal,editPublished,canSuggest,submitPosition,positionSuggestions,reviewPosition,positionPoints};
})();
