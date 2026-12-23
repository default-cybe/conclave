#!/usr/bin/env bash
# Screenshots of the Android app on a running emulator, paired with the demo
# hub (scripts/demo-hub.ts, started with --url http://10.0.2.2:7810 so the
# pairing link names the address the emulator reaches the host at).
#
#   bash scripts/screenshots/android.sh <demo info.json> <apk or folder with it> [out dir]
#
# .github/workflows/screenshots.yml runs it in the emulator step. It installs
# the app, shoots the Connect screen, opens a conclave://pair link (the form
# fills in) and taps Pair, then shoots the screens of docs/design/MOBILE-V2.md
# 9, light and dark: Home, the side panel, Chats, Code, the Inbox, Settings,
# a session with its tool line folded and open, an approval, a question and a
# chat, and at the end Home with nothing waiting. Taps find their target by
# its text or its content description in a uiautomator dump; the side panel
# opens with the Menu button.
set -euo pipefail

info=$1
apk=$2
out=${3:-docs/screenshots/apps/android}
pkg=dev.conclave.app
activity="$pkg/.MainActivity"
work=$(mktemp -d)
mkdir -p "$out"

# on a failure, keep what explains it next to the screenshots: the screen, the last UI dump and the log
finish() {
  code=$?
  if [ "$code" -ne 0 ]; then
    echo "android: failed with exit code $code; saving the screen, the UI dump and logcat to $out" >&2
    adb exec-out screencap -p >"$out/failed.png" 2>/dev/null || true
    [ -f "$work/ui.xml" ] && cp "$work/ui.xml" "$out/failed-ui.xml"
    adb logcat -d -t 600 >"$out/failed-logcat.txt" 2>/dev/null || true
    # the app's own crash: the -t 600 tail is often all uiautomator by the time a wait gives up
    adb logcat -d -b crash >"$out/failed-crash.txt" 2>/dev/null || true
    echo "android: crash buffer:" >&2
    cat "$out/failed-crash.txt" >&2 || true
    adb logcat -d 2>/dev/null | grep -A30 FATAL >&2 || true
  fi
  rm -rf "$work"
}
trap finish EXIT
if [ -d "$apk" ]; then for f in "$apk"/*.apk; do apk=$f; break; done; fi

# a value from the info file: url, token, sessions.fix, addresses.0
field() {
  python3 - "$info" "$1" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."):
    d = d[int(k)] if isinstance(d, list) else d.get(k)
    if d is None:
        break
print("" if d is None else d)
EOF
}

hub=$(field url)
token=$(field token)
phone_url=$(field addresses.0)

# a fresh client pairing link (codes are single use and last 10 minutes)
pair_link() {
  curl -fsS -X POST -H "authorization: Bearer $token" -H 'content-type: application/json' -d '{"kind":"client"}' "$hub/api/pairing" >"$work/pairing.json"
  python3 - "$work/pairing.json" "$phone_url" <<'EOF'
import json, sys, urllib.parse
p = json.load(open(sys.argv[1]))
q = lambda s: urllib.parse.quote(s, safe="")
print(f"conclave://pair?url={q(sys.argv[2])}&code={q(p['code'])}&fp={p['fingerprint']}")
EOF
}

shot() {
  adb exec-out screencap -p >"$out/$1"
  echo "$out/$1"
}

# the screen as uiautomator sees it; it fails while the UI animates, so it tries again.
# The old file goes first, so a failed dump never reads an earlier screen.
dump() {
  for _ in 1 2 3 4 5; do
    adb shell rm -f /sdcard/ui.xml >/dev/null 2>&1 || true
    adb shell uiautomator dump /sdcard/ui.xml >"$work/dump.log" 2>&1 || true
    if adb shell cat /sdcard/ui.xml >"$work/ui.xml" 2>/dev/null && grep -q '<hierarchy' "$work/ui.xml"; then return 0; fi
    sleep 1
  done
  return 1
}

# what the screen held when a wait gave up: the texts uiautomator saw, or why it saw nothing
explain() {
  if [ -s "$work/ui.xml" ] && grep -q '<hierarchy' "$work/ui.xml"; then
    echo "android: texts on screen:" >&2
    python3 - "$work/ui.xml" >&2 <<'PY'
import sys
import xml.etree.ElementTree as ET
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    t = n.get("text") or n.get("content-desc")
    if t:
        print(f"  {t!r} {n.get('bounds')} enabled={n.get('enabled')}")
PY
  else
    echo "android: no UI dump; uiautomator said: $(tr -d '\r' <"$work/dump.log" 2>/dev/null)" >&2
  fi
  adb logcat -d -t 400 AndroidRuntime:E '*:S' >&2 2>/dev/null || true
}

# "x y" of the lowest node whose text or description is exactly $1; "words*" matches what starts with them
find_text() {
  python3 - "$work/ui.xml" "$1" <<'EOF'
import re, sys
import xml.etree.ElementTree as ET
want = sys.argv[2]
prefix = want.endswith("*")
best = None
for n in ET.parse(sys.argv[1]).getroot().iter("node"):
    seen = [t for t in (n.get("text"), n.get("content-desc")) if t]
    if not any(t.startswith(want[:-1]) if prefix else t == want for t in seen):
        continue
    m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", n.get("bounds", ""))
    if m:
        x1, y1, x2, y2 = map(int, m.groups())
        c = ((x1 + x2) // 2, (y1 + y2) // 2)
        if best is None or c[1] > best[1]:
            best = c
if best is None:
    sys.exit(1)
print(best[0], best[1])
EOF
}

# wait up to $2 seconds for $1 on screen; with tap, tap it
# a slow emulator can show "System UI isn't responding" over the app; Wait keeps everything running
dismiss_anr() {
  local xy
  if grep -q "isn&apos;t responding\|isn't responding" "$work/ui.xml" && xy=$(find_text Wait); then
    echo "android: dismissing a not responding dialog" >&2
    # shellcheck disable=SC2086
    adb shell input tap $xy
    sleep 2
    return 0
  fi
  return 1
}

await_text() {
  local text=$1 secs=$2 action=${3:-} xy end=$((SECONDS + $2))
  while [ $SECONDS -lt $end ]; do
    if dump; then
      if dismiss_anr; then continue; fi
      if xy=$(find_text "$text"); then
        # shellcheck disable=SC2086
        if [ "$action" = tap ]; then adb shell input tap $xy; fi
        return 0
      fi
    fi
    sleep 2
  done
  echo "android: \"$text\" did not show in ${secs}s" >&2
  explain
  shot "missing-$(printf '%s' "$text" | tr -c 'A-Za-z0-9' '-').png" >&2 || true
  return 1
}

# the side panel's mode tabs (each described "Code. <detail>", web ModeSwitch; the panel must be open): tap the mode $1
pick() {
  await_text "$1. *" 10 tap
}

# open the side panel and tap the mode $1 in its tabs, then close the panel
panel_pick() {
  local ok=0
  await_text Menu 15 tap && sleep 2 && pick "$1" || ok=1
  sleep 1
  close_panel
  return $ok
}

# the account menu (web AccountMenu.tsx): the account row at the panel's foot (the demo owner is Sam), then its item $1
account() {
  await_text Menu 15 tap && sleep 2 && await_text Sam 10 tap && sleep 1 && await_text "$1" 10 tap
}

# a long press on the text $1 (a panel row's menu)
long_press() {
  local xy
  dump && xy=$(find_text "$1") || { echo "android: \"$1\" is not on screen" >&2; return 1; }
  # shellcheck disable=SC2086
  adb shell input swipe $xy $xy 900
}

# open the side panel with the Menu button and tap the row $1 in it
panel() {
  local ok=0
  await_text Menu 15 tap && sleep 2 && await_text "$1" 10 tap || ok=1
  sleep 1
  close_panel
  return $ok
}

# scroll down until $1 shows (at most 6 swipes), then tap it
scroll_tap() {
  local i
  for i in 1 2 3 4 5 6; do
    if dump && find_text "$1" >/dev/null; then await_text "$1" 5 tap; return; fi
    adb shell input swipe 600 2000 600 900 300 && sleep 1
  done
  await_text "$1" 5 tap
}

# Back closes the side panel when it is open ("Sort and group" shows only there, #443); deep links leave it open,
# so a panel left open would cover every shot after it
close_panel() {
  if dump && find_text "Sort and group" >/dev/null; then adb shell input keyevent KEYCODE_BACK; sleep 1; fi
  return 0
}

# answer what waits on the owner through the hub (deny the approval, take each question's first option),
# so Home can be shot with nothing waiting
resolve_waiting() {
  curl -fsS -H "authorization: Bearer $token" "$hub/api/approvals" >"$work/approvals.json"
  curl -fsS -H "authorization: Bearer $token" "$hub/api/questions" >"$work/questions.json"
  python3 - "$work/approvals.json" "$work/questions.json" >"$work/resolve.txt" <<'EOF'
import json, sys
for a in json.load(open(sys.argv[1])):
    print("approvals", a["id"], json.dumps({"decision": "deny"}))
for q in json.load(open(sys.argv[2])):
    answers = {x["question"]: ((x.get("options") or [{"label": "Yes"}])[0]["label"]) for x in q.get("questions", [])}
    print("questions", q["id"], json.dumps({"answers": answers}))
EOF
  while read -r kind id body; do
    curl -fsS -X POST -H "authorization: Bearer $token" -H 'content-type: application/json' -d "$body" "$hub/api/$kind/$id" >/dev/null || true
  done <"$work/resolve.txt"
}

open_link() {
  adb shell am start -W -a android.intent.action.VIEW -d "'$1'" -n "$activity" >/dev/null
  sleep "${2:-4}"
}

theme() {
  if [ "$1" = dark ]; then adb shell cmd uimode night yes >/dev/null; else adb shell cmd uimode night no >/dev/null; fi
  sleep 3
}

adb wait-for-device
# the action waits for boot already; the package manager can still lag behind it
for _ in $(seq 1 60); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && adb shell pm path android >/dev/null 2>&1 && break
  sleep 2
done
adb devices
adb shell wm size
# no "isn't responding" or crash dialogs over the screens (the emulator is slow under CI load);
# the setting applies at the next configuration change, which the first theme switch makes
adb shell settings put global hide_error_dialogs 1 || true
# the hub on this machine must answer before anything is paired
curl -fsS "$hub/api/health" >/dev/null || { echo "android: the demo hub at $hub does not answer" >&2; exit 1; }
adb install -r "$apk"
# no permission dialogs over the screens: notifications, and the camera for the QR scanner
adb shell pm grant "$pkg" android.permission.POST_NOTIFICATIONS || true
adb shell pm grant "$pkg" android.permission.CAMERA || true

for t in light dark; do
  theme "$t"
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  sleep 6
  shot "connect-$t.png"
done

# pair the way a scanned QR code or a tapped link does: the form fills in, Pair sends it
theme light
open_link "$(pair_link)" 5
shot connect-code-light.png
# the light switch can recreate the screen just as Pair is tapped and lose the tap;
# while the form still shows, tap again (the code is used only once pairing works)
for _ in 1 2 3; do
  await_text Pair 30 tap || break
  await_text Menu 30 && break
done
# paired: Home's top bar has the Menu button
await_text Menu 60
sleep 5

# Security mode on for the demo account, so the picker and the panel show it (#485)
curl -fsS -X PATCH -H "authorization: Bearer $token" -H 'content-type: application/json' -d '{"modes":{"security":true,"canvas":true}}' "$hub/api/me" >/dev/null || true

fix=$(field sessions.fix)
push=$(field sessions.push)
routes=$(field sessions.routes)
chat=$(field sessions.chat)
run=$(field workflowRun)
mem=$(field memoryItem)
mtg=$(field meeting)

# the Next look (owner-only, behind ui.next; the hub reads the ui-next file on each request): Home's top bar
# carries no mode switch (it is in the side panel only, as in Classic); then the panel and a chat.
# Shot before the long Classic pass, so a later failed wait cannot cost these shots
if mkdir -p "$(field home)/.conclave" && touch "$(field home)/.conclave/ui-next" \
  && curl -fsS -X PATCH -H "authorization: Bearer $token" -H 'content-type: application/json' -d '{"next":{"look":"next"}}' "$hub/api/me" >/dev/null; then
  for t in light dark; do
    theme "$t"
    adb shell am force-stop "$pkg"
    adb shell am start -W -n "$activity" >/dev/null
    { await_text Menu 30 && sleep 4 && shot "next-home-$t.png"; } || true
    { await_text Menu 10 tap && sleep 2 && shot "next-panel-$t.png"; } || true
    { open_link "conclave://session/$chat" && sleep 4 && shot "next-chat-$t.png"; } || true
  done
  curl -fsS -X PATCH -H "authorization: Bearer $token" -H 'content-type: application/json' -d '{"next":{"look":"classic"}}' "$hub/api/me" >/dev/null || true
  rm -f "$(field home)/.conclave/ui-next"
  # the running app keeps the look it read until it loads /api/me again: restart it so the Classic pass has the Classic look
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  await_text Menu 30 || true
fi

# the Bug dashboard: the list, a bug open, and the list at the phone's large text size.
# Before the long pass too, so a later failed wait cannot cost these shots
for t in light dark; do
  theme "$t"
  adb shell am force-stop "$pkg"
  { open_link conclave://bugs && await_text "Search bugs" 30 && sleep 2 && shot "bugs-$t.png" \
    && await_text "Template preview*" 10 tap && await_text "Open GLX-20417" 10 && sleep 1 && shot "bugs-open-$t.png"; } || true
done
theme light
adb shell settings put system font_scale 1.5 && sleep 3
{ open_link conclave://bugs && await_text "Search bugs" 30 && sleep 2 && shot bugs-large-text.png; } || true
adb shell settings put system font_scale 1.0 && sleep 3

for t in light dark; do
  theme "$t"
  # the links below stack screens on top of each other; start fresh
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  await_text Menu 30
  open_link conclave://new 3
  # after a cold start the hub's data arrives in parts; "2 need you" under the greeting means it is in
  await_text "2 need you" 30
  shot "home-$t.png"
  await_text Menu 15 tap && sleep 2 && await_text "Sort and group" 10 && shot "panel-$t.png"
  # the account row's menu; Back closes it and leaves the panel open (#485)
  { await_text Sam 10 tap && await_text "Log out" 10 && sleep 1 && shot "account-menu-$t.png"; } || true
  dump && find_text "Log out" >/dev/null && { adb shell input keyevent KEYCODE_BACK; sleep 1; }
  # the mode tabs, then Code's groups with "+" and a row's long-press menu, then Security's hunts (#485)
  { pick Code && sleep 3 && shot "panel-code-$t.png"; } || true
  { long_press "Fix login redirect" && await_text Archive 10 && sleep 1 && shot "row-menu-$t.png" && adb shell input keyevent KEYCODE_BACK && sleep 2; } || true
  # a group's "+": Home in Code, starting in that group's folder; then the panel again
  { await_text "New session in fernway-web" 10 tap && sleep 3 && shot "group-plus-$t.png" && await_text Menu 15 tap && sleep 2; } || true
  # Security (turned on for the demo account above): its hunts and the tabs' five modes
  { pick Security && sleep 3 && shot "panel-security-$t.png"; } || true
  # the panel's mode tabs: Chat, Assistant, Code, Security, Canvas
  await_text "Canvas. *" 10 && shot "mode-picker-$t.png"
  pick Chat && sleep 3 && shot "chats-$t.png"
  # a mode tap keeps the panel open over the top bar and its Menu button
  close_panel
  panel_pick Code && sleep 3 && shot "code-$t.png"
  # the Inbox is the top bar's button ("Inbox, 8 waiting"), not a panel row
  await_text "Inbox, *" 15 tap && sleep 3 && shot "inbox-$t.png"
  # Search: the command palette, empty (Recent and Actions), then with words typed; Cancel closes it
  if panel Search; then
    await_text "Search or run a command" 10 && sleep 1 && shot "search-$t.png"
    adb shell input text "fix" && sleep 3 && shot "search-typed-$t.png"
    await_text Cancel 5 tap || adb shell input keyevent KEYCODE_BACK
    sleep 2
  fi
  # Settings opens from the account menu at the panel's foot, not from a panel row
  account Settings && sleep 3 && shot "settings-$t.png"
  # Settings' Devices, Your account, People, Defaults and Meetings; each page, then Back to Settings
  for page in Devices "Your account" People Defaults Meetings; do
    scroll_tap "$page" && sleep 3 && shot "$(printf '%s' "$page" | tr 'A-Z ' 'a-z-')-$t.png"
    adb shell input keyevent KEYCODE_BACK && sleep 2
  done
  # Settings' Notifications (Hold notifications) and Appearance (Logos, Density, Reduce motion) rows
  for row in "Hold notifications" "Reduce motion"; do
    scroll_tap "$row" && sleep 2 && shot "settings-$(printf '%s' "$row" | tr 'A-Z ' 'a-z-')-$t.png"
    adb shell input keyevent KEYCODE_BACK && sleep 1
  done
  # Settings' Goals (Automation) and Side by side (Advanced); each page, then Back to Settings
  for page in Goals "Side by side"; do
    scroll_tap "$page" && sleep 3 && shot "$(printf '%s' "$page" | tr 'A-Z ' 'a-z-')-$t.png"
    # a goal's detail: the progress log and its subgoals with Complete and Reopen (demo-hub's Run a 10k)
    if [ "$page" = Goals ]; then
      sleep 2 && await_text "Run a 10k" 15 tap && await_text Progress 25 && sleep 2 && shot "goal-$t.png"
      # the sheet, open late or at once, closes first, so the next Back leaves Goals
      sleep 2
      if dump && find_text "Delete goal" >/dev/null; then adb shell input keyevent KEYCODE_BACK && sleep 2; fi
    fi
    adb shell input keyevent KEYCODE_BACK && sleep 2
  done
  # Settings' Memory: Notes (profile first, scope filter), then its Connections, Share and Import & export tabs
  # by link: the Settings rows above can leave the app, so a Settings tap would land on the launcher
  if open_link conclave://memory && await_text Connections 15 && sleep 2 && shot "memory-notes-$t.png"; then
    await_text Connections 10 tap && sleep 3 && shot "memory-connections-$t.png" || true
    await_text Share 10 tap && sleep 3 && shot "memory-share-$t.png" || true
    await_text "Import & export" 10 tap && sleep 3 && shot "memory-files-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 2
  fi
  # Settings' AI connections and Defaults, below the Hub rows; each page, then Back to Settings
  # the AI connections pages open by link (conclave://settings/<page>), so a panel that did not open skips none of them
  for page in accounts limit-fallback refusal-fallback gateway secrets; do
    open_link "conclave://settings/$page" && sleep 4 && shot "$page-$t.png"
    adb shell input keyevent KEYCODE_BACK && sleep 2
  done
  # Accounts' Sign in and API keys pages, under its plans
  open_link conclave://settings/accounts && sleep 4
  scroll_tap "API keys" && sleep 3 && shot "providers-$t.png" && adb shell input keyevent KEYCODE_BACK && sleep 2
  scroll_tap "Sign in" && sleep 3 && shot "subscriptions-$t.png" && adb shell input keyevent KEYCODE_BACK && sleep 2
  adb shell input keyevent KEYCODE_BACK && sleep 2
  # Settings, Workflows and subagents (owner, #510): speed, overflow, hub load and the runaway guards
  scroll_tap "Workflows and subagents" && sleep 3 && shot "workflow-settings-$t.png" || true
  adb shell input keyevent KEYCODE_BACK && sleep 2
  # Workflows > Run a workflow: the launch form with Device, Folder and Budget (#509). A fresh Settings, scrolled to the top
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  { await_text Menu 30 && account Settings && await_text Workflows 15 tap && await_text "Run a workflow" 20 tap \
    && await_text review-changes 20 tap && await_text Device 15 && sleep 2 && shot "workflow-launch-$t.png"; } || true
  # the account menu's Report a problem: Settings > Logs (#485). A fresh start, so the top bar has Menu
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  { await_text Menu 30 && account "Report a problem" && await_text "Download logs" 20 && sleep 2 && shot "logs-$t.png"; } || true
  # All conversations at the panel's end, then List options and Pinned only with its note and Reset (#485)
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  if await_text Menu 30 tap && sleep 2 && scroll_tap "All conversations" && await_text "List options" 20; then
    sleep 2 && shot "all-$t.png"
    { await_text "List options" 5 tap && await_text "Pinned only" 10 && sleep 1 && shot "all-options-$t.png" \
      && await_text "Pinned only" 5 tap && await_text Reset 10 && sleep 1 && shot "all-pinned-$t.png"; } || true
    # the options are kept on the phone: back to the default view
    await_text Reset 5 tap || true
  fi
  # the finished session: its tool calls as one line, then the line open
  open_link "conclave://session/$fix" && shot "session-$t.png"
  # the Code session's composer on a phone: the folder and device chip ("fernway-web · ...") must show under the box
  await_text "fernway-web*" 15 && shot "session-composer-$t.png" || true
  # the line's verb and file are two texts in the UI dump
  await_text redirect.ts 15 tap && sleep 2 && shot "session-open-$t.png"
  # the Edit step's sheet: the diff with line numbers and colours; a tap on a number opens a comment box,
  # Add comment puts it in the tray above the message box (#475). The Edit step sits in the folded
  # "Edited 1 file, ran 1 command" row: close the Read sheet, unfold it, and the lowest redirect.ts is the Edit
  adb shell input keyevent KEYCODE_BACK || true
  sleep 2
  # the fold may still be open from the light pass; tap it only while the Read row is the one redirect.ts
  if dump && [ "$(grep -o 'text="redirect.ts"' "$work/ui.xml" | wc -l)" -lt 2 ]; then await_text "Edited 1 file*" 15 tap && sleep 2 || true; fi
  if await_text redirect.ts 15 tap && sleep 3 && shot "diff-$t.png" && await_text "Comment on line*" 10 tap && sleep 1 \
    && await_text "Comment on line*" 10 tap && adb shell input text "Keep%sthe%sslash%scheck" && sleep 1 \
    && await_text "Add comment" 10 tap && sleep 1; then
    # the first Back may only hide the keyboard; a second one closes the sheet
    adb shell input keyevent KEYCODE_BACK && sleep 2
    dump && find_text "Comments on the diff" >/dev/null || { adb shell input keyevent KEYCODE_BACK; sleep 2; }
    await_text "Comments on the diff" 15 && shot "comment-tray-$t.png" || true
  fi
  # a Security mode finding as its card (#482)
  open_link "conclave://session/$(field sessions.hunt)" && await_text "Finding 1, confirmed" 20 && sleep 2 && shot "finding-$t.png" || true
  # the session's "/" menu (sections, the more row), "@" files and the /design sheet (#461, #462, #470)
  # one step per line, no || true: a menu that does not show fails the run
  open_link "conclave://session/$fix"
  await_text "Type / for commands" 15 tap
  sleep 1
  adb shell input text /
  await_text /btw 10
  shot "slash-session-$t.png"
  adb shell input keyevent KEYCODE_DEL
  adb shell input text @
  # the demo repo's files, listed from the hub's device
  await_text README.md 15
  shot "at-files-$t.png"
  adb shell input keyevent KEYCODE_DEL
  adb shell input text /desig
  await_text /design 10 tap
  await_text "Design direction" 10
  sleep 1
  shot "design-$t.png"
  adb shell input keyevent KEYCODE_BACK && adb shell input keyevent KEYCODE_BACK && sleep 1
  # the session panel (title, then Details in the sheet): its cards, then the Files tab
  open_link "conclave://session/$fix" && sleep 2
  if await_text "Fix login redirect" 15 tap && await_text Details 10 tap && await_text Environment 20; then
    sleep 2 && shot "session-panel-$t.png"
    await_text Files 10 tap && sleep 3 && shot "session-files-$t.png"
    adb shell input keyevent KEYCODE_BACK && sleep 2
  fi
  # the owner's row on the hub (Bypass, "conclave", "budget 97% +2", Opus High, Options, ring) at 360 and 390dp:
  # one line under the box. The density override makes the 1440px screen that many dp wide
  for dp in 360 390; do
    adb shell wm density $((1440 * 160 / dp)) && sleep 3
    open_link "conclave://session/$(field sessions.conclaveHub)" && sleep 3 && shot "quiet-row-${dp}dp-$t.png"
  done
  adb shell wm density reset && sleep 3
  open_link "conclave://session/$push" && await_text "Allow once" 20 && shot "approval-$t.png"
  # the composer send path (#465, #468): a reply while the session waits queues with Edit; Edit puts it back
  # in the box; Ask aside turns the box into /btw. Never sent, and the box is emptied after
  if await_text "Reply, sent after you answer" 10 tap; then
    # the keyboard must be up before the words, or they go nowhere
    sleep 3
    adb shell input text 'also%srun%slint' && sleep 2
    await_text Send 10 tap && await_text Edit 15 && sleep 1 && shot "queued-$t.png" || true
    await_text Edit 5 tap && await_text "also run lint" 10 && sleep 1 && shot "queue-edit-$t.png" || true
    await_text "Ask aside" 10 tap && await_text "/btw*" 10 tap && sleep 1 && shot "aside-$t.png" || true
    adb shell input keyevent KEYCODE_MOVE_END
    # shellcheck disable=SC2046
    adb shell input keyevent $(for _ in $(seq 24); do printf 'KEYCODE_DEL '; done)
    adb shell input keyevent KEYCODE_BACK && sleep 1
  fi
  open_link "conclave://session/$routes" && await_text "Keep the old API route?*" 20 && shot "question-$t.png"
  open_link "conclave://chat/$chat" && shot "chat-$t.png"
  # a chat's own "/" menu, then its skills
  await_text "Reply, or type / for commands" 15 tap
  sleep 1
  adb shell input text /
  await_text /fork 10
  shot "slash-chat-$t.png"
  adb shell input keyevent KEYCODE_DEL && adb shell input keyevent KEYCODE_BACK && sleep 1
  # diagrams in chat (Diagram.kt): the chat opens at its end, the broken block as code with its quiet line under
  # the sequence diagram; then up to the flowchart. Mermaid draws one block at a time, so the line shows last
  diagrams=$(field sessions.diagrams)
  if [ -n "$diagrams" ]; then
    adb logcat -c 2>/dev/null || true
    open_link "conclave://chat/$diagrams" && await_text "Could not draw this diagram" 150 && sleep 3 && shot "diagrams-$t.png" || true
    adb logcat -d -s Diagram:* > "$out/diagram-log-$t.txt" 2>/dev/null || true
    adb shell input swipe 600 900 600 2000 300 && sleep 2 && shot "diagrams-top-$t.png" || true
  fi
  # an html block's Preview (PreviewSheet.kt): rendered with scripts off, then Allow scripts on, then its Source
  page=$(field sessions.page)
  if [ -n "$page" ]; then
    { open_link "conclave://chat/$page" && await_text Preview 30 tap && await_text "Allow scripts" 15 && sleep 3 && shot "html-preview-$t.png" \
      && await_text "Allow scripts" 5 tap && sleep 3 && shot "html-preview-scripts-$t.png" \
      && await_text Source 5 tap && sleep 2 && shot "html-preview-source-$t.png"; } || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
  fi
  # Riley joins the chat (a shared chat): Just talk on, then off again, and Riley leaves (#469)
  riley=$(curl -fsS -H "authorization: Bearer $token" "$hub/api/people" | python3 -c 'import json,sys; print(next((p["id"] for p in json.load(sys.stdin) if p["name"] == "riley"), ""))' || true)
  if [ -n "$riley" ] && curl -fsS -X POST -H "authorization: Bearer $token" -H 'content-type: application/json' -d "{\"party\":\"account:$riley\"}" "$hub/api/sessions/$chat/participants" >/dev/null; then
    # the chat reads its people when it opens: a fresh start opens it again
    adb shell am force-stop "$pkg"
    open_link "conclave://chat/$chat" 8
    await_text "Just talk" 20 tap && sleep 1 && shot "just-talk-$t.png" && await_text "Just talk" 5 tap || true
    curl -fsS -X DELETE -H "authorization: Bearer $token" "$hub/api/sessions/$chat/participants/$riley" >/dev/null || true
  fi
  # the Code session's message sheet has Edit for your own message (#467)
  open_link "conclave://session/$fix" && await_text "After login*" 15 tap && await_text "Rewind to here" 10 && sleep 1 && shot "message-sheet-$t.png" || true
  adb shell input keyevent KEYCODE_BACK && sleep 1
  # Usage: limits first, then spend below the fold (#417)
  open_link conclave://usage && await_text Limits 20 && sleep 3 && shot "usage-$t.png"
  adb shell input swipe 600 2000 600 600 300 && sleep 2 && shot "usage-spend-$t.png"
  if [ -n "$run" ]; then open_link "conclave://workflow-run/$run" && shot "workflow-$t.png"; fi
  # Shared projects (#491): the list, the Fernway portal with Alice's note and code, and Alice's invite
  open_link conclave://projects && await_text "Fernway portal" 20 && sleep 2 && shot "shared-projects-$t.png" || true
  portal=$(field sharedProjects.portal)
  if [ -n "$portal" ]; then
    open_link "conclave://projects/$portal" && await_text Notes 20 && sleep 3 && shot "shared-project-$t.png" || true
    adb shell input swipe 600 2000 600 500 300 && sleep 2 && shot "shared-project-code-$t.png" || true
  fi
  logo=$(field sharedProjects.logo)
  if [ -n "$logo" ]; then open_link "conclave://projects/$logo" && await_text Accept 20 && sleep 2 && shot "shared-project-invite-$t.png" || true; fi
  # Canvas: the files, then the demo's run as block cards. A fresh start, so the top bar has Menu, not Back
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  await_text Menu 30 && panel_pick Canvas && await_text "Library workflows" 20 && sleep 2 && shot "canvas-list-$t.png"
  # the panel over Canvas lists its programs and workflows (#485)
  { await_text Menu 15 tap && await_text "Programs and workflows" 10 && sleep 1 && shot "panel-canvas-$t.png"; } || true
  close_panel
  dump && find_text "Programs and workflows" >/dev/null && { adb shell input keyevent KEYCODE_BACK; sleep 1; }
  # Recent runs sit under the library, below the fold
  adb shell input swipe 600 2400 600 400 300 && sleep 2
  await_text "review-login-fix" 15 tap && await_text "Run of review-login-fix*" 20 && sleep 3 && shot "canvas-run-$t.png"
  # Canvas editing (#511): New makes a blank program; Nodes lists the blocks; a picked block is inserted, saved
  # to the file and opens its inspector. One step per line, no || true: an editor that does not show fails the run
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  # no || true either: a failed lookup must fail the run, not read as "no Canvas sessions" for the cleanup below
  canvas_ids() { curl -fsS -H "authorization: Bearer $token" "$hub/api/sessions" | python3 -c 'import json,sys; print(" ".join(s["id"] for s in json.load(sys.stdin) if s.get("title") == "Canvas"))'; }
  canvas_before=$(canvas_ids)
  await_text Menu 30
  panel_pick Canvas
  await_text "Library workflows" 20
  await_text New 10 tap
  await_text "Tap Nodes to add a block" 20
  sleep 2 && shot "canvas-program-new-$t.png"
  # New made one session titled "Canvas" (core canvas/new.ts); only that one is deleted below
  canvas_after=$(canvas_ids)
  canvas_new=()
  for id in $canvas_after; do case " $canvas_before " in *" $id "*) ;; *) canvas_new+=("$id") ;; esac; done
  [ "${#canvas_new[@]}" -eq 1 ] || { echo "android: Canvas New made ${#canvas_new[@]} sessions, not 1: ${canvas_new[*]:-none}" >&2; exit 1; }
  canvas_sid=${canvas_new[0]}
  await_text Nodes 10 tap
  await_text "Read file" 15
  sleep 2 && shot "canvas-nodes-$t.png"
  await_text "Read file" 10 tap
  await_text "Read file: *" 20
  sleep 2 && shot "canvas-inspector-$t.png"
  # the inserted block is in the file on the hub, not only on screen
  python3 - "$hub" "$token" "$canvas_sid" readFile <<'PY' || { echo "android: the Read file block Canvas inserted is not in the file" >&2; exit 1; }
import json, sys, urllib.parse, urllib.request
hub, token, sid, block = sys.argv[1:]
q = lambda s: urllib.parse.quote(s, safe="")
get = lambda path: json.load(urllib.request.urlopen(urllib.request.Request(hub.rstrip("/") + path, headers={"authorization": "Bearer " + token}), timeout=15))
nodes = [n for f in get(f"/api/sessions/{q(sid)}/flows") for n in get(f"/api/sessions/{q(sid)}/flows/{q(f['name'])}/graph")["graph"]["nodes"]]
sys.exit(0 if any(n.get("block") == block for n in nodes) else 1)
PY
  adb shell input keyevent KEYCODE_BACK
  sleep 2 && shot "canvas-program-block-$t.png"
  # left, the next pass's panel tap would open it, not the Canvas page
  curl -fsS -X DELETE -H "authorization: Bearer $token" "$hub/api/sessions/$canvas_sid" >/dev/null
  # Memory > Map: the tree, the rings, the 3D clusters and timeline, and an item's sheet over the tree and 3D
  open_link "conclave://memory-map?view=tree" && await_text Rings 20 && sleep 2 && shot "memory-map-tree-$t.png"
  open_link "conclave://memory-map?view=rings" && await_text Rings 20 && sleep 2 && shot "memory-map-rings-$t.png"
  if [ -n "$mem" ]; then
    open_link "conclave://memory-map?view=tree&item=$mem" && await_text "Center here" 20 && sleep 2 && shot "memory-map-tree-sheet-$t.png"
    open_link "conclave://memory-map?view=clusters&item=$mem" && await_text "Center here" 20 && sleep 2 && shot "memory-map-3d-sheet-$t.png"
  fi
  open_link "conclave://memory-map?view=clusters" && await_text Clusters 20 && sleep 3 && shot "memory-map-3d-$t.png"
  open_link "conclave://memory-map?view=timeline" && await_text Timeline 20 && sleep 3 && shot "memory-map-timeline-$t.png"
  # Routines: the list with its day axis, then the demo routine's editor; Tasks: the list, then a task's sheet
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  # Routines and Tasks are panel rows of the Assistant tab only; the Assistant tap may close the panel
  await_text Menu 30 && await_text Menu 15 tap && sleep 2 && pick Assistant && sleep 2 && { await_text Routines 5 tap || { await_text Menu 10 tap && sleep 2 && await_text Routines 10 tap; }; } && await_text "PR check" 20 && sleep 2 && shot "routines-$t.png" || true
  await_text "PR check" 10 tap && sleep 3 && shot "routine-editor-$t.png" || true
  adb shell input keyevent KEYCODE_BACK && sleep 2
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  await_text Menu 30 && await_text Menu 15 tap && sleep 2 && pick Assistant && sleep 2 && { await_text Tasks 5 tap || { await_text Menu 10 tap && sleep 2 && await_text Tasks 10 tap; }; } && await_text "Write the demo script" 20 && sleep 2 && shot "tasks-$t.png" || true
  await_text "Write the demo script" 10 tap && sleep 3 && shot "task-detail-$t.png" || true
  adb shell input keyevent KEYCODE_BACK && sleep 2
  # Extensions (#512): the index, Overview, Skills, Commands with a command open, Plugins and its Marketplace, Discover
  if open_link conclave://extensions && await_text Overview 20; then
    sleep 2 && shot "extensions-$t.png"
    await_text Overview 10 tap && await_text Loaded 20 && sleep 2 && shot "extensions-overview-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    # Learned sits below the fold under the demo skills, so wait for one of those
    await_text Skills 10 tap && await_text release-notes 20 && sleep 2 && shot "extensions-skills-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    await_text Commands 10 tap && sleep 3 && shot "extensions-commands-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    await_text Plugins 10 tap && sleep 3 && shot "extensions-plugins-$t.png" || true
    await_text Marketplace 10 tap && sleep 5 && shot "extensions-marketplace-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    await_text Discover 10 tap && sleep 5 && shot "extensions-discover-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    # part 2: Tools, Hooks with Recipes and Built in, MCP servers, Sources
    await_text Tools 10 tap && sleep 4 && shot "extensions-tools-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    if await_text Hooks 10 tap && sleep 4; then
      shot "extensions-hooks-$t.png"
      await_text "Recipes*" 10 tap && sleep 3 && shot "extensions-recipes-$t.png" || true
      await_text "Built in" 10 tap && sleep 3 && shot "extensions-builtin-hooks-$t.png" || true
      adb shell input keyevent KEYCODE_BACK && sleep 1
    fi
    await_text "MCP servers" 10 tap && sleep 4 && shot "extensions-mcp-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    await_text Sources 10 tap && await_text "Load order" 15 && sleep 2 && shot "extensions-sources-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    adb shell input keyevent KEYCODE_BACK && sleep 1
  fi
  # a meeting tomorrow: Start now, the prep and "Also include chats" below the fold
  if [ -n "$mtg" ] && [ "$mtg" != null ]; then
    open_link "conclave://meeting/$mtg" && await_text "Start now" 20 && sleep 2 && shot "meeting-$t.png" || true
    adb shell input swipe 600 2200 600 700 300 && sleep 2 && shot "meeting-prep-$t.png" || true
    adb shell input keyevent KEYCODE_BACK && sleep 2
  fi
  # back to the Chat tab, so the shots after this one see the panel as before
  adb shell input keyevent KEYCODE_BACK && sleep 2
  await_text Menu 15 tap && sleep 2 && pick Chat || true
  close_panel
done

# Home with nothing waiting: the question answered and the push denied on the hub
resolve_waiting || true
# the repo session's pull request with a failed check (on the fake GitHub), so its row offers Fix failing checks
repo=$(field sessions.repo)
curl -fsS -X POST -H 'content-type: application/json' -d '{"sha":"*","runs":[{"name":"test","status":"completed","conclusion":"failure","log":"expected 30, got 15"}]}' "$(field github)/__fake/checks" >/dev/null || true
curl -fsS -H "authorization: Bearer $token" "$hub/api/sessions/$repo/repo?refresh=1" >/dev/null || true
for t in light dark; do
  theme "$t"
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  await_text Menu 30
  open_link conclave://new 3
  sleep 4
  shot "home-empty-$t.png"
  # Home's Code composer on a phone: the folder and device chip beside Permissions, then back to Chat
  pick Code && sleep 3 && shot "home-code-$t.png" || true
  # the Code place sheet from "+" (#506): Search folders…, then Browse… with Show hidden and New folder
  # with a repository picked, the first "A folder" tap only drops it and a second opens the sheet
  if await_text "Add files and more" 10 tap && await_text "A folder" 10 tap && sleep 2 \
    && { { dump && find_text "Search folders…" >/dev/null; } || await_text "A folder" 10 tap; } && await_text "Search folders…" 15 tap; then
    adb shell input text con && sleep 3 && shot "folder-search-$t.png"
    # the keyboard goes first, then the rows
    adb shell input keyevent KEYCODE_BACK && sleep 1
    { scroll_tap "Browse…" && await_text "Show hidden" 15 && sleep 2 && shot "folder-browse-$t.png"; } || true
    adb shell input keyevent KEYCODE_BACK && sleep 1
    adb shell input keyevent KEYCODE_BACK && sleep 1
  fi
  # a repository's open issues under Start from (#505); the issue picked shows as "Add a note for #7"
  { await_text "Add files and more" 10 tap && await_text "A GitHub repository" 10 tap && await_text fernway/portal 20 tap \
    && scroll_tap "#7 Sessions time out*" && sleep 2 && shot "code-issue-$t.png"; } || true
  adb shell input keyevent KEYCODE_BACK && sleep 1
  dump && find_text "Add a note for #7" >/dev/null && shot "code-issue-composer-$t.png" || true
  pick Chat || true
  if [ -n "$repo" ]; then open_link "conclave://session/$repo" && await_text "Fix failing checks" 20 && sleep 2 && shot "repo-fix-checks-$t.png" || true; fi
done

# a tablet (#485): 900dp wide, so the panel always shows. Canvas lists its files in it; the fold button
# leaves a strip of icons, and the strip's button opens the panel again (the fold is kept on the device)
for t in light dark; do
  theme "$t"
  adb shell wm density $((1440 * 160 / 900)) && sleep 3
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$activity" >/dev/null
  { await_text "Fold the side panel" 30 && sleep 3 && shot "tablet-panel-$t.png"; } || true
  { await_text "Canvas.*" 10 tap && await_text "All of Canvas" 20 && sleep 2 && shot "tablet-canvas-$t.png" && await_text "Chat.*" 10 tap && sleep 2; } || true
  { await_text "Fold the side panel" 10 tap && await_text "Open the side panel" 10 && sleep 2 && shot "tablet-folded-$t.png"; } || true
  await_text "Open the side panel" 5 tap || true
  adb shell wm density reset && sleep 3
done
theme light
ls -l "$out"
