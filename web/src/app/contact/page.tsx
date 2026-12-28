import { contactDocument } from "@/components/public/Contact";
import "../home.css";

export const metadata = contactDocument("ko").metadata;

export default function Contact() {
  return contactDocument("ko").content;
}
