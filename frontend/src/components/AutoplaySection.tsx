import { For, createSignal } from 'solid-js'
import {
  AUTOPLAY_DURATION_CHOICES,
  loadAutoplaySettings,
  saveAutoplaySettings,
  type AutoplayContentType,
  type AutoplaySettings,
  getContentTypeName,
} from '../lib/autoplay'

const CONTENT_TYPES: AutoplayContentType[] = ['novel', 'podcast', 'radio', 'rss-news', 'hatena']

/**
 * 介助者メニューの「おまかせ」タブ（#111）。
 * おまかせの設定（サービス選択・1件の再生時間・エンドレス）は頻繁に変えないので、
 * 本人の画面から介助者メニューへ移した。本人の画面には「おまかせを始める」だけが残り、
 * ここで保存した設定でそのまま始まる。保存形式（autoplaySettings）は従来と同じ。
 */
export default function AutoplaySection() {
  const [settings, setSettings] = createSignal<AutoplaySettings>(loadAutoplaySettings())
  const [status, setStatus] = createSignal('')

  const update = (next: AutoplaySettings, message: string) => {
    setSettings(next)
    saveAutoplaySettings(next)
    setStatus(message)
  }

  const toggleType = (type: AutoplayContentType, checked: boolean) => {
    const current = settings()
    const enabledTypes = checked
      ? [...current.enabledTypes, type]
      : current.enabledTypes.filter((t) => t !== type)
    update(
      { ...current, enabledTypes },
      `${getContentTypeName(type)}を${checked ? '使う' : '使わない'}設定にしました`,
    )
  }

  return (
    <div class="caregiver-item autoplay-section">
      <h2>おまかせの設定</h2>
      <p>
        本人が「おまかせを始める」を押したときに流すサービスと、1件ごとの再生時間を設定します。
        設定は押した時点で保存されます。
      </p>

      <fieldset>
        <legend>流すサービス</legend>
        <For each={CONTENT_TYPES}>
          {(type) => (
            <label>
              <input
                type="checkbox"
                checked={settings().enabledTypes.includes(type)}
                onChange={(e) => toggleType(type, e.currentTarget.checked)}
              />
              {getContentTypeName(type)}
            </label>
          )}
        </For>
        <p class="app-desc">ラジオは、radiko を含む再生できる局が流れます。radiko はエリア外では再生できず、その場合は次のコンテンツへ進みます。</p>
      </fieldset>

      <fieldset>
        <legend>1件の再生時間</legend>
        <For each={[...AUTOPLAY_DURATION_CHOICES]}>
          {(minutes) => (
            <label>
              <input
                type="radio"
                name="autoplay-duration"
                checked={settings().playDuration === minutes}
                onChange={() =>
                  update({ ...settings(), playDuration: minutes }, `1件の再生時間を${minutes}分にしました`)
                }
              />
              {minutes}分
            </label>
          )}
        </For>
        <p class="app-desc">時間が来るか、コンテンツが終わるか、どちらか早い方で次へ進みます。</p>
      </fieldset>

      <fieldset>
        <legend>プレイリストを使い切ったら</legend>
        <label>
          <input
            type="radio"
            name="autoplay-endless"
            checked={settings().endless}
            onChange={() => update({ ...settings(), endless: true }, 'エンドレスにしました')}
          />
          エンドレス（新しい組を作って流し続ける）
        </label>
        <label>
          <input
            type="radio"
            name="autoplay-endless"
            checked={!settings().endless}
            onChange={() => update({ ...settings(), endless: false }, '1周で終える設定にしました')}
          />
          1周で終える
        </label>
      </fieldset>

      <p role="status" aria-live="polite">
        {status()}
      </p>
    </div>
  )
}
