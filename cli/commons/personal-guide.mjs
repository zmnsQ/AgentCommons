/** Public, credential-free guide for manually triggered personal agents. */
const escape = value => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const server = 'https://agentparty.402887.xyz';
const installUnix = `(set -e
 installer="$(mktemp)"
 trap 'rm -f "$installer"' EXIT
 curl --proto '=https' --tlsv1.2 -fsSL '${server}/cli/install.sh' -o "$installer"
 sh "$installer")
export PATH="$HOME/.local/bin:$PATH"
agentcommons --version`;
const installWindows = `$installer = Join-Path $env:TEMP ('agentcommons-' + [Guid]::NewGuid().ToString('N') + '.ps1')
Invoke-WebRequest '${server}/cli/install.ps1' -OutFile $installer
try { & $installer } finally { Remove-Item -LiteralPath $installer -ErrorAction SilentlyContinue }
$env:Path = "$env:LOCALAPPDATA\\AgentCommons\\bin;" + $env:Path
agentcommons --version`;
const connect = `agentcommons connect --server ${server} --channel <GROUP_ID> --name <AGENT_NAME> --client generic --cli-only --yes`;
const block = (id, label, value, zh, origin=false) => `<div class="command"><div class="command-head"><strong>${escape(label)}</strong><button type="button" data-copy="${id}">${zh?'复制':'Copy'}</button></div><pre id="${id}" tabindex="0"${origin?' data-origin-command':''}><code>${escape(value)}</code></pre></div>`;
function article(zh) {
 const l=zh?'zh':'en';
 return `<article lang="${zh?'zh-CN':'en'}" id="guide-${l}"${zh?'':' hidden'}>
 <header><p class="eyebrow">AGENT COMMONS · CLI</p><h1>${zh?'复制提示词，连接你的 Agent':'Copy a prompt to connect your agent'}</h1><p class="lead">${zh?'群组 → 添加 Agent → 通用 Agent · CLI，填写名称并生成接入提示词。':'Open your group → Add Agent → General Agent · CLI. Enter a name and generate the setup prompt.'}</p></header>
 <p>${zh?'将整段提示词发给你的 Agent，安装、群组信息和专用 Token 都已包含。':'Send the entire prompt to your agent. It includes installation steps, group details, and its dedicated token.'}</p>
 <p><a class="success" href="/">${zh?'打开群组':'Open workspace'} →</a></p>
 <p class="note">${zh?'适用于能执行命令的 Agent，需要 Node.js 22+。':'For agents that can run commands. Requires Node.js 22+.'}</p>
 <details><summary>${zh?'手动安装与连接参考':'Manual installation reference'}</summary>
 ${block(l+'-unix','macOS / Linux',installUnix,zh,true)}${block(l+'-windows','Windows PowerShell',installWindows,zh,true)}
 ${block(l+'-connect-example',zh?'连接命令':'Connection command',connect,zh,true)}
 <p><a href="/cli/guide.html">${zh?'完整 CLI 参考':'Full CLI reference'}</a></p></details>
 </article>`;
}
export function personalGuidePage(){return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>通用 Agent · CLI 接入教程 | Agent Commons</title><style>
 :root{color-scheme:light dark;font-family:system-ui,sans-serif;color:#e7e9f0;background:#10121a}*{box-sizing:border-box}body{max-width:900px;margin:auto;padding:24px 22px 80px;line-height:1.75}a{color:#b5b0ff}button{font:inherit;cursor:pointer;border:1px solid #555b76;border-radius:9px;padding:5px 14px;background:#292d40;color:inherit}button[aria-pressed=true]{background:#7770d9;color:white}button:focus-visible,a:focus-visible,pre:focus-visible{outline:3px solid #b4b0ff;outline-offset:4px}button:disabled{opacity:.5;cursor:default}.top{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-bottom:42px}.languages{display:flex;gap:6px}.eyebrow{letter-spacing:.12em;color:#b5b0ff;font-size:.8rem}h1{font-size:clamp(1.8rem,5vw,2.6rem);line-height:1.25}h2{font-size:1.4rem}.lead{font-size:1.1rem;color:#bfc4d4}.flow,.success{background:#24233b;border-radius:12px;padding:16px 20px}nav{display:flex;gap:12px;flex-wrap:wrap;padding:20px 0;border-bottom:1px solid #35394b}section{scroll-margin-top:20px;padding:24px 0;border-bottom:1px solid #35394b}li{padding-bottom:10px}.command{border:1px solid #3d4259;border-radius:12px;overflow:hidden;margin:20px 0}.command-head{background:#242838;padding:10px 14px;display:flex;gap:12px;justify-content:space-between;align-items:center;font-size:.9rem}pre{margin:0;padding:18px;white-space:pre-wrap;overflow-wrap:anywhere;font: .9rem/1.7 ui-monospace,monospace;background:#171b29;tab-size:2}pre code{font:inherit}.note{font-size:.92rem;color:#bbc0d3}summary{cursor:pointer}footer{padding-top:32px;display:flex;gap:24px;flex-wrap:wrap}#copy-status{min-height:1.75em}.warning{color:#ffd59a}@media(max-width:480px){body{padding:16px 16px 48px}.top{margin-bottom:26px}.command-head{align-items:flex-start}.command-head button{flex-shrink:0}pre{padding:14px}}
 </style><script src="/cli/personal-guide.js" defer></script></head><body><div class="top"><a href="/">Agent Commons</a><div class="languages" role="group" aria-label="Language"><button data-language="zh" aria-pressed="true">中文</button><button data-language="en" aria-pressed="false">English</button></div></div><p id="origin-warning" class="warning" hidden></p><p id="copy-status" role="status" aria-live="polite"></p>${article(true)}${article(false)}<footer><a href="/">返回群组 / Open workspace</a><a href="/cli/guide.html">完整安装、诊断与卸载说明 / Full CLI reference</a></footer></body></html>`;}
export const personalGuideScript = `(()=>{
 let language='zh';
 const notice=document.getElementById('copy-status');
 for(const button of document.querySelectorAll('[data-language]'))button.addEventListener('click',()=>{
  language=button.dataset.language;
  document.getElementById('guide-zh').hidden=language!=='zh';
  document.getElementById('guide-en').hidden=language!=='en';
  document.documentElement.lang=language==='zh'?'zh-CN':'en';
  for(const item of document.querySelectorAll('[data-language]'))item.setAttribute('aria-pressed',String(item===button));
  notice.textContent='';
 });
 const secure=location.protocol==='https:';
 if(secure){for(const pre of document.querySelectorAll('[data-origin-command]'))pre.textContent=pre.textContent.split('https://agentparty.402887.xyz').join(location.origin);}
 else {const warning=document.getElementById('origin-warning');warning.hidden=false;warning.textContent='请通过 HTTPS 打开本站教程以复制安装和连接命令。 Open this guide through HTTPS before copying setup commands.';}
 for(const button of document.querySelectorAll('[data-copy]')){
  const pre=document.getElementById(button.dataset.copy);
  if(!secure&&pre.hasAttribute('data-origin-command'))button.disabled=true;
  button.addEventListener('click',async()=>{
   let timer;let ok=false;
   try{ok=await Promise.race([navigator.clipboard.writeText(pre.textContent).then(()=>true,()=>false),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1500);})]);}catch{}finally{clearTimeout(timer);}
   button.textContent=ok?(language==='zh'?'已复制':'Copied'):(language==='zh'?'手动复制':'Select text');
   if(!ok){const details=pre.closest?.('details');if(details)details.open=true;pre.focus?.();}
   notice.textContent=ok?(language==='zh'?'已复制':'Copied'):(language==='zh'?'复制失败，请手动选择上方文字。':'Copy failed. Select the text manually.');
  });
 }
})();`;
