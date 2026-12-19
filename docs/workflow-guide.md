# How Any Items HRMS works: a guide for beginners

This guide explains who does what in the HRMS, and how attendance, corrections (regularisation)
and leave move from one person to the next until someone approves them. It follows one story,
Arjun's course week, from the lowest role to the highest. The walkthrough video
(`docs/video/any-items-hrms-workflow.mp4`) tells the same story on screen.

The people in the story are the sample company's (`npm run seed -- --reset --history`):

| Person | Role | Job | Reports to |
|---|---|---|---|
| Arjun Das | Employee | Sales Executive | Fatima Khan |
| Fatima Khan | Manager | Sales Manager | nobody |
| Rahul Nair | HR | HR Executive | nobody |
| Anita Menon | Admin | Operations Director | nobody |

---

## 1. The four roles

There are four roles, from the least access to the most. Each role can do everything the role
before it can, and more. **Everyone, whatever their role, is also an employee**: they check in,
take leave and ask for corrections for themselves in the same way.

| Role | In one line | What it adds |
|---|---|---|
| **Employee** | Records their own attendance and leave. | Check in and out, see their own calendar, ask for corrections, request leave, read holidays and announcements. |
| **Manager** | Looks after a team. | Sees the people who report to them (and *their* reports), approves or rejects their leave and corrections, sees reports for that team and downloads them. |
| **HR** | Runs the HRMS for everyone. | Adds and edits employees, sets work schedules, holidays and leave rules, posts announcements, decides anyone's request, corrects attendance directly, sees reports for the whole company. |
| **Admin** | The highest role (the "super admin"). | Everything HR can do, plus company settings, giving the HR and Admin roles, and the audit log of every HR and Admin action. |

What a role may do is fixed in the code and checked by the server on every request, not only
hidden on the screen. Roles are given to people by HR (Employee, Manager) or an Admin (HR,
Admin).

### Who confirms what

| Something happens | Who does it | Who confirms it |
|---|---|---|
| Check-in and check-out | The employee, on the dashboard | Nobody: the server's clock records the time. It cannot be typed in. |
| A correction (regularisation) of a day | The employee asks, up to 7 days back | Their manager (anyone above them in the chain), or HR, or an Admin |
| A leave request | The employee asks | Their manager, or HR, or an Admin. A leave policy can say "HR only". |
| A direct correction, without a request | HR or an Admin, with a reason | Nobody: it applies at once, and the audit log records who did it |
| A request by an HR or Admin person | The HR or Admin person asks | Another HR or Admin person. Never a manager, and never themselves. |
| Employees, schedules, holidays, leave rules, announcements | HR or an Admin | Applies at once, written to the audit log |
| Company settings, HR and Admin roles | An Admin only | Applies at once, written to the audit log |

Nobody can approve their own request.

---

## 2. The story: Arjun's course week

Arjun, a Sales Executive, has bought an online course. He is studying in the evenings, and the
course exam is on **Friday**. In his week:

1. **Monday:** he checks in at 09:04 and out at 18:12. A normal day.
2. **Tuesday:** he arrives at 09:20 (late), and leaves at 18:05 for his course class but
   **forgets to check out**.
3. **Wednesday morning:** his calendar shows Tuesday as *Unresolved*. He asks for a
   **correction** ("Missing check-out", 18:05) and requests **Casual leave for Friday** for
   the exam.
4. **Fatima**, his manager, sees both requests waiting and **approves** them. She then looks
   at her team, Arjun's page and month, the team overview and the attendance records.
5. **Rahul** in HR adds a new salesperson, **Nikhil**, who signs in with a temporary password
   and chooses his own. Rahul shows a schedule's rules, adds a company holiday on 31 December,
   shows how casual leave is given (one day a month), lets up to three unused casual days carry
   into next year, adds a day of earned leave to Arjun, corrects a day of **Nisha's** directly,
   and posts an announcement for the Sales team.
6. **Anita**, the Admin, checks the company settings, makes **Joseph** HR, and reads the audit
   log, which shows who approved what, and when.
7. **Arjun** opens the HRMS again: Tuesday now counts as present, Friday is booked as leave,
   his leave account shows a casual day added each month and the earned day, the new holiday is
   on his list, and Rahul's announcement is waiting under the bell.

