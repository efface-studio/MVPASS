import { useId } from "react";
import { tenantDomain, tenantLabel } from "@/lib/tenantAddress";

type AddressProps = {
  label: string;
  value: string;
  onChange: (code:string) => void;
  readOnly?: boolean;
  invalid?: boolean;
  description?: string;
};

function prefix(input:string) {
  const value=input.trim().toLowerCase();
  const host=value.replace(/^https?:\/\//,"").replace(/\/(?:admin\/?)?$/,"");
  const suffix="."+tenantDomain;
  return host.endsWith(suffix) ? tenantLabel(host.slice(0,-suffix.length)) : value;
}

export function OrganizationAddress({label,value,onChange,readOnly,invalid,description}:AddressProps) {
  const help=useId();
  return <label>
    {label}
    <span className="organization-address">
      <input name="slug" aria-label={label} value={value} required readOnly={readOnly} aria-invalid={invalid}
        aria-describedby={description?help+" "+description:help} onChange={e=>onChange(prefix(e.target.value))}
        autoCapitalize="none" autoComplete="off" spellCheck={false} autoCorrect="off" maxLength={120}
        placeholder="youth"/>
      <span aria-hidden="true">.{tenantDomain}</span>
    </span>
    <span className="sr-only" id={help}>.{tenantDomain} 앞의 기관 코드만 입력하세요.</span>
  </label>;
}
