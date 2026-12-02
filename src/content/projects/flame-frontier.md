---
# Sources: the Flame Frontier README (supplied by Ziad; not yet pushed to GitHub) and his brief.
title: Flame Frontier
slug: flame-frontier
tagline: Where NASA's space-fire evidence ends
tier: featured
order: 2
year: 2026
summary: >-
  Moon-base crews will breathe air richer in oxygen than Earth's. Flame Frontier counts how many real NASA
  fire tests were run in that air, and shows exactly where the evidence stops.
problem: >-
  NASA's challenge page says the air on a Moon base will likely be 30% oxygen or more at 10.2 psi or less,
  making materials much more flammable, and NASA's data holds no fire tests at all in Moon or Mars gravity.
  Before crews move in, someone has to ask how many real fire tests have been run in the air they will
  breathe.
role: Solo developer, built for the NASA Space Apps Challenge 2026 in St. John's.
highlights:
  - >-
    The finding: of the 134 solid-material space fire tests in its sources, only 2 burned in Moon-base air
    (Saffire VI-2 and VI-3), both at one airflow and none in partial gravity.
  - >-
    Every plotted point carries its source (NASA file and row, or paper, table and page), and the Python
    pipeline fails if a hand-entered quote doesn't match its source word for word.
  - >-
    Ask: plain-English answers from 246 cited passages, using BM25 retrieval and Claude Haiku 5.5 on the
    server; code checks that every sentence cites a passage and every number appears in one.
  - >-
    No number on any chart comes from an AI model. The Three.js Flame Sandbox is a labelled teaching model,
    not a simulation.
  - Works without an API key and offline, serving precomputed answers and in-browser search.
stack: [python, javascript, vite, echarts, three-js, llm-integration, rag, vercel]
links:
  repo: https://github.com/znahamama/flame-frontier
  live: https://flame-frontier.vercel.app
media: "TODO: screenshots or a short clip. The README's images (docs/readme/) aren't in the public repo yet."
award: 2nd place, St. John's local event, NASA Space Apps Challenge 2026
status: draft
---

## The finding

Sorted by the air each test burned in, the 134 solid-material tests in the sources (129 from BASS-II and 5
from Saffire) fall into four groups: 28 in ISS cabin air, 2 in Moon-base and rover air, 0 in spacesuit air,
and 104 in none of these. The two Moon-base tests leave four gaps: one airflow, two materials, no measured
flammability boundary at that pressure, and no partial gravity.

## What's on the site

- **Story:** a scrolling story, one dot per test, sorted by the air it burned in.
- **Evidence:** an oxygen-vs-pressure map of all 586 placed tests, the Flame Sandbox, and real BASS-II flight
  clips tied to their rows in NASA's tables.
- **Explore:** a catalog of all 24 NASA combustion investigations, a rule-based ranking, a side-by-side
  compare, and habitat gap reports.
- **Ask:** cited answers, checked by code before they are shown.
- **About:** Known Limits, References and On Earth.

## How it works

Small Python scripts clean NASA's Physical Sciences Informatics files and refuse to run if a quoted fact
doesn't match its source. The results are committed as JSON and drawn by a static Vite site with Apache
ECharts and Three.js, hosted on Vercel. The only AI is in Ask, behind one server function.
