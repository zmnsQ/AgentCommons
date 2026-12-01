import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {personalGuidePage,personalGuideScript} from './personal-guide.mjs';
function harness({protocol='https:',clipboard=async()=>{},timer=setTimeout}={}){
 const nodes=new Map();
 const node=(id,extra={})=>{const value={textContent:'',hidden:false,dataset:{},listeners:{},attributes:{},hasAttribute(){return false},addEventListener(k,fn){this.listeners[k]=fn},setAttribute(k,v){this.attributes[k]=v},...extra};nodes.set(id,value);return value;};
 const status=node('copy-status'),warning=node('origin-warning',{hidden:true});
 node('guide-zh');node('guide-en',{hidden:true});
 const pre=node('command',{textContent:'curl https://agentparty.402887.xyz/api/health',hasAttribute:k=>k==='data-origin-command'});
 const copy=node('copy',{dataset:{copy:'command'}}),zh=node('zh',{dataset:{language:'zh'}}),en=node('en',{dataset:{language:'en'}});
 const document={documentElement:{lang:'zh-CN'},getElementById:id=>nodes.get(id),querySelectorAll:selector=>({'[data-language]':[zh,en],'[data-origin-command]':[pre],'[data-copy]':[copy]})[selector]};
 vm.runInNewContext(personalGuideScript,{document,location:{protocol,origin:protocol+'//own.example',search:'?server=https://wrong.example'},navigator:{clipboard:{writeText:clipboard}},setTimeout:timer,clearTimeout});
 return {nodes,status,warning,pre,copy,zh,en,document};
}
test('setup command copies use the current HTTPS site, ignoring query-string destinations',async()=>{
 let copied='';const h=harness({clipboard:async value=>{copied=value}});await h.copy.listeners.click();
 assert.equal(copied,'curl https://own.example/api/health');assert.equal(h.status.textContent,'已复制');
});
test('insecure origins cannot copy setup commands and display an actionable warning',()=>{
 const h=harness({protocol:'http:'});assert.equal(h.copy.disabled,true);assert.equal(h.warning.hidden,false);assert.match(h.warning.textContent,/HTTPS/);
});
test('a stalled clipboard reports a selectable fallback instead of hanging',async()=>{
 let timeout;const h=harness({clipboard:()=>new Promise(()=>{}),timer:fn=>{timeout=fn;return 1;}});
 const pending=h.copy.listeners.click();timeout();await pending;assert.match(h.status.textContent,/手动选择/);
});
test('English selection changes both visible article and clipboard feedback',async()=>{
 const h=harness();h.en.listeners.click();await h.copy.listeners.click();assert.equal(h.nodes.get('guide-zh').hidden,true);assert.equal(h.nodes.get('guide-en').hidden,false);assert.equal(h.document.documentElement.lang,'en');assert.equal(h.status.textContent,'Copied');
});
test('public guide explains manual CLI setup with credential-free examples',()=>{
 const html=personalGuidePage();assert.match(html,/--client generic --cli-only --yes/);assert.doesNotMatch(html,/--token\s|--events\s|--manual\s/);assert.match(html,/idempotency_key/);assert.match(html,/Node.js 22/);assert.match(html,/没有终端|没有命令/);assert.match(html,/GitHub sign-in and authenticator/);
});
