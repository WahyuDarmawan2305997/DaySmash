import type { CourtMatch, MatchProjection } from "./types";

export function getCourtMatch(
  projection: MatchProjection,
  courtNumber: number
): CourtMatch | null {
  return (
    projection.courts?.[courtNumber - 1] ||
    (courtNumber === 1
      ? projection.court1
      : courtNumber === 2
      ? projection.court2
      : null)
  );
}
