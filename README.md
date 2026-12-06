# Octoroster

Octoroster is an LTI 1.1 tool for Canvas. Each course member opens it from the course navigation, signs in to GitHub once, and Octoroster records their GitHub account next to their Canvas login (NetID) and course enrollment, for building course rosters (for example for Classroom50).

- [For instructors: install in a Canvas course](#for-instructors-install-in-a-canvas-course)
- [For instructors: download the roster for Classroom50](#for-instructors-download-the-roster-for-classroom50)
- [Development](#development)
- [Operator: deploy on the VM](#operator-deploy-on-the-vm)

The design and requirements are in [`docs/SPEC.md`](docs/SPEC.md).

## For instructors: install in a Canvas course

You need the **consumer key** and **shared secret** from the Octoroster operator. By default, they are the same for every course.

1. In your Canvas course, open **Settings**, then the **Apps** tab, and click **View App Configurations**.
2. Click **+ App**.
3. Fill in the form:
   - **Configuration Type:** By URL
   - **Name:** Octoroster
   - **Consumer Key** and **Shared Secret:** from the operator
   - **Config URL:** `https://octoroster.do.clusterhack.net/lti/config.xml`
4. Click **Submit**.

A **GitHub Link** item now appears in the course navigation, visible to course members. Each student opens it, checks the details shown, and clicks **Proceed to GitHub** to sign in to GitHub in a new tab. The page tells them to check which GitHub account they are signed in to first, because only course staff can change a link once it's made.

If students see "Octoroster could not read your Canvas login", the tool was installed without access to names and logins. Reinstall it **By URL** as above, which sets the privacy level to Public.

**Courses where Octoroster was installed before it recorded sections.** Octoroster asks Canvas for each user's course sections, for the roster's `section` column. A course keeps the configuration Canvas read when the tool was installed, so an older install sends no sections, and the column stays blank, until its configuration is updated:

1. In **Settings**, open the **Apps** tab, click **View App Configurations**, then the gear next to Octoroster, then **Edit**.
2. In **Custom Fields**, keep the lines already there and add this one:

   ```text
   canvas_course_sections=$Canvas.course.sections
   ```

3. Click **Submit**.

If the form has no **Custom Fields** box, delete Octoroster from the list and add it again **By URL** as above. Nothing recorded in Octoroster is lost either way: it knows courses and people by their Canvas ids, not by the install. After the update, each person's sections are recorded the next time they open Octoroster.

## For instructors: download the roster for Classroom50

Instructors and TAs see a **Course roster** section on the Octoroster page, below their own details. It says how many students have linked a GitHub account and how many opened Octoroster without linking one. Students don't see it.

1. Open **GitHub Link** from the course navigation.
2. Click **Download roster (CSV)**. A new tab opens and the browser saves `octoroster-<course id>-<date>.csv`. The button works for 30 minutes after the page opens; if the new tab says the link has expired, reopen Octoroster from the course navigation.
3. In [Classroom50](https://github.com/foundation50/classroom50)'s web app, open the classroom, click **Upload roster** and choose **Roster CSV**. Every row is matched to its student's GitHub account. See its [Web Teacher Guide](https://github.com/foundation50/classroom50/wiki/Web-Teacher-Guide) for the details.

The command-line import, `gh teacher roster import` (see the [CLI Teacher Guide](https://github.com/foundation50/classroom50/wiki/CLI-Teacher-Guide)), reads the same file, but the web upload is recommended: it copes with renamed GitHub accounts (below).

Uploading again is safe: students already in the classroom are left alone. As more students link their accounts, download a new file and upload it again.

**What's in the file.** One row per student who has linked a GitHub account, sorted by NetID:

| Column | Contents |
| --- | --- |
| `netid` | The student's Canvas login, for matching rows to Canvas. Classroom50 ignores it. |
| `github_id` | The GitHub account's numeric id, which Classroom50 matches on. |
| `username` | The GitHub username when the student linked. |
| `first_name`, `last_name` | From Canvas. When Canvas didn't send the first and last names separately, Octoroster splits the full name: "Last, First", or else the last word is the last name. |
| `email` | The email address in Canvas, or blank. |
| `section` | The student's Canvas sections in this course, converted as below, or blank when none is recorded. |

Names are title-cased word by word: "MARY ANN" becomes "Mary Ann", and "o'brien-SMITH" becomes "O'Brien-Smith". A word that mixes upper and lower case, such as "McDonald", is kept as it is. Only the file is changed; Octoroster's records keep the names as Canvas sent them.

Section names are converted for Classroom50: accents are removed, the name is lowercased, its runs of letters and digits are joined with hyphens, and `section-` goes in front unless the name already starts with "section" or "sections":

| Canvas section | In the file |
| --- | --- |
| `IT 22:544:650:01` | `section-it-22-544-650-01` |
| `1` | `section-1` |
| `Section 1` | `section-1` |
| `Sections 1-2` | `sections-1-2` |
| `Lab B (Fri.)` | `section-lab-b-fri` |

A student in several sections gets them all in one cell, in Canvas's section order, joined with `;` and no space: `section-01;section-lab-b`. Classroom50 reads that as a single section with that whole name, so edit the cell before uploading if that's not what you want. Sections are recorded each time a student opens Octoroster, so the column fills in as students open it, and a section change shows up after their next visit. Octoroster's records and its page keep the section names as Canvas sent them.

Only students are exported. Students who haven't linked are left out, and so are instructors, TAs and observers: add course staff in Classroom50 separately (for example with `gh teacher staff add`).

**Known limits.**

- **Students who never opened Octoroster aren't listed, and students who dropped the course stay listed.** LTI 1.1 gives Octoroster no full course roster and no drops, only the people who have opened it from the course.
- **Renamed GitHub accounts:** `username` is the name when the student linked. The web upload goes by `github_id` and asks you to confirm a mismatch; the command-line import fails that row. Use the web upload.
- **Canvas Test Student:** "Student view" opens Octoroster as a student, so the test student is exported if someone links a GitHub account with it.
- **Sections come only from students' visits:** a student's `section` is blank until they open Octoroster after the tool's configuration includes sections (see the install section), and a change in Canvas shows up only at their next visit.
- **Several sections:** they're written as one cell, joined with `;`, which Classroom50 reads as a single section.
- **Two names, one value:** different Canvas section names can convert to the same value (`Lab A` and `lab-a` both become `section-lab-a`), and those students then share a section in Classroom50.

## Development

You need Node 26 through [nvm](https://github.com/nvm-sh/nvm) and a local MongoDB 8 server.

```sh
nvm install && nvm use   # reads .nvmrc
npm ci
cp .env.example .env     # then edit it, see below
npm run dev              # http://localhost:4000, restarts on source changes
```

For local development, set these in `.env`:

```sh
NODE_ENV=development
PUBLIC_BASE_URL=http://localhost:4000
MONGODB_URI=mongodb://127.0.0.1:27017/octoroster_dev
LTI_CONSUMER_KEY=octoroster-dev
LTI_SHARED_SECRET=<openssl rand -hex 24>
GITHUB_CLIENT_ID=<from a dev GitHub OAuth App, or any placeholder>
GITHUB_CLIENT_SECRET=<same>
TOKEN_SECRET=<openssl rand -base64 32>
```

Every value must be filled in: the server refuses to start while any setting still says `CHANGE_ME`. If `npm run dev` reports "MongoDB unreachable", start your local MongoDB service. Note that `tsx watch` keeps running after the server exits, so restart it after fixing `.env`.

To launch without Canvas, with the server running:

```sh
npm run dev:launch -- --login alice                 # a student
npm run dev:launch -- --login bob --role Instructor --course cs101
npm run dev:launch -- --login carol --section "2001:IT 22:544:650:01"   # with a section
```

It prints a `file://` URL of a signed launch form; open it in a browser within 5 minutes (each form works once). Run `npm run dev:launch` without options to see them all.

Other commands:

```sh
npm test              # all tests (the first run downloads a MongoDB 8.0 binary for the in-memory test server)
npm run typecheck
npm run lint          # ESLint, then Prettier check
npm run format        # Prettier
npm run build         # compile to dist/
```

## Operator: deploy on the VM

The production VM runs Ubuntu 22.04 with:

- Node 26 from the NodeSource apt repository (`/usr/bin/node`),
- MongoDB 8 from the `mongodb-org` apt package (service `mongod`, config `/etc/mongod.conf`),
- Nginx with a TLS certificate for `octoroster.do.clusterhack.net` (for example from certbot), and
- If you choose option B below, PM2 installed globally.

The app runs as an unprivileged account `octoroster` from a git clone at `/home/octoroster/octoroster`, listens on `127.0.0.1:4000` only, and Nginx proxies HTTPS to it.

### 1. Service account

Pick an unused id `<id>` (check with `getent passwd <id>` and `getent group <id>`, which should print nothing). Create the group first so its GID is exactly `<id>`: `groupadd` explicitly fails if the GID is taken.

```sh
sudo groupadd --gid <id> octoroster
sudo useradd --uid <id> --gid octoroster --create-home --home-dir /home/octoroster --shell /usr/sbin/nologin octoroster
id octoroster   # uid=<id>(octoroster) gid=<id>(octoroster) groups=<id>(octoroster)
```

The account has no login shell; use `sudo -u octoroster -H …` to run commands as the `octoroster` user.

### 2. MongoDB: access control and the app user

Do these steps in order. Step 1 must happen while access control is still **off**, or you can lock yourself out.

**Step 1. Create an admin user.** Start `mongosh` (no options) and run:

```js
use admin
db.createUser({
  user: "admin",
  pwd: passwordPrompt(),
  roles: [
    { role: "userAdminAnyDatabase", db: "admin" },
    { role: "readWriteAnyDatabase", db: "admin" },
  ],
})
```

Keep that password somewhere safe; the app never uses it.

**Step 2. Create the `octoroster` user.** Generate its password in a shell:

```sh
openssl rand -hex 32
```

A hex password needs no escaping in `MONGODB_URI`. If you use any other password, you must URL-encode it (i.e., `+` → `%2B`, `/` → `%2F`, `=` → `%3D`, etc). Then, in the same `mongosh` session:

```js
use octoroster
db.createUser({
  user: "octoroster",
  pwd: passwordPrompt(),
  roles: [{ role: "readWrite", db: "octoroster" }],
})
exit
```

`readWrite` on its own database is all the app needs, including creating its indexes at startup.

**Step 3. Turn on access control.** Edit `/etc/mongod.conf` (`sudo nano /etc/mongod.conf`) so it contains:

```yaml
net:
  port: 27017
  bindIp: 127.0.0.1

security:
  authorization: enabled
```

`bindIp` is usually already `127.0.0.1`; keep it that way, since the app runs on the same VM. Then:

```sh
sudo systemctl restart mongod
systemctl status mongod --no-pager
```

**Step 4. Verify.** Without credentials you can no longer list databases:

```sh
mongosh --quiet --eval 'db.adminCommand({ listDatabases: 1 })'
# MongoServerError: Command listDatabases requires authentication
```

As `octoroster` (it prompts for the password), you can read and write the `octoroster` database but nothing else:

```sh
mongosh --quiet "mongodb://127.0.0.1:27017/octoroster?authSource=octoroster" --username octoroster
```

```js
db.setupcheck.insertOne({ at: new Date() })   // acknowledged: true
db.setupcheck.find()                           // shows the document
db.setupcheck.drop()                           // true
db.getSiblingDB("test").setupcheck.insertOne({ at: new Date() })
// MongoServerError: not authorized on test to execute command { insert: ... }
exit
```

The last check, `/healthz`, comes after the app is running (step 7).

### 3. Get the code

```sh
sudo -u octoroster -H git clone https://github.com/clusterhack/octoroster.git /home/octoroster/octoroster
```

If the repository is private, give the account a read-only deploy key first and clone over SSH instead:

```sh
sudo -u octoroster -H mkdir -m 700 /home/octoroster/.ssh
sudo -u octoroster -H ssh-keygen -t ed25519 -N "" -C "octoroster deploy key" -f /home/octoroster/.ssh/id_ed25519
sudo cat /home/octoroster/.ssh/id_ed25519.pub
# On GitHub: repository Settings → Deploy keys → Add deploy key; paste it, leave "Allow write access" off.
sudo -u octoroster -H git clone git@github.com:clusterhack/octoroster.git /home/octoroster/octoroster
```

Then install and build:

```sh
cd /home/octoroster/octoroster
sudo -u octoroster -H npm ci
sudo -u octoroster -H npm run build
```

### 4. Configure `.env`

```sh
cd /home/octoroster/octoroster
sudo -u octoroster cp .env.example .env
sudo chown octoroster:octoroster .env
sudo chmod 600 .env
sudo -u octoroster -H nano .env
```

Set every value (the server refuses `CHANGE_ME` placeholders and reports every problem at once, without printing values):

| Setting | Production value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | `4000` (must match Nginx's `proxy_pass`) |
| `PUBLIC_BASE_URL` | `https://octoroster.do.clusterhack.net` (no trailing slash) |
| `MONGODB_URI` | `mongodb://octoroster:<password>@127.0.0.1:27017/octoroster?authSource=octoroster` |
| `LTI_CONSUMER_KEY` | A name you choose, for example `octoroster-rutgers`. Give it to instructors. |
| `LTI_SHARED_SECRET` | `openssl rand -hex 32`. Give it to instructors. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From the GitHub OAuth App (below) |
| `TOKEN_SECRET` | `openssl rand -base64 32` |

`.env` is gitignored, so `git pull` never touches it. Never commit it or paste it anywhere.

**GitHub OAuth App.** On GitHub, open **Settings → Developer settings → OAuth Apps → New OAuth App** (under the account or organization that should own it) and enter:

- **Homepage URL:** `https://github.com/clusterhack/octoroster`
- **Authorization callback URL:** `https://octoroster.do.clusterhack.net/github/callback`

Copy the client ID and generate a client secret into `.env`. Octoroster requests no scopes: it only reads the account's public id and login.

### 5. Run the server: systemd **or** PM2

Choose **one** of the two options and use only that one. Running both would start two servers competing for port 4000. To switch later, fully remove the first (shown under each option) before setting up the other.

#### Option A: systemd

```sh
sudo cp /home/octoroster/octoroster/deploy/octoroster.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now octoroster
systemctl status octoroster --no-pager
```

- Logs: `journalctl -u octoroster -f`
- Restart: `sudo systemctl restart octoroster`
- Remove: `sudo systemctl disable --now octoroster && sudo rm /etc/systemd/system/octoroster.service && sudo systemctl daemon-reload`

#### Option B: PM2

PM2 runs as the `octoroster` account, with its state in `/home/octoroster/.pm2`, and installs its own systemd unit (`pm2-octoroster`) for starting at boot.

```sh
cd /home/octoroster/octoroster
sudo -u octoroster -H pm2 start deploy/ecosystem.config.cjs
sudo -u octoroster -H pm2 save
sudo pm2 startup systemd -u octoroster --hp /home/octoroster
sudo -u octoroster -H pm2 status
```

- Logs: `sudo -u octoroster -H pm2 logs octoroster`
- Restart: `sudo -u octoroster -H pm2 restart octoroster`
- Remove: `sudo -u octoroster -H pm2 delete octoroster && sudo -u octoroster -H pm2 save && sudo pm2 unstartup systemd -u octoroster --hp /home/octoroster`

Under either option the server stops cleanly: on `SIGTERM` (systemd) or `SIGINT` (PM2) it finishes in-flight requests, closes MongoDB and exits within 10 seconds.

### 6. Nginx

```sh
sudo cp /home/octoroster/octoroster/deploy/nginx.conf.example /etc/nginx/sites-available/octoroster
sudo nano /etc/nginx/sites-available/octoroster   # the lines marked EDIT: hostname and certificate paths
sudo ln -s /etc/nginx/sites-available/octoroster /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

Keep the cautions at the top of that file: the proxy must not rewrite the path, query or body (they are covered by the LTI signature) and must not forbid framing (Canvas shows the tool in an iframe).

### 7. Check

```sh
curl -s http://127.0.0.1:4000/healthz                          # {"status":"ok"}
curl -s https://octoroster.do.clusterhack.net/healthz          # {"status":"ok"}
curl -s https://octoroster.do.clusterhack.net/lti/config.xml | head -5
```

If the service keeps restarting, its log names the problem: an invalid `.env` setting, "MongoDB authentication failed" (check the password and its URL-encoding in `MONGODB_URI`) or "MongoDB unreachable" (check `systemctl status mongod`).

### Later deploys

```sh
cd /home/octoroster/octoroster
sudo -u octoroster -H git pull
sudo -u octoroster -H npm ci
sudo -u octoroster -H npm run build
```

Then restart with the option you chose: `sudo systemctl restart octoroster` (A) or `sudo -u octoroster -H pm2 restart octoroster` (B).

## Operator: database queries

Apart from the instructors' roster download, Octoroster has no admin pages. For anything else, course staff ask the operator, who answers with these `mongosh` snippets on the VM. Connect as the app user (it asks for the password from `MONGODB_URI`):

```sh
mongosh "mongodb://127.0.0.1:27017/octoroster?authSource=octoroster" --username octoroster
```

Then paste a snippet at the `octoroster>` prompt. Edit the `const` line at the top first: a **NetID** is the student's Canvas login; a **Canvas course id** is the number in the course's URL (`https://rutgers.instructure.com/courses/<id>`). The snippets only read, except the unlock, which changes one user. A test runs each snippet, exactly as written here, against a seeded database (`test/readme.test.ts`).

### Who is linked in a course

Everyone who has opened Octoroster from the course, with their role and GitHub account (`github: null` means not linked yet).

<!-- mongosh: roster -->
```js
const canvasCourseId = "123456";
const course = db.courses.findOne({ canvasCourseId });
if (!course) {
  print("No course with Canvas id " + canvasCourseId + " has launched Octoroster.");
} else {
  db.enrollments.aggregate([
    { $match: { courseId: course._id } },
    { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "user" } },
    { $unwind: "$user" },
    { $sort: { "user.canvasLoginId": 1 } },
    { $project: { _id: 0, netid: "$user.canvasLoginId", name: "$user.name", roles: 1,
        github: { $ifNull: ["$user.github", null] } } },
  ]).forEach(printjson);
}
```

### A course's link conflicts

A conflict is a refused attempt to link a GitHub account that another student had already linked (it may mean a shared account). This lists, oldest first, the attempts made from the course **and** the attempts on accounts owned by the course's members, wherever those attempts came from. Records are never deleted; the review fields stay empty in V1.

<!-- mongosh: conflicts -->
```js
const canvasCourseId = "123456";
const course = db.courses.findOne({ canvasCourseId });
if (!course) {
  print("No course with Canvas id " + canvasCourseId + " has launched Octoroster.");
} else {
  const members = db.enrollments.find({ courseId: course._id }).toArray().map((e) => e.userId);
  db.linkConflicts.aggregate([
    { $match: { $or: [{ attemptedFromCourseId: course._id }, { existingUserId: { $in: members } }] } },
    { $sort: { attemptedAt: 1 } },
    { $lookup: { from: "users", localField: "attemptedByUserId", foreignField: "_id", as: "by" } },
    { $lookup: { from: "users", localField: "existingUserId", foreignField: "_id", as: "owner" } },
    { $lookup: { from: "courses", localField: "attemptedFromCourseId", foreignField: "_id", as: "from" } },
    { $project: { _id: 0, attemptedAt: 1, github: 1,
        attemptedBy: { $first: "$by.canvasLoginId" },
        owner: { $first: "$owner.canvasLoginId" },
        fromCourse: { $first: "$from.canvasCourseId" } } },
  ]).forEach(printjson);
}
```

### Unlock a student's GitHub link

Links are locked: students can't change them. To let a student link a different account, remove their link; they then reopen Octoroster from Canvas and link again. To move an account from one student to another (after a conflict), unlock the current owner first. The conflict records stay as they are.

<!-- mongosh: unlock -->
```js
const netid = "abc123";
const users = db.users.find({ canvasLoginId: netid }).toArray();
if (users.length !== 1) {
  print("Expected one user with NetID " + netid + ", found " + users.length + ". Nothing changed.");
} else if (!users[0].github) {
  print(netid + " has no GitHub link. Nothing changed.");
} else {
  const { login, id } = users[0].github;
  db.users.updateOne(
    { _id: users[0]._id, "github.id": id },
    { $unset: { github: "" }, $set: { updatedAt: new Date() } },
  );
  print("Unlocked " + netid + " (was GitHub " + login + ", id " + id + ").");
}
```
