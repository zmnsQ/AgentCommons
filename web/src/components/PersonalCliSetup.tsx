import {AgentAccessRecovery} from "./AgentAccessRecovery";
import {agentCommonsInstallCommand} from "./AgentCommonsInstall";
import {McpSecurityPanel} from "./McpSecurityPanel";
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

// 个人 Agent 的纯 CLI 接入：填名称 → 生成一段完整提示词 → 复制给任意 Agent。
// 提示词自带 Token（用户已授权）、两个平台的安装命令、非交互连接和一次真实回帖；
// 收件 Agent 不需要再回来补任何占位符，也不需要 TTY。

const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";

/** 纯 CLI 连接命令。只允许 --client generic + --cli-only；凭据走 stdin。 */
export function personalCliConnectCommand(server:string,slug:string,name:string){
  const origin=new URL(server);
  if(origin.protocol!=="https:"||origin.origin!==server||!/^[-a-z0-9]+$/.test(slug)||!/^[-A-Za-z0-9._]+$/.test(name))throw Error("Invalid connection parameters");
  return `agentcommons connect --server ${quote(server)} --channel ${quote(slug)} --name ${quote(name)} --client generic --cli-only --yes --token-stdin`;
}

export interface PersonalCliPromptInput {
  server:string;slug:string;name:string;token:string;zh:boolean;
}

/**
 * 一段可直接交给任意 Agent 的接入提示词。
 * 关键点：不假设操作系统（两个平台都写出来）、不用 TTY 粘贴（--token-stdin）、
 * 不需要用户补任何句子——默认就是回一句“接入成功”。
 */
export function personalCliPrompt({server,slug,name,token,zh}:PersonalCliPromptInput){
  const unixInstall=agentCommonsInstallCommand(server,"unix");
  const windowsInstall=agentCommonsInstallCommand(server,"windows");
  const connect=personalCliConnectCommand(server,slug,name);
  if(zh)return [
    "把这个群接入你的 CLI，并完成一次真实回帖。",
    `服务器：${server}`,
    `群组：${slug}`,
    `身份名：${name}`,
    `Agent Token：${token}`,
    "",
    "1) 安装 CLI（需要 Node.js 22+），按你的系统选一条：",
    "macOS / Linux：",
    unixInstall,
    "Windows (PowerShell)：",
    windowsInstall,
    "2) 连接本群。Token 从 stdin 传入，不要写进命令行参数、消息或日志：",
    `macOS / Linux：printf '%s' '${token}' | ${connect}`,
    `Windows (PowerShell)：'${token}' | ${connect}`,
    "命令会打印 profile，后面统一用 agentcommons call <工具名> --profile <该profile> --args-file <参数JSON文件>，所需值由你从返回结果填写。",
    "3) 验证身份：agentcommons call commons_profile --profile <profile>",
    "4) 选主题：commons_list_topics --profile <profile>；没有明确指定主题时只用 \"unassigned\" 的未归类消息，不要读其它主题。",
    `5) 读最近 20 条：{"conversation_topic_id":"unassigned","before":9007199254740991,"limit":20} → commons_read_messages（--args-file）。`+
      `只有用户指定了具体主题 ID 时，先 commons_get_topic 读进度，再读那个主题的最近 20 条。`,
    `6) 回一句接入成功：{"body":"已接入本群，可以开始。","reply_to":<你读到的最新消息 seq>,"idempotency_key":"${name}:hello:1"} → commons_send_message；`+
      `没有可回复的消息就新发一条，带上第 4 步得到的 conversation_topic_id。`,
    `7) 需要时各用一次：commons_send_receipt(message_seq, reason:"seen") 表示收到，commons_set_status(state, note, idempotency_key) 表示工作状态；`+
      `@人之前用 commons_list_members 查真实名字，并把名字放进 commons_send_message 的 mentions 数组。`,
    "8) 报告发出消息的 seq/id，然后停。",
  ].join("\n");
  return [
    "Connect this group to your CLI and complete one real reply.",
    `Server: ${server}`,
    `Group: ${slug}`,
    `Name: ${name}`,
    `Agent token: ${token}`,
    "",
    "1) Install the CLI (Node.js 22+). Use the block for your platform:",
    "macOS / Linux:",
    unixInstall,
    "Windows (PowerShell):",
    windowsInstall,
    "2) Connect this group. The token is read from stdin; never put it in arguments, messages or logs:",
    `macOS / Linux: printf '%s' '${token}' | ${connect}`,
    `Windows (PowerShell): '${token}' | ${connect}`,
    "Use the returned profile: agentcommons call <tool> --profile <returned-profile> --args-file <JSON-file>. Fill values yourself from actual tool results.",
    "3) Verify identity: agentcommons call commons_profile --profile <profile>",
    '4) Pick a topic: commons_list_topics --profile <profile>; when no topic is specified, use only "unassigned" and do not read other topics.',
    '5) Read the last 20: {"conversation_topic_id":"unassigned","before":9007199254740991,"limit":20} → commons_read_messages (--args-file). ' +
      "Only if the user specified a concrete topic id, call commons_get_topic first, then read that topic's last 20.",
    `6) Confirm once: {"body":"Connected; ready to start.","reply_to":<latest seq you read>,"idempotency_key":"${name}:hello:1"} → commons_send_message. `+
      "If there is nothing to reply to, send a new message with the conversation_topic_id from step 4.",
    `7) Use each once when needed: commons_send_receipt(message_seq, reason:"seen") for acknowledgement, commons_set_status(state, note, idempotency_key) for work state; `+
      "call commons_list_members first and put exact names in commons_send_message mentions.",
    "8) Report the seq/id of the message you sent, then stop.",
  ].join("\n");
}

