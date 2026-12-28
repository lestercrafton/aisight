/**
 * SARIF 2.1.0 report generator for GitHub Code Scanning / CI integrations.
 */

import { VERSION } from './version.mjs';

function severityToSarifLevel(severity) {
  if (severity === 'critical' || severity === 'high') return 'error';
  if (severity === 'medium') return 'warning';
  return 'note';
}

export function renderSarifReport(scan) {
  const rulesMap = new Map();
  const results = [];

  for (const issue of scan.issues || []) {
    if (!rulesMap.has(issue.id)) {
      rulesMap.set(issue.id, {
        id: issue.id,
        name: issue.id.replace(/(^|-)([a-z])/g, (_, __, c) => c.toUpperCase()),
        shortDescription: { text: issue.title },
        fullDescription: { text: issue.summary },
        help: {
          text: (issue.fixSteps || []).join('\n'),
        },
        defaultConfiguration: {
          level: severityToSarifLevel(issue.severity),
        },
        properties: {
          category: issue.category,
          severity: issue.severity,
          effort: issue.effort,
          impact: issue.impact,
        },
      });
    }

    const uris = issue.affectedUrls?.length ? issue.affectedUrls : [scan.target?.origin || ''];
    results.push({
      ruleId: issue.id,
      level: severityToSarifLevel(issue.severity),
      message: {
        text: `${issue.title}: ${issue.summary}`,
      },
      locations: uris.slice(0, 10).map((uri) => ({
        physicalLocation: {
          artifactLocation: {
            uri: String(uri || ''),
          },
        },
      })),
      properties: {
        severity: issue.severity,
        category: issue.category,
        affectedCount: issue.affectedCount ?? uris.length,
      },
    });
  }

  return {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'aisight',
            version: VERSION,
            informationUri: 'https://github.com/lestercrafton/aisight',
            rules: [...rulesMap.values()],
          },
        },
        invocations: [
          {
            executionSuccessful: true,
            properties: {
              target: scan.target?.origin,
              overallScore: scan.summary?.overallScore,
              grade: scan.summary?.grade,
              band: scan.summary?.band,
            },
          },
        ],
        results,
      },
    ],
  };
}
