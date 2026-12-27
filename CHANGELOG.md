# Changelog

All notable changes to Conclave. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each GitHub release's notes come
from the section of its version (`scripts/releases/notes.ts`); a release
without one fails. At tag time, rename `[Unreleased]` to the version and date,
like `## [0.4.16] - 2026-10-24`.

## [0.4.167] - 2026-12-26

### Fixed
- Skills load in chats on a paired device. Installed skills were looked up on the device instead of the hub, so most of them came back as "Unknown skill". A skill's scripts and other files are copied to the device when it loads, and again only when they change. A project's own skills still come from the device, and a plugin skill that links to a file outside its plugin is refused.
- Text that skills and plugins add at the start of a chat is no longer cut off with several mode plugins on: the limit is 16,000 characters, up from 12,000.
- A workflow whose agents all failed says failed, with the first error, instead of done. One that lost some of its agents says how many.
- A routine that was refused a tool and gives no status shows as needing attention.
- Learned skills are kept up. The weekly Skill review turns itself on once your agents have written skills, and takes at most 12 a week so it can finish. Each skill is graded (helps, hurts, no clear effect) from checked turns with and without it, and skills with better results come first in a search.
- Long chats use less of your plan. Connected tools no longer drop out of a running turn when the hub checks your plans' model lists, which made the whole chat be sent again at full price. Old tool results and images are cleared less often, when it pays off.
- Adaptive controls: an exact quote of your request is no longer refused when it runs past the first line. The agent gets the full rules for building controls once you accept, and an error says what was expected.

## [0.4.166] - 2026-12-26

### Changed
- Fewer account notifications: only a real failure notifies you (a sign-in that expired, an account the provider refused, a plan that stopped working, a rejected key). Limits, recoveries, plugin versions and failed test calls show in Settings > Accounts only.
- An old Kiro plugin updates itself to the version Conclave has reviewed, instead of asking you to.

### Fixed
- A plan at 100% shows in amber as limited until its reset, not in red as failed or signed out, and a chat on it waits or moves on instead of asking you to sign in again.
- GitHub Copilot no longer shows as unusable because one model is not on the plan, and the daily check tries another model before it calls a plan broken.

## [0.4.165] - 2026-12-24

### Added
- Security: Hunt in chat, in Options on the start screen and in a session with Security on. The agent hunts in the conversation from the catalogues in your hunt folder, with no hunt workflow and no recon pass. Scope checks stay on. It is off by default, and the start screen remembers it.

## [0.4.164] - 2026-12-24

### Added
- Extensions > Discover starts with Recommended by the developer: packs such as Web dev and design, Security and CTF, Coding skills and Homelab, each added in one go. You see the list and untick what you do not want first.
- Share my setup in Discover saves the extensions, skills and model settings you tick to one file, and Add from a file on another Conclave shows what is in it before anything is added. Keys, sign-ins, permissions and hooks never go in the file. Skills your agents wrote start unticked, since they can name your machines and projects.
- New in Discover: ui-ux-pro-max (searchable styles, palettes, fonts and UX rules), 32 web dev skills from ECC, and the full ecc plugin with its hooks off. The Web dev and design pack is ticked by default in setup.

### Changed
- Security roles follow the newest version of their model family your plans offer, so a new Opus, Sonnet, Mythos, GPT Astra or GLM is used without an update. A model you picked in Settings > Security > Roles stays until you choose Use its own.
- New models for the security roles, all on subscriptions: GLM for recon and fuzzing, Opus for hunting, testing, validation, reports and patches, Mythos for exploits and chains, and GPT Astra with Daybreak Blue behind it for refuting.
- Security chats start on the plans marked "Use when a model refuses", then go on in your account order. Other chats keep your order.
- Z.ai Coding Plan: a new GLM the plan lists shows up by itself.

## [0.4.163] - 2026-12-23

### Added
- Settings > Permissions > Bypass mode lists the 14 checks that still ask in bypass mode, each with its risk. Tick the ones that should run without asking, or use Bypass everything. It counts for sessions in bypass mode and the agents they started, also those already running, and each call it lets through is in the audit log. Nothing is ticked until you do it. Deny rules, out-of-scope hosts, plan mode and members' sessions stay as they are.

### Fixed
- Settings: two quick changes no longer undo each other when the hub's answer to the first one is slow.

## [0.4.162] - 2026-12-23

### Added
- Auto-approve unlisted hosts, under Security in the web and desktop composer's Options: in bypass mode the scope guard stops asking about hosts `scope.yaml` does not list, for the session and every agent it started, also those already running. Off by default, set by the owner only, and each call is in the audit log. Out-of-scope hosts, grants and the egress gateway are unchanged. A command that hides the host's name in a variable is refused with the reason, so the agent writes it out and goes on.

## [0.4.161] - 2026-12-23

### Added
- The Bug dashboard is on Android, iPhone and iPad: every bug you found and where its report stands, with the same counts, status filters and search as the web page. It is in the side panel in Security mode, and Search finds it.
- Tap a bug there to see its note, weakness, report date and reward, and to open its report link. A project's Bugs tab shows the report date and the link too.

### Fixed
- On a hub with bwrap, a hunt inside another repository is refused, also when you turn Security on there or move a hunt into one. Git in that repository could run a program the hunt left, outside its sandbox. Hunts that are already inside one keep working: move them to a folder of their own.

## [0.4.160] - 2026-12-23

### Added
- Hunts test a live web app themselves. After you approve the grant, a web hunt runs one tester per attack family (access, sessions, logic, input, outbound fetches, browser, exposure, and LLM when there is a chat) inside 60% of the request budget. What they find is proved like every other lead, and each test is kept with the project, clean ones too.
- HttpSend, HttpRace and HttpRaw send, replay and race requests through a hunt's gateway, so scope, grant, budget and rate hold for each one. Traffic keeps them with every secret replaced by a hash, reads and writes HAR files, and ranks what two test accounts can wrongly reach.
- `browser_capture` also feeds that traffic, under the role you name: browse the same steps as two accounts and Traffic compares them. It can write an OpenAPI document and a TypeScript and Python client for the endpoints it saw.
- Callbacks for blind bugs: a hunt plants an address of its own and the chat says when the target calls it, for 14 days. A DNS name works too, with your own Interactsh server.
- Each hunt's shell runs in its own sandbox on the hub (with bwrap): its only way out is the hunt's gateway, only the hunt folder is writable, and the hub's own files and logins are hidden.
- Security projects on Android, iPhone and iPad: the list, and each project's overview, findings, endpoints, weaknesses, bugs, chats and setup.
- A Setup tab on each project: brief, scope, role logins for test accounts, and a test inbox that gives each account its own address for signup, reset and invite tests. Login values are sealed on the hub and never shown again.
- Findings can be marked fixed, dismissed with a reason or reopened. A dismissed one is not reported again; a fixed one that comes back is. Every retest is kept.
- Endpoints on a project show what was tested as which role, and what nobody tested yet.
- `scope.yaml` takes `testing_hours` and the `headers` a program wants. A live host is refused outside those hours.
- Eight more LLM probe families, run when you name them.

### Changed
- A web finding counts as confirmed only when the hub itself recorded three requests of that run on the finding's route, as its test account and with its marker. An access bug also needs the other account's own request. A lead is ruled out only when three runs and every control held, so a refused request rules nothing out.
- Copies of one web bug take one place in a hunt, so they no longer push another bug over the limit. Each lead has its own evidence file.
- A request an approved grant covers runs without another question. DELETE, raw bytes and lab hosts still ask.
- `conclave review --fail-on` and `--sarif` leave out fixed and dismissed findings.
- On a hub with bwrap, a hunt needs a folder of its own, not your home folder. Claude Code, Codex and Preview servers do not run in a hunt there, because they cannot be kept in its sandbox, and project hooks do not run in a hunt folder. To use the folder as an ordinary project again, delete its Security sessions and trust it in Extensions > Hooks.
- Known limit: keep hunts out of your other repositories. When an ordinary chat runs `git status` or `git add` in a repository that has a hunt folder inside, a program the hunt left there can run outside the sandbox.

### Fixed
- LLM probes and HTTP requests can only use secrets named `target.*` and variables named `TARGET_*`, not any secret saved on the hub. Rename a secret you used in a probe.
- A callback server named in `scope.yaml` is contacted only after you approve it, once per server.
- The hub no longer follows a link planted in a hunt folder when it reads or writes there, and it runs no program that a hunted repository names in its git config.
- A project's first open loads its data once.

## [0.4.159] - 2026-12-22

### Added
- Security projects (web and desktop): the Security desk opens on your targets. New project takes a name, a folder on a device, the hosts in and out of scope and a brief. A project page shows what all its chats found together: the attack map, what needs work, every entry point once, the weaknesses, the bugs, the sweeps and the hunt classes not run yet, and it updates while a chat runs. New chat starts in the project's folder.
- Chats of one security project share what they know: each new chat starts with the project's brief, scope and findings, and the Security agent reads and records findings and entry points for the others with the new SecurityProject tool. A recorded finding stays partial until a hunt proves it.
- Hunts can sweep 796 of the 957 CWE weaknesses, with 46 hunt classes. The other 161 each say why no hunt looks for them. A first round now takes up to 12 classes.
- LLM app testing: the LlmProbe tool sends nine families of probes (prompt injection, system prompt and data leaks, unsafe output, tool abuse and more) with a control for each, inside the hunt's scope, grant and rate. The probe ideas come from NVIDIA garak.
- Web targets without source: `browser_capture` records the endpoints a Security chat browses, their parameters and how they sign in, and never a value. Recon reads that list. A new `web-playbooks` skill has a short test, control and proof for each bug class, and recon can use subfinder, httpx, katana and nuclei when they are installed.
- Reports follow the format of HackerOne, Bugcrowd, GitHub, Apple or Microsoft and carry a CVSS vector. The Bug dashboard computes the score from a CVSS 3.1 or 4.0 vector.
- `conclave review --fail-on high|medium|low` ends with exit code 2 on a confirmed finding at or above that level, for CI. A filter that matches nothing is an error, not a pass. `--sarif` prints the findings for code scanning tools.

### Changed
- A Security chat's browser follows the scope: a click, redirect, popup or page request to a host out of scope is blocked and the chat says why, and requests to a live target count on its grant. An open tab follows an edited `scope.yaml` within seconds.
- An agent that wants to write a project's brief asks you first in every permission mode, bypass too, because later chats follow the brief as your words.

### Fixed
- An address with a doubled slash (`//billing/x`) no longer gets past an out-of-scope path.
- The weakness map on a phone: group names no longer overlap, and the zoom buttons no longer cover a group.

## [0.4.158] - 2026-12-22

### Added
- Weakness map on the Security desk (web and desktop): the CWE catalogue as a node map, 957 weaknesses round the ten kinds MITRE sorts them into. A filled mark is one a hunt sweeps, a hollow one is not, and a bigger one has more example CVEs. Pick one to light what is above and under it and what shares a CVE with it; a search lights what it finds. The tree is now under List.

### Changed
- The map of findings is now a Map tab inside each hunt and shows that hunt only (web, Android, iPhone and iPad). It is no longer on the Security desk page, which mixed hunts. On the web it also draws the endpoints the hunt mapped and updates while the hunt posts.

### Fixed
- The desktop app uses cookie 0.18.3, which fixes a security advisory in that library.

## [0.4.157] - 2026-12-22

### Added
- Bug dashboard in Security mode's side panel: every bug you found and reported, with status, severity, weakness and reference. Tell the Security agent when one changes.
- Weaknesses tab on the Security desk (web): all 957 MITRE CWE 5.1 weaknesses as a tree, searchable by CWE, CVE, name, hunt class or NIST Bugs Framework class. Each shows its parents and children, MITRE's mapping advice, the hunt classes that sweep it and the example CVEs MITRE cites, with the other weaknesses a CVE is cited under. A filter shows what no hunt class sweeps yet.
- Convert and Look up in Local tools: Convert detects the encoding by itself and peels nested layers (URL, Base64, hex, gzip, JWT, JSON and more), and you can still pick Base64, URL, hex, HTML entities, JWT, ROT13 or a SHA hash. Look up links to the right sites for a CVE, CWE, domain, hash or product. Nothing leaves the tab until you open a link.
- Security desk across projects: a new page on web, Android, iPhone and iPad lists the findings of all your own Security sessions, newest first, grouped by project (device and full folder). It has an inventory of recorded locations, filters, and a compare of two sessions of one project that says "not seen", never "fixed", and marks partial data.
- Notes and fixes on findings are now kept on the hub (`GET /api/review/findings`, `PATCH /api/review/findings/:messageId`). Each save has a revision, so a stale save is refused and shown to merge. Only the session's own account sees them, never incognito sessions or shares, and they survive a restart. Imported reports stay local.
- Attack map on the Security desk (web and desktop): a node map with the project in the middle, its endpoints and files around it, the findings on them by severity, and the weaknesses they share. Endpoints a hunt mapped but found nothing on show too, and dashed arrows mark two findings worth testing as a chain. Point at a mark to see what it connects to, drag it, or switch to Paths or List. Android and iOS have a simpler graph of findings and locations.
- Hunts pick their own bug classes: `security-hunt` maps the entry points, matches 21 hunt classes to what the code shows, sweeps up to 8 of them in full beside its three open routes, and reports how many sites each sweep listed and read. Leads are kept by priority, carry a CWE and what they give and need, and the run ends with candidate chains. The Security agent starts it when you name a target. You still confirm the scope and approve any live host.
- Recon skill for in-scope hosts: certificates from crt.sh, ports with nmap and content with gobuster, at the scope's rate.
- `conclave review` in the CLI: list, group by project, trace one finding, compare two sessions and save a note from a file or stdin with a revision check.

### Fixed
- The scope guard reads the target of `gobuster -u`, `gobuster dns -d`, `ffuf -u` and similar scanners when it is written without `https://`. Before, such a host was not checked.

## [0.4.156] - 2026-12-22

### Added
- Security review desk: a Security session opens on a desk that lists its findings by state with their evidence, filters, per-row notes and remediation, and a Markdown draft to copy or download. The chat, Stop, approvals and queued messages stay one tab away, and the chat opens by itself when something waits on you.
- Report import on the review desk: open a local SARIF 2.1.0, garak eval JSONL or KTAP file (up to 2 MiB). It is read on this device only, never sent to the model or the hub, and goes when you leave the session.
- Local tools on the review desk: a JSON formatter, a time and Unix converter and a side-by-side diff that run only in the tab and clear on close.
- UI design skills (MengTo, Markdown only) in the catalog and a new UI design pack, both off by default.

### Changed
- HTML previews on web, Android and iOS say when a page uses scripts that are off and may look blank. Allow scripts now resets for each new preview.
- The skills list groups copies of one skill under one description and finds two-letter terms (UI, QA) and -ing forms. The Skill tool search shows each copy once.
- ShareFile and the web-studio skill tell agents that previews run with scripts off, so HTML files show their real content without JavaScript.
- Catalog pins for superpowers (7.1.0) and mattpocock skills (1.3.2) move to their checked releases.

## [0.4.155] - 2026-12-22

### Added
- Claude Opus 5.6 and Sonnet 5.6. The `opus` and `sonnet` aliases, the default model and the Jury and Debate defaults on web, Android and iOS now use them, and fall back to 5.5 where an account only offers 5.5.
- Claude subscriptions on the Ultra plan (formerly Max 20x) show as Ultra.

### Changed
- CLIProxyAPI 8.1.35 is now a pinned, checked release, with Opus 5.6 and Sonnet 5.6 added to its model list.

### Fixed
- Refresh on the accounts page rereads a Claude plan, so an upgrade shows the same day. A failed plan read is tried again instead of being kept for a day.

## [0.4.154] - 2026-12-21

### Changed
- Coder and other agents now run a command themselves when you tell them to ("you run it", "go ahead", or yes after a preview), instead of handing it back for you to type.

### Fixed
- Bypass mode no longer asks about commands that only mention shutdown, reboot, poweroff or halt, such as `grep shutdown` or `journalctl | grep reboot`. It still asks when one is run, also through sudo, systemctl, `$( )` or `ssh host '...'`.
- ShareFile works in a device session whose folder is `~`. Its refusal for a file outside the allowed folders now lists those folders.

## [0.4.153] - 2026-12-19

### Changed
- Groundwork for agents to show their own controls in a chat, checked by the hub before they render. The default app does not change.

## [0.4.152] - 2026-12-19

### Changed
- Agents: a new `deferTools` field keeps tools an agent rarely calls out of its requests; ToolSearch loads them by name or words. The workflow, general-purpose and coder agents defer the tools no agent called in 30 days (four goal tools, three map tools, MailDraft, NotebookEdit), about 1,200 to 2,000 tokens less per call.
- Agents with `memory: none` no longer get the memory profile in their prompt.
- CLIProxyAPI 8.1.31: skips suspended accounts, better backoff after 403s, newer models and fixes. Update it in Settings > Models > Subscriptions after updating the hub.

### Fixed
- "Hub busy, new agents wait" now reads the hub's own CPU pressure (`/proc/pressure/cpu` "some avg10", waits at 60 %) instead of the load average. In an LXC container the load average is the whole host's, so agents waited 60 s while the hub sat idle. Hubs without PSI (macOS, Windows, old kernels) keep the load rule. The log line says why an agent waited.
- Files and folders from your other devices now list in @ and in the folder picker.

## [0.4.151] - 2026-12-19

### Added

- Files: filter the list by file type.
- Android: preview HTML, SVG and Markdown from a reply or a file.

### Changed

- Android: the side panel shows Chat, Assistant and Code as tabs again.

### Fixed

