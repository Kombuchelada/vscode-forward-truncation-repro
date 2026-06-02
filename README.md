# Minimal repro: VS Code Dev Containers port forwarding truncates large responses to slow readers

Repro for **[microsoft/vscode-remote-release#9969](https://github.com/microsoft/vscode-remote-release/issues/9969)**.

VS Code's Dev Containers / Remote port forwarding truncates large HTTP responses
when the client reads **slowly**, dropping the tail of the body after roughly
**12–14 s**. The browser reports `ERR_INCOMPLETE_CHUNKED_ENCODING` (chunked
responses) or `ERR_CONTENT_LENGTH_MISMATCH` (Content-Length responses) — the same
underlying truncation, surfaced two ways. It does **not** happen with a
Docker-published port or with plain WSL port forwarding, and it does **not**
happen reading the same endpoint directly inside the container.

This repro is **deterministic and browser-free** (plain `curl`), which rules out
the Chrome `TcpSocketIoCompletionPortWin` theory raised in the issue thread.

## What's in here

- `.devcontainer/devcontainer.json` — base Node image, `forwardPorts: [8080]`.
- `server.js` — streams a 10 MiB body bound to `127.0.0.1` (so the host reaches it
  via VS Code forwarding). `?mode=chunked` (default) or `?mode=cl`.
- `run-repro.sh` — the in-container control runs (no forwarder).

## Steps

1. Open this folder in VS Code → **Reopen in Container** (Dev Containers extension).
   Host: Windows + Docker Engine installed **inside WSL2** (not Docker Desktop).
2. In the container terminal: `node server.js`
3. VS Code auto-forwards `8080` (or it's in `forwardPorts`). Confirm `localhost:8080`
   on the host maps to the container.

### A — Host, through the VS Code forwarder, SLOW read → truncates every time
Run on the **Windows host** (PowerShell):
```powershell
curl.exe -s --limit-rate 300k -o NUL -w "A host/slow: size=%{size_download} exit=%{exitcode} time=%{time_total}s`n" http://localhost:8080/?mode=chunked
```
Expected (BUG): `size` ≈ 3–4 MB of 10485760, non-zero exit (observed `exit=18`,
`CURLE_PARTIAL_FILE`; `56`/`CURLE_RECV_ERROR` also occurs), after ~11–14 s. Repeat
a few times — it is consistent, not occasional.

### B — Host, through the forwarder, FULL speed → completes
```powershell
curl.exe -s -o NUL -w "B host/fast: size=%{size_download} exit=%{exitcode} time=%{time_total}s`n" http://localhost:8080/?mode=chunked
```
Expected: `size=10485760 exit=0` (it finishes inside the ~12–14 s window).

### C — In-container, no forwarder, SAME slow read → always full
In the **container** terminal:
```bash
bash run-repro.sh
```
Expected: every run `size=10485760 exit=0`, even `--limit-rate 300k`.

## Why this isolates the forwarder

**A vs C** is the smoking gun: identical 10 MiB body, identical 300k read rate,
`exit=0` in the container but truncated on the host. The only difference is the
VS Code port-forwarding hop. **A vs B** shows the trigger is read duration, not the
payload — slowing the reader past ~12–14 s is what drops the tail. The
`?mode=cl` variant produces the `ERR_CONTENT_LENGTH_MISMATCH` form of the same bug.

Crucially, path **C reads for ~34 s and still completes** — so this is not an
inherent slow-transfer timeout; only the forwarded path severs the connection
(~11–14 s here).

### Observed results (Windows host, Docker Engine in WSL2)

```
A host/slow: size=3505521 exit=18 time=11.39s     <- truncated
A host/slow: size=3833156 exit=18 time=12.43s     <- truncated
A host/slow: size=3702102 exit=18 time=12.38s     <- truncated
B host/fast: size=10485760 exit=0  time=0.40s     <- full
C in-ctr/slow (chunked):       size=10485760 exit=0 time=33.88s   <- full
C in-ctr/slow (content-length):size=10485760 exit=0 time=33.86s   <- full
```

## Environment to report alongside results

Run each command **where indicated** — the host commands won't work from inside
the dev container terminal.

**VS Code version** — host PowerShell (or WSL shell):
```powershell
code --version
```

**Dev Containers extension version** — host PowerShell:
```powershell
code --list-extensions --show-versions | Select-String remote-containers
```
WSL/bash equivalent: `code --list-extensions --show-versions | grep remote-containers`

**Docker Engine version** — inside your **WSL2 distro** shell (where Docker is
installed), not the dev container:
```bash
docker version --format 'Client {{.Client.Version}} / Server {{.Server.Version}}'
```

**WSL version** — host PowerShell or cmd:
```powershell
wsl --version
```

**Windows version** — host PowerShell (or run `winver`):
```powershell
(Get-CimInstance Win32_OperatingSystem).Caption; [System.Environment]::OSVersion.Version.ToString()
```

## How to open and run this repro

This folder has its **own** `.devcontainer`, so it spins up a fresh, isolated
container — exactly what you want for a clean repro.

1. **Open the folder in its own window.** From the WSL2 shell, in the dir
   containing this folder: `code vscode-forward-truncation-repro`
   (or **File → Open Folder…**). Use a new window so it doesn't disturb other
   containers.
2. **Reopen in Container** when prompted (or Command Palette →
   *Dev Containers: Reopen in Container*). It builds the Node image and forwards 8080.
3. **Start the server** in the container terminal: `node server.js`
   (prints `repro server listening on http://127.0.0.1:8080`; check the **Ports**
   panel shows 8080 forwarded).
4. **Run the tests:**
   - **A (host, slow → truncates).** Windows PowerShell, run 2–3×:
     ```powershell
     curl.exe -s --limit-rate 300k -o NUL -w "A host/slow: size=%{size_download} exit=%{exitcode} time=%{time_total}s`n" http://localhost:8080/?mode=chunked
     ```
   - **B (host, full speed → completes).** Windows PowerShell:
     ```powershell
     curl.exe -s -o NUL -w "B host/fast: size=%{size_download} exit=%{exitcode} time=%{time_total}s`n" http://localhost:8080/?mode=chunked
     ```
   - **C (in-container, slow → completes).** Second container terminal (keep
     `server.js` running): `bash run-repro.sh`
5. **Capture A/B/C output** for the issue. The key line is **A truncating while C
   completes** at the same read rate.

Tips: if A occasionally completes, it's a timing race — slow the read
(`--limit-rate 200k`) or raise `SIZE` in `server.js` to 20 MB so the transfer
reliably crosses the ~12–14 s cutoff. Confirm A is going through the forwarder
(Ports panel), not a stray Docker publish (this devcontainer.json deliberately
does not publish 8080).
