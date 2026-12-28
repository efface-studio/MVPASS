import {useState, type FormEvent} from "react";
import {ArrowLeft, MapPin, Phone} from "lucide-react";
import {errorText, request, stamp, textField, useResource} from "@/lib/api";
import {followUps, type FollowUp} from "@/lib/signupStatus";
import {CopyValue} from "../CopyValue";
import {Loading} from "../Shared";
import "./member-records.css";

type Desk={name:string;help_phone:string;help_desk:string};
type Result=({state:"pending"|"follow_up";follow_up?:FollowUp;expires_at:number}&Desk)|{state:"approved"}|{state:"closed"};

function Contact({desk}:{desk:Desk}){
  return <div className="branch-contact">
    <strong>{desk.name}</strong>
    <p><MapPin size={15} aria-hidden/>{desk.help_desk||"지점 안내 데스크를 방문해 주세요."}</p>
    {desk.help_phone&&<a href={"tel:"+desk.help_phone.replace(/[^+0-9]/g,"")}><Phone size={15} aria-hidden/>{desk.help_phone}</a>}
  </div>;
}

export function ServiceDesk(){
  const [open,toggle]=useState(false);
  const {data,error}=useResource<Desk[]>(open?"/service-desk":null,0,0,"member");
  return <details className="branch-help" onToggle={event=>toggle(event.currentTarget.open)}>
    <summary>지점 연락처 · 방문 안내</summary>
    {!data ? <Loading shape="line" error={error}/> : data.length?
      data.map((desk,index)=><Contact key={desk.name+index} desk={desk}/>):<p>가입 지점의 안내 데스크를 방문해 주세요.</p>}
    <p>같은 용도의 코드를 다시 받으면 이전 코드는 만료됩니다.</p>
  </details>;
}

export function ReceiptProof({code,expires}:{code:string;expires:number}){
  return <div className="receipt-proof">
    <strong>가입 확인 코드</strong><CopyValue label="가입 확인 코드" value={code}/>
    <p>코드를 따로 보관하세요. {stamp(expires)}까지 로그인 화면에서 가입 상태를 확인할 수 있어요.</p>
  </div>;
}

export function SignupStatus({back}:{back:()=>void}){
  const [data,set]=useState<Result>();
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    const code=textField(form,"code").replace(/[- ]/g,"").toUpperCase();
    fail("");set(undefined);
    if(!/^[A-HJ-NP-Z2-9]{16}$/.test(code)){fail("영문과 숫자로 된 가입 확인 코드 16자리를 입력해 주세요.");return;}
    wait(true);
    try{set(await request<Result>("/signup-status","POST",{code},undefined,undefined,"member"));}
    catch(err){fail(errorText(err));}finally{wait(false);}
  }
  return <section className="member-access">
    <button type="button" className="link member-back" onClick={back}><ArrowLeft size={18}/>로그인으로</button>
    <h2>가입 신청 확인</h2>
    <p className="access-intro">가입을 신청할 때 받은 코드로 처리 상태를 확인하세요.</p>
    <form className="member-form" onSubmit={submit} onChange={()=>{set(undefined);fail("");}}>
      <label>가입 확인 코드<input name="code" required disabled={busy} autoCapitalize="characters"
        autoComplete="off" spellCheck={false} maxLength={19} placeholder="영문과 숫자 16자리"/></label>
      {error&&<p role="alert" className="notice error">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":"상태 확인"}</button>
    </form>
    {data&&<div className="receipt-proof" role="status">
      {data.state==="approved"?<><strong>가입 승인 완료</strong><p>신청한 아이디로 로그인하세요.</p></>:
        data.state==="closed"?<><strong>접수 종료</strong><p>신청에 관한 문의는 해당 지점으로 연락해 주세요.</p></>:
        <><strong>{data.state==="follow_up"&&data.follow_up?"보완 요청 · "+followUps[data.follow_up]:"승인 대기"}</strong>
          <p>{data.state==="follow_up"?"아래 지점에 문의해 필요한 자료를 확인하세요.":"지점에서 신청을 검토하고 있어요."}</p>
          <Contact desk={data}/><p>조회 기한 {stamp(data.expires_at)}</p></>}
    </div>}
    {(!data||data.state==="closed")&&<ServiceDesk/>}
  </section>;
}
