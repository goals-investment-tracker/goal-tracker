# Setup guide: Goal Fund Tracker

About 45 minutes in total, all free. Do the parts in order. Button names on Google and GitHub screens change from time to time, so if a label differs slightly, pick the closest match.

Before you start: unzip **goal-tracker.zip** on your laptop. You will get a folder called **goal-tracker** with files such as index.html, config.js and folders js and icons.

---

## Part A. Firebase (sign-in and data sync)

### A1. Create the project
1. Open **https://console.firebase.google.com** and sign in with your Google account.
2. Click **Create a project** (or **Get started with a Firebase project**).
3. Project name: **goal-fund-tracker**. Tick the terms box if asked. Click **Continue**.
4. If asked about Gemini or AI assistance, you can leave it off. Click **Continue**.
5. **Google Analytics**: switch it **off**. Click **Create project**.
6. Wait for "Your Firebase project is ready". Click **Continue**.

You should see: the project home page with "goal-fund-tracker" at the top left.

### A2. Turn on sign-in
1. Left menu: **Build** (or **Security**) > **Authentication**. Click **Get started**.
2. Tab **Sign-in method**. Click **Email/Password**. Switch on the first toggle (**Email/Password**). Leave "Email link" off. Click **Save**.
3. Click **Add new provider** > **Google**. Switch on **Enable**. Under "Support email for project", pick your Gmail. Click **Save**.

You should see: Email/Password and Google both marked **Enabled**.

### A3. Create the database in Mumbai
1. Left menu: **Build** (or **Databases & Storage**) > **Firestore Database**. Click **Create database**.
2. If asked for an edition, choose **Standard**. Keep Database ID as **(default)**.
3. Location: **asia-south1 (Mumbai)**. This cannot be changed later. Click **Next**.
4. Choose **Start in production mode**. Click **Create** (or **Enable**).

You should see: an empty database with tabs Data, Rules, Indexes.

### A4. Paste the security rules
1. Click the **Rules** tab.
2. Select all the text in the editor and delete it.
3. Open **firestore.rules** from the goal-tracker folder in Notepad (Windows) or TextEdit (Mac). Copy everything. Paste it into the editor.
4. Click **Publish**.

You should see: "Rules published" and the text starting with `rules_version = '2';`.

### A5. Register the web app
1. Click the **gear icon** next to "Project Overview" (top left) > **Project settings**.
2. Scroll to **Your apps**. Click the **web icon** `</>`.
3. App nickname: **goal-tracker**. Leave "Firebase Hosting" **unticked**. Click **Register app**.
4. You will see a code box containing `const firebaseConfig = { apiKey: "...", authDomain: "...", ... }`. Keep this page open.

### A6. Put the config into the app
1. Open **config.js** from the goal-tracker folder in Notepad or TextEdit.
2. Replace each `PASTE_...` value with the matching value from the Firebase page: apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId. Keep the quotes and commas.
3. Save the file.

You should see in config.js something like `apiKey: "AIzaSy..."` with no word PASTE left. These values are public by design; your data is protected by sign-in and the rules.

---

## Part B. GitHub Pages (free hosting)

### B1. Account
1. Open **https://github.com** > **Sign up**. Use your email, a strong password, and a username (for example **shobhit-goals**). Your site address will contain this username.
2. Verify your email with the code GitHub sends.

### B2. Repository
1. Top right **+** > **New repository**.
2. Repository name: **goal-tracker**. Choose **Public** (free GitHub Pages needs a public repository; your financial data is not stored here, only the app code). Leave the other boxes unticked.
3. Click **Create repository**.

### B3. Upload the files
1. On the new repository page, click the link **uploading an existing file** (or **Add file** > **Upload files**).
2. Open the goal-tracker folder on your laptop, select **everything inside it** (not the folder itself), and drag it onto the GitHub page. Folders js and icons must come along.
3. Wait until every file shows in the list. Click **Commit changes**.

You should see: index.html, config.js, js, icons and the other files at the top level of the repository.

### B4. Turn on GitHub Pages
1. In the repository, click **Settings** (top menu) > **Pages** (left menu).
2. Under "Build and deployment", Source: **Deploy from a branch**. Branch: **main**, folder **/ (root)**. Click **Save**.
3. Wait 1 to 2 minutes and refresh the page.

You should see: "Your site is live at **https://<username>.github.io/goal-tracker/**". Note this address.

