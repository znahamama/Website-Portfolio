---
# Sources: legacy/app-projects.html and github.com/znahamama/JobDone-App- README; year from the resume
# (May 2025); role from the repo's contributors and commits (5 contributors; Ziad's commits are 5d678bf and
# f94b182 "Final Code", 160c37d, c7e54a4 README, be41473 LICENSE).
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
  Team of 5. Brought in the final integrated version of the app (uploaded and merged with the team's history
  in April 2025), and added the README and the licence.
highlights:
  - Role-based accounts for customers and fixers, with email/password sign-up and password reset.
  - >-
    Customers post jobs with multiple images, available dates and time ranges, then accept or reject the
    offers they receive.
  - >-
    Fixers browse unassigned jobs on an interactive Google Map and submit offers with pricing and
    availability.
  - Real-time chat with text and image messages, read receipts and timestamps.
  - A fixer dashboard with total earnings and a breakdown by category.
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
status: ready
---

## Features

- **Authentication:** email/password sign-up and login, role-based access for customers and fixers, and a
  forgotten-password flow.
- **Job posting (customers):** add, edit and delete jobs, upload several images per job, set available dates
  and time ranges, and view and accept offers from fixers.
- **Offer management (fixers):** browse unassigned jobs, submit offers with pricing and availability, and
  see each offer's status (pending, accepted, rejected).
- **Location-aware:** fixers find nearby jobs on an interactive Google Map.
- **In-app chat:** real-time text and image messages, with read receipts and timestamps.
- **Fixer dashboard:** total earnings, earnings by category, and an editable public profile.

## How it's built

Flutter with Provider for state management. Firebase Authentication (including Google Sign-In), Cloud
Firestore for jobs, offers and chats, and Firebase Storage for job images. Google Maps and Geolocator for
the map view.
