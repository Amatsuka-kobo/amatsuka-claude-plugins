# 開発環境のセットアップ

この文書は、あまつか工房のメンバーが、このリポジトリで開発するための環境を準備する手順です。初めて環境を構築する人でも進められるよう、必須の作業を順番に説明します。

Codex／CLIProxyAPIは任意設定です。Claude CodeからGPTやGrockを使用したい場合は進んでください。

### 1. 前提パッケージの準備

Mise / UV / Claude Code / Docker をインストールし、開発環境のセットアップを行います。

### Mise

開発環境マネージャー。JavaScript実行環境のパッケージ管理などに使います。

```bash
curl https://mise.run | sh
echo $(mise activate --shims) >> ~/.profile
source ~/.profile
```

### UV

Python用パッケージマネージャー。Pythonツールの実行に使います。

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

### Claude Code

AI駆動開発の主力ツールです。最初はプロジェクト設定で単にプロジェクトに最適化されたチャットボットとして機能します。

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

### Docker Engine と Docker Sandboxes

一部のプラグインは改修時に前後比較の計測をします。その際 Docker Sandboxes による隔離環境で行うことになります。

### WSL を使っている場合

1. (Windows 側のユーザーフォルダ内) .wslconfig
```
[wsl2]
nestedVirtualization=true
```

2. (WSL 内で) /etc/wsl.conf
```
[boot]
systemd=true
```

3. (PowerShell で) WSL 再起動
```bash
wsl --shutdown
wsl ~
```

4. (WSL 内で) KVM の設定
```bash
# KVMが見えているか確認: 正常なら "crw-rw---- 1 root kvm 10, 232 ... /dev/kvm" のように表示される
ls -l /dev/kvm

# KVMモジュールを確認: "kvm_intel" or "kvm_amd"、"kvm" が表示されればOK  
lsmod | grep kvm

# 診断ツールで確認: 正常なら "INFO: /dev/kvm exists"、"KVM acceleration can be used" のように表示される
sudo apt update && sudo apt install -y cpu-checker
kvm-ok

# ユーザーをkvmグループに追加
sudo usermod -aG kvm $USER
newgrp kvm
```

5. (PowerShell で) WSL 再起動
```bash
wsl --shutdown
wsl ~
```

6. (WSL 内で) ユーザーが kvm グループに追加されていることを確認
```bash
# groupsコマンドの実行結果に "kvm" が含まれていればOK
groups
```

### Docker のインストール

```bash
# Docker Engine
sudo apt update && sudo apt install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Docker Sandboxes
curl -fsSL https://get.docker.com | sudo REPO_ONLY=1 sh
sudo apt update && sudo apt install docker-sbx
sbx login # Docker アカウントにログイン
sbx policy ls # Balanced を選択
```

WSL の場合は以下の設定も必要です。

```bash
sudo usermod -aG docker $USER
newgrp docker
```

### 環境セットアップ

JavaScript・Pythonの実行環境等、開発に必要なパッケージをインストール

```bash
sudo apt update && sudo apt install -y pkg-config libssl-dev
mise run setup
```

### 2. Claude Codeでログイン

Claude Codeを起動してログインします。

1. Cladue Code を起動

  ```bash
  claude
  ```

2. Claude Code上で、loginコマンドでログイン

  ```bash
  /login
  ```

3. プラグインが全て読み込まれていることを確認

  ```bash
  /plugins
  ```

  読み込まれていなかったらリロードしてください。

  ```bash
  /reload-plugins
  ```

## Claude Code の共通ツール

### .claude/settings.local.json

Claude Codeのローカル設定ファイルです。

```
cp .claude/settings.local.example.json .claude/settings.local.json
```

### cogni-code

言語サーバー(LSP)に問い合わせて診断の取得とシンボルの調査を行うプラグインです。本体を別途インストールする必要はありません。

使用するには言語サーバーが必要です。このプロジェクトでは`typescript-language-server`を使います。

```bash
npm install -g typescript-language-server
```

ほかの言語の言語サーバーと、設定の方法は、[cogni-code の README](../plugins/cogni-code/README.md)を参照してください。

Claude Codeに登録されたMCPの接続状態を確認します。

```bash
claude mcp list
```

`plugin:cogni-code:cogni-code`が`Connected`になっていれば完了です。

### Context7

Claude Codeがライブラリやフレームワークの最新ドキュメントを取得するためのMCPサーバーです。技術調査で古い情報を使わないために利用します。

使用するにはログインが必要です。`/mcp`コマンドからContext7のMCPサーバーの認証を行ってください。

## 任意設定

Claude Code を CLIProxyAPI 経由で利用する場合は、[CLIProxyAPI のセットアップ](development/cliproxyapi-setup.md)を参照してください。Codex や Grok のアカウントを持っていない場合は、この設定は不要です。
