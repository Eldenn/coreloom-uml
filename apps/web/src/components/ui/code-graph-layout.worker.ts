import {
  type CodeGraphLayoutRequest,
  type CodeGraphLayoutResponse,
  type ElkEngine,
  layoutWithElk,
} from '@/components/ui/code-graph-layout'

/** What this module needs of a worker's global scope. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<CodeGraphLayoutRequest>) => void) | null
  postMessage: (message: CodeGraphLayoutResponse) => void
}

/** The worker's global scope, or null anywhere else (a server, a page, a test). */
function workerScope(): WorkerScope | null {
  const scope = globalThis as Partial<WorkerScope> & { importScripts?: unknown }
  const inWorker =
    typeof document === 'undefined' &&
    typeof scope.importScripts === 'function' &&
    typeof scope.postMessage === 'function'
  return inWorker ? (scope as WorkerScope) : null
}

const scope = workerScope()
let elk: Promise<ElkEngine> | undefined

function onLayoutRequest(event: MessageEvent<CodeGraphLayoutRequest>) {
  if (!scope) return
  const { id } = event.data
  // elk.bundled.js runs ELK in this thread (its own "fake worker"), which is what we want here.
  elk ??= import('elkjs/lib/elk.bundled.js').then(({ default: ELK }) => {
    const engine = new ELK()
    // In a worker, ELK's bundle installs its own message handler (when it loads or starts): put
    // ours back once it has.
    scope.onmessage = onLayoutRequest
    return engine
  })
  elk
    .then((engine) => layoutWithElk(engine, event.data))
    .then(
      (boxes) => {
        scope.postMessage({ id, boxes })
      },
      (error: unknown) => {
        scope.postMessage({ id, error: String(error) })
      },
    )
}

if (scope) scope.onmessage = onLayoutRequest
