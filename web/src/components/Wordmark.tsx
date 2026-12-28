import Image from "next/image";

export const wordmarkSrc = "/mvpass.svg?v=644a32daea";

interface WordmarkProps {
  width: number;
  alt: string;
  eager?: boolean;
  operator?: boolean;
}

export function Wordmark({width, alt, eager, operator}: WordmarkProps) {
  const src = operator ? "/mvpass-operator.svg?v=f1b9e3dfab" : wordmarkSrc;
  return <Image src={src} width={width} height={Math.round(width * 590 / 2084)}
    alt={alt} loading={eager ? "eager" : "lazy"} unoptimized/>;
}
