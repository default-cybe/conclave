---
name: hunt-classes
description: Pick which bug classes to hunt from what a target's code shows, with the invariant, how to list every site, the runtime proof, and the CWE and NIST BF mapping of each class.
---

# hunt-classes

For authorised testing of in-scope assets only. The security-hunt workflow sweeps these classes by itself: recon matches the triggers and each match gets one hunter. Use this skill to hunt by hand, to pick `args.classes`, or to classify a finding.

## Classes

BF is the NIST Bugs Framework class. "none" means NIST publishes no BF class for it, which is so for access control, sign-in, crypto and race bugs.

| Id | Trigger in the target | Invariant | CWE | BF |
| --- | --- | --- | --- | --- |
| sibling-gap | Handlers load an object by id | Every handler of an object type applies the same owner or tenant guard | 862, 863, 639, 284, 285 | none |
| missing-auth | Routes, RPC, queues or sockets are registered | Every entry point to an action needs the same sign-in and role | 306, 287, 288, 269 | none |
| account-linking | OAuth, OIDC, SAML or social sign-in | A sign-in links by email only when the provider verified it | 287, 290, 345 | none |
| dead-guard | A variable records a security decision | A recorded decision is read on every path it should gate | 693, 754, 841 | none |
| signature-check | Signatures, certificates, tokens or webhooks are verified | The bytes verified, with a trusted key and algorithm, are the bytes used | 347, 295, 345 | none |
| incomplete-fix | A past advisory or security fix commit | A fix closes the class on every path, not one payload | the CWE of the original | as the original |
| injection | Input reaches SQL, a shell, a template or HTML | Input is bound or escaped for the exact interpreter that reads it | 74, 77, 78, 79, 89, 94, 1336, 116, 134, 138 | DVL |
| path-boundary | File, archive or upload names come from input | A path is resolved first and checked against the base after | 22, 59, 73, 98, 434, 706 | DVL for 22, 73, 98 |
| outbound-fetch | The server fetches a URL a user sets | The address is checked where it is used, after redirects | 918, 441 | none |
| unsafe-decode | Serialized objects, YAML or XML from input | Data that crosses a trust boundary cannot pick types or entities | 502, 611, 913 | none |
| sandbox-boundary | User or model code is run | Untrusted code never shares a realm with the host | 94, 693, 913, 653, 243 | DVL for 94 |
| model-output-trust | Model output drives a tool, query or render | An action is authorised as the user, and outside text cannot widen it | 1426, 1427, 1434, 1039 | none |
| parser-mismatch | Two components parse the same input | The checker and the consumer read the input the same way | 436, 444, 180 | none |
| race-state | A balance, quota or one-time token is checked then changed | Check and change are one atomic step | 362, 367, 662 | none |
| data-exposure | Responses, errors, logs, exports or caches carry private fields | A field reaches only the roles allowed to read it | 200, 312, 524, 552 | none |
| weak-crypto | Code picks a cipher, mode, IV, random source or password hash | Secrets come from a secure random source, and a nonce is never used twice | 326, 327, 330, 916, 1291 | none |
| load-path | Code, libraries, plugins or updates load from a path or URL | A lower-privileged user cannot change what a higher one loads | 426, 427, 494, 732, 829, 428, 673 | none |
| cross-site | Cookies sign requests in, or CORS, frames, postMessage or sockets are set up | A state change needs proof that this site's own page asked for it | 352, 942, 346, 1385, 1021 | none |
| ui-deception | Input sets a redirect, a link, or the words of a prompt | People see where they go and what they approve | 601, 451, 357 | none |
| object-binding | Request bodies bind to models, or merge into objects | Only named fields can be set by the caller | 915, 1321 | none |
| host-trust | Links, routes or cache keys use Host or forwarded headers | A header a client can set never picks an address or a cached answer | 348, 349, 644 | none |
| account-recovery | Password reset, email change, invites or a second factor | A recovery step is single use, unguessable and as strong as the sign-in it replaces | 640, 304, 620, 204 | none |
| session-handling | The app issues sessions, cookies or tokens | A session changes at sign-in and dies at sign-out, password change and expiry | 1462, 384, 1469, 1472, 614, 1275, 565 | none |
| limit-bypass | Logins, codes, coupons, votes or paid actions can be repeated | The server counts tries per account and refuses the next one | 799, 307, 837, 804 | none |
| client-trust | A price, quantity, role, step or flag comes back from the client | The server works the value out again | 602, 807, 471, 501, 454, 15, 654, 656 | none |
| role-assignment | Roles, groups, owners or tenants are set or inherited | Nobody can give away more than they hold | 282, 286, 1220, 266 | none |
| embedded-secret | Source, bundles, images, tests or docs ship to someone | No working key is in what others can read | 798, 540, 615 | none |
| supply-chain | Dependencies, CI workflows, install scripts or release steps | Outside code and text never reach a privileged step unpinned | 1357, 506, 1395 | none |
| fail-open | Errors, timeouts or missing config on the path of a check | A check that cannot finish refuses | 755, 636, 705, 430, 431, 393 | none |
| check-order | A check and the act it guards are separate steps | The act runs after the check, and stops when it says no | 670, 696, 698, 358 | none |
| loose-match | An allowlist, denylist, regex or partial compare guards something | The match covers the whole value and every form of it | 183, 184, 185, 1023, 1024, 1025 | none |
| input-shape | A parser or validator takes structured input | Missing, extra, repeated and odd fields are refused, not guessed | 20, 228, 240, 172, 463 | DVR for 230, 232, 1284 to 1289 |
| number-conversion | Sizes, indexes, money or quotas are computed or converted | The value keeps its range, sign and unit | 128, 131, 135, 191, 193, 369, 468, 469, 1335, 1339, 1474 | TCV for 681, 704 |
| resource-exhaustion | Input sets a size, count, depth, pattern or amount of work | Work is bounded before it starts | 400, 834, 410 | MMN for 400, 770, 789 |
| unsafe-default | Defaults, debug switches, setup pages or unset values | A fresh or half-configured install is closed | 665, 489, 1269 | MUS for 456, 457, 665, 908, 909 |
| exposed-resource | Mobile components, IPC, temp files, shared memory or buckets | Other apps, users and tenants cannot reach it | 668, 669, 749, 926, 927, 922 | none |
| open-channel | Listeners, sockets or transports are opened | The other end is proven and the traffic is protected | 311, 757, 923 | none |
| stale-state | Rights, prices or records are cached, copied or expire | A copy dies when its source changes | 672, 1250, 1473, 1475, 372, 439, 1478 | none |
| side-channel | Time, size, cache or error text depends on a secret | An observer learns nothing about the secret | 203, 1229, 1420 | none |
| kernel-boundary | Drivers, ioctls, syscalls or shared memory take user pointers | Every address and size from user space is checked and copied once | 781, 782, 822, 823 | DVR for 781; MUS for 822 |
| api-contract | Security code calls a library, platform or standard | The call keeps the contract its documentation sets | 573, 1177, 684, 758 | none |
| audit-trail | Sign-ins, admin acts or denials are logged | A security event is recorded and cannot be forged | 221, 117, 778 | DVL for 117 |
| length-copy | C, C++ or unsafe code reads lengths from input | The length checked is the length copied, and it fits | 119, 120, 121, 122, 130, 787, 190 | MUS; DVR for 130; TCM for 190 |
| unbounded-walk | C, C++ or unsafe code walks strings or arrays | Every walk has a limit, checked before the read | 125, 126, 129, 170 | MUS; DVR for 129, 170 |
| inverted-compare | C or C++ decides on a memcmp result | A comparison result is tested against zero | 697, 253, 480 | TCM for 697 |
| object-lifetime | Code frees, refcounts or shares objects | Nothing uses an object after its last reference is gone | 416, 415, 476, 401, 404, 911, 666 | MUS for 416, 476; MMN for 415, 401, 404 |

## Steps

1. Read the scope, then match triggers. Write the file:line that shows each one. No evidence, no sweep.
2. For each match, list every site with a command and save the count. Read them all. A sweep of 40 of 200 sites is a partial sweep: say so.
3. State the invariant, find the sibling that keeps it, and quote the site that breaks it.
4. Apply the three kill rules before you write a lead.
5. Give each lead its most specific CWE, and what it yields and needs in the bughunt-catalogue vocabulary, so bug-chaining can pair it.

## Kill rules

- Boundary: it must cross a documented boundary (another tenant, a role that is denied that data, data from a non-peer). Shared state in a single-tenant app is by design.
- Downstream: read the next validator or serializer. If it rejects the input, the lead is dead.
- Runtime: source is a lead. It is a finding only when the shipped version does it 3 of 3 times and the negative control holds.

## Pitfalls

- Kills can be wrong. Open a high-value kill again when its reason was not tested.
- Repeated clean sweeps of a mature core mean move to the newest feature, not sweep again.
- A CWE is a label, not evidence. When none fits well, use the parent and say so.
- The BF column follows NIST's published CWE lists for input and memory bugs, and its description of the data type classes. NIST marks parts of those pages "to be updated".
