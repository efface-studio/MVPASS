// #448, frozen development runs. Each entry counts roster comparisons,
// including unresolved results. Equal-distance scenes have no unique target.
type Trial = readonly [study: string, matched: number, members: number, rejected: number, outside: number, ties?: number];

const apple: Trial[] = [
  ["core", 13796, 13800, 46680, 46680],
  ["holdout", 3376, 3450, 16710, 16710],
  ["blind", 3450, 3450, 16710, 16710],
  ["third", 4136, 4296, 21609, 21624],
  ["extended", 2543, 2560, 18560, 18560],
  ["stress", 2359, 3296, 20459, 24160, 1056],
  ["bands", 1920, 1920, 13920, 13920],
  ["scale", 4050, 4068, 21194, 21204],
];

const android: Trial[] = [
  ["core", 13680, 13680, 46800, 46800],
  ["holdout", 3357, 3420, 16740, 16740],
  ["blind", 3420, 3420, 16740, 16740],
  ["third", 4162, 4320, 21600, 21600],
  ["extended", 2503, 2560, 18416, 18560],
  ["stress", 2367, 3296, 19970, 24160, 1056],
  ["bands", 1919, 1920, 13920, 13920],
  ["scale", 4010, 4032, 21225, 21240],
];

type Count = {correct: number; total: number};
export const count = (n: number) => n.toLocaleString("en-US");
export const percent = ({correct, total}: Count, digits = 3) =>
  (100 * correct / total).toFixed(digits) + "%";

function summarize(rows: Trial[]) {
  const member = {correct: 0, total: 0};
  const outsider = {correct: 0, total: 0};
  let ties = 0;
  for (const [, matched, members, rejected, outside, equal = 0] of rows) {
    member.correct += matched;
    member.total += members;
    outsider.correct += rejected;
    outsider.total += outside;
    ties += equal;
  }
  const correct = member.correct + outsider.correct;
  const total = member.total + outsider.total;
  return {groups: rows.length, member, outsider, correct, total, ties, failed: total - correct};
}

// Apply the post-hoc cut to each platform and study before rounding.
// Sum decisions, not percentages. The tablet example is already included.
const trials = [...apple, ...android];
export const overall = summarize(trials);
export const selected = summarize(trials.filter(([, matched, members, rejected, outside]) =>
  (matched + rejected) * 1000 >= (members + outside) * 998
));
export const tablet = summarize(android.filter(([study]) => study === "scale"));
