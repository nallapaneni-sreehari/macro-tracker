# MacroTracker: deployment and release guide

How to ship a new version: commit both repos, deploy the server (API + web app), then build, check and publish the signed Android APK.

All commands are **PowerShell on the Windows dev machine**, run from the repo root `C:\Users\Sree\macro-tracker` unless a step says otherwise.

---

## 1. What gets deployed where

| Piece | Built from | Where it runs | How it ships |
|---|---|---|---|
| **API server** (`server.js`, `seed-data.js`) | `macros-tracker-server/` (git submodule, own repo) | Docker container `macro-tracker-api` on the VM, port 2727 | `deploy.ps1` → Docker Hub → `docker compose` on the VM |
| **Web app** (`/web-app/`) | Angular build into `www-web/` | Inside the same Docker image (`COPY www-web/ ./www/`) | Same `deploy.ps1` run |
| **Android app** | Angular build into `www/`, packaged by Capacitor | Users' phones | Signed `app-release.apk` → GitHub release |

- Public address: `https://macrostracker.iamsreehari.in`. nginx on the VM forwards it to `localhost:2727` (config kept in `macros-tracker-server/macros-tracker.nginx.conf`; `deploy.ps1` does **not** change nginx).
- The VM's `docker-compose.yml` runs the image `r151149/macro-tracker:latest` with `pull_policy: always`, and reads the server `.env`.

### Order matters: server first, then the APK

New app versions call endpoints that only the new server has (for example `GET /api/logs`, `DELETE /api/storage/:userId`, `GET /api/storage/:userId?values=1`). Older apps keep working with a newer server. So:

1. Deploy the server.
2. Check it (section 6).
3. Only then build and publish the APK.

---

## 2. One-time setup (already done on this machine; for a new machine)

### 2.1 Tools

| Tool | Version | Location on this machine | Check |
|---|---|---|---|
| Node.js + npm | Node 22 (Docker image uses `node:22-alpine`) | default install | `node -v`, `npm -v` |
| Docker Desktop | with buildx (builds `linux/arm64`) | default install | `docker buildx ls` lists `linux/arm64` |
| OpenSSH client | built into Windows | `ssh`, `scp` | `ssh -V` |
| GitHub CLI | any recent | default install | `gh auth status` |
| JDK **21** (Capacitor 8 needs 21) | 21.0.13 | `E:\Softwares Installation Folder\Java\jdk-21.0.13.1+2` | `& "<jdk>\bin\java.exe" -version` |
| Android SDK | platform 36, build-tools 35.0.0, platform-tools | `E:\Softwares Installation Folder\Android\Sdk` | folder exists |
| Gradle cache | | `E:\Softwares Installation Folder\Android\gradle-home` | |

> The C: drive is nearly full: install tools, SDKs and caches on **E:** only.

### 2.2 Deploy settings (Windows user environment variables)

`deploy.ps1` reads these. Set once, then open a **new** terminal:

```powershell
setx DEPLOY_DOCKER_IMAGE "r151149/macro-tracker"
setx DEPLOY_SERVER "<user>@<vm-host>"
setx DEPLOY_COMPOSE_FILE "<full path of docker-compose.yml on the VM>"
# Optional (defaults shown):
# setx DEPLOY_SSH_KEY "%USERPROFILE%\.ssh\id_ed25519_deploy"
# setx DEPLOY_PLATFORM "linux/arm64"
```

All three are already set on this machine: check with `echo $env:DEPLOY_SERVER` (and the other names). `DEPLOY_PLATFORM` must match the VM's CPU (`linux/arm64` today). A wrong value makes the container fail to start with `exec format error`.

### 2.3 Access

```powershell
docker login                                    # Docker Hub account that owns r151149/macro-tracker
ssh -i "$env:USERPROFILE\.ssh\id_ed25519_deploy" $env:DEPLOY_SERVER "echo ok"   # must print ok without a password prompt
gh auth login                                   # for creating GitHub releases
```

