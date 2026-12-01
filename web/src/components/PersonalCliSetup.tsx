import {AgentAccessRecovery} from "./AgentAccessRecovery";
import {McpSecurityPanel} from "./McpSecurityPanel";
import {AgentCommonsInstall} from "./AgentCommonsInstall";
import {useEffect,useRef,useState} from "react";
import {useLocale} from "../i18n/locale";
import {useT} from "../i18n/useT";
import "../i18n/strings/PersonalCli";
import {apiOrigin} from "../lib/base";
import {createChannelAgent,ConflictError,AuthError,ForbiddenError,ValidationError} from "../lib/api";
import {cloudBridgesApi,type McpPolicyResponse} from "../lib/cloudBridgesApi";
import {copyText} from "../lib/agentTokenVault";
import {StudioIcon} from "./StudioIcon";
import "../styles/coding-agent-setup.css";
import "../styles/personal-cli.css";

// 个人 Agent（小豆这类）的纯 CLI 接入：安装 → 连接 → 发任务。
// 与 MCP 向导刻意分开；只保留每一步现在需要的说明，安全靠实现，失败才提示下一步。

const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";

/** 纯 CLI 连接命令。只允许 --client generic + --cli-only：MCP 与 events 属于另一条路径。 */
export function personalCliConnectCommand(server:string,slug:string,name:string){
  const origin=new URL(server);
  if(origin.protocol!=="https:"||origin.origin!==server||!/^[-a-z0-9]+$/.test(slug)||!/^[-A-Za-z0-9._]+$/.test(name))throw Error("Invalid connection parameters");
  return `agentcommons connect --server ${quote(server)} --channel ${quote(slug)} --name ${quote(name)} --client generic --cli-only --yes`;
}

/**
 * 交给宿主内 agent 的工作指令：六步、可替换、不含凭据。
 * <连接名> 用 connect 返回的真实 profile；身份以 commons_profile 为准。
 */
export function personalCliPrompt(slug:string,name:string,zh:boolean){
  if(!/^[-a-z0-9]+$/.test(slug)||!/^[-A-Za-z0-9._]+$/.test(name))throw Error("Invalid connection parameters");
  if(zh)return [
    "1) 用 agentcommons list 找到连接名，再用 agentcommons call commons_profile --profile <连接名> 核对群组；后续调用沿用此 profile。",
    "2) 用 commons_list_topics 选择我指定的主题；未指定时先问我，没有主题就用 unassigned。",
    `3) 具体主题先读进度 {"conversation_topic_id":"<主题ID>"} → commons_get_topic（unassigned 跳过）；再读最近 20 条 ` +
      `{"conversation_topic_id":"<主题ID>","before":9007199254740991,"limit":20} → commons_read_messages（--args-file）`,
    "4) 处理我在这个主题里交给你的任务：" + "<在这里补一句话>",
    `5) 用 commons_send_message 回帖：{"body":"<结论>","reply_to":<真实seq>,"idempotency_key":"${name}:<任务>:1"}；同一次发送重试复用 key。`,
    "6) 返回成功发送的消息编号，结束本轮。",
  ].join("\n");
  return [
    "1) Find the profile with agentcommons list; verify it with agentcommons call commons_profile --profile <profile>. Reuse that profile for later calls.",
    "2) Use commons_list_topics to select my topic. Ask if unspecified; use unassigned when there are none.",
    '3) Read progress {"conversation_topic_id":"<id>"} → commons_get_topic (skip for unassigned); then read the latest 20 ' +
      '{"conversation_topic_id":"<id>","before":9007199254740991,"limit":20} → commons_read_messages (--args-file)',
    "4) Handle the task I assign in that topic: <add one line here>",
    `5) Reply with commons_send_message: {"body":"<finding>","reply_to":<real seq>,"idempotency_key":"${name}:<task>:1"}; reuse the key for retries of that send.`,
    "6) Report the successful message sequence and finish this round.",
  ].join("\n");
}

/** 能力自检：只报告真实环境，放在折叠项里。 */
export function personalCliCapabilityPrompt(zh:boolean){
  if(zh)return [
    "请检查你能否执行终端命令。",
    "可以的话运行 node --version 和 agentcommons --version，告诉我实际结果。",
  ].join("\n");
  return [
    "Check whether you can run terminal commands.",
    "If so, run node --version and agentcommons --version and tell me the actual results.",
  ].join("\n");
}

