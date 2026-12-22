---
name: tool-recon-scan
description: Port, content and certificate discovery on in-scope hosts with nmap, gobuster and crt.sh, at the scope's rate, with the output kept as evidence.
---

# tool-recon-scan

For authorised testing of in-scope assets only. A lab host needs nothing more. A live host needs the approval grant first, and many programs forbid scanners: read the rules and the `no` list in `scope.yaml` before you start.

1. Check the tool is there with `command -v nmap gobuster`. When it is missing, say so and name the device. Do not install it.
2. Certificates first, because they send nothing to the target: `curl -s 'https://crt.sh/?q=<domain>&output=json' | jq -r '.[].name_value' | sort -u`. Keep only names that `in_scope` covers. A name in a certificate is not in scope by itself.
3. Ports: `nmap -sT -sV --top-ports 1000 --max-rate <rate_limit_rps> -oA findings/<target>-hunt/nmap <host>`.
4. Content: `gobuster dir -u https://<host>/ -w <wordlist> -t 1 --delay 1s -o findings/<target>-hunt/gobuster.txt`. Set the delay so it stays under `rate_limit_rps`. Start with SecLists `Discovery/Web-Content/common.txt`. Count the lines first: each one is a request on the grant's budget.
5. Write what answered into `targets/<target>/brief.md`: host, port, version, path, status. Hand versions to tool-osv-mcp and paths to the hunt.

## Pitfalls

- Name each host on the command line. Never pass a host list (`nmap -iL`), an address range or a variable: the scope guard reads the command and cannot check them.
- nmap does not go through the proxy, so the grant does not count its requests. Count them yourself and report the number.
- A 200 for a made-up path means the site answers everything: exclude that length before you trust a hit.
- An open port or a version banner is a lead, not a finding.
- No password guessing, no DoS scripts, and no `--script vuln` on a live host.
