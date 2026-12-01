/**
 * TLS ソケットで HTTP の GET を自分で送る経路
 *
 * Workers の fetch() は要求に X-Forwarded-Proto を付ける。このヘッダーがあると
 * 同じ URL への転送を返し続けるサーバーがあるため、その場合の取り直しに使う（#65）。
 *
 * node:test で読み込めるように、このファイルは何も import しない。
 * cloudflare:sockets の connect() は呼び出し側が渡す。
 */

const MAX_HEADER_BYTES = 64 * 1024;

export interface SocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
  opened?: Promise<unknown>;
  closed?: Promise<unknown>;
}

export type ConnectFn = (
  address: { hostname: string; port: number },
  options: { secureTransport: "on"; allowHalfOpen: boolean }
) => SocketLike;

export interface ResponseHead {
  status: number;
  headers: Map<string, string>;
  /** 本文が始まる位置 */
  bodyStart: number;
}

export interface RawResponse {
  status: number;
  contentType: string | null;
  body: Uint8Array<ArrayBuffer>;
}

/** 送信する要求を組み立てる。chunked を避けるため HTTP/1.0 を使う */
export function buildGetRequest(url: URL): string {
  const target = url.pathname + url.search;
  // new URL() が改行を除き空白を符号化するが、要求に混ざらないことをここでも確かめる
  if (!/^\/[\x21-\x7e]*$/.test(target) || !/^[a-z0-9._-]+$/.test(url.hostname)) {
    throw new Error("Invalid request target");
  }
  return [
    `GET ${target} HTTP/1.0`,
    `Host: ${url.hostname}`,
    "User-Agent: esuna/1.0",
    "Accept: */*",
    "Accept-Encoding: identity",
    "Connection: close",
    "",
    "",
  ].join("\r\n");
}

function findHeaderEnd(bytes: Uint8Array): number {
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (
      bytes[i] === 13 &&
      bytes[i + 1] === 10 &&
      bytes[i + 2] === 13 &&
      bytes[i + 3] === 10
    ) {
      return i;
    }
  }
  return -1;
}

/** ステータス行とヘッダーを読む。ヘッダーがまだ終わっていなければ null */
export function parseResponseHead(bytes: Uint8Array): ResponseHead | null {
  const end = findHeaderEnd(bytes);
  if (end > MAX_HEADER_BYTES || (end < 0 && bytes.length > MAX_HEADER_BYTES)) {
    throw new Error("Response header too large");
  }
  if (end < 0) return null;

  let text = "";
  for (let i = 0; i < end; i++) text += String.fromCharCode(bytes[i]);
  const [statusLine, ...lines] = text.split("\r\n");

  const match = /^HTTP\/1\.[01] (\d{3})(?: .*)?$/.exec(statusLine);
  const status = match ? Number(match[1]) : 0;
  if (status < 200 || status > 599) {
    throw new Error("Invalid HTTP status line");
  }

  const headers = new Map<string, string>();
  for (const line of lines) {
    const header = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):(.*)$/.exec(line);
    if (!header) throw new Error("Invalid HTTP header line");
    const name = header[1].toLowerCase();
    const value = header[2].trim();
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : `${previous}, ${value}`);
  }
  return { status, headers, bodyStart: end + 4 };
}

/** 本文の長さを返す。Content-Length がなければ null（接続が閉じるまでが本文） */
function expectedBodyLength(head: ResponseHead, maxBytes: number): number | null {
  for (const name of ["transfer-encoding", "content-encoding"]) {
    const value = head.headers.get(name);
    if (value !== undefined && value.toLowerCase() !== "identity") {
      throw new Error(`Unsupported ${name}: ${value}`);
    }
  }
  // これらのステータスは本文を持たない
  if (head.status === 204 || head.status === 304) return 0;

  const header = head.headers.get("content-length");
  if (header === undefined) return null;
  const values = new Set(header.split(",").map((v) => v.trim()));
  const [value] = values;
  if (values.size !== 1 || !/^\d+$/.test(value)) {
    throw new Error("Invalid Content-Length");
  }
  const length = Number(value);
  if (length > maxBytes) throw new Error("Response too large");
  return length;
}

function concat(chunks: Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, length - offset);
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/**
 * ストリームから応答を1件読む。
 * Content-Length の分を受け取った時点で読み終える。本文が上限を超えたら受信中に打ち切る。
 */
export async function readHttpResponse(
  reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">,
  maxBytes: number
): Promise<RawResponse> {
  let headerBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  let head: ResponseHead | null = null;

  while (!head) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Connection closed before response header");
    const next = new Uint8Array(headerBuffer.length + value.length);
    next.set(headerBuffer);
    next.set(value, headerBuffer.length);
    headerBuffer = next;
    head = parseResponseHead(headerBuffer);
  }

  const expected = expectedBodyLength(head, maxBytes);
  const first = headerBuffer.subarray(head.bodyStart);
  const chunks: Uint8Array[] = [first];
  let received = first.length;

  while (expected === null || received < expected) {
    if (expected === null && received > maxBytes) break;
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
  }

  if (expected !== null && received < expected) {
    throw new Error("Response body truncated");
  }
  const length = expected ?? received;
  if (length > maxBytes) throw new Error("Response too large");

  return {
    status: head.status,
    contentType: head.headers.get("content-type") ?? null,
    body: concat(chunks, length),
  };
}

/**
 * ソケットで GET して Response を返す。https の 443 番だけを扱う。
 * 転送（3xx）は追わず、そのまま返す。
 * signal は接続から本文の受信完了までの全体を打ち切る。
 */
export async function socketGet(
  url: string,
  options: { connect: ConnectFn; maxBytes: number; signal: AbortSignal }
): Promise<Response> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.port !== "") {
    throw new Error("Socket fetch supports only https on port 443");
  }
  const { signal } = options;
  signal.throwIfAborted();
  const request = new TextEncoder().encode(buildGetRequest(parsed));

  const socket = options.connect(
    { hostname: parsed.hostname, port: 443 },
    { secureTransport: "on", allowHalfOpen: false }
  );
  // 失敗は読み書き側の例外として受け取るので、ここでは未処理の拒否だけを防ぐ
  socket.opened?.catch(() => {});
  socket.closed?.catch(() => {});

  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });

  const exchange = async (): Promise<RawResponse> => {
    await socket.opened;
    const writer = socket.writable.getWriter();
    await writer.write(request);
    writer.releaseLock();
    return readHttpResponse(socket.readable.getReader(), options.maxBytes);
  };

  try {
    const result = await Promise.race([exchange(), aborted]);
    const headers = new Headers();
    if (result.contentType !== null) {
      headers.set("content-type", result.contentType);
    }
    const hasBody = ![204, 205, 304].includes(result.status);
    return new Response(hasBody ? result.body : null, {
      status: result.status,
      headers,
    });
  } finally {
    signal.removeEventListener("abort", onAbort);
    // close() の完了は待たない（相手が応答しない場合に返却が遅れないようにする）
    socket.close().catch(() => {});
  }
}
