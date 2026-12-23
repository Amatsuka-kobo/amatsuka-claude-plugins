# guard-bash の確認と拒否の方針

guard-bash の確認(ask)と拒否(deny)の分岐と、誤検知を生むコマンドの読み方に、残す・絞る・外すのどれかを決めた一覧である(#593)。#594 は規則を、#595 は理由の文を、この一覧に沿って変える。行番号は #685 の時点の `plugins/codiel/src/hooks/guard-bash.ts` のものである。「—」は、外した分岐である。

## 方針を決めた基準

AGENTS.md の「AIハーネスを作成・編集するとき」に合わせ、止める仕組みは次の 3 つの目的のものだけを残す。

| 区分 | 止める目的 | 方針 |
| --- | --- | --- |
| 安全 | 取り消しにくい操作か、run の結果を信頼できなくする操作を防ぐ。リモートの履歴の破壊、利用者の環境の削除、run の状態の改変、test-loop と review を経ないコードの push・PR・既定のブランチへのマージ、人の指示の無い外部への公開(Issue の起票は含めない)がこれに当たる | 残す |
| 手順へ回す | 正しい書き方や手順が別にある。AGENTS.md の「正しい手順へ誘導するため」に当たる | 残し、回す先を理由の文で名指しする |
| 判定できない | state やコマンドを読めず、ほかの分岐を判定できない。判定する相手の分岐を外すときは一緒に外す | 残し、直し方を理由の文に書く |
| 取り違え | 書き間違いや取り違えを防ぐ。起きても取り消せ、後の test-loop と review を通る | 外す |
| 意図した回避 | 意図して組んだ書き方による回避を防ぐ。codiel の hook は AI の誤操作を止める安全網であり、意図した回避は対象にしない(README の「hook のガードが止めるもの・止めないもの」) | 外す |

過去に残すと決めた記録(設計書・Issue)は、それだけを理由に残さない。確認(ask)は、答える人がいない実行(バックグラウンドのエージェント・workflow のサブ・`claude -p`)では拒否になる。そのため、残す分岐の理由の文には、エージェントが次に取れる手を書く(下の「#595 で直す理由の文」)。

## 分岐の一覧

「効く範囲」は、その分岐が判定する条件である。「run」は active か awaiting_human の run が cwd・`cd`・`-C` の先にあること、「workflow」は親の run が workflow フェーズにあることを指す。

| # | 行 | 判定 | 止めるもの | 効く範囲 | 守るもの | 止めないときの代償 | 区分 | 方針 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2345 | deny | `/` か `~` で始まる引数への `rm -rf` のうち、`/`・ホーム・ほかのユーザーのホーム・システムの最上位のディレクトリ・`/tmp`・ドライブのルート・作業ツリーのルート・`.git`・worktree の置き場に当たるもの | 常に | 利用者の環境のファイル | 戻せない削除 | 安全 | 残す。読み方を絞る(F5)。止める場所を絞る(#651) |
| 2 | 2345 | deny | `curl \| sh`・`wget \| sh` | 常に | 利用者の環境 | 検査していないスクリプトの実行 | 安全 | 残す |
| 3 | 2345 | deny | force push(`+` の refspec を含む) | 常に | リモートの履歴 | 他人のコミットを含む履歴の破壊 | 安全 | 残す |
| 4 | 2345 | deny | main・master への push(`src:dest`・`refs/heads/` を含む) | 常に | 保護ブランチ | review を経ない変更が既定のブランチに入る | 安全 | 残す |
| 5 | 2345 | deny | シェルからの state.json とサブの archive への書き込み・削除 | 常に | フェーズの順序と通過の記録 | フェーズを飛ばしても記録上は通ったことになる | 安全 | 残す |
| 6 | 2364 | deny | シェルからの `.codiel/config.json` への書き込み | run | guard-write のテストの保護 | testsDir と runsDir を変えると保護が黙って外れる | 安全 | 残す |
| 7 | 2471 | deny | フェーズに合わない `gh pr create`。pr フェーズで test-loop の合格の後だけ通し、adjust の間は通さない(`lib.ts` の `ghPostPhaseProblem`)。`gh issue create` はフェーズで拒まない | run | test-loop を経ない PR | 外部に公開され、通知が飛ぶ | 安全 | 残す。別名の `gh pr new` が workflow の外で #7 と #13〜#19 を、`gh issue new` が本文の検査(#14〜#19)を抜ける穴を塞ぐ(#594)。別名は `ghInvocationsOf` で `create` に読み替える。`postCommandDirs` の `GH_STATE_COMMANDS` との比較に当てるのは PR だけである |
| 8 | 2551 | deny | フェーズに合わない push。pr・fix-loop・triage・finalize で test-loop の合格の後だけ通す(`lib.ts` の `pushPhaseProblem`) | run(workflow を除く) | test-loop を経た成果物 | テストを経ないコードがリモートと PR に出る | 安全 | 残す。読み方の F1 を絞る |
| 9 | 2488 | deny | adjust の間の push | run | adjust-end の検査 | 検査の前のコミットが PR に出る | 安全 | 残す |
| 10 | 2569 | deny | adjust の途中で止めた run があるときの push と PR の作成 | `.codiel/runs` があるプロジェクト | 同上 | 同上 | 安全 | 残す |
| 11 | 2536 | deny | test-loop の合格の前のサブの push | workflow | サブの test-loop | テストを経ないコードがサブの PR に出る | 安全 | 残す |
| 12 | 2479 | deny | `gh api`・`curl`・hub による PR の作成 | run | codiel のラベルとフェーズの検査 | ラベルの無い PR を codiel が追えない | 手順へ回す | 残す |
| 13 | 2560 | deny | `--label codiel` の無い `gh pr create` | run | 同上 | 同上 | 手順へ回す | 残す |
| 14 | 771 | deny | 本文にマーカーの無い投稿 | run | AI が書いた本文の見分け(capturing-intent が人の発言を集めるときに除く) | AI の文が人の要望として intent に入る | 手順へ回す | 残す |
| 15 | 794 | deny | `gh pr create`・`gh issue create` の `--web` | run | 同上 | Web で投稿した本文を検査できない | 手順へ回す | 残す |
| 16 | 806 | deny | 本文のフラグの無い `--fill`・`--template` | run | 同上 | 本文を検査できない | 手順へ回す | 残す |
| 17 | 751 | deny | `--body-file -`(標準入力) | run | 同上 | 本文を検査できない | 手順へ回す | 残す |
| 18 | 758 | deny | 読めない本文ファイル | run | 同上 | 本文を検査できない | 判定できない | 残す(#595) |
| 19 | 872 | deny | 同じコマンドの中で書き換える本文ファイル(`cat > body.md <<EOF … && gh pr create --body-file body.md`)と、`gh api` の `--input`・`-F body=@…` のファイル | run | 検査した中身と送る中身の一致。`gh api` の `--input` の中身から #8・#12・#28 が PR の作成とブランチへの書き込みを見分ける | 古い中身で判定し、`gh api graphql --input` の PR の作成がフェーズの検査を抜ける | 安全 | 残す(#595) |
| 20 | — | deny | 本文付きの投稿が 2 つ以上あり、引数の本文があるコマンド | run | 投稿ごとのマーカー | 1 つのマーカーで別の投稿がマーカー無しで通り、capturing-intent が AI の文を人の要望として集める。集めた文は intent の承認で人が除ける | 取り違え | 外す(#594) |
| 21 | 2422 | deny・ask | push と PR の操作を、決まった形の外で書いた行 | workflow | #22・#26〜#29 の判定に要る、push の先とサブの見分け | push の先とサブを見分けられない | 判定できない | 残す(#595)。#26〜#29 を残すので、判定に要る読み方も残す |
| 22 | 2434 | deny | 複数の作業ツリーにまたがる push と gh | workflow | どのサブの state で判定するか | 判定できない | 判定できない | 残す |
| 23 | 2448 | ask | サブの state が読めない | workflow | サブの判定 | 判定できない | 判定できない | 残す(#595) |
| 24 | — | deny | `gh pr new`・`gh issue new` | workflow | #7・#13・#22・#25〜#27 の判定 | 別名でこれらを抜ける | 手順へ回す | 残す。#594 で別名を `ghInvocationsOf` と `GH_STATE_COMMANDS` に当てた後は外す |
| 25 | 2502 | deny | 値が欠けるか `-` で始まる、`gh pr create`・`edit` のフラグ | workflow | #13 の `--label` と #26〜#28 の `--base`・`--head` の読み取り | `--title --label codiel` のように、フラグを値と取り違えて判定する | 判定できない | 残す |
| 26 | 2511 | deny | 親ブランチ以外を base にした `gh pr create`・`gh pr edit` | workflow | 既定のブランチ | `gh pr merge` の手順で、サブのコードが親の test-loop と review を経ずに既定のブランチへ入る | 安全 | 残す |
| 27 | 2518・2523 | deny | `--base` の無いサブの PR、サブのブランチと違う `--head` | workflow | 同上 | `--base` を省くと既定のブランチ宛ての PR になる | 安全 | 残す |
| 28 | 2530 | deny | `gh api`・`curl` によるブランチへの書き込み | workflow | push の先の見分け | 宛先を確かめられない。#4 は `git push` の語しか読まない | 安全 | 残す |
| 29 | 2544 | deny | `origin <許すブランチ>` の形でない push。親の文脈は親ブランチだけ、サブの文脈はサブのブランチだけを通す | workflow | 既定のブランチ、サブの test-loop(#11) | `--mirror`・`--all` や既定のブランチへの push、`-C` を書き忘れたサブの push が #11 を抜ける | 安全 | 残す |
| 30 | 2576 | ask | guard-bash の内部エラー | 常に | すべての判定 | 判定が黙って外れる | 判定できない | 残す(#595) |

## 誤検知を生む読み方

分岐とは別に、コマンドを広く読む仕組みが正当なコマンドを止めている。

| # | 読み方 | 使う分岐 | 止まる正当なコマンドの例 | 区分 | 方針 |
| --- | --- | --- | --- | --- | --- |
| F1 | 引用符・引数・heredoc の本文の中の `git push` も push と読む(`gitCommandsByLines`) | #3・#4・#8〜#11・#21・#29 | `git commit -m "… git push …"`、`grep "git push" docs` | 意図した回避 | 絞る(#594)。変えるのは、push かを決める `isGitPush`(2312 行)と、#21 の `certain`(2415 行)の 2 か所で、どちらも字句解析(`parseCommands`)の読み方だけにする。#3・#4 は今の読み方のまま残す。`gitCommandsByLines` は #5 がパスを読むのにも使うので、関数は替えない。字句解析は `bash -c`・`eval`・`$(…)`・`xargs` の中の push も読む。`git submodule foreach` の値と、`git rebase` の `-x`・`--exec` の値も、`bash -c` と同じく中のコマンドとして読み直す。受け手がシェル(`bash`・`sh`・`zsh`・`dash`・`ksh`・`su`・`runuser`・`fish`・`pwsh`。`cat <<EOF | bash` のように同じパイプラインにあるものを含む)の heredoc と here-string の本文も、コマンドとして読み直す。`-c` は `c` を含む短いオプションの束(`-ce`・`-xc`)と、後ろに別のオプションが続く形(`-c -e`)も受け、pwsh は `-Command` も受ける。語は最初の `<` から後ろを切ってシェルと照らすので、`bash<<'EOF'`・`bash<<<'…'` も読む。`-c` の前後の `-o`・`-O`(束の中の `o`・`O` を含む)は後ろの語を値に取るので、飛ばして次の語を値とする(`bash -ceuo pipefail '…'`)。受け手がシェルでない heredoc(`cat > file <<EOF`)の本文は読まない |
| F2 | 設定の置き場を変えうる書き方があると、git と gh の未知のサブコマンドを push・PR の作成とみなす(`CONFIG_RELOCATION_RE`・`GH_CONFIG_RELOCATION_RE`) | #8〜#10・#12・#21・#28 | `cd x && git st` のような、push でない alias | 意図した回避 | 外す(#594)。alias は、hook の cwd と、`cd`(前の `cd` の行き先へ積み重ねて解く)・`-C` で指した各ディレクトリ(`targetDirs`)の設定から中身を読み、push かを決める(`readAliases`・`aliasPushes`)。F3 で残す検出は外さない |
| F3 | 同じコマンドで alias を定義していると、未知のサブコマンドを push とみなす。定義は `-c alias.…`・`git config alias.…`・`include.path`・`.git/config` や `gitconfig` への書き込み(リダイレクトの行き先・`tee` の引数・`sed -i` の対象・`git config --file` の値。読むだけの `grep`・`cat` は含まない)・`[alias]`、gh の `alias set`・`alias import` で見分ける | #8〜#10・#21・#28 | `git -c alias.st=status st` | 判定できない | 残す。定義はコマンドの中にあり、hook はまだ設定に無い alias を読めない。`CONFIG_RELOCATION_RE` と `definesGhAlias` のうち、定義を見分ける部分は F2 で外さずに残す |
| F4 | `cd` の行き先の組み合わせ(cwd の候補)が 256 を超えると、書き込み先を見ずに拒否する(`MAX_CWD_CANDIDATES`) | #5 | `cd` を多く重ねたコマンド | 判定できない | 残す。ほぼ起きない |
| F5 | コマンドの文字列全体に、`/` か `~` で始まる引数への再帰の削除の正規表現を当てる | #1 | 作業ツリーの中を絶対パスで指す削除、削除のコマンドを語に含む `grep`、作業ツリーの外の一時ディレクトリの削除 | 取り違え | 絞る(#594。下の「F5 の読み方」) |
| F6 | 語の位置を問わず `git-push` などの実体の名前を push と読む(`GIT_PUSH_BINARY_RE`) | #8〜#10・#21・#28 | `git checkout -b fix/git-push` | 取り違え | 絞る(#594)。コマンドの位置の語と、前置き(`env`・`sudo`・`timeout` など)の後ろの語と、`xargs`・`find -exec` の後ろの語だけを読む |
| F7 | 1 語の中の `git push`・`gh pr create` の字面を、起動とみなす(`PUSH_OR_PR_TEXT_RE`・`embedsPushOrPrOp`) | #21 | `node -e` のコードの中の文字列 | 判定できない | 残す。#21 の判定に要る |

#327 で、読み落としを塞いだ。字句解析は、`>|` をコマンドの区切りと読まず、`main&>log` のように空白なしで続くリダイレクトの手前で語を終える。`git`・`gh` と操作の語の間と、`cp` などの引数の中のリダイレクトは読み飛ばす(`skipRedirects`)。`redirectsTo` は `>&<ファイル>` の行き先も読む。行の走査(`gitCommandsByLines`)と `splitLoosely` の区切り方は、文章の中の誤検知を増やさないよう変えていない。`gh` の操作の語の前のオプションは、gh と同じ規則で読み飛ばす(`ghWordIndex`)。どれも force push・保護ブランチへの push・test-loop を経ない push と PR に至るので、直した。alias と `git send-pack` を #3・#4 で読まないのは変えていない。フェーズに合わない push の拒否(#8)は、alias と `git send-pack` にも当たる。

## F5 の読み方

#1 は、字句解析で読んだ `rm` の起動ごとに、次のように判定する。条件を増やすと条件どうしが食い違うので、前の実装に近い単純な形にする。

- `rm` は、コマンドの位置の語と、前置き(`env`・`sudo`・`timeout`・`eval` など)の後ろの語、`xargs`・`find -exec` の後ろの語、語の途中にある `{`・`then`・`do`・`else`・`elif`・`!` の後ろの語だけを起動と読む(`function f { rm -rf ~/x; }` の `rm` を読む)。字句解析できず厳しい側に読み直したときは、`rm` の語をすべて起動とみなす。`echo rm -rf …`・`git rm -rf …` は判定しない。
- 再帰と強制のオプションは、`r`・`R` と `f` を含む短いオプションの組み合わせ(`-rf`・`-fr`・`-Rf`・`-rfv`・`-r -f`)と、`--recursive`・`--force` で読む。両方があるときだけ判定する。
- 引数から、リダイレクトの演算子(`>`・`>>`・`2>`・`&>` など)とその行き先を除く。演算子と fd 番号だけの語(`2>`・`&>`・`>|`)は、その語と次の語を除く。
- 判定するのは、`/`・`~`・`$HOME`・`${HOME}` で始まる引数だけにする。相対パスと、ほかの変数・コマンド置換で始まる引数は判定しない。
- 判定する引数は `expandHome` で先頭を展開し、区切りごとに見て、変数(`$`)・コマンド置換・グロブ(`*`・`?`・`[`・`{`)・`{}` を含む最初の区切りの手前までを「消す対象」とする。含まなければ引数そのものを消す対象とする(`~/${NAME}` はホーム、`<root>/$D` は `<root>`、`<root>/dist/*.js` は `<root>/dist`、`/tmp/vitest-*` は `/tmp`)。ファイルへの展開はしない。
- 消す対象は、`..` と symlink を解決してから判定する。
  - 止めるのは、消す対象が次に当たるときだけにする。手前で切った親も同じに判定する(`~/*` はホーム、`<root>/*` はルート)。
    - `/`・ホームかその祖先、ほかのユーザーのホーム(ホームが `/home`・`/Users` の直下にあるときの隣のディレクトリ・`/root`・`~user`)、システムの最上位のディレクトリ(`/etc`・`/usr`・`/var`・`/home`・`/mnt` など)そのもの、`/tmp` そのもの、ドライブのルート(`/mnt/*`・`/Volumes/*`・`/media/*`・`/media/*/*`・`/run/media/*/*`)、WSL の Windows のホームとシステムのディレクトリ(`/mnt/*/Users`・`/mnt/*/Users/*`・`/mnt/*/Windows`・`/mnt/*/Program Files`・`/mnt/*/ProgramData`。大文字と小文字を区別しない)。中身(`/usr/local/x`・`/var/folders/…`・`/tmp/*`)は止めない。ホームの中(`~/.ssh` など)も止めない。
    - 作業ツリーのルートかその祖先、`<root>/.git`・`<root>/.claude/worktrees`・`<root>/.codiel/worktrees` かその中か祖先。作業ツリーには、cwd の worktree の主の作業ツリーも含める(linked worktree の中から主の `.git` とほかの worktree を消す形を止める)。cwd の worktree が置き場の中にあっても、その worktree の中(ルートと `.git` を除く)は止めない。
  - git の問い合わせが失敗しても守れるよう、cwd の候補から上へたどった `.git` を持つディレクトリも作業ツリーとして扱う。あわせて、消す対象のパスに `.git`・`.claude/worktrees`・`.codiel/worktrees` の区切りがあれば、作業ツリーを求めずに止める(cwd の worktree の中は除く)。
  - 切った区切りより後ろに `..` があれば、どこを消すか決められないので、判定できない理由で止める。
  - extglob の `@(…)`・`!(…)`・`+(…)` もグロブとして切る。字句解析は `(` の前で語を区切るので、`@`・`!`・`+` で終わる区切りも、コマンドのどこかに `(` があれば切る位置とする。
  - 作業ツリーが `/tmp` の下にあると、`/tmp` は作業ツリーのルートの祖先になるので、`/tmp/vitest-*` のように `/tmp` で切る削除も止まる。受け入れる誤検知とする。
  - 大文字と小文字を区別しないファイルシステム(macOS・WSL の `/mnt/c`)に備え、止める場所との比較は小文字にそろえて行う。区別するファイルシステムで、大文字と小文字だけが違う名前を止めることがある。
  - `--separate-git-dir` で作った `.git` という名前でない git ディレクトリと、置き場の外に作った worktree は判定しない(使う場面が少ない)。
  - それ以外の場所(`/tmp`・`$TMPDIR`・ホームの下の作業用のディレクトリ・作業ツリーの中)は通す。#651 で、作業ツリーの外を一律に止める判定と `/tmp` の例外を外した。相対パスや変数で書けば同じ場所を消せるので、外を止めても安全にならず、macOS の `$TMPDIR` の下の一時ディレクトリを止める誤検知を生んでいた。
- 作業ツリーは、cwd と `cd`・`pushd` の行き先の候補(`cwdCandidatesOf`)のもの(`git rev-parse --show-toplevel`)と、その主の作業ツリー(`--git-common-dir` の親)である。
- `find` の `-exec`・`-execdir` の後ろの `rm` は、`{}` の代わりに `find` の始点(`find` と最初の `-` で始まる語の間の語。無ければ `.`)を判定する。絞り込み(`-exec`・`-execdir` より前の `-name`・`-iname`・`-path`・`-ipath`・`-regex`・`-iregex` と、値が 1 以上の `-mindepth`。`-type`・`-mmin`・`-mtime`・`-newer` は数えない)が無ければ始点そのものも消えるので、引数そのものと同じに判定する。あれば始点そのものは消えないので、作業ツリーのルートと `.git` などの祖先も通す。ただし始点が `/`・ホームかその祖先・ほかのユーザーのホーム・システムの最上位のディレクトリ・ドライブのルートのときは、絞り込みがあっても消す範囲が広いので止める(`find ~ -name node_modules -exec rm -rf {} +`・`find /var -name x -exec rm -rf {} +`)。

## #594 が追随する箇所

- `plugins/codiel/src/hooks/guard-bash.ts` の #7(別名)・#20・#24 と、F1・F2・F5・F6 の読み方
- `plugins/codiel/src/hooks/__test__/guard-bash.*.test.ts` の、外す・絞る規則を確かめるテスト
- 設計書 §8 の hook の表(865 行の投稿系コマンドの行、866 行の危険コマンドの行)
- `plugins/codiel/src/hooks/lib.ts` の `PUSH_FALSE_POSITIVE_HINT`(F1・F6 の誤検知を説明する文)
- README の「hook のガードが止めるもの・止めないもの」のうち、alias と heredoc の push と、迷う書き方を push とみなす項目

## #595 で直す理由の文

理由の文に、止めたものと、エージェントが次に取れる手を書く。run を止めること、戻り先を決めること、adjust に入ることは人の判断として、エージェントには人に知らせる手を示す。委譲先の担当とサブは `codiel-state stop` を行わない契約なので、報告で返す。

| # | 今の理由の文の欠け | 次に取れる手 |
| --- | --- | --- |
| 1〜5 | 「禁止コマンド: …」だけで、次の手が無い | 実行しない。#1・#2 は人に頼む。#3・#4 は通常の push で PR を出す。コミットメッセージや引数の中の語で止まったときは、メッセージを Write でファイルに書き、`git commit -F` で渡す。#5 は `codiel-state` のコマンドを使う |
| 7 | フェーズの条件だけで、次の手が無い | PR は pr フェーズで作る |
| 8 | 同上 | push は pr・fix-loop・triage・finalize のフェーズで、test-loop の合格の後に行う。今のフェーズで push が要るなら、人に知らせる |
| 18・19 | 読めない・書き換えるファイル名だけ | 本文を Write で書いてから、別の Bash の呼び出しで渡す |
| 21 | 受ける形は示している | そのまま残す。読めないときは、push と gh だけの行に分ける |
| 23 | 直し方が無い | サブの state を直さずに、人に不具合として知らせる |
| 30 | 次の手が無い | hook の不具合として人に知らせる |

## 変えないもの

- #1〜#6・#8〜#19・#21〜#23・#25〜#30 の判定。#1 は読み方だけを F5 で変える。#7 は別名を当てる。
- guard-write は `guard-write-policy.md` で扱う。
- 変更の前後は #596 で codiel-ab で比べる。題材は、F1・F2・F5・F6 の誤検知に当たるものを選ぶ。
