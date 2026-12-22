/** Signed-in views only. A four-module quiet zone stays white in every tenant theme. */
export function CodeImage({matrix,label}:{matrix:string[];label:string}){
  const size=matrix.length+8;
  const path=matrix.map((line,y)=>Array.from(line.matchAll(/1+/g),match=>
    "M"+(match.index+4)+" "+(y+4)+"h"+match[0].length+"v1h-"+match[0].length+"z"
  ).join("")).join("");
  return <svg className="code-image" role="img" aria-label={label} shapeRendering="crispEdges"
    viewBox={"0 0 "+size+" "+size} width={size*7} height={size*7}>
    <rect width={size} height={size} fill="white"/>
    <path fill="black" d={path}/>
  </svg>;
}
