# The walkthrough video: plan and how to make it again

The video `docs/video/any-items-hrms-workflow.mp4` shows a beginner how the HRMS works, one role
at a time, through one story: Arjun's course week (`docs/workflow-guide.md` has the same story
in words). This folder makes the video from the real app. Nothing in it is part of the HRMS
itself, and none of it runs in production.

## The plan

| Step | What | Done by |
|---|---|---|
| 1 | A **recording copy** of the app: the built web app and the API on port 4321, on its own throwaway database `delta_hrms_film`, seeded with the sample company and three weeks of history. Its clock can be moved, as the automated tests move theirs (test mode only), so the story can show 09:04 on Monday and Wednesday morning in one run. Your own data (`delta_hrms`) is never touched. | `film-server.ts` |
| 2 | **The test run**: a browser (your installed Chrome, driven by Playwright) plays the story as each person, using the real screens and buttons. After each step it **checks** that the app did what the story says (the dial changed, the request is waiting, the approval landed, the day now reads present). If any check fails, the run stops and nothing is filmed. | `film.mjs` |
| 3 | **Screens**: the same run saves a screenshot of every scene, with the position of the button or card the narration is about. | `film.mjs` |
| 4 | **Narration**: each scene's text read by an offline Windows voice (no text leaves the computer). | `voice.ps1` |
| 5 | **Scene cards**: each screenshot framed in the Any Items brand at 1920 × 1080, with the role, the step, a caption, and an orange ring around the thing being explained. Chapter cards before each role. | `compose.mjs` |
| 6 | **Video**: ffmpeg joins the cards and the narration, with short fades, into one MP4 (H.264 and AAC, plays everywhere). | `compose.mjs` |

## The storyboard

The story's week is the week of the run: Monday is the Monday of the week the film server
starts in. The captions are the narration.

| # | Role | Story time | Screen | What it shows |
|---|---|---|---|---|
| 0 |  |  | Title | Any Items HRMS: how it works, in four roles |
| 1 |  |  | Roles card | Employee, Manager, HR, Admin: who does what |
| 2 | Employee | Mon 08:58 | Sign-in | Arjun signs in with his work email |
| 3 | Employee | Mon 09:04 | Dashboard | The fingerprint dial: tap to check in |
| 4 | Employee | Mon 09:04 | Dashboard | Checked in, the lock: check-out opens after half a day |
| 5 | Employee | Mon 09:05 | Dashboard | His month so far, and the announcements |
| 6 | Employee | Mon 09:05 | Dashboard | His recent days, and the next holidays |
| 7 | Employee | Mon 09:06 | My profile | His details (kept by HR), phone, password |
| 8 | Employee | Mon 09:06 | My profile | Appearance: Dark chosen, then Light again |
| 9 | Employee | Mon 18:12 | Dashboard | The power sign: check out. A full day. |
| 10 | Employee | Tue 09:20 | Dashboard | Checked in late. He leaves at 18:05 and forgets to check out. |
| 11 | Employee | Wed 09:02 | Attendance | He checks in at 08:57; Tuesday reads Unresolved |
| 12 | Employee | Wed 09:05 | Correction dialog | Missing check-out, 18:05, a reason |
| 13 | Employee | Wed 09:06 | Attendance | Correction requests: waiting for Fatima |
| 14 | Employee | Wed 09:08 | Leave dialog | Casual leave for Friday, for the course exam |
| 15 | Employee | Wed 09:09 | Leave | Casual leave: 1 day waiting for approval |
| 16 | Manager | Wed 10:30 | Dashboard | Fatima: Approvals shows 2 waiting |
| 17 | Manager | Wed 10:31 | Approvals | The correction, before and after |
| 18 | Manager | Wed 10:32 | Approvals | The leave request, approved |
| 19 | Manager | Wed 10:33 | My team | Everyone who reports to her; she opens Arjun |
| 20 | Manager | Wed 10:34 | Arjun's page | His details and schedule; Attendance calendar |
| 21 | Manager | Wed 10:34 | His month | Tuesday present (corrected), Friday casual leave |
| 22 | Manager | Wed 10:35 | Team overview | The day in tiles: in, late, on leave, not in |
| 23 | Manager | Wed 10:36 | Attendance records | Her team's days, the filters, Download CSV |
| 24 | HR | Wed 11:00 | Employees | Everyone, search and filters; Add employee |
| 25 | HR | Wed 11:01 | Add an employee | Nikhil Rao: Sales, reports to Fatima, General 9 to 6 from today |
| 26 | HR | Wed 11:01 | Temporary password | Shown once (blurred in the video); Copy password |
| 27 | HR | Wed 11:02 | Nikhil's page | Change details, Reset password, Deactivate; his schedule |
| 28 | HR | Wed 11:03 | Choose your own password | Nikhil signs in with the temporary password and chooses his own |
| 29 | HR | Wed 11:04 | Schedules | General 9 to 6: Open, Give to people, Copy, Archive |
| 30 | HR | Wed 11:04 | Schedule | Its rules, and the same in plain words |
| 31 | HR | Wed 11:05 | Holiday calendars | The company calendar, given to people |
| 32 | HR | Wed 11:06 | Add holiday dialog | 31 December, Company holiday, "Year-end day off" |
| 33 | HR | Wed 11:06 | Holiday calendar | The new holiday in the list; Copy these to next year |
| 34 | HR | Wed 11:07 | Leave setup | Standard leave: casual leave 12 a year, 1 day on the 1st of each month |
| 35 | HR | Wed 11:08 | Policy dialog | How to set it: 12 days a year, Month by month; what that means |
| 36 | HR | Wed 11:08 | Policy dialog | The other options; carry forward set to 3 |
| 37 | HR | Wed 11:09 | Leave setup | Saved: up to 3 days carried forward; who approves |
| 38 | HR | Wed 11:10 | Adjust balance | Arjun: 1 day of earned leave added, with a reason |
| 39 | HR | Wed 11:11 | Correct a day | Nisha's unresolved day, past her 7 days: check-out and reason |
| 40 | HR | Wed 11:12 | New announcement | Sales training: Important, pinned, for Sales |
| 41 | HR | Wed 11:12 | Manage announcements | Posted: Sales, 7 people, showing now |
| 42 | HR | Wed 11:13 | Reports | Company figures, CSV download |
| 43 | Admin | Wed 11:30 | Settings | Anita: name, time zone, week, leave year |
| 44 | Admin | Wed 11:31 | Change details | Joseph Mathew made HR (only an Admin can) |
| 45 | Admin | Wed 11:32 | Audit log | Filtered to Fatima: her approvals |
| 46 | Employee | Wed 12:00 | Attendance | Arjun: Tuesday is now present, Friday is leave |
| 47 | Employee | Wed 12:01 | Leave | A casual day dated the 1st of each month, 11 left; the earned day |
| 48 | Employee | Wed 12:02 | Holidays | The year-end day off is on his list |
| 49 | Employee | Wed 12:03 | Announcements | The bell's unread count; Rahul's post on top, opened |
| 50 |  |  | Summary | The flow on one card: who asks, who confirms |

