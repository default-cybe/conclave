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
| sibling-gap | Handlers load an object by id | Every handler of an object type applies the same owner or tenant guard | 862, 863, 639, 284 | none |
| missing-auth | Routes, RPC, queues or sockets are registered | Every entry point to an action needs the same sign-in and role | 306, 287, 288, 269 | none |
| account-linking | OAuth, OIDC, SAML or social sign-in | A sign-in links by email only when the provider verified it | 287, 290, 345 | none |
| dead-guard | A variable records a security decision | A recorded decision is read on every path it should gate | 693, 754, 841 | none |
| signature-check | Signatures, certificates, tokens or webhooks are verified | The bytes verified, with a trusted key and algorithm, are the bytes used | 347, 295, 345 | none |
| incomplete-fix | A past advisory or security fix commit | A fix closes the class on every path, not one payload | the CWE of the original | as the original |
| injection | Input reaches SQL, a shell, a template or HTML | Input is bound or escaped for the exact interpreter that reads it | 74, 77, 78, 79, 89, 94, 1336 | DVL |
| path-boundary | File, archive or upload names come from input | A path is resolved first and checked against the base after | 22, 59, 73, 98, 434 | DVL for 22, 73, 98 |
| outbound-fetch | The server fetches a URL a user sets | The address is checked where it is used, after redirects | 918 | none |
| unsafe-decode | Serialized objects, YAML or XML from input | Data that crosses a trust boundary cannot pick types or entities | 502, 611, 913 | none |
| sandbox-boundary | User or model code is run | Untrusted code never shares a realm with the host | 94, 693, 913 | DVL for 94 |
| model-output-trust | Model output drives a tool, query or render | An action is authorised as the user, and outside text cannot widen it | 1426, 1427, 1434 | none |
| parser-mismatch | Two components parse the same input | The checker and the consumer read the input the same way | 436, 444, 180 | none |
| race-state | A balance, quota or one-time token is checked then changed | Check and change are one atomic step | 362, 367 | none |
| data-exposure | Responses, errors, logs, exports or caches carry private fields | A field reaches only the roles allowed to read it | 200, 312, 524, 552 | none |
| weak-crypto | Code picks a cipher, mode, IV, random source or password hash | Secrets come from a secure random source, and a nonce is never used twice | 326, 327, 330, 916 | none |
| load-path | Code, libraries, plugins or updates load from a path or URL | A lower-privileged user cannot change what a higher one loads | 426, 427, 494, 732, 829 | none |
| length-copy | C, C++ or unsafe code reads lengths from input | The length checked is the length copied, and it fits | 119, 120, 121, 122, 130, 787, 190 | MUS; DVR for 130; TCM for 190 |
| unbounded-walk | C, C++ or unsafe code walks strings or arrays | Every walk has a limit, checked before the read | 125, 126, 129, 170 | MUS; DVR for 129, 170 |
| inverted-compare | C or C++ decides on a memcmp result | A comparison result is tested against zero | 697, 253, 480 | TCM for 697 |
| object-lifetime | Code frees, refcounts or shares objects | Nothing uses an object after its last reference is gone | 416, 415, 476, 401 | MUS for 416, 476; MMN for 415, 401 |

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
