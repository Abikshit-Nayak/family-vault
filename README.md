# Family Vault

A private website where a family keeps digital copies of important documents. This repository holds only the website's code. The documents, names and email addresses are never stored here.

- **Website:** these files, served by GitHub Pages.
- **Server:** `server/Code.gs`, which runs in Google Apps Script in the vault account. It checks who is signed in on every request.
- **Documents:** a private "Family Vault" folder in the vault account's Google Drive, with one folder per person.
- **Details:** a private Google Sheet in that folder, with people, documents, members and an activity log.

## Set up

Do every Google step in a browser profile that is signed in only to the vault account.

1. At script.google.com, make a new project, replace its contents with `server/Code.gs`, choose `setup` and press Run once.
2. At console.cloud.google.com, make a project, set up the consent screen (External, basic sign-in permissions only) and publish it. Create an OAuth client of type Web application, with the website's address (without a path) as the authorised JavaScript origin.
3. In Apps Script, under Project Settings, add a script property named `CLIENT_ID` with that client ID.
4. Deploy as a web app: Execute as **Me**, Who has access **Anyone**. The script itself refuses everyone who is not a signed-in member.
5. Put the client ID and the address ending in `/exec` in `config.js`. Neither is a secret.

If `Code.gs` changes, use Deploy, Manage deployments, Edit, **New version**. A new deployment would change the address.

## Look after the vault

- **Backup:** every 3 months, sign in to the vault account, open Google Drive, right-click the "Family Vault" folder and choose Download. Keep that copy on a USB drive in a safe place. The files open without this website.
- **Keep the vault account alive.** Google may delete a personal account, and everything in it, after 2 years without use. Do not assume that family members using the website counts as activity. Signing in for the backup keeps it active.
- **Do not get locked out.** Turn on 2-Step Verification, save the backup codes on paper, and keep the recovery email and phone number current. Google's Inactive Account Manager can let a trusted person get the files.
- **Space:** the vault account has 15 GB free, shared with its Gmail and Photos.
- **Locks:** a lock hides documents from other family members, not from the vault account. If a member is removed, their locked book stays locked.
- **Privacy:** the files are private to the vault account but not separately encrypted. Anyone who can sign in to that account can read them.
- **These are copies.** They do not replace the original papers or government-issued DigiLocker documents.

## Updating the website

Browsers keep a copy of the files for a while. After changing any `.js` or `.css` file, raise the `?v=` number on all four links in `index.html`, so that everyone gets matching new files.
