# Set up email notifications for a deployment

The app can email people their unread notifications: comments, assigned work, leave and timesheets. It is off until you
give the backend a mail server. In-app notifications work either way.

## 1. Get a mail account

Use a dedicated address such as `nexusops@example.com`, not someone's personal account. With Google Workspace, either:

- **App password.** Turn on 2-Step Verification for the sending account, then create an app password at
  <https://myaccount.google.com/apppasswords>. Use host `smtp.gmail.com`, the full address as the username, and the app
  password without spaces. If the page isn't available, your Workspace administrator has turned app passwords off.
- **SMTP relay.** An administrator sets up the relay service in the Google Admin console (Apps > Google Workspace >
  Gmail > Routing) and allows your server's IP address. Use host `smtp-relay.gmail.com`. Leave the username and password
  empty if the relay doesn't ask for them. This suits larger companies.

Any other SMTP server works too. Google limits how many messages an account can send per day.

## 2. Configure the backend

Set these environment variables, then restart the backend:

| Variable | Value |
|---|---|
| `MAIL_HOST` | For example `smtp.gmail.com`. Empty turns email off. |
| `MAIL_PORT` | `587` (the default) or `465` |
| `MAIL_USERNAME` | The account's address |
| `MAIL_PASSWORD` | The app password. Keep it out of source control. |
| `MAIL_FROM` | The address emails come from. Defaults to the username. |
| `APP_URL` | The URL people open the app at, for example `https://swos.example.com`. Used for links. |

The connection must be encrypted. Only set `MAIL_STARTTLS=false` for a mail server on the same machine.

## 3. Check it

Sign in as an administrator whose login is an email address, open **Administration > Notifications** and choose
**Send test email**. If it fails, the page shows the mail server's answer.

## How it behaves

- An email goes out about a minute after the notification, and only if it's still unread. Everything due for a person is
  sent as one email.
- Only notifications created while email is on are sent; turning it on doesn't send old ones.
- People can turn their own emails off on their Account page. Deactivated users and logins that aren't email addresses
  get none.
- If the mail server can't be reached, sending is retried every 5 minutes for up to 24 hours. An email the server
  refuses is retried for about 2 hours. Failures are in the backend log.
- Emails contain the start of the comment or note, so they carry project details outside the app.

## Weekly company summary

Every Monday at 08:00, server time, the company overview is emailed to people whose role has **Approve** on Company Tracker.
The Leadership role has it. It lists projects at risk, late and blocked work, missed regular jobs, what's due this week and
what was finished last week, up to 10 of each.

- To change the time, set `COMPANY_SUMMARY_CRON` (second, minute, hour, day, month, weekday). The default is
  `0 0 8 * * MON`; `-` turns the summary off.
- If the server or the mail server is down at that time, it goes out once both are back, up to 24 hours later.
- The first one goes out on the first Monday after email is set up.
- Anyone who can open the tracker can choose **Email me this** on the overview to get it straight away.
- Turning off emails on the Account page stops this one too.