### 2.4 Server secrets: `macros-tracker-server/.env`

Git-ignored. `deploy.ps1` copies it to the VM on every deploy (`chmod 600`), so **edit it locally**, never on the VM. Variables the server reads:

| Variable | What it is |
|---|---|
| `MONGO_URI` | MongoDB connection string |
| `DB_NAME` | Optional. Database name, defaults to `macro_tracker`. Only set it for test servers. |
| `PORT` | Port inside the container. Must stay `2727` (compose maps `2727:2727`, nginx forwards to 2727). |
| `JWT_SECRET` | Signs login tokens. Changing it logs every user out. |
| `OPENAI_API_KEY` | Milo chat, recipe parsing, food photo scan |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Sends the sign-in code emails |
| `DEMO_EMAIL`, `DEMO_OTP` | Fixed code for the demo / store-review account |
| `DNS_SERVERS` | Optional DNS servers used to resolve MongoDB |
| `SEED_API_KEY` | Unlocks `POST /api/admin/seed-sample-data`. Leave it out to switch that endpoint off. |

`REDIS_URL` and `AUTH_TOKEN_TTL` are present in `.env` but not read by the server.

### 2.5 Android signing

- Keystore file: `macro-tracker-keystore` at the repo root.
- Passwords: `android/keystore.properties` (git-ignored, **never commit**):

  ```properties
  storeFile=../../macro-tracker-keystore
  storePassword=...
  keyAlias=...
  keyPassword=...
  ```

- Every release must be signed with this same keystore. If it's lost, existing users can't update: they'd have to uninstall first. Keep a backup outside the repo.

---

## 3. Pre-flight

```powershell
cd C:\Users\Sree\macro-tracker
git status                                   # app repo: know what you're shipping
git -C macros-tracker-server status          # server repo
git branch --show-current                    # release from the branch you intend (normally main after the PR merge)
```

Build both apps once to catch errors before anything leaves the machine:

```powershell
npm ci                                       # only if package-lock.json changed
npm run build                                # web build → www-web/   (must end with "Build at: ...")
npm run build:android                        # Android build → www/
cd macros-tracker-server; npm ci; node --check server.js; node --check seed-data.js; cd ..
```

The only expected warnings are the `scan-food.page.scss` size budget and the `localforage` CommonJS note.

---

## 4. Version and release notes

1. **Android version**: edit `android/app/build.gradle`, inside `defaultConfig`:

   ```groovy
   versionCode 4        // +1 on EVERY APK you publish; Android refuses to update to an equal or lower code
   versionName "1.3"    // what users see
   ```

2. **Release notes**: copy the previous file and write the new one: `releases/v1.3.0.md` (same style as `releases/v1.2.0.md`).

---

## 5. Commit and push (server repo first)

The server is a git submodule: the app repo stores a pointer to a server commit. Push the server first, or the app repo would point at a commit GitHub doesn't have.

```powershell
# 5.1 Server repo
cd C:\Users\Sree\macro-tracker\macros-tracker-server
git add -A
git status                                   # .env must NOT be listed (it is git-ignored)
git commit -m "feat: ..."
git push

# 5.2 App repo (includes the new submodule pointer)
cd C:\Users\Sree\macro-tracker
git add -A
git status                                   # android/keystore.properties must NOT be listed
git commit -m "feat: ..."
git push
```

---

## 6. Deploy the server (API + web app)

### 6.1 Start Docker

Docker Desktop must be running:

```powershell
docker desktop start      # if the Docker Desktop window was closed
docker info               # must answer without an error
```

### 6.2 Build the web app

```powershell
cd C:\Users\Sree\macro-tracker
npm run build             # production build → www-web/  (this is what goes into the image)
```

> `npm run build` writes **`www-web`** (website). `npm run build:android` writes **`www`** (APK). They are different folders; the Docker image copies `www-web`.

### 6.3 Run the deploy script

