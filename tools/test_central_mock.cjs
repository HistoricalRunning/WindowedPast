// Browser-free smoke test for UI-to-service wiring; does not test real Supabase RLS.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../central.js'),'utf8');
const delay=()=>new Promise(r=>setTimeout(r,30));
function fakeElements() {
 const m=new Map();
 return id=>{if(!m.has(id))m.set(id,{textContent:'',innerHTML:'',value:'',open:false,disabled:false,classList:{toggle(){},add(){},remove(){}},querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}});return m.get(id)};
}
async function test(){
 const el=fakeElements(), ctx={console,location:{origin:'https://historicalrunning.github.io',pathname:'/WindowedPast/'},setTimeout,confirm:()=>true,document:{getElementById:el},window:{}};
 vm.createContext(ctx);ctx.window.WP_CENTRAL_CONFIG={url:'',publishableKey:''};vm.runInContext(source,ctx);
 let wp=ctx.window.WPCentral;
 await wp.init({refreshButtons(){}});
 assert.equal(wp.configured,false);assert.match(el('accountStatus').textContent,/not configured/);
 el('accountOpen').onclick();assert.equal(el('accountDialog').open,true);assert.equal(wp.canPublish(),false);

 const e=fakeElements(), privateRows=[], publicRows=[];
 const session={user:{id:'11111111-1111-1111-1111-111111111111',email:'test@example.test'}};
 const draftVersion='22222222-2222-2222-2222-222222222222', pubRevision='33333333-3333-3333-3333-333333333333';
 let callback, role='admin', markSaved=false, markPublished=false;
 let local={id:'test-id',title:'Test record',rights:'External link only',source:'https://example.test',storageMode:'Link only',baseRevision:null,revision:'local-version'};
 const supabase={createClient:()=>({
  auth:{onAuthStateChange(cb){callback=cb;setTimeout(()=>cb('INITIAL_SESSION',null),0)},async signInWithPassword(){callback('SIGNED_IN',session);return {data:{session}}},async signOut(){callback('SIGNED_OUT',null);return {data:{}}}},
  from(table){const rows=table==='wp_drafts'?privateRows:publicRows;return {select(){return {order(){return {range(a,b){return Promise.resolve({data:rows.slice(a,b+1)})}}}}}}},
  async rpc(action,args){
   if(action==='wp_my_role')return {data:role};
   if(action==='wp_save_draft'){
    assert.equal(args.p_record.image,undefined);assert.equal(args.p_record.history,undefined);assert.equal(args.p_historical,null);
    const d={id:local.id,record:args.p_record,version:draftVersion,base_revision:null,historical_path:null,modern_path:null,updated_at:new Date().toISOString()};
    privateRows.push(d);return {data:draftVersion};
   }
   if(action==='wp_publish'){
    const r=privateRows.shift();publicRows.push({...r,revision:pubRevision});return {data:pubRevision};
   }
   throw Error(action)
  }
 })};
 const c={console,location:ctx.location,setTimeout,confirm:()=>true,document:{getElementById:e},window:{WP_CENTRAL_CONFIG:{url:'https://test.supabase.co',publishableKey:'sb_publishable_test'},supabase}};
 vm.createContext(c);vm.runInContext(source,c);wp=c.window.WPCentral;
 await wp.init({refreshButtons(){},refreshPublic:()=>wp.publicRecords(),localRecord:()=>local,publicationRecord:r=>({...r,image:'',modernImage:'',history:[]}),
  markSaved:(id,revision,version)=>{markSaved=true;local={...local,cloudDraftVersion:version,cloudSavedRevision:revision}},
  markPublished:()=>{markPublished=true}});
 await delay();e('accountEmail').value='test@example.test';e('accountPassword').value='password';await e('accountSignIn').onclick();await delay();
 assert.equal(wp.canPublish(),true);await wp.saveLocal(local.id);assert.equal(markSaved,true);assert.equal(privateRows.length,1);assert.equal(publicRows.length,0);
 e('centralDraftList').onclick({target:{closest:()=>({dataset:{centralAction:'publish',id:local.id}})}});
 await delay();assert.equal(markPublished,true);assert.equal(privateRows.length,0);assert.equal((await wp.publicRecords()).length,1);assert.match(e('centralStatus').textContent,/Published successfully/);
 role='viewer';callback('SIGNED_IN',session);await delay();assert.equal(wp.canSave(),false);assert.equal(wp.canPublish(),false);
 console.log('PASS: unconfigured fallback, sign-in, role gating, private draft → publish → public read (mock only)');
}
test().catch(e=>{console.error(e);process.exitCode=1});
