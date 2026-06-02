// Minimal HTTP server that emits a large (10 MB) response body.
//
// Two response shapes, selected by query string:
//   /?mode=chunked  -> no Content-Length, Transfer-Encoding: chunked
//                      (truncation surfaces in browsers as ERR_INCOMPLETE_CHUNKED_ENCODING)
//   /?mode=cl       -> Content-Length set, fixed-length body
//                      (truncation surfaces as ERR_CONTENT_LENGTH_MISMATCH)
//
// Binds to 127.0.0.1 ONLY so that, inside a Dev Container, the host reaches it
// through VS Code port forwarding rather than a Docker-published port.
//
// Run:  node server.js     (inside the dev container)
// Then follow README.md for the curl comparison.

const http = require("http");

const SIZE = 10 * 1024 * 1024; // 10 MiB
const CHUNK = Buffer.alloc(64 * 1024, "x"); // 64 KiB filler

const server = http.createServer((req, res) => {
    const useContentLength = req.url.includes("mode=cl");

    if (useContentLength) {
        res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(SIZE),
        });
    } else {
        // No Content-Length => Node sends Transfer-Encoding: chunked.
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
    }

    // Stream the body, respecting backpressure. The server sends as fast as the
    // socket allows; the *client* read rate is throttled in the repro (curl
    // --limit-rate), which is the trigger.
    let sent = 0;
    (function pump() {
        while (sent < SIZE) {
            const ok = res.write(CHUNK);
            sent += CHUNK.length;
            if (!ok) {
                res.once("drain", pump);
                return;
            }
        }
        res.end();
    })();
});

server.listen(8080, "127.0.0.1", () => {
    console.log("repro server listening on http://127.0.0.1:8080");
    console.log(`  /?mode=chunked  -> ${SIZE} bytes, Transfer-Encoding: chunked`);
    console.log(`  /?mode=cl       -> ${SIZE} bytes, Content-Length`);
});
