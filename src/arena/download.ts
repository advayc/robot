// A deployment can change the manifest and mesh together. Retry the whole
// verified read once, bypassing any stale copy held by the browser.
export async function courtDownload<T>(read: (options: RequestInit) => Promise<T>) {
  try {
    return await read({})
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return read({ cache: 'reload' })
  }
}