The rest of this guide goes through the story role by role.

---

## 3. Employee: Arjun

**Signing in.** HR creates Arjun's account and gives him a temporary password. The first time
he signs in, the HRMS asks him to choose his own password before anything else.

### Checking in and out (adding attendance)

The **Dashboard** has a round button, the dial, under **Daily attendance**.

| The dial shows | It means | Tap it to |
|---|---|---|
| A **fingerprint** | Not checked in yet | Check in |
| A **lock** | Checked in, but less than half a day worked | Nothing yet. Check-out opens once half a day is worked (4 h on Arjun's schedule). The card shows how long is left. |
| A **power** sign | Checked in, half a day or more worked | Check out |
| A **play** sign | On a break (flexible schedules only) | End the break |

The rules come from the employee's **work schedule**, which HR sets. Arjun's is *General 9 to 6*:

- The day is 09:00 to 18:00, with a 60-minute break taken off automatically. Sunday is off.
- Check-in opens at 06:00, three hours before the start.
- **Late:** checking in after 09:10 (10 minutes of grace).
- **Half day:** at least 4 h worked. **Full day:** at least 7 h 30 min worked.
- The time always comes from the server's clock. The browser's clock is never used, and the
  network address and browser of each check-in are recorded.

**If he forgets to check out**, the day stays open for 16 hours and then closes by itself. It
then reads **Unresolved** (checked in, never checked out), and he asks for a correction.

### Asking for a correction (regularisation)

On the **Attendance** page, Arjun clicks a day on the calendar and chooses **Ask for a
correction of this day**. Only the kinds that fit that day are offered:

| Kind | When |
|---|---|
| Missing check-in | At work but did not check in |
| Missing check-out | Checked in, never checked out (Arjun's Tuesday) |
| Incorrect check-in / check-out | The time recorded is wrong |
| Forgot to check in and out | Worked, but nothing was recorded |
| Late entry explanation | The day stays late, but is marked as excused |
| Half-day correction | The day counted as a half day and should count in full |
| Absent correction | The day counted as absent and should count as present or half |

He gives the time and a reason (5 characters at least). The request then reads **Waiting**.

- A correction can only be asked for up to **7 days back** (HR can change this per schedule).
- A day can have only one request waiting at a time.
- He can cancel it while it waits. Its progress is under **Correction requests**, below the
  calendar on the Attendance page.
- What he punched is never overwritten. An approved correction is laid over it, and the day's
  history keeps both.

### Requesting leave

On the **Leave** page he chooses **Request leave**, then the kind (Casual, Earned, Sick or
Unpaid in the sample), the dates, whole or half day, and a reason.

- The page shows his balance. While the request waits, its days show as **waiting for
  approval** and are held back from what is available; they are **taken** once it is
  approved, and given back if it is rejected or cancelled.
- In the sample company, **Casual leave is given month by month: 1 day on the 1st of each
  month.** A day he does not take is not lost: it stays in his balance for the months after,
  so a January day can be taken in March. His leave account (at the bottom of the Leave
  page) lists each month's day, dated the 1st. At the end of the leave year, up to the
  policy's carry-forward goes on into the next year.
- The leave rules check every request: for example, Casual leave is at most 3 days in a row,
  and Earned leave needs 7 days' notice.
- He can cancel the leave himself while it waits, and after approval until its first day.
  After that, only HR can cancel it.

### Everything else for an employee

- **The dashboard**, below the dial: the month so far (days present, late, half days, hours
  worked, and any day still unresolved), the latest announcements, the last few days with
  their times, the next holidays on his calendar, and his leave balances.
- **Holidays:** the company's holiday calendar. Optional holidays need leave.
- **Announcements:** news from HR, the pinned ones first. The bell at the top counts the ones
  he has not read; opening one marks it read.
- **My profile:** his details (kept by HR: ask HR to correct anything wrong), his manager and
  work schedule with its rules, his **CV** to download if HR has added it, his **phone
  number** (he keeps it up to date himself), and **Password** (the current one, then the new
  one twice).
- **Appearance** (on My profile): **Light**, **Dark**, or **Same as device**. It is remembered
  on that computer or phone only.

---

## 4. Manager: Fatima

Fatima does everything Arjun does for herself. On top of that:

- **Approvals** (with a count on the menu): every correction and leave request waiting for
  her. For a correction she sees the day as it is and as it would read afterwards. She
  **approves**, or **rejects** with a reason that Arjun will see.
- She decides for **everyone below her in the chain**: her direct reports, and their reports
  in turn.
- She cannot decide her own requests, or a request made by an HR or Admin person.
- At the moment she approves, the server checks the request again against the day as it is
  then. If the day has changed since the request was sent, the approval is refused.
- **My team:** everyone who reports to her, with their department, schedule and how today is
  going. Clicking a name opens their page: details, work schedule and leave. Their
  **Attendance calendar** shows their month; any day opens with its times, requests and
  history. She cannot change their account: that is HR's.
- **Overview:** her team's day at a glance, in tiles (employees, checked in, working now,
  absent, late, on leave). Clicking a tile lists the people behind it. The arrows go to other
  days.
- **Attendance records:** every day of her team, filtered by dates, department, person, how
  the day reads and what is marked on it, with **Download CSV**.
- **Reports:** the figures for her team, also as CSV files.

In the story, Fatima opens Approvals on Wednesday morning, sees Arjun's two requests and
approves both. His Tuesday is corrected at once, and Friday's leave moves from *waiting for
approval* to *taken*.

---

## 5. HR: Rahul

Rahul runs the HRMS for the whole company. He has a manager's tools, but for **everyone**, plus:

- **Employees:** add a person (they get a temporary password) or **import** many from a
  spreadsheet, edit them, set their department and manager, give the Employee or Manager role,
  add their **photo** and **CV**, reset a password, deactivate someone who leaves.
- **Schedules:** the working hours, grace minutes, half-day and full-day hours, and how far
  back corrections may go. HR assigns a schedule to each person.
- **Holiday calendars:** the holidays (see *Adding a holiday* below).
- **Leave setup:** the kinds of leave, the policies and adjustments to someone's balance
  (see *Setting up leave* below).
- **Post announcements:** to everyone, or to chosen departments. They can be pinned.
- **Approvals:** he can decide **anyone's** request, not only a team's.
- **Direct correction:** he can correct a day without a request, with a reason, for example
  when an employee cannot use the HRMS.
- **Overview, Attendance records, Reports:** for the whole company, with CSV downloads.

### Adding an employee

1. **Employees** → **Add employee**.
2. Fill in **Full name**, **Work email** (they sign in with it), **Designation**, **Role**
   (HR can give Employee or Manager), **Department**, **Reports to** (their manager), **Joined
   the company**, and **Work schedule** with the day it **starts on** (today at the earliest).
3. **Add employee**. An employee code and a **temporary password** are made. The password is
   shown **once**: **Copy password** and give it to the person.
4. **Done** opens their page.

The first time they sign in with it, the HRMS shows **Choose your own password**: the
temporary password, then a new one twice (8 characters at least). Nothing else opens until
they have chosen it.

On a person's page HR can also: **Change details** (name, role, department, manager...),
**Reset password** (a new temporary password, shown once), **Deactivate** someone who leaves
(and **Reactivate** them), **Change schedule**, **Change calendar** (their holidays), and
change their leave policy. Only an Admin can change an HR or Admin account.

### Adding many people from a spreadsheet

1. **Employees** → **Import** → **Download the template**, and open it in Excel or Google Sheets.
2. One person per row, up to 200. Only **Name** and **Email** are needed. The rest, if known:
   **Phone**, **Role** (empty means Employee), **Department** (as it is in the HRMS),
   **Designation**, **Manager email** (someone already in the HRMS or a row of the same file),
   **Join date** (day first: 15/01/2026), **Schedule** (its name) and **Schedule starts**.
   **What goes in each column** in the dialog says the same.
3. Save it as **CSV UTF-8** (Excel: File → Save As) and choose it, or drop it on the dialog.
4. The HRMS checks every row and lists what is wrong, row by row: a department that does not
   exist, an email already in use, a date it cannot read. **Nobody is added until every row is
   right.** Correct the spreadsheet, save it, and **Choose the corrected file**.
5. When everyone is ready, **Add N people**. Each gets an employee code and a **temporary
   password**, shown **once**: **Download sign-in details** (or **Copy all**), give each person
   theirs privately, and delete the list once they have signed in.

### A photo and a CV

- **Photo:** on the person's page, click their photo or initials (the small camera) → **Choose a
  picture** (JPEG, PNG or WebP) → drag it so the face is in the circle, zoom with the slider,
  **+** and **−** or the mouse wheel → **Save photo**. **Remove photo** is in the same dialog.
- **CV:** on the person's page, under **Details** → **Documents** → **Upload a CV** (a PDF or
  Word file, up to 10 MB, or 4 MB when the API runs on Vercel), or drop it there. A bar shows
  how far it has got. Then **Download**, **Replace**, or the bin to
  remove it. Their manager does not see it; the person downloads it from **My profile**.