- Linux app: diagrams in replies draw again when the system's default sans-serif font is one WebKit cannot measure, instead of "Could not draw this diagram".
- Linux app: with an NVIDIA driver it turns off WebKit's DMA-BUF renderer, and stutters while scrolling or typing show in the hub's logs as perf.frames.
- An idle or parked pet stops animating until you point at it, the offline banner runs no clock while the hub answers, and clocks and live rates stop while the window is hidden.
- Classic look: "Allow scripts" in an HTML preview runs the page's scripts again (in the same sandbox, with no network).
- A diagram that cannot be drawn logs diagram.failed with a reason code (never the diagram's text).
- Kiro: the sign-in card now updates an older store-installed Kiro plugin to the reviewed version. Before, an install from an older hub stayed on 1.0.5, whose model-list call Kiro refuses with 403, so the plugin paused the account at every token refresh.

## [0.4.150] - 2026-12-17

### Fixed

- The context ring sits at the far right of the row under the message box.

## [0.4.149] - 2026-12-17

### Fixed

- Memory learns from each chat once at a time and never loses its place, treats recalled notes and hook text as the hub's words rather than yours, and stops repeating the same remembered facts every turn until they change or the chat is compacted.
- A workflow budget can now also cap input tokens and the number of agent calls, and side calls a tool makes (Consult, WebFetch questions) now count toward a session's token totals and limits.
- The web app no longer misses an approval or question asked while it opens, keeps the ones it shows when the hub briefly fails to list them, opens before the archive and other lists finish loading, downloads large screenshots and files only when they come on screen, and keeps a chat's messages with Try again (or Retry for earlier messages) when they fail to load.
- When the model cannot read one picture in a chat, Conclave no longer deletes a different, good picture: it removes only the one the model named, or answers that turn without pictures and keeps them all. For models without vision, a picture whose description failed or did not fit in one request is described again on a later message instead of staying unreadable for good.
- Ending a meeting in the desktop app no longer loses the last words said before End: the notes are written once they reach the hub. If they cannot be sent within 20 seconds, the overlay says how many are missing and offers Retry or End anyway. Ctrl+Alt+K (Cmd+Alt+K on a Mac) now lets you reach every overlay control with Tab, and Escape gives the focus back.
- The attachment list now shows a picture the model could not read as not sent, and the step-limit report of such a turn no longer fails on it. Copies of a broken picture leave together. For models without vision, a blank description is retried, older chats with a failed description recover, and a picture already described before a compaction is not described again.
- The iPhone and iPad app now shows replies and approvals that came while it was in the background. On iPad, one window going to the background no longer stops live updates in the others. A failed Allow or Deny on a banner opens the chat instead of looking done, and a failed refresh no longer empties the Inbox. The app also downloads less while several chats run: it only streams the chats on screen. A chat with an edit on its way or an unread /btw answer is no longer dropped from memory, and a streaming reply keeps its text when you come back to it.
- Android: you can now create, copy, edit and delete agents, accept or reject memories waiting for review after an import, manage the people in a shared chat, revoke connected apps, and browse a device's files, as on the web and iPad apps.
- Android: after a dropped connection the open chat shows messages deleted or rewound on another device as gone, the app no longer loses updates when it falls behind, the background connection stops downloading live reply text, a chat only counts as read once its messages show while you are looking at it, a failed reload is retried in full, text streamed during a reload stays, and the Map stops live updates while the app is in the background.

## [0.4.148] - 2026-12-17

### Changed

- Android: the top bar shows the chat title again; switch between Chat, Assistant and Code in the side panel.
- WebFetch asked the same question about the same page again within 15 minutes, or at the same time, now reuses the first answer instead of paying the small model again. Answers are never shared between accounts, and failed answers are not kept.

### Fixed

- Chat: with Just talk on, `/btw`, commands and skills go to everyone as typed and never start an AI reply; a new chat whose first message with files or a skill fails now says so and puts your words back; changing the model in a chat with history (picker or `/model`, web and Android) shows the switch price first in a big chat, as in Code.
- Web: Edit and Retry no longer drop the later replies when a message's files could not be loaded or the chosen model could not be switched to, and a resend that fails puts both your words and your files back in the composer.
- Web: Edit of a long message opens with its whole text, a file the hub sends back incomplete stops Edit and Retry, a failed Branch before an edit stops the edit, and a rewind whose answer was lost still puts your words and files back.
- Hub updates no longer restart the hub when a session starts while the update downloads, and the desktop app no longer updates itself during a meeting; both wait until nothing runs. A live or paused meeting and a calendar or mail write being applied now count as running work too, the desktop app also waits while the meeting overlay is open or a stopped meeting still sends its last transcript, and it asks its own hub about every kind of work. "Update when idle" no longer installs a newer release than the one the owner picked. "Update anyway" still installs at once.
- A chat's token count and cache share in the composer's context popover, the session panel, the Cost sheet, subagent lines and the agents list now include cache writes, as Usage does. In the Next look the popover says the last reply's context apart from the chat's totals and splits tokens in into fresh, cache read and written. Usage by chat and People show cache reads and writes (People also input, output and calls), and one person's usage and usage by chat load faster.
- Several background fixes on the hub: opening a member's calendar no longer marks the owner's calendar change in progress as failed, and a member's change cut off by a restart is closed at the next start; a routine precheck now notices changes past its first 2000 characters, tries again after a failed run, and runs again after its command, device or folder is edited; catching up after a reconnect stops and reloads before it can drop events on a slow connection; following the logs no longer skips lines when more than 1000 arrive at once; a quick agent command no longer waits behind a test suite that is itself waiting its turn, and the owner's build no longer waits behind an agent's suite that is waiting for a command slot.
- Backups now keep other people's tool output and thinking out of a shared chat, include every message of very long chats, and refuse to download a file too big to restore. A restore that fails part way now changes nothing: no chats, notes or routines, settings, keys or agent files.
- A routine with a time or cost limit that runs in your Assistant thread no longer stops the reply you are waiting on; its limit counts from its own turn and stops only that turn. A message sent to a working subagent now waits for it instead of running alongside it, a session paused at a usage limit continues its cut turn before anything sent meanwhile, and a message that could not be saved to the queue now fails to send instead of looking queued. A routine that reuses its session gets the same per-turn limits, and a send that fails this way keeps its uploaded file so you can send it again.
- A reply whose connection drops in the middle of a tool call or its text no longer runs that tool with empty input or counts as a finished answer; the reply is retried instead. A Gemini reply with a broken tool call now ends the turn with an error instead of looking finished, OpenAI requests the API rejects as invalid are no longer retried, GPT replies keep their commentary and final-answer marks in later turns, and a stream that only sends keepalives now times out.
- ShareFile can share a file that a job delegated to a Windows PC made, such as `D:\work\image.png`. Before, a chat on the hub treated the Windows path as a hub path and refused it. A file outside the job's folder is still refused, and the message now names the folders that count.
- Pinning a model no longer resets your appearance settings.
- On iPhone and iPad, Canvas now asks for a workflow's inputs before it runs and can queue a program that is already running, the Canvas list loads faster with many folders, and Import past chats shows memories waiting for review with Accept and Reject, one at a time or all at once.
- iPad and iPhone: the model picker shows the plans and variants behind the chosen model and switches to the exact one you tap. The model list updates after a refresh or an account change. A switch whose price check fails asks first (Stay, Full history, Retry) instead of quietly sending the whole chat. Usage reads only the range's numbers when you change the range, ranks models by plan value with each one's cache share, and Search finds Accounts and Usage fallback. Extensions has a Tools tab to test a tool call against the permission rules, and Hub settings has adaptive limits and busy-model overflow.
- iPad and iPhone: a message you send is no longer marked as sent by activity in another chat, and the chat no longer stays busy when the hub's copy is late. A send that fails while you are typing the next one now stays as its own row with Retry, Edit and Discard instead of mixing into your new draft. Edit and Retry stop and say so when a file cannot be read back, instead of dropping it. A send the hub never shows stays as a row instead of vanishing, Retry on a failed row keeps its Just talk or Steer mode, Edit and Retry read back the whole of a very long message, and "Edit text only" is no longer offered for a message with no words. Keyboard Send stops dictation, dictation stops instead of writing over words an Edit put in the box, and a file over 45 MB is refused before it is loaded.
- iPad and iPhone meetings: Local speech to text now stays on the device and does not start on a device that cannot do it; text heard after reopening a paused meeting is no longer lost; End meeting sends every waiting line first, with Retry if some do not reach the hub; End and Pause keep the words of the turn being spoken; Resume waits until End is done; leaving while Listen starts, or moving the app to the background, no longer leaves the mic on; on-device speech errors stop with a message instead of restarting for ever; the notes page fills in once the notes are written, with the full transcript and Try again if the notes do not load; and the meeting form can add files (said when one is too big, cannot be read or loses text), with Older for past meetings.
- On Android the owner can now set the Claude prompt cache lifetime and hidden models in Settings, Defaults, and the nightly reflection's time and model in Settings, Reflect, without the web app. Usage shows each row's cache read share and links to the cache setting, and a workflow run with calls waiting for a limit links to the workflow limits.
- The Android app now shows watch items with their photos in Routines, and lets the hub's owner back up and restore the hub, read the audit log and set automatic hub updates in Settings, as the web and iPad apps do.
- Android: an update that was downloaded but not installed no longer hides newer releases; an approval alert that could not be shown (notifications not allowed yet) is shown later instead of being lost; the background check skips its calls when Notify this device is off, and live meetings and an idle browser line ask the hub less often.
- Android: a send that fails comes back whole, words and files together. Into an empty box it goes back in the box; if you already started the next message, it waits in a Not sent card over the box with Send again, Edit and dismiss, and never mixes into what you typed. Send without it now sends only the message whose file failed. A successful send in Code clears only what it sent, so words typed meanwhile stay. Before, a failed message's words could be lost while its files mixed into the new draft. Large attachments are also packed off the main thread, and the pictures of queued messages leave memory once they run.
- Android: the app lock stays locked when the phone cannot check your fingerprint, face or screen lock, and offers Try again instead. Incognito chat drafts stay in memory and are never saved on the phone. Each account on the phone keeps its own drafts, and signing out clears only that account's. Switching accounts or pairing again starts every screen fresh, and a late reply never shows the last account's data. With the app lock on, Approve and Deny on a notification wait until the app is unlocked. The chat list shows up before imported and delegated chats finish loading.
- The desktop app checks that a pairing link's hub is really the hub that made the code before it sends the code, leaves "Let the hub use this computer" off for a hub you have not paired with before, and keeps the hub on your computer running until the new hub has taken the code and is saved. A link with no fingerprint, or any link while a hub runs on your computer, now waits for you to press Connect, and connecting to the hub your computer runs is refused instead of stopping it.
- Web: a streaming reply and a running tool's output no longer redraw every earlier reply, a shared chat's header and composer load its people once and always agree, Google and Microsoft sign-in keep checking after a network hiccup and say so when the sign-in expired or the hub restarted, and installing the web app downloads what it needs to start first and the other pages after, with tabs left open on the previous version still able to load their pages.
- A reply is no longer bought twice when saving its usage fails, an answer that breaks off is retried once instead of up to four times, and an API key's budget, a task's fallback rules and hard limits are checked right before each request goes out.
- Providers: saving a blank API key no longer deletes every saved key; a bad price download keeps the old prices; embeddings, images and model lists move to your next key when one is refused; new models keep the effort the picker offered; Gemini 2.5 Flash and Flash-Lite can turn thinking Off; Z.ai Coding Plan use shows as $0 spent with its API value kept. A failed image download no longer makes the image again on another key; a refused embedding batch moves alone; a refused key on the model list tries the next key; a model's listed context, prices and thinking are what requests and costs use; a price refresh also drops a listing still loading; a partial price download keeps the old prices; a fallback to another provider fits the effort to its model; only a price override makes a plan model paid.
- A saved ChatGPT reset is no longer used by itself because the code review limit is full, and a partial usage read no longer forgets a reset that is still being checked. A failed read of the saved reset list no longer offers old resets. Finding new models no longer re-tests the same models every few hours, and a member's subscription proxy now waits for running replies before it restarts on a new version, trying again later instead of cutting a long reply. A saved reset is no longer used by itself at 99.96% usage, on a guessed full window, or without a fresh list of saved resets, and "already used" lifts a block only after a fresh read shows room.
- Turning prompt caching off now really stops cache requests to Claude, meeting answers and briefs included, and skips the meeting warm-up call. A device coming online or going offline no longer changes the tool list sent to the model, so the cached tools and most of the system prompt are kept. Workflow steps and instruction files linked under two names are no longer sent twice, and the periodic todo reminder no longer repeats an unchanged list in full.
- Long chats use context more carefully: tool output with pictures is counted at its real size, loaded MCP tool descriptions are sent once instead of twice, a search for more than 10 MCP tools by name says which ones it left out, old tool output is cleared sooner on models with small context windows, and Read refuses a picture too big to send instead of the model quietly getting a note in its place.
- Workflows: an agent that refused or ran out of steps (including its own `maxSteps`) now shows as failed, returns `null` to the script and runs again on resume instead of being reused as a finished answer; its partial text stays in the run view. A usage limit with no automatic reset fails the agent instead of retrying every 5 minutes; agents waiting on different limit resets each wake at their own time, also after a hub restart; a Pause during a limit wait holds without taking a slot other runs need, and a quick Pause then Resume no longer leaves an agent stuck; nine or more worktree agents no longer hang when their limits reset; a retried worktree agent keeps the earlier attempt's commit on its own branch; fixing a missing structured result no longer restarts a full agent loop, offers only the StructuredOutput tool, and is not tried after a refusal.
- A workflow step given an empty tool list now gets no tools instead of all of them (on the hub's own models; an ACP harness keeps its own tools), and the built-in workflows' read-only steps (critics, rubrics, merges, the design read) get only the tools they need, so they cost fewer tokens.

## [0.4.147] - 2026-12-17

### Fixed

- The Android and iPad side panels no longer list routine runs, workflow steps or one-off `conclave run` test chats, the same as the web. The web side panel now also leaves out `conclave run` chats.

## [0.4.146] - 2026-12-17

### Fixed

- A finished reply no longer shows a Thinking row under its text.

## [0.4.145] - 2026-12-16

### Fixed

- GPT models on a ChatGPT plan (through CLIProxyAPI) hit OpenAI's prompt cache again. Conclave now sends each conversation's `prompt_cache_key`, which CLIProxyAPI passes to the Codex backend. Before, only about 5 to 7% of input was read from cache, so a plan's weekly limit ran out many times faster.

## [0.4.144] - 2026-12-16

### Added

- Android Canvas edits programs and your own workflows as the web does: the free graph canvas (pan, pinch, drag on a tablet), Nodes to add blocks, an inspector to set inputs, wires, names, labels, models and prompts, Duplicate, Remove, Undo and Redo, file rename, and Duplicate to edit for library workflows. The canvas opens on the running or failed block, with Go to when it is off screen. A failed node has Re-run (on a past run's canvas too, which opens the new run) and Ask the agent, and an Agent sheet sends the file to a Code session (#511).
- Android updates itself in the background (Android 12 or later): new versions download and install by themselves, with no Install screen, once you have left the app for 5 minutes. Coming back sooner (from the camera, a file picker or a sign-in) waits again, so nothing is lost. When Android still asks, its confirm screen opens when you come back; if you say no there, the app asks with Install now instead of trying again by itself. If the quiet install fails, the app keeps the download and opens the usual installer, right away or the next time you open the app.

### Fixed

- A model you name for a Task or a workflow agent (a provider/model such as `cliproxy/gpt-5.5`) is never swapped to another model. At a usage limit it waits for the reset and goes on on the same model, also with the adaptive switch off. On another error (the model not found, no progress) it fails with a clear error instead of moving to the parent's model, and the refusal fallback no longer moves it on its own. Tier words (fast, smart, deep) still move as before.

## [0.4.143] - 2026-12-16

### Added

- Android Memory matches the web: Notes shows profile notes first, filters by scope, and links each note to the chat it came from or the file it was imported from. New Connections, Share and Import & export tabs add, test, sync and remove memory connections, give each CLI its MCP setup with a gateway key, and import or export memory files on a device. The memory map has a time scrubber that fades items written after the chosen day. Import past chats uploads a claude.ai or ChatGPT export from a file.
- Android meetings listen on the device: Listen on this device streams the phone's microphone to the hub's speech to text provider (or, when the hub uses Local, Android's on-device recognizer on Android 12 or later; the audio never leaves the phone), with Pause, Resume, End meeting, Answer now and Stop on an answer, as on the iPad.
- Android shared projects match the web: Friends lists them with New shared project, and /projects opens the full list and each project. A project page has Accept and Decline for an invite, notes with edit, delete and history, memories to share or take back, chats to share, members to invite or remove, the repository's pull requests and branches with New session from the repository, and settings for the repository, the linked project, Share my new sessions, Sync, and Leave or End. A read-only copy has Remove your copy. Project group headers in the side panel have Share (or Shared), invites and unread projects show in the Inbox with Accept and Decline in place, and Search opens Shared projects (#491).
- Android has the Extensions page (owner only), part 1: a project folder picker, then Overview (problems, loaded counts, Trust this folder, the other-CLI switches, Reload), Discover (catalog, search, preview, Add and Remove), Skills (in use, shadowed, learned on/off and Delete), Commands (template with a live argument preview) and Plugins (Installed with on/off and detail, Marketplace with search, Install and Add a marketplace). Open it from Settings > Advanced, Search or a `conclave://extensions` link.
- Android Extensions page, part 2: MCP servers, Sources, Tools, Hooks (with the Last runs drawer, Test, and import from Codex or Gemini CLI), Recipes and Built in. A `conclave://extensions/<tab>` link opens that tab.
- Settings > Workflows > Hub load lists background commands that agents left running (servers, watchers), with their age and a link to the chat that owns them.

### Fixed

- Your own chat no longer waits behind agent commands. When workflow agents had taken every hub command slot, your chat turn got "Waiting for other agent commands on the hub to finish. Command was interrupted before it started." again and again. Your chat's commands now run at once (they still count toward the limit). Agents wait in a fair queue with a clear note ("N ahead in line", then "Still waiting" every 30 s). The stuck watch no longer stops an agent while it waits.
- Command slots held by stopped agents come back. A slot now frees when its command ends or when its agent is stopped. Stopping a subagent (Stop, its workflow stopping, or the stuck watch) also kills its background commands and their process trees. Before, a stuck-stopped subagent's `bun serve.ts` or `cargo run` kept running and held a slot for hours.
- ChatGPT plans with Codex credits stay usable after their 5 hour and weekly limits fill. The plan's usage read now includes its credits (`has_credits`, `balance`), so the hub no longer marks the plan limited and no longer parks it in CLIProxyAPI. ChatGPT itself spends the credits once the plan's limits are reached. The account card and the plan chip show "using credits, N left". These credits are part of your own plan, not a paid API fallback. If ChatGPT still refuses a call, the plan is blocked as before.

## [0.4.142] - 2026-12-15

### Fixed

- Android: chats with a denied tool call opened with "Unexpected reply from the hub" and an empty transcript, with any hub version. The app read the call's denied mark as true or false, but the hub says who denied it ("user", "rule", "hook" or "extension"). A tool result the app cannot read now never blanks the chat, and Android and iPad show such calls as denied, not failed.

## [0.4.141] - 2026-12-15

### Added

- Diagrams in chat on the web, Android and iPad: a ```mermaid fence in a reply draws as a diagram (flowchart, sequence, state, gantt, pie, mindmap) and an ```svg fence as a picture, sanitised first, scaled to the reply and opening full screen on a click. Code shows the source, Copy copies it, and a diagram that cannot be drawn shows its code with "Could not draw this diagram". The chat, assistant and code agents add a small diagram when one explains better. Settings > Appearance > Draw diagrams in chat turns it off.

## [0.4.140] - 2026-12-15

### Added

- iPad navigation, settings and pages match the web: the sidebar has a Meetings row, Tasks and Goals under the Assistant, the web's More pages and an Advanced fold, and the account menu has Usage and Report a problem with a new Settings > Logs page. Friends shows the invite as a QR code and scans one. The map has Streams. The folder browser has New folder and Add as project, and a new Code session can start from a GitHub repository, branch and issue or run in a worktree. Tasks move between columns by drag or [ and ], the memory map has a 3D Timeline, the routine editor has every web field with a Today axis on the list, and a failed canvas block offers Re-run and Ask the agent.

## [0.4.139] - 2026-12-15

### Added

- Android Code start, folder picker and workflow runs match the web: Start from GitHub lists the repository's open issues to pick one for the next session. Search folders covers recent and project folders, and Browse… has Show hidden, New folder and Add as project. The run dialog asks for Device, Folder and Budget, and the run view has Winner and Branches actions, the wait strip and the run's own limits. A new owner-only Settings screen, Workflows and subagents, holds speed, routes, hub load and runaway guards.
- Android Routines, Tasks and Meetings match the web: a full routine editor (schedule in words or cron, next runs, who and where, limits, webhook), the list with last outcome and the Today axis, templates and suggestions. Tasks has the status and project filters, the detail sheet, Start a session and Review with a model. Meetings has Start now, End meeting, the calendar-moved prompt, notes as sections, answers, transcript, Open in chat and Settings > Meetings.
- iPad composer and chat actions match the web: Steer on a running Code session, Send on a held message, Ask aside with dismissible /btw answer cards, Ask another model on a reply, A/S/D on the first approval card and Shift+Up to edit your last message. The composer row has the Permissions, folder and device, and limits chips, the near-limit heads-up line, "@" file mentions, Design direction… in Code's + menu, and a Jury, Debate and Loop setup chip you can edit mid-session.
- iPad transcript matches the web: tool rows show their state word, live command output, folded terminal output, web search links and diffs with line numbers and syntax colours. The memory row has Undo and Edit, GenerateImage and Workflow calls get their own cards, and an SVG draws in its file card. The Files tab has the All, Generated, Screenshots and Uploaded filter with video thumbnails, and the tasks line shows the pet, a workflow's phases and Pause or Resume.

## [0.4.138] - 2026-12-15

### Added

- Android session panel matches the web: Details in the session sheet opens Details and Files tabs, with cards by the session's kind (Context, Environment, Plan, Changes with checkpoints, Background tasks, Memory used). Files lists every file of the conversation grouped Generated, Screenshots and Uploaded, pictures and videos as a grid. The plan shows as a strip above the composer, the running tasks line says ", waiting on you" in amber, and "Fix failing checks" sends a pull request's failed checks to the agent.
- Android navigation matches the web and iPad: Goals (active goals by area with next step, due date, subgoals and open tasks, a detail with the progress log, Edit, Mark done or Reopen) is a row in the Assistant side panel and a page in Settings. Side by side shows 2 to 4 sessions as columns on a tablet, saved to your account. Side panel rows show their state as a word and unread titles in bold.
- Android Search (the command palette) matches the web: Actions, Chats, Sessions, Pages, Agents, Models and Memory, the `>` `@` `#` limits, Recent commands, and lists to switch the model, agent or style and to run a routine or a workflow. The Inbox has the Show filter, past chats offers from a newly paired computer, and two panes on a tablet with Deny selected. Chat mode lists chats shared with you and invites to accept or decline. iPad Search gets the same sub lists.
- Android Settings match the web: Hold notifications, per device Rename, Edit roots, Remove and Update, the import offer card, People for the owner (Add person, Access, Password, Invite link, Disable, Remove), Your account (picture, names, email, password, usage, your computers), and Appearance (Logos, Density, Reduce motion). A member's name field now saves their own display name.

## [0.4.137] - 2026-12-15

### Added

- Android composer matches the web's "/" and "@" menus: a session's "/" menu has Commands, Skills and Custom sections with the web's words, and settings commands (/help, /status, /cost, /resume, /memory, /skills, /hooks, /agents, /permissions, /model, /context, /mcp, /design) open sheets. A chat's "/" menu lists the chat commands and the agent's skills. "@" lists files in the session folder, folders first, and inserts the path. Design direction is in Code's + menu and `/design`.
- Android transcript matches the web: tool rows show live elapsed time, "waiting on you", "denied" and "exit N", the last 8 lines of a running command, tappable web search results, and diffs with line numbers and syntax colours. MemoryForget shows the retired note struck through. Tap diff line numbers to leave line comments, collected in a tray over the composer (Send to agent or Queue for agent). A `finding` notice shows as the finding card.
- Android and iPad approval and question cards match the web: a live "Waiting 2 min", the agent's reason, "Show the changes" with the diff, and "Always allow…" names the rule before it saves it. Several questions step one at a time ("1 of 2") and send together. A card stays busy until its request ends, and a failed send can be tried again. The media viewer plays audio, pages PDFs, shows text files, and has Copy picture (and Jump to message on iPad).

### Fixed

- Accounts: Refresh (and a read after a limit or Try now) now reads plan usage again even when a timed read is already running. Before, it waited for that read, which could have skipped the plan or read it before the change, so a full window was seen up to a read later.

## [0.4.136] - 2026-12-15

### Added

- Android: Settings > Accounts, from the same `GET /api/accounts/overview` answer as the web. Plans per vendor in route order with their windows, saved resets and spend caps, and a sheet per plan (rename, short name, order, on/off, window starter, saved reset, Try now). CLIProxyAPI setup, update and roll back; Find new models and Add model by hand; model API keys; providers (replace a key, base URL, custom providers); limit and refusal fallback; gateway keys.
- iPad and iPhone: one Accounts page in Settings replaces Providers, Subscriptions and Plan order. It has the summary, Check now, health alerts, usage meters per window, models per plan, saved resets, plan and per model order, model API keys, the CLIProxyAPI updater and Find new models.
- Web and desktop app, matching the iPad: Edit on a queued message takes it off the queue and puts its words in the message box, after what you had typed. The phone layout has Steer next to the mic while a turn runs, to add your words to the running turn. A Chat has Steer too while a reply runs and the box has words, and Cmd+Enter (Ctrl+Enter) steers there. Filter this list (in More, and in Sort and group on a phone) narrows the sidebar in place by title, or for a session by its agent, folder, project or device; Done or Escape closes it.
- Android composer send path matches web: the near-limit heads-up line over the box (Switch model, dismiss until the window resets), any file dropped on the composer joins the message (a `.txt` file too; tablets, multi-window), Edit on a queued message puts its words back in the box (only when this app still holds its files), Steer (or Ctrl/Cmd+Enter on a keyboard) adds the box's words to the running turn in Code sessions while commands and `/btw` keep their own route, Ask aside turns the box into a `/btw` question (never with files) and the answers show as dismissible cards over the box, Just talk in shared chats sends to everyone with no AI reply (files are refused before anything goes, and a failed send keeps the switch on and the words in the box), and Edit in a Code session's message sheet rewinds and puts your words back in the box.

## [0.4.135] - 2026-12-14

### Added

- Settings > Accounts: one page for every plan and API key (plans and their order, sign-in, models and CLIProxyAPI, API keys, model API keys). It replaces Subscriptions, Plan order and limits, Providers and the CLIProxyAPI part of Secrets; their old addresses open the matching card. Rows drag to reorder on a computer; on a phone each card opens as a sheet. A plan's name opens its drawer: short name, calls, tokens and cost for the last day, week and month, Rename and Remove. `GET /api/accounts/overview` returns the whole page in one answer.
- Account health: the 1-minute poll tells you once when a plan's sign-in expires, a plan is refused (it is paused at once), a saved reset expires within 48 h, a model list fails for a day, every plan of a vendor is blocked for 2 h, a key is rejected or out of credit, a plugin is behind its pin, or a new model cannot be routed yet, and once when it works again. A built-in "Account health" routine at 08:00 sends a 1-token test only to plans that look broken (`POST /api/accounts/health`).
- Generation speed in the transcript on web, desktop, Android and iPad: while a reply streams, the live status line shows an estimated rate ("Thinking 9s · 42 tok/s", streamed text and thinking at about 4 characters per token over 5 s), and a finished reply's meta line shows its real speed from the hub ("61 tok/s": output tokens over the time after the first token, with the tokens, stream time and time to first token in the tooltip or long-press). Each assistant message's usage now carries `ttftMs` and `streamMs`. Settings > Appearance > Show generation speed (on by default) hides both.

### Fixed

- The chip row under the message box stays on one line on a phone (Android and the web phone layout). When the full words do not fit, it compacts in order: Options becomes an icon, the limits chip shows only its bars and percent ("97%"), the folder chip leaves out the hub ("conclave"), Bypass becomes a red shield (read as "Permission: Bypass"), and last the model chip truncates. Every chip stays visible and opens its picker. The iPad row was already one line.
- Editing a message in a Code session (and Retry, Rewind or Restore) now drops that message and everything after it from the open transcript as soon as the hub confirms the rewind. Before, the old message and its reply stayed on screen next to the edited one until a reload (web and desktop app; Android and iPad already reloaded the transcript).
- iPad and iPhone: a file the agent shares (a video, PDF, archive or any file that is not a picture) always shows its file card, with open and download, under the steps and outside the fold, as on the web and Android. Before, the app looked for the call's id inside the file's details, where the hub never puts it, so no card showed; and a share inside a group of steps put its card inside the folded group. Shared pictures stay thumbnails.

## [0.4.134] - 2026-12-14

### Added

- Native iPad and iPhone app, phase 1 (`packages/ios`): ConclaveKit, a Swift port of the Android client (REST, hub identity check, pairing, password login, live socket with replay, paged transcript with `trim=1` and block reads), with its tests; a SwiftUI app with a connect screen and an empty split view; CI on an iPad simulator (`.github/workflows/ios.yml`). Design in `docs/design/IOS-NATIVE.md`.

### Fixed

- Subscriptions: a plan is parked in CLIProxyAPI only when its own usage read from the last 15 minutes shows a full 5 hour, weekly or monthly window. A full window in one response's headers (a 400 for one model, the window starter's ping) never parks it; before, such a header parked the owner's ChatGPT Plus plan while its card showed 0%. A park is lifted at once when no fresh read shows the window full, and signing the plan in again clears it, as Try now and Pause/Resume already did. A parked plan's models stay in the picker, shown as limited with the reset time. When a park is lifted (its reset, Try now, Resume, a new sign-in or a fresh read), the hub reads that plan's models again at once, so its models and short name come back without Refresh models.
- Window starter: a ChatGPT plan no longer shows "No model to ask. Pick one." when its model list came back empty. An empty list now uses the catalog's cheapest model for the vendor. A plan with none of the cheap kinds (only Codex, Pro or Opus models) uses one of its other chat models. "Pick one" stays only for a plan that lists nothing but image or audio models.
- Subscriptions: a ChatGPT plan keeps its models in the model picker when CLIProxyAPI briefly lists none for it (while it registers the account again, or while the hub has parked the plan at a limit). Before, the empty list replaced the plan's models, and a parked plan was left out like a paused one, so a private plan next to a workspace plan of the same email (`andrew/`) showed no models and its window starter had no model to ask. A plan now also hides only what its own model list hides, and a log line about two plans of one email names the plan's credential, not the shared email.

## [0.4.133] - 2026-12-14

### Fixed

- Android: the folder and device chip under the message box shows on a phone again. When the permission mode, folder and device do not fit beside the limits, model and Options, they get a line of their own above them. Before, the right side took the whole width and pushed the folder and device out of view.

## [0.4.132] - 2026-12-14

### Added

- Find new models in Settings > Subscriptions: every 3 hours and after each CLIProxyAPI update the hub reads each account's model list, compares it with the last one, and tests each new model with one 1-token call (at most 10 per run, never on an unhealthy account). A model that works shows in the picker and you get a notification; defaults never change. For a model CLIProxyAPI cannot route yet, the button checks CLIProxyAPI releases, issues and PRs on GitHub (at most 3 models a run) and offers Update CLIProxyAPI, Add by hand or Wait. A release younger than a day, a new major version, or one while automatic updates are off needs a confirm first. GitHub text is treated as data only.

## [0.4.131] - 2026-12-14

### Added

- Model API keys: make your own `cgw_` keys in Settings, Gateway keys, with an expiry (never, a date or N days), a budget per day, week or month (tokens, requests, a share of a plan window; dollars only with paid fallback on), a model allowlist, a network (Tailscale + LAN by default, Any only with remote access on) and pause. A workflow's `lib.exec(cmd, { modelKey: true })` on the hub gets a short-lived job key for the run's model, redacted from its output and revoked when the run ends. When a plan window is 90% used, your own chats go first.
- Several API keys per provider (Anthropic, OpenAI, Google, Z.ai, OpenAI-compatible and others). Add, label, reorder and remove them under Settings > Providers, which shows only each key's last 4 characters and its state. A request moves to the next key when one is refused (401), rate limited (429) or out of credit (402), but never after any output was shown. Members keep their own keys. Web search and providers now share one key pool. Android lists them too. A refused key is tried again after an hour, or at once with Try again.

### Changed

- Subscriptions: the hub now decides alone when a signed in plan is usable. A plan whose 5 hour, weekly or monthly limit is full for more than 15 minutes is turned off in CLIProxyAPI and turned back on at its reset, also after a hub crash. Short per-minute limits never turn a plan off. Plans you paused stay paused, also when you pause one while the hub is updating CLIProxyAPI. Short per-minute limits are left to CLIProxyAPI's own retries (waiting up to 90 seconds); the hub no longer clears its cooldowns and tries once more only, after the wait the limit asked for.

## [0.4.130] - 2026-12-13

- Saved resets: ChatGPT plans show their saved limit resets on Usage and in Settings > Accounts, and Use asks first, warning that a full reset moves the weekly reset date. The hub uses one by itself only when every ChatGPT plan's usage read shows a full window for 2 hours or more, with a notice and an audit line each time; the owner can turn that off ("Use saved ChatGPT resets automatically"). A use with no clear answer is sent again unchanged (same redeem id and reset), so it cannot spend twice. Claude plans get a button to Reset for free in claude.ai Settings > Usage; a failed ChatGPT use offers the ChatGPT usage page.

## [0.4.129] - 2026-12-13

### Added

- CLIProxyAPI on the hub can update itself. Turn on "Install stable releases by itself" under Settings > Subscriptions once; the releases are not signed, so this is your call. It then installs a stable release only when it is at least a day old, only between 02:00 and 06:00 hub time, and never a new major version (that needs a click). The hub checks the release's checksum twice and test-starts it with no sign-ins before it swaps. After the swap it checks your accounts and models and makes one tiny call per vendor. If anything fails then, or calls start failing in the next 30 minutes, it goes back to the old version and never tries that release again. Members' plans move to the new version one at a time, only after those 30 minutes pass. Your sign-ins are never touched.
- The Version row shows the newer release with a link to its notes. Update installs any newer stable release now, and Roll back goes back to the version before.

### Changed

- The CLIProxyAPI update routes moved to `/api/cliproxy/update`, `/api/cliproxy/rollback` and `/api/cliproxy/update/channel` (owner only). `POST /api/subscriptions/update` is gone.

## [0.4.128] - 2026-12-13

### Added

- Sidebar (web, desktop apps and Android): one "Sort and group" control, as on the iPad. Group by Project, Device or Time in every mode, Chat included; sort each group by Last activity, Date created or Name, with Pinned first; Show All, Unread, Running or waiting, or Pinned only. Chat keeps its own choices apart from the other modes. Chats in a project now group under it. All conversations on web gets Sort by too.

## [0.4.127] - 2026-12-13

### Added

- Usage: a By chat section ranks the period's top-level chats by tokens, with every subagent, workflow step and delegated session rolled in, the share, cost, last use and model mix. Filter by model family or plan ("which chat used GPT" is one pick); open a row for its heaviest sessions. Members see only their own chats; incognito chats are one untitled line. Android has it too (GET /api/usage/chats).

## [0.4.126] - 2026-12-13

### Added

- Settings > Subscriptions lets the owner add a model by hand, copy a known model's capabilities, and remove it later. Save checks the model once before saving and needs CLIProxyAPI 8.0.64 or newer. Hand-added models stay in `models.extra.json` and drop out when the upstream catalog adds them.

### Fixed

- Catalog writes use a temporary file and atomic rename, keeping the last complete file if a write fails. CLIProxyAPI 8.0.32 and 8.0.64 do not reload a rewritten file at the same path immediately, so catalog updates keep the existing changed-path upload.
- A broken hand-added models file no longer blocks background catalog updates. Model ids already present on any provider or plan cannot be added again.

## [0.4.125] - 2026-12-13

### Fixed

- ChatGPT plan model lists use the current stable Codex CLI version, cached for a day with an offline fallback. Failed version lookups retry after an hour. Failed model reads now show on the account card without dropping the last good list.
- Requests known to route to Kiro stop after a minute without a first token or 90 seconds of later silence. Normal same-provider retries still work after output, but failover does not. Mixed Claude routes keep their normal deadlines. Stopping a request cancels its timer without failing over. Lifecycle logs show timing without prompts or tokens.
- Kiro sign-in installs plugin 1.0.11 only after its published checksum matches the reviewed platform pin. CLIProxyAPI handles the normal download and verifies checksums.txt itself; a release replaced between these checks is not caught. Kiro and Copilot plugin log lines now reach the hub as warnings with tokens, client secrets and email addresses removed, including escaped JSON messages. Managed CLIProxyAPI connections stop waiting for a TLS handshake after 15 seconds.

## [0.4.124] - 2026-12-10

### Fixed

- Delegate, Task and other new agents stuck at "Starting" for hours on a hub in an LXC container (since 0.4.120). The hub-busy check compared the container's free memory with the whole host's total, so it thought memory was always low. It now reads both from the container, and a new agent never waits more than a minute for the hub.

## [0.4.123] - 2026-12-08

### Added

- Up and Down in the message box walk the messages you sent in this session or chat, like a shell: Up loads the previous one, Down goes forward and then brings back what you were typing. It only takes over from an empty box or an unchanged recalled message (first line for Up, last line for Down), never while the "/" or "@" menu is open. Shift+Up on an empty chat box still edits your last message.
- Skills work as "/" commands on the Chat page and in Chat-mode sessions: the "/" menu lists them under Skills, and `/<skill> [args]` makes the hub load that skill's instructions into the turn, the same text the Skill tool returns. Code and Assistant sessions keep running them through the Skill tool. An agent that disallows Skill gets none.

### Changed

- Codex skills (`~/.agents/skills`, `$CODEX_HOME/skills`, `.agents/skills`, `.codex/skills`) load by default. Codex custom prompts and agent roles still need `compat.codex: true`; `compat.codex: false` turns the skills off too.

## [0.4.122] - 2026-12-08

### Fixed

- Sign in with Google did nothing in the desktop app on Linux and Mac: the webview dropped the Google tab because it opened after the hub answered. The app now opens Google in your browser itself and shows an error if it cannot. Needs this desktop app version.
- Sign in with Google: when the browser blocks the Google page (Safari, phones), Open Google and Copy link buttons show next to the waiting line (Copy link also covers a desktop app whose system browser never opens), so sign-in no longer stalls with nothing opening.

## [0.4.121] - 2026-12-08

### Fixed

- Daybreak on a ChatGPT plan signed in without the account's hardware key ("this session was not authenticated with one of your authorized hardware keys") now says so in plain words, naming the plan, and is not retried on it. The plan is marked until it is signed in again (or for a day): no Daybreak call goes to it, Refusal fallback, limit fallback, Security roles and the model picker skip its Daybreak entry with a one-line notice, you get one notification, and Settings > AI connections > Subscriptions shows "Daybreak needs a hardware-key sign-in" with Sign in again.

## [0.4.120] - 2026-12-06

### Added

- Adaptive agent limits (#419). Workflows, Task and Delegate no longer have a fixed number of agents at once. Each route (a vendor's plans, an API key, a member's own plan) learns how many model requests it takes: up while it answers, halved on a rate limit, cooling only when every plan is at its usage limit. Your own chat turns always go first, and workflows leave a quarter of a route free while you chat. Learned limits survive a restart.
- Overflow across model families (#419). An agent that asked for fast, smart or deep starts on the same tier in another family when its own plans are full or out, and goes back after the reset. A model you named, Same model for all work and a Delegate's model never move. The run view and the Task card say where it ran and why.
- Hub load guard (#419): new agents wait while the hub's CPU or memory is busy, and `server.agentCommands` (default cores x 2) caps the commands agents run on the hub at once. Your own turn never waits.
- Settings > Workflows and subagents: a live Routes table with Reset, overflow settings (family order you drag, never use, pay-per-token keys, wait before switching), hub load, and the old caps as runaway guards.
- Run view: a call waiting on a route says which one and how far back in line, a line sums up what waits and any backoff, and each live run has its own Other families when busy, Priority and At once controls (#419).

### Changed

- Workflow caps mean runaway guards now: no per-run cap unless set, `perProvider` 8 per plan or key (up to 256), `hubMax` 128 live agents (up to 1,024). The first start clears `concurrency` 16 and `hubMax` 64 (the old maximums) and offers Undo; other values stay. `workflows.adaptive: false` brings back the fixed caps of 0.4.116 exactly.

### Fixed

- A subagent with a model you named, or a pinned Delegate, no longer moves to the usage fallback list's model when its plan hits a limit; it tries another plan for the same model or waits for the reset (#419). With `workflows.adaptive: false` it falls back as before.
- The Windows screenshots job really pastes now: it finds the message box by its name, focuses it and waits for the pasted picture's chip, and fails the run when no chip shows. Before, it clicked under the box and the paste went nowhere (#425).

## [0.4.119] - 2026-12-06

### Changed

- Usage puts limits first: one card per plan or key in your route order, each window with a pace tick, "62% used", its reset, and "at this pace, full around 15:10 (est.)" when it would run out early. A card says Next call, Ready, Limited until, Cooldown, Paused or Signed out, and old numbers dim with "last known, 42 min ago". Spend follows as three cards (plan value with what plans saved against API prices, billed, requests with cache hits), then a chart that stacks paid and plan value (hourly for Today) and a breakdown by model, account, source, purpose or device. Recap is gone (web and Android).
- The chat shows the limits of every model family it uses: its own model, the subagents, Delegate jobs and workflow agents still at work, and the plan calls move to next. One small meter per family left of the model picker (on phones the most urgent one and "+N"); a tap lists each plan with its windows, why the chat runs there and where it goes when one runs out. The plan shown is the one the hub keeps the session on. Families the chat does not use do not show (web and Android).
- A line above the composer warns when a plan the chat uses is at the fault threshold or would fill within 30 minutes, with Switch model; it can be dismissed until that window resets. The model picker's plan routes show each plan's fullest window.

### Fixed

- The limit notice in a chat found the wrong plan, or none, when several plans share a provider: the hub now names the plan it waits on.

## [0.4.118] - 2026-12-06

### Fixed

- Updates from Jash: the live "Running …" line under a running turn stays on one line and ends in "…" inside the transcript column, instead of running past it to the page edge with a long command. Hover shows the whole command; a tap opens it in full.
- Updates from Jash: Settings > Import & export: the past chats list keeps room for its scrollbar, so an overlay scrollbar (macOS, Linux) no longer covers the start of the Show buttons ("how").
- Updates from Jash: pasting a picture copied from a web page that left only HTML on the clipboard (Google's "Copy image" at times, Firefox, Safari): a data: picture is attached, and an http(s) one is fetched by the page without cookies when its site allows it. Before, nothing was attached.
- Updates from Jash: on Android, a picture pasted from the clipboard or sent by a keyboard whose provider names no type is attached as a picture, using the clip's own type.
- The Windows screenshots job pastes a "PNG"-only clipboard picture into the composer and saves the shot.

## [0.4.117] - 2026-12-06

### Changed

- Updates from Jash: sending a message jumps to the reply and follows it as it streams, even when you had scrolled up (web, desktop and Android). Scrolling up by hand while it streams still stops the follow.
- Updates from Jash: files open in a viewer made for their type. Markdown is rendered with a Rendered/Source switch, JSON is pretty-printed, CSV and TSV show as a table, and code and text files are highlighted by extension with line numbers, Wrap and Copy. Android renders markdown files with Show source, and opens a PDF shared as bytes in its viewer.
- Updates from Jash: every code and text block has a Wrap button next to Copy. Prose (plain text, markdown, an email or a letter) wraps by default and code scrolls; the choice is remembered per kind (this browser, or DataStore on Android). Wrapped long strings break anywhere. On Android, tool output boxes have the Wrap button too.
- Updates from Jash: opening a Canvas file no longer folds the app sidebar. The block library's toggle has its own icon and says "Show blocks" or "Hide blocks", so it no longer looks like the sidebar button.

### Fixed

- Generated PDFs open in the media viewer again. The hub's page CSP had no `frame-src`, so `default-src 'self'` blocked the viewer's `blob:` iframe; it now allows `frame-src 'self' blob:`. A PDF shared as `application/octet-stream` is typed as a PDF before it is shown.
- Updates from Jash: the model picker no longer cuts rows and headings flat at its edges. The list fades out toward a side that has more, the maker's heading stays on top while its models scroll under it, and the last row has room above the popover's corners. Android's model sheet gets the same soft edges and sticky headings.
- Updates from Jash: Claude Haiku 4.5 shows once in the model picker. CLIProxyAPI lists it only as the dated claude-haiku-4-5-20251001, so it stood as a second "Haiku 4.5" row next to the API key's. A lone dated snapshot now counts as its model, and the plan is a route behind the row.

## [0.4.116] - 2026-11-28

### Fixed

- Workflows on a Windows device use Windows paths. An agent with `isolation: 'worktree'` starts in the same subfolder of its worktree as the run (before, it lost the subfolder), `lib.checkout` makes its folder as C:\Users\you\.conclave\worktrees\...\run-view-1, `lib.checkCitation` accepts files inside the repository (before, every D:\ file was "outside" it), and `lib.exec` cwd, `lib.ledger` and `lib.scope` folders resolve as Windows paths.
- Cloning a GitHub repository on a Windows device works. git for Windows starts the credential helper without the token's file descriptor, so every clone failed with "f get: line 1: 3: Bad file descriptor". On Windows the helper now reads the token from its environment.
- Android: Home's Chat, Assistant, Code switch no longer cuts "Code" to "Co" when the Incognito and Inbox buttons sit beside it. It uses the room between the bar's buttons when the centred space is too narrow.
- The demo hub turns Canvas on for its owner, since a fresh hub starts with it off, so the Canvas screenshots show it again. It also turns off the stuck watchdog, so its workflow run keeps one agent working instead of showing it stopped after 5 minutes, and does not look for updates, whose notice covered the Windows session screenshot.
- The Windows screenshots job builds again: it makes the target folders ort-sys needs, as CI and the release already do.
- The Windows screenshots open the session through Search (Ctrl K) instead of fixed click spots from an older layout, so the session shot shows the session and not Home.
- The Android screenshots script follows the current app: it closes the panel after picking a mode, opens the Inbox from the top bar, and finds a tool line by its file name.

## [0.4.115] - 2026-11-28

### Fixed

- GitHub repo sessions and Run in a worktree on a Windows device build Windows paths. The clone goes to C:\Users\you\repos\owner\name, worktrees and the session's folder to C:\Users\you\.conclave\worktrees\..., and the clone script makes the right parent folder. Before, they got mixed paths like C:\Users\you/repos/owner/name, and a second session on the same repository failed with "is there but is not a clone" because git for Windows prints C:/x. Clean up also matches git's C:/x worktree list to the stored path, and workflow worktrees use the device's path style.

## [0.4.114] - 2026-11-28

### Added

- Android: Settings has Providers (add, replace or remove an API key; a member sees whose key each provider uses and saves their own) and Subscriptions (sign in to a Claude, ChatGPT or Gemini plan through the hub's CLIProxyAPI: the provider page opens in a Custom Tab and its address is pasted back). The empty model picker has an Add a model button that opens Providers.
- Android: web search on or off is in the chat composer's Options, and the chip says "No web" while it is off.
- Android: Jury setup picks the judge, can hide model names from it and lets jurors read files; Debate setup picks its judge.
- Android: Settings, Defaults has the web's rows. The owner gets default agent, device, small, image, image-reading and second opinion models, model tiers, same model for all work, plan resume, spend and time limits, and memory. A member gets only their own defaults and memory, saved on their account.
- Android: the Memory page has Settings for the memory switches.

### Fixed

- Android: Add by address on Friends shows only for the owner (the hub allows it to the owner only).

## [0.4.113] - 2026-11-28

### Fixed

- Opening a Code session no longer freezes the app when the session holds a huge message of yours. An imported message's "[Attached x]" files now show as chips in a session too, as on the Chat page, and a message over 20,000 characters shows as plain text instead of going through markdown (a 1.2 MB imported paste froze the desktop app for minutes).
- A Windows device's folders (D:\x, C:/x, \\server\share) can be checked for git and run in a worktree. `GET /api/worktrees/folder` refused them with "folder must be an absolute path or start with ~/", and git for Windows' D:/x top folder was read as not a repository.

## [0.4.112] - 2026-11-28

### Added

- Settings that needed config.json now have rows in the app, range-checked by the hub (PATCH /api/config refuses a value out of range): model tiers, vision model, limits, prompt cache and When a plan runs out in Defaults; permission and notification timings; workflow caps including auto-approve tokens; GitHub clone and check timings; browser and log settings. A member sees none of the hub-wide rows.
- A phone's Settings index has a search, like a computer's, and remembers whether Advanced is open. Ctrl K finds Modes, Plan order and limits, Secrets, the fallbacks, Security roles, Logs, Reflect, Shares and Shared projects.
- The owner's account menu and the "Something went wrong" screen have Report a problem, which opens Settings > Logs. The Workflows page has a Limits link, and a run waiting for a limit links to the caps. Usage has Change order next to the account limits and shows the default model's own fallback first.
- Android Settings: Hub defaults (Default model opens the model picker; memory switches), one switch per notification category, Hub update available with Update now next to the hub's version, and Hub password in Security. All owner-only.
- Android: the "/" menu now lists the hub's built-in commands (/compact, /init, /clear, /export and more) and runs them on the hub. `GET /api/commands?builtins=1` returns them first, and `/init` now runs on the hub too. On Android, /export opens the share sheet.
- Android: the session sheet has Compact, Share as Markdown and Checkpoints. Checkpoints lists each checkpoint with "Restore files only", which keeps every message. The chat sheet has Compact too.
- Android: a meeting's notes can be selected and copied, with "Save to memory" and "Open as chat" right under them.
- Android: the empty model picker now says where to add an API key or sign in to an AI plan.
- Android: the session sheet has Connectors, to turn the hub's connected MCP servers on or off for that session, and in a Security session "Lane", to change the lane.
- Android: Code's GitHub option can connect GitHub with a token when it is not connected yet, then lists the repositories.
- Android: Friends has "Add by address", to ask a hub by its address (with an email if you like), plus the "Requests by address" switch and your hub's address to copy.
- Android: Jury, Debate and Loop get a chip next to Options to pick the jurors, the two debaters and rounds, or the check command and the most runs.
- Chats have a "/" menu that runs their commands in the chat: /btw, /compact, /rewind, /fork, /export, /new, /model, /cost and /status. A typed "/compact" no longer goes to the model as text.
- Compact is in the context ring's popover, the chat ... menu and the phone chat sheet. Pin to the top is in the chat ... menu and the phone sheet.
- "Ask aside" sits next to Stop while a turn runs, in chats and sessions, and /btw is in the first rows of the "/" menu.
- Checkpoints in the Changes card have "Files only": the files go back to the checkpoint and every message stays.
- A routine whose prompt differs from its template's current one says so on its page, with "Use the template's prompt".
- The Jurors and Debaters popovers have a Judge row, so the judge can change after the start.
- A Code session's "+" has Design direction. A new Code session in a folder without AGENTS.md or CLAUDE.md offers "Set up AGENTS.md" (/init).
- Export with thinking in the chat and session ... menus.

### Changed

- Ultra is a row of its own in Options, next to the styles, instead of under More styles.
- Web search for a chat moved from "+" into Options; off shows "No web" on the chip.
- Modes has its own Settings row under You. Plan order and limits and Secrets moved next to Subscriptions and Providers. Limit fallback is at /settings/limit-fallback (the old /settings/usage address still opens it). Reflect is a page next to Memory in More, and the Memory page has a Settings tab with the memory switches.

## [0.4.111] - 2026-11-28

### Added

- The model picker on web, desktop and Android has a "Use this model for all subagents" switch (Same model for all work) under Effort. It works on open chats and sessions and on a new chat, Code or Assistant start, where it goes with the create call. A member whose account may not use the model sees it off with the hub's reason, and the hub now checks this at session create too.

## [0.4.110] - 2026-11-28

### Fixed

- A Claude plan whose sign-in expired no longer looks like an overloaded server: CLIProxyAPI's `auth_unavailable: no auth available` 503 now counts as a sign-in problem, so the call is not retried four times with backoff; it moves at once to the next account or model in your order, with the notice "Claude sign-in for <plan> expired or is missing. Sign in again in Settings > Models > Subscriptions."
- The cost estimate a task's fallback ceiling checks before a failover now counts the same output cap the request asks for (the model's own maximum since 0.4.108), not a fixed 32K.
- A model that refuses the output size Conclave asks for (a 400 saying `max_tokens` is too large or above the model's maximum) is asked once more with the limit the error names, or the old 32K when it names none, instead of failing the turn. Qwen3.8 Max and Flash now ask for at most 128,000 output tokens, Alibaba's documented "128k", instead of 131,072.
- The GLM PDF transcription tests no longer fail on a host that has `pdftotext` installed: they run with a stub `pdftotext`, so `bun run test` gives the same result everywhere.

## [0.4.109] - 2026-11-28

### Fixed

- A question card no longer stays on screen after its turn was stopped or interrupted by a new message: the hub now closes the question for every app, and the web app refetches open questions when a turn ends or after a reconnect. Answering a question the hub no longer holds (after a stop or a restart) removes the card with a quiet "This request expired" in the web app and on Android, instead of the "question is not pending" error.
- Forget site in a browser profile also clears what a site on its own port stored (such as `localhost:3000`) while a tab on it is open; newer Chrome matches stored data by port.

## [0.4.108] - 2026-11-27

### Fixed

- Replies are no longer cut at a fixed 32K output tokens: a turn may now use the model's own output limit (128K on Opus 5.5), lowered only to what the context window has left. `modelOverrides.<model>.maxOutput` on a provider still sets it. Where a thinking budget is sent (older Claude, Anthropic-compatible gateways, OpenRouter, Qwen, Gemini 2.5), thinking leaves at least a quarter of the reply (16K or more) for the answer and tool calls. A chat reply cut inside its thinking, or with nothing to show, now continues once on its own before the "output token limit" notice.

## [0.4.107] - 2026-11-26

### Fixed

- A long chat with many pictures no longer fails on every model: on every wire, an image over 5 MB of base64 goes as a note, and once a request's images and PDFs pass 16 MB the oldest images go as notes until it fits. PDFs and the pictures in the newest message stay; the stored history keeps everything. A remaining "image exceeds ... maximum" 400 drops the picture and retries, and a request too large ("message size ... exceeds", 413) compacts the chat instead of failing over to every other model.

## [0.4.106] - 2026-11-26

### Added

- Members get their own Settings > Defaults (default model, agent and computer, small and second opinion models, hidden models, memory switches) and Settings > Secrets (their own `${secret:name}` values), saved on their account and used for their sessions; the hub's config and secrets stay the owner's.

## [0.4.105] - 2026-11-26

### Added

- Z.ai: GLM-5.4 (1M context, image and video input) is in the Coding Plan models, first in the default list and the deep GLM; GLM-5.3 moves to smart.

### Changed

- Desktop: Open folder… uses the native OS folder picker for this app's paired computer, then confirms the folder with the existing checks and Add as project. Other devices keep the in-app browser; cancelling keeps the current folder, and a native dialog failure opens the in-app browser with an explanation.

### Fixed

- A picture too large for the model no longer fails the chat or a subagent through CLIProxyAPI: on the OpenAI-compatible wire, as on the Anthropic one, an image over 8000 px a side goes as a note, and for Claude, once a request holds more than 20 images and PDFs, so does one over 3000 px. The stored history keeps the picture. A remaining "image dimensions exceed max allowed size" 400 drops the picture and retries instead of falling back to another model. A full-page browser screenshot of a page wider than 7900 px stops at 7900 px.
- Windows: commands work on PCs without Git Bash, using cmd.exe batch scripts. Quoted paths, multiline blocks, percent variables, exit codes and working-directory changes stay intact; command timeouts stop the process tree.
- The agent is told the device's actual execution shell and Windows command syntax instead of assuming Unix commands.
- Android: opening a very big chat (a 90 MB transcript full of screenshots) no longer crashes the app. It reads the newest 200 messages with large blocks left out, the same paged API as the web, and reads older pages as you scroll to the top. A picture or document a page left out is read from the hub when it shows or when Edit or Retry sends it again, and chat images are decoded at about the size they show.

## [0.4.104] - 2026-11-19

### Fixed

- Windows: the Bash tool runs Git Bash instead of the WSL launcher (`WindowsApps\bash.exe`), found next to git.exe on PATH or in the standard install folders, else cmd.exe. A Git Bash cwd comes back as `D:\x`, and a shell folder that no longer exists resets to the session's folder instead of failing every later call.
- Desktop app: turning "Let the hub use this computer" off and on keeps the same device, so chats keep their folders. A session left on a removed device moves to the same computer paired again at its exact folder.
- Members: model pickers list models a member cannot use under Not available, so a fallback list no longer fails with "You can't use ... on this hub". The web app no longer calls the owner-only MCP, Preview and hub copy routes for a member.
- Pasting a copied picture (from a website, Snipping Tool or a screenshot) works on Windows, in the app and the browser

### Changed

- Pick a folder like in Codex: search, recent folders, and Open folder… with a folder browser; add a folder as a project in one step

## [0.4.103] - 2026-11-19

### Fixed

- Windows: this PC no longer stays offline after sleep or a dropped connection; the app reconnects or restarts its device link. The daemon's hello no longer waits forever on a CLI whose `--version` hangs, a hub ping can no longer freeze its connection loop, only one daemon runs per device, the app restarts a daemon that exited or stayed offline for 3 minutes, and Settings > This computer and the offline line in a chat offer Reconnect.
- A member's move to the hub no longer fails with "unknown device local": in the desktop app it goes to this computer, else it says that code runs on a computer they paired, and the device picker no longer offers the hub to members.

## [0.4.102] - 2026-11-17

### Added

- Settings > Advanced > Workflows and subagents: how many agents run at once, per run, per provider and on the hub

## [0.4.101] - 2026-11-14

### Fixed

- A PDF the model cannot open (encrypted or damaged) no longer fails the chat on every model; its text is sent instead

## [0.4.100] - 2026-11-14

### Fixed

- Claude models a plan can't run (for example Fable or Mythos on a plan without them) no longer show as available on that account. The hub learns it from the plan's refusal or CLIProxyAPI's "not supported" cooldown on that account, lists that account's row under Not available ("Not on the neu plan"), and routes the model to an account that can run it. It asks again after a day, or as soon as the account is signed in again.

## [0.4.99] - 2026-11-13

### Changed

- Web and desktop: shared pictures join the tool pictures as one clean thumbnail row, without big cards and never twice (as on Android)

## [0.4.98] - 2026-11-13

### Changed

- Desktop: questions from the agent show each option with its description, like on phones
- Replies use the full width of the message box

### Fixed

- Setup: an owner who connects only an API key no longer finishes with a default model that cannot run. On Continue, a default or small model whose provider does not work is replaced with that key's provider's models (its smart and fast tiers)
- Home's "Set up later" list shows Defaults again while the default model cannot run. Before, it counted as done on every hub, because the hub always returns a default model
- Hubs that finished the old thirteen step setup no longer get a "Set up later" list on Home after upgrading: their owner already chose. Settings, About still lists every item
- Android: a pinned model your plan stops offering stays under Pinned, marked as not available, and keeps its pin so you can unpin it. Before, it vanished from Pinned and still took one of the 50 places
- Directions that still named the old Settings > Models group (an Android account starter line, the assistant's map of Settings, the Refusal fallback, hidden model, image model and private folder messages, and docs/INSTALL.md) now name Settings > AI connections or Settings > Advanced

## [0.4.97] - 2026-11-13

### Changed

- Setup is four steps instead of thirteen: Welcome, Hub, Connect a model (sign in to one plan or paste one key), and Make it yours (memory on or off, and Security, Canvas or Meetings). Then Chat opens. Extension packs, coding agents, defaults, past chats, devices, notifications and routines are now "Set up later" items: a short list on Home until you hide it, and a group in Settings > About. Nothing is installed without asking, and old setup links still open the matching page.
- The model picker is calmer, on the web and on Android. Effort is one short row with a Reset button. Each model shows its name only; its context, price and abilities show when you hover it (a long press on a phone, which also shows the pin). Models you cannot use, such as one your plan refused or one with no key, wait in a "Not available" fold at the end with the reason, and search still finds them. Same model for all work, Security and Cyber access moved from the picker's Settings drawer into the composer's Options menu, where they belong to that conversation; Settings > Defaults says where they are. Security on is always named on the Options chip
- Android: shared pictures show as clean thumbnails that open on tap, without the boxed card and Open/Save buttons, and never twice
- The composer's "Mode" chip is now called "Style" ("Agent style"), on the web and on Android. Its menu shows Agent, Chat and Plan; Jury, Debate, Loop and Ultra sit under "More styles", which opens by itself while one of them is on. The New session dialog, the phone Options sheet and Ctrl K say Style too; searching "mode" still finds it
- The composer's Agent, Style and Memory chips are now one "Options" chip next to the model, on the web and on Android. It says "Options" at the defaults, or what changed, such as "Plan" or "No memory", with "No memory" always first. The folder and the device are one chip ("~/code/conclave · MacBook"), so the row under the box fits on one line. Bypass always shows as a red chip, also in the Chat style, and the Security lane keeps its own chip next to the permission mode
- Home's "Waiting on you" lists only the requests of the mode you are in, so a Chat Home no longer shows a Code session's command to approve. The other modes' requests become one line, "3 more in Inbox", that opens the Inbox
- The Assistant sidebar has Today, Tasks and Goals rows above Routines, on the web and in the phone drawer (Android has Today and Tasks; it has no Goals screen yet). The More menu drops them, and drops Friends and Remote access, which stay in Settings. Agents, Map and Side by side move under an Advanced fold at the end of More, and the phone More list and Android Settings group Agents and Map under Advanced. Every old link and G key still works, and Ctrl K now finds Today too
- Settings is regrouped into You, AI connections, Assistant, Tools and apps, Hub and people, and Data, with the expert pages (Accounts, Refusal fallback, Usage fallback, Security roles, Gateway keys, Secrets, Logs) in a folded Advanced group at the end. Advanced opens on a click, while you search, or when one of its pages is open. Usage fallback is now named "Limit fallback". Every Settings address stays the same, and searching the old group names (Models, Customize, Platform) still finds their pages

### Fixed

- Android: files the model shares now show in Chat, not only in Code sessions

## [0.4.96] - 2026-11-13

### Changed

- Meetings is an optional feature next to Security and Canvas, in setup and in Settings, Appearance, Modes (web, desktop and Android). It starts off on a new hub and for new people; an account that already has meetings keeps it on. Off hides its sidebar row, its Settings section, the desktop tray items and the Ctrl+Alt+M overlay key, and the hub skips its background work. A link to /meetings says it is off, with a way to turn it on
- The sidebar shows Routines in Assistant mode only; Search (Ctrl K), G R and its link still reach it in every mode. The Android side panel does the same
- Workflows, Memory and Extensions moved into the sidebar's More menu, in that order; their G W, G M and G E keys still work. The phone drawer gained a More row that lists every page
- Android Settings has a Modes list (Security, Canvas, Meetings), saved on the account like the web's
- In Chat the Details column on the right starts closed, so a chat gets the full width. Its toggle (and Ctrl Shift \) opens it, and the choice is kept for chats on this device apart from sessions, which still open with Details shown

### Fixed

- Home's one-time note about optional modes names Meetings too: "Security, Canvas and Meetings can be turned off in Settings, Appearance"

## [0.4.95] - 2026-11-13

### Added

- Desktop app: the Dock icon bounces (macOS) and the taskbar flashes (Windows/Linux) when an approval or question waits for you
- A Files tab in the session panel lists every file of a chat or session, newest first: Generated (shared files, generated pictures, pages in replies), Screenshots (pictures from tools) and Uploaded (your attachments). Pictures and videos are a thumbnail grid that loads as you scroll, other files compact rows; a tap opens the viewer and Left and Right move through the list. A big chat loaded only in part asks the hub for its list (`GET /api/sessions/:id/files`, metadata only).

### Changed

- File cards open on a tap, as on Android: the picture itself, or the whole card of a PDF, video or code file, opens the viewer, and one small download icon replaces the Open, View and Download buttons. The viewer is black and quiet: name, Download, Copy for pictures, a More menu (Open in new tab or Open in app, Jump to message) and Close.
- Import & export moved to Settings (Memory links to it)

### Fixed

- Open and Download did nothing in the Linux desktop app: WebKitGTK drops an `<a download>` of a blob: or data: URL and the app refuses window.open of anything but web links. In the desktop app, on every OS, downloads now go through the app, which saves to Downloads under a name that replaces nothing and shows "Saved to ~/Downloads/..." with Show in folder; Open in app hands pictures, video, PDF and text to their default app. A file over 100 MB is not saved through the app; a toast offers to open the chat in the web browser instead.
- An approval that expired or was cancelled (for example while a chat waited out a usage limit) no longer stays on screen as 'Waiting' with 'approval is not pending' when pressed
- Files the agent shares show under the collapsed work row in Code sessions, instead of only inside it

## [0.4.94] - 2026-11-13

### Fixed

- Windows desktop app builds again (v0.4.93 shipped without Windows installers)

## [0.4.93] - 2026-11-12

### Added

- Pictures from tools show in the transcript. A screenshot from the browser, a Read of a PNG or a notebook plot now shows as a thumbnail row under its tool row, outside the fold, on desktop and phone, in Code sessions and chats. The pictures stay inside the open fold too. Thumbnails load only when they scroll into view. Settings > Appearance > "Show pictures from tools in the transcript" turns the row outside the fold off; it is on by default.
- A new full-screen media viewer for file cards, generated pictures, attached pictures and pictures from tools. It has a dark, blurred backdrop and a slim top bar with the name, type and size, plus Download, Copy (pictures), Open in new tab (not in the desktop app) and Close. Escape or a click on the backdrop closes it. The arrow keys or a swipe move between the media of the same conversation. Pictures zoom with the wheel or a pinch, a double-click toggles fit and 100%, and a drag pans. GIFs animate, video and audio use the browser's controls, a PDF opens in the built-in viewer, and text and code files show with the code highlighter. Focus stays inside and goes back to the thumbnail on close, and reduced motion is respected. File cards get a View button for every type the viewer shows.
- Android: shared and generated files (pictures, GIFs, videos, PDFs, text and code) open in a full-screen in-app viewer with swipe between a message's files, zoom, and Share, Save and Open with; pictures a tool returns (browser screenshots, a Read of a PNG) show as thumbnails under its row, behind a new "Show pictures from tools in the transcript" setting (on by default)

## [0.4.92] - 2026-11-12

### Fixed

- The verify gate no longer reports 'py_compile still fails' for a Python file the agent deleted

## [0.4.91] - 2026-11-11

### Fixed

- Long chats with many pictures no longer fail on Claude with 'image dimensions exceed max allowed size for many-image requests'; oversized pictures are left out with a note once a request holds more than 20

## [0.4.90] - 2026-11-11

### Fixed

- Claude Fable 5.2 on Claude plans: CLIProxyAPI 8.0.64 (Claude Code 2.1.321 baseline)

## [0.4.89] - 2026-11-10

### Fixed

- A Claude per-minute rate limit ("This request would exceed your account's rate limit", or CLIProxyAPI's "All credentials ... are cooling down" around it) no longer parks sessions for hours. The call retries in place with backoff for up to 3 minutes, honouring Retry-After and the per-minute reset headers, and clears CLIProxyAPI's cooldown on the account before each retry. When retries run out it moves to the next account or fallback, else the turn stops with "Stopped: still rate limited after 3 minutes. Send again or wait a minute." A session parks for the plan's window only when Anthropic names the 5 hour or weekly window, or the plan's own usage read says it is spent; a model's own window (7d Fable) parks only that model's sessions. Two sessions hitting the limit together on one plan get one hint to run fewer at once, and memory extraction tries once more a minute later instead of dropping the turn.

## [0.4.88] - 2026-11-09

### Added

- Claude Fable 5.2 and Claude Mythos 5.2: in the model list with their prices ($8 in, $40 out per million tokens), image input and effort levels, also on a Claude plan through CLIProxyAPI. "fable" now names Fable 5.2. Their requests ask the API to drop thinking from an edited history instead of failing, and a turn that still gets "The block is bound to a different conversation" retries once without the old thinking. The security exploiter tries Mythos 5.2 before Mythos 5.1.

## [0.4.87] - 2026-11-09

### Changed

- Attach any file type, and any number of files, in one message. The web app uploads each file on its own (up to 500 MB each, `server.uploadMaxMb`), so the 15-file cap is gone. Pictures, PDFs and text the model can read go inline up to a budget; everything else (APKs, binaries, databases, .exe files) is saved to `uploads/` in the session's folder and the model is told the path, type and size so it can open it with its own tools. Each file's chip says "sent" or "saved to uploads/", in Chat and in Code sessions on desktop and phone; past six files the rest fold behind one "N more files" chip. In Chat, a saved file says it can't be opened there, with a button to start a Code session on it.

## [0.4.86] - 2026-11-09

### Added

- Several keys per web search engine. Settings, Web search lists each engine's keys as rows with a label, the last 4 characters and a state (working, out of credit until a time, rate limited, rejected), each with Test and Remove, drag or up and down to reorder, and "Add another key" that saves only with the Save button. When an engine answers 401, 402, 403, 429 or a credit error, WebSearch marks that key and runs the same call once more on the next one: a 429 cools off for a minute (or until Retry-After), out of credit waits until the next day UTC (or the engine's reset header), and a rejected key waits until it is replaced. In Automatic, an engine with every key down is skipped for the next one with a key. When nothing is left the tool says so once ("All Brave Search keys are out of credit (2 keys); add one in Settings > Web search") and the loop guard stops WebSearch for the rest of the turn. An existing key is key 1 as it was. Logs name the key's label, never the key. Members keep their own list in their own account. `conclave secret search.brave --add --label "card 2"`, `--list` and `--index N --delete` manage the list from the CLI. Provider API keys (Settings, Providers) still take one key each.

## [0.4.85] - 2026-11-09

### Fixed

- Optional modes: an upgrade never turns Security or Canvas off. Only a hub whose database is created new starts its owner with both off; before, an unused hub from before accounts (no sessions yet) counted as new. Canvas opened by a link while it is off lists its programs and workflows on the page, since the sidebar then lists Chat. Android reads `/api/me` once for the whole app and decides with one rule, `Start.modeOn`, which hides the side panel's Canvas row and the model picker's Security switch.

## [0.4.84] - 2026-11-09

### Added

- Security and Canvas can be turned off. Settings, Appearance has a Modes group with a switch for each, and setup asks in a new Modes step (Chat, Assistant and Code are always on). The choice is saved on the hub per account, so a member chooses their own and every device agrees. A new account starts with both off; an existing one keeps both on, and Home says once that they can now be turned off. A mode that is off leaves the sidebar icons, the phone's mode picker, Home, the command palette, the model picker's Security switch, Settings' Security page, the "Open in Canvas" links (the run summary stays) and, on Android, the side panel's Canvas row. Its sessions and files still open: a link to a hunt or to Canvas while it is off shows "Security is off in Settings" (or Canvas) with Turn it on. The hub still serves both modes either way.

## [0.4.83] - 2026-11-09

### Fixed

- A chat no longer gets stuck on "Could not process image" after a picture the model can't read. The hub checks every attached picture by its bytes: a wrong declared type is corrected, and a HEIC, AVIF, TIFF or BMP is refused with "<name> is a HEIC picture, which models can't read. Save it as PNG or JPEG and attach it again." The web and desktop apps turn such pictures into PNG first when the browser can draw them, and Android sends a HEIC as JPEG. Before each request an image whose bytes are not JPEG, PNG, GIF or WebP (also in a tool result) goes as a note instead. When the API still answers "Could not process image" (or OpenAI's "Invalid image"), the newest picture is taken out of the history, the turn says "An image could not be read by the model and was left out: <name>." and retries once, so a chat that is already stuck frees itself on its next send. Read refuses a file that is not really a supported picture.

## [0.4.82] - 2026-11-09

### Fixed

- Pasting a screenshot in the Linux desktop app attaches it. WebKitGTK hands the page a screenshot paste with no file, and the app only read the clipboard on macOS; now it reads the GTK clipboard on Linux too (a picture comes as PNG, copied files as files). Needs the updated desktop app.

## [0.4.81] - 2026-11-08

### Fixed

- The folder pickers no longer accept a folder that does not exist. A typed or chosen path is checked on its device; a missing one shows "No folder at <path> on <device>" under the field, keeps Choose and Start off, and offers Create folder. Recent folders that are gone are marked "missing". An offline device says the folder can't be checked and needs "Use anyway". The hub refuses a new session with a missing folder (400, same words), so no client can skip the check. The Android folder sheet does the same.
- Android: a new chat no longer shows the prompt sent from the last one. The composer's field was saved UI state and outlived the clear after Send; it now starts from its own chat's draft only.

## [0.4.80] - 2026-11-07

### Changed

- The model picker's foot is one Settings row instead of the Same model for all work and Security switches with their help text: it names what is on ("Settings: Same model") and opens in place to show the switches and Cyber access, so the model list keeps its room.
- The sidebar's header has the five mode icons again (Chat, Assistant, Code, Security, Canvas), the open one raised; the phone keeps the one picker that names the mode.

## [0.4.79] - 2026-11-07

### Changed

- The model picker has provider tabs (All, Anthropic, OpenAI, Google, Z.ai, Local, Coding agents, Other; only tabs with models show) under the search. It lists Pinned, then Recent, then the tab's models. Models you cannot use say why. Each row shows tier, context, price or "plan", and vision, tools and thinking. Pins are saved on the hub per account, so every device sees the same ones.
- The model picker's provider tabs show each maker's logo instead of its name (the name is the tooltip and what screen readers say); All stays a word, and Local, Coding agents and Other get plain icons. On All, each row shows its maker's logo instead of the maker's name. The list goes by maker, then by model family, with a small heading per family and the strongest family first: Mythos, Fable, Opus, Sonnet, Haiku for Anthropic; GPT, then mini and nano, o-series and Codex for OpenAI; Gemini Pro, Flash, Flash-Lite for Google; GLM by size for Z.ai. Inside a family the newest version comes first, and a model you cannot use comes last. Effort is back on top of the picker, above the search. Android gets the same logos and family headings.
- The composer has compact chips under the message box: agent (Code), mode (Agent, Chat, Plan, Jury, Debate, Loop, with Ultra under a rule), memory (Memory, Memory use only, No memory) and the model. "+" now holds only attachments and add-ons (web search, a folder or GitHub repository, a worktree, a design direction); the device is the chip at the left whenever there is more than one place to run. The status line under the composer is gone: the model chip's tooltip, the context ring and the session panel show the model, context left and cost. Phones wrap the same chips under the box. Android gets the same picker tabs and hub pins, and the same chips.

## [0.4.78] - 2026-11-07

### Changed

- Sidebar group headings (Today, This week, a project or device name) are bold in the full text colour and a little larger, so they stand out from the session rows on the web, the phone and Android.

## [0.4.77] - 2026-11-07

### Added

- Notes: one to-do list per account, shown as a slim line at the top of every Chat and Code conversation ("3 to do: Call the bank"). It stays hidden until you pick Add a note in the chat's menu. Click or tap the line to open a short checklist: add, check off, edit, delete, and drag to reorder on desktop. Escape folds it back. Notes are tasks with the `note` label, so they also show on the Tasks page and sync to Android, and each member has their own. A checked note leaves the line after a day and stays on the Tasks page as done. Android shows the same line on the chat screen: check notes off there, and Add a note opens a sheet.

### Changed

- The session panel lists its cards as Settings lists things: one row each with a label, one value and a chevron, all closed at first. Context reads "5%, 345K tokens, $0.71" on its row, and the card order is Context, Environment, Plan, Changes, Outputs, Background tasks, Connectors, Memory used. Environment says "offline" only when the device is.
- Sidebar and drawer session rows show the title only, with "running" or "waiting" as a word when it matters, instead of the device name and a coloured dot. The device is in the session's header and under Group by Device.
- The mode switch in the sidebar header and the phone's drawer and Home bar is one picker naming the mode ("Code"); its menu lists all five modes with a line each, so Security and Canvas are no longer cut off on a phone. The folded sidebar keeps its icons.
- Preview and Open in Canvas over a Code session's box are quiet text buttons, no longer outlined pills.
- A Workflow row in the transcript no longer draws its phase meters and agent counts under it; they are at the top of the opened row. A run that ended with a failed agent says so on its row ("done in 33m, 1 failed", in amber).
- The live line under a running turn no longer shows tokens per second; the header already shows the running time.
- Home on a phone shows one line under the greeting instead of up to four: what waits on you ("4 need you, 2 proposals") in amber, else the next event, else learnings to review.
- Canvas lists its files once: in the sidebar on a desktop (the start page points there) and on the page on a phone. Programs group by folder only, in the normal font.

## [0.4.76] - 2026-11-07

### Changed

- Home in Chat, Code and Security no longer shows the day: the calendar, tasks, the plan and calendar proposals stay on Assistant's Home only. This holds on the web, the phone web app and Android. What waits on you still shows in every mode.
- Sidebar group headings (Today, Yesterday, This week, Older, and project, device or Delegated work when grouped) now read as section labels, not rows: smaller semibold text in the muted colour, more space above, and no row hover fill. They are level 3 headings with a fold button. Same in the phone drawer and the Android side panel.
- Setup opens on one clear choice: Set up a hub (this computer, or the server it reaches, runs Conclave for you and your devices) or Connect to an existing hub (this device is a client, which opens the Connect screen). A hub on this computer, such as the desktop app's, gets no client choice. The desktop app's first page says the same: Connect to an existing hub, or Set up a hub on this computer.
- Setup wording is shorter and plainer: step titles are nouns (Hub, Subscriptions, API keys, Devices, Setup complete), each step has a one line description, and the Providers step is now API keys (pay per use), apart from Subscriptions (sign in with a Claude, ChatGPT or Gemini plan). "Reach it from your phone" is now Remote access.
- The first screens after setup use the same plain wording: Home's empty Running, Limits and first-day notes, the empty chat and session lists (sidebar and phone), and the Providers, Subscriptions, Notifications and Remote access intros in Settings.

### Fixed

- After choosing to set up a hub, the Hub step no longer offers to connect to another hub.
- The Hub step's name field starts empty on a new hub. It used to show a person's name as its placeholder ("Kai Ahir") and fill in the name the hub already held (the hub's greeting name, or the owner account's display name from a restored backup or someone else's hub). Run again on a hub that finished setup, it shows the owner's own name.

## [0.4.75] - 2026-11-06

### Added

- `conclave run --incognito` runs one turn in an incognito session (memory "Use only") and deletes it when the run ends, so quick model test chats leave no history. `--memory off|use|save` sets the session's memory setting for any `conclave run`.

### Fixed

- A provider API key no longer saves on paste, on blur or when a password manager fills the field. The row has a Save button (off while the field is empty or holds the key just tried) and Cancel; Enter still saves. API key and token fields across Settings, onboarding, Extensions and Memory connections now tell password managers (1Password, LastPass, Bitwarden, Dashlane) to skip them, so a filled password is never taken for a key.

## [0.4.74] - 2026-11-06

### Added

- Security switch (web and Android model picker, next to Same model for all work): `chat.security` on loads the `security` agent and arms the scope guard, off restores the previous agent; Task and Delegate children carry it and stay under the same scope. Role routing for `sec-*` roles via config `security.roles.<role>.{model,fallback}` (owner-named model, then Same-model pin, then the Roles table, then the role profile, then the parent model); members route only to models their account may use. A pure lane detector sets the lane from the first message; the web lane chip under the composer shows it with alternatives and each lane's routing line, and every lane change is logged. A session created with `chat.security` gets `scope.yaml`, `targets/` and `playbook/` when missing (#271).

## [0.4.73] - 2026-11-06

### Added

- Canvas opens on a blank canvas, like ComfyUI. With no last file, Canvas makes a
  blank program (`untitled-N`) in your Canvas folder on the hub and opens it. New
  is in the Canvas top bar's file menu, the start page and the sidebar list, with
  New in folder..., New workflow and Rename. The empty canvas shows a hint, opens
  the library, keeps Run off until there is a block, and has a Describe it box
  that asks the agent to build the blocks; once sent it folds to a Building chip.
  A program with one phase or none draws no band, so its blocks sit on the bare
  dot grid. Ports take a 44 px press on touch screens. Members pick a folder on
  their own computer, and are told in plain words when they pick the hub. The
  Android app's Canvas list has New too, then opens the file's canvas with Open
  on web to edit.

## [0.4.72] - 2026-11-06

### Added

- Security mode approval grants and egress gateway (#271, PR 1b): `lib.approve({ grant })` asks the owner "Allow live requests to <host>?" (Grant for 24 hours or Deny) and stores the grant in kv `security.grants` for the hunt, capped at 500 requests and the scope's rate. A per-hunt forward proxy in the hub is HTTP(S)_PROXY for the hunt's Bash and its workflow `lib.exec` (the validator): lab hosts pass, in-scope hosts need a live grant, every request is written to `findings/<t>-hunt/egress.log` and counted on the grant. The composer shows a Live chip with the grant's use (under the box on the phone); its menu revokes it. A revoked or expired grant also closes its open HTTPS tunnels. The gateway sends the checked host as the Host header and checks the decoded path, so another vhost or a %-encoded out-of-scope path cannot slip through. The scope guard asks before a command that turns the proxy off (`--noproxy`, `unset HTTPS_PROXY`, `env -u`, `NO_PROXY=`), grant or not. Members stay lab-only: their hunt shell gets a gateway that passes no live host.
- Security mode roster: nine `sec-*` subagent profiles, offered by Task and Delegate only when `chat.security` is on; each role's MCP tools narrowed to the ones it needs (read-only roles get no network tools); a member's role runs on the member's own chat model; Delegate walks a role's fallback list like Task; per-role default and fallback models, a group label in the Agents list, the main security agent's scope-guard and refusal-fallback frontmatter, and eleven in-scope hunt skills. The scope-guard recipe is provided by Security mode PR 1; this roster alone does not authorize live traffic (#271).
- Security mode, PR 6 (#271): the `security-hunt` library workflow, with source, web and variant lanes. It parses the target's `scope.yaml` first and stops when the file is missing, invalid or expired, or a live host is outside `in_scope`. It reads the findings ledger, playbook, catalogue and `PARKED.md` before any hunter, then runs recon, three `sec-hunter` routes until two rounds find nothing new, citation and dedupe filters, and one `sec-refuter` call per lead. Before any live host it asks for an approval grant (the SecurityGrant card of PR 1b) naming the hosts, accounts, request budget, rate, the scope file and an expiry of 24 h. One grant covers later leads on the target; without one the lead is parked as partial. `sec-validator` runs the lane oracle (lab stack at the shipped version, a two-tenant Caido replay, or a fix-separating rule first), with negative controls, 3 of 3 runs. A lead is confirmed only in script code, when the validator reports it reproduced, that oracle passed, and a `RESULT.txt` in the hunt's findings folder holds the lead's marker with a nonce fresh to this run, so a file left by an earlier run never confirms. Refuter votes and agreement never confirm. A source lead only the live host can prove moves to the web lane, and the move is logged. Then come the 7-Question Gate, the ledger and `ledger.jsonl` written last, one question for catalogue changes, and `sec-reporter` drafts. Each lead shows in the session as a finding card with its evidence, the refuter's votes and the untested assumptions. Roles go by agent type, so routing and the same-model pin choose the models. New workflow helpers: `lib.approve(text, { grant })`, the same grant path as `lib.approve({ grant })`, which resolves to the stored grant; `lib.scope`; and `lib.notice`, which shows a finding as confirmed only with 3 passing oracle runs.
- Security mode, PR 1 (#271): the `scope-guard` recipe. An agent that lists it in `recipes:` gets an in-hub PreToolUse guard on every network-capable call (Bash curl/wget/nc/nmap/python and raw IPs, WebFetch, browser tools, any MCP tool with a URL or host, Caido send/batch/replay, and Delegate briefs), for itself and every Task or Delegate session it starts. It reads `scope.yaml` and `targets/<t>/scope.yaml` in the hunt folder on the session's device: lab networks (named docker networks only, never IPs or ranges) pass, out-of-scope hosts and paths are refused, in-scope hosts need a live approval grant (24 h, 500 requests at most) or your answer, unlisted hosts ask, and no scope file asks. WebFetch to a live in-scope host and Caido `race_window_send` to anything but lab are refused; members are lab-only. Grants are read from the hub's store (`security.grants`); issuing them comes in PR 1b. Listed in Extensions > Hooks > Built in. The guard also covers workflow `lib.exec` and `lib.capture`, Capture, ReadPost and SaveInspiration (refused for in-scope hosts, like WebFetch), ScheduleRoutine and WatchCreate (in-scope hosts refused: they run later, outside the guard), bash `/dev/tcp`, socat, hosts in shell variables, and asks before a file tool or a writing command changes a `scope.yaml`. Lab entries must be named `sec-lab-<target>` with no dots, and hosts match across spellings (trailing dots, punycode, numeric IPv4, `lab\@live` URLs).

### Changed

- Incognito moved out of the composer's "+" menu to the top right of a new chat and a new Code session (web, phone web and Android). Off it is a plain icon; on it is highlighted, the memory setting sits beside it (Use only by default, or Use and save, or Off) and a line says what is not kept. It goes once the first message is sent, and the conversation keeps its Incognito mark. Without incognito, "+" still holds the memory setting. Ctrl/Cmd+Shift+N opens a new incognito chat in the desktop app (browsers keep that key for their own private window).

### Fixed

- Copy buttons (code blocks, messages, links, the webhook address, the last code block shortcut, the meeting overlay) copy on Linux and over plain http again. They used only `navigator.clipboard`, which is missing over http on a LAN address and often missing or refused in the Linux desktop app (WebKitGTK), and still said Copied. They now fall back to a hidden textarea and `execCommand('copy')`, then in the desktop app on Linux to the new `copy_text` command (GTK clipboard, focused window only). Copied shows only when the text was copied; otherwise a toast says "Could not copy. Select the text and press Ctrl+C."
- The Map no longer drops your own finished chats on a busy day. Hundreds of finished subagent, workflow agent and jury sessions filled its 80 places, so chats came and went. A child that finished without an error, whose parent is on the map, now folds into that parent: the node says "12 agents done", its usage includes theirs, and the detail panel lists them under Finished agents. Live and failed children stay nodes of their own. When the map still has more than 80 nodes, it keeps live work first, then the chats and sessions you started, then workflow runs, then children. A replay folds the children that had finished by then.

## [0.4.71] - 2026-11-05

### Added

- Canvas: when the open run has a failed block (or, with none failed, a running one) off screen, the top bar and the phone bar show Go to failed block or Go to running block. It pans to the block, selects it and pulses it once in the minimap. The first view still opens on the start of the graph at a readable zoom.
- Workflows: lib.panel and lib.judgePanel spread their voters round robin over the distinct usable models of `tier` (default deep) when the script sets no `model`, so voters do not share one model's blind spots; one model when only one is usable, and `models` pins the list. A member's voters use only their own keys and plans. Each verdict has `untested` (assumptions the voter did not check); panel() returns `models` and `sharedUntested`, and a finding whose confirmers all share an untested assumption comes back with confidence low and flag `agreed-without-evidence`. The run log names the model of each vote. bug-hunt, review-changes and security-audit now pass `tier: 'deep'` instead of `model: 'deep'`.

### Changed

- Extensions > Hooks no longer warns when two plugins both add a SubagentStart hook: both run, which is normal. It warns instead when one plugin registers the same command twice on one event and matcher.

### Fixed

- The session list, the sidebar, the command palette and phone Home no longer lose older chats on a busy day. The apps loaded the newest 500 sessions of any kind, so hundreds of subagent and workflow sessions pushed top-level chats out, and the title filter said "No session title matches" for a chat that exists. The web and Android apps now load every top-level session page by page (`parentId=none` with `offset`), plus open delegated work for its group; a session's subagents load when it opens, and a link to one not loaded yet is fetched by id. A filter also says how many archived sessions match, one tap from the archive.

## [0.4.70] - 2026-11-05

### Added

- Canvas's run queue lives on the hub: Queue run while a program or workflow runs waits per account and per file, and the hub starts the next one when the last ends, with no app open. Queued runs survive a hub restart; a program run a restart cut reads failed with the reason. New routes GET and POST /api/canvas/queue and DELETE /api/canvas/queue/:id; the Queue tab reads them (#250).

- Canvas on the Android app, read only: a Canvas row in the side panel lists programs by folder, your workflows, library workflows and recent runs. A file opens as its blocks in run order under their phases, lit by the last run (queued, running with its time, done with its short value, failed with its error, skipped or cached), with Run, Stop and Open on web; a live run is read again every 2 s (#250).

- Canvas node menu: right-click a node, or long-press it on touch (iOS Safari too), for Rename, Duplicate, Delete, Open in code and Run from here (a workflow node the last run reached). On Android, Canvas gets Queue next to Stop while a run goes on, a queued list with Cancel, and the launch form for a workflow's declared args before Run or Queue (#250).

- Canvas runs programs and workflows: Run (Ctrl/Cmd+Enter) asks for a workflow's declared args, then the canvas shows the live run in place, with each node queued, running with its time, done, failed, skipped or cached, and short values on the wires. Stop aborts it; while it runs, Run becomes Queue run, and the Queue tab lists queued runs with Cancel. A failed node shows its error, Re-run from here (workflows) or Re-run (programs), and Ask the agent. The new Agent tab next to the inspector continues a Code session in the file's folder with the file, the selection and the last error attached, and the canvas reloads when the agent is done. Delete now removes workflow nodes too, with Undo. Reopening a file shows its latest run (#250).

- Settings > Secrets, for the owner only: add, replace and delete the named secrets that `${secret:name}` reads in MCP servers and other settings. The list shows each name, its first 4 characters and when it was set, never the value; names other pages save (web search keys, plugin settings, the GitHub token and the rest) are listed read-only with where they are set. `GET /api/secrets` returns names and metadata only, to the owner only. The MCP server form says "Missing." when a `${secret:name}` it uses has no saved value (#266).
- `conclave secret set <name>` saves a named secret for `${secret:name}` (input hidden, or `--value`; `--delete` removes it). `conclave secret <provider>` still saves a provider key, as before (#266).

- Same model for all work: a switch in the model picker, on the web and on Android. When it is on, Delegate, Task subagents, workflow agents and their own subagents, at any depth, run on the conversation's current model instead of each agent's default or tier. A model you name still wins, and the usage and refusal fallback work as before. The switch is per conversation, off by default, and a small dot on the picker shows it is on. Routines do not inherit it, and a member can pin only to a model their account may use.

### Changed

- Canvas is the one graph. A workflow run page shows a short summary (state, time, cost, the failed step and its error) with Open in Canvas instead of the List / Graph switch, a Code session's Blocks button is now Open in Canvas, and old links to `/workflows/graph/<id>` or `?view=graph` open the file in Canvas. While Ask the agent works, the canvas shows each edit as it lands instead of waiting for the turn to end. On a phone, the Run button becomes Stop and Queue while a run goes on (#250).
- Extensions > Hooks lists every event Conclave fires, grouped Before, After and Other. Each event says in one line when it fires, and opens to what its stdin holds, what exit 0, exit 2 and other exits do, and the stdout JSON fields Conclave acts on there. Under it come its problems, then each matcher with its handlers: source (Conclave config, project `.conclave`, Claude Code `~/.claude`, plugin), on or off, timeout and command. Handlers Conclave owns have Edit and Delete; the rest say which file to edit or link to turn their source off. An event with no handlers is one compact row that opens (#268).
- A new hub turns Claude Code compatibility (`compat.claudeCode`) on only when `~/.claude` has skills, agents, commands, plugins or hooks to load, and saves that choice once. Existing hubs keep what they had (#268).

### Fixed

- The MCP server form's "reads a secret saved in Settings" hint pointed at no page; it now links to Settings > Secrets. `PUT /api/secrets` refuses a new named secret whose name is not 1 to 64 lowercase letters, digits, dots, dashes and underscores (#266).
- Claude Mythos 5.1 shows and answers on Claude plans. CLIProxyAPI's catalog does not list it yet (no release up to 8.0.57 does), so with a Claude account signed in, the CLIProxyAPI the hub runs gets the Claude models of Conclave's catalog it lacks. A model your plan refuses (403, 404, "not available") is greyed out in the model picker with the reason instead of failing every turn; Refresh models asks again. An external CLIProxyAPI's catalog is left alone.
- `lib.fence(text)` with one argument in a workflow script now fences that text. Before, the text became the label and the next agent read "undefined" in place of the earlier agent's report.
- Discover and the catalog no longer fail as a whole when a settings file has a malformed hook entry (an event mapped to `{}` or a string, a group with no `hooks` list). The entry loads as nothing, and an item whose installed check throws shows as not installed (#268).
- Hook problems read in plain words, sit at the top of their event with the file and Open file, and a Fix applies the hub's own repair to that one entry after asking (`POST /api/hooks/fix`). Two plugins that both add text to every subagent get a warning on SubagentStart (#268).

## [0.4.69] - 2026-11-05

### Added

- Canvas edits programs and your own workflows, so Canvas is no longer read only: drag a block from the library onto the canvas, wire an output to an input, shift-click or Ctrl/Cmd-drag to select several, Delete, copy and paste within one file, double-click a title to rename, and change settings in the inspector. Every edit saves to the file at once, with Saved, Saving or "Not saved: <reason>" and Undo and Redo (Ctrl/Cmd+Z, Shift+Z) in the top bar. Ports are typed: a wire that cannot run is refused with a short reason, and the hub checks it too. If the file changed on disk, Canvas reloads it and tells you instead of writing over it. On a phone, long-press empty canvas to add a block and drag from a port to wire. Library workflows offer Duplicate to edit (#250).
- Reflect has a Learnings section. Corrections, preferences, "remember: ..." and praise you type in chats and code sessions are caught by a quick check, then one batched call on your own small model keeps lasting lessons and drops one-off instructions, questions and vague feedback, in any language. Each waits with the exact quote, its chat and a count of repeats; Save writes it as a memory fact, into the agent's instructions, into a trusted project's `CONCLAVE.md` (diff shown first), or into the Pitfalls of the learned skill that was running. Edit and Skip are per item; near memories can be merged. Nothing is written without a press. Skill ideas looks at your last 14 days for repeated requests and drafts a skill or routine to save. Incognito chats, subagents, routine runs and other people's messages are never read; what memory extraction already saved is not queued again. Home shows a line when learnings wait, on the phone too, and the Android app lists them with Save, Edit and Skip.

### Changed

- Reflect is rebuilt as a report per account for the last 7 days, 30 days, or 3, 6 or 12 months: headline numbers, what you worked on, a when-you-work heatmap, the four AI Fluency habits with examples from your own sessions, models and agents, fun stats, suggestions, and a question that opens a new chat. Numbers come from SQL; one pass on your own small model over session titles and summaries writes the words. Cached per range, made again weekly or on Refresh. Incognito and health-related sessions are left out. The old recap and Summarise endpoints are replaced by `GET /api/reflect/report` and `POST /api/reflect/report/refresh`. Models show the model picker's names, and the Android app shows the report too.
- The terminal chat (`conclave`) is quieter and closer to Claude Code: a one-line start line instead of a box, one status row under the input (model, context left, cost; the permission mode only when it is not the default), tool calls as `● Read(path)` with a short `⎿` result, a single spinner in the terminal's own dimmed color with a verb, time, tokens and "esc to interrupt", errors and interrupts as one `⎿` line, and permission prompts as a small numbered menu (the old y/s/a/n/d keys still work).
- ctrl+o opens the whole transcript on its own screen, every tool output and thought in full and only the rows in view drawn: arrows, PgUp/PgDn, g/G to scroll, q, esc or ctrl+o to go back to the chat with the scrollback as it was.
- Shift+enter adds a new line in terminals with the kitty keyboard protocol, and in tmux with extended-keys on; elsewhere in tmux the hint row says "alt+enter or \ for newline" until it is seen. A long paste (over 10 lines or 800 characters) shows as "[Pasted text #1 +N lines]" and is sent in full; backspace removes it whole. `@` completion searches the whole folder fuzzily, and `?` on an empty prompt shows the keys. `/help` is a short list with its keys in aligned columns.
- The /model, /sessions, /mode and other pickers are a plain numbered list with a `❯` marker, like the permission prompt; a number picks a row. Long hints in the pickers and the slash list end at a word with an ellipsis. Numbered lists line up past item 9. Quitting leaves only the transcript and one line with the session id and how to resume it.
- Code blocks have no background and use the terminal's own colors, so they read on light and dark themes; long code lines wrap under their indent. Links are clickable where the terminal supports it. Diff lines are cut to the terminal width.
- Long streamed answers print as they come instead of waiting behind "more lines above". Resizing or ctrl+l redraws only the input area and never prints the transcript again, and only changed lines are redrawn (less traffic over SSH and in tmux).

## [0.4.68] - 2026-11-05

### Added

- Incognito chats and Code sessions, on the web and Android: turn it on in the "+" menu of a new chat or Code session (`incognito: true` on `POST /api/sessions`). The conversation shows an Incognito mark, and its pushes say only "Incognito session". It is kept out of the sidebar, search, SessionSearch, Home and day plan, Reflect, recaps, the map, exports, forks and shares. It is hard-deleted, with its outputs folder, when it is closed, when a new chat or session starts, after 12 hours idle, and at hub start. The delete runs with SQLite `secure_delete` on, then checkpoints the WAL. Usage keeps tokens and cost only. A new memory setting, `chat.memorySave: false` ("Use only"), reads memory but saves nothing. Incognito sessions use it by default.
- Canvas, a fourth mode next to Chat, Assistant and Code: programs (`flows/*.flow.ts`) and workflows open full screen as blocks, with the node library (fold it from the top bar; it starts folded on a run), a faint dot grid, a minimap, an inspector column that never covers the canvas, and Output, Logs and Queue under it. A live or finished run shows each block's state; a phone opens on the running or failed block. A computer opens a file readable, the pane's height used and the first blocks at the left. It opens on the last file you had open, kept per account so another person signing in on the same browser does not see it. The folded sidebar keeps the mode switch, so Chat, Assistant and Code are one click away from a file. "Open in Canvas" is on a run and on a session's Blocks view. Read only for now; editing comes next (docs/design/CANVAS-MODE.md, #250).

## [0.4.67] - 2026-11-05

### Fixed

- Editing a flow's blocks no longer pushes the canvas over the message box. The "Last edit" lines are short, scroll, and have a Hide button, and the canvas stays inside its pane.
- A finished workflow run's graph shows each node's state again for runs whose calls have no line numbers and labels built while running. The calls go to their nodes in run order, and a parallel step counts the agents that ran (8 agents, not 1).
- On a phone, a run's graph is a column at full size that scrolls with the page. A finger on it scrolls; it no longer traps the page with only two nodes in view.
- Adding a block shows only the lines that changed: the new line and the changed import, not the whole file removed and added again.
- Wires run left to right: a node sits one column right of the nodes that feed it. Value labels sit in the gap between nodes instead of on their edges, and wires are thicker and visible in dark mode.
- A node dragged out of its phase stays in its own band, and one dropped on another moves clear of it.
- The node details panel is narrower (380 px for runs, 360 px for flows). The graph opens fitted to the window, or at a readable size from the start when it is too wide. The zoom buttons sit at the top so they never fall below the window.
- Flows and owned workflows have an Add button on the canvas, also on phones. A block added by double-click goes where you clicked. Block search puts names that start with what you typed first, so "fil" picks Filter.
- Delete or Backspace removes the selected block. A block can be renamed in its details panel; the name changes everywhere the flow reads it.
- Nodes read as words: "Sets OPUS, WT" and "Helper rules" instead of code, and the line numbers moved to a tooltip. A choice or a yes/no setting can no longer be wired to another block.
- A run opens on its graph on wide screens, and each library row has a Graph link.
- A run's graph no longer shows port dots that cannot connect, and a flow's ports are bigger.

## [0.4.66] - 2026-11-05

### Fixed

- A long chat no longer freezes the hub when you open it in the web or desktop app. The app now loads the newest 200 messages, with "Show earlier messages" at the top for the rest. Screenshots and files over 100 KB come one at a time after the page, instead of all in one answer. The Android app and the CLI still get the whole chat, as before.
- The hub's logs now say what it was doing when it froze. The "hub event loop lagged" line adds heap, RSS and major page faults, plus the requests and tools running then (by route pattern and tool name only). A request slower than 250 ms gets a `slow request` line with its route, status, time and bytes. Each turn line now has `ttftMs` and `streamMs` for every model call.
- The hub's database reads less from disk. It keeps a 64 MB page cache (was about 2 MB), sorts in memory, maps up to 256 MB of the file, and runs `PRAGMA optimize` at start and every hour. It also keeps 200 compiled queries instead of 20.
- Live updates cost the hub less with several apps open. A socket that does not show a session no longer has that session's updates built for it, and each account's copy of an event is built once, not once per socket.
- Test runs and builds that agents start on the hub's own machine take turns, so two at once no longer starve the hub. This covers `bun test` or `bun run test` with no paths, `cargo build`, `cargo test` and `./gradlew`. A waiting run's output starts with "Waiting for another test run or build on the hub to finish." Background shells count while they run but never wait, and paired computers are never limited. `server.heavyCommands` sets how many run at once (default 1, `0` turns it off).
- Compacting a long chat no longer reads the whole history again. It reads from the last summary on, like every other step of a turn.

## [0.4.65] - 2026-11-05

### Changed

- A long session opens fast on a phone. The phone transcript now mounts its latest turns first and loads older ones as you scroll up, like desktop. A 2,000-message session took 18 to 20 s to open in the mock at 4x CPU throttling, with 71,671 elements. It now takes 0.5 to 2.2 s with about 1,100 elements.
- The hub compresses the web app. Scripts, styles, HTML and other text files over 1 KB now go out as brotli or gzip, and API JSON as gzip. The first screen's scripts drop from 1.67 MB to about 0.5 MB on the wire. In the mock, the chat list showed up 21% sooner on a 20 Mbit/s link (2.9 s to 2.3 s) and 30% sooner on fast 4G (4.7 s to 3.1 s).
- The Hooks, Skills and MCP servers tabs now load when their sheet opens, not with the chat. The entry bundle is 7% smaller: 1,667 KB to 1,553 KB raw, 536 KB to 503 KB gzipped.

### Fixed

- Desktop app: files dropped on a chat attach again on macOS and Linux. On macOS the drop zones now accept the drag on dragenter too, which WebKit needs before it lets a drop through. On Linux, where WebKitGTK gives the page no files from a file manager, the app takes the drop itself and the page reads only those files (45 MB at most) through a new `read_dropped` command.
- Desktop app on macOS: pasting a picture into the message box attaches it again: a screenshot, a picture copied in Preview or Photos (TIFF becomes PNG), or a file copied in Finder. When WKWebView hands the page an empty paste, the app reads the clipboard itself through a new `paste_files` command, only for the focused window; a copied file is read like a dropped one (45 MB at most). Pasted text still pastes as text, and a session's box now takes any pasted file, not only pictures.
- The Background tasks card no longer counts shells and subagents that ended days ago as running. Background shells live in the hub's memory, so a hub restart or update ends them; the card now asks the hub which shells it holds (`GET /api/sessions/:id/shells`, kept live by a `shells.updated` event) and lists any other shell from the transcript as ended. A BashOutput that answers "No background shell" ends it too. A subagent counts as running only while its own session works and the hub has not marked it lost or finished, so a call a restart cut no longer runs on with the parent's later turns. Background shells now also stop when the hub stops, instead of being left behind.
- A new chat no longer opens with the prompt you sent from an earlier one. The first send of a chat from Home cleared the box in the same moment the page moved to the chat, so the saved draft of the new-chat box kept the sent text and every later new chat showed it again. A send now drops the stored draft at once; a refused send still puts the text back.
- Android: while a second opinion is on its way, the model's name no longer flickers. The shimmer used to sweep across "Asking Sonnet 5.5" letter by letter. Now the row matches the web: "Second opinion from [mark] Sonnet 5.5" stays still, and only "Reading the reply" under it is live.
- Android: the "Model and effort" picker no longer shakes when you scroll its list all the way down. The list's extra push at its end used to reach the sheet, which sprang up and back. Now the list stops firmly at its end, as on the web. Pulling down at the top still closes the sheet.
- The desktop app no longer seems to restart by itself. Its automatic update now waits until no window of the app is on screen; before, a window that was open but not focused (next to another app) restarted when a release came out. A window hidden in the tray for 10 minutes still goes to Home to save memory, but it now moves there inside the page, and comes back to where it was the same way, instead of loading the page again. On Android with the fingerprint lock on, unlocking after a minute away returns to the screen you were on instead of Home. Each page load now logs why it loaded (`load`: reload, navigate or back_forward, and `discarded` when Chrome had dropped the tab to save memory), so the hub's logs tell a reload by the browser or by you from one by the app. The hub update dialog no longer says the page reloads by itself; it reconnects and offers Reload.

## [0.4.64] - 2026-11-04

### Added

- Programs from blocks, phase 1: in a Code session, Blocks shows `flows/<name>.flow.ts` as a canvas of blocks (Value, Read file, Fetch URL, Parse JSON, Pick field, Map, Filter, Join text, Regex, Write file, Write CSV, Log, Call AI, Shell). Connect blocks and Conclave writes the TypeScript; statements it does not know become Code nodes. Run runs the flow with Bun on the session's device after the same approval an agent's Bash call gets, then shows each block's value on its wires and pins errors to their block. On a phone, the inspector's input lists connect blocks. Helpers go in `flows/lib/index.ts`, written once; the layout goes in `.conclave/graph/<name>.json` (docs/design/VISUAL-PROGRAMMING.md 4 to 6).

### Changed

- Asked who or what it is, Conclave now answers as Conclave, made by Kaivalya Ahir (default-cybe), instead of as Claude Code or the model's own product. Asked which model is answering, it still names the model of that turn.

## [0.4.63] - 2026-11-03

### Added

- Workflow graphs, phase 2. The node inspector no longer covers the node you tapped: the canvas pans it into view beside the panel. On your own workflows you can drag nodes, and their places save in `<name>.layout.json` next to the script. Ctrl+Z and Ctrl+Shift+Z (or the Undo and Redo buttons) undo and redo moves and script edits. Double-click empty canvas, or drop a wire there, to add an Agent, Parallel, Check, Approve or Ask step; it is written as a new statement in the script, and refused with the reason where it cannot be placed safely.
- Android: the full-screen image viewer (generated pictures and images in messages) has Save and Share. Save writes the picture to Pictures/Conclave on Android 10+ with no storage permission and shows "Saved to Pictures/Conclave"; on Android 8 and 9 it asks where to save. Share opens the share sheet with the picture.

### Fixed

- Subagents that fell back to Gemini 4 Argon on an Antigravity plan no longer die mid tool loop with "400: Request contains an invalid argument." A user turn that holds only tool results now carries a short text naming the answered tools, the shape CLIProxyAPI's own pending fix sends. A 400 that names the rejected field (Google's field violations, OpenAI's `param`) now says it in the error, so a failed subagent shows which part of the request was refused.

## [0.4.62] - 2026-11-03

### Added

- Workflows as node graphs. A run has a List / Graph switch, and Workflows opens any workflow as a graph at `/workflows/graph/:id`. Each top-level statement of the script is a node in its phase band, lit live from the run: queued, running, waiting, cached, done or failed. Tap a node to see its calls, answer its approval or question, or Re-run this node: its calls run again and the rest replay from the journal. On your own workflows you can change an agent's model, agent type, label or prompt text; the hub writes that one literal back to the script and leaves every other byte alone. Built-ins stay read-only until you copy them to your workflows. On a phone the graph is one column.
- Image generation: ask a chat or the assistant for a picture in plain words ("draw a fox", "a logo for my shop", "a phone wallpaper") and it calls the new GenerateImage tool. Pictures save to the outputs folder with a .json sidecar (prompt, model, size, quality, revised prompt), show as a grid with a full-screen viewer in the reply on the web and Android as soon as the call ends, and write a usage row with purpose `image`. Settings > Models has an Image model choice (default `cliproxy/gpt-image-2.5`); quality is medium unless you ask for the best. Members make images only on their own plans or keys.

### Fixed

- The desktop app no longer lists you twice. The account menu showed your name and also "Switch to" your name, and Settings, Your account, Accounts on this browser listed you twice. This happened after you had signed in once on the Connect screen inside the desktop window. The token the desktop app gives its page carries no account, so that older sign in did not match it. The app now uses who the hub says is signed in to match them.

## [0.4.61] - 2026-11-03

### Fixed

- Images reach a custom provider's GLM build again. A model that only starts with a catalog id on a provider that is not the vendor's own API (`glm-5.3-flash-uncensored` on Experiential Labs) no longer inherits the catalog model's vision, just as it does not inherit its price. Before, GLM-5.3 Flash's vision made the hub send the raw image, and the provider answered 400 "the selected model route accepts text only". Now the image goes through the vision model first. Set `providers.<id>.modelOverrides.<model>.vision` to `true` for a build that does read images. A model that still answers a 400 like that to an image gets its images transcribed and the request retried once in the same turn.

## [0.4.60] - 2026-11-02

### Fixed

- Meeting mode hears the meeting on any speaker. On macOS 14.4 and later the system sound is a Core Audio global tap of every app but Conclave, so sound in AirPods, the speakers or a meeting app's own output device (such as Microsoft Teams Audio) is all heard; before 14.4, or when the tap is refused, it records the default output and reopens on the new one within 1 s when it changes. Windows records the default output and follows it the same way, and the mic follows the default input (AirPods mic when they connect). app.log names the method and device (`them: global tap`, `them: loopback on <device>`, `me: mic <device>`) and every switch. When the meeting is silent for 20 s while you talk, the overlay says "Not hearing the meeting. Check the meeting app's speaker."
- Meeting answers sound like you talking: contractions, digits and short dates ("Oct 28", "92%") instead of spelled-out numbers, one friendly line for small talk instead of a status report, and Answer now with no question gives the most useful next line from the last few turns instead of a summary of your notes. The Defence, Status update, Interview and Demo presets use the same voice.
- Meeting click-through: the hotkey's result is in app.log, the change runs on the macOS main thread and is read back, a pill in the overlay says "Click-through on · ⌘⌥T to turn off" (Ctrl+Alt+T on Windows) while it is on, and when Cmd/Ctrl+Alt+T is taken Cmd/Ctrl+Alt+Shift+T registers instead and the overlay menu shows the key that works. Ending the meeting turns click-through off.

## [0.4.59] - 2026-11-02

### Added

- Android: home-screen widgets. Usage (plan limits and today's tokens), Inbox (what waits on you and the first three, each opening its chat), Calendar (today's next three events), and one widget that swipes through all three. They show the signed-in account only, keep nothing on disk, and refresh with WorkManager every 30 minutes and shortly after approvals, questions, alerts, usage or leaving the app.
- Reflect: a recap of your week, month or year at the top of Settings > Reflect. Chats, sessions, workflows, tokens, cost and top models; the folders and topics you worked on; people first seen in memory and preferences saved in the period; active days, longest streak, busiest day and hour; and a few facts. It reads only your own account, so a member sees only their own recap (`GET /api/reflect/recap?period=week|month|year`). Summarise writes it as a short paragraph with one call on your small model (`POST /api/reflect/recap/summary`); nothing else calls a model.
- People: the owner can disable and enable a member. Disabling stops their running work and cuts their open apps and paired computers at once; they cannot sign in until enabled, and nothing is deleted. Each member's row shows their picture, status, tokens and cost this week and month, and their computers with Unpair.
- Your account: a profile picture (PNG, JPEG, GIF or WebP, 512 KB at most), your tokens and cost this week and month, and your paired computers with Unpair. Pictures show in the sidebar footer, People and a shared chat's people, with initials when there is none.

### Fixed

- Deleting a session clears its cached deferred MCP tools, promoted tools, test command and workspace facts.
- Android: `ThoughtFold` reuses a shared whitespace regex instead of compiling one on every recomposition.
- Remote browser frames stop polling while the page is hidden and fetch immediately when it becomes visible again.
- Sidebar: jury and debate rows read the verdict the hub now keeps on the session when it writes one, instead of loading up to 6 transcripts to find it. Sessions from before this still load theirs. A rewind clears the stored verdict, so a cut verdict no longer stays on the row.
- Every web test now runs in `bun run test` and CI; before, only 2 of the 119 files in `packages/web/test` did.
- Routine summaries and resumed subagent reports read the latest 20 messages first, falling back to the full transcript only when no assistant answer is in the tail.

### Security

- Daemon sign in checks the account only after the token compare, so a disabled account's device ids cannot be told apart by timing.
- Profile pictures are checked by their bytes, never the claimed type, and served with `nosniff` and a sandbox policy; another account's picture is served only to the owner or a contact.

## [0.4.58] - 2026-11-02

### Added

- Meeting page: each answer shows where its time went (speech end, final transcript, hub, model request, first token, first paint on the overlay), and the Answers header shows "Speech end to first word: p50, p95 (n)". The overlay reports when it first paints an answer's words, and the hub stores it on its own clock.

### Changed

- Meeting overlay: bigger and simpler, laid out like Parakeet AI and Final Round AI. It opens at 760 x 460 (kept inside the screen), resizes from its corner down to 520 x 320, and remembers its size on each device; the edge and notch placements open at the same size. One top bar holds the listening dot, the time, the speech provider and four controls: Answer now (also Space), Pause, Hide and a "..." menu with everything else (text size A- and A+ from 16 to 26 px, opacity, placement, click-through, auto answers, end meeting). Under it, a slim strip shows the last three lines with "Them" and "Me" in their own colours, and the answer fills the rest at 19 px ("Say this" bullets at 21 px), newest on top, with the earlier ones behind the arrows in its header. "Visible in screen shares" is now an icon with a tooltip, shown only when it is true.
- Meetings: answers start sooner. The desktop opens both speech sockets when the meeting starts and keeps them open through silence (KeepAlive), so the first words after a quiet spell no longer wait about 0.5 s for a new connection. Deepgram ends a phrase after 150 ms of silence instead of 300 ms. A speculative answer starts after 0.6 s of partial speech and is kept when the final question only grew.
- Gemini 3: with thinking off, the answer model asks for the least thinking level the model takes (`minimal` on 3.0 and 3.1 Flash and Flash-Lite, `low` on the others). Gemini 2.5 is unchanged.
- Meetings: the overlay stops lagging. The desktop sends audio levels only when they move and the overlay shows (not to the hidden edge tab), and checks the hover only when docked or in the notch (in Free mode, from 4 checks a second to none). The recording dot is steady instead of pulsing, which took an idle overlay from about 17 % to 0.4 % of a core in a headless profile, and the overlay closes its connection to the hub once the meeting has ended.
- Memory: the 3D map stops drawing 30 seconds after the last input or when the window loses focus, and wakes on pointer, scroll, keys or focus.

### Fixed

- Meetings: answer timings use one clock. Speech end is taken from when the audio was captured, not from when the speech socket connected, and the hub maps desktop and overlay times onto its own clock, so clock skew between the computers no longer shifts the step times, and speech queued before the connect no longer shows a 0 ms gap. An answer started from partial speech and kept for the final question no longer shows its model request before the final arrived.
- Meetings: the speech-to-text token request tries again when a DNS lookup stalls, and a Deepgram 403 says the key needs Member permission or higher.
- Meetings: a cache warm-up still retrying when the hub shuts down now stops with the hub and stays quiet, instead of logging "warm-up failed" after shutdown.

## [0.4.57] - 2026-11-02

### Fixed

- The desktop app's updater now uses zip 9 (tauri-plugin-updater 2.14.1), closing three zip advisories: arbitrary file overwrite through a parser differential (GHSA-m665-v7pm-7grj), unbounded symlink targets during extraction, and an AES entry HMAC bypass on premature EOF.
- macOS keeps Conclave's permissions (Files and Folders, Full Disk Access, Microphone, Screen Recording) across updates. Every Mac release, the app, the daemon inside it and the standalone `conclave-daemon-*-apple-darwin` files, is now signed with one stable self-signed certificate instead of ad hoc, so macOS sees the same app after each update. The first update from an ad-hoc build asks once more.

## [0.4.56] - 2026-11-02

### Added

- Meetings: the overlay can dock. Drag it within 24 px of a screen edge and it snaps there; the work area leaves out the macOS menu bar and Dock and the Windows taskbar. With auto-hide on, a docked overlay hides to a slim tab with the listening dot. It slides out on hover, on Ctrl or Cmd + Alt + O, or when an answer comes, and slides back after. Drag it away to unsnap. Placement, edge, position and display are saved per device. Pick Free, Dock to edge or Notch in the overlay or in Settings > Meetings.
- Meetings on a Mac: Notch mode, the default on a Mac with a notch. Like the Dynamic Island, the overlay is a black pill around the notch, sitting above the menu bar on every Space, including full-screen apps. It springs down into the answer panel and collapses after. A screen without a notch gets a pill at top centre.
- Meetings: move the overlay to the next or previous display with Ctrl or Cmd + Alt + Shift + Right or Left, or with "Move overlay to next display" in the tray menu. It keeps its edge and position, and it handles different scale factors. If the saved display is gone, it goes to the primary display.

### Changed

- Meetings: no automatic local speech to text. When the cloud service fails (no key, a refused token, a dropped socket), the overlay shows why with a Retry, and the app keeps retrying the cloud with backoff. The Parakeet model is never downloaded or loaded unless you pick Local in Settings > Meetings, which is now labelled "slower, uses your computer". The hub's `stt-token` route answers 409 only when Local is chosen: a missing key is 412 and a meeting that is not running is 410.
- Meetings on macOS: the menu bar no longer shows "● REC" or "Paused" next to the tray icon. The red dot on the icon stays.

### Fixed

- Overlay contrast: the transcript sits on the answer's denser layer, and the status line, notes, labels and quiet buttons on the see-through panel use full ink in the dark theme and the second ink in the light one. Every text now reaches 4.5:1 at 60 % opacity over a white page and over a busy image, in both themes; "Them:" and "Me:" went from 2.56:1 to 8.57:1 in the dark theme over white.
- Meeting page on a phone: Delete moved into a "..." menu next to Save to memory and Open in chat, so the actions fit one row at 390 px. It still asks before it deletes.

## [0.4.55] - 2026-11-01

### Added

- Meetings: cloud speech to text. With an AssemblyAI or Deepgram key in Settings > Meetings (hub secret `stt.assemblyai` or `stt.deepgram`; a member saves their own), the desktop app streams each channel straight to the service on a 60-second token from `POST /api/meetings/:id/stt-token`, so the key never leaves the hub. The config `meetings.stt` picks the service; unset, the first one with a key (Deepgram, the default, then AssemblyAI), else local, so saving a Deepgram key is enough. Settings lists Deepgram first, marked Recommended, with its $200 free credit. Test (`POST /api/meetings/stt-test`) mints one token without sending audio. A refused key or an unreachable service falls back to local speech to text, and the overlay says why.
- Meetings: pick the answer model per meeting (`answerModel`, `GET /api/meetings/models`, fastest first). The default is `models.tiers.fast`, else Gemini Flash Lite, Haiku or Gemini Flash; the meeting page warns when only a slow model is left.
- Meetings: files and no folder. A meeting can run on attached files alone (at most 10, 10 MB each, text only kept on the hub, secrets redacted), with `POST /api/meetings/:id/files` and `DELETE /api/meetings/:id/files/:fileId`. Prep and the live context read the files.
- Meetings: each answer stores its model and timings (speech end, arrival, model call, first word, done). The overlay shows the last "first word" time and the speech service in use; the meeting page shows a timings line per answer.
- Overlay: translucent, like Final Round AI's. macOS puts a dark HUD vibrancy behind the panel (window-vibrancy, after the NSPanel is made), Windows 11 22H2+ acrylic, Windows 10 and Linux a translucent dark panel; the answer sits on a denser layer so it stays readable over any background, and a light theme gets the light version. An Opacity slider (60 to 100 %, 80 by default, saved per device) sits under the open overlay's controls. Capture exclusion is unchanged and still set and read back on every show, after the blur.
- Desktop: `app.log` in the app log folder (`~/Library/Logs/dev.conclave.desktop/` on macOS), rotated at 5 MB, with meeting start and stop, provider, errors and timings, never audio, text or tokens.

### Changed

- Meetings: faster live answers. A guess starts on 1.5 s of partial speech and no longer counts toward the rate limit or cancels a real answer; the live prompt reads a fixed 9k-token cut of the context; the cache is warmed every 4 minutes; more question phrasings are caught, and a question split over 2 or 3 finals is joined. Answers may be 320 tokens, 700 on Longer, and technical questions get general-knowledge answers.
- Desktop: capture starts at once instead of waiting for the speech model, and the local model loads only when it is used.
- Meetings: capture no longer waits for the cloud token; each channel asks for its own, retries a failed one 3 times before local takes over, and waits 10 s (over the hub's 8 s). A cloud session with no audio for 15 s (paused, a stalled device) closes and reopens with the next audio.
- Meetings: a final with no "?" no longer cancels the answer that streams (it is answered after it); bare "should", "design", "implement" and "imagine" count only in a question's shape; guesses are capped at 6 a minute.
- Meetings: with a prep, the live context keeps the attached files (each gets its share of the 9k cut). Attached files are labelled as reference data, and only the agenda and prep may say how to answer.
- Meetings: a member's meetings use their own first saved key (the hub's `meetings.stt` is the owner's); Settings > Meetings hides "Use" for members. After a hub restart the answer model list is loaded before the first answer and the meeting page. Saving the form with the same answer model is no change. The form names any file whose text could not be read (a PDF needs `pdftotext` on the hub).
- Overlay: level meters paint without re-rendering, unchanged status ticks are skipped, and resizes are sent at most 10 times a second.

### Fixed

- Desktop: the 652 MB Parakeet model is no longer rewritten on every meeting start. A `verified.json` marker skips the check for unchanged files, a right-sized file is hashed once, and a broken download resumes.

## [0.4.54] - 2026-11-01

### Added

- Contacts: `GET /api/contacts` and `ConclaveClient.contacts()` list the other people on the hub by shown name and `account:` party id. The owner also sees active friends as `friend:` parties; members never see the owner's friends. Contact cards omit sign-in names, emails, settings and credentials. Contact preferences and app flows are not implemented yet.
- Shared-chat groundwork: additive `chat_participants`, `messages.sender` and `turns.started_by` storage, membership/history checks and per-reader message redaction helpers. Removing a hub member preserves their messages in another person's chat with their saved name and `account:removed` attribution.
- Shared chats over HTTP and WebSocket: invites (accept/decline, no transcript before Accept), `GET /api/chats/invites` and `GET /api/chats/shared`, the participants list, and owner-only role/history changes, removal and leave, with seat provisioning on Accept or promotion. A `seat` route rule opens `GET /api/sessions/:id`, its messages and blocks, `POST .../messages` and `.../abort` to an active participant; every other session route stays owner-only 404. Reads and socket fan-out are shaped per viewer (`sharedSessionView`, `sharedMessageView`, an event allow list, replay filtered the same way), so another person's tool output, the owner's machine fields, pre-join history and private events never cross. Removal or leaving closes access on the next request and stops the stream.
- Seat turns: a participant's message starts an AI turn in their own hidden seat session, on their own account: their key serves the provider call (a scripted two-key test fails if the hub's ever does), usage rows and `turns.started_by` bill the starter, their memory only when they turned it on (off by default, never the owner's), chat tools only, and their words land in the shared chat attributed to them. Turns run one at a time per chat in a FIFO queue; the chat owner can stop anyone's running turn, each person their own; a demotion to Viewer or removal ends a running turn. The per-message "Just talk" switch posts a plain human message with no turn. The chat owner's own turns keep running on the chat itself.
- Shared chats in the web app: a People control in the chat header (roles, "see earlier messages", remove, leave, add a contact), a "Shared with you" sidebar group with Accept and Decline, other people's messages under their name, their turns "via" their model, and a composer with "Just talk" (phone and desktop), Stop for your own running turn, and no owner pickers for a participant. A Viewer gets a read-only line instead of the box.

### Changed

- Web: while a reply streams, its markdown is re-parsed at most every 45 ms instead of once per delta, and code blocks stay plain until their matching fences close in both chat views. The final text still renders the moment the stream ends.
- Agent loop: each step reads the stored transcript from the last summary's `coversThroughSeq` instead of seq 0, and the context-clearing pass shares that one read, so long sessions no longer list and parse the whole transcript two to three times per step.
- Subagents with a schema (Task, workflow steps) no longer make one extra model call after a valid StructuredOutput call: the turn ends right away, on the batched and the serial path, with no end-of-turn notice.

### Fixed

- Shared chats: the chat owner now reads a participant's turn shaped like everyone else (text and one-line tool summaries) over HTTP and the socket; full tool output stays the starter's.
- Shared chats: the owner's daily digest no longer learns a participant's words or tool output; its catch-up reads the same own-turn transcript as extraction after a turn.
- Shared chats: a seat no longer takes a direct send, resume, retry or held-message send (409), so no turn skips the chat's one-at-a-time queue or the owner's Stop.
- Shared chats: each of several people invited to one chat can accept or decline their own invite (it was 404 for all but one), and Accept makes no seat when there is no waiting invite.
- Shared chats: a participant's send answers `{ queued: true }` at once instead of after the queued turn; a failure reaches them as a notice.
- Shared chats: changing someone's history from all to joined deletes their seat's summaries and stops their running turn, so their AI no longer reads a summary of hidden messages.
- Shared chats: an invite notice links to `/chat`, where Accept is, not the not-yet-readable chat.
- Shared chats: a declined, left or removed invite no longer turns the owner's chat into a shared one (sends kept going through the in-memory queue with Steer ignored).
- Shared chats: a seat no longer appears as a second chat in the participant's sidebar.
- Fixes from a review of the whole codebase. Security: a member's CalDAV, IMAP and SMTP servers are checked again right before every connect and the hub dials the address it checked, so a DNS name changed later cannot reach the hub's network; a chat's Edit, MultiEdit and NotebookEdit stay in its outputs folder like Write; the root update finisher writes its state file under an unguessable name it creates itself, so a link planted in the updates folder cannot redirect the write; the preview's approved command line names its folder; the daily digest reads only the account's own memories; invite text cannot add calendar properties through a line break; release and screenshot workflows keep no git credentials. Also: a provider error or JSON body that never ends now times out, a second hub process on the same database no longer resets jobs the first one is running, `conclave config set` writes the local file only when no local hub answers (a refusal is an error), an unknown OpenStreetMap place id says not found, the Android app asks before sending without a file it could not read, and smaller fixes in the bench, workflows and docs.
- Devices: a hub event-loop stall no longer closes healthy daemon sockets. The daemon sweep now tells a late tick (more than 2 heartbeats after the last one, so every device's last-heard time is stale) from real silence: it pings and skips the 4008 heartbeat-timeout close for that round; the next on-time round closes a device that is really gone.
- Sessions: the diff endpoint no longer fails with a 409 when the session's device is offline. It returns an empty diff with `offline: true`, the session page loads and its Changes card says the device is offline instead of the diff failing.
- Hub: a periodic event-loop lag sample logs one warn line (rate-limited to one a minute) whenever the loop lags over 1 s, so the next stall shows when it happened and by how much in the hub's log.

## [0.4.53] - 2026-11-01

### Added

- Meetings: the overlay renders answers as streaming markdown (streaming-markdown, vendored from Pickle Glass; only the new text is parsed each frame): the "Say this" bullets large with **bold** terms, then code blocks with highlighting and a Copy button, tables, ```chart blocks drawn as small SVG bar or line charts, and ```mermaid diagrams (loaded only when one appears). Model output never becomes HTML: links open in the browser, images become links. Earlier answers are one step back with the arrows or Ctrl or Cmd + Alt + [ and ], shown as "2 of 3"; Copy copies the whole answer.
- Meetings: a Meetings page (sidebar, `G N`, and the Android side panel) with Now, Upcoming and Past. Schedule a meeting with a project folder, a calendar event, reminders and a steering prompt (presets or your own text, short or long answers). Before it, the hub prepares a dossier from the folder's chats, workflows and commits that you can edit or re-run; your edits survive a re-run, and a prep over 500k tokens waits for your OK. At the start time a notice links to the meeting's **Open overlay**. The Meeting button in the chat header is gone; the session menu has **Schedule a meeting here...**.
- Meetings: **Save to memory** on an ended meeting's page and in the overlay's wrap-up saves its summary, decisions and action items as one memory of your account (the project's scope when the meeting has one), even with memory off; it then shows **Saved to memory** with a link, and never saves twice. **Open in chat** starts a new chat, or a code session in the meeting's folder, with the prep, notes and transcript as its first message, and **Add to chat...** puts them in one of your recent chats. Nothing runs until you ask.

### Changed

- Meetings: the overlay window fits its content (at most 75 % of the screen), is a one-line bar while no answer shows, keeps to the bottom only when you were there, and fades each new block in (none with reduced motion). Streaming a 2,000-token answer in mock mode dropped no frames.
- Meetings: live answers may add a short table, code block, chart or diagram after the bullets when the question asks for numbers, code or structure.
- Meetings: the overlay and the meeting page no longer have **Copy consent note** or the one-time legal line; telling the others is up to you.

### Fixed

- Chat: typing no longer makes the conversation flicker. The message box shrank to 0 px for a moment on every key to measure its text, and in the Mac and Linux desktop apps (WebKit, which has no scroll anchoring) the last messages jumped 22 to 94 px each time; the box now keeps its height while it measures. Scrolling up while a reply streams now stays where you put it: any upward scroll stops following new text, instead of snapping back while within 120 px of the bottom.
- Windows with Animation effects off gets 3D and motion back. Chromium, Edge and the desktop app read that setting as reduced motion, so Memory > Map showed Rings and every animation stopped. Settings > Appearance > Reduce motion has a third choice, Off, that keeps motion even when the device asks to reduce it (System and On still stop it). With reduced motion, Memory > Map now shows 3D held still (no drift, jumps instead of flights) instead of Rings; Rings stands in only without WebGL.

## [0.4.52] - 2026-11-01

### Fixed

- Meetings: starting a meeting from a desktop app older than 0.4.51 now says to update the app in Settings > About, instead of `Command meeting_open not allowed by ACL`.
- Desktop app on macOS: tapping Start listening in a meeting no longer quits the app (the overlay's keyboard-focus switch wrote a field the meeting panel does not have). The app is signed with the microphone entitlement so macOS can ask for the mic, and a crash now writes its reason to `~/Library/Logs/dev.conclave.desktop/panic.log` (the app's log folder on Windows and Linux).

## [0.4.51] - 2026-10-31

### Changed

- Hub: the transcript API pages. `GET /api/sessions/:id/messages?limit=N` answers the newest N messages, `&beforeSeq=S` the page before seq S, and `afterSeq` still reads forward; no parameters still answers the whole transcript. On a copy of the live database the newest 200 messages of an 11,301-message session are 0.49 MB in 4 ms instead of 40.6 MB in 250 ms.
- Hub: `GET /api/sessions/:id/messages?trim=1` sends every content block over 100 KB light (text cut to 100,000 characters, image and document data left out, a tool result's parts the same way) and lists each in the message's `meta.trimmed` with its full size; `GET /api/sessions/:id/messages/:msgId/blocks/:index` returns one block in full. Without `trim` nothing changes. On a copy of the live database the heaviest 200-message page drops from 12.1 MB to 0.97 MB and its largest block from 11.1 MB to 67 KB.
- Web: a tab no longer keeps every transcript it opened. Views keep the transcript they show and the 2 last left; other sessions keep an 8-message live tail with no tool results. A resync (after a hub restart) fetches only the messages after the newest one held, and the whole transcript only when that message is gone at the hub. On the 5 largest real sessions, 5 resyncs fetched 63 KB instead of 1,010 MB and the tab's heap dropped from 408 MB to 179 MB.

### Fixed

- Release: the Linux desktop app builds again. Meeting mode needs the ALSA headers, which the release workflow did not install, so v0.4.50 shipped without the Linux desktop files; this release has them.
- Desktop app: a main window hidden in the tray for 10 minutes on a hub page other than Home goes to Home, and comes back to that page when shown. Closing only hides the window, so a long session page kept its memory growing for hours (13 MB to 227 MB in 110 minutes on Windows, then the page restarted). Home keeps the hub's connection, so notifications still come; composer drafts are kept in IndexedDB.
- Desktop app: links that open in a new tab (chat links, View pull request, sign-in pages) open in the browser again. The opener plugin's click hook called a command the hub page is not allowed, so the click did nothing and logged `plugin:opener|open_url not allowed by ACL` (16 times since 2026-10-26 on Linux and Windows). The hook is off; the windows send new-window requests for http, https and mailto to the browser and open no popup.
- Desktop app on Linux: reports its memory to the hub's log as `perf.memory` every 5 minutes (`rssMb`, with `appMb` and `webMb` for the WebKit processes, `source: "native"`). WebKitGTK has no `performance.memory` or long tasks, so the Linux app sent no slowness data at all before.

## [0.4.50] - 2026-10-31

### Added

- **Meeting mode**: a small always-on-top overlay in the desktop app that listens to your microphone ("Me") and the computer's sound ("Them") during a meeting you start in a project folder, and shows short "Say this" answers written as you from that project (git, recent sessions, tasks, memory, the last meeting's notes, secrets redacted). Start it from a Code session's **Meeting** button or the tray (`Ctrl/Cmd+Alt+M`); the hub writes a brief first, and nothing is heard until you press **Start listening**. Speech becomes text on the computer (Parakeet, audio never saved or sent); questions from "Them" get an answer on the fast tier with no tools, the transcript fenced as untrusted. Ending writes notes to `<project>/.conclave/meetings/`, tasks for your action items and one memory episode; **Meetings** lists them with their transcripts. The overlay asks Windows and macOS to leave it out of screen captures and hides itself when it sees a share start; macOS 15 capture and Linux still see it. Each account sees only its own meetings. docs/INSTALL.md, Meeting mode.
- Web: Conclave's own ASCII art on the sign-in screen and in empty states (a new chat, an empty chat list on the phone). A hub with seven agents on a slowly turning ring and a faint constellation behind; every few seconds an agent sends a violet packet down its link and the hub answers. Drawn on a canvas in the theme's colours at 20 fps, paused when hidden or off screen, one still frame under reduced motion, hidden from screen readers.

## [0.4.49] - 2026-10-30

### Added

- **Members get the hub's features, each with their own copy**: a hub member can Delegate to their own paired devices (never the hub or anyone else's), keeps their own "always allow" rules (Settings > Permissions), and has their own agents, skills, commands, workflows and learned skills (SkillManage) under their account folder. They get their own browser profile and saved logins (at most 2 members' browsers at once, closed after 5 minutes idle, no `file://` or hub network), so Capture, ReadPost, RenderFile, SaveInspiration and WebFetch's browser retry work for them; their own watches; maps and web search with their own keys (or a hub key the owner grants); and their own proxy instead of the hub's (Settings > Maps, Web search, Browser). A per-member disk cap (People, default 5 GB) refuses uploads, downloads, saves and browser launches past it. Nothing a member saves reaches the hub config or another account.
- **Imported chats have their own place, and you can continue them**: chats imported from claude.ai, ChatGPT, Claude Code, Codex or Gemini CLI show in an Imported group (web sidebar, Chats and Sessions lists, Android side panel), ordered by their original date, with their source on each row. An open imported chat shows attachments as file chips, claude.ai artifacts as code blocks, and each message's original time. Writing in one sends the imported turns to the model as conversation turns, with attachment text and artifact code. That first message moves the chat into its date group as a normal chat. Existing imports work with no re-import. docs/MEMORY.md, Importing past chats.
- **Memory map opens in 3D, and an area opens up when clicked**: Memory > Map starts in 3D (Clusters) on every device unless you picked Tree or Rings before (remembered on the device). Clicking or tapping an area flies the camera to it in 800 ms (a jump under reduced motion). Its sphere fills the view, the other areas fade back, and its items spread out inside, most linked in the middle. Each is titled where it fits without overlap (34 at most on a desktop, 12 on a phone; the rest show theirs on hover). Links inside are drawn, and links leaving the area run faint to the sphere's rim. Its items are listed beside it, or in a bottom sheet on a phone: searchable, most linked first, a hovered row rings its point, a click opens the item panel. Esc, All areas, a click outside the sphere or the browser's Back flies out; the open area is kept in the URL (`?cluster=People`).
- **Members get their own fallbacks and memory map**: a hub member edits their own Usage fallback and Refusal fallback lists in Settings > Models (saved on their account, only models they can call, checked on save and at run time). Their sessions use them as the owner's use the hub's: refusal fallback and "Try the next model" (no more 409 with a list), the usage chain, the same model on their other plans, sticky fallback and switch back, and chores. They never reach the owner's models, plans or lists; an owner per-model fallback a member could not call was picked for them before and is now skipped. Memory > Map opens for members with their own memory only.
- **Inspiration board**: the SaveInspiration tool (opt-in, the assistant has it, owner-only) saves a design reference as a memory of the new kind `inspiration`: an x.com post or video read with ReadPost, or any page as one 1440 px light Capture shot, with tags, the owner's note and its contact sheets or screenshot copied to `<home>/inspiration/`. MemorySearch takes `kind: "inspiration"` and returns items inside `<untrusted_web_content>`; plain searches, recall and extraction leave them out. The web-studio skill and workflow search the board first and read the closest 2 to 3 items, and use ReadPost instead of the manual fxtwitter steps. Memory > Notes shows an Inspiration filter.
- **ReadPost** tool: reads an x.com or twitter.com post without a login (through api.fxtwitter.com: author, date, text, quoted post, X article body, media) and "watches" its videos as PNG contact sheets of 3x3 frames spread over the clip, with photos saved as stills, in the session's outputs folder. It also takes a direct .mp4, .webm or .mov URL. Media downloads refuse private and metadata hosts and stop at 100 MB. The researcher, web-searcher and designer agents get it, and WebFetch points x.com links at it.
- **Capture** tool for agents and `lib.capture` for workflows: one call screenshots any http(s) URL on the hub's stock Chromium (and Firefox when installed) per width and theme, with an early frame, scroll contact sheets (ffmpeg from PATH, else a pinned static build fetched on first use) and a JSON report of console errors, failed requests, horizontal overflow, fonts, CLS, LCP and axe-core violations. Pages with H.264 video run on real Chrome when one is installed. The designer agent gets it.
- Built-in skills: Conclave ships skills inside the binary, listed and loaded like any other skill, with the lowest precedence, so a learned, installed or own skill with the same name wins. The first is **web-studio**, a method for building a site that does not look AI-made: design read, references, spec, prototypes, then screenshots at 390 and 1440 in light and dark and a 10-point rubric scored by a fresh judge (average 8 or more, nothing under 7, at most 3 rounds).
- Workflows: a findings ledger per project folder (`lib.ledger.read`, `write`, `fence`, `id`), stored on the hub per device and folder. bug-hunt and ui-pass read it before their judges and write their results back, so a later round does not report a fixed bug again or retry a rejected idea.
- **web-studio** library workflow: builds a new site in any project folder by the web-studio skill. Design read, references by lane, STYLE.md and SPEC.md you approve before any code, 3 to 6 signature prototypes in worktrees that a critic ranks and you pick from, a parallel module build, then `lib.capture` and a fresh judge on the 10-point rubric with the pass bar computed in code (up to 3 fix rounds), and validation round A (QA, accessibility, design, security, plus the project's own package.json checks) before round B (break-it, persona, owner proxy). Keeps the folder's findings ledger.
- Client logs report slowness: tasks that held the page over 50 ms go as one `perf.longtasks` summary a minute at most (count, longest, total, page path), and on Chromium (the Windows desktop app, Chrome) the JS heap as `perf.memory` every 5 minutes.

### Fixed

- Desktop app: a member no longer has to sign in again after every boot. When the app starts at login before the network is up, it stays on "Connecting to <hub>…" and tries again (after 1, 2, 4, 8 s, then every 15 s, and at once when the network comes back), with Retry now and Use another hub. Only the hub turning the saved token away shows the sign-in form. A settings file that cannot be read is now logged and kept as `settings.json.bad` instead of being dropped without a word.
- Desktop app: dropping files into the window attaches them again, as on the web. The app's own drop handler took the files before the page saw them; the main window and quick ask now leave drops to the page.
- A member's browser and Capture reach only public addresses: every connection, redirect hop and WebSocket goes through a relay that refuses the hub, its LAN and private or link-local addresses, a failed name lookup is refused, and WebRTC sends no UDP around it.

## [0.4.48] - 2026-10-29

### Added

- The Android app has Memory > Map, like the web's: **Map** on the Memory screen shows all memory as a Tree around the brain or an item, as Rings with the real links bundled through the middle, or in 3D as Clusters or a Timeline (drag to orbit, pinch to zoom). Tapping an item opens a sheet with its area, link count and links by relation, **Center here** and **Open in Notes**. A phone draws at most 1,400 links, each item's strongest first. Member accounts see that the map is owner only.
- The Android hub Map's labels read like the web's: a short name from the title (no paths, ids or "Session continued from prior context"), and a second line with the mode, state and when, such as "Code · done · 5m ago". A Stop that fails no longer leaves the button stuck on Stopping.

### Fixed

- On Android, a link or notification opened while the side panel was open showed its screen behind the panel. The panel now closes first.

## [0.4.47] - 2026-10-28

### Added

- Android: Code sessions have **Delete** in their sheet, and a long press on any conversation in the side panel deletes it, after a confirm.

### Fixed

- The email agent searches and reads mail without an approval card for every call. `MailSearch` and `MailRead` are marked as readers built for untrusted sessions (`untrustedReader`); every other call in an untrusted session still asks, and deny rules still win.
- Memory > Map no longer crashes with "Something went wrong on this screen" when an item opens in newer Chrome on Android: the item panel's scroll reset returned `scrollTo`'s Promise, which React then called as the cleanup.
- Memory > Map, 3D: under the phone's link cap, every item gets its strongest link before any item gets a second, so the most linked item no longer takes every thread.

## [0.4.46] - 2026-10-28

### Added

- Code sessions have a Preview pane, like Claude Code desktop's: **Preview** above the message box runs the dev server from `.conclave/launch.json` (or `.claude/launch.json`) on the session's device, or opens an HTML file of the session folder, and shows it live from a fresh stock Chromium on the hub (never CloakBrowser while stock Chromium is installed) that reaches only that dev server. The toolbar sets the width (390, 768, 1440) and theme, reloads, takes over, and has **Pick**: click an element, say what should change, and it joins the comment tray with its selector, source file when the page has one, and a crop, fenced as page data. **Console** lists the page's errors, failed requests and blocked addresses. Agents get `preview_start`, `preview_stop` and `preview_logs`. A launch.json command runs like a Bash command: through the session's permissions, and in a folder that is not trusted only after the owner confirms the exact line. Devices need daemon protocol 6 (the new `connect`); update older ones from Settings > Devices.

### Fixed

- Browser sessions through a proxy and Preview pages no longer send WebRTC traffic around the proxy on full Chromium builds.

## [0.4.45] - 2026-10-28

### Changed

- Memory > Map, 3D view: violet is back as the map's colour, and the space has real height. Points and links rest in faint `--signal` violet, fuller the more linked an item is, the most linked and their links in a brighter (dark) or deeper (light) violet; focus is full violet with the picked item in ink. Clusters now sit on a sphere instead of one ring: areas that share links settle near each other, the sphere turns so more recently written areas sit higher, and inside each area newer items sit higher ("newer items sit higher" in the corner legend). Timeline is unchanged.

## [0.4.44] - 2026-10-28

### Changed

- Memory > Map, 3D view: restyled from a sci-fi hologram to a quiet studio space. The radar sweep, floor bezel, rings and glass ball round the core, dashed orbits round clusters, lock-on brackets, cyan glow and blur halos are gone. Points are small crisp discs in the app's neutrals with depth fog, links are hairlines whose opacity follows how linked their ends are, and `--signal` violet marks only what has focus. The core is a small "Memory 2,980" origin; search and picks get a fine ring, the item's links in the accent and one leader line to a label card. Timeline is one fine axis with mono date ticks, seen square on. The camera eases more slowly and only drifts (about 25 minutes a turn) after 6 seconds of rest, never with reduced motion. Light theme sits on a warm off-white.

### Fixed

- Settings > About > This client in the desktop app shows the app's real version instead of 0.1.0, an "Update to X" button when the app has an update, and the last update check error. Browsers show the release version too: CI now writes it into the web app.

## [0.4.43] - 2026-10-28

### Changed

- The skills list in every session's system prompt now fits a token budget (`agents.skillTokens`, default 6000; 0 lists everything as before). Over it, the agent's own `skills:` list, project and hub skills, and skills that match the agent or the session's first message keep their descriptions; the rest are listed by name, one line per plugin, and still load by name. The Skill tool takes `query` to search skills or list a plugin's. The choice holds for the whole session, so the prompt cache keeps hitting. On a hub with 440 skills the section goes from about 36,000 to about 5,600 tokens.

## [0.4.42] - 2026-10-27

### Added

- Memory > Map has a 3D view (Tree / Rings / 3D): your memory as a holographic space you orbit, zoom and fly through, with two layouts, Clusters (areas as constellations, linked items together) and Timeline (fly along your memory's history). Hover lights an item's links, click opens it, double click flies there, search locks on. three.js loads only when the view opens. Rings, the earlier ring instrument, replaces the Brain view and stands in for 3D without WebGL or with reduced motion.
- Memory > Map: Expand all (E) puts every area and every item on screen at once. Far out it shows area names and counts over faint ticks; titles appear as you zoom in, never overlapping and never under 11 px. Fit frames the whole, and Collapse all goes back to the brain and its areas. A Tree / Brain switch adds a Brain view that shows how memories connect across areas. Two hemispheres hold lobes of items: what was said (Conversations, Conclave) on the left, and what it is about (People, Projects, Homelab, Services, ...) on the right. Every real link is drawn as a curve bundled through its areas (hierarchical edge bundling), so busy links between areas form visible tracts. Hover an area or an item to light its links and dim the rest. Click opens the same details panel. Relation filters, Across areas only, the store filter, the time scrubber and search all work here too. On a phone the page header and tabs take less room and a search path shows every step. A new depth now brings its rings out from under the drawer.

### Changed

- Code sessions carry less that is not about code. The coder no longer gets CalendarList, CalendarFreeBusy, CalendarEvent, MailDraft, PlaceSearch, PlaceDetails, Directions and MapImage (its `disallowedTools`); mail, calendar and browser work still goes to the assistant through Delegate, and ShareFile and ConclaveHelp stay. The platform card in a Code session leaves out the app's pages, the settings and the accounts and models line; the modes, Delegate, devices and the "Files you deliver" note stay. A coder request is about 8,500 characters of tool definitions and 900 of system prompt smaller. Chat and the assistant keep everything.

### Fixed

- Hook and prompt fixes. A recipe installed as a global hook and also listed in an agent's `recipes:` (no-test-gaming, new-dependency-gate and diff-budget on coder, builder, refactorer and tester) now runs once instead of twice; the agent keeps its recipe on hubs without the global hook, and write-scope keeps the agent's own tunables. The secrets firewall no longer takes a single-quoted jq filter such as `'.hooks|to_entries[]|.key'` for a `.key` file, while the files jq reads are still checked. The guardrail config guard lets reads of hooks and settings through (`ls`, `cat`, `jq`, `2>/dev/null`, `2>&1`) and still refuses writes (redirects, `tee`, `sed -i`, `rm`, `mv`, `cp`, `chmod`); before, words like "permissions" or a dropped stderr counted as writes. An agent's `mcpServers` filter in tool listings now matches the whole server name, so `semgrep` no longer lets `semgrep2` through. The sysadmin prompt, the homelab guide and the scheduled-checks prompt now say the hub runs on the device named conclave, an LXC container (CT 135) on pve, and that madx is a separate server.

## [0.4.41] - 2026-10-27

### Added

- A style lint for the web app: `bun run lint:styles` (`scripts/check-styles.ts`, also a CI step) fails on the styles docs/DESIGN.md bans in `packages/web/src`: pills and chips, uppercase labels, gradients, glass, glows, spinners, glyphs as icons, sparklines and raw hex colors outside tokens. Justified exceptions live in `scripts/check-styles.allow.json`, each with a reason; six are there today, and an entry that no longer matches anything fails too.
- Unread conversations: a chat or session that finished a turn after you last opened it shows its title in bold in the sidebar, the lists and the phone's Code and Chats lists; opening it clears it. The hub keeps it (`meta.doneAt`, `meta.seenAt`, `POST /api/sessions/:id/seen`), so the web and Android agree. The command palette matches words in any order, puts the commands you used lately first, can start a new session in Plan, Jury, Debate or Loop mode, and can run a workflow from the library.
- Start a Code session from a GitHub issue. With a repository picked, an Issue picker next to the branch lists its open issues, newest activity first. Each row shows the number, title, labels and comment count, and the list can be searched by number, title or label; a search also asks GitHub for older issues. You can also paste an issue link, there or in the repository search. The session starts in a new worktree as before and is named "#N title". Its first message holds what you typed, then the issue's title, body and last 5 comments, wrapped as untrusted text because other people wrote them. It also tells the agent to put "Fixes #N" in the pull request so GitHub links and closes the issue. A wrong number or a pull request number is refused before anything is cloned. The CLI takes `conclave sessions new --repo owner/name --issue N`.
- Fix failing checks: when a check of a repo session's open pull request fails, the repo bar (and the phone's conversation sheet) offers Fix failing checks. It reads the failed jobs from GitHub with the hub's token and sends the agent one message with each job's name, its link and the last 200 lines of its log, fenced as untrusted data, and asks it to fix them. The agent can read the same itself with the PullRequest tool's new "checks" action, without an approval. The token never goes into the message, and the log storage GitHub redirects to is fetched without it.
- A `race` library workflow: several agents do the same task in separate worktrees, the check runs in each, and a blind judge panel picks the best passing change with its reasons. The run view shows the winner with its diff and Keep winner, which merges its branch into the run's checkout (or opens a pull request from the repo session's branch). The other branches are deleted only after you keep one, and nothing merges on its own.
- Design direction for UI work in Code sessions. `/design` in a session (or "+" when starting one, or Options on a phone) picks how UI changes should look: this app's design system, minimal, editorial, dense dashboard, playful, or match a reference page URL or uploaded screenshot. The pick is kept with the session, and the agent gets it as a short brief on its next turn and again after `/clear` or a compaction, not on every turn. A designer subagent it hands work to gets the same brief with its task. Style directions point the agent at the hub's frontend-design skill when one is installed.
- Web: a status line per agent, like the terminal app's status rows. Under the composer of a session or a chat one quiet line says the model, the plan or key it runs on, how full the context is, the tokens and cost so far ("plan" when a plan pays), and whether it is running, waiting on you, waiting for a reset or idle. On phones it leaves out the plan and a tap opens the plan, limits and context sheet; the context ring's popover says the state too. Subagent lines and the Background tasks card add each subagent's tokens and cost, and workflow agent rows say "plan" for a call a plan paid instead of a dash.
- Sessions side by side. On a computer, Side by side (`/sessions/split`, in the command palette and in a session's menu) shows two to four sessions as columns, each with its live transcript, approvals, state and its own composer, so you can watch and steer them at once. Add session picks from recent sessions; a full view makes room by dropping the leftmost. The layout is saved to your account, so it follows you between computers and each person on the hub keeps their own. All columns read the one live connection the app already has. On a phone the page lists the same sessions to open one at a time.
- Comments on diff lines. In a session's edit diffs, the Changes card's diff and a workflow branch's diff, click a line number (Shift picks a range) and write a comment. Comments collect in a small tray over the composer ("3 comments on the diff"), where each can be edited or removed, and they survive a reload. Send to agent posts them as one message, each with its file and line, the quoted lines and your comment; while a turn runs it queues like any message. Works from the keyboard: Tab to a line number, Enter opens the box, Ctrl or Cmd+Enter adds, Esc cancels.
- Connect apps that sign in with OAuth. An MCP server with `"auth": "oauth"` gets Connect, Reconnect and Disconnect in Extensions > MCP servers (and the /mcp sheet) with a status line. Connect opens the app's sign-in page in a new tab and comes back to the hub at `/api/mcp/oauth/callback`; the hub does discovery, client registration and PKCE itself, seals the tokens in `secrets.json` and refreshes them once per refresh token. A lapsed or revoked sign-in shows "not connected" and stops retrying until you press Connect. Discover adds Notion and Linear (sign in with Connect) and AFFiNE through the community affine-mcp-server, with the one-time setup in docs/EXTENSIONS.md. Connect needs the hub's public address. A sign-in is tied to the server's URL and is forgotten when the URL or auth changes or the server is removed; discovery and token addresses must be https on a public address, and failures show no response body.

### Changed

- The chat makes files itself instead of handing them to a Code session. It writes text, Markdown, CSV, JSON, HTML and SVG with Write and Read, both confined to the chat's outputs folder on the hub (a path outside it, through `..` or a symlink, is refused), and a new opt-in RenderFile tool turns an HTML, SVG or Markdown file there into a PDF (A4 or Letter) or PNG with the hub's Chromium, then ShareFile hands it over. Rendering is offline: every request except files in the outputs folder is aborted, JavaScript and service workers are off, inputs are capped at 5 MB and outputs at 25 MB, and a render stops after 30 seconds. The chat still has no shell, and delegates only work that needs the owner's devices or files, a shell, code to run, mail, calendar or the browser. The assistant gets RenderFile too; untrusted agents and members' sessions do not. Without a browser installed on the hub, RenderFile says so.

## [0.4.40] - 2026-10-27

### Added

- Android: share anything to Conclave. The app now shows in the share sheet for any file and for several files at once (PDFs, documents, zips, pictures from Files, Gallery or Drive), not only text and single images. Before anything opens, a "Share to" page asks where it goes: a new Chat, Assistant or Code conversation (Code asks for its folder as usual), or any existing chat or session, searchable, newest first and marked by mode. The files land in that conversation's box, unsent, so you can type and send. Back drops the share. A file the hub cannot read (video, audio, Office files), one over 8 MB, or more than 15 files or 45 MB together is named on that page with the reason instead of being dropped silently. A share made while the app is locked or not yet paired waits until it is open.

### Fixed

- Claude Code import keeps the whole history of a chat compacted many times. Newer Claude Code builds re-write a preserved tail of messages after a compaction and point the compact boundary at it, so the import stopped at that compaction and dropped everything before it. When a boundary's link back is missing, dead or loops, the import (hub and Rust daemon) now goes on from the last message written before the boundary. Each message shows once, and chats that imported fine before import the same.

### Changed

- Memory > Map is now a mind map of all your memory: the brain in the middle, your areas (People, Projects, Homelab, Courses and more, taken from your folders and tags) around it, and the items of an area as plain labels joined by curves. Open an item to see its links, double click to center on it, search reaches every item and draws the path inside the tree, and the scrubber fades what came later. The map now loads every item, not the first 1,000.
- New chats and sessions get a name as soon as the first message arrives, before the agent works: the first line of the message at once, then the title model's name from that message alone, while the turn runs. The name then keeps up with the work: after a big step (a turn that edited files, changed the todo list or plan, was compacted, or ran 6 or more tools), or after 6 turns, the title model is asked again with the current title and the recent messages, and keeps it when the topic has not moved. It asks at most once per 3 turns and once per 2 minutes. A title you set is never changed, subagents are not named, and headless runs are still named from their prompt with no model call. The web and Android show the new name live.

## [0.4.39] - 2026-10-27

### Added

- Watch and take over the assistant's browser. While a session's browser tool runs, or its page is open on the hub, a line above the composer says so, on the web and at phone width. Watch shows that session's page live. Take over lets you click, scroll and type in it; the session's next browser tool call waits until you press Give back, and is then told the page may have changed. Closing the view, or a minute without it, gives the browser back. Only the owner can watch or take over, only that session's page is shown, input is refused unless you hold it, and the take over and give back are in the audit log. Android does not have it yet.
- Memory has a Map tab: Conclave's memories and the linked Basic Memory notes in one graph, joined only by real links (Basic Memory relations and wiki links, shared tags, the session a memory came from). A fact mirrored to Basic Memory is one node. Filter by source and kind, search, and open an item to see its links. When Basic Memory does not answer, the map shows Conclave's memory and says Basic Memory is offline.
- Settings > Browser has Import cookies on each profile. Export cookies from your own browser (for example Cookie-Editor's Export as JSON), pick the file, and the profile is signed in to those sites on the hub. It takes Cookie-Editor and EditThisCookie JSON, a Playwright storage state and cookies.txt, up to 5 MB and 10,000 cookies, and leaves out expired cookies. The answer gives counts per site only, the hub keeps no copy of the file, and the dialog says to delete the file after.
- Bench operators can compare one harness edit against a baseline with `bun bench/improve.ts`. The offline comparison uses existing hidden tests and gate metrics, stops candidate runs on regression, and leaves the merge decision to a person.
- Learned skills now count how the verify gate's first check went in each turn that loaded them, and SkillManage list shows it ("check passed first time in 3 of 4 checked turns"). This is an outcome count, not a grade: no turn ran the same task without the skill, so the line says "effect not graded" and never helped, hurt or no effect. Only turns where the verify gate ran a check count, a retry after the gate sent the agent back does not, and memories are not tracked.
- Coding agents now look at their UI work. A new `visual-check` gate, on for coder, builder and refactorer, sends one short reminder per user turn when a main-session turn edited UI files (`.tsx`, `.jsx`, `.vue`, `.svelte`, `.css`, `.scss`, `.html`, `.svg`, and Compose `.kt` under a `ui/` folder; test files left out) and no tool result in the turn carried an image: take screenshots at phone and desktop width, light and dark, and look at them with Read, or say why it cannot. It writes a `visual.check` audit row and a `visual.checked` event. Edits made through Bash and edits made by subagents are not seen. `browser_screenshot` takes `width` (320-2560), `height` (320-4000) and `color_scheme` (`light` or `dark`) for one shot and puts the tab's size and theme back after it; width and height need a headless browser. The coder prompt gained one line about taking and reading screenshots after a UI change.

### Fixed

- Android: a picture in a Code session (one you sent, a screenshot an agent read, or a tool's image) now opens full screen on a tap, with pinch to zoom, like on the Chat page. Before, only Chat page pictures opened; Code sessions draw messages with their own image view, which had no tap.
- Kiro plans now show their monthly credit on Usage and in the composer's context ring: used and left, the limit and the reset. The hub reads it through the kiro4cpa plugin's quota provider in CLIProxyAPI, which asks Kiro's getUsageLimits with the account's own token. GitHub Copilot plans say "Usage not reported by GitHub Copilot", because its plugin has no quota read and CLIProxyAPI cannot put its GitHub token into a usage call. Plugin accounts are now named Kiro and GitHub Copilot instead of Kiro4cpa and Copilot.
- Move back no longer marks a file as a conflict when the device only touched it: same size, a new mtime and the same bytes. The usual case was `.git/index`, which `git status` on the device rewrites unchanged when a second has passed. Such files are now hashed on the device and compared with the copy's manifest, as the hub side already did.

### Changed

- Whole files now come as downloadable file cards instead of huge code blocks. The system prompt and the ShareFile description tell the model to save a complete program, config file, document, or a chart or graph as a PNG or SVG, share it with ShareFile, and answer in a few lines, keeping short commands, diffs and examples inline. A chat hands the writing to Delegate with readOnly off, and a session that cannot save or share files is told to say so. This is guidance to the model only: nothing checks that it follows it, and ShareFile's folder, ownership and size checks are unchanged. File cards on the web and Android now also draw an SVG up to 2 MB inline, and the web caps inline PNG, JPEG, GIF and WebP at 20 MB like Android. The web draws an SVG only as an `<img>` from a `data:` URL with no Open button. Android draws it in a WebView with JavaScript, network, file access and navigation turned off. Text, code, CSV and PDF files no longer preview inside the card; a PDF still has Open, and Download and Save keep the original bytes.

## [0.4.38] - 2026-10-27

### Added

- Delegate takes a `model`: when the owner names one for the job ("do it on Opus 5.5"), the delegated Code or Assistant session runs on it. Left out, the session runs on its agent's own model as before. A named model that cannot run on the hub is refused with the reason, never swapped for another.

## [0.4.37] - 2026-10-26

### Added

- The context ring under the composer now says which model and plan or key the conversation runs on (a plan by its short name, such as neu-claude, a key by its label, such as Z.ai Coding Plan) and why: the default, picked, moved to another plan at a limit, or the usage fallback. It also lists the other plans and keys that serve the model, each with its 5 hour and week windows and reset times as on Usage. A plan whose window for this model alone is full (7d opus) or that rests for this model is passed over, as the hub does; only CLIProxyAPI models go to plans by your order, and a model on another provider shows its own key or nothing. It shows the first ready plan in your order, not yet the one the hub keeps the conversation on after a move, and the Android app's context sheet does not show any of this yet.

### Fixed

- Android: pasting a picture into the message box (long-press Paste, keyboard paste, Gboard clipboard or image suggestions) now attaches it like one from Photos, with the same 15-file and 45 MB limits. Text still pastes as text.
- Settings > GitHub no longer says there is no token when you gave one while installing the GitHub MCP server. Repo sessions now use that token (the hub secret `github-pat`) when no `github` token is saved, and Settings and `conclave github status` say it is shared with the MCP server. Disconnect leaves the MCP server's token alone, and Connect a separate token saves a `github` token that takes over, for example a write token when the MCP token is read only.

## [0.4.36] - 2026-10-26

### Added

- Terminal chat (`conclave`): `/effort` picks how hard the model thinks (the levels the model has), and the status row shows it. Messages sent while a turn runs show above the input until they run, and `/queue` lists them to remove one or send a held one. A turn that ends on a provider error, a usage limit, a refusal or a hub restart prints the "Why this turn stopped" card the web chat shows. Approvals and questions from subagents and workflow agents now show in the chat you are in, with who asks. Workflow and Delegate calls get their own titles.

### Changed

- Terminal chat: the two status rows are laid out left and right (model, effort, agent and mode against the permission mode; the folder against context, tokens, cost and limits), the hub shows only when it is not connected, and a bare `/` lists commands in their listed order instead of by name length.
- The pet is redrawn as a soft dome with a curl of the Knot's rope on top, dot eyes, a mouth and one arm for its prop, on web and Android. Each state has its own face and posture (a magnifier, a hammer and blocks, glasses, a waving amber hand, asleep with z's, a hop with sparkles when done, a frown and a sweat drop when failed). It now also sits beside the chat header's Waiting on you, Resumes and Failed words, beside the reason of a failed chat on desktop and phone, in the Inbox and workflow runs empty states, and on the setup Done step; `/dev/motion` shows it in each place.

### Fixed

- The pet and the agent glyphs stop moving off screen and in a background tab: each pose's own animation rule set the play state back to running, so their loops kept going.
- A picture you attached to your own message opens full size: on the web a click or tap on its thumbnail (Chat page and session log) shows it fitted to the screen with Download, and Escape, Close or a click outside shuts it; on Android a tap opens it full screen with pinch to zoom, and a tap, Back or Close shuts it. Before, the thumbnails did nothing.
- A device with a large Claude Code or Codex transcript no longer drops off every 10 minutes ("Received too big message"): the usage scan reads device logs in 8 MB pieces from where it stopped, skips a single line over 8 MB, keeps its progress when a read fails and waits longer before each retry (20 minutes, doubling, up to a day). Every file read from a device now travels in replies of at most 32 MB, a daemon without range reads is not asked for a bigger file, and the Rust daemon answers a reply that would pass the hub's 64 MB limit with an error instead of sending it. A tool call on a device that dropped in the last minute waits up to 20 seconds for it to reconnect before failing with "is offline".

## [0.4.35] - 2026-10-26

### Fixed

- A provider model that only starts with a catalog id (`glm-5.3-uncensored` on a custom provider) keeps the rest of its id in its name ("GLM-5.3 Uncensored", "GLM-5.3 Flash Uncensored") and the catalog's capabilities, and shows no price unless the provider is that vendor's own API: before, it took the catalog model's name and price, and read as a copy of Z.ai's GLM-5.3. Exact ids, aliases, dates and effort variants (`-high`) are unchanged. In the web and Android model pickers a row from a provider that is not the maker's own says whose it is ("via Experiential Labs", the provider's config name).
- Terminal chat: `NO_COLOR` now turns off the colors of borders, pickers and approval keys too, hub context (`<system-reminder>` blocks) no longer shows as your own words, and code blocks wrap on narrow terminals when color is off.
- Terminal chat: when a turn ends, a background subagent's or workflow agent's approval or question stays on screen until it is answered, the stop card no longer repeats a notice already shown, a reconnect reads the messages before it says why the turn stopped (a Stop from another device no longer reads as a hub restart) and refetches the waiting messages, and a steer message waits as "joins the running turn".

## [0.4.34] - 2026-10-26

### Added

- Settings > Providers > Add a provider > Custom provider (OpenAI or Anthropic compatible): name, API style, base URL and key, Find models lists the endpoint's models, ids can be added by hand, and Test sends each one tiny request; only models that answer are saved. Custom provider rows get Remove provider (entry and key). Owner only `POST /api/providers/probe` and `/api/providers/probe-model` probe an endpoint without saving it.

### Changed

- `PATCH /api/config` refuses a new provider entry with a bad id, an unsupported type or a non-http(s) `baseUrl`, and `providers.<id>: null` removes an entry.

## [0.4.33] - 2026-10-26

### Added

- Settings > Models > Accounts: a plan's row has Refresh (the Subscriptions refresh, shown when CLIProxyAPI can refresh it) and, when it is not working or its sign-in is gone, Sign in again (that provider's sign-in, both Kiro sign-ins for Kiro).
- `DELETE /api/accounts/:id` and a Remove action for a saved plan whose sign-in CLIProxyAPI no longer lists (`gone: true` on the account). Owner for the hub's plans, a member for their own; a plan still signed in is refused (409) and stays removable in Subscriptions.

### Fixed

- Removing a sign-in in Subscriptions also drops its saved account, its place in every vendor and per model order, and refusal fallback entries pinned to it. Before, the account stayed on Accounts as "Not signed in" for good (three removed Gemini sign-ins). A saved plan CLIProxyAPI stops listing is never dropped on read, so a restart cannot lose the order.
- Kiro's dotted model ids (`claude-opus-5.5`) join the hub's model (`claude-opus-5-5`): its per model order, failover, cooldowns and Per model list. Calls still send Kiro's own id.

## [0.4.32] - 2026-10-26

### Added

- Kiro sign-in with Google or GitHub: a second Kiro row under Subscriptions (provider `kiro4cpa-social`, same pinned kiro4cpa 1.0.5 plugin) starts the plugin's social login on the hub, opens only Kiro's `https://app.kiro.dev` page, and takes the pasted `127.0.0.1:3128/oauth/callback` address to the plugin's `login/social/complete` route (the plugin checks its own state). The account lists as Kiro, not Google. Live Google or GitHub sign-in is not yet verified.

## [0.4.31] - 2026-10-26

### Added

- Usage recap: the Usage page now shows the last 14 days as two small stacked charts, spend (at API prices for plans) and requests per provider per day, drawn from the recent-requests feed in inline SVG (self-contained component, no new dependency).
- The agent glyphs and the pet on Android, ported from the web's v0.4.29 motion work: each running task's row in the running-tasks sheet draws its agent's one-stroke glyph (a violet light travels it while it runs, holds amber when waiting on you, the fault color when failed), and the "2 running tasks" line above the composer shows the pet doing what most of the jobs do (researching, building, testing, reviewing). Only the first three rows move; off screen it stops, and with the system "Remove animations" every state draws its still pose.
- Workflow launch forms and saved presets. A workflow can declare its args in `meta.args` (`{ question: { type: 'string', description: '...' } }`; checked on load) and the Run sheet (web) and the new Android workflow library render a typed form instead of the JSON box; undeclared workflows keep JSON. Any workflow's args can be saved as named presets on the hub (`GET/POST/DELETE /api/workflows/:id/presets`, per account) and picked again to rerun. `review-changes` and `deep-research` declare their args. A typed form keeps a "More args" JSON box (web and Android) for args the schema does not list, such as `votes` or `maxVerify`; picking a preset replaces the whole form, and Android has its own Save button. Saving and deleting a preset are both audited.
- Per-account HTML signature on email drafts (Settings > Calendar and mail): when a signature is set on a mail account, saved drafts (Gmail API raw MIME, IMAP `APPEND`, and Outlook) are built as `multipart/alternative` with the plain-text body followed by the plain-text version of the signature, plus an HTML part with the body escaped and wrapped in paragraphs above the sanitized signature HTML (`table`, `tr`, `td`, `span`, `b`, `strong`, `a` with `http`/`https`/`mailto`, `br`, `div`, `p`, and `color`/`font` styles only).
- GitHub Copilot and Kiro plans through CLIProxyAPI's plugins: the hub fetches the plugin build of CLIProxyAPI where the host can run it (`_no-plugin` asset otherwise), keeps the config's plugin block across rewrites, and lists both under Subscriptions for each member to sign in. Live sign-in is not yet verified. Upgraded hubs' old bare `plugins: {enabled: false}` is treated as unset so plugins turn on, an offline hub keeps running its working static binary instead of failing the migration, and plugin artifacts are trusted by the official store's claim plus the pinned version (no artifact hash).
- Files the model saves in a chat's (or the Assistant's) outputs folder without calling `ShareFile` now get a file card at the end of the turn, so every client shows them as downloads, however the turn ends. Sessions with a project folder do not get this; they still share with `ShareFile`.
- Tool preflight before a subagent or delegated job starts: a brief whose keywords need a shell or file changes is checked against the agent profile's tool list (and a read-only Delegate job's missing edit tools) and refused up front with words naming a better agent (coder, general-purpose), instead of starting on an agent that lacks the tool and failing mid-run. Keywords only, so an unsure match runs as before.
- The iPhone app checks its bundled web version against the hub's. When they differ (the hub updated, the app did not), a line at the top says the app has an older version and to rebuild or reinstall it; Later hides it until the hub's version changes again. The app's version is the last git release tag at build time; a build without tags skips the check, and the app no longer also shows the reload line.
- Attachment delivery receipts. Each user message records, per picked file, whether the hub prepared it (a zip keeps its name while its entries keep their own) and whether the request carried it; the web chat shows a quiet line per file that was expanded, left out of a request (a model without vision or PDFs) or omitted, with the reason. A file the hub cannot read is never dropped silently: the send is refused with its name, and the apps ask "Send without it?" before the message goes on. Inclusion is reported; the apps never claim the model read the file.
- Save drafts without asking: a per-account setting (off by default, Settings > Calendar and mail) that makes the Assistant's `MailDraft` save the draft straight into Drafts with no approval card. It never sends; sending still needs approval, and the email-reading agent still cannot draft.
- A chat's composer draft, its text and attached files, now survives a browser reload or the OS closing the app, in both the chat and the session composer. It is kept per chat in IndexedDB (text and files under separate keys, so typing never rewrites the files) until sent or cleared, saved when you switch chats or hide the page, and removed when the chat is deleted or you sign out. A draft the browser cannot store shows a toast. The Android composers on the Chat tab and the session screen keep their draft too, per chat in the app's own storage (text and files apart), so it survives Android closing the app; sending clears it, a failed send puts it back, and deleting the chat or signing out removes it (a chat screen closing after sign out cannot write it back). A draft the phone cannot store shows a toast instead of closing the app.
- `docs/research/SCRAPLING-BENCH.md`: the written-up 2026-10-24 hub benchmark behind the Scrapling catalog entry, Fetcher and StealthyFetcher vs CloakBrowser per site with RAM, startup and disk. Verdict: the entry stays opt-in; the plain Fetcher is the cheap default.
- A "Why this turn stopped" card at the end of a chat (web and Android): refused, usage limit, provider error, stalled, stopped by you or interrupted by a hub restart (only a turn with the "Stopped" notice counts as stopped by you, also a Stop during a tool run that can not resume; a harness error or output limit shows its own notice, not "stopped by you"), with the evidence (the notice, the refused reply, the time of the last progress) and the next step (Retry with another model and Try the next model stay on their notice). A running subagent in the running-tasks list now shows its session's last activity ("Active 2 min ago"), and "No activity for 7 min" in amber once it is quiet for 5 minutes, so a stalled task does not look alive. A task paused or waiting on your approval or answer shows no activity time. Workflow runs have no activity time on the hub yet and show none.
- Per-task fallback policy: a task's limits (its own `meta.limits`, or the config's session, routine or subagent limits) now carry `fallback` with allowed destination providers, whether paid fallback is allowed, and a billed-cost ceiling that counts the whole tree's billed spend, on the task's own model too (descendants, retries and chores; each paid attempt first reserves a bound sized from its request, and a failed attempt keeps that charge unless the provider turned it away before answering). A call the policy denies parks the task with a "Task paused" notice; a provider's own spend limit still falls back or waits for its reset as before. An ancestor's policy stays binding: a child may narrow it, never relax it. Each automatic switch (a usage limit, a refusal walk, a dead model, a per-call failover) checks it, records where the task moved and the estimated cost on the session (`meta.autoSwitches`, shown on the Usage page), and a switch whose cost cannot be bounded is not taken: the task parks instead. Enforced only on Conclave-managed calls; a limit fallback onto an external harness is recorded, and the switch step labels a harness as outside the policy and shows the task's effective policy from the hub (a $0 ceiling included).

### Changed

- README, the site and llms.txt now match what shipped in 0.4.30 and this round: GitHub Copilot and Kiro plans (with the not-yet-verified caveat), two-way Claude Code sync, the per-task fallback policy, outputs-folder file cards, attachment receipts, the assistant's save-drafts-without-asking setting, and the Mac app's ad hoc signing (the "desktop apps are not signed yet" line now names Windows only). The comparison tables keep their "not listed" rule and were not rechecked.
- Usage restructured around the live questions: a "Now" section opens the page with the hub defaults (which account each vendor's next call uses by default, why the ones before were passed over, and, for the owner, the hub default fallback for a model at its limit everywhere: the usage fallback list, else the Refusal fallback list, else nowhere, with a link to Usage fallback). It says these are defaults: a model's own account order, an agent's own fallback or a task's fallback policy can route a call elsewhere, and the section does not show that per-call route; phone order puts Limits before the history, and every limit window's reset line names the clock time ("resets 15:40 (in 1h 22m)") instead of only the countdown.
- Settings > Models > Accounts: "Add an order for a model" offers every model a plan lists (a subscription or the Z.ai Coding Plan), not only models two or more plans share, and skips ids the hub cannot file under a vendor. A Z.ai order (a pay as you go key before the Coding Plan, say) now picks the first provider of a bare GLM call too. A Z.ai Coding Plan key at its limit hands the same call to the next Z.ai key in the order instead of waiting for the reset; a key over its hard budget is skipped. The Accounts API now tags each plan model with its vendor (`AccountDto.models[].vendor`).
- One notification per job. A workflow run, or a parent session and its subagents, now share one thread, through nested subagents and for failures too: each new notice replaces the last on your phone, the Android app and desktop (and alerts again) instead of adding to a pile.
- Added an end-to-end test for continuing a capped Claude Code chat in Conclave: import, a turn on another model, that model's usage limit failing over to the next one, and the turn written back into the Claude Code `.jsonl`.
- The web conversation opens a long chat with its latest rows only, as a session's transcript already does: older rows mount a chunk at a time as you scroll up and in idle time, rows off screen are skipped from layout, a #message link mounts its row and a few around it, the streaming tail stays mounted, and the scroll position holds while older rows mount. Short chats render as before.
- A foreground Bash command that is only a wait (`gh run watch`, `gh pr checks --watch`, `watch`, `sleep` over 30 seconds) now starts in the background with a one-line notice, so queued messages are read instead of waiting behind it. The session gets a note with the exit code and the end of the output when it ends or hits its timeout (600 seconds unless `timeout` is set). Compound commands, poll loops and quoted text are left alone, and so are subagents, workflow steps, routines and headless runs, which need the result before they report.

### Fixed

- The web screenshot script reaches the Map page on a phone again (the Map row lives in Settings' More list, not the panel index) and dismisses the "Conclave x.y.z is ready" popup that would sit over every shot, so the eight map screenshots regenerate correctly.
- Android retry and edit now pick your last message that actually has text, skipping the hub's context-only user rows (a Stop hook's feedback, say) the same way the web does, so a retry no longer resends an empty message or rewinds to a row you never wrote.
- WebFetch of `reddit.com` threads and listings now requests `old.reddit.com` `.json` endpoints with the Conclave `User-Agent`, retries once through the configured proxy in Settings > Browser when Reddit blocks the hub's address, and falls back to the hub's browser (including through the proxy) when HTTP stays blocked. A member's session never uses the owner's proxy or browser.
- Subagents and workflow steps on the `deep` tier (debugger and other built-in profiles) now run on the session's model when it is already deep tier, else on a deep-tier defaultModel, before the catalog's own pick. Before, with no `models.tiers.deep` set, an Opus 5.5 session sent them to Claude Fable 5.1. `models.tiers.deep` still wins.
- Discard or Clean up of a worktree no longer fails with "Directory not empty" when git removed the folder but a background git maintenance still held its `.git/worktrees` entry: the hub prunes the entry and finishes, branch included.
- The workflow test "a call the owner skipped stays skipped when the run resumes" no longer fails under full-suite load: scripted replies are held by a promise the test releases, and it waits on call state events instead of polling against 3 s timers.
- Accounts: a plan's short name no longer falls back to the old one (or none) right after Save. CLIProxyAPI keeps listing the old model ids for a while, and the models read after the save took those as the truth, so the name looked unsaved and another plan could take it. The saved name now stands until the list shows it, or for up to 5 minutes, and while the list shows the old and the new name side by side the new one wins, also after those 5 minutes. A plan's model count also stays right while an old short name is still listed next to the new one, with or without bare model ids.
- Usage-limit fallback to another model on the owner's session now updates `session.model` and keeps it across turns (`meta.limitFallback`), so every client header shows the model in use and later turns do not retry the limited model and fail again. At the start of a turn, the session moves back to the original model once its reset time (or 15 minutes) passes, or to a higher-priority model on the usage fallback list that is ready on its own account order (`switchBackModel`); when the usage list is off, the refusal fallback list's entries above the current model are that priority, and a model no account of the owner's tracks (a `limits.fallbacks` provider) keeps the ref as written. An account failover that ends in a model fallback now seeds the record with the first ref and its reset instead of the intermediate account, and a failover inside a call on a bare gateway id (another plan's own wire id, or a backup provider) now updates `session.model` and records `meta.limitSwitch`, so the next turn starts where the call landed. A manual model pick clears the fallback, and one-turn overrides, refusal walks, and member sessions are left alone.

## [0.4.30] - 2026-10-25

### Fixed

- Compaction no longer gives up on the summary ("Compacted N messages without a summary") when the small model fails or is rate limited: it tries the session's model next, then the limit fallback chain, logging each model that fails. A failed-summary latch only skips the model for the session model it was set under.
- The Mac app is signed ad hoc, so macOS no longer calls a downloaded copy "damaged". The first open still needs Open Anyway in System Settings > Privacy & Security, since the app is not notarized.
- A chat on an effort variant only one plan lists (Antigravity's `claude-opus-5-5-high`) that hits its limit now moves to the model itself on the next ready plan or key in the owner's order (a Claude plan first) and keeps it for the session, before the usage fallback list or the refusal list offers another model. Before, it went straight to Gemini, GPT or GLM and never came back to Opus. A CLIProxyAPI cooldown on a variant now also blocks the model itself on that plan, so the session does not move back to a plan that is still at its limit.
- A model call no longer sleeps on a long retry-after. A 529 or 503 that says come back in hours (CLIProxyAPI with a plan's credits spent) counts as a usage limit with its reset, and the retry loop waits at most 60 seconds; a longer wait fails over to the next account or model, or parks the session until the reset, and a subagent reports to its parent instead of hanging in running.
- A subagent or workflow agent that makes no progress past the stuck threshold no longer waits on an Inbox answer nobody gives. Its call is cut and it runs once on its fallback model (the parent's, else the hub default); if that is quiet too, or there is none, it stops and its parent gets an error result. A stall inside a tool with no time limit of its own (an MCP tool) skips the failover, so the tool does not run twice, and the error names the tool. If a cut does not end the loop, the next check raises the usual Inbox item. A foreground Task whose child failed now returns that error instead of a bare "(the subagent produced no final answer)".

### Changed

- Android: a shared PNG, JPEG, WebP or GIF file shows in the chat above its card, like the web. Animated GIF and WebP play on Android 9 and later and show their first frame below. Tap the image to open it. SVG never renders, and files over 20 MB stay a card only.
- Google (Antigravity) plans show the raw paid-credit balance and plan tier (AI Pro, AI Ultra) in Accounts and Usage. The hub reads `loadCodeAssist` through CLIProxyAPI with the credential's own token. Credits remain informational, without an invented percentage or quota, and never block ordinary model access. Provider cooldowns still apply.
- Harness parity for GPT, Gemini and GLM. `bun bench/checks/model-parity.ts` checks ten things per model on its own wire with no model calls: tool calls, Delegate, Workflow, ToolSearch, file reads, images, PDFs, zips, structured output and text attachments. GLM-5.3 now gets an attached PDF as text a vision model wrote, not "not readable": at most 2 new PDFs per request, only from a model the catalog says reads them, and a transcription cut at its 16,000-token limit says later pages are missing. `bun run test` now runs the parity check. Gemini 3 behind a Chat Completions gateway gets its thought signature back on tool calls. Models other than Claude get a short "Using Conclave's tools" section in the system prompt.
- Android Usage: pull to refresh shows the stored numbers at once, then asks the hub to re-read plan usage (`POST /api/limits/refresh`) and reloads the summaries with the records it imported. Members, who may not force a re-read, keep the stored values with no error toast. Each limit card says how old its numbers are ("read from OAuth, updated 3m ago"). Opening the page still reads only the stored values.
- Imported Claude Code chats keep the model they ran on (`meta.import.model`), and chats imported earlier get it on their next sync. With the Claude Code engine off, the chat goes on with that model when its provider is set up and still serves it, else the default model, both at import and on the first turn of a chat still on Claude Code. Chats an earlier import already put on the default model stay on it.
- A model call that fails with a provider error (a 5xx, a 400, a network error or a timeout; not a sign-in error, a usage limit or a stop) in agent, chat or plan mode now retries once on the next model of the usage or refusal fallback list, for that turn only, with a visible "X failed, retrying on Y" notice. If that retry also fails, the "Retry with another model" button shows as before.
- Android chat: the subagents one message starts are one card ("3 subagents, 2 running, 1 failed") with each subagent's named row under it, as on the web.
- The base prompt tells agents that "run a workflow" means the Workflow tool; Task subagents alone are not a workflow.
- A 429 with no usage reading blocks only the quota it came from, not the whole account. An Opus limit leaves Sonnet and Haiku ready on the same Claude plan and on the Anthropic API key. A Gemini limit on Antigravity blocks its Gemini models, which share one quota, and leaves its Claude and GPT models ready. A spend cap still stops the whole key, and the account card still shows the limit.
- Loop guard: polling has a budget. The same TaskWait, TaskList, WorkflowStatus, BashOutput or still-running TaskResult call with the same answer is warned at 10 times in a turn and stopped at 15, then the agent writes its final report. A TaskWait that blocked 30 s or more is honest waiting and does not count.

### Added

- Window starter for Google (Antigravity) plans: it goes by the 5 hour window of the model it sends, so the cheapest Gemini Flash starts the `5h gemini` window right after its reset. An owner-picked Claude or GPT model goes by the `5h 3p` window. Before, these plans showed "No 5 hour window".
- Resume now works after Stop too. A turn that Stop or a hub restart cut can go on from the session menu (web and Android): Resume starts a new turn on the stored transcript with a reminder to continue where it stopped. Subagent and workflow agent sessions do not get it (they resume through their parent or run), and a rewind clears it. The Android chat menu also gets Pause and Resume.
- Two-way sync with Claude Code: when a Conclave turn on an imported Claude Code chat ends, its messages go into the chat's `.jsonl` in Claude Code's own row format, so `claude --resume` shows them. No thinking is written from any model, Claude's own signed thinking included, because a block Claude Code cannot replay makes the API refuse the resumed chat. The device that holds the file skips the write while a Claude Code process has the chat open, or when the file changed since the hub read it (new daemon RPC `importAppend`, protocol 5, in the TypeScript and Rust daemons). A skipped write is tried again by the next Sync, the watch job, and the device connecting. Each written message takes the id of its row in the file, so the next sync counts it as present and does not fork, and a later Claude Code prompt still shows as new. A sync and a write-back of one chat file never run at once.

## [0.4.29] - 2026-10-25

### Changed

- Legacy .doc, .xls and .ppt are still refused, now with the LibreOffice command that converts them.
- Web chat: the subagents one message starts are one card ("4 subagents, 1 failed, 1 limited") with a line per subagent (state, label, agent, model, time, first line of its report; tap for the full report and Open session). Result notices, TaskWait, TaskList, TaskResult and TaskContinue fold into it, a later notice leaves a small "updated" line, and no raw `ses_` ids show. A workflow row gets a phase bar and agent counts, and its WorkflowStatus calls fold into it.
- Background tasks tell workflows, subagents and delegated jobs apart (web and Android). Each row leads with a kind icon and word: "Workflow · deep-research" with its phase, "Subagent · builder" with an icon per agent type, "Delegate · Code on MadX Arch". Rows show the subagent's model and the running time, and the list groups them by kind, workflows first.
- The Map names each node in 2 to 5 words instead of its raw title: imported "Continued in Claude Code on ..." and "Session continued from prior context" titles, "New chat", pasted pages, paths, ids and the project name its folder already shows are dropped, and a title with nothing left reads like "Code chat on MacBook". The line under it says what it is, its state and when it last worked ("Code · idle · 3h ago"). The full title stays in the tooltip and the drawer.
- The assistant is one conversation per account. Home's composer in Assistant mode, Plan my day and Goals send into it instead of starting a new session each time. Older assistant chats stay in the sidebar under History, and "New assistant chat" is gone.
- The Morning brief posts into the assistant conversation. The Heartbeat still runs in its own session.
- Android: Assistant is one continuous thread. Sending from Home in Assistant mode goes into the account's Assistant home session (`GET /api/assistant/home`) instead of starting a new session; the side panel lists it first as "Assistant", older assistant sessions under "History", and Assistant mode has no New. Hubs without the route (404) keep the old behavior.
- Paused sessions, tasks and workflow runs do not hold up an automatic update.
- A page change fades the new page in (240ms), and chat rows that arrive together fade in one after another.
- Reduce motion shows each pet and glyph in a still pose; they pause off screen and in background tabs.
### Added

- Read opens Word, Excel and PowerPoint files (docx, xlsx, pptx) and OpenDocument files (odt, ods, odp) as Markdown: headings, paragraphs, lists and tables; one table per sheet (the first 500 rows, with a note); one section per slide with its notes. Long documents page with offset and limit. The files are unzipped on the hub with no new dependency, so they work on paired devices too.
- Optional Docling server: set `documents.docling.url` (http or https, LAN is fine) and Read sends scanned PDFs, PDFs with tables, and docx, xlsx and pptx files to docling-serve for Markdown with OCR and table structure, falling back to the built-in readers on any error. Members' sessions never use it. `docs/research/DOCLING-MADX.md` has the commands to run it CPU-only in an LXC.
- Scrapling is in the extension catalog as an MCP entry (`uvx --from scrapling scrapling mcp`). The plain Fetcher is the cheap default; StealthyFetcher gets past Turnstile and fingerprint checks but downloads its own browsers and uses about 2 GB RAM, so it stays opt-in and complements the built-in browser.
- `POST /api/import/merge-duplicates`: lists Claude Code chats imported into more than one session; `{"apply": true}` keeps the copy with the most messages, points the ledger at it and archives the rest. A dry run by default.
- Setup step 4, "Make Conclave better": install recommended extension packs in one go (Starter on by default; Security and CTF, Homelab, Study, Google and Microsoft optional). One form asks for every key the chosen extensions need, then each one installs through the Discover routes with a row per extension. Extensions without a key or a program the hub lacks are skipped with the reason, and running setup again skips what is installed. Members never see setup.
- `GET /api/assistant/home` returns the caller's assistant conversation, made the first time, in the same shape as `GET /api/sessions/:id`.
- Routines take `sessionPolicy: 'home'`: a run is one turn in the assistant conversation, marked as from the routine, and its rules and unattended refusals apply to that turn only. Webhook runs and watches never use it.
- Pause and Resume for background work. Pause lets the tool call in progress finish (one still running after 30 seconds is cut and marked interrupted), then stops before the next model call. The session shows `paused` and stays paused across hub restarts. Resume goes on with the same turn, with no new message. Messages sent meanwhile queue. `POST /api/sessions/:id/pause` and `/resume`.
- Pause and Resume sit next to Stop on each background task (web Details panel, Android task sheet), in the session menu and on the workflow card. Paused rows say "paused" with a pause icon.
- Pausing a workflow run now also pauses its running agents, not only new ones. A run paused when the hub stops stays paused and runs again from its journal on Resume.
- TaskList, TaskWait and TaskResult report a paused task. TaskWait returns on it, so a parent does not wait for work that waits for you.
- Move to hub: the session menu's "Move to hub (copy folder)" (and `/move hub --copy`, and the Android session sheet) copies the session's whole project folder from its device to the hub's projects drive, byte for byte with node_modules, build output, `.env` and `.git`, then runs the session there. The folder on the device stays as it was. The copy streams with tar, shows bytes and files as it goes, can be cancelled, removes a partial copy, and refuses up front when the hub has no room.
- Move back to <device>: shows what changed on the hub since the copy (text diffs, size changes for binaries) and marks files that changed on the device too as conflicts. Copy back all, or without conflicts; nothing on the device is deleted unless "Also delete files removed on the hub" is ticked. Then the session runs on the device again.
- `projects.hubRoot` sets where copies go (Devices, the hub, Projects drive). Default `/srv/conclave-projects` when it is mounted and writable, else `~/conclave-projects`. docs/INSTALL.md shows how to bind-mount a big drive into the hub's LXC.
- Run in a worktree: a Code session in any git folder, on any device, can get its own worktree on a new `conclave/` branch from the folder's current branch, so several agents work on one repository without clashing. The session's header shows the branch, commits ahead and uncommitted files, with Merge into the base (refused while either checkout has uncommitted changes or the merge conflicts; squash optional), Open pull request when the origin is on GitHub and GitHub is connected, Discard (asks first) and Clean up after the merge. In the web "+" menu and phone options, and on Android. Workflow worktrees now use the same code to make and merge worktrees.
- A pet that shows what agents are doing: idle, thinking, researching, building, testing, reviewing, waiting, parked (asleep until a limit resets), done and failed. It sits on a workflow run's status line, the running tasks pill, the limit notice, the Inbox's open request and Home's first day empty state. Never in a chat reply.
- Agent glyphs: one small mark per agent type (explore, researcher, builder, tester, reviewer, debugger, designer, verifier, general purpose, workflow, delegate) in workflow call rows, the running tasks list and Delegate lines. A light runs along it while the agent works; it turns grey when done, red when failed and amber when waiting. Only three rows move at once.
- See every pet state and glyph at `/dev/motion`.

### Fixed

- Member calls never use the owner's plans (missing from 0.4.28).
- Installing or updating a plugin now installs its Node dependencies (`npm ci`, or `npm install` without a package-lock, with `--omit=dev --ignore-scripts`, 2 minute limit), so hooks that `require()` a package (ECC's SessionStart and `js-yaml`) no longer fail with "Cannot find module". When that install fails, the plugin stays installed and Extensions > Plugins shows the command to run by hand.
- A turn the loop guard stops now ends with a report: after the "Loop guard stopped the turn" notice, the model gets one call with tools disabled and is asked what it did, what it found and what is left. Subagents stopped this way used to return "(the subagent produced no final answer)".
- The step-limit wrap-up call asks for the same final report (what was done, found and left).
- Claude Code chats copied between machines (claudesync, Syncthing) no longer fail as "ambiguous: two imported sessions match this source". The fingerprint now holds the chat id, so a copy on another device joins its own session and a chat resumed under a new id is its own session. Rows an older import marked ambiguous are matched again.
- A chat that grew in Claude Code by more messages than Conclave added syncs in: the source's messages are appended and Conclave's own turns move to a child session "<title> (Conclave branch)". "Continued in Claude Code on ..." is made only when the Conclave side is longer.
- An imported Claude Code chat's folder is the path on the device that holds the file, taken from its project folder name when the file names another machine's path (`/home/default/CMU` on a Mac becomes `/Users/default/MadX/CMU`).
- Imported chats run on your default model when their tool's harness is off as an engine (the default), instead of refusing every turn with "Claude Code is off". The tool's session id is kept.
- A harness turn in a folder its device does not have asks which device has it, instead of failing with `posix_spawn ... ENOENT`.
- A subagent that ends with no answer because of a usage limit now reports `limited` (an error: `failed`), not `completed`.
- Model picker: a model's "via" choices now list every signed in plan that has it, also a plan of another vendor that lists only a variant. Opus 5.5 offers "via backup-gemini (Antigravity)", which picks that plan's own id (`cliproxy/backup-gemini/claude-opus-5-5-high`). Still one Opus 5.5 row. Web and Android.
- A shared file card failed with "Could not get the file. unknown session ..." when its turn also asked a question or ran a long call: the hub stores a step's results only once every call in it is done, and the download looked only there. It now also finds the result in the running step, so Open and Save work as soon as the card shows, on Android and the web.
- Toasts cut short ("Failed. A subagent runs where its parent session...") get an arrow-up button, "Show full message", that opens the whole text, selectable, with Copy on the web; an open toast stays until you fold or close it. The same on Android, where text past two lines was cut.
## [0.4.28] - 2026-10-25

### Fixed
- With both Claude plans at their limit, Opus no longer moves to the API key while Antigravity has room. CLIProxyAPI never gives the bare `claude-opus-5-5` to a plan that lists only `claude-opus-5-5-high`, so the hub now sends that plan's own id with its short name (`backup-gemini/claude-opus-5-5-high`) when it is the first ready plan, before trying the key.
- When a plan refuses a call for its limit, the hub now tries the next ready plan in your order, one at a time (a second Antigravity plan, or a Claude plan placed after Antigravity), and uses an API key only when no plan is left.
- Thinking replays only to the vendor whose account signed it. A conversation that moved between a Claude plan and Antigravity's Claude no longer sends one side's signed thinking to the other, which failed the call.
- A session a usage-limit failover moved to another plan goes back to the owner's first ready plan for the same model at the start of the next turn after its limit resets, with one notice ("Back on <plan>, its limit reset"). A model picked by hand after the failover stays. It waits until the first plan's reset time passes, or 15 minutes when the reset is unknown, so a short block that lifts does not bounce it back each turn.
- Spent Fable credits ("fable credits", paid extra) never block a Claude plan. Fable's own weekly window ("7d fable") stands in for the general weekly window for Fable models, so Fable stays usable when the general week is full while Opus waits for it. The status names the window that blocks ("Weekly limit reached"), never the credits. The 5 hour window still blocks every model.
- "Your signed in plans are at their limit. Using ... for this call." shows once per session for each place calls go, not on every call. It shows again after the session goes back to a plan whose limit reset.
- Plans whose vendor reports no usage (Google Antigravity) now show on the Usage page, web and Android, with "Usage not reported by Google" instead of being left out, and "Blocked" when the hub saw it refuse.

## [0.4.27] - 2026-10-24

### Changed
- Updates install by themselves when nothing is running. "Install updates automatically" is now on unless you turned it off (a saved `updates.auto: false` stays off), and `updates.window` picks when: `idle` (default) looks for a release every hour and installs once nothing ran on two checks in a row (10 minutes apart); `night` keeps 03:00 to 05:00, now also waiting for nothing to run.
- "Nothing running" means no session running or waiting for an approval or an answer, no background task, no queued message waiting to be sent, no workflow run running or queued and no routine run going. A session parked for a usage limit does not count: its resume job is stored and survives the restart.
- Device daemons update in the same window, each only when no session or task works on that device, before the hub restarts.
- Update now refuses while work runs (409, "2 sessions running: ..."). Settings > About then offers Update anyway and Update when idle, a one-shot that installs that version once nothing runs, also with automatic updates off.
- Android app updates: the app looks for an update at every start and, when it comes back, once an hour (was once a day). After you allow Conclave to install apps, the installer opens by itself, and a download checked earlier asks "Install now" at the next start. Skip this version and Don't show at startup work as before.

### Added
- A notification when the hub updated itself, rolled back or failed, with the old and new version (Settings > Notifications, Updates).
- Desktop app: updates install by themselves (Settings > Install updates automatically, on by default). The app checks at start and every 15 minutes, and installs once two checks in a row find the window not in use and the hub on this computer with no session running or waiting for an approval. A hub elsewhere does not hold the update back.
- Desktop app: an update that cannot install for lack of permission (a macOS app the user cannot write, a Windows install for all users) shows one notification, "Conclave X is ready. Click to update.", and keeps the tray item. A version that failed is not tried again by itself until a newer one comes out.

## [0.4.26] - 2026-10-24

### Added
- Usage fallback (Settings > Models > Usage fallback, `models.limitFallback: { enabled, models }`): an ordered list of models, separate from Refusal fallback. When a model is at its limit on every account, the next model after it on the list takes over, on the first ready plan or key of its own account order. A model not on the list starts from the top. Chores use the same list.
- Off or empty, a limit falls back on the Refusal fallback list as before. An agent with the refusal fallback off still gets no other model.
- Window starter for the Z.ai Coding Plan: one tiny request on the cheapest GLM (Flash, then Air) right after each 5 hour reset, sent on the zai provider with its key, inside the owner's starter hours. Its quota is read again around the reset.

### Fixed
- A plan that lists only an effort or thinking variant of a model (Antigravity's `claude-opus-5-5-high`, `claude-opus-4-6-thinking`) now joins that model's order in Accounts and the Per model list. A session moved to it after a limit, or by the Usage fallback list, asks for the plan's own id.
- The Z.ai Coding Plan's windows read as 5 hours and Week again: the plan now answers `CREDIT_LIMIT` entries, which mapped to one "Credit_limit" row. Unknown limit types read as words.

## [0.4.25] - 2026-10-24

### Added
- A member's session at a plan's usage limit continues on the same model on the member's next ready plan of their own. It never moves to the owner's plans or the owner's Refusal fallback list.

### Fixed
- Another vendor's plan that lists a model (Claude Opus 5.5 on Antigravity) now goes before the API key in that model's order also when you saved an order for the vendor: after your saved plans, before the first key. A per model order that lists the plan keeps it where you put it.
- With only an API key for a vendor, a model another vendor's plan lists goes to that plan first, and to the key when the plan is at its limit. A model the plan does not list goes to the key as before.
- A per model order for a model the hub cannot place under a vendor is refused with "Unknown model ...", instead of being saved where it never applies.
- A usage limit on a bare model id (`claude-opus-5-5`) now also blocks another vendor's plan that lists it, for that vendor's models only, since CLIProxyAPI already tried it.
- A Task or Delegate subagent waiting for its usage limit to reset is no longer reported as lost when the hub restarts. It continues when the limit resets and sends its report once.
- A usage limit's fallback follows the session agent's Refusal fallback setting. An agent with `refusalFallback: off` waits for the reset, and an agent with its own list falls back to that list, not yours.
- A subagent waiting for its limit reset that you write to directly stops waiting for the reset. Its report reaches the parent when that turn ends, and its scheduled resume is cancelled.

## [0.4.24] - 2026-10-24

### Added
- A signed in plan of another vendor whose own model list has a model now takes part in that model's order and failover: Claude Opus 5.5 on an Antigravity plan joins Claude Opus 5.5's order after the Claude plans and before the API key. Settings > Models > Accounts has a Per model section: add an order for a model two or more plans offer, and move any plan that offers it up or down (`PUT /api/accounts/order` with `match`; `vendor` may be empty to file it under the model's maker). A limit on a prefixed id (`ag/claude-opus-5-5`) blocks only that plan.
- The Z.ai Coding Plan is an account. Settings > Models > Accounts names it by its plan and shows its 5 hour and weekly windows with their resets, read from Z.ai's quota endpoint. Settings > Subscriptions lists it read only, as a plan that uses an API key. GLM calls go where they went before.

### Fixed
- A usage limit falls back to another model on its own. When no plan for the same model is ready and no `limits.fallbacks` entry matches, the turn moves to the first entry of your Refusal fallback list that is another model, can be called, and whose plan or key is not paused or limited. It says "X hit its limit. Falling back to Y for this turn." Configured `limits.fallbacks` still win. A model that hit its limit in a turn is not tried again in that turn.
- A Task or Delegate subagent at a usage limit now fails over the same way a chat does. If nothing is left, it no longer ends with "stopped at a usage limit". It waits for the reset, continues on its own, and sends its report to the parent as a background task's `<subagent_result>`.
- A Refusal fallback entry at its usage limit first tries the same model on your next ready plan, then moves on to the next entry.
- Chores (titles, summaries, memory, compaction) that hit a usage limit retry once on the next fallback model before they fail.
- Codex `usage_limit_reached` and `usage_not_included` errors sent mid-stream or with a non-429 status count as usage limits, not server or request errors. Gemini `RESOURCE_EXHAUSTED` on a non-429 status counts as a rate limit.
- Android's Usage page shows the latest numbers. It reloads when you return to the app and a couple of seconds after new calls are recorded, and its usage and limit reads run at the same time. Two accounts on one provider each keep their own limit card, with the account named on it, and budget limits read "read from the ledger".

## [0.4.23] - 2026-10-24

### Added
- A model without vision (GLM-5.3) can read images. Each image in an attachment or a tool result (a Read of a PNG, a screenshot) is transcribed once by a model with vision: all its text exactly, then a short description of its layout, charts and UI. The model gets it as `[image NAME, transcribed by MODEL: ...]`. The text is stored with the message, so later requests send the same bytes. Set the model with `conclave config set models.vision <provider/model>`; unset, the hub takes the small model or the default model, whichever has vision first. A member's session uses only models the member may use. Usage rows show the purpose `vision`. With no vision model, an image over 5 MB of base64, more than 8 new images in one request, or a failed call, the model gets a note that says why.

### Fixed
- A Code chat in the Home folder no longer shows "~ is not on <device>." with Choose folder / Continue without files. The folder check now expands `~` before it looks for the folder.
- Grep: when `path` is a single file and `output_mode` is not given, show the matching lines instead of listing that one file. Directories keep `files_with_matches` as the default.
- TodoWrite: accept a list of plain strings (each becomes a pending todo, the first in progress when none is) and a single todo object sent without the `todos` wrapper. Bad statuses, empty items and a missing list are still rejected.
- Workflow: the tool description and the "did not load" error for an inline or saved script now include a minimal working script (meta literal, one `agent()` call, `return r;`).
- A chat pinned to one signed in plan by its prefix (for example `cliproxy/personal-gpt/gpt-6.1-sol`) that hits its usage limit now continues on the same model on your next plan that serves it, in your account order, skipping paused and limited plans, and keeps that plan for the session. It says "GPT-6.1-Sol (personal-gpt) hit its limit. Continuing on GPT-6.1-Sol (backup-gpt)." Only when no other plan can take it does it use the configured fallbacks or wait for the reset as before. A limit on a prefixed model no longer marks your other plans as limited too. Member sessions never move to the owner's plans.

## [0.4.22] - 2026-10-23

### What's new
- Web and Android: retry a failed provider inference with another model in the same session, preserving the full transcript and completed tools without resending the prompt. Disabled providers and stale retries are rejected; retry offers expire when the hub restarts, and generic prompt replay stays unavailable for unresolved provider failures.

### Fixed
- Preserve the original assistant block order when thinking or redacted thinking follows a tool call, including when consecutive assistant messages merge.

### Added
- Bounded, content-free provider boundary evidence for HTTP 400 signed-thinking replay rejections: session/model identifiers, request and tool hashes, reported indexes, and capped block type/byte/hash metadata for the suspect and last assistant messages. Compares against the previous completed request in the same provider instance and session/model/user partition, with at most 64 entries. Normal requests and unrelated errors emit no replay diagnostic. This gathers evidence; it does not fix the rejection or change history, retries, or provider settings.

## [0.4.21] - 2026-10-23

### Added
- Sessions can hand you files. The new ShareFile tool turns a file a session made (a PDF, an image, a spreadsheet, a zip) into a file card in the chat, with a preview for images, PDFs and plain text, and a Download button. Chat gets it for files a delegated job made; the assistant and Code get it with their other tools.
- Sessions on the hub with no project folder (Chat, the assistant) save files for you under `<home>/outputs/<session>`, and the prompt says so.
- The Outputs card in the session panel now lists shared files too, so a file made with Bash shows up.
- Android: a file a session shared shows as a card under the turn's work, with its name, type and size, Open (copied to the app's `shared/` cache and opened in the app for its type) and Save (the system's save picker).
- Shared files come only from `GET /api/sessions/:id/files/:toolUseId`. The hub finds the ShareFile result in that session's own messages and checks the path again on every download. No path comes from the request.
- A shared file must be in the session's folder, its outputs folder, or the folder of a session it started. On the hub, symlinks are resolved first, the hub's private files are refused, and nothing else under the hub home is served. Under the hub user's home only a real subfolder counts: a session in `~`, `~/`, `/home` or `/` never shares `~/.ssh`. Regular files with one link only (a hard link could name a private file), 30 MB at most.
- A download opens the checked file with `O_NOFOLLOW` and sends it only when its device and inode match the check, so a file swapped in between is refused. It makes no folders, and a member's download goes through the same guard as her tools.
- The web shows a file card only for a ShareFile call's result, never for `meta.file` on another tool's.
- Downloads are attachments with `nosniff` and a `sandbox` CSP. Only PDF, PNG, JPEG, GIF and WebP may open inline, so SVG and HTML never run as the hub's page. Each download is in the audit log. Untrusted agents never get ShareFile.

### Changed
- Provider config: `responsesWire: { models }` and `geminiWire: { baseUrl, models }` next to `anthropicWire` send matching models over the Responses or Gemini wire on one provider id.

### Fixed
- GLM on the Z.ai Coding Plan sees every tool again. `zai` now uses Chat Completions at `https://api.z.ai/api/coding/paas/v4`, as opencode does, instead of the Anthropic shim at `/api/anthropic`, which kept only the last tool (ToolSearch) of a long tool list and added its own MCP tools. A config that pinned the old address moves to the new one when the hub loads it, once: the entry gets `migrated: "paas-v4"`, so a later switch back in Settings or `conclave config set` survives restarts; another `/anthropic` address keeps the Anthropic wire, and an address with a `${...}` placeholder is left alone. The model gateway still sends Anthropic-format calls for `zai` (`/gw/anthropic`, `/gw/p/zai/v1/messages`, aliases like `zai/glm-5`) to `https://api.z.ai/api/anthropic`, named by the new `anthropicBaseUrl` provider setting.
- GLM thinking on Z.ai: Effort off now sends `thinking: { type: "disabled" }` (Z.ai thinks unless told not to), and so do calls that set no effort (titles, memory, small model); on sends `clear_thinking: false`, so GLM keeps its reasoning across a tool loop.
- Structured output on Z.ai: its Chat Completions take `response_format` `json_object` only, so the schema goes in the system prompt.
- GPT models on a signed in ChatGPT plan (CLIProxyAPI) go over the Responses wire, so an image a tool returns stays inside that tool's result instead of a later user message.
- Gemini models on a signed in Google plan (CLIProxyAPI) go over the native Gemini wire, so tool results pair with their calls by name and thought signatures survive.

## [0.4.20] - 2026-10-23

### What's new
- Daybreak Blue in the model picker: a ChatGPT plan whose own model list has Daybreak (as Codex shows it) gets a "Daybreak Blue" row under OpenAI. It runs GPT-6-Sol on that plan with Daybreak Blue and never sends the retiring alias. Daybreak Red runs gpt-5.6-cyber. The Cyber access choice on GPT-6 rows stays.
- Refusal retries with Daybreak: a ChatGPT plan marked "Use when a model refuses" and approved for Daybreak retries a refused GPT turn with Daybreak Blue. It keeps the same model when that model takes Blue, else uses GPT-6-Sol, and it can retry on the plan that refused. A refused Claude turn goes to that plan on GPT-6-Sol with Daybreak Blue. The notice names it ("Answered by GPT-6-Sol, Daybreak Blue"), and the session's own Cyber access stays as it was.
- Settings > Web search: pick the engine WebSearch uses from 12 free engines (Tavily, Exa, LangSearch, Linkup, Firecrawl, You.com, Serper, SerpApi, Jina, Brave, your own SearXNG, or DuckDuckGo with no key). Each shows its free allowance, whether it needs a card, and the steps to get a key with links. A key you paste is stored as a hub secret and never shown again; Test runs one real search. With Choose automatically, the hub uses the first engine with a key, in the order shown.
- Hidden models: list model refs or patterns like `cliproxy/glm-*` in Settings > Models > Defaults (`models.hidden`). Pickers leave them out, no tier, fallback, agent, workflow or task uses them, and a chat saved on one says so instead of switching.

### Changed
- When a site blocks the hub (a block page, a login wall, a bot check, a Cloudflare challenge), WebFetch, WebSearch and the browser retry once through the proxy in Settings > Browser, in the hub's own country, and say so in one line. Without a proxy they say plainly that the site blocked the hub. A member's request never uses the owner's proxy.

### Fixed
- A ChatGPT plan's own model list was read but never applied to its account, so on hubs like the owner's the Accounts page kept CLIProxyAPI's names ("GPT 6.0 Astra") and models the plan hides (Codex Auto Review). It now shows the plan's names and leaves the hidden models out. A failed read of the list is now logged as a warning instead of a debug line.
- A workbench session lost its Cyber access setting when saved or changed (for example on a title update). It now keeps it.
- A saved `gpt-daybreak-blue-latest` ref now runs GPT-6-Sol, which takes Daybreak Blue. Before, it ran gpt-5.6-sol, which does not, so Blue was never sent.
- Attached text files (Markdown, HTML, code, a read zip) reach every model again. Z.ai and other Anthropic-compatible endpoints dropped them, so GLM said nothing was attached. They now go as text on every wire, up to 200 KB per file and 512 KB per message, with a note where a file is cut. A PDF, archive or binary a model cannot read gets a one-line note instead of vanishing, and a file the browser sends with no type (a `.md`, a `.zip`) is known by its name.
- GLM on Z.ai sees Conclave's tools again. Z.ai's Anthropic endpoint kept only the tool marked for caching and swapped the rest for its own, so GLM could not Read, run Bash or return structured output. Only Claude models get a cache marker on the tool list now; system and message caching are unchanged.
- GPT models on the Responses API read images from a tool (a Read of a PNG) again. The image now rides in its call's `function_call_output` instead of a later user message, and a PDF a tool attaches goes along the same way. Chat Completions and Gemini send a tool's PDF too.
- Files inside tool results follow the attachment rules: text files go as text, and a model the catalog lists without vision gets a one-line note for an image instead of a picture it cannot read.
- ToolSearch no longer lets an agent search in circles: a search for a Conclave tool the agent does not have (Delegate, Task in a subagent) says it is not available, a search that finds nothing lists the tools the session has, and from the third empty search in a turn the loop guard warns and then ends the turn.
- Settings > Refusal fallback: a step on an API model names its key (for example "Z.ai API key") instead of "Your order".
- Android: tapping a "Message from subagent" row no longer crashes the app.

## [0.4.18] - 2026-10-23

### What's new
- Cyber access: on GPT models from a ChatGPT plan, choose Default, Standard or Daybreak Blue (Daybreak Red on gpt-5.6-cyber) next to effort. Conclave sends it as OpenAI's `access_programs`, tells you when a different program served the reply, and explains OpenAI's access errors.
- Each ChatGPT plan's own model list, read as Codex reads it: its names, which models are hidden, and each model's efforts up to `ultra` with its default.
- A finished subagent or workflow shows one "Message from subagent" row with its state, which opens to the report.

### Changed
- The model picker shows each model once, by name only, grouped by maker and family, newest first. Other routes to the same model sit behind "via". Effort and thinking variants fold under their model; image and review models are out of the chat picker; dates are gone from names.
- The retiring Daybreak aliases (`gpt-daybreak-blue-latest`, `gpt-daybreak-red-latest`, retired by OpenAI on October 28) map to their models with the matching Cyber access.

### Fixed
- No more empty message bubbles after a subagent or workflow finishes, or for messages with only hook feedback.

## [0.4.17] - 2026-10-23

### What's new
- `/btw <question>`: ask a side question while a turn runs. It gets its own quick answer from the session's model, as a card you can dismiss, and never enters the turn or the transcript.
- A message you send while a turn works is delivered into that turn right after the current tool call, as Claude Code does. A turn that only writes text keeps it for its own next turn.
- Held messages show "Stopped" with a Send button and an x, on the web and on Android.

### Changed
- Stop, Edit and Retry keep what you queued (held, visible) instead of dropping it.
- Agents never block a turn on a long wait; they start it in the background or hand it to a background agent, so your messages are read.
- The README is a front page for the public repo.

### Fixed
- Queued messages were lost when a turn was stopped or the hub restarted. They are now saved on the hub and survive a restart.
- An agent's tier model (deep, fast) skips a model that answered "model not found" for 6 hours.
- Members' own plans: the tool guard refuses more forms of member and hub secret paths; a granted member gets a clear refusal when the hub's CLIProxyAPI is off; a member's empty Accounts page points to Subscriptions; a member's CLIProxyAPI view never carries the hub's token.

## [0.4.16] - 2026-10-23

### What's new
- Members' own plans: each member signs in their own Claude and ChatGPT plans, on a CLIProxyAPI of their own, with their own Subscriptions and Accounts.
- Two members cannot see or use each other's plans.
- A chat that clones a repo or works in one, started from a home folder, moves into that repo's project.
- WebFetch reads Reddit threads and listings through Reddit's JSON, and says plainly when Reddit or the search engine blocks the hub.

### Changed
- Conclave is now open source under the AGPL-3.0 license.
- The web folds a running turn's steps into one closed row, as Android does, with what runs now as its line.
- Subagents and delegated sessions run in the permission mode of the chat that started them, never plan mode unless that chat is. A read-only job loses the file edit tools instead.
- Chats are named from their first exchange and renamed once after the third turn. A title you set is never changed.
- Commits made by agents keep you as the only author and end with a `Committed-by: Conclave (model)` line.
- Releases and updates now come from the main repo, default-cybe/conclave. Installs made before 0.4.16 keep updating, and move over with this update.
- The website moved to https://conclave.dymnitguys.com.
- CI runs only on main and on pull requests.
- Hardened the GitHub workflows: pinned actions, tighter permissions, no signing key near install scripts.

### Fixed
- An agent whose model the hub cannot serve falls back to the chat's model instead of failing.
- Members' own plans, from the review: no CLIProxyAPI left running after a hub crash, no crash loop at start, a failed start can be retried, a sign-in in progress survives signing out another plan, a call never moves to the hub's plan mid-call, and two installs no longer collide.

## [0.4.15] - 2026-10-23

### What's new
- Accounts: "Use when a model refuses" on a plan or key.
- Accounts: sign in with a sign-in name or an email.
- Android: pair a device from the Devices screen.
- Desktop: sign in to a hub with a name and password.

### Changed
- Model picker: makers first, their models one level in.
- Accounts: a plan's short name is learned from its models, and ChatGPT plans list their own models.

### Fixed
- A flaky zip test now waits for the model request, not only the reply row.

## Older versions

See GitHub releases.
