import {providers, type SocialConnection} from "@/lib/social";
import PasswordField from "./PasswordField";

export function Credentials({signup=false,initial=""}:{signup?:boolean;initial?:string}) {
  return <>
    <label>아이디<input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false}
      defaultValue={initial} placeholder={signup?"영문, 숫자, 마침표, 밑줄, 하이픈":"아이디 입력"}
      pattern="[a-zA-Z0-9._\-]+" maxLength={64} required/></label>
    <PasswordField create={signup}/>
  </>;
}

export function LinkConsent({link}:{link:SocialConnection}) {
  return <label className="check social-consent">
    <input type="checkbox" required/>
    <span>{providers[link.provider].name} 계정 연결에 동의합니다.
      <small>로그인에 필요한 식별값을 기관별로 변환해 연결 해제 또는 회원 탈퇴 시까지 보관합니다.</small>
    </span>
  </label>;
}
