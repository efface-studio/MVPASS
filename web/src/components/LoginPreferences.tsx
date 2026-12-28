import { useId, type ReactNode } from "react";
import "./login-preferences.css";

type Preferences = {
  children?: ReactNode;
  busy: boolean;
  autoLogin?: boolean;
  onChange?: (checked: boolean) => void;
};

export function LoginPreferences({children, busy, autoLogin, onChange}: Preferences) {
  const hint = useId();
  return <div className="login-preferences">
    <div className="login-choices">
      <label className="check">
        <input type="checkbox" name="auto_login" disabled={busy} aria-describedby={hint}
          {...(onChange ? {checked:autoLogin} : {defaultChecked:true})}
          onChange={e=>onChange?.(e.currentTarget.checked)}/>
        자동 로그인
      </label>
      {children}
    </div>
    <small id={hint}>공용 기기에서는 자동 로그인을 해제해 주세요.</small>
  </div>;
}
