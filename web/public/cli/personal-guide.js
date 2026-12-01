(()=>{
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
})();