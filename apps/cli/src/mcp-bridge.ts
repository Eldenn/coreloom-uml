import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { FetchLike } from './api.ts'

/**
 * Bridges a coding tool that starts MCP servers as local commands (JSON-RPC messages, one per
 * line, on standard input and output) to a remote server over the Streamable HTTP transport,
 * adding headers the coding tool never sees. Each message read is POSTed; the answer, plain JSON
 * or an event stream, is written back line by line. The session id the server gives on
 * `initialize` and the protocol version it agrees to go with every later request, and once the
 * client says it is initialized, a GET stream carries what the server sends on its own (a server
 * that offers none answers 405). Redirects are never followed: the headers hold a secret.
 */

type JsonRpcMessage = {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  result?: unknown
  error?: unknown
}

export type BridgeOptions = {
  url: string
  /** Sent with every request; values included, so never printed. */
  headers: Record<string, string>
  input: Readable
  output: Writable
  warn: (message: string) => void
  fetch?: FetchLike
  /** Wait before the GET stream is opened again, in milliseconds. */
  retryDelayMs?: number
}

/** The header the server names its session with, and the one the protocol version goes in. */
const SESSION_HEADER = 'mcp-session-id'
const PROTOCOL_HEADER = 'mcp-protocol-version'
/** Consecutive failures after which the GET stream is given up. */
const STREAM_ATTEMPTS = 5

export type SseEvent = { event: string; data: string; id: string | null }

