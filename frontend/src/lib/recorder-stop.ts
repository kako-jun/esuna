import { t } from './i18n/index.ts'
/** 録音停止の依存(テストで差し替える) */
export interface StopDeps {
  recorder: { stop(): void }
  stream: { getTracks(): { stop(): void }[] } | null
  setSaving(busy: boolean): void
  notify(message: string): void
}

export const STOP_OK_MESSAGE = t('recorder.stopOk')
export const STOP_FAILED_MESSAGE = t('recorder.stopFailed')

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
    deps.notify(t('recorder.stopFailed'))
    return false
  }
  deps.notify(t('recorder.stopOk'))
  return true
}

/** 録音開始の依存(テストで差し替える) */
export interface StartDeps<R> {
  getStream(): Promise<{ getTracks(): { stop(): void }[] }>
  createRecorder(stream: { getTracks(): { stop(): void }[] }): R & { start(): void }
}

/**
 * マイクを取得して録音を始める。getUserMedia の後に MediaRecorder の生成や start() が throw すると
 * マイクが点いたまま残るため、その場で track を止めてから throw し直す。
 */
export async function startRecorderSafely<R>(
  deps: StartDeps<R>,
): Promise<{ recorder: R & { start(): void }; stream: { getTracks(): { stop(): void }[] } }> {
  const stream = await deps.getStream()
  try {
    const recorder = deps.createRecorder(stream)
    recorder.start()
    return { recorder, stream }
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    throw e
  }
}
