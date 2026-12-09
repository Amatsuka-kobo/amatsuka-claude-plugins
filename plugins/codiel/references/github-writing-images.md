## 画像の載せ方

使える手段は run の `state.imageUpload` で判定し(local モードは常に順3のローカル保存)、文書の種類に応じた縮退順で載せる。

| 順 | Issue・PR・コメント全般 | レビュー本文(`gh pr review`) |
| --- | --- | --- |
| 1 | `gh` が2.99.0以上かつ `origin` のホストが `github.com` か `*.ghe.com` なら `--attach` で載せる | ブラウザを操作できるツールが使えれば、ブラウザから GitHub にアップロードして得た URL を本文に書く |
| 2 | ブラウザを操作できるツールが使えれば、ブラウザからアップロードして得た URL を本文に書く | `gh` が2.99.0以上かつホストが `github.com` か `*.ghe.com` なら、画像付き本文を `gh pr comment --attach` で投稿し、判定だけを `gh pr review` で行う |
| 3 | 画像をローカルに保存し、添付できなかった理由と保存パスを本文に書く | 同左 |

- `--attach` は GHES ホストでは使わず次の順へ縮退する。渡すパスは本文の `![alt](./file.png)` の相対パスと一致させる(`#` の後に alt を添えてよい。例: `--attach './file.png#alt'`)。
- ローカル保存先は run の `reports/` とし、E2E レポートの画像を証拠にするときは実行ごとのディレクトリのパス(`e2e-report-format.md`)を本文に書く。
- 画像のアップロードは取り消せない外部公開行為である。可視性はリポジトリに従うため(private リポジトリは `private-user-images.githubusercontent.com` から閲覧権限者にのみ配信)、載せる前に公開可否を確かめる。

## ブラウザでの画像アップロード

対象リポジトリに書き込み権限のある GitHub アカウントへログイン済みのブラウザで、対象の Issue または PR を新しいタブで開く。コメント欄(Add a comment フォーム)の `type=file` 入力に画像を渡す(OS のファイル選択画面が開くため「Attach files」ボタンは押さない)。数秒後に `textarea`(`name="comment[body]"`)へ入る `<img src="https://github.com/user-attachments/assets/<uuid>" ...>` から `user-attachments` の URL を取り出し、`textarea` を空にして入力イベントを送って下書きを破棄してからタブを閉じ、本文の `![alt](URL)` に使う。ログイン画面の表示、`type=file` 不在、URL 未反映はいずれも表の次の順へ縮退する。
