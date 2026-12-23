// 固定文のレジストリ(#130)。事前合成の対象を、手作業の全件リストではなく
// 「実際に固定文として読み上げられた文」と「表示された画面のラベル・画面案内」から観測して集める。
// 文言が変わったり画面が増えたりしても、読み上げの経路を通れば自動で追従する。
// - 呼び出し側が固定文と印を付けた読み上げ(speak / speakQueue の fixed)を観測する
// - 画面は createGuideAction 経由で、画面名・その画面のラベル群・画面案内文が登録される
// - 優先順位は 現在の画面 → 隣接階層(現在の画面のラベルに画面名が現れる画面=行き先・戻り先) → 残り全部

export interface FixedTextPlanItem {
  text: string
  /** 0=現在の画面 / 1=隣接階層 / 2=残り */
  tier: 0 | 1 | 2
}

export class FixedTextRegistry {
  /** 画面の識別子 → その画面の固定文(ラベル・画面案内など)。登録順を保つ */
  private screens = new Map<string, string[]>()
  /** 画面の識別子 → 画面名(隣接階層を見つけるのに使う)。識別子と同じなら持たない */
  private names = new Map<string, string>()
  /** 観測した固定文(観測順) */
  private observed: string[] = []
  private observedSet = new Set<string>()
  private currentScreen: string | null = null

  /** 固定文として読み上げられた文を観測する(重複は無視) */
  observe(text: string): void {
    const value = text.trim()
    if (!value || this.observedSet.has(value)) return
    this.observedSet.add(value)
    this.observed.push(value)
  }

  /**
   * 画面の固定文を登録し、その画面を現在の画面にする。
   * 画面遷移のたびに呼ばれる前提で、同じ画面の再登録は文の集合を差し替える。
   * name は隣接階層を見つけるための画面名。省くと screenId を画面名とする。題名が同じ別の画面
   * (パネルの編集で足した画面など)を、別の画面として登録するときに、識別子と画面名を分ける
   */
  registerScreen(screenId: string, texts: string[], name: string = screenId): void {
    const unique: string[] = []
    const seen = new Set<string>()
    for (const text of texts) {
      const value = text.trim()
      if (!value || seen.has(value)) continue
      seen.add(value)
      unique.push(value)
      this.observe(value)
    }
    this.screens.set(screenId, unique)
    if (name === screenId) this.names.delete(screenId)
    else this.names.set(screenId, name)
    this.currentScreen = screenId
  }

  /** 現在の画面だけを切り替える(登録済みの画面へ戻ったときなど) */
  setCurrentScreen(screenId: string): void {
    if (this.screens.has(screenId)) this.currentScreen = screenId
  }

  get current(): string | null {
    return this.currentScreen
  }

  /** 登録済みの画面名の一覧 */
  screenIds(): string[] {
    return [...this.screens.keys()]
  }

  /** その画面の固定文(無ければ空) */
  textsOf(screenId: string): string[] {
    return this.screens.get(screenId) ?? []
  }

  /**
   * 事前合成の計画。現在の画面の文 → 隣接階層の画面の文 → 残りの観測済み固定文、の順。
   * 隣接階層は「現在の画面の文の中に画面名が現れる画面」(メニューの行き先ラベルが画面名と一致する想定)。
   * 同じ文は最初の出現位置で 1 回だけ出す。
   */
  plan(): FixedTextPlanItem[] {
    const out: FixedTextPlanItem[] = []
    const seen = new Set<string>()
    const push = (text: string, tier: 0 | 1 | 2) => {
      if (seen.has(text)) return
      seen.add(text)
      out.push({ text, tier })
    }
    const currentTexts = this.currentScreen ? this.textsOf(this.currentScreen) : []
    for (const text of currentTexts) push(text, 0)
    if (this.currentScreen) {
      for (const [screenId, texts] of this.screens) {
        if (screenId === this.currentScreen) continue
        const name = this.names.get(screenId) ?? screenId
        const linked = currentTexts.some((text) => text.includes(name))
        if (!linked) continue
        for (const text of texts) push(text, 1)
      }
    }
    for (const text of this.observed) push(text, 2)
    return out
  }
}