## The test: what must be true for the run to count

- The recording copy starts on `delta_hrms_film` and refuses any other database.
- Arjun's dial shows the fingerprint before check-in, the lock just after, the power sign once
  half a day is worked, and the day reads present after check-out.
- Tuesday, left open, closes by itself and reads as needing a correction on Wednesday.
- The correction and the leave request are accepted and read Waiting.
- Fatima's Approvals lists both, and both approvals succeed.
- Arjun's dashboard has its month, announcements, recent days, holidays and leave cards; his
  profile shows his department and manager; Dark turns the app dark and Light turns it back.
- Fatima's team lists Arjun; his page has no account buttons for her; in his month Tuesday reads
  present and Friday leave; her overview is of her team; the records list his days.
- Rahul adds Nikhil Rao, and a temporary password is shown once (blurred before the picture);
  Nikhil signs in with it, must choose his own, and then reaches his dashboard.
- General 9 to 6 opens with its rules and the same in plain words.
- One day of earned leave is added to Arjun with a reason, and his account lists it.
- A day of Nisha's that reads Unresolved, more than 7 days back, is corrected directly and no
  longer reads Unresolved.
- The Sales announcement is posted for Sales, and reaches Arjun unread; opening it lowers the
  bell's count by one.
- HR and Admin pages open for Rahul and Anita; Anita makes Joseph HR; the audit log, filtered
  to Fatima, lists her approvals.
- Rahul's new holiday is saved and listed as a company holiday.
- Standard leave gives casual leave as "1 day on the 1st of each month"; the policy form has it
  at 12 days a year, month by month, and says what that means; carry forward 3 is saved.
- Afterwards Arjun's Tuesday reads present, Friday is approved leave, his casual leave reads
  11 days available with a day added each month (December's dated 1 Dec), the earned day is in
  his account, and the new holiday is on his list.
- Every ring drawn round something on a screen is inside the frame.
- The video never shows a password: the temporary one is blurred, the others are masked fields.
- No page shows an error, and the browser console has no errors other than the expected
  "not signed in" answers.

## The second test: everything the video does not film

`npm run sweep` (`sweep.mjs`), run after `npm run film` on the same recording copy, checks the
rest, each test on its own so one failure does not hide the others:

- For each role, the menu holds exactly that role's pages, every one of them opens without an
  error, and every page of a higher role answers "not available for your role". The sidebar has
  no company card (plan.md D103).
- Employee: a leave request sent and cancelled; the phone number saved; the password changed,
  the old one refused, the new one accepted, and changed back; a wrong password refused.
- Manager: Decided lists the approved correction and leave; an overview tile lists its people;
  the records filter by how the day reads; both Download CSV buttons give a CSV file.
- HR: a leave request rejected (and refused without a reason); a department added and deleted,
  and one that still has people refused with the reason; employees searched and filtered; a
  password reset; someone deactivated and reactivated; a schedule copied, archived and
  restored; Give to people; the holidays copied to next year; the kinds of leave; a note on a
  day; an announcement unpinned and deleted; an Admin's account not changeable by HR.
- Admin: the company name changed and changed back; an HR account opened for change; the audit
  log searched.
- No errors in the browser console, other than the expected "not signed in" and the one
  refusal above.

## Making it again

Needs: MongoDB running, Chrome installed, `ffmpeg` on the PATH, Windows (for the voice).

```
npm run build                          (from the repository root: the web app the film shows)
cd tools/walkthrough
npm install                            (once: Playwright, without a browser download)
npm run server                         (in a second terminal: the recording copy; leave it running)
npm run film                           (the test run and the screenshots)
npm run sweep                          (the second test run; optional for the video)
npm run voice                          (the narration)
npm run compose                        (the cards and the video)
```

Everything made goes to `tools/walkthrough/out/` (git-ignored); the finished video is copied to
`docs/video/`.
