# Set up Google sign-in for a deployment

People can sign in with their company Google account instead of a password. It is off until you give the backend a
Google client ID. Password sign-in keeps working either way.

You need:

- a Google account that can create projects in Google Cloud for your company
- the URL people use to open the app, for example `https://swos.example.com` (it must be HTTPS, except on `localhost`)
- access to the backend's environment variables, and permission to restart it

## 1. Create the client ID in Google

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create or pick a project that belongs to your
   company's organization.
2. Set up the OAuth consent screen (Google Auth Platform): enter the app name and a support email. For the audience,
   choose **Internal**, so only accounts in your Google Workspace can use it. Internal is only offered to Workspace
   organizations.
3. Go to **APIs & Services > Credentials > Create credentials > OAuth client ID** and choose **Web application**.
4. Under **Authorized JavaScript origins**, add the app's URL: scheme and host, plus the port if there is one, with no
   path and no trailing slash.
   - Production: `https://swos.example.com`
   - Local development: both `http://localhost` and `http://localhost:4200`
5. Leave **Authorized redirect URIs** empty. The app doesn't use them.
6. Create it and copy the **client ID** (it ends in `.apps.googleusercontent.com`). The app doesn't need the client
   secret, so don't put it in any configuration.

Use separate client IDs for production and development, so `localhost` is never allowed in production.

## 2. Configure the backend

| Environment variable | Default | Meaning |
|---|---|---|
| `GOOGLE_CLIENT_ID` | empty (Google sign-in off) | The client ID from step 1 |
| `GOOGLE_AUTO_CREATE_USERS` | `false` | `true`: people in the allowed domains get an account on first sign-in |
| `GOOGLE_ALLOWED_DOMAINS` | `sparkflows.io` | Comma-separated Google Workspace domains, used only when auto-create is on |

`gmail.com` does not work as an allowed domain. People with a personal Gmail address need an account or an invitation.

Example for a systemd service (`sudo systemctl edit <service>`, then restart it):

```ini
[Service]
Environment=GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
```

For Docker, pass `-e GOOGLE_CLIENT_ID=...`. In IntelliJ, set it under **Run configuration > Environment variables**.

The frontend needs no setting; it asks the backend for the client ID. On its first start with this version, the backend
adds a `google_sub` column to the `user` table, so its database user must be allowed to alter tables.

## 3. Check the network and proxy

- The backend must reach `https://www.googleapis.com` to fetch the keys that verify sign-ins.
- Browsers must reach `https://accounts.google.com`.
- If your proxy sends a `Content-Security-Policy`, allow `https://accounts.google.com/gsi/client` in `script-src`,
  `https://accounts.google.com/gsi/` in `frame-src` and `connect-src`, and `https://accounts.google.com/gsi/style` in
  `style-src`.
- If it sends `Cross-Origin-Opener-Policy: same-origin`, change that to `same-origin-allow-popups`. Otherwise the Google
  window can't return to the app.
- The server's clock must be correct, or valid sign-ins are refused as expired.

## 4. Verify

1. `curl https://swos.example.com/api/auth/config` should return your client ID.
2. Open the login page in a private window. **Sign in with Google** should appear above the password form.
3. Sign in as someone who already has an account. You should land on their home page.
4. Sign in as someone without an account or invitation. With auto-create off, you should be told to ask an administrator.

## Who can sign in

There is no public sign-up. A Google sign-in is handled in this order:

1. **Existing user:** matched by the linked Google account, or by email the first time. The email in
   Administration > Users must be the same as their Google address.
2. **Pending invitation:** it is accepted, and the person gets the roles chosen in it. They don't need the invitation link
   or a password.
3. **Allowed domain, with auto-create on:** an account without a role is created.
4. **Anyone else** is refused.

A user without a role can sign in but can't open anything until an administrator gives them one in Administration > Users.
Administration > Overview lists active users without a role.

The built-in `admin` login has no email address, so it can only use its password. Change the default password before you
go live, and give at least one person's own account the Administrator role.

## When someone leaves

Deactivate them in Administration > Users, which signs them out everywhere. Suspending only their Google account isn't
enough: a session that is already open lasts up to 12 hours (30 days with "Keep me signed in"), and a password they set in
the app still works.

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| No Google button | `/api/auth/config` returns an empty client ID (variable not set, or backend not restarted), or the browser can't load `accounts.google.com` |
| Google says the origin isn't allowed, or `origin_mismatch` | The URL in the address bar isn't in **Authorized JavaScript origins**. It must match exactly. Changes can take a few minutes or longer to apply |
| Google says access is blocked, or `org_internal` | The consent screen is Internal and the account is outside your organization |
| "Google sign-in failed. Try again." | The token was refused; the backend log gives the reason. Check the client ID and the server's clock |
| "Can't reach Google to check the sign-in" | The backend can't reach `www.googleapis.com`. Check the firewall or outbound proxy |
| "There's no account for ..." | Invite the person, or correct their email in Administration > Users |
| "This user is linked to a different Google account" | The address now belongs to a different Google account, for example after it was recreated. If it's the same person, change their email in Administration > Users to something else, save, change it back and save again; that clears the link |
| "Your account needs a role" | Give them a role in Administration > Users, then they choose **Check again** |

## Turn it off

Remove `GOOGLE_CLIENT_ID` and restart the backend. People who only ever used Google have no password, so set one for them
in Administration > Users.