---

## Part C. Allow your site address in Firebase
1. Firebase console > **Authentication** > **Settings** tab > **Authorized domains**.
2. Click **Add domain**. Type **<username>.github.io** (no https, no /goal-tracker). Click **Add**.

You should see: your github.io domain in the list beside localhost and the firebaseapp.com entries.

---

## Part D. Create your account and start using the app
1. Open **https://<username>.github.io/goal-tracker/** on your laptop.
2. Click **Create an account**. Enter your email and a password of at least 8 characters. Click **Create account**.
   Use one sign-in method only. Email and password is the most reliable on phones. If you prefer Google, use **Continue with Google** every time instead and never create a password.
3. You should see "Set up your goals". Click **Load my 8 goals**. Only the goals are loaded, with no funds.
4. Open a goal > **Add SIP or lump sum** > choose **Monthly SIP** or **Lump sum**. Search your fund (at least 3 letters), pick it from the list, enter amount, SIP day, start date and step-up. Click **Add SIP**.
5. Repeat for all your funds and lump sums. Click **Refresh** at the top to load the latest NAVs.
6. Optional check: open **https://<username>.github.io/goal-tracker/test.html**. You should see "22 of 22 passed".

---

## Part E. Lock the app to your account (turn off new sign-ups)
Anyone who finds your address could create their own empty account. They can never see your data, but this step makes sure nobody else can store anything either.

1. Firebase console > **Authentication** > **Users** tab. Find your email and copy the **User UID** (a long code). The UID is an ID, not a password.
2. Open **firestore-rules-locked.txt** from the goal-tracker folder. Replace **PASTE_YOUR_UID** with your UID (keep the quotes).
3. Firestore Database > **Rules** tab. Delete everything, paste the new text, click **Publish**.
4. Reload the app. It should still show your goals. If it shows "Permission denied", the UID was pasted wrongly: check it and publish again.
5. Optional extra: Authentication > **Settings** > **User actions**. If you see **Enable create (sign-up)**, untick it and click **Save**. If this option is missing or asks you to upgrade or add billing, skip it: step 3 already protects you.

---

## Part F. Install on your phone
1. **Android (Chrome)**: open the site address > menu (three dots) > **Install app** or **Add to Home screen** > **Install**.
2. **iPhone (Safari)**: open the site address > **Share** button > **Add to Home Screen** > **Add**.
3. Open the app from the home screen and sign in with the same email and password.

You should see: the same goals and funds as on the laptop. A change on one device appears on the other within seconds.

---

## Part G. Updating the app later
1. Repository on GitHub > **Add file** > **Upload files** > drag the changed files (keep the same folder structure) > **Commit changes**.
2. Wait 1 to 2 minutes. Reload the app on the laptop. On the phone, close the app fully and reopen it.

## Part H. Optional purchase: your own domain
A custom domain costs about ₹700 to ₹1,500 a year from any registrar. Set it in GitHub repository > Settings > Pages > Custom domain, follow GitHub's DNS instructions, then add the domain in Firebase > Authentication > Settings > Authorized domains.

---

## Safety checklist
- Turn on two-step verification for your Google account and your GitHub account.
- Data page > **Export JSON** once a month. Keep the file somewhere safe. **Import JSON** restores it.
- Never share your password. The Firebase config values are public by design; the security rules protect the data.
- Optional: Google Cloud Console > APIs & Services > Credentials > your Browser key > Application restrictions > Websites > add `https://<username>.github.io/*` and your firebaseapp.com address. Do this only after everything works.

## If something goes wrong
| What you see | What to do |
|---|---|
| Yellow "Local test mode" banner on your live site | config.js still has PASTE values, or the old file was uploaded. Fix config.js and upload it again. |
| "This site address is not yet allowed in Firebase" | Do Part C. Check the spelling of <username>.github.io. |
| "Permission denied" banner | Rules not published (Part A4), or wrong UID in the locked rules (Part E). |
| GitHub page shows 404 | Wait 2 minutes. Check that index.html sits at the top level of the repository, not inside a folder. |
| A fund shows "NAV error" | mfapi.in was slow. Tap Refresh again later. Previous NAVs stay in use. |
| Google sign-in window closes on iPhone home-screen app | Use email and password on the phone. |

Projections are estimates, not guaranteed. Not advice from a SEBI-registered investment adviser.
