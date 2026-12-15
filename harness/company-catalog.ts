// Product capabilities live here; company-specific choices live in company YAML.
export const workflowCatalog = {
  conversation: {
    available: true,
    playbook: 'conversation.md',
    skills: [] as string[],
    description: 'Slack conversation',
  },
  incident: {
    available: true,
    playbook: 'incident.md',
    skills: ['incident-triage'],
    description: 'Incident investigation using installed tools',
  },
  'daily-health': {
    available: true,
    playbook: 'daily-health.md',
    skills: ['incident-triage'],
    description: 'Scheduled health report',
  },
  'ios-check': {
    available: true,
    playbook: 'ios-check.md',
    skills: ['macos-checks'],
    description: 'Native Mac recipe worker (not Tart provisioning)',
  },
  'pr-review': {
    available: true,
    playbook: 'pr-review.md',
    skills: ['github-pr-review'],
    description: 'GitHub pull request review delivered to Slack; optional explicit PR comment',
  },
  'implement-change': {
    available: true,
    playbook: 'implement-change.md',
    skills: ['github-change'],
    description: 'Implement an authorized change and open a draft GitHub pull request',
  },
} as const;

// Declaring a provider is not installing or authenticating its connector.
export const integrationCatalog = {
  posthog: { capability: 'product-analytics', available: false },
  mixpanel: { capability: 'product-analytics', available: false },
  sentry: { capability: 'error-tracking', available: false },
  jira: { capability: 'issue-tracking', available: false },
  linear: { capability: 'issue-tracking', available: false },
  bigquery: { capability: 'warehouse', available: false },
  github: { capability: 'source-control', available: true },
} as const;
