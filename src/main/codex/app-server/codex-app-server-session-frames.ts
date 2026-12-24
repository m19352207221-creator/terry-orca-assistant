export type JsonRpcResponse = {
  id?: number
  method?: unknown
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string }
}

export function routeAppServerSessionFrame(
  parsed: unknown,
  reply: (id: number, message: JsonRpcResponse) => void,
  notify: ((method: string, params?: unknown) => void) | undefined,
  rejectServerRequest: (() => void) | undefined
): void {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return
  }
  const message = parsed as JsonRpcResponse
  if (rejectServerRequest && typeof message.method === 'string' && message.id != null) {
    rejectServerRequest()
    return
  }
  if (typeof message.id !== 'number') {
    if (typeof message.method === 'string') {
      notify?.(message.method, message.params)
    }
    return
  }
  reply(message.id, message)
}
