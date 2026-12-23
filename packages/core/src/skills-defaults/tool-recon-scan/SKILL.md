---
name: tool-recon-scan
description: Passive-first discovery on in-scope hosts with crt.sh, subfinder, httpx, katana, nuclei, nmap and gobuster, at the scope's rate, with the output kept as evidence. Has the subdomain takeover check.
---

# tool-recon-scan

For authorised testing of in-scope assets only. A lab host needs nothing more. A live host needs the approval grant first, and many programs forbid scanners: read the rules and the `no` list in `scope.yaml` before you start.

Below, `<out>` is `findings/<target>-hunt` and `<rps>` is `rate_limit_rps` from `scope.yaml`, or the grant's rate when it is lower. Run one tool at a time: each one keeps its own rate.

On the hub, the hunt's commands run in a sandbox whose only way out is the hunt's proxy (`$HTTP_PROXY`). HTTP tools work through it: httpx, ffuf (`-x "$HTTP_PROXY"`), gobuster, katana and nuclei. Anything that opens its own sockets reaches only servers started inside the sandbox, so there is no DNS (`dig`) and no port scan of a live host. When a tool result says the shell has no network sandbox, those still work, and the grant still applies.

1. Check what is there: `command -v subfinder httpx katana nuclei nmap gobuster`. When one is missing, say so, name the device and skip its step. Do not install it. `httpx -version` must answer: a Python tool has the same name. Check each flag below in `<tool> -h`, because old versions lack some.
2. Names, with nothing sent to the target. Fetch `https://crt.sh/?q=<domain>&output=json` with WebFetch: the hunt's gateway refuses it to curl. For a wildcard in `in_scope`, also run `subfinder -d <domain> -silent -duc -o <out>/names.txt`, but only without the sandbox: inside it the proxy refuses subfinder's sources.
3. Filter. Keep a name only when `in_scope` covers it and `out_of_scope` does not. Save the kept ones to `<out>/hosts.txt` and the rest to `<out>/dropped.txt`. A name in a certificate is not in scope by itself. Filter again after each later step that finds a host.
4. Alive: `httpx -u <host>,<host> -no-stdin -t 1 -rl <rps> -sc -title -td -location -j -duc -o <out>/httpx.jsonl`. It does not follow redirects. A `location` on another host goes back to step 3.
5. Crawl: `katana -u https://<host>/ -fs fqdn -dr -jc -d 2 -mdp 100 -ct 5m -c 1 -p 1 -rl <rps> -retry 0 -j -or -ob -duc -proxy "$HTTP_PROXY" -o <out>/katana.jsonl`. `-fs fqdn` keeps it on that host. Give each `out_of_scope` path as `-cos <regex>`, and logout and delete links too. No `-aff`: it fills in forms.
6. Known issues, only when the program allows scanners. Choose narrow `-tags` from what step 4 saw, such as one product name. List first: `nuclei -tl -tags <tags> -etags intrusive,dos,fuzz,fuzzing,bruteforce,brute-force,creds-stuffing,default-login,fileupload,file-upload -duc`. Each line is one request or more for each host, so cut the tags until it fits the grant. Then run the same tags with `-u https://<host> -ni -dr -no-stdin -c 1 -bs 1 -rl <rps> -retries 0 -or -proxy "$HTTP_PROXY" -jle <out>/nuclei.jsonl` in place of `-tl`. Never use `-itags`, `-dast` or `-headless`.
7. Ports, only for a lab server running inside the sandbox: `nmap -sT -sV --top-ports 1000 --max-rate <rps> -oA <out>/nmap 127.0.0.1`. A raw port scan of a live host is not possible here: nmap has no route and reports every port as `filtered`, which says nothing about the host. Do not record it; write that ports were not scanned.
8. Content: `gobuster dir -u https://<host>/ -w <wordlist> -t 1 --delay 1s -o <out>/gobuster.txt`. Set the delay so it stays under `rate_limit_rps`. Start with SecLists `Discovery/Web-Content/common.txt`. Count the lines first: each one is a request on the grant's budget.
9. Write what answered into `targets/<target>/brief.md`: host, port, version, path, status. Hand versions to tool-osv-mcp.
10. Share the entry points: SecurityProject with `action: "record"` and `entries: [{ "entry": "GET /api/invoices/:id", "where": "https://<host>/api/invoices/:id" }]`. Merge paths that differ only in an id, leave out static files, strip tokens, and send at most 150 in one call. Then use the web-playbooks skill on them.

## Subdomain takeover check

No tool needed. Only for names in `<out>/hosts.txt`.
1. WebFetch `https://dns.google/resolve?name=<name>&type=CNAME` (`dig` has no DNS in the sandbox). No CNAME to an outside service: stop.
2. The same with `name=<cname target>&type=A`, then one GET of the name. Look for the service's own "no such site" page.
3. Read the service's current documentation: can anyone claim that name, or must they prove they own the domain?
4. Control: a working sibling on the same service.
5. Report the record, the page and the documentation link as a lead. Never register, claim or upload anything, not even to prove it.

## Pitfalls

- Name each host on the command line. Never pass a host list (`nmap -iL`, `-l`), a pipe, an address range or a variable: the scope guard reads the command and cannot check them.
- katana and nuclei ignore the proxy variables, so they need `-proxy`. Leave it out only when `$HTTP_PROXY` is empty.
- The grant counts an HTTPS tunnel as one request, and nmap never uses the proxy. Count requests from the output files and report the number.
- When `<rps>` is under 1, use `-rlm <per minute>` with httpx and katana, and `-rl 1 -rld <seconds>s` with nuclei.
- A nuclei match is a lead. Repeat it by hand with a control before you record it.
- A 200 for a made-up path means the site answers everything: exclude that length before you trust a hit.
- An open port or a version banner is a lead, not a finding.
- No password guessing, no DoS scripts, and no `--script vuln` on a live host.
