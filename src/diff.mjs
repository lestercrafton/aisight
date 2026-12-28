/**
 * Compare two aisight scan JSON reports (before vs after).
 */

export function diffScans(before, after) {
  const beforeIds = new Map(before.issues.map((i) => [i.id, i]));
  const afterIds = new Map(after.issues.map((i) => [i.id, i]));

  const resolved = [];
  const remaining = [];
  const added = [];

  for (const [id, issue] of beforeIds) {
    if (!afterIds.has(id)) {
      resolved.push(issue);
    } else {
      remaining.push({ before: issue, after: afterIds.get(id) });
    }
  }
  for (const [id, issue] of afterIds) {
    if (!beforeIds.has(id)) {
      added.push(issue);
    }
  }

  const categoryDeltas = {};
  for (const [key, afterCat] of Object.entries(after.categories || {})) {
    const bScore = before.categories?.[key]?.score ?? null;
    categoryDeltas[key] = {
      label: afterCat.label,
      before: bScore,
      after: afterCat.score,
      delta: bScore !== null && afterCat.score !== null ? afterCat.score - bScore : null,
    };
  }

  return {
    target: after.target?.host || before.target?.host,
    beforeScore: before.summary.overallScore,
    afterScore: after.summary.overallScore,
    scoreDelta: after.summary.overallScore - before.summary.overallScore,
    beforeGrade: before.summary.grade,
    afterGrade: after.summary.grade,
    beforeIssues: before.issues.length,
    afterIssues: after.issues.length,
    categoryDeltas,
    resolved,
    added,
    remaining,
  };
}

export function renderDiffMarkdown(d) {
  const sign = (n) => (n > 0 ? `+${n}` : `${n}`);
  const lines = [
    `# aisight Diff: ${d.target}`,
    '',
    `- **Overall Score:** ${d.beforeScore} (${d.beforeGrade}) → **${d.afterScore} (${d.afterGrade})** (${sign(d.scoreDelta)})`,
    `- **Total Issues:** ${d.beforeIssues} → **${d.afterIssues}** (${sign(d.afterIssues - d.beforeIssues)})`,
    '',
    '## Category Scores',
    '',
    '| Category | Before | After | Delta |',
    '| --- | ---: | ---: | ---: |',
  ];
  for (const c of Object.values(d.categoryDeltas)) {
    lines.push(`| ${c.label} | ${c.before ?? '—'} | ${c.after} | ${c.delta !== null ? sign(c.delta) : '—'} |`);
  }
  lines.push('', `## Resolved (${d.resolved.length})`);
  for (const i of d.resolved) lines.push(`- [x] **[${i.severity}]** ${i.title}`);
  if (d.resolved.length === 0) lines.push('- (none)');

  lines.push('', `## Remaining (${d.remaining.length})`);
  for (const { after: i } of d.remaining) lines.push(`- [ ] **[${i.severity}]** ${i.title}`);
  if (d.remaining.length === 0) lines.push('- (none)');

  lines.push('', `## New (${d.added.length})`);
  for (const i of d.added) lines.push(`- [!] **[${i.severity}]** ${i.title}`);
  if (d.added.length === 0) lines.push('- (none)');

  return lines.join('\n') + '\n';
}