```powershell
.\deploy.ps1 -SkipBuild
```

`-SkipBuild` uses the `www-web/` you just built. Without it, the script runs `npm run build` itself first. What the script does:

| Step | What happens | Typical time |
|---|---|---|
| 1/4 | Skips the Angular build (`-SkipBuild`) | |
| 2/4 | `docker build --no-cache --platform linux/arm64 -t r151149/macro-tracker:latest -f macros-tracker-server/Dockerfile .`: installs server packages with `npm ci --omit=dev`, copies `server.js`, `seed-data.js`, `views/`, `templates/`, `www-web/` | 1–3 min |
| 3/4 | `docker push r151149/macro-tracker:latest` | 0.5–2 min |
| 4/4 | `scp` `docker-compose.yml` and `.env` to the VM, moves them next to the compose file (`.env` gets `chmod 600`), `docker pull`, then `docker compose up -d --force-recreate api` | ~30 s |

It ends with `Deployed successfully! Image: r151149/macro-tracker:latest`. Only the `api` container restarts; the `mongo` container and its data are untouched.

> **About `-Tag`:** `deploy.ps1 -Tag v1.3` builds and pushes `:v1.3`, but the VM's compose file always runs `:latest`, so a non-`latest` tag is **not** what goes live. Deploy with the default tag. To keep a rollback point, also push a version tag (step 6.6).

> **New server files:** the Dockerfile copies files one by one. If you add a new `.js` file to the server, add a `COPY macros-tracker-server/<file> ./` line to `macros-tracker-server/Dockerfile`, or the container crashes on start with `Cannot find module`.

### 6.4 Check the deploy

```powershell
$api = "https://macrostracker.iamsreehari.in/api"
curl.exe -s "$api/health"                                  # {"status":"ok","timestamp":"..."}
curl.exe -s -o NUL -w "%{http_code}`n" "$api/logs"         # 401 = new code is live (404 = old image still running)
curl.exe -s -o NUL -w "%{http_code}`n" https://macrostracker.iamsreehari.in/web-app/   # 200
```

Then open `https://macrostracker.iamsreehari.in/web-app/`, sign in, and open Today, History and Trends.

Server logs (last 100 lines, then follow live; Ctrl+C to stop):

```powershell
ssh -i "$env:USERPROFILE\.ssh\id_ed25519_deploy" $env:DEPLOY_SERVER "sudo docker logs --tail 100 -f macro-tracker-api"
```

A healthy start prints `Server running on port 2727`.

### 6.5 Optional: seed sample data for a test account

Needs `SEED_API_KEY` in the deployed `.env`:

```powershell
curl.exe -X POST "https://macrostracker.iamsreehari.in/api/admin/seed-sample-data" `
  -H "Content-Type: application/json" `
  -H "X-Seed-Key: <SEED_API_KEY>" `
  -d '{\"email\": \"test@example.com\", \"days\": 30}'
```

### 6.6 Optional: keep a rollback image

```powershell
docker tag r151149/macro-tracker:latest r151149/macro-tracker:v1.3.0
docker push r151149/macro-tracker:v1.3.0
```

**Rollback** to an earlier version tag:

```powershell
docker pull r151149/macro-tracker:v1.2.0
docker tag r151149/macro-tracker:v1.2.0 r151149/macro-tracker:latest
docker push r151149/macro-tracker:latest
ssh -i "$env:USERPROFILE\.ssh\id_ed25519_deploy" $env:DEPLOY_SERVER "sudo docker compose -f '$env:DEPLOY_COMPOSE_FILE' up -d --force-recreate api"
```

---

## 7. Build the signed release APK

### 7.1 Build the app for Android

```powershell
cd C:\Users\Sree\macro-tracker
npm run build:android          # → www/  (NOT npm run build: that writes www-web and the APK would ship the old UI)
npx cap sync android           # copies www/ and plugins into android/
```

### 7.2 Gradle release build

Use the same terminal; the variables last until it closes:

```powershell
$env:JAVA_HOME        = 'E:\Softwares Installation Folder\Java\jdk-21.0.13.1+2'
$env:ANDROID_HOME     = 'E:\Softwares Installation Folder\Android\Sdk'
$env:GRADLE_USER_HOME = 'E:\Softwares Installation Folder\Android\gradle-home'
$env:Path             = "$env:JAVA_HOME\bin;$env:Path"

