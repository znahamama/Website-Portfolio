---
# Sources: legacy/app-projects.html (the old site; removed from the tree 2026-12-14, in git history at 7a6cb6f) and github.com/znahamama/JobDone-App- README; year from the resume
# (May 2025); role as stated by Ziad (2026-12-02; reworded 2026-12-14: he built the entire app, the team was 5). Features checked against the code in lib/ (main branch):
# the README also lists Google Sign-In and Provider, but neither is used in the code, so they're left out.
title: JobDone
slug: jobdone
tagline: A Flutter and Firebase marketplace that connects people who need tasks done with local fixers
tier: featured
order: 4
year: 2025
summary: >-
  A Flutter and Firebase mobile marketplace where people post tasks they need help with and receive offers
  from local service providers (fixers), with job posting, real-time chat, offers and a map-based search.
problem: >-
  People need help with tasks, and local service providers (fixers) need a way to find that work. JobDone
  lets people post the tasks they need help with and receive offers from fixers, all in one app.
role: >-
  Team project (5 people). I built the entire app end to end: job posting, offers, real-time chat, map search and
  the Firebase backend.
highlights:
  - Separate sign-up for customers and fixers, with email/password login and password reset.
  - >-
    Customers post jobs with up to 4 photos, a date range and start and end times, then accept or reject the
    offers they receive.
  - >-
    Fixers browse unassigned jobs in a list or on a Google Map of nearby jobs, and send offers with a price,
    proposed start and end, and a message.
  - Real-time chat with text and image messages, read receipts and timestamps.
  - A fixer dashboard with total earnings and a breakdown by category.
# Panel text (round 4, approved 2026-12-14): condensed from the fields below; ** marks a number in the accent.
short:
  summary: "A Flutter and Firebase marketplace: post a task, get offers from local fixers, chat in real time."
  bullets:
    - "Built the entire app end to end on a **5**-person team."
    - "Jobs with up to **4** photos and dates; fixers find them on a Google Map and send offers."
    - "Real-time chat with images and read receipts; a fixer dashboard of earnings by category."
# Teaser (round 5, approved 2026-12-14): a stat line only for a real result; chips from the stack.
teaser:
  stat: "Built end to end on a 5-person team"
  chips: [flutter, dart, firebase]
stack: [flutter, dart, firebase]
links:
  repo: https://github.com/znahamama/JobDone-App-
  demo: https://www.youtube.com/watch?v=Nq4hqJfJCu8&t=4s
media:
  - kind: image
    src: ../../assets/projects/jobdone/home-feed.png
    alt: >-
      JobDone home screen: a job search bar, category filters (All, Plumbing, Electrical) and a row of popular
      jobs such as "Painter NEEDED!" for $140 and "Jeans Ripped" for $45, above Home, Map and Chat tabs.
  - kind: image
    src: ../../assets/projects/jobdone/job-detail.png
    alt: >-
      Job detail for "Jeans Ripped": a photo of torn denim, the job's location and category, a description
      asking for the jeans to be stitched, a $45 price, and Make Offer and Message buttons.
  - kind: image
    src: ../../assets/projects/jobdone/messages.png
    alt: The Messages screen listing two chat conversations, each with the sender and the latest message.
  - kind: image
    src: ../../assets/projects/jobdone/jobs-map.png
    alt: "Jobs Near Me: a Google Map with a price marker on a nearby job."
  - kind: image
    src: ../../assets/projects/jobdone/my-postings-offers.png
    alt: >-
      The My Account screen listing the user's job postings; one posting has a pending $100 offer with Accept
      and Reject buttons.
scene:
  color: green
status: ready
---

## Features

- **Authentication:** email/password sign-up and login, separate registration for customers and fixers
  (stored as a role), and a forgotten-password screen.
- **Home:** search and category filters (such as Plumbing and Electrical) over the open jobs.
- **Job posting (customers):** add, edit and delete jobs, attach up to 4 photos, and set a date range with
  start and end times.
- **Offers:** fixers send offers with a price, a proposed start and end, and an optional message; customers
  accept or reject them from My Account, and each offer shows its status (pending, accepted, rejected).
- **Map search (fixers):** a Google Map centred on the fixer's location, with a price marker for each nearby
  open job.
- **In-app chat:** real-time text and image messages, read receipts (✓ / ✓✓) and timestamps.
- **Profiles:** a fixer dashboard with total earnings and earnings by category, a public fixer profile with
  an average rating, and a profile photo upload.

## How it's built

Flutter. Firebase Authentication with FirebaseUI for the password-reset screen, Cloud Firestore for jobs,
offers and chats (live updates through snapshot streams), and Firebase Storage for job, chat and profile
photos. Google Maps and Geolocator for the map view.