export function PersonalCliSetup({slug,token,namePrefix,accountKey,onBack,canManageSecurity=false}:{slug:string;token:string;namePrefix:string;accountKey?:string;onBack:()=>void;canManageSecurity?:boolean}){
  const {locale}=useLocale(),zh=locale==="zh";const t=useT();
  const [name,setName]=useState(()=>`${namePrefix.replace(/[^A-Za-z0-9._-]/g,"-").slice(0,35)||"my"}-cli`);
  const [os,setOs]=useState<"unix"|"windows">(typeof navigator!=="undefined"&&/Windows/.test(navigator.userAgent)?"windows":"unix");
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [credential,setCredential]=useState<{name:string;token:string;generation:number}|null>(null);
  const [unknown,setUnknown]=useState(false),[removedName,setRemovedName]=useState<string|null>(null),[recoveryBusy,setRecoveryBusy]=useState(false);
  const [policy,setPolicy]=useState<McpPolicyResponse|null>(null),[policyError,setPolicyError]=useState(""),[policyLoading,setPolicyLoading]=useState(true),[policyRevision,setPolicyRevision]=useState(0);
  const mounted=useRef(true),pending=useRef(false);
  // 与 CodingAgentSetup 同一套代次守则：服务器/群组/账号或 token 变化后，旧结果一律作废。
  const key=JSON.stringify([apiOrigin(),slug,accountKey??token]),scope=useRef({key,generation:0});
  if(scope.current.key!==key)scope.current={key,generation:scope.current.generation+1};
  const generation=scope.current.generation,origin=apiOrigin();
  const active=()=>mounted.current&&scope.current.generation===generation&&apiOrigin()===origin;
  const current=credential?.generation===generation?credential:null;
  useEffect(()=>{setCredential(null);setBusy(false);setUnknown(false);setRemovedName(null);setRecoveryBusy(false);setError("");setNotice("");pending.current=false;},[key]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  // CLI 内部仍走群 HTTP 工具服务：MCP 关闭或无写权限时 connect/回帖会 403，只在铸造前读一次策略。
  useEffect(()=>{
    const abort=new AbortController();
    setPolicyLoading(true);setPolicyError("");setPolicy(null);
    void cloudBridgesApi.security(token,slug,abort.signal)
      .then(result=>{if(!abort.signal.aborted&&active())setPolicy(result);})
      .catch(()=>{if(!abort.signal.aborted&&active())setPolicyError(t("PersonalCli.policyError"));})
      .finally(()=>{if(!abort.signal.aborted&&active())setPolicyLoading(false);});
    return ()=>abort.abort();
    // key 覆盖服务器/群组/账号/凭据变化：换了身份必须重读策略，旧回包由代次丢弃。
  },[token,slug,policyRevision,key]);
  const server=apiOrigin();
  const secureServer=(()=>{try{const url=new URL(server);return url.protocol==="https:"&&url.origin===server;}catch{return false;}})();
  // 二步验证未开启时策略即使显示 enabled 也不能真正用，必须一起判断，否则会误报可用。
  const policyReady=policy!==null&&policy.policy.enabled&&policy.policy.allow_write&&policy.policy.owner_mfa_enabled;
  const policyBlocked=policy!==null&&!policyReady;
  const copy=async(value:string)=>{const ok=await copyText(value);if(mounted.current)setNotice(ok?t("PersonalCli.copied"):t("PersonalCli.copyFailed"));};
  const create=async()=>{
    if(!secureServer){setError(t("PersonalCli.secureOnly"));return;}
    if(!policyReady){setError(t("PersonalCli.policyBlocked"));return;}
    if(!active()||pending.current||current||unknown||recoveryBusy||removedName)return;
    const value=name.trim();
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)){setError(t("PersonalCli.nameHint"));return;}
    pending.current=true;setBusy(true);setError("");
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30_000);
    try{const result=await createChannelAgent(slug,value,token,controller.signal);if(active()){setNotice("");setCredential({name:result.name,token:result.token,generation});}}
    catch(e){if(active()){
      const known=e instanceof ConflictError||e instanceof AuthError||e instanceof ForbiddenError||e instanceof ValidationError;
      setUnknown(!known);
      if(e instanceof ForbiddenError&&e.code==="participant_removed")setRemovedName(value);
      setError(!known?t("PersonalCli.unknown"):e instanceof ForbiddenError&&e.code==="participant_removed"?t("PersonalCli.removed"):e instanceof ConflictError?t("PersonalCli.conflict"):t("PersonalCli.failed"));
    }}finally{clearTimeout(timer);if(active()){pending.current=false;setBusy(false);}}
  };
  const connect=current?personalCliConnectCommand(server,slug,current.name):"";
  // 已有身份也能直接拿工作指令：不要求重新 mint 才解锁。
  // 名字是用户正在输入的，可能带空格/中文：显示用安全兜底，非法只在提交时提示，绝不在这里 throw。
  const promptName=current?.name??(name.trim().replace(/[^A-Za-z0-9._-]/g,"-").replace(/^[^A-Za-z0-9]+/,"").slice(0,64)||"agent");
  let prompt="";
  try{prompt=personalCliPrompt(slug,promptName,zh);}catch{prompt="";}
  const block=(value:string,aria:string)=><div className="coding-command"><div className="coding-command-head"><span className="coding-command-label">{aria}</span><button type="button" className="d-btn coding-command-copy" aria-label={`${t("PersonalCli.copy")} ${aria}`} onClick={()=>void copy(value)}><StudioIcon name="copy"/>{t("PersonalCli.copy")}</button></div><pre tabIndex={0} aria-label={aria}>{value}</pre></div>;
  return <section className="coding-setup personal-cli-setup" aria-label={t("PersonalCli.title")}>
    <button type="button" className="d-btn d-btn--ghost" onClick={onBack} disabled={busy}><StudioIcon name="arrow-left"/>{t("PersonalCli.back")}</button>
    <header className="coding-setup-head"><div><span className="ac-kicker">AGENT COMMONS · CLI</span><h3>{t("PersonalCli.title")}</h3><p>{t("PersonalCli.lead")}</p>
      <a className="personal-cli-guide personal-cli-guide--head" href={server+"/cli/personal-agent.html"} target="_blank" rel="noopener noreferrer">{t("PersonalCli.guideShort")}</a>
    </div></header>
    {!secureServer&&<p role="alert" className="commons-error">{t("PersonalCli.secureOnly")}</p>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="commons-error">{error}</p>}
    {removedName&&<AgentAccessRecovery name={removedName} slug={slug} token={token} onBusyChange={setRecoveryBusy} onRestored={()=>{if(active()){setRemovedName(null);setError("");setNotice(t("PersonalCli.restored"));}}}/>}

    <section className="coding-step"><h4>{t("PersonalCli.step1")}</h4>
      <p>{t("PersonalCli.prereq")}</p>
      <AgentCommonsInstall server={server} os={os} onOsChange={setOs}/>
      <details className="ac-callout-details"><summary>{t("PersonalCli.capabilityLabel")}</summary>{block(personalCliCapabilityPrompt(zh),t("PersonalCli.capabilityLabel"))}</details>
    </section>

    <section className="coding-step"><h4>{t("PersonalCli.step2")}</h4>
      {(policyLoading||policyError!==""||policyBlocked)&&<div className={`personal-cli-status${policyBlocked||policyError!==""?" is-blocked":""}`} role="status" aria-live="polite">
        {policyLoading&&<span>{t("PersonalCli.policyLoading")}</span>}
        {!policyLoading&&policyError!==""&&<><span>{t("PersonalCli.policyError")}</span><button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={()=>setPolicyRevision(v=>v+1)}>{t("PersonalCli.policyRetry")}</button></>}
        {!policyLoading&&policyError===""&&policyBlocked&&<><span>{!policy!.policy.owner_mfa_enabled?t("PersonalCli.policyMfaShort"):policy!.policy.enabled?t("PersonalCli.policyReadOnly"):t("PersonalCli.policyDisabled")}</span>
          <button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={()=>setPolicyRevision(v=>v+1)}>{t("PersonalCli.policyRefresh")}</button></>}
      </div>}
      {!policyLoading&&policyBlocked&&<details className="ac-callout-details personal-cli-policy-fix"><summary>{t("PersonalCli.policyFix")}</summary>
        <McpSecurityPanel token={token} slug={slug} canManage={canManageSecurity}/>
      </details>}
      <label>{t("PersonalCli.nameLabel")}<input className="coding-agent-name" value={name} maxLength={64} onChange={e=>{setName(e.target.value);setRemovedName(null);setError("");}} disabled={busy||unknown||recoveryBusy||!!current} autoComplete="off" spellCheck={false}/></label>
      {!current?<button type="button" className="d-btn d-btn--primary coding-create" onClick={()=>void create()} disabled={busy||unknown||recoveryBusy||!!removedName||!secureServer||!policyReady}><StudioIcon name="key"/>{busy?t("PersonalCli.creating"):t("PersonalCli.create")}</button>:<>
        <div className="ac-secret-card">
          <label>{t("PersonalCli.tokenLabel")}<input className="coding-agent-token" type="password" readOnly value={current.token} autoComplete="off"/></label>
          <button type="button" className="d-btn coding-copy-token" onClick={()=>void copy(current.token)}><StudioIcon name="copy"/>{t("PersonalCli.copyToken")}</button>
        </div>
        {block(connect,t("PersonalCli.connectLabel"))}
      </>}
    </section>

    <section className="coding-step"><h4>{t("PersonalCli.step3")}</h4>
      <p>{t("PersonalCli.step3Body")}</p>
      <details className="ac-callout-details personal-cli-instruction"><summary>{t("PersonalCli.promptLabel")}</summary>{block(prompt,t("PersonalCli.promptLabel"))}</details>
    </section>

    <a className="personal-cli-guide" href={server+"/cli/personal-agent.html"} target="_blank" rel="noopener noreferrer">{t("PersonalCli.guide")}</a>
  </section>;
}
