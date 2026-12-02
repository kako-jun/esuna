/** 録音停止の依存(テストで差し替える) */
export interface StopDeps {
  recorder: { stop(): void }
  stream: { getTracks(): { stop(): void }[] } | null
  setSaving(busy: boolean): void
  notify(message: string): void
}

export const STOP_OK_MESSAGE = '録音を停止しました'
export const STOP_FAILED_MESSAGE = '録音の停止に失敗しました。もう一度6番を押してください。'

/**
 * 録音を止める。stop() が throw すると onstop が来ず、マイクの stream も保存中フラグも残るため、
 * その場で track を止めてフラグを解除し、失敗を通知する。成功時は onstop 側が後始末する。
 */
export function stopRecorderSafely(deps: StopDeps): boolean {
  deps.setSaving(true)
  try {
    deps.recorder.stop()
  } catch {
    deps.stream?.getTracks().forEach((t) => t.stop())
    deps.setSaving(false)
    deps.notify(STOP_FAILED_MESSAGE)
    return false
  }
  deps.notify(STOP_OK_MESSAGE)
  return true
}