/** The events of a `text/event-stream` body, as the HTML standard parses them. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  let event = ''
  let id: string | null = null
  const reader = body.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      // A `\r` that ends a chunk may be the first half of `\r\n`: it waits for the next one.
      const heldCr = !done && buffer.endsWith('\r')
      const lines = (heldCr ? buffer.slice(0, -1) : buffer).split(/\r\n|\r|\n/)
      // The last piece may be a line still arriving.
      buffer = done ? '' : `${lines.pop() ?? ''}${heldCr ? '\r' : ''}`
      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) yield { event: event || 'message', data: data.join('\n'), id }
          data = []
          event = ''
          continue
        }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let text = colon === -1 ? '' : line.slice(colon + 1)
        if (text.startsWith(' ')) text = text.slice(1)
        if (field === 'data') data.push(text)
        else if (field === 'event') event = text
        else if (field === 'id' && !text.includes('\0')) id = text
      }
      if (done) {
        if (data.length > 0) yield { event: event || 'message', data: data.join('\n'), id }
        return
      }
    }
  } finally {
    reader.releaseLock()
  }
}

const isRequest = (message: JsonRpcMessage) =>
  typeof message.method === 'string' && message.id !== undefined && message.id !== null

export async function bridgeHttp(options: BridgeOptions): Promise<void> {
  const doFetch = options.fetch ?? fetch
  const retryDelayMs = options.retryDelayMs ?? 1000
  let sessionId: string | null = null
  let protocolVersion: string | null = null
  let lastEventId: string | null = null
  const initializeIds = new Set<unknown>()
  const pending = new Set<Promise<void>>()
  const closing = new AbortController()
  let stream: Promise<void> | null = null

  const write = (message: unknown) => {
    options.output.write(`${JSON.stringify(message)}\n`)
  }

  /** Writes what the server sent, noting the protocol version an `initialize` answer agrees to. */
  const receive = (message: JsonRpcMessage) => {
    if (message.id !== undefined && initializeIds.has(message.id)) {
      initializeIds.delete(message.id)
      const version = (message.result as { protocolVersion?: unknown } | undefined)?.protocolVersion
      if (typeof version === 'string') protocolVersion = version
    }
    write(message)
  }

  const receiveData = (data: string) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      options.warn('The server sent something that is not JSON: ignored.')
      return
    }
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
      if (message && typeof message === 'object') receive(message as JsonRpcMessage)
    }
  }

  const headers = (accept: string): Record<string, string> => ({
    ...options.headers,
    Accept: accept,
    ...(sessionId && { [SESSION_HEADER]: sessionId }),
    ...(protocolVersion && { [PROTOCOL_HEADER]: protocolVersion }),
  })

  /** Answers a request the server could not take with a JSON-RPC error, so the client stops waiting. */
  const fail = (message: JsonRpcMessage, reason: string) => {
    options.warn(reason)
    if (isRequest(message)) {
      write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: reason } })
    }
  }

  const readEvents = async (body: ReadableStream<Uint8Array>) => {
    for await (const event of sseEvents(body)) {
      if (event.id !== null) lastEventId = event.id
      if (event.event === 'message') receiveData(event.data)
    }
  }

  const send = async (message: JsonRpcMessage) => {
    let response: Response
    try {
      response = await doFetch(options.url, {
        method: 'POST',
        headers: {
          ...headers('application/json, text/event-stream'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
        redirect: 'manual',
        signal: closing.signal,
      })
    } catch (error) {
      if (closing.signal.aborted) return
      const reason = error instanceof Error ? error.message : String(error)
      fail(message, `Could not reach the MCP server: ${reason}`)
      return
    }
    const session = response.headers.get(SESSION_HEADER)
    if (session && message.method === 'initialize') sessionId = session
    if (!response.ok) {
      await response.body?.cancel()
      const reason =
        response.status >= 300 && response.status < 400
          ? 'The MCP server answered with a redirect, which is not followed: its headers hold a secret.'
          : response.status === 404 && sessionId
            ? 'The MCP server ended the session: restart the server from your coding tool.'
            : `The MCP server answered ${response.status}.`
      fail(message, reason)
      return
    }
    const type = response.headers.get('content-type') ?? ''
    if (!response.body || response.status === 202) {
      await response.body?.cancel()
      return
    }
    if (type.includes('text/event-stream')) {
      try {
        await readEvents(response.body)
      } catch (error) {
        if (closing.signal.aborted) return
        const reason = error instanceof Error ? error.message : String(error)
        fail(message, `The MCP server's answer was cut: ${reason}`)
      }
      return
    }
    receiveData(await response.text())
  }

  /** What the server sends on its own, for as long as the bridge runs. */
  const listen = async () => {
    let failures = 0
    while (!closing.signal.aborted && failures < STREAM_ATTEMPTS) {
      try {
        const response = await doFetch(options.url, {
          headers: {
            ...headers('text/event-stream'),
            ...(lastEventId !== null && { 'Last-Event-ID': lastEventId }),
          },
          redirect: 'manual',
          signal: closing.signal,
        })
        // No stream offered (405), or none any more: nothing to listen to.
        if (!response.ok || !response.body) {
          await response.body?.cancel()
          return
        }
        failures = 0
        await readEvents(response.body)
      } catch {
        if (closing.signal.aborted) return
        failures += 1
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
    }
  }

  const lines = createInterface({ input: options.input, crlfDelay: Number.POSITIVE_INFINITY })
  for await (const line of lines) {
    if (line.trim() === '') continue
    let message: JsonRpcMessage
    try {
      message = JSON.parse(line) as JsonRpcMessage
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })
      continue
    }
    if (message.method === 'initialize') {
      initializeIds.add(message.id)
      // Every other request needs the session id this one's answer carries.
      await send(message)
      continue
    }
    const sent = send(message).then(() => {
      if (message.method === 'notifications/initialized' && !stream) stream = listen()
    })
    pending.add(sent)
    void sent.finally(() => pending.delete(sent))
  }

  await Promise.all(pending)
  closing.abort()
  await stream
  if (sessionId) {
    // The protocol asks a client that leaves to end its session; a server may refuse (405).
    await doFetch(options.url, {
      method: 'DELETE',
      headers: headers('application/json'),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => response.body?.cancel())
      .catch(() => {})
  }
}
