/** The beat nearest to `targetTime` (seconds into the track), or that time where there is none. */
export function findNearestBeat(
  beatGrid: number[],
  targetTime: number,
  analysisOffset: number,
): number {
  if (beatGrid.length === 0) return targetTime;

  const relativeTarget = targetTime - analysisOffset;
  let nearestBeat = beatGrid[0];
  let minDist = Math.abs(relativeTarget - beatGrid[0]);

  for (let i = 1; i < beatGrid.length; i++) {
    const dist = Math.abs(relativeTarget - beatGrid[i]);
    if (dist < minDist) {
      minDist = dist;
      nearestBeat = beatGrid[i];
    }
  }

  return nearestBeat + analysisOffset;
}
