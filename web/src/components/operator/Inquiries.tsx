import { ExcelButton } from "../ExcelButton";
import { useState } from "react";
import { ChevronRight, Mail, Phone, Search, X } from "lucide-react";
import { query, request, useResource } from "@/lib/api";
import type { Plan } from "@/lib/features";
import { Empty, Loading, Modal, Pager, Pill } from "../Shared";
import { inquiryStatuses as statuses, updated, type WorkspaceProps } from "./options";

const categories = {
  youth: "청소년 시설",
  public: "공공기관",
  education: "교육기관",
  company: "기업",
  nonprofit: "비영리단체",
  other: "기타",
};
const scales = {
  under100: "100명 미만",
  "100_499": "100~499명",
  "500_999": "500~999명",
  "1000_plus": "1,000명 이상",
  undecided: "미정",
};
const timelines = {
  soon: "한 달 이내",
  quarter: "3개월 이내",
  half: "6개월 이내",
  later: "6개월 이후",
  undecided: "미정",
};
const interests = {
  attendance: "출석·QR",
  face: "얼굴 인증",
  events: "행사 신청",
  rooms: "장소 대관",
  rentals: "물품 대여",
  booking: "서비스 예약",
  sites: "여러 지점 관리",
  visits: "방문 접수",
  waitlist: "대기 관리",
  reports: "보고서",
  clubs: "동아리",
  custom: "맞춤 개발",
  website: "홈페이지 제작",
  consultation: "상담 후 결정",
};
const languages = { ko: "한국어", en: "영어", zh: "중국어", ja: "일본어" };

type Status = keyof typeof statuses;
type Summary = {
  organization: string;
  category: keyof typeof categories;
  timeline: keyof typeof timelines;
  interests: (keyof typeof interests)[];
  plan: Plan | null;
};
type Details = {
  name: string;
  email: string;
  phone: string;
  scale: keyof typeof scales;
  message: string;
  language: keyof typeof languages;
  months: 12 | 36 | null;
};
type Item<Additional = object> = {
  id: string;
  receipt: string;
  revision: number;
  created_at: string;
  updated_at: string;
  expires_at: string;
  handler: string | null;
} & ({ status: "closed" } | ({ status: "new" | "active" } & Summary & Additional));
type Queue = { counts: Record<Status, number>; items: Item[] };
const filters = ["", "new", "active", "closed"] as const;
const pageSize = 20;

function StatusMark({ status }: { status: Status }) {
  return (
    <Pill tone={status === "new" ? "notice-new" : status === "active" ? "good" : ""}>{statuses[status]}</Pill>
  );
}

