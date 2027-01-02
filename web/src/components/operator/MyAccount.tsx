import { useState } from "react";
import {
  ArrowUpRight, ChevronRight, Clock3, KeyRound, LogIn, LogOut, Monitor, MonitorOff, ShieldCheck, UserPlus,
} from "lucide-react";
import { SessionDevices } from "../SessionDevices";
import { request, useResource } from "@/lib/api";
import { Loading, Modal, Pill } from "../Shared";
import { DeskHeading } from "../desk/DeskHeading";
import PasswordField from "../member/PasswordField";
import { actions, updated, type WorkspaceProps } from "./options";

const icons = {
  login: LogIn, logout: LogOut, "operator.password": KeyRound,
  "operator.logout_others": MonitorOff, "operator.created": UserPlus, "operator.joined": UserPlus,
};
type Activity = {
  expires_at: number;
  other_sessions: number;
  activity: { action: keyof typeof icons; created_at: string }[];
};
type Props = WorkspaceProps & { logout: () => void; exit: () => void; onChanged: (message: string) => void };
const fullTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function SecurityLog({ rows }: { rows: Activity["activity"] }) {
  return <ol className="security-log">
    {rows.map(({action, created_at}, index) => {
      const Icon = icons[action] ?? ShieldCheck;
      return <li key={created_at + action + index}>
        <Icon aria-hidden/>
        <span>{actions[action] ?? "계정 변경"}</span>
        <time dateTime={created_at}>{fullTime.format(new Date(created_at))}</time>
      </li>;
    })}
  </ol>;
}

export function MyAccount({user, revision, logout, exit, onChanged}: Props) {
  const [dialog, open] = useState<"password" | "sessions" | "devices">();
  const { data, error } = useResource<Activity>("/account/activity", revision, 60000, "platform");
  const close = () => open(undefined);
  const expiry = new Date((data?.expires_at ?? user.expires_at) * 1000).toISOString();
  return <div className="operator-account">
    <DeskHeading title="내 계정"/>
    <header className="operator-identity">
      <span aria-hidden>{user.login.charAt(0).toUpperCase()}</span>
      <div><strong>{user.login}</strong><p>무브패스 서비스 운영자</p></div>
      <button type="button" className="btn" onClick={logout}><LogOut/>로그아웃</button>
    </header>
    <div className="operator-security">
      <section aria-label="로그인 관리">
        <div className="security-title">
          <h2>로그인 관리</h2>
          <button className="link" type="button" aria-haspopup="dialog" onClick={()=>open("devices")}>로그인한 기기<ChevronRight/></button>
        </div>
        {dialog==="devices" && <SessionDevices area="platform" csrf={user.csrf} close={close} onChanged={()=>onChanged("선택한 접속을 종료했습니다.")}/>}
        <div className="security-line">
          <Clock3 aria-hidden/>
          <div><h3>현재 로그인 만료</h3><p><time dateTime={expiry}>{updated(expiry)}</time></p></div>
          <Pill tone="good">접속 중</Pill>
        </div>
        <div className="security-line">
          <Monitor aria-hidden/>
          <div><h3>다른 접속</h3>
            {!data ? error ? <p>접속 수를 확인할 수 없습니다.</p> : <Loading shape="line"/> :
              <p>{data.other_sessions ? "현재 접속 외 " + data.other_sessions.toLocaleString() + "개가 로그인 중입니다." : "현재 접속만 로그인 중입니다."}</p>}
          </div>
          <button type="button" className="btn" aria-haspopup="dialog" disabled={!data?.other_sessions}
            onClick={() => open("sessions")}>다른 접속 종료</button>
        </div>
        <div className="security-line">
          <KeyRound aria-hidden/>
          <div><h3>비밀번호</h3><p>변경 후에는 모든 접속이 종료됩니다.</p></div>
          <button type="button" className="btn" aria-haspopup="dialog" onClick={() => open("password")}>비밀번호 변경<ChevronRight/></button>
        </div>
      </section>
      <section aria-label="최근 보안 활동">
        <div className="security-title">
          <h2>최근 보안 활동</h2>
          <a href="#changes" className="link">전체 변경 이력<ArrowUpRight aria-hidden/></a>
        </div>
        <p>본인 계정의 최근 8건을 한국 시간으로 표시합니다.</p>
        {!data ? <Loading shape="list" error={error}/> : data.activity.length ?
          <SecurityLog rows={data.activity}/> : <p>아직 기록된 활동이 없습니다.</p>}
      </section>
    </div>
    {dialog === "sessions" && <Modal title="다른 접속 종료" save="접속 종료" danger close={close} onSave={async () => {
      const result = await request<{ended:number}>("/account/logout-others", "POST", {}, user.csrf, undefined, "platform");
      close();
      onChanged(result.ended ? "다른 접속 " + result.ended.toLocaleString() + "개를 종료했습니다." : "종료할 다른 접속이 없습니다.");
    }}>
      <p>현재 브라우저의 로그인은 유지됩니다. 이 운영자 계정으로 로그인한 다른 브라우저와 기기는 다시 로그인해야 합니다.</p>
    </Modal>}
    {dialog === "password" && <Modal title="운영자 비밀번호 변경" save="비밀번호 변경" close={close} onSave={async form => {
      const password = form.get("password");
      if (password !== form.get("repeat")) throw Error("비밀번호 확인이 일치하지 않습니다.");
      if (password === form.get("current")) throw Error("현재와 다른 비밀번호를 입력해 주세요.");
      await request("/account/password", "PUT", { current:form.get("current"), password }, user.csrf, undefined, "platform");
      exit();
    }}>
      <p>변경하면 모든 기기에서 로그아웃합니다. 새 비밀번호로 다시 로그인해 주세요.</p>
      <div className="operator-password">
        <input type="hidden" name="username" autoComplete="username" value={user.login}/>
        <PasswordField label="현재 비밀번호" name="current"/>
        <PasswordField label="새 비밀번호" create/>
        <PasswordField label="새 비밀번호 확인" name="repeat" create/>
      </div>
    </Modal>}
  </div>;
}
