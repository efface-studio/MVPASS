"use client";

import { useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { request, stamp, textField, useResource } from "@/lib/api";
import { Loading, Modal, Pill } from "../Shared";
import { Picker } from "../Picker";
import { ExcelButton } from "../ExcelButton";
import { ClubFields, ClubHeading, Empty, More, NoticeBody, readClub } from "./Shared";
import { categories, decisions, type Access, type ClubManagement, type Notice, type Panel } from "./types";
import ClubRoll from "./ClubRoll";

const tabs={review:"가입 심사",people:"동아리원",attendance:"활동 출석",posts:"소식",settings:"운영 설정"};
type View=keyof typeof tabs;

export default function ClubControl({path,area,csrf,back,ctx}:Access&{back:()=>void}){
  const [revision,update]=useState(0);
  const refresh=()=>update(n=>n+1);
  const [view,select]=useState<View>("review");
  const [offset,move]=useState(0);
  const [posts,page]=useState(0);
  const query="?offset="+offset+"&post_offset="+posts;
  const {data,error}=useResource<ClubManagement>(path+"/manage"+query,revision,0,area);
  if(!data)return <>
    <button type="button" className="link" onClick={back}>돌아가기</button>
    <Loading shape="form" error={error}/>
  </>;
  const panel={path,area,csrf,refresh,data,ctx};
  return <>
    <ClubHeading club={data.club} back={back} returnLabel={area==="admin"?"동아리 목록":"동아리로 돌아가기"}/>
    <div className="club-line">
      <span className="muted">{area==="member"?"담당자 메뉴 · ":""}동아리원 {data.members.length}명 · 활동 {data.sessions.length}회</span>
      <button className="link" type="button" onClick={refresh}><RefreshCw size={14}/>새로고침</button>
    </div>
    <nav className="club-nav" aria-label="동아리 운영">
      {(Object.keys(tabs) as View[]).map(key=><button key={key} type="button" aria-pressed={key===view} onClick={()=>select(key)}>{tabs[key]}</button>)}
    </nav>
    {view==="review"&&<ReviewList {...panel} offset={offset} move={move}/>}
    {view==="people"&&<People {...panel}/>}
    {view==="attendance"&&<ClubRoll {...panel}/>}
    {view==="posts"&&<Posts {...panel} offset={posts} move={page}/>}
    {view==="settings"&&<Settings {...panel}/>}
  </>;
}

type Slice=Panel&{offset:number;move:(offset:number)=>void};

function ReviewList({data,path,area,ctx,csrf,refresh,offset,move}:Slice){
  const [review,set]=useState<{id:string;approve:boolean}>();
  const leave=()=>set(undefined);
  const picked=data.applications.find(a=>a.id===review?.id);
  return <>
    <div className="club-line">
      <h3>가입 신청 내역</h3>
      {ctx&&area==="admin"&&<ExcelButton ctx={ctx} name="동아리-가입심사" path={path+"/manage/directory.xlsx?view=reviews"}
        disabled={!data.applications.length&&offset===0}/>}
    </div>
    {data.applications.length===0&&<Empty text="이 페이지에 가입 신청이 없습니다."/>}
    {data.applications.map(row=><article key={row.id} className="club-row">
      <div className="club-line">
        <div><strong>{row.name}</strong><small>{stamp(row.submitted_at)}</small></div>
        <Pill tone={row.state==="pending"?"warn":row.state==="approved"?"good":""}>{decisions[row.state]}</Pill>
      </div>
      <p className="club-prose">{row.motivation}</p>
      {row.reason&&<p className="muted">처리 사유 · {row.reason}</p>}
      {row.state==="pending"&&<div className="club-actions">
        <button className="btn" type="button" onClick={()=>set({id:row.id,approve:false})}>반려</button>
        <button className="btn primary" type="button" disabled={!data.club.active} onClick={()=>set({id:row.id,approve:true})}>가입 승인</button>
      </div>}
    </article>)}
    <More count={data.applications.length} offset={offset} step={50} move={move}/>
    {review&&picked&&<Modal title={review.approve?"가입을 승인할까요?":"가입을 반려할까요?"} save={review.approve?"승인":"반려"}
      close={leave} danger={!review.approve} onSave={async form=>{
        await request(path+"/manage/applications/"+picked.id,"POST",{
          decision:review.approve?"approved":"rejected",reason:textField(form,"reason"),
        },csrf,undefined,area);
        leave();move(0);refresh();
        ctx?.refresh(review.approve?"가입을 승인했습니다.":"가입을 반려했습니다.");
      }}>
      <p>{data.club.name} · {picked.name}</p>
      <label>신청자에게 보일 사유 (선택)<textarea name="reason" maxLength={300}/></label>
    </Modal>}
  </>;
}

function People({data,path,area,ctx,csrf,refresh}:Panel){
  const [change,set]=useState<{id:string;remove:boolean}>();
  const person=data.members.find(m=>m.user_id===change?.id);
  const leave=()=>set(undefined);
  const title=change?.remove?"명단에서 제외":person?.role==="leader"?"일반 회원으로 변경":"회장 지정";
  return <>
    <div className="club-line">
      <h3>동아리원 {data.members.length}명</h3>
      {ctx&&area==="admin"&&<ExcelButton ctx={ctx} name="동아리-동아리원" path={path+"/manage/directory.xlsx?view=members"}
        disabled={!data.members.length}/>}
    </div>
    <p className="muted">회장은 명단에 표시되는 역할입니다. 운영 권한은 운영 설정에서 담당자에게 부여합니다.</p>
    {data.members.length===0&&<Empty text="가입한 동아리원이 없습니다."/>}
    {data.members.map(m=><div className="club-line club-row" key={m.user_id}>
      <div><strong>{m.name} · {m.role==="leader"?"회장":"회원"}</strong><small>{stamp(m.joined_at)} 가입</small></div>
      <div className="club-actions">
        <button type="button" className="btn" onClick={()=>set({id:m.user_id,remove:false})}>{m.role==="leader"?"회장 해제":"회장 지정"}</button>
        <button type="button" className="btn negative" onClick={()=>set({id:m.user_id,remove:true})}>명단 제외</button>
      </div>
    </div>)}
    {person&&change&&<Modal title={title} close={leave} danger={change.remove} save={change.remove?"제외":"변경"} onSave={async()=>{
      const role=change.remove?"remove":person.role==="leader"?"member":"leader";
      await request(path+"/manage/roster/"+person.user_id+"/"+role,"PUT",undefined,csrf,undefined,area);
      leave();refresh();
    }}>
      <p>{data.club.name} · {person.name}</p>
      {change.remove&&<p>동아리 소식과 활동 출석 이용이 중지됩니다. 기존 출석부는 보존됩니다.</p>}
    </Modal>}
  </>;
}

function Posts({data,path,area,csrf,refresh,offset,move}:Slice){
  const [draft,set]=useState<{post?:Notice;remove?:boolean}>();
  const leave=()=>set(undefined);
  const post=draft?.post;
  return <>
    <div className="club-line">
      <h3>회원 전용 소식</h3>
      <button className="btn primary" type="button" onClick={()=>set({})}><Plus size={16}/>소식 작성</button>
    </div>
    {data.posts.length===0&&<Empty text="아직 등록된 소식이 없습니다."/>}
    {data.posts.map(n=><article key={n.id} className="club-row">
      <NoticeBody post={n}/>
      <div className="club-actions">
        <button className="link" type="button" onClick={()=>set({post:n})}>수정</button>
        <button className="link negative" type="button" onClick={()=>set({post:n,remove:true})}>삭제</button>
      </div>
    </article>)}
    <More count={data.posts.length} offset={offset} step={20} move={move}/>
    {draft&&<Modal title={draft.remove?"소식을 삭제할까요?":post?"소식 수정":"소식 작성"} close={leave}
      save={draft.remove?"삭제":post?"저장":"게시"} danger={draft.remove} onSave={async form=>{
        const url=path+"/manage/posts"+(post?"/"+post.id+"?revision="+post.revision:"");
        const body=draft.remove?undefined:{kind:form.get("kind"),title:textField(form,"title"),body:textField(form,"body")};
        await request(url,draft.remove?"DELETE":post?"PUT":"POST",body,csrf,undefined,area);
        leave();move(0);refresh();
      }}>
      {draft.remove?<p>{post?.title}</p>:<>
        <label>분류<Picker name="kind" label="소식 분류" defaultValue={post?.kind??"notice"} required
          options={Object.entries(categories).map(([value,label])=>({value,label}))}/></label>
        <label>제목<input name="title" defaultValue={post?.title} minLength={2} maxLength={100} required/></label>
        <label>내용<textarea name="body" defaultValue={post?.body} rows={6} minLength={2} maxLength={2000} required/></label>
        <span className="muted">가입이 승인된 동아리원과 담당자만 볼 수 있습니다.</span>
      </>}
    </Modal>}
  </>;
}

function Settings({data,path,area,csrf,refresh}:Panel){
  const staff=area==="admin";
  const [mode,set]=useState<"edit"|"appoint"|null>(null);
  const [remove,revoke]=useState("");
  const close=()=>{set(null);revoke("");};
  const {club,managers}=data;
  return <>
    <div className="club-line"><h3>동아리 소개</h3><button className="btn" type="button" onClick={()=>set("edit")}>정보 수정</button></div>
    <p>{club.summary}</p><p className="club-prose">{club.description}</p>
    {club.target&&<p className="muted">참여 대상 · {club.target}</p>}
    {mode==="edit"&&<Modal title="동아리 정보 수정" close={close} onSave={async form=>{
      await request(path+(staff?"":"/intro")+"?revision="+club.revision,"PUT",readClub(form,staff),csrf,undefined,area);
      close();refresh();
    }}><ClubFields club={club} staff={staff}/></Modal>}
    {staff&&<>
      <div className="club-line"><h3>운영 담당자</h3>
        <button type="button" className="btn" onClick={()=>set("appoint")}><Plus size={16}/>담당자 지정</button>
      </div>
      <p className="muted">담당자는 회원 웹에서 이 동아리의 신청 심사, 명단과 소식, 소개, 활동 출석을 관리합니다.</p>
      {!managers?.length&&<Empty text="지정한 담당자가 없습니다."/>}
      {managers?.map(row=><div className="club-row club-line" key={row.user_id}>
        <div><strong>{row.name}</strong><small>{stamp(row.assigned_at)} 지정</small></div>
        <button className="btn negative" type="button" onClick={()=>revoke(row.user_id)}>권한 해제</button>
      </div>)}
      {mode==="appoint"&&<Modal title="운영 담당자 지정" save="지정" close={close} onSave={async form=>{
        await request(path+"/managers","POST",{login:textField(form,"login")},csrf);
        close();refresh();
      }}>
        <label>승인된 회원 아이디<input name="login" autoCapitalize="none" autoComplete="off" maxLength={64} required/></label>
        <p className="muted">선택한 사업장에 등록된 회원에게만 권한을 줄 수 있습니다.</p>
      </Modal>}
      {remove&&<Modal title="담당자 권한을 해제할까요?" close={close} danger save="해제" onSave={async()=>{
        await request(path+"/managers/"+remove,"DELETE",undefined,csrf);close();refresh();
      }}><p>{managers?.find(row=>row.user_id===remove)?.name} 님은 이 동아리를 관리할 수 없게 됩니다.</p></Modal>}
    </>}
  </>;
}
