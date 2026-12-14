---
# Sources: legacy/python-scripts.html (the old site; removed from the tree 2026-12-14, in git history at 7a6cb6f) and github.com/znahamama/PlaylistMigrator README.
title: Playlist Migrator
slug: playlist-migrator
tagline: A Python script that moves playlists from Anghami to Spotify
tier: more
order: 2
year: 2024
summary: >-
  A Python script that transfers playlists from Anghami to Spotify. It parses an HTML file exported from
  Anghami with Beautiful Soup, extracts each song and artist, and creates a matching playlist in the user's
  Spotify account through the Spotify Web API, using Spotipy.
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "A Python script that moves playlists from Anghami to Spotify."
  bullets:
    - "Parses Anghami's HTML export with Beautiful Soup for every song and artist."
    - "Creates the matching Spotify playlist through the Spotify Web API, using Spotipy."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  chips: [python, rest-apis, web-scraping]
stack: [python, web-scraping, rest-apis]
links:
  repo: https://github.com/znahamama/PlaylistMigrator
  demo: https://www.youtube.com/watch?v=9fCI6yBzstE&t=21s
media:
  - kind: image
    src: ../../assets/projects/playlist-migrator/spotify-anghami.png
    alt: The Anghami logo with a red arrow pointing to the Spotify logo.
status: ready
---