### Changing a schedule

**Schedules** shows each schedule with **Open**, **Give to people** (from a date), **Copy** and
**Archive**. **Open** shows its rules: start and end, hours expected, what a full and a half day
need, the week, breaks, the late grace, when check-in opens, leaving early, how long a day can
stay open, and how far back corrections may be asked for. **In plain words**, beside them,
says the same in sentences, and changes as you type. **Save schedule** to keep the changes.

### Correcting a day directly

When someone cannot ask for a correction themselves (for example, the day is more than the
7 days back their schedule allows):

1. **Employees** → the person → **Attendance calendar**.
2. Click the day → **Correct this day**.
3. Set **Check-in** and **Check-out** as they should be, and if needed **The day counts as**
   (present or half-day) or **The late entry is excused**.
4. Give a **Reason** (the person sees it) → **Save correction**.

What was punched stays in the day's history, and the audit log records who changed it. **Add
note** on the same dialog leaves a note on the day that the person and their managers see.

### Posting an announcement

1. **Post announcements** → **New announcement**.
2. **Title** and **What it says**; **Importance** (Normal or Important); **Pin to the top of
   the list while it shows** if it should stay on top.
3. **Shows from** (Now, or a date and time) and **Shows until** (taken down by hand, or a date
   and time).
4. **Who it is for**: Everyone, **Chosen departments** or **Chosen roles**.
5. **Post now** (or **Schedule**, for a later start).

