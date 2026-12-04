# What to test next (staging)

State on 2026-11-30. Replace `<SERVER_IP>` and `<ADMIN>`. Ask before running anything on the server.
Use invented data only. Do not paste passwords, codes or keys into chats or tickets.

## Already proven

- [x] The three addresses answer over HTTPS; from the owner's Mac only ports 22, 80 and 443 are open.
- [x] Root and password logins over SSH are refused.
- [x] First deploy of sign-in and Scolaris; both healthy.
- [x] Encrypted backups reach R2 and match the server's files.
- [x] The platform operator can sign in on the website (password and authenticator code).
- [x] Load: 25 and 100 users pass (`docs/staging-performance.md`).

## 1. Before anything else

Needed by the design before staging counts as done.

| # | Test | How | Pass when |
|---|---|---|---|
| 1.1 | [ ] Restore a backup | `docs/staging.md`, section 9 (on the Mac; the private key stays there) | Row counts are the same |
| 1.2 | [ ] Payment in the browser | Sign in as director or accountant, record a payment, open the receipt | Balance, receipt and dashboard show it |
| 1.3 | [ ] Payment in the Android app | In `scolaris/app`: `flutter build apk --dart-define-from-file=env/staging.json`, install, repeat 1.2 | Same result, and the website shows it |
| 1.4 | [ ] Go back one version | Release a small change, deploy it, run `scripts/deploy.sh scolaris --previous`, deploy again; repeat for `auth` | The site works after each step |
| 1.5 | [ ] Nightly backup | The morning after: `tail -20 /var/log/regisse-backup.log` and `rclone lsf -R r2:regisse-staging-backups` on the server | New files from 02:30 UTC |
| 1.6 | [ ] Server restart | `sudo reboot`, wait 3 minutes, `docker ps`, open the website | Every container healthy without any manual step |

## 2. Who can see what (do this before real school data)

| # | Test | Pass when |
|---|---|---|
| 2.1 | [ ] Director of school 1 looks for pupils of school 2 (search, and a copied address) | Nothing from school 2 is shown |
| 2.2 | [ ] Teacher opens payments, fees and staff, and another teacher's class | Refused or not shown |
| 2.3 | [ ] Accountant tries to change grades and staff | Refused or not shown |
| 2.4 | [ ] A parent registers with a number the school recorded for a pupil | No child is shown until that number is verified with a code |
| 2.5 | [ ] A parent registers with an unrelated number | No child is shown |
| 2.6 | [ ] A verified parent | Only their own children: balance, receipts, report card, absences |
| 2.7 | [ ] Remove a staff member while they are signed in | Their access ends |
| 2.8 | [ ] Several wrong passwords in a row | Sign-in is paused for a while, then works again |
| 2.9 | [ ] From another network (phone hotspot): `ssh <ADMIN>@<SERVER_IP>` | Times out (firewall allows one address only) |

## 3. School work, screen by screen

| # | Role | Test |
|---|---|---|
| 3.1 | [ ] Director | School year, classes, fees, staff, logo, colour, days off |
| 3.2 | [ ] Director / secretary | Enrol a pupil, add a parent contact, search the pupil list |
| 3.3 | [ ] Accountant | Payment, receipt (print it), cancel a payment, discount, unpaid fees, reminders, promise to pay |
| 3.4 | [ ] Teacher | Timetable, roll call (today only, not on Sunday), enter grades |
| 3.5 | [ ] Director | Lock grades, class results, report card with remarks, headcount and exam exports |
| 3.6 | [ ] Platform operator (**Équipe Scolaris**) | School list, subscription, payment, notice, block a school, unblock it |
| 3.7 | [ ] Blocked school | Its staff see a clear message; unblocking restores access |
| 3.8 | [ ] Messages | The list builds up. Staging records messages and sends none: do not send the WhatsApp links to anyone |

## 4. Real conditions

| # | Test | Pass when |
|---|---|---|
| 4.1 | [ ] Someone in Côte d'Ivoire signs in and opens the dashboard, on mobile data | They find it fast enough; note the times |
| 4.2 | [ ] iPhone Safari, Android Chrome, a small screen | Every screen is usable |
| 4.3 | [ ] Slow or lost connection while recording a payment, then retry | Recorded exactly once, and the person knows whether it worked |
| 4.4 | [ ] Require an app update: set `SCO_APP_CONFIG` (`docs/app-config.md`), then put it back | Old Android build shows the update notice |
| 4.5 | [ ] Switch `messages` off in the same setting, then on | The entry disappears and returns |

For 4.4 and 4.5 on the server: after the test, undo the edit with `git checkout -- platform.env.defaults`, rebuild the settings and
restart, so that the next deploy starts from a clean checkout.

## 5. Load and endurance (before choosing the production server)

- [ ] Many people signing in within a few minutes (a school morning).
- [ ] One hour at 100 users; watch memory and disk.
- [ ] A database with a full school year of payments, grades and attendance.
- [ ] More than 100 users, until the pass line fails, to find the real limit.

The load tool needs a new temporary administrator each time; switch it off afterwards.

## 6. Later

- [ ] Certificates renew by themselves (current ones end 2027-02-28; check in late January).
- [ ] Database certificate: renew before November 2028 (`infra/scripts/make-pg-tls.sh --renew`, then restart the database).

## Known gaps and small faults

**Must be solved before real schools join**

- "Nouvelle école" and "Codes à envoyer" are built (branch `platform/team-onboarding`) but not deployed. Deploying needs the new web
  rules too: pull `scolaris` on the server, run `deploy.sh scolaris`, then `scolaris/deploy/install-web.sh`.
- A new team member cannot replace their temporary password in the app.
- The activation queue returns the 200 oldest waiting requests: with more than that, new ones would not show.
- The Android release build is signed with debug keys (`scolaris/app/android/app/build.gradle`): set up real signing before
  publishing.
- Sign-in settings are for staging (`auth/platform.env.defaults`); production needs `AUTH_ENV=prod` and no test numbers.

**Small faults**

- [ ] The backup job also uploads the empty file `.gitkeep`.
- [ ] First upload attempt to R2 reports `501 NotImplemented`, the retry succeeds; cause not confirmed.
- [ ] The load tool counts a refused token renewal as an application failure.
- [ ] A failed deploy does not say which backup to restore.
- [ ] Server setup cannot be rerun if it stopped halfway through creating swap.
- [ ] Scolaris images do not record which shared-kit version they contain.
- [ ] The server cannot build images (not needed today).

## When testing is finished

- [ ] Delete `platform/tests/load/accounts.json` on the Mac.
- [ ] If staging is no longer needed, delete the server (a stopped server is still billed) and its three DNS records.
