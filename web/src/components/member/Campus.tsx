// The façade borrows the organization's accent. All geometry shares one horizon.
export function Campus(){
  return <svg className="campus" viewBox="0 0 464 240" fill="none" aria-hidden="true" focusable="false">
    <path d="M24 212c20-27 33-32 57-28 23-31 52-39 79-24 75-67 164-14 210 8 40-28 75 3 88 44Z" fill="#c2dff7"/>
    <path d="M38 114h60a9 9 0 0 0-12-10 15 15 0 0 0-29-3 11 11 0 0 0-19 13Zm284-62h85a13 13 0 0 0-20-13 20 20 0 0 0-38-4 12 12 0 0 0-16 8c-7 0-11 3-11 9Z" fill="#fff"/>
    <circle cx="134" cy="65" r="27" fill="#ffce72"/>
    <path d="m257 93 96-21 21 7v132H257Z" fill="#acc8e7"/>
    <path d="m256 93 97-21v139h-97Z" fill="#f8fbff"/>
    {[0,1,2,3].map(i=><path key={i} d={`M${280+i*17} ${100-i*3}l10-1.8V201h-10Z`} fill="#5495d1"/>)}
    <path d="M278 144h69M278 175h69" stroke="#f8fbff" strokeWidth="8"/>
    <path d="M97 120 201 98v111H97Z" fill="#94bddf"/>
    <path d="m97 120 24-5v94H97Z" fill="#638bcb"/>
    <path d="m121 115 89 9v85h-89Z" fill="#fff"/>
    {[0,1,2].map(i=><path key={i} d={`M${131+i*18} ${127+i*2}l12 1v26h-12Z`} fill="#5f97d3"/>)}
    <path d="M131 165h55v34h-55Z" fill="#80b5e5"/>
    <path d="M148 165v34m16-34v34" stroke="#fff" strokeWidth="4"/>
    <path d="m168 208 1-135 44-14 85 19v130Z" fill="currentColor"/>
    <path d="m169 73 44-14v149h-44Z" fill="#112d66" opacity=".3"/>
    <path d="m185 80 14-4v66h-14Z" fill="#9acdf8"/>
    <path d="m218 84 74 15v109h-74Z" fill="#f9fcff"/>
    <path d="m232 100 46 8v92h-46Z" fill="#476fab"/>
    <path d="m233 102 45 8v26h-45Z" fill="#83c4ee"/>
    <path d="m234 102 26 4-26 28Zm44 21-12 13h-7l19-21Z" fill="#bae4fa"/>
    <path d="M248 103v32m15-28v28m-31-16 46 6" stroke="#f9fcff" strokeWidth="3"/>
    <path d="m169 73 44-14 85 19" stroke="#fff" strokeWidth="5" strokeLinejoin="round"/>
    <path d="M222 205v-53h65v53" fill="#315c97"/>
    <path d="M231 204v-42h47v42" fill="#82b9eb"/>
    <path d="M254 162v42" stroke="#fff" strokeWidth="3"/>
    <path d="M216 143h93v15h-93Z" fill="#ffbf58"/>
    <path d="m216 143-19 5v11l19-1Z" fill="#ec934f"/>
    <path d="M210 158v52m92-52v52" stroke="#fff" strokeWidth="6"/>
    <path d="M188 202h121v11H188Z" fill="#bbd4ec"/>
    <path d="M188 207h121M188 202h121" stroke="#fff" strokeWidth="3"/>
    <path d="M248 64V23" stroke="#567db0" strokeWidth="3"/>
    <path d="M249 23c15-9 22 7 39-1v23c-17 9-25-7-39 1Z" fill="currentColor"/>
    <path d="M47 212c-4-20 13-29 30-22 11-20 41-20 49 4 15-6 25 3 22 18Zm263 0c-2-13 7-20 21-17 4-23 32-30 48-11 13-5 22 2 24 11 13-2 19 6 21 17Z" fill="#67c6b7"/>
    {[{x:73,y:200,s:.72,c:"#78d3bd"},{x:115,y:209,s:1,c:"#32b59d"},{x:392,y:204,s:1.18,c:"#42bba2"},{x:425,y:211,s:.74,c:"#89d9b0"}].map(t=>
      <g key={t.x} transform={`translate(${t.x} ${t.y}) scale(${t.s})`}>
        <path d="M-24-44C-24-66-15-97 0-97s24 31 24 53C24-28 14-20 0-20s-24-8-24-24Z" fill={t.c}/>
        <path d="M0-20v-77c15 0 24 31 24 53 0 16-10 24-24 24Z" fill="#136881" opacity=".13"/>
        <path d="M0-62V0m0-32-11-12m11 1L10-53" stroke="#24627d" strokeWidth="3.5" strokeLinecap="round"/>
      </g>)}
    <path d="M16 213h436" stroke="#aaccec" strokeWidth="2" strokeLinecap="round"/>
    <path d="M239 217h42l54 23H204Z" fill="#fff" opacity=".75"/>
    <path d="M41 222h90m222 1h62M82 231h48" stroke="#beddf5" strokeWidth="3" strokeLinecap="round"/>
    <path d="M134 195h37m-33 0v15m29-15v15m-33-23h37" stroke="#ca8443" strokeWidth="4" strokeLinecap="round"/>
    <path d="m34 66 7 4 7-4m19-16 6 3 6-3m318 29 6 3 6-3" stroke="#5a7fa9" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}
