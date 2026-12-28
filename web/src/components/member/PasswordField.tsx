import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

type Props = { label?:string; name?:string; create?:boolean; error?:string; toggleLabel?:string };

export default function PasswordField({label="비밀번호",name="password",create=false,error,toggleLabel}:Props) {
  const [visible,toggle]=useState(false);
  const id=useId();
  return <div className="member-secret">
    <label htmlFor={id}>{label}</label>
    <span className="member-password">
      <input id={id} name={name} autoComplete={create?"new-password":"current-password"}
        aria-invalid={error?true:undefined} aria-describedby={error?id+"-error":undefined}
        type={visible?"text":"password"} minLength={create?8:1} required maxLength={256}
        autoCapitalize="none" spellCheck={false} placeholder={create?"8자 이상":"비밀번호 입력"}/>
      <button className="icon" type="button" aria-label={(toggleLabel??label)+(visible?" 숨기기":" 보기")}
        aria-controls={id} onClick={()=>toggle(!visible)}>
        {visible?<EyeOff/>:<Eye/>}
      </button>
    </span>
    {error&&<small id={id+"-error"} role="alert">{error}</small>}
  </div>;
}
