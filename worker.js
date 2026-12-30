// worker.js
//
// Cloudflare serves this site's files as static assets, but that ignores
// "Range" requests (a browser asking for just part of a file) and always
// sends the whole file. Browsers rely on those to jump around in audio:
// without them, Chrome decides an audiobook chapter can't be seeked at all,
// so the seek bar and the -30s/+30s buttons start it over from the beginning.
//
// Requests for the audiobook (see "run_worker_first" in wrangler.jsonc) come
// here first, and this sends back just the part that was asked for. Every
// other file is served by Cloudflare directly, as before.

// Each audio file's size in bytes, by its ETag (see fileSize).
const sizes = new Map();

export default {
  async fetch(request, env, ctx) {
    const response = await env.ASSETS.fetch(request);
    if (response.status !== 200 || request.method !== "GET" || response.headers.has("Content-Encoding")) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set("Accept-Ranges", "bytes");
    if (!request.headers.has("Range")) {
      return new Response(response.body, { status: 200, headers });
    }

    const size = await fileSize(request, response, env);
    const range = requestedRange(request, response, size);
    if (!range) {
      return new Response(response.body, { status: 200, headers });
    }
    if (range === "unsatisfiable") {
      response.body.cancel();
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }

    const [start, end] = range;
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    // A FixedLengthStream gives the reply a real Content-Length, which Safari
    // wants for partial replies.
    const { readable, writable } = new FixedLengthStream(end - start + 1);
    ctx.waitUntil(copyRange(response.body, writable, start, end).catch(() => {}));
    return new Response(readable, { status: 206, headers });
  },
};

// A partial reply has to say how big the whole file is (that's how the
// browser knows how long the chapter is), but Cloudflare doesn't tell this
// script. So the first time a file is asked for, it's read through once just
// to count its bytes, and the count is remembered by the file's ETag: a
// fingerprint Cloudflare gives each file, which changes whenever the file does.
async function fileSize(request, response, env) {
  const stated = Number(response.headers.get("Content-Length"));
  if (stated) return stated;
  const etag = response.headers.get("ETag");
  if (etag && sizes.has(etag)) return sizes.get(etag);

  const reader = (await env.ASSETS.fetch(request.url)).body.getReader();
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
  }
  if (etag) sizes.set(etag, size);
  return size;
}

// The [start, end] byte range the request asks for (end included), null to
// send the whole file, or "unsatisfiable" for a range past the end of it.
// Handles the single ranges browsers ask for when playing media: "bytes=500-"
// (from byte 500 on), "bytes=500-999", and "bytes=-500" (the last 500 bytes).
function requestedRange(request, response, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") || "");
  if (!match || (!match[1] && !match[2])) return null;
  // "If-Range" means "only send part if the file hasn't changed since".
  const ifRange = request.headers.get("If-Range");
  if (ifRange && ifRange !== response.headers.get("ETag")) return null;

  let start, end;
  if (match[1]) {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  } else {
    start = Math.max(size - Number(match[2]), 0);
    end = size - 1;
  }
  if (start >= size || start > end) return "unsatisfiable";
  return [start, end];
}

// Copies bytes start..end (end included) of `body` into `writable`. The file
// can only be read from its beginning, so the bytes before `start` are read
// and skipped; that's quick, as they come from Cloudflare's own storage, not
// over the reader's connection. Stops reading once past `end`.
async function copyRange(body, writable, start, end) {
  const reader = body.getReader();
  const writer = writable.getWriter();
  let position = 0;
  try {
    while (position <= end) {
      const { done, value } = await reader.read();
      if (done) break;
      const from = Math.max(start - position, 0);
      const to = Math.min(end + 1 - position, value.byteLength);
      position += value.byteLength;
      if (from < to) await writer.write(value.subarray(from, to));
    }
    await writer.close();
  } finally {
    reader.cancel().catch(() => {});
  }
}
