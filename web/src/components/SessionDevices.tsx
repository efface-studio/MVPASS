import { useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { request, stamp, useResource } from "@/lib/api";
import type { ProtectedArea } from "@/lib/session";
import { Loading, Modal } from "./Shared";
import "./account-access.css";

type Device = {
  handle: string;
  client: string | null;
  current: boolean;
  started: string | null;
  last_seen_at: string | null;
  expires_at: string;
};
type Props = { area: ProtectedArea; csrf: string; close: () => void; onChanged?: () => void };

function moment(date: string) {
  return <time dateTime={date}>{stamp(Date.parse(date)/1000)}</time>;
}

export function SessionDevices({area, csrf, close, onChanged}: Props) {
  const endpoint = "/account/sessions";
  const [revision, reload] = useState(0);
  const [target, choose] = useState<Device>();
  const {data, error} = useResource<Device[]>(endpoint, revision, 0, area);
  if (target) return <Modal key={target.handle} title="이 접속을 종료할까요?" save="접속 종료" danger
    close={()=>choose(undefined)} onSave={async()=>{
      await request(endpoint+"/"+target.handle, "DELETE", undefined, csrf, undefined, area);
      choose(undefined);
      reload(v=>v+1);
      onChanged?.();
    }}>
    <p><strong>{target.client ?? "브라우저 정보 없음"}</strong></p>
    {target.started && <p>로그인 {moment(target.started)}</p>}
    <p>선택한 브라우저에서 다시 로그인해야 합니다. 다른 접속은 유지됩니다.</p>
  </Modal>;

  return <Modal title="로그인한 기기" close={close}>
    <p className="muted">브라우저별 최근 접속과 만료 시각입니다. 한국 시간 기준이며 최근 접속은 1분 간격으로 갱신됩니다.</p>
    {!data ? <Loading shape="list" error={error}/> :
      <ul className="personal-sessions">
        {[...data].sort((a,b)=>Number(b.current)-Number(a.current)).map(item=>{
          const Icon = /iPad|iPhone|Android/.test(item.client ?? "") ? Smartphone : Monitor;
          return <li key={item.handle}>
            <Icon aria-hidden/>
            <div>
              <strong>{item.client ?? "브라우저 정보 없음"}</strong>
              {item.last_seen_at && <small>최근 접속 {moment(item.last_seen_at)}</small>}
              {item.started && <small>로그인 {moment(item.started)}</small>}
              <small>만료 {moment(item.expires_at)}</small>
            </div>
            {item.current ? <b>현재 접속</b> :
              <button type="button" className="btn" onClick={()=>choose(item)}>접속 종료</button>}
          </li>;
        })}
      </ul>}
    {revision>0 && <span role="status">선택한 접속을 종료했습니다.</span>}
  </Modal>;
}