cd android
.\gradlew.bat assembleRelease --no-daemon "-Dorg.gradle.java.home=$env:JAVA_HOME"
cd ..
```

- Takes 1–3 minutes and ends with `BUILD SUCCESSFUL`.
- Output: `android\app\build\outputs\apk\release\app-release.apk`.
- `-Dorg.gradle.java.home=...` is needed because `android/gradle.properties` still points `org.gradle.java.home` at a deleted Android Studio JBR (`E:/Softwares Installation Folder/Android/Android Studio/jbr`). To drop the flag for good, change that line to `org.gradle.java.home=E:/Softwares Installation Folder/Java/jdk-21.0.13.1+2`.
- If the build says the APK is **unsigned** or signing failed: `android/keystore.properties` is missing, or a path or password in it is wrong.

### 7.3 Check the APK

```powershell
$apk   = "android\app\build\outputs\apk\release\app-release.apk"
$tools = "$env:ANDROID_HOME\build-tools\35.0.0"

& "$tools\apksigner.bat" verify --print-certs $apk      # "Signer #1 certificate DN: ..." = signed
& "$tools\aapt2.exe" dump badging $apk | Select-String "package:"   # shows versionCode / versionName
```

The certificate must be the same one as the previous release (compare the `SHA-256 digest` line with the last APK). Otherwise phones refuse to update.

### 7.4 Install on a phone (USB debugging on)

```powershell
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
& $adb devices                 # the phone must be listed as "device" (accept the prompt on the phone)
& $adb install -r $apk         # -r = update and keep app data
```

`INSTALL_FAILED_UPDATE_INCOMPATIBLE` means a different signing key: uninstall the old app first (this deletes its local data), or fix the signing.

Smoke test on the phone:

- Sign in.
- Add a meal on Today, then delete it with the swipe action.
- Open History and Trends.
- Press Back from Meal → Today; press Back twice on Today to leave.
- Export data from Settings.

---

## 8. Publish the APK on GitHub

Users download the APK from GitHub releases. Name the file `MacroTracker.apk` in every release so download links stay stable.

```powershell
$v = "v1.3.0"
Copy-Item android\app\build\outputs\apk\release\app-release.apk "$env:TEMP\MacroTracker.apk" -Force

gh release create $v "$env:TEMP\MacroTracker.apk" `
  -R nallapaneni-sreehari/macro-tracker `
  --title "MacroTracker $v" `
  --notes-file "releases\$v.md" `
  --draft
```

Open the draft on GitHub, check the notes and the file, then press **Publish** (or run `gh release edit $v -R nallapaneni-sreehari/macro-tracker --draft=false --latest`).

> **Download links:** the "Download for Android" link in the web app banner (`src/app/components/app-banner/app-banner.component.ts`) and on the server's landing page (`macros-tracker-server/views/index.html`) point at `https://github.com/nallapaneni-sreehari/macro-tracker/releases/latest/download/MacroTracker.apk`. It serves the file named `MacroTracker.apk` from the release marked **Latest**, so always name the file `MacroTracker.apk` and mark each new release as latest.
>
> Release notes in `releases/` are git-ignored on purpose (kept locally); `gh release create --notes-file` reads them from disk.

Do not commit APK files to the repo.

### 8.1 In-app updates: publishing is what updates the phones

