import Image from "next/image";

interface WordmarkProps {
  width: number;
  alt: string;
  eager?: boolean;
  operator?: boolean;
}

export function Wordmark({width, alt, eager, operator}: WordmarkProps) {
  const path = operator ? "/mvpass-operator.svg" : "/mvpass.svg";
  return <Image src={path + "?v=644a32daea"} width={width} height={Math.round(width * 590 / 2084)}
    alt={alt} loading={eager ? "eager" : "lazy"} unoptimized/>;
}
