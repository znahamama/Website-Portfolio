---
# Sources: the Flame Frontier README (supplied by Ziad; not yet pushed to GitHub) and his brief; role from
# the repo's contributors list (znahamama only, 46 of 46 commits); media from the public repo
# (web/public/og.png and docs/ui/shots/stage/*-1920x1080-light-after.jpg).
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
role: >-
  Solo project, built for the NASA Space Apps Challenge 2026 in St. John's: the Python data pipeline, the
  Vite front end with ECharts and Three.js, and the cited Q&A server function.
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
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "Counts the real NASA fire tests run in Moon-base air, and shows where the evidence stops."
  bullets:
    - "**2** of **134** solid-material space fire tests burned in Moon-base air; none in partial gravity."
    - "Every point cites its source; the pipeline fails if a quote doesn't match word for word."
    - "Cited Q&A over **246** passages (BM25, Claude Haiku 5.5); no chart number comes from AI."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  chips: [python, three-js, llm-integration, rag]
stack: [python, javascript, vite, echarts, three-js, llm-integration, rag, vercel]
links:
  repo: https://github.com/znahamama/flame-frontier
  live: https://flame-frontier.vercel.app
media:
  - kind: image
    src: ../../assets/projects/flame-frontier/headline-chart.png
    alt: >-
      The headline chart: oxygen before ignition against total pressure, with the Moon-base air box shaded.
      Only two solid-material tests fall inside it, Saffire VI-2 and VI-3, both at 20 cm/s; BASS-II tests
      cluster at sea-level pressure and SSCE appears as unpaired ranges. Above it: "Of the solid-material space
      fire tests in our sources, only 2 burned in Moon-base air (Saffire VI-2 and VI-3), both at one airflow
      (20 cm/s), none in partial gravity."
  - kind: image
    src: ../../assets/projects/flame-frontier/story-moon-base-air.jpg
    alt: >-
      Story step 5 of 10, "Moon-base air": the 134 solid-material tests as dots in four groups by the air they
      burned in (104 no crew-air window, 28 ISS cabin, 2 Moon base and rover, 0 spacesuit), with the Moon-base
      group highlighted as Saffire VI-2 and VI-3.
  - kind: image
    src: ../../assets/projects/flame-frontier/evidence-map-moon-base-box.jpg
    alt: >-
      The Evidence Map with the Moon-base box hovered. Its card reads "Inside: 2 solid tests. Missing: one
      airflow only (20 cm/s), 2 materials only, no flammability boundary, no partial-gravity test."
  - kind: image
    src: ../../assets/projects/flame-frontier/ask-keyword-search.jpg
    alt: >-
      The Ask section's keyword-search step: a grid of all 246 passages with the 6 picked for a question
      highlighted (NASA and challenge text in blue, the site's own summaries in orange and ranked lower), and
      the six passages listed below.
award: 2nd place, St. John's local event, NASA Space Apps Challenge 2026
awardTag: 2nd place · NASA Space Apps 2026 · St. John's
scene:
  color: red
status: ready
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
- **Explore:** a catalogue of all 24 NASA combustion investigations, a rule-based ranking, a side-by-side
  compare, and habitat gap reports.
- **Ask:** cited answers, checked by code before they are shown.
- **About:** Known Limits, References and On Earth.

## How it works

Small Python scripts clean NASA's Physical Sciences Informatics files and refuse to run if a quoted fact
doesn't match its source. The results are committed as JSON and drawn by a static Vite site with Apache
ECharts and Three.js, hosted on Vercel. The only AI is in Ask, behind one server function.
