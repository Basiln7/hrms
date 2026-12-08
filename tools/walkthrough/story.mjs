/*
 * The walkthrough's script: every scene, in order, with the words that are both spoken and shown.
 * `film.mjs` takes a screenshot for each scene that has `shot`; the others are cards drawn by
 * `compose.mjs`. Keep each narration to about 35 words: a beginner listens and reads at once.
 */

export const TITLE = 'Any Items HRMS: how it works';

/** The four roles, lowest first, as the chapter cards show them. */
export const ROLES = {
  employee: { role: 'Employee', person: 'Arjun Das', job: 'Sales Executive', line: 'Checks in and out, asks for corrections and leave, keeps his profile.' },
  manager: { role: 'Manager', person: 'Fatima Khan', job: 'Sales Manager', line: 'Approves their team’s requests, and follows their team’s days.' },
  hr: { role: 'HR', person: 'Rahul Nair', job: 'HR Executive', line: 'Runs people, schedules, holidays, leave rules and announcements.' },
  admin: { role: 'Admin', person: 'Anita Menon', job: 'Operations Director', line: 'Everything HR does, plus settings, roles and the audit log.' },
};

export const SCENES = [
  { id: 'title', card: 'title', narration: 'Welcome to Any Items HRMS. In a few minutes you will see everything each of the four roles can do, Employee, Manager, HR and Admin, through one week at work.' },
  { id: 'roles', card: 'roles', narration: 'Everyone is an employee for themselves. A Manager also looks after a team. HR runs the system for the whole company. And the Admin, the highest role, can do everything HR can, plus settings and the audit log.' },
  { id: 'story', card: 'story', narration: 'Here is our story. Arjun, a sales executive, has bought an online course, and its exam is on Friday. Let us follow his week, and everyone who touches his requests.' },

  { id: 'ch-employee', card: 'chapter', chapter: 'employee', narration: 'Part one. The employee: Arjun.' },
  { id: 'e-signin', shot: true, chapter: 'employee', when: 'Monday 08:58', title: 'Sign in', narration: 'Monday morning. Arjun signs in with his work email and password. On his first day, HR gave him a temporary password, and he chose his own.' },
  { id: 'e-dial', shot: true, chapter: 'employee', when: 'Monday 09:04', title: 'Check in', narration: 'His dashboard shows today. The fingerprint button means he has not checked in yet. He taps it to check in.' },
  { id: 'e-locked', shot: true, chapter: 'employee', when: 'Monday 09:04', title: 'Checked in', narration: 'Checked in at 9:04, inside the ten minutes of grace, so he is on time. The lock means check-out opens only after half a day, four hours, is worked.' },
  { id: 'e-dashboard', shot: true, chapter: 'employee', when: 'Monday 09:05', title: 'His dashboard', narration: 'Further down, the dashboard keeps the rest in view: his month so far, counted day by day, and the company’s announcements, the newest first.' },
  { id: 'e-dashboard-more', shot: true, chapter: 'employee', when: 'Monday 09:05', title: 'Recent days and holidays', narration: 'Below them, his last few days with their times, and the next holidays on his calendar. His leave balances come last.' },
  { id: 'e-profile', shot: true, chapter: 'employee', when: 'Monday 09:06', title: 'My profile', narration: 'Under My profile he sees his details, kept by HR, and the work schedule he is judged by. He keeps his own phone number up to date, and can change his password here.' },
  { id: 'e-theme', shot: true, chapter: 'employee', when: 'Monday 09:06', title: 'Light or dark', narration: 'Under Appearance he can pick Light, Dark, or the same as his device. The choice is remembered on this computer. He tries Dark, then goes back to Light.' },
  { id: 'e-checkout', shot: true, chapter: 'employee', when: 'Monday 18:12', title: 'Check out', narration: 'At 6:12 in the evening the lock has become a power button, and he taps it to check out. The time always comes from the server, never from his phone or computer.' },
  { id: 'e-late', shot: true, chapter: 'employee', when: 'Tuesday 09:20', title: 'A late day', narration: 'Tuesday. He checks in at 9:20, after the grace time, so the day is marked late. In the evening he leaves for his course class, and forgets to check out.' },
  { id: 'e-fix', shot: true, chapter: 'employee', when: 'Wednesday 09:02', title: 'A day to fix', narration: 'Wednesday morning. He checks in as usual. On his attendance calendar, Tuesday reads Unresolved: checked in, but never checked out. He opens the day.' },
  { id: 'e-correction', shot: true, chapter: 'employee', when: 'Wednesday 09:05', title: 'Ask for a correction', narration: 'He asks for a correction, also called regularisation: a missing check-out, at 6:05 in the evening, with a reason. Corrections can go up to seven days back.' },
  { id: 'e-waiting', shot: true, chapter: 'employee', when: 'Wednesday 09:06', title: 'Waiting', narration: 'The request now waits for his manager, Fatima. He follows it under Correction requests, below his calendar, and can cancel it while it waits.' },
  { id: 'e-leave', shot: true, chapter: 'employee', when: 'Wednesday 09:08', title: 'Request leave', narration: 'Next, the exam. On the Leave page he requests one day of casual leave for Friday, and says why.' },
  { id: 'e-held', shot: true, chapter: 'employee', when: 'Wednesday 09:09', title: 'Waiting for approval', narration: 'His casual leave now shows eleven days available, and one waiting for approval. The day is taken once approved, and given back if it is rejected.' },

  { id: 'ch-manager', card: 'chapter', chapter: 'manager', narration: 'Part two. The manager: Fatima.' },
  { id: 'm-dashboard', shot: true, chapter: 'manager', when: 'Wednesday 10:30', title: 'Requests waiting', narration: 'Fatima is Arjun’s manager. The number beside Approvals counts the requests waiting for her, from everyone in her team. Arjun’s two are among them.' },
  { id: 'm-correction', shot: true, chapter: 'manager', when: 'Wednesday 10:31', title: 'Decide a correction', narration: 'For the correction she sees Tuesday as it is, and as it would read afterwards. She approves it. A rejection needs a reason, which Arjun would see.' },
  { id: 'm-leave', shot: true, chapter: 'manager', when: 'Wednesday 10:32', title: 'Decide leave', narration: 'Then the Leave tab: Arjun’s request, with his balance before and after. She approves it too. Managers decide for their own team only, and never their own requests.' },
  { id: 'm-team', shot: true, chapter: 'manager', when: 'Wednesday 10:33', title: 'My team', narration: 'Under My team she sees everyone who reports to her, with their department and schedule. She opens Arjun.' },
  { id: 'm-person', shot: true, chapter: 'manager', when: 'Wednesday 10:34', title: 'One of her team', narration: 'Arjun’s page shows his details, his work schedule and its rules, and his leave. Attendance calendar opens his month.' },
  { id: 'm-month', shot: true, chapter: 'manager', when: 'Wednesday 10:34', title: 'His month', narration: 'His month, as Fatima sees it: Tuesday now counts as present, and Friday is leave. Any day opens with its full story: times, requests and who changed what.' },
  { id: 'm-overview', shot: true, chapter: 'manager', when: 'Wednesday 10:35', title: 'Team overview', narration: 'Team overview shows her team’s day at a glance: who is in, late, on leave, or not in yet. Clicking a number lists the people behind it.' },
  { id: 'm-records', shot: true, chapter: 'manager', when: 'Wednesday 10:36', title: 'Attendance records', narration: 'Attendance records lists every day of her team, filtered by dates, person, or how the day reads, and downloads as a CSV file. Her Reports cover her team the same way.' },

  { id: 'ch-hr', card: 'chapter', chapter: 'hr', narration: 'Part three. HR: Rahul.' },
  { id: 'h-employees', shot: true, chapter: 'hr', when: 'Wednesday 11:00', title: 'Employees', narration: 'Rahul works in HR. Under Employees he sees everyone in the company, searches and filters them, and keeps the departments. A new salesperson starts today, so he clicks Add employee.' },
  { id: 'h-employee-add', shot: true, chapter: 'hr', when: 'Wednesday 11:01', title: 'Add an employee', narration: 'He gives the name, work email and designation, then the role, department and manager: Nikhil will report to Fatima. And the work schedule, from today.' },
  { id: 'h-employee-added', shot: true, chapter: 'hr', when: 'Wednesday 11:01', title: 'A temporary password', narration: 'Nikhil is added, with an employee code and a temporary password, shown only this once. Rahul copies it and gives it to Nikhil. We have hidden it here.' },
  { id: 'h-person', shot: true, chapter: 'hr', when: 'Wednesday 11:02', title: 'A person’s page', narration: 'Nikhil’s page is where HR changes his details, resets a lost password, or deactivates someone who leaves. It also holds his schedule, holiday calendar and leave policy.' },
  { id: 'h-first-signin', shot: true, chapter: 'hr', when: 'Wednesday 11:03', title: 'First sign-in', narration: 'Nikhil signs in with the temporary password. Before anything else, he must choose his own. Then his dashboard opens, ready for his first check-in.' },
  { id: 'h-schedules', shot: true, chapter: 'hr', when: 'Wednesday 11:04', title: 'Schedules', narration: 'Under Schedules Rahul keeps the working hours. Each schedule can be opened, given to people from a date, copied, or archived.' },
  { id: 'h-schedule-edit', shot: true, chapter: 'hr', when: 'Wednesday 11:04', title: 'A schedule’s rules', narration: 'General 9 to 6 holds its rules: start and end, the half and full day, breaks, the late grace, when check-in opens, and how far back corrections may go. Beside them, the same in plain words.' },
  { id: 'h-holidays', shot: true, chapter: 'hr', when: 'Wednesday 11:05', title: 'Holiday calendars', narration: 'Under Holiday calendars, Rahul keeps the company’s holidays. Each office can have a calendar of its own, which he gives to the people who work there.' },
  { id: 'h-holiday-add', shot: true, chapter: 'hr', when: 'Wednesday 11:06', title: 'Add a holiday', narration: 'To add one, he opens the calendar, clicks Add holiday, and gives the date, the kind of day and a name. Public and company holidays are days off. An optional holiday stays a working day, taken with leave.' },
  { id: 'h-holiday-added', shot: true, chapter: 'hr', when: 'Wednesday 11:06', title: 'On everyone’s calendar', narration: 'Saved, the year-end day off is on the calendar of everyone given it, and leave over that date does not count it. Copy these to next year brings the whole list forward.' },
  { id: 'h-leave', shot: true, chapter: 'hr', when: 'Wednesday 11:07', title: 'Leave setup', narration: 'Leave setup holds the kinds of leave and the policies. In Standard leave, casual leave is twelve days a year, given month by month: one day on the first of each month.' },
  { id: 'h-leave-monthly', shot: true, chapter: 'hr', when: 'Wednesday 11:08', title: 'One casual leave a month', narration: 'To set it, he clicks Change. For casual leave: twelve days a year, given Month by month. A day not taken is not lost. It stays for the months after, so an unused January day can be taken in March.' },
  { id: 'h-leave-options', shot: true, chapter: 'hr', when: 'Wednesday 11:08', title: 'The other options', narration: 'The other rules sit beside it: how many unused days carry into next year, the longest run in a row, notice, how far back it may start, and days of service first. He lets three casual days carry over.' },
  { id: 'h-leave-saved', shot: true, chapter: 'hr', when: 'Wednesday 11:09', title: 'Saved', narration: 'Saved. The policy now reads one day a month, with up to three days carried into next year. Who approves is set here too: the manager, or HR only.' },
  { id: 'h-adjust', shot: true, chapter: 'hr', when: 'Wednesday 11:10', title: 'Adjust a balance', narration: 'Under Balances he can look up anyone’s leave, and adjust it with a reason. Arjun worked the Sunday stock count, so Rahul adds one day of earned leave.' },
  { id: 'h-direct', shot: true, chapter: 'hr', when: 'Wednesday 11:11', title: 'Correct a day directly', narration: 'HR can also correct a day directly, without a request. A day of Nisha’s from more than a week ago reads Unresolved, too far back for her to ask. She told HR when she left, so Rahul sets the check-out, with a reason.' },
  { id: 'h-announce', shot: true, chapter: 'hr', when: 'Wednesday 11:12', title: 'Post an announcement', narration: 'Then an announcement for the Sales team: a title and the text, marked Important and pinned to the top, for chosen departments, Sales. Post now shows it at once.' },
  { id: 'h-announce-posted', shot: true, chapter: 'hr', when: 'Wednesday 11:12', title: 'Posted', narration: 'It is posted for Sales. Rahul can change, unpin or delete it later. And like an Admin, HR can decide anyone’s request, not just one team’s.' },
  { id: 'h-reports', shot: true, chapter: 'hr', when: 'Wednesday 11:13', title: 'Reports', narration: 'Reports cover the whole company, and download as CSV files for payroll or review.' },

  { id: 'ch-admin', card: 'chapter', chapter: 'admin', narration: 'Part four. The Admin: Anita.' },
  { id: 'a-settings', shot: true, chapter: 'admin', when: 'Wednesday 11:30', title: 'Settings', narration: 'Anita is the Admin, the highest role. She can do everything HR can, plus the company settings: its name, the time zone, the first day of the week, and the month the leave year starts.' },
  { id: 'a-role', shot: true, chapter: 'admin', when: 'Wednesday 11:31', title: 'Give the HR role', narration: 'Only an Admin gives the HR and Admin roles. Joseph, the accountant, will help with payroll, so Anita opens his page, clicks Change details, and makes him HR.' },
  { id: 'a-audit', shot: true, chapter: 'admin', when: 'Wednesday 11:32', title: 'Audit log', narration: 'And only an Admin reads the audit log: every HR and admin action, who did it, and when. Filtered to Fatima, here are her approvals, today’s two for Arjun at the top.' },

  { id: 'ch-back', card: 'chapter', chapter: 'employee', back: true, narration: 'And back to Arjun.' },
  { id: 'r-done', shot: true, chapter: 'employee', when: 'Wednesday 12:00', title: 'All settled', narration: 'Tuesday now counts as present, laid over what he punched, and Friday is approved leave.' },
  { id: 'r-leave', shot: true, chapter: 'employee', when: 'Wednesday 12:01', title: 'A day each month', narration: 'His leave account shows a day of casual leave added on the first of every month. The days he did not take are still his: eleven are left after Friday. And the earned day from Rahul is there too.' },
  { id: 'r-holidays', shot: true, chapter: 'employee', when: 'Wednesday 12:02', title: 'Holidays', narration: 'The year-end day off that Rahul added is already on his list of holidays.' },
  { id: 'r-announcement', shot: true, chapter: 'employee', when: 'Wednesday 12:03', title: 'News for Sales', narration: 'And the bell counts the announcements he has not read. Rahul’s note for Sales is at the top, marked important and pinned. Opening it marks it read. Good luck with the exam, Arjun.' },

  { id: 'summary', card: 'summary', narration: 'To sum up. Employees check in and ask. Managers approve and follow their team. HR runs people, schedules, holidays, leave and announcements, and can decide anything. And the Admin holds the settings, the roles and the audit log.' },
];
