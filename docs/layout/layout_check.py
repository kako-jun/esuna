"""esuna 9マス: 位置の規則の機械検査と、docs の表の生成。

正本は同じ場所の layout.json（規則と全画面×9マスの割り付け）。
このスクリプトは、割り付けを規則に照らして検査し、docs/grid-layout.md の生成ブロックを作る。

実行（リポジトリの根から）:
  uv run python3 -I docs/layout/layout_check.py report         # 検査（違反があれば終了コード 1）
  uv run python3 -I docs/layout/layout_check.py selftest       # 検査自体の変異検査
  uv run python3 -I docs/layout/layout_check.py tables         # 生成ブロックを標準出力へ
  uv run python3 -I docs/layout/layout_check.py tables --write # grid-layout.md の生成ブロックを書き換える
  uv run python3 -I docs/layout/layout_check.py tables --check # 生成ブロックが最新か確かめる（古ければ終了コード 1）

検査項目:
  1. 規則に反するマス（1・8・9 の固定、種別ごとの 2〜7 の役割、5 の必須、7 のおやすみタイマー、メニューの役割）
  2. 同じ役割が複数の位置にある（役割の位置は全画面で固定）
  4. implemented_stage と docs の段階表の「完了」の一致（実装 PR で上げ忘れ防止）
  3. 同じ種別の同じ位置に、空き以外の別の役割が混ざる（位置の意味は種別内で不変）
"""
import copy
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "layout.json"
GRID_DOC = HERE.parent / "grid-layout.md"

with open(DATA, encoding="utf-8") as f:
    D = json.load(f)

TYPES = D["types"]
SCREENS = D["screens"]
R = D["rules"]
FIXED = {int(k): v for k, v in R["fixed"].items()}
MENU_ROLES = set(R["menuRoles"])
NEED_5 = set(R["needs5"])
NEED_7 = set(R["needs7"])
CANON = {t: {int(p): v[0] for p, v in d.items()} for t, d in R["canon"].items()}


def check(screens):
    """違反(画面, 位置, 役割, 理由)の一覧と、役割→位置の食い違いと、種別内の混在を返す。"""
    viol = []
    role_pos = defaultdict(lambda: defaultdict(list))
    for s in screens:
        t = s["type"]
        if len(s["cells"]) != 9:
            viol.append((s["id"], 0, "-", "マスが 9 個でない"))
            continue
        for i, (role, _label) in enumerate(s["cells"], 1):
            if i in FIXED:
                if t == "MAIN" and i == 1:
                    if role not in MENU_ROLES:
                        viol.append((s["id"], i, role, "メイン 1 番は行き先のみ"))
                elif role != FIXED[i]:
                    viol.append((s["id"], i, role, f"{i} 番は {FIXED[i]} のみ"))
                continue
            if t in ("MAIN", "M"):
                if role not in MENU_ROLES:
                    viol.append((s["id"], i, role, "メニュー種別に置けない役割"))
                continue
            if role == "EMPTY":
                if i == 5 and t in NEED_5:
                    viol.append((s["id"], i, role, "5 番(主役)が空き"))
                if i == 7 and t in NEED_7 and not s.get("no_sleep"):
                    viol.append((s["id"], i, role, "7 番(おやすみタイマー)が空き"))
                continue
            role_pos[role][i].append(s["id"])
            if role != CANON[t][i]:
                viol.append((s["id"], i, role, f"種別 {t} の {i} 番は {CANON[t][i]}（または空き）"))
    ids = [s["id"] for s in screens]
    for d in {x for x in ids if ids.count(x) > 1}:
        viol.append((d, 0, "-", "画面 id が重複"))
    split = {r: dict(d) for r, d in role_pos.items() if len(d) > 1}
    mix = []
    for t in CANON:
        for p in range(2, 8):
            roles = {s["cells"][p - 1][0] for s in screens if s["type"] == t and len(s["cells"]) == 9} - {"EMPTY"}
            if len(roles) > 1:
                mix.append((t, p, sorted(roles)))
    return viol, split, mix


DONE_RE = re.compile(r"\*\*完了\*\*(（[^）]*）)?\s*$")


def parse_stage_table(sec):
    """段階表の行から (表にある段, 完了の段) を読む。段は先頭セルの整数（2 桁以上も可）。
    完了は、末尾セルの末尾が「**完了**」（任意で（…）つき）の行だけ。説明文の途中の語は拾わない。"""
    seen, done = set(), set()
    for line in sec.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")] if line.lstrip().startswith("|") else []
        if len(cells) < 2:
            continue
        m = re.match(r"(\d+)", cells[0])
        if not m:
            continue
        seen.add(int(m.group(1)))
        if DONE_RE.search(cells[-1]):
            done.add(int(m.group(1)))
    return seen, done


def stage_check():
    """implemented_stage と docs の段階表の「完了」が一致するか（実装 PR で上げ忘れたら落ちる）。"""
    msgs = []
    st = D.get("implemented_stage")
    if not isinstance(st, int) or isinstance(st, bool) or st < 0:
        return [f"implemented_stage が非負の整数でない: {st!r}"]
    text = GRID_DOC.read_text(encoding="utf-8")
    sec = text.split("### 実装の段階", 1)[1].split("\n## ", 1)[0]
    seen, done = parse_stage_table(sec)
    if st not in seen:
        msgs.append(f"段階表に段 {st} の行が無い")
    want = set(range(0, st + 1))
    if done != want:
        msgs.append(f"段階表の「完了」の段 {sorted(done)} が implemented_stage={st}（0〜{st}）と一致しない")
    return msgs


