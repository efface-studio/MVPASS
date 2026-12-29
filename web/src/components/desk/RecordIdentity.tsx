import { Building2 } from "lucide-react";
import { CopyValue } from "../CopyValue";

export function RecordIdentity({ name, value, account=false }: { name:string; value:string; account?:boolean }) {
  return <div className="desk-identity">
    <span className="desk-stamp" aria-hidden>{account ? name.charAt(0).toUpperCase() : <Building2 size={20}/>}</span>
    <div><b>{name}</b><small>{value}</small></div>
    <CopyValue label={account?"아이디":"기관 주소"} value={account ? name : value}/>
  </div>;
}
