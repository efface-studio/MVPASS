// Use the browser package explicitly, including when Next renders on Node.
declare module "punycode/" {
  export function toUnicode(domain: string): string;
}
