---
# Sources: legacy/data-visualization.html (the old site; removed from the tree 2026-12-14, in git history at 7a6cb6f) and github.com/znahamama/Global-Satellite-Launch-Visualizations README.
# Date range from the data the dashboard reads (satcat.tsv: launches 1957 to 15 Feb 2025; Dashboard.ipynb sets
# its year axis to the data's maximum year). The README overview and the legacy card say 1957–2023.
title: Global Satellite Launch Visualizations
slug: satellite-launch-visualizations
tagline: A Jupyter dashboard of satellite launches by country, purpose and continent, 1957–2025
tier: more
order: 1
year: 2025
summary: >-
  Using real-world launch data from 1957 to early 2025, this Jupyter Notebook dashboard explores global
  satellite activity by country, purpose and continent, revealing key trends and inequality in access to space
  technology.
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "A Jupyter dashboard of global satellite activity, from 1957 launches to early 2025."
  bullets:
    - "Explores launches by country, purpose and continent."
    - "Shows key trends, and the inequality in access to space technology."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  chips: [python, pandas, geopandas, jupyter]
stack: [python, pandas, matplotlib, geopandas, jupyter]
links:
  repo: https://github.com/znahamama/Global-Satellite-Launch-Visualizations
  demo: https://www.youtube.com/watch?v=TdH5KqZ2QYM
media:
  - kind: video
    src:
      mp4: media/satellite-launch-visualizations/dashboard-demo.mp4
      webm: media/satellite-launch-visualizations/dashboard-demo.webm
    poster: media/satellite-launch-visualizations/dashboard-demo-poster.webp
    alt: >-
      Looping clip of the dashboard's world map: countries fill in by cumulative satellite launches as the
      year runs from 1964 to 2025, ending with the United States and Russia darkest and labels for the Starlink
      era.
status: ready
---
