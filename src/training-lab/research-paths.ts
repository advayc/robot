/**
 * The immutable PR7 catalog keeps its original logical source paths and public
 * commit URLs. PR8 extended one report in place; preserve its exact PR7 bytes
 * independently rather than silently rebasing the frozen catalog's hashes.
 */
export function frozenResearchReportPath(logicalPath: string): string {
  return logicalPath === 'reports/sports/badminton-learning/learning-summary.json'
    ? 'reports/sports/badminton-learning/learning-summary-pr7-snapshot.json'
    : logicalPath
}
