import { roomLimit, type Conditions } from "@/lib/conditions";
import { Numeric, Toggle } from "./PolicyControls";
import { Picker } from "./Picker";

interface Props {
  conditions: Conditions;
  units?: number;
  automatic: boolean;
  update: (patch: Conditions) => void;
}

export function RoomCapacity({ conditions, units, automatic, update }: Props) {
  const { advisory, maximum, limited } = roomLimit(units ?? 100000, conditions);
  const capacity = units ? units + "명" : "장소에 등록한 인원";
  const seats = (conditions.capacity_ceiling || 0) - (conditions.reserve || 0);
  const invalid = advisory && !!conditions.capacity_ceiling && seats < (units ?? 1);
  return (
    <>
      <div className="policy-grid">
        <label>인원 기준
          <Picker label="인원 기준" value={conditions.capacity_mode ?? "strict"}
            options={[
              { value: "strict", label: "정원으로 제한" },
              { value: "advisory", label: "권장 인원으로 안내" },
            ]}
            onChange={mode => {
              if (mode === "advisory") {
                update({ capacity_mode: mode, capacity_ceiling: conditions.reserve && units ? units + conditions.reserve : 0 });
              } else {
                update({ capacity_mode: "strict", capacity_ceiling: 0, review_excess: false });
              }
            }}
          />
        </label>
        {advisory && <Numeric label="수용 상한 (명)" value={conditions.capacity_ceiling}
          change={capacity_ceiling => update({ capacity_ceiling })} />}
      </div>
      {advisory ? (
        <>
          <p>{capacity}을 권장 인원으로 표시합니다. 수용 상한이 0이면 권장 인원을 넘어도 신청할 수 있습니다.</p>
          {automatic && <Toggle value={conditions.review_excess} change={review_excess => update({ review_excess })}>
            {conditions.shared ? "동시 이용 인원 합계가" : "신청 인원이"} 권장 인원을 넘으면 담당자 승인
          </Toggle>}
          {automatic && conditions.review_excess && <p>권장 인원을 초과한 팀은 현장에서 바로 입장할 수 없습니다.</p>}
        </>
      ) : <p>{capacity}에서 예비 자리를 뺀 범위 안에서만 신청을 받습니다.</p>}
      {(!!units || advisory) && <p role="status">
        {invalid ? "예비 자리를 뺀 수용 상한이 권장 인원보다 작습니다." :
          limited ? "한 팀당 최대 " + Math.max(0, maximum) + "명까지 신청할 수 있습니다." : "한 팀당 신청 인원에 제한이 없습니다."}
      </p>}
    </>
  );
}