def report():
    for m in stage_check():
        print("  - [stage]", m)
    viol, split, mix = check(SCREENS)
    cells = sum(len(s["cells"]) for s in SCREENS)
    print(f"画面 {len(SCREENS)}、マス {cells}")
    print(f"- 規則違反のマス: {len(viol)}")
    for v in viol:
        print("  -", v)
    print(f"- 同じ役割が複数の位置にある: {len(split)}")
    for r, d in split.items():
        print("  -", r, {p: len(v) for p, v in d.items()})
    print(f"- 同じ種別・同じ位置に空き以外の別役割が混在: {len(mix)}")
    for m in mix:
        print("  -", m)
    ok = not (viol or split or mix or stage_check())
    print("違反ゼロ:", ok)
    return 0 if ok else 1


def selftest():
    """正しい割り付けを 1 マスずつ別の役割に壊して、検査が違反を拾うことを確かめる。"""
    bad = 0
    n = 0
    for si, s_ in enumerate(SCREENS):
        for pi in range(9):
            role = s_["cells"][pi][0]
            for alt in ("NTH", "DELETE", "READ", "EMPTY", "SLEEP", "REFETCH", "PAUSE", "BACK", "GUIDE"):
                if alt == role or s_["type"] in ("M", "MAIN") and pi + 1 not in FIXED:
                    continue
                m = copy.deepcopy(SCREENS)
                m[si]["cells"][pi] = [alt, "x"]
                n += 1
                v, sp, mx = check(m)
                if not (v or sp or mx):
                    # 規則上許される入れ替え（空きを、その位置の正規の役割にする等）は拾えなくてよい
                    canon = CANON.get(s_["type"], {}).get(pi + 1)
                    if alt == canon or (s_["type"] == "MAIN" and pi == 0 and alt in MENU_ROLES) or (alt == "EMPTY" and role != "SLEEP" and pi != 4 and pi + 1 not in FIXED):
                        continue
                    bad += 1
                    print("拾えない:", s_["id"], pi + 1, role, "->", alt)
    # 画面の欠落・マス数の違いも拾えること
    short = copy.deepcopy(SCREENS)
    short[1]["cells"].pop()
    n += 1
    if not check(short)[0]:
        bad += 1
        print("拾えない: マス数")
    dup = copy.deepcopy(SCREENS) + [copy.deepcopy(SCREENS[1])]
    n += 1
    if not check(dup)[0]:
        bad += 1
        print("拾えない: id 重複")
    # 段階表の読み取りの変異: 説明文中の別の意味の「**完了**」・段 10 の行・末尾の完了は拾い分ける
    tbl = "| 段 | 中身 |\n|----|------|\n| 1 | 説明に **完了** と書いただけの途中の語 |\n| 10 | 末尾が完了。**完了** |\n| 2 | ふつう |"
    n += 1
    if parse_stage_table(tbl) != ({1, 10, 2}, {10}):
        bad += 1
        print("拾えない: 段階表の読み取り", parse_stage_table(tbl))
    print(f"変異 {n} 件、拾えなかった {bad} 件")
    return 0 if bad == 0 else 1


def esc(x):
    return x.replace("|", "\\|")


def table_screens():
    out = ["| 画面 | 種別 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |", "|---|---|---|---|---|---|---|---|---|---|---|"]
    for s in SCREENS:
        out.append(f"| {esc(s['name'])} | {s['type']} | " + " | ".join(esc(l) for _, l in s["cells"]) + " |")
    return "\n".join(out)


def table_types():
    cols = ["L", "R", "P", "P2", "O", "K"]
    out = ["| 位置 | " + " | ".join(f"{c} {TYPES[c]}" for c in cols) + " | M メニュー |",
           "|---|" + "---|" * (len(cols) + 1)]
    for p in range(2, 8):
        out.append(f"| {p} | " + " | ".join(esc(R["canon"][c][str(p)][1]) for c in cols) + " | 行き先・選ぶ値・その場で実行する項目 |")
    return "\n".join(out)


BLOCKS = {"types": table_types, "screens": table_screens}


def render(text):
    for name, fn in BLOCKS.items():
        b = f"<!-- BEGIN GENERATED:{name} -->"
        e = f"<!-- END GENERATED:{name} -->"
        i = text.index(b) + len(b)
        j = text.index(e)
        text = text[:i] + "\n" + fn() + "\n" + text[j:]
    return text


def tables(args):
    if not args:
        for name, fn in BLOCKS.items():
            print(f"## {name}\n{fn()}\n")
        return 0
    src = GRID_DOC.read_text(encoding="utf-8")
    new = render(src)
    if args[0] == "--write":
        if new != src:
            GRID_DOC.write_text(new, encoding="utf-8")
            print("grid-layout.md の生成ブロックを書き換えた")
        else:
            print("grid-layout.md の生成ブロックは最新")
        return 0
    if args[0] == "--check":
        if new != src:
            print("grid-layout.md の生成ブロックが古い。`tables --write` で更新する")
            return 1
        print("grid-layout.md の生成ブロックは最新")
        return 0
    print("tables のオプションは --write か --check")
    return 2


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "report"
    if mode == "report":
        sys.exit(report())
    elif mode == "selftest":
        sys.exit(selftest())
    elif mode == "tables":
        sys.exit(tables(sys.argv[2:]))
    else:
        print(__doc__)
        sys.exit(2)
