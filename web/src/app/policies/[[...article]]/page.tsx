import "../../home.css";
import { policyDocument } from "@/components/public/Documents";

type Props = { params: Promise<{article?: string[]}> };
export async function generateMetadata({params}: Props) {
  return policyDocument("ko",(await params).article ?? []).metadata;
}
export default async function PolicyPage({params}: Props) {
  return policyDocument("ko",(await params).article ?? []).content;
}
