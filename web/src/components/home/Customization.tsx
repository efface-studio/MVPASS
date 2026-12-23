import { guidePath } from "@/lib/publicSite";
import { ArrowUpRight } from "lucide-react";

export function Customization() {
  return <div className="mp-customize">
    <p>모든 화면과 기능은 예시예요. 기관에 맞춰 직접 설정하고, 필요한 기능은 협의 후 추가할 수 있어요.</p>
    <a href={guidePath}>도입 가이드<ArrowUpRight size={17} aria-hidden/></a>
    <a href={"mailto:contact@efface.dev?subject="+encodeURIComponent("MovePass 맞춤 기능 문의")}>
      맞춤 기능 문의<ArrowUpRight size={17} aria-hidden/>
    </a>
  </div>;
}