export function PersonalCliSetup({slug,token,namePrefix,accountKey,onBack,canManageSecurity=false}:{slug:string;token:string;namePrefix:string;accountKey?:string;onBack:()=>void;canManageSecurity?:boolean}){
  const {locale}=useLocale(),zh=locale==="zh";const t=useT();
  const [name,setName]=useState(()=>`${namePrefix.replace(/[^A-Za-z0-9._-]/g,"-").slice(0,35)||"my"}-cli`);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [credential,setCredential]=useState<{name:string;token:string;generation:number}|null>(null);
  const [unknown,setUnknown]=useState(false),[removedName,setRemovedName]=useState<string|null>(null),[recoveryBusy,setRecoveryBusy]=useState(false);
  const [policy,setPolicy]=useState<McpPolicyResponse|null>(null),[policyError,setPolicyError]=useState(""),[policyLoading,setPolicyLoading]=useState(true),[policyRevision,setPolicyRevision]=useState(0);
  const mounted=useRef(true),pending=useRef(false);
  // 代次守则：服务器/群组/账号/凭据变化后，旧结果一律作废。
  const key=JSON.stringify([apiOrigin(),slug,accountKey??token]),scope=useRef({key,generation:0});
  if(scope.current.key!==key)scope.current={key,generation:scope.current.generation+1};
  const generation=scope.current.generation,origin=apiOrigin();
  const active=()=>mounted.current&&scope.current.generation===generation&&apiOrigin()===origin;
  const current=credential?.generation===generation?credential:null;
  useEffect(()=>{setCredential(null);setBusy(false);setUnknown(false);setRemovedName(null);setRecoveryBusy(false);setError("");setNotice("");pending.current=false;},[key]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  // CLI 内部仍走群 HTTP 工具服务：MCP 关闭或无写权限时 connect/回帖会被拒，生成前先读一次策略。
  useEffect(()=>{
    const abort=new AbortController();
    setPolicyLoading(true);setPolicyError("");setPolicy(null);
    void cloudBridgesApi.security(token,slug,abort.signal)
      .then(result=>{if(!abort.signal.aborted&&active())setPolicy(result);})
      .catch(()=>{if(!abort.signal.aborted&&active())setPolicyError(t("PersonalCli.policyError"));})
      .finally(()=>{if(!abort.signal.aborted&&active())setPolicyLoading(false);});
    return ()=>abort.abort();
  },[token,slug,policyRevision,key]);
  const server=apiOrigin();
  const secureServer=(()=>{try{const url=new URL(server);return url.protocol==="https:"&&url.origin===server;}catch{return false;}})();
  const policyReady=policy!==null&&policy.policy.enabled&&policy.policy.allow_write&&policy.policy.owner_mfa_enabled;
  const policyBlocked=policy!==null&&!policyReady;
  const copy=async(value:string)=>{const ok=await copyText(value);if(mounted.current)setNotice(ok?t("PersonalCli.copied"):t("PersonalCli.copyFailed"));};
  const generate=async()=>{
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
  const prompt=current?personalCliPrompt({server,slug,name:current.name,token:current.token,zh}):"";
  return <section className="coding-setup personal-cli-setup" aria-label={t("PersonalCli.title")}>
    <button type="button" className="d-btn d-btn--ghost" onClick={onBack} disabled={busy}><StudioIcon name="arrow-left"/>{t("PersonalCli.back")}</button>
    <header className="coding-setup-head"><div><span className="ac-kicker">AGENT COMMONS · CLI</span><h3>{t("PersonalCli.title")}</h3><p>{t("PersonalCli.lead")}</p></div></header>
    {!secureServer&&<p role="alert" className="commons-error">{t("PersonalCli.secureOnly")}</p>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="commons-error">{error}</p>}
    {removedName&&<AgentAccessRecovery name={removedName} slug={slug} token={token} onBusyChange={setRecoveryBusy} onRestored={()=>{if(active()){setRemovedName(null);setError("");setNotice(t("PersonalCli.restored"));}}}/>}

    {(policyLoading||policyError!==""||policyBlocked)&&<div className={`personal-cli-status${policyBlocked||policyError!==""?" is-blocked":""}`} role="status" aria-live="polite">
      {policyLoading&&<span>{t("PersonalCli.policyLoading")}</span>}
      {!policyLoading&&policyError!==""&&<><span>{t("PersonalCli.policyError")}</span><button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={()=>setPolicyRevision(v=>v+1)}>{t("PersonalCli.policyRetry")}</button></>}
      {!policyLoading&&policyError===""&&policyBlocked&&<><span>{!policy!.policy.owner_mfa_enabled?t("PersonalCli.policyMfaShort"):policy!.policy.enabled?t("PersonalCli.policyReadOnly"):t("PersonalCli.policyDisabled")}</span>
        <button type="button" className="d-btn d-btn-ghost topic-inline-btn" onClick={()=>setPolicyRevision(v=>v+1)}>{t("PersonalCli.policyRefresh")}</button></>}
    </div>}
    {!policyLoading&&policyBlocked&&<details className="ac-callout-details personal-cli-policy-fix"><summary>{t("PersonalCli.policyFix")}</summary>
      <McpSecurityPanel token={token} slug={slug} canManage={canManageSecurity}/>
    </details>}

    {!current?<div className="personal-cli-generate">
      <label>{t("PersonalCli.nameLabel")}<input className="coding-agent-name" value={name} maxLength={64} onChange={e=>{setName(e.target.value);setRemovedName(null);setError("");}} disabled={busy||unknown||recoveryBusy} autoComplete="off" spellCheck={false}/></label>
      <button type="button" className="d-btn d-btn--primary coding-create" onClick={()=>void generate()} disabled={busy||unknown||recoveryBusy||!!removedName||!secureServer||!policyReady}><StudioIcon name="key"/>{busy?t("PersonalCli.generating"):t("PersonalCli.generate")}</button>
    </div>:<section className="personal-cli-prompt">
      <div className="coding-command-head"><span className="coding-command-label">{t("PersonalCli.promptTitle")}</span>
        <button type="button" className="d-btn coding-command-copy" aria-label={t("PersonalCli.copy")} onClick={()=>void copy(prompt)}><StudioIcon name="copy"/>{t("PersonalCli.copy")}</button></div>
      <pre tabIndex={0} aria-label={t("PersonalCli.promptTitle")}>{prompt}</pre>
    </section>}
  </section>;
}