# Family Vault

A private website where a family keeps digital copies of important documents. Family members sign in with Google and see the vault only if the owner has invited their Gmail address.

This repository holds only code. No documents, names or ID numbers belong here.

| Part | Where it lives |
|---|---|
| Website | GitHub Pages |
| Server | Google Apps Script, in the vault account |
| Documents | "Family Vault" folder in the vault account's Google Drive |
| Details | "Family Vault index" Google Sheet in that folder |

## Setting it up

Use a separate Chrome profile signed in only to the vault account for every Google step.

1. **GitHub:** create a public repository called `family-vault`, add these files, and turn on GitHub Pages from the main branch.
2. **Apps Script:** at script.google.com make a project called "Family Vault", paste in `server/Code.gs`, choose `setup` and press Run once. Google warns that the app is not verified. This is expected for your own script: Advanced, then continue.
3. **Google sign-in:** at console.cloud.google.com create a project, set the consent screen to External with only `openid`, `email` and `profile`, and publish it to production. Create an OAuth client of type Web application with `https://USERNAME.github.io` as the authorised JavaScript origin, with no path.
4. **Connect:** in Apps Script, Project Settings, add a script property `CLIENT_ID`. Then Deploy, New deployment, Web app, Execute as **Me**, Who has access **Anyone**. The server still refuses everyone who is not an invited member.
5. Put the client ID and the `/exec` address in `config.js`. Neither is a secret.
6. Sign in on the website with the vault account, open Family access and add the family's Gmail addresses.

If `server/Code.gs` ever changes: Deploy, Manage deployments, Edit, **New version**. A new deployment would change the address.

## Looking after it

- **Backup:** every few months, open Google Drive in the vault account, right-click the "Family Vault" folder and choose Download. Keep that copy on a USB drive in a safe place. The files open without this website.
- **Keep the vault account alive.** Google may delete a personal account, and everything in it, after 2 years without use. This account is used only for the vault, so do not assume that family members using the website counts as activity. Set a repeating reminder every 3 months to sign in to the vault account itself, open its Google Drive, and make the backup above.
- **Do not get locked out.** Turn on 2-Step Verification and save the backup codes on paper. Use your personal email and phone number for recovery. Set up Google's Inactive Account Manager so that a trusted person can get the files.
- **Space:** the vault account has 15 GB free, shared with its Gmail and Photos.
- **Privacy:** the files are private to the account but not separately encrypted. Anyone who gets into the owner's Google account can read them.
- **These are copies.** They do not replace the original papers or government-issued DigiLocker documents.
