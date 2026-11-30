# Staging performance, 2026-11-30

**Result: the staging server passes the design's pass line up to 100 simulated users, measured on the server itself.**
Measured from one Mac over the internet, response times were far higher; the delay is on the network path.

## Setup

- Hetzner CPX22 (2 vCPU, 4 GB), Helsinki; auth, Scolaris and the shared proxy, database and cache.
- Versions: auth `a5461d4`, Scolaris `b3c7101`.
- Data: 3 invented schools, 36 classes, 1,500 pupils, 18 staff accounts.
- Each simulated user does one action every 2 to 5 seconds (dashboard, pupil list, pupil account, timetable, payment, attendance).
- Each step lasts 5 minutes. Tools: `tests/load/` and `infra/scripts/perf-sample.sh`.
- Pass line: 95 % of requests within 800 ms, under 1 % failed, memory under 85 %, average CPU under 70 %, no steady swapping.

## Run 2: load generated on the server (no internet path)

| Users | Requests | Typical (ms) | 95 % within (ms) | 99 % within (ms) | Slowest (ms) | Failed | CPU avg | Memory peak | Swapping | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| 25 | 2,123 | 24 | 78 | 136 | 190 | 0 | 17 % | 35 % | none | pass |
| 100 | 8,431 | 29 | 132 | 255 | 502 | 0 | 43 % | 35 % | none | pass |

The dashboard is the heaviest action (95 % within 187 ms at 100 users). No database query took longer than 500 ms in the two hours
before this run, which include run 1. CPU figures include the load generator, which ran on the same server.

## Run 1: load generated on a Mac, over the internet

| Users | Requests | 95 % within (ms) | Failed | CPU avg | Memory peak | Verdict |
|---|---|---|---|---|---|---|
| 10 | 794 | 863 | 0 | 9 % | 33 % | over 800 ms |
| 25 | 1,999 | 855 | 0 | 14 % | 33 % | over 800 ms |
| 50 | 3,853 | 1,530 | 0 | 22 % | 34 % | over 800 ms |
| 100 | 7,895 | 1,194 | 0 | 39 % | 34 % | over 800 ms |

Typical times stayed between about 100 and 200 ms. With the server idle, only opening a connection from that Mac took 93 ms
typically, 308 ms for 95 % and over 1 s at worst. The same server and data gave 132 instead of 1,194 ms at 100 users without that
path.

## What was not tested

- Many people signing in at once (the test signs in 18 accounts once; password checks cost CPU).
- Runs longer than 5 minutes per step, and a database grown over a school year.
- More than 100 users, so the real limit is unknown.
- Attendance entered by teachers (the test uses the director), parents, and the Android app.
- The network from Côte d'Ivoire.

## For production

- At 100 users (about 28 requests per second) the server used under half of its CPU and about a third of its memory. A straight-line
  estimate puts the 70 % CPU limit near 160 such users. It is an extrapolation, not a measurement.
- CPX22 is enough for Scolaris alone at this load. If the other products will share the production server, start with a larger one
  (4 vCPU, 8 GB, as first planned) and measure again.
- Before choosing, have someone in Côte d'Ivoire use the staging site: the network is likely to matter more than the server.
