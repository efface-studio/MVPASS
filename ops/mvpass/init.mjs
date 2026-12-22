import {generateKeyPairSync, randomBytes} from "node:crypto";
import {existsSync, lstatSync, mkdirSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {join, resolve} from "node:path";

const directory = process.env.MVPASS_SECRETS_DIR ?
  resolve(process.env.MVPASS_SECRETS_DIR) :
  join(homedir(),"Library","Application Support","MovePass","Production");
process.umask(0o077);
mkdirSync(directory, {recursive:true, mode:0o700});
const directoryInfo = lstatSync(directory);
if (!directoryInfo.isDirectory() || (directoryInfo.mode & 0o077) || directoryInfo.uid !== process.getuid()) {
  throw new Error("현재 사용자만 접근하는 전용 설정 폴더를 사용하세요.");
}

const apps = join(directory, "apps");
mkdirSync(apps, {recursive:true, mode:0o700});
const appInfo = lstatSync(apps);
if (!appInfo.isDirectory() || (appInfo.mode & 0o077) || appInfo.uid !== process.getuid()) {
  throw new Error("앱 전용 배포 폴더의 소유자와 접근 권한을 확인하세요.");
}

const files = ["db_owner","db_app","master","signer"];
const present = files.filter(name=>existsSync(join(directory,name)));
if (present.length === files.length) {
  console.log("기존 설정을 유지합니다.");
} else if (present.length) {
  throw new Error("기존 설정이 일부 누락되어 중단합니다. 백업한 설정을 복원하세요.");
} else {
  const {privateKey} = generateKeyPairSync("ec", {namedCurve:"prime256v1"});
  const contents = [
    randomBytes(36).toString("hex"),
    randomBytes(36).toString("hex"),
    randomBytes(32).toString("base64"),
    privateKey.export({format:"der",type:"pkcs8"}).toString("base64"),
  ];
  files.forEach((name,i)=>writeFileSync(join(directory,name),contents[i],{flag:"wx",mode:0o600}));
  console.log("운영 설정을 생성했습니다. DB와 별도로 안전하게 백업하세요.");
}

// Existing deployments retain their original database and signing secrets.
const control = join(directory, "db_control");
if (!existsSync(control)) {
  writeFileSync(control, randomBytes(36).toString("hex"), {flag:"wx", mode:0o600});
  console.log("운영자 전용 DB 접속 정보를 추가했습니다. 설정 백업에 포함하세요.");
}
