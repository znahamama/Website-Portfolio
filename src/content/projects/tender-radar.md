---
# Sources: github.com/znahamama/tender-radar README (2026-11-25); role from its contributors list
# (znahamama only, 60 of 60 commits).
title: NL Public Tender Radar
slug: tender-radar
tagline: Eligibility triage for federal IT tenders, with the exact quote behind every answer
tier: featured
order: 1
year: 2026
summary: >-
  Federal IT tenders from CanadaBuys, triaged for one fictional St. John's IT firm: blocked, check the
  solicitation, or no blockers stated, with the exact quote behind every answer, including from the
  solicitation documents. An LLM only extracts quoted facts; plain, versioned Python rules make the decision.
problem: >-
  Federal tender notices often hide hard blockers: bidding limited to existing supply-arrangement holders,
  security clearances, or on-site work outside Newfoundland and Labrador. These are written as free text,
  often only in attached documents. Keyword alerts can match "security clearance" but can't tell "you can't
  bid" from "the notice doesn't say".
role: >-
  Solo project. Built the whole system: the daily ingest and redaction worker, the LLM extraction with its
  grounding checks and evals, the eligibility rules, the Django site and review queue, and the AWS
  infrastructure in Terraform with its CI/CD.
highlights:
  - >-
    The LLM never makes the decision: it fills six eligibility gates, each with an exact quote that code
    checks against the notice, and versioned, unit-tested Python rules decide the status.
  - >-
    On a blind 20-notice test set scored once, prompt v3 got 88% of fields right (141/160) against 77%
    (123/160) for a keyword baseline, with 0 false blocks.
  - >-
    Prompt injection: 0 of 20 attack runs reached their target, and the model flagged all 20 as suspected
    injection.
  - >-
    Serverless on AWS (Lambda container images, API Gateway, EventBridge Scheduler, SSM, CloudWatch alarms),
    all in Terraform, deployed from GitHub Actions through short-lived OIDC credentials with no stored keys.
  - >-
    A human review queue: reviewers accept, correct or reject each gate; decisions are append-only and
    override the model, never the rules.
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "Triages federal IT tenders for a fictional St. John's firm, with the exact quote behind every answer."
  bullets:
    - "**88%** of fields right on a blind 20-notice test vs **77%** for keywords; **0** false blocks."
    - "**0** of **20** prompt-injection attacks reached their target; the model flagged all **20**."
    - "The LLM only extracts quotes; versioned Python rules decide. Serverless AWS, all in Terraform."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  stat: "88% field accuracy on a blind test · keywords 77%"
  chips: [python, django, aws-lambda, terraform]
stack: [python, django, postgresql, aws-lambda, api-gateway, eventbridge, terraform, docker, github-actions, llm-integration, llm-evals]
links:
  repo: https://github.com/znahamama/tender-radar
  live: https://h70n8j46yk.execute-api.us-east-2.amazonaws.com/
media:
  - kind: image
    src: ../../assets/projects/tender-radar/notice-list.png
    alt: >-
      The Open notices page: a filterable table of federal IT notices, each with its status (Check
      solicitation, Blocked or No blockers stated), its closing date in St. John's time and the reason.
  - kind: image
    src: ../../assets/projects/tender-radar/blocked-notice.png
    alt: >-
      A notice marked Blocked by a supply arrangement and a Secret clearance, with the quotes from the
      solicitation document behind each answer.
  - kind: image
    src: ../../assets/projects/tender-radar/no-blockers-notice.png
    alt: >-
      A notice marked No blockers stated, with quotes taken from documents a reviewer uploaded.
architecture:
  src: ../../assets/projects/tender-radar/architecture.svg
  alt: >-
    Architecture: a daily EventBridge schedule runs a worker Lambda that ingests and redacts CanadaBuys
    notices, extracts the gates with Claude Haiku 5.5, decides in code and stores everything in Neon
    Postgres; a Django API Lambda behind API Gateway serves the public pages and the review queue. Secrets
    come from SSM, images from ECR, and CloudWatch alarms alert through SNS.
scene:
  color: teal
status: ready
---

## What it does

1. **Ingest.** A daily job downloads the CanadaBuys open-data CSVs and keeps notices delivered in NL, plus
   national or NL-scoped IT notices.
2. **Redact.** Contact names, emails and phone numbers are removed before anything is stored.
3. **Extract.** An LLM reads each redacted notice and fills six gates (supply arrangement, supplier
   origin, clearance, on-site work location, land claims, documents behind a login), each with an exact
   quote as evidence. Code checks every quote against the notice; a value whose quote isn't there is reset
   to `unknown`.
4. **Decide.** Plain Python rules compare the gates with the profile of a fictional firm and give one of
   three statuses: blocked, check the solicitation, or no blockers stated.

A separate, code-only scope rule decides from each notice's category codes whether it is IT work at all.

## How it's built

Python 3.12 and Django 5.2 with server-rendered pages and no JavaScript on public pages. Claude Haiku 5.5
with structured outputs for extraction. Neon Postgres. AWS Lambda (arm64 container images), API Gateway,
EventBridge Scheduler, SSM Parameter Store and CloudWatch, all in Terraform with no VPC, NAT or RDS. CI on
GitHub Actions runs ruff, Django checks, pytest against a throwaway Postgres, gitleaks and Terraform checks;
deploys wait for an approval and run the database migration before the API changes.

## Safety and cost

Notice text is treated as untrusted: it is delimited and escaped, the output must match a JSON schema, and
every quote must appear in the notice. The admin has a login lockout, sessions are short, and public pages
are served under a strict CSP. LLM spend is capped per run and per day; total spend to date is under $1.

## Known limits

Most solicitation documents sit behind supplier portals, so most notices still end at "check the
solicitation" unless a reviewer uploads the PDFs. The evaluation is small (20 test cases, scored once), and
the tool models one fictional firm with no real users or client data.