function InquiryDetails({
  id,
  user,
  revision,
  dismiss,
  changed,
}: WorkspaceProps & {
  id: string;
  dismiss: () => void;
  changed: (message: string) => void;
}) {
  const path = "/inquiries/" + id;
  const { data: record, error } = useResource<Item<Details>>(path, revision, 0, "platform");
  const [closing, confirm] = useState(false);
  if (!record)
    return (
      <Modal title="도입 문의" close={dismiss}>
        <Loading shape="detail" error={error} />
      </Modal>
    );
  const { receipt, status, handler, created_at, updated_at, expires_at } = record;
  async function save(next: Status) {
    if (!record) return;
    await request(
      path + "/status",
      "PUT",
      { revision: record.revision, status: next },
      user.csrf,
      undefined,
      "platform",
    );
    changed(
      receipt +
        " 문의를 " +
        (next === "closed" ? "종료하고 접수 내용을 삭제했습니다." : "상담 중으로 변경했습니다."),
    );
  }
  if (closing)
    return (
      <Modal
        key="confirm"
        title="상담을 종료할까요?"
        close={() => confirm(false)}
        danger
        save="삭제하고 종료"
        onSave={() => save("closed")}
      >
        <p>
          <strong>{receipt}</strong>의 기관명, 담당자 연락처와 문의 내용을 즉시 삭제합니다. 삭제한 내용은
          복구할 수 없습니다.
        </p>
        <p className="muted">접수번호와 처리 기록은 {updated(expires_at)}까지 남습니다.</p>
      </Modal>
    );
  return (
    <Modal
      key="read" inspector
      title="도입 문의"
      close={dismiss}
      save="상담 시작"
      onSave={status === "new" ? () => save("active") : undefined}
      extra={
        status !== "closed" && (
          <button className="btn inquiry-end" type="button" onClick={() => confirm(true)}>
            상담 종료
          </button>
        )
      }
    >
      <div className="inquiry-detail">
        <div className="inquiry-meta">
          <StatusMark status={status} />
          <strong>{receipt}</strong>
        </div>
        <dl>
          <div>
            <dt>접수 일시</dt>
            <dd>{updated(created_at)}</dd>
          </div>
          {handler && (
            <div>
              <dt>처리 이력</dt>
              <dd>
                {handler} · {updated(updated_at)}
              </dd>
            </div>
          )}
        </dl>
        {record.status === "closed" ? (
          <p>상담이 끝나 접수 내용을 삭제했습니다.</p>
        ) : (
          <>
            <h3>{record.organization}</h3>
            <dl>
              <div>
                <dt>기관 유형</dt>
                <dd>{categories[record.category]}</dd>
              </div>
              <div>
                <dt>담당자</dt>
                <dd>{record.name}</dd>
              </div>
              <div>
                <dt>전화번호</dt>
                <dd>
                  <a className="op-link" href={"tel:" + record.phone}>
                    <Phone aria-hidden />
                    {record.phone}
                  </a>
                </dd>
              </div>
              <div>
                <dt>이메일</dt>
                <dd>
                  <a
                    className="op-link"
                    href={"mailto:" + encodeURIComponent(record.email).replace("%40", "@")}
                  >
                    <Mail aria-hidden />
                    {record.email}
                  </a>
                </dd>
              </div>
              <div>
                <dt>이용 인원</dt>
                <dd>{scales[record.scale]}</dd>
              </div>
              <div>
                <dt>도입 시기</dt>
                <dd>{timelines[record.timeline]}</dd>
              </div>
              <div>
                <dt>관심 기능</dt>
                <dd>{record.interests.map((i) => interests[i]).join(", ")}</dd>
              </div>
              {record.plan && (
                <div>
                  <dt>관심 요금제</dt>
                  <dd>
                    {user.plans[record.plan]}
                    {record.months && " · " + record.months + "개월"}
                  </dd>
                </div>
              )}
              <div>
                <dt>접수 언어</dt>
                <dd>{languages[record.language]}</dd>
              </div>
            </dl>
            <h3>문의 내용</h3>
            <p className="inquiry-message" lang={record.language}>
              {record.message}
            </p>
            <p className="muted">
              상담이 끝나면 종료해 주세요. 접수 내용은 종료 즉시 또는 {updated(expires_at)}에 삭제됩니다.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}

export function Inquiries({ user, revision, initialStatus, initialReceipt }: WorkspaceProps & {
  initialStatus: string | null; initialReceipt: string | null;
}) {
  const target = initialReceipt && /^MP-[0-9A-F]{12}$/.test(initialReceipt) ? initialReceipt : "";
  const [status, filter] = useState<Status | "">(filters.find(key => key === initialStatus) ?? "");
  const [receipt, search] = useState(target);
  const [term, edit] = useState(target);
  const [page, move] = useState(0);
  const [id, open] = useState("");
  const [notice, notify] = useState("");
  const [version, refresh] = useState(0);
  const { data, error } = useResource<Queue>(
    "/inquiries" + query({ status, receipt, offset: page * pageSize }),
    revision + version,
    60000,
    "platform",
  );
  const counts = data?.counts;
  const total = counts ? counts.new + counts.active + counts.closed : 0;
  function reset() {
    edit("");
    search("");
    move(0);
    notify("");
  }
  function changed(message: string) {
    open("");
    notify(message);
    refresh((v) => v + 1);
    if (status && data?.items.length === 1 && page > 0) move(page - 1);
  }
  return (
    <>
      <div className="op-title">
        <div>
          <h1>도입 문의</h1>
          <p>홈페이지에서 접수한 문의입니다. 상담이 끝나면 접수 내용을 삭제해 주세요.</p>
        </div>
        <div className="export-actions">
          <ExcelButton area="platform" name="도입 문의" path={"/inquiries"+query({status,receipt,excel:"true"})}/>
        </div>
      </div>
      <section className="desk-register" aria-label="문의 목록">
      <div className="op-tools inquiry-tools">
        <div role="group" aria-label="상담 상태">
          {filters.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === status}
              onClick={() => {
                filter(key);
                move(0);
                notify("");
              }}
            >
              {key ? statuses[key] : "전체"}
              <span>{counts && (key ? counts[key] : total)}</span>
            </button>
          ))}
        </div>
        <form
          className="search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            search(term.trim().toUpperCase());
            move(0);
            notify("");
            filter("");
          }}
        >
          <Search aria-hidden size={16} />
          <input
            type="search"
            aria-label="문의 접수번호"
            placeholder="접수번호 검색"
            autoComplete="off"
            title="MP-로 시작하는 접수번호를 입력하세요."
            pattern="[Mm][Pp]-[0-9a-fA-F]{12}"
            value={term}
            maxLength={15}
            onChange={(event) => {
              const text = event.target.value.trim();
              if (!text) reset();
              else edit(text);
            }}
          />
          <button className="btn" type="submit">
            검색
          </button>
        </form>
      </div>
      {receipt && (
        <button className="op-link inquiry-clear" onClick={reset}>
          {receipt} 필터 해제
          <X size={15} aria-hidden />
        </button>
      )}
      {notice && (
        <p role="status" className="op-success">
          {notice}
        </p>
      )}
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          {data.items.length ? (
            <div className="op-directory inquiry-list">
              <div className="inquiry-line" aria-hidden>
                <span>기관명 · 접수번호</span>
                <span>관심 기능</span>
                <span>도입 시기</span>
                <span>상태</span>
                <span>접수 일시</span>
              </div>
              {data.items.map((row) => (
                <button
                  className="inquiry-line"
                  type="button"
                  key={row.id}
                  onClick={() => {
                    open(row.id);
                    notify("");
                  }}
                >
                  <span className="inquiry-org">
                    <strong>{row.status === "closed" ? "상담 종료" : row.organization}</strong>
                    <small>{row.receipt}</small>
                  </span>
                  <span className="inquiry-needs">
                    {row.status === "closed"
                      ? "접수 내용 삭제됨"
                      : row.interests.map((i) => interests[i]).join(", ")}
                  </span>
                  <span>{row.status === "closed" ? "—" : timelines[row.timeline]}</span>
                  <span>
                    <StatusMark status={row.status} />
                  </span>
                  <time dateTime={row.created_at}>{updated(row.created_at)}</time>
                  <ChevronRight size={17} aria-hidden />
                </button>
              ))}
            </div>
          ) : (
            <Empty>
              {receipt
                ? "일치하는 문의가 없습니다."
                : status
                  ? "해당 상태의 문의가 없습니다."
                  : "접수된 문의가 없습니다."}
            </Empty>
          )}
          <Pager page={page} set={move} total={status ? data.counts[status] : total} size={pageSize} />
        </>
      )}
      </section>
      {id && (
        <InquiryDetails id={id} user={user} revision={revision} dismiss={() => open("")} changed={changed} />
      )}
    </>
  );
}