From v1.4, the Android app updates itself. At start and on resume (at most every 6 hours) it asks `GET /api/app/latest`; the server reads the **latest published** GitHub release (`macros-tracker-server/lib/app-release.js`, cached for an hour). If its `versionCode` is higher than the phone's, the app opens its full-screen What's new page; **Update** downloads `MacroTracker.apk` inside the app with a progress bar, checks it (size, SHA-256 from GitHub, same package, newer, same signing key) and hands it to Android's installer. Drafts and pre-releases are never offered, so check the draft first and publish when it's right.

What the release must have, because the app reads it from there:

| In the release | Used for |
|---|---|
| An asset ending in `.apk` (always `MacroTracker.apk`) | The download (URL, size and SHA-256) |
| `- **versionCode**: 6` in the notes | **Required.** Compared with the phone's versionCode; without it nothing is offered |
| `- **versionName**: 1.5` | "Update to 1.5" (falls back to the tag) |
| The first `> ` line | The page's headline: first sentence = title (keep it short, e.g. "Meet Milo."), the rest = subtitle |
| Each `### ` heading under `## What's New`, with its first bullet | The feature cards (the first 6; emoji are dropped) |
| Optional `- **minVersionCode**: 5` | Phones below it get a page they can't close (use only when an old app can't work with the server any more) |

Check what phones will see: `curl https://macrostracker.iamsreehari.in/api/app/latest` (204 = nothing published). After replacing an APK in a published release, the server picks up the new checksum within an hour. Phones that already downloaded the old file check it again before installing.

Android always shows its own "Do you want to update this app?" dialog, and on the first update asks once to allow MacroTracker to install apps; the app explains this first. Settings → App → Check for updates checks at once.

---

## 9. Quick checklist

```text
[ ] git status clean in both repos; on the right branch
[ ] npm run build and npm run build:android both succeed
[ ] versionCode +1 and versionName set in android/app/build.gradle
[ ] releases/vX.Y.Z.md written
[ ] server repo committed and pushed, then app repo committed and pushed
[ ] docker desktop running; npm run build; .\deploy.ps1 -SkipBuild
[ ] /api/health ok, /api/logs → 401, web app loads and works
[ ] npm run build:android; npx cap sync android; gradlew assembleRelease
[ ] apksigner verify ok; same certificate as last release; versionCode correct
[ ] installed on a phone with adb install -r; smoke test passed
[ ] GitHub release created with MacroTracker.apk, notes checked, published as latest
[ ] notes have **versionCode**, and /api/app/latest shows the new version (phones update from it)
```

---

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Error: Set DEPLOY_DOCKER_IMAGE env variable` | Section 2.2; open a new terminal after `setx`. |
| `docker: error during connect` | Docker Desktop isn't running: `docker desktop start`. |
| `denied: requested access to the resource is denied` on push | `docker login` with the account that owns the image. |
| `Permission denied (publickey)` | The SSH key at `%USERPROFILE%\.ssh\id_ed25519_deploy` is missing or not authorised on the VM. |
| Container restarts in a loop; logs say `Cannot find module` | A new server file isn't copied in the Dockerfile (section 6.3). |
| Container logs `exec format error` | Wrong `DEPLOY_PLATFORM`; the VM needs `linux/arm64`. |
| Container logs `JWT_SECRET is required` | `.env` is missing or empty on the VM; check the local `macros-tracker-server/.env` and redeploy. |
| `/api/logs` returns 404 after deploy | The old image is still running: check the `docker pull` output in step 4/4, then rerun `.\deploy.ps1 -SkipBuild`. |
| App shows the old UI after installing a new APK | The APK was built from `www-web` instead of `www`: run `npm run build:android`, `npx cap sync android`, then rebuild. |
| Gradle: `Value '...Android Studio/jbr' given for org.gradle.java.home is invalid` | Pass `-Dorg.gradle.java.home=...` (section 7.2) or fix `android/gradle.properties`. |
| Gradle: `SDK location not found` | `$env:ANDROID_HOME` isn't set in this terminal, or `android/local.properties` has a wrong `sdk.dir`. |
| History / Trends empty on a new APK | The server wasn't deployed first (section 1). |