The list shows each post's audience, when it shows, and how many have read it, with buttons to
pin or unpin, change, and delete.

### Adjusting someone's leave

**Leave setup** → **Balances** → choose the person → **Adjust balance**. Choose the kind of
leave, **Add days** or **Take off**, how many, and a reason. It is recorded with your name and
the reason, and shows in their leave account.

### Adding a holiday

1. **Holiday calendars** → the calendar (the sample's is *Delta holidays*) → **Open**.
2. **Add holiday**: the date, the **kind of day**, a name, and a note if you like.
3. **Add holiday** again to save. It is on the calendar of everyone given that calendar at
   once, and leave over that date no longer counts it.

| Kind of day | What it means |
|---|---|
| Public holiday | A day off for everyone on the calendar |
| Company holiday | A day off the company gives |
| Optional holiday | Shown on the calendar, but still a working day: someone who wants it off takes leave |
| Special working day | A day normally off that is worked this once |

Also on the calendar page: **Copy these to next year** (brings the whole list forward),
**Give to people** (an office with other holidays gets a calendar of its own, from a date),
**Make default** (the calendar new people get), and the pencil and bin on each holiday to
change or remove it. A holiday on a day that has already begun asks before it changes
anyone's attendance.

### Setting up leave (one casual leave a month)

**Leave setup** has three tabs: **Policies**, **Kinds of leave** (name, code, paid or unpaid,
half-days allowed, colour) and **Balances** (one person's account, where HR can add or take off
days with a reason).

To give **one casual leave each month**, with the days not taken staying for later:

1. **Leave setup** → **Policies** → the policy (the sample's is *Standard leave*) → **Change**.
2. Under **Casual leave**: **Days a year** `12`, **How the days are given** *Month by month,
   on the 1st*. The form says what that means: 1 day on the 1st of each month.
3. **Carry forward, up to**: how many unused days go on into the next leave year (`0`: none).
4. **Save changes**.

What happens then: on the 1st of every month, each person on the policy gets that month's day.
A day not taken stays in the balance for the months after. Someone who joins mid-year starts
from the month they join. Someone who asks for more than has been given so far is told so, and
when more comes. Where a policy already gave this year's days in full, a switch to month by
month starts with the next leave year; a switch back to *All at the start of the leave year*
gives the rest of the year at once.

The other options for each kind of leave in a policy:

| Option | What it does |
|---|---|
| Days a year | The allowance for a whole leave year |
| How the days are given | All at the start of the leave year, or month by month on the 1st |
| Carry forward, up to | Unused days taken into the next leave year. 0: none |
| Longest run | Working days in a row at most. Empty: no limit |
| Notice | How many days ahead it must be asked for |
| May start, days back | For leave asked for afterwards, such as sick leave. 0: not at all |
| After days of service | How long someone must have worked first. 0: from day one |
| Pro-rate for people who join mid-year | For leave given at the start of the year: a joiner gets the months left |
| Allow a negative balance | Whether more may be taken than is left |
| Requests are approved by | The person's manager (or HR), or HR only. For the whole policy |

---

## 6. Admin: Anita (the highest role)

Anita can do everything HR can, plus three things only an Admin can do:

- **Settings:** the company's name, time zone, the month the leave year starts, and defaults.
- **HR and Admin roles:** only an Admin can make someone HR or Admin, or change an HR or Admin
  account. To do it: **Employees** → the person → **Change details** → **Role** → **Save
  changes**. (For HR, those two roles cannot be chosen.)
- **Audit log:** every HR and Admin action, who did it, when, and what changed. It cannot be
  edited. It can be searched, and filtered by part of the HRMS, by who did it, and by dates.

The very first Admin is created by whoever runs the server, once, with `npm run create-admin`. The web app itself only signs people in.

---

## 7. The whole flow on one page

```
Employee                      Manager / HR / Admin                 The HRMS (server)
────────                      ────────────────────                 ─────────────────
Check in  (fingerprint) ────────────────────────────────────────▶  records the time from its own clock
Check out (power, after ½ day) ─────────────────────────────────▶  works out Present / Late / Half day
Forgot to check out? ───────────────────────────────────────────▶  closes the day: "Unresolved"
Ask for a correction ──▶ Waiting ──▶ Approve / Reject ──────────▶  re-checks it, lays it over the day
Request leave ─────────▶ Waiting ──▶ Approve / Reject ──────────▶  holds, then takes, the days
                                     (HR) Correct a day directly ▶  applies it, writes the audit log
```

## 8. Quick answers

- **Can someone check in for another person?** No. Each person checks in from their own
  account, at the server's time.
- **Who approves my request if I am a manager?** The manager above you, or HR.
- **Who approves HR's own request?** Another HR or Admin person.
- **My manager is away. Who can approve?** HR or any Admin can decide anyone's request.
- **I checked in late. Can I fix it?** Ask for a *Late entry explanation*: the day stays late
  but is marked as excused.
- **Can I change a request after sending it?** Cancel it while it waits, and send a new one.
- **I did not take my casual leave this month. Is it lost?** No. Given month by month, a day
  not taken stays for the months after. At the year's end, the policy's carry-forward decides
  how much goes on into the next year.
- **How do I give one casual leave a month?** Leave setup → the policy → Change → Casual
  leave: 12 days a year, *Month by month, on the 1st*. See *Setting up leave* above.
- **How do I add a holiday?** Holiday calendars → Open → Add holiday. See *Adding a holiday*.
- **How do I add a new employee?** Employees → Add employee. See *Adding an employee*.
- **How do I add many people at once?** Employees → Import. See *Adding many people from a
  spreadsheet*.
- **How do I add someone's photo or CV?** Their page → click the photo, or Documents → Upload
  a CV. See *A photo and a CV*.
- **Someone forgot their password.** HR: their page → Reset password. They get a new temporary
  password and choose their own when they sign in.
- **Can I use the HRMS in dark mode?** Yes: My profile → Appearance → Dark.
