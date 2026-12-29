import { Picker } from "./Picker";

export const emptyPeopleFilters = {enabled:"", face:"", account:"all", expiry:""};

type Props = {
  value: typeof emptyPeopleFilters;
  change: (patch:Partial<typeof emptyPeopleFilters>)=>void;
  showFace: boolean;
  sharing?: boolean;
  showLogin: boolean;
};

export function PeopleFilters({value:{enabled,face,account,expiry},change,showFace,sharing,showLogin}: Props) {
  return <>
      <Picker label="계정 상태" value={enabled} onChange={value=>change({enabled:value})}
        options={[{value:"",label:"모든 계정"},{value:"true",label:"활성 계정"},{value:"false",label:"중지 계정"}]}/>
      {showFace && <Picker label="얼굴 등록 상태" value={face} onChange={value=>change({face:value})}
        options={[{value:"",label:"얼굴 등록 전체"},{value:"registered",label:"사업장 등록"},
          ...(sharing?[{value:"shared",label:"다른 사업장 공유"}]:[]),
          {value:"local",label:"기기 내 등록"},{value:"none",label:"얼굴 미등록"}]}/>}
      {showLogin && <Picker label="회원 아이디 연결" value={account} onChange={value=>change({account:value})}
        options={[{value:"all",label:"회원 아이디 전체"},{value:"linked",label:"아이디 연결"},{value:"unlinked",label:"아이디 미연결"}]}/>}
      <Picker label="이용 기간" value={expiry} onChange={value=>change({expiry:value})}
        options={[{value:"",label:"이용 기간 전체"},{value:"expired",label:"기간 만료"},
          {value:"week",label:"7일 내 만료"},{value:"days30",label:"30일 내 만료"},{value:"month",label:"이번 달 만료"}]}/>
  </>;
}
