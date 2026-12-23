"use client";

import {memberRead} from "@/lib/memberLoad";
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {Plus,X} from "lucide-react";
import {errorText,localDate,request,textField} from "@/lib/api";
import {newReceipt,readSubmission,requestTimes,type Asset,type Receipt} from "@/lib/applications";
import {focusInvalidControl,type FormDefinition} from "@/lib/forms";
import {bookingDateAvailable,type LoadSlots} from "@/lib/booking";
import {serviceSeconds,useServiceTime} from "../useServiceTime";
import {BookingSlots} from "../BookingSlots";
import {Modal} from "../Shared";
import {ContactFields,FormNotice,QuestionFields} from "../QuestionFields";
import type {Member} from "../member/Account";

type Props={room:Asset;member:Member;form:FormDefinition;done:(row:Receipt)=>void};
type Review={attendees:{name:string;last:string;leader:boolean}[]};
type Body=ReturnType<typeof readSubmission> & {party:{companions:{name:string;number:string}[]}};

export function CenterBooking({room,member,form,done}:Props){
  const group=member.modules?.includes("facility_party");
  const [ids,select]=useState<number[]>([]);
  const serial=useRef(0);
  const [version,reload]=useState(0);
  const [review,confirm]=useState<(Review&{body:Body})>();
  const cutoff=review?review.body.starts-(room.booking?.notice??0)*60:undefined;
  const now=useServiceTime(cutoff===undefined?[]:[cutoff+1],!!review);
  function late(at:number){
    return review!==undefined&&cutoff!==undefined&&(
      at>cutoff||!bookingDateAvailable(localDate(review.body.starts).slice(0,10),localDate(at),room.booking)
    );
  }
  const [busy,pending]=useState(false);
  const [error,fail]=useState<{message:string;focus:boolean}>();
  const problem=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{
    if(error?.focus){
      problem.current?.focus({preventScroll:true});
      problem.current?.scrollIntoView({block:"nearest"});
    }
  },[error]);
  const load=useCallback<LoadSlots>((data,signal)=>request("/slots","POST",data,member.csrf,signal,"member"),[member.csrf]);
  const nonce=useRef("");
  const formEl=useRef<HTMLFormElement>(null);
  const checking=useRef<AbortController|null>(null);
  useEffect(()=>()=>checking.current?.abort(),[]);
  const addButton=useRef<HTMLButtonElement>(null);
  const focusAfterEdit=useRef<string>("");
  useLayoutEffect(()=>{
    const field=focusAfterEdit.current;
    if(!field)return;
    focusAfterEdit.current="";
    const control=formEl.current?.elements.namedItem(field);
    (control instanceof HTMLInputElement?control:addButton.current)?.focus();
  },[ids]);

  function addPerson(){
    const id=++serial.current;
    focusAfterEdit.current="name-"+id;
    select([...ids,id]);
  }

  function removePerson(index:number){
    const next=ids[index+1]??ids[index-1];
    focusAfterEdit.current=next?"name-"+next:"add";
    select(ids.filter((_,i)=>i!==index));
  }

  async function verify(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(checking.current||review)return;
    if(focusInvalidControl(event.currentTarget)){
      fail({message:"필수 항목과 입력 형식을 확인해 주세요.",focus:false});
      return;
    }
    const data=new FormData(event.currentTarget);
    const task=new AbortController();
    checking.current=task;
    pending(true);fail(undefined);
    try{
      const companions=ids.map(id=>({name:textField(data,"name-"+id),number:textField(data,"number-"+id)}));
      if(new Set(companions.map(p=>p.number)).size!==companions.length)throw Error("같은 회원이 두 번 들어갔습니다. 동반 회원을 확인해 주세요.");
      nonce.current ||= newReceipt();
      const body={...readSubmission(data,"room",nonce.current),party:{companions}};
      const checked=await memberRead(task.signal,signal=>request<Review>("/party","POST",body.party,member.csrf,signal,"member"));
      if(!task.signal.aborted)confirm({...checked,body});
    }catch(err){
      if(task.signal.aborted)return;
      fail({message:errorText(err),focus:true});
    }finally{
      checking.current=null;
      pending(false);
    }
  }

  async function submit(){
    if(!review)return;
    if(late(serviceSeconds()))throw Error("선택한 시간이 마감됐어요. 다시 선택해 주세요.");
    try{
      const row=await request<Receipt>("/applications","POST",review.body,member.csrf,undefined,"member");
      confirm(undefined);
      done(row);
    }catch(e){
      if(e instanceof TypeError)throw e;
      confirm(undefined);
      fail({message:errorText(e),focus:true});
      reload(k=>k+1);
    }
  }

  return <section className="application-page yc-reserve">
    <form ref={formEl} onSubmit={verify} noValidate>
      <fieldset disabled={busy||!!review}>
        <input type="hidden" name="resource_id" value={room.id}/>
        <input type="hidden" name="quantity" value={ids.length+1}/>
        <BookingSlots channel="member" key={version} resource={room.id} policy={room.booking} load={load}/>
        <div className="yc-party">
          <div className="party-overview">
            <div><h3>이용자 {ids.length+1}명</h3><p>대표자 {member.name} 님</p></div>
            {group&&<button ref={addButton} type="button" className="link" disabled={ids.length+1>=(member.operations?.party_limit??1)}
              onClick={addPerson}><Plus size={17} aria-hidden/>동반 회원 추가</button>}
          </div>
          {group&&<>
          <p>이 지점의 회원만 함께 이용할 수 있어요.{ids.length>0&&" 회원번호는 각자의 내 정보에서 확인하세요."}</p>
          {ids.map((id,i)=><div key={id} className="yc-person">
            <label>동반 회원 {i+1}<input name={"name-"+id} required autoComplete="off" placeholder="이름" maxLength={80}/></label>
            <label>회원번호<input name={"number-"+id} required inputMode="numeric" autoComplete="off" pattern="[0-9]{8}" placeholder="숫자 8자리" maxLength={8}/></label>
            <button type="button" className="icon" aria-label={"동반 회원 "+(i+1)+" 삭제"} onClick={()=>removePerson(i)}><X size={18}/></button>
          </div>)}
          </>}
        </div>
        <div className="form-responses">
          <FormNotice form={form}/>
          <ContactFields form={form} applicant={member}/>
          <QuestionFields form={form}/>
          <div className="request-consent">
            <details><summary>예약 정보 수집·이용 안내</summary>
              <p>{group?"대표자와 동반 회원의":"대표자의"} 이름과 회원번호로 자격을 확인합니다. 예약과 이용 내역 관리에 필요한 일정, 지점, 공간, 회원 구분 정보와 신청 답변을 처리합니다. 연락처와 신청 답변은 이용 예정 종료 후 30일까지 보관하며 취소하면 바로 삭제합니다.</p>
              <p>현장에서 실제 이용자로 확인된 회원만 실적에 포함됩니다. 필수 정보 제공에 동의하지 않으면 예약이 어렵습니다.</p>
            </details>
            <label className="check"><input name="agree" type="checkbox" required/>이용자 정보를 확인했으며 예약 정보 수집·이용에 동의합니다. (필수)</label>
          </div>
        </div>
      </fieldset>
      {error&&<p ref={problem} role="alert" tabIndex={-1} className="notice error">{error.message}</p>}
      <button type="submit" className="btn primary" disabled={busy||!!review}>{busy?"이용자 확인 중":"예약 내용 확인"}</button>
    </form>
    {review&&(late(now)?<Modal title="예약 시간이 마감됐어요" close={()=>confirm(undefined)}>
      <p role="status">선택한 시간이 마감됐어요. 다른 이용 시간을 선택해 주세요.</p>
    </Modal>:<Modal title="공간 예약을 확정할까요?" close={()=>confirm(undefined)} onSave={submit} save="예약 확정">
      <dl className="application-details">
        <div><dt>공간</dt><dd>{member.site} · {room.name}</dd></div>
        <div><dt>일시</dt><dd>{requestTimes(review.body)}</dd></div>
        <div><dt>이용자</dt><dd>{review.attendees.length}명</dd></div>
        {review.attendees.map((p,i)=><div key={i}><dt>{p.leader?"대표자":"동반 회원"}</dt><dd>{p.name} · ***{p.last}***</dd></div>)}
        <div><dt>필수 동의</dt><dd>동의함</dd></div>
      </dl>
      <p>예약은 바로 확정됩니다. 예약 시작 후 {member.operations?.release_minutes}분이 지나기 전에 지점 키오스크에서 실제 이용자를 등록하세요. 미등록 시 다른 회원이 이용할 수 있습니다.</p>
    </Modal>)}
  </section>;
}
