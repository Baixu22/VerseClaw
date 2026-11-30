/**
 * Capture native/PTY output before the process registry applies its first lossy
 * head/tail cap. The captured text is bounded and handed to the existing
 * Context Family archive owner on process exit.
 */
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ArchiveHandle } from "../../../shared/types/context-item.js";
import {
  createContextArchiveHandleForPayloadSync,
  createContextItemId,
} from "../context-engine/registry/context-item-registry.js";

const DEFAULT_MAX_RAW_OUTPUT_BYTES = 8 * 1024 * 1024;
const SPILL_FLUSH_THRESHOLD_BYTES = 32 * 1024;

/** Slice a UTF-8 buffer to at most `maxBytes` without splitting a multi-byte code point. */
export function sliceUtf8BufferSafe(bytes: Buffer, maxBytes: number): Buffer {
  if (maxBytes <= 0) {
    return Buffer.alloc(0);
  }
  if (bytes.length <= maxBytes) {
    return bytes;
  }
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  if (end < maxBytes) {
    const lead = bytes[end];
    let seqLen = 1;
    if ((lead & 0xe0) === 0xc0) seqLen = 2;
    else if ((lead & 0xf0) === 0xe0) seqLen = 3;
    else if ((lead & 0xf8) === 0xf0) seqLen = 4;
    if (end + seqLen <= maxBytes) {
      end += seqLen;
    }
  }
  return bytes.subarray(0, end);
}

function maxRawOutputBytes(): number {
  const parsed = Number(process.env.OPENCLAW_BASH_RAW_OUTPUT_MAX_BYTES);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_RAW_OUTPUT_BYTES;
}

export type RawOutputCaptureResult = {
  handle?: ArchiveHandle;
  charCount: number;
  byteCount: number;
  truncated: boolean;
  diagnostics: string[];
};

export type BashRawOutputCapture = {
  append: (stream: "stdout" | "stderr", chunk: string) => void;
  finalize: () => RawOutputCaptureResult | undefined;
  dispose: () => void;
};

export function createBashRawOutputCapture(params: {
  sessionId: string;
  itemKey: string;
  archiveRoot?: string;
  maxBytes?: number;
}): BashRawOutputCapture {
  const sessionId = params.sessionId.trim();
  if (!sessionId) {
    throw new Error("raw output capture requires a sessionId");
  }
  let root: string;
  try {
    root = mkdtempSync(join(tmpdir(), "openclaw-raw-output-"));
  } catch (error) {
    // Raw-output capture is a best-effort archival enrichment. A host whose
    // TEMP root is unwritable must degrade to "no capture", never fail the
    // exec tool: an aborted tool call leaves the model without a tool result
    // and strands the agent turn. See TF-0577.
    const message = error instanceof Error ? error.message : String(error);
    return {
      append() {},
      finalize() {
        return { charCount: 0, byteCount: 0, truncated: false, diagnostics: [message] };
      },
      dispose() {},
    };
  }
  const filePath = join(root, "raw-output.txt");
  const limit = Math.max(1, params.maxBytes ?? maxRawOutputBytes());
  let byteCount = 0;
  let charCount = 0;
  let truncated = false;
  let finalized = false;
  let failed = false;
  const diagnostics: string[] = [];
  const pendingChunks: Buffer[] = [];
  let pendingBytes = 0;
  let fd: number | null = null;
  let spilledToDisk = false;

  const closeFd = () => {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Best-effort descriptor close.
      }
      fd = null;
    }
  };

  const flushPendingToDisk = () => {
    if (pendingBytes === 0) return;
    if (fd === null) {
      fd = openSync(filePath, "wx+", 0o600);
      spilledToDisk = true;
    }
    const merged = pendingChunks.length === 1 ? pendingChunks[0]! : Buffer.concat(pendingChunks, pendingBytes);
    let offset = 0;
    while (offset < merged.length) {
      const written = writeSync(fd, merged, offset, merged.length - offset);
      if (written <= 0) {
        throw new Error("Short write while spilling raw command output");
      }
      offset += written;
    }
    pendingChunks.length = 0;
    pendingBytes = 0;
  };

  const cleanup = () => {
    closeFd();
    pendingChunks.length = 0;
    pendingBytes = 0;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Temp cleanup must not change process lifecycle semantics.
    }
  };

  return {
    append(stream, chunk) {
      if (finalized || failed || truncated || !chunk) return;
      try {
        const bytes = Buffer.from(chunk, "utf8");
        const remaining = limit - byteCount;
        if (bytes.length > remaining) {
          const retained = sliceUtf8BufferSafe(bytes, Math.max(0, remaining));
          if (retained.length > 0) {
            pendingChunks.push(retained);
            pendingBytes += retained.length;
            byteCount += retained.length;
            charCount += retained.toString("utf8").length;
            if (spilledToDisk || pendingBytes >= SPILL_FLUSH_THRESHOLD_BYTES) {
              flushPendingToDisk();
            }
          }
          truncated = true;
          diagnostics.push(`output_truncated_at_${limit}_bytes_after_${stream}`);
          return;
        }
        pendingChunks.push(bytes);
        pendingBytes += bytes.length;
        byteCount += bytes.length;
        charCount += chunk.length;
        if (pendingBytes >= SPILL_FLUSH_THRESHOLD_BYTES) {
          flushPendingToDisk();
        }
      } catch (error) {
        failed = true;
        diagnostics.push(error instanceof Error ? error.message : String(error));
      }
    },
    finalize() {
      if (finalized) return undefined;
      finalized = true;
      if (failed || byteCount === 0) {
        cleanup();
        return { charCount, byteCount, truncated, diagnostics };
      }
      try {
        let payload: string;
        if (!spilledToDisk) {
          payload = (
            pendingChunks.length === 1
              ? pendingChunks[0]!
              : Buffer.concat(pendingChunks, pendingBytes)
          ).toString("utf8");
        } else {
          flushPendingToDisk();
          closeFd();
          payload = readFileSync(filePath, "utf8");
        }
        const handle = createContextArchiveHandleForPayloadSync({
          sessionId,
          itemId: createContextItemId(sessionId, "observation", params.itemKey),
          payload,
          ...(params.archiveRoot ? { archiveRoot: params.archiveRoot } : {}),
          source: { type: "tool_call", sessionId, label: "native-output" },
        });
        cleanup();
        return { handle, charCount, byteCount, truncated, diagnostics };
      } catch (error) {
        diagnostics.push(error instanceof Error ? error.message : String(error));
        cleanup();
        return { charCount, byteCount, truncated, diagnostics };
      }
    },
    dispose() {
      if (!finalized) {
        finalized = true;
        cleanup();
      }
    },
  };
}
