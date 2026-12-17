/* bin/<plugin>-mcp.exe: AMATSUKA_JS_RUNTIME で node・bun・deno を選び、
 * 自分の置き場の ..\dist\server.mjs を起動する。bin/<plugin>-mcp(sh)と同じ働きを Windows で担う。
 * CRT を使わない。build は build-launcher.ts を参照 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#define BUF 32768
static wchar_t rt[BUF], path[BUF], abspath[BUF], exe[BUF], shim[BUF], self[BUF], cmd[BUF];

static void err(const wchar_t *a, const wchar_t *b, const wchar_t *c) {
  static char out[BUF * 3];
  const wchar_t *parts[3] = {a, b, c};
  int n = 0;
  for (int i = 0; i < 3; i++)
    if (parts[i]) n += WideCharToMultiByte(CP_UTF8, 0, parts[i], -1, out + n, (int)sizeof out - n, NULL, NULL) - 1;
  DWORD w;
  WriteFile(GetStdHandle(STD_ERROR_HANDLE), out, (DWORD)n, &w, NULL);
}

/* 文字どおりの比較。lstrcmpW は言語の規則で比べ、ソフトハイフンなどを無視するので使わない */
static int same(const wchar_t *a, const wchar_t *b) {
  while (*a && *a == *b) { a++; b++; }
  return *a == *b;
}

/* Ctrl+C はランチャーが受け流し、同じコンソールの子が受け取って終わる。
 * SetConsoleCtrlHandler(NULL, TRUE) は子に継承されるので使わない */
static BOOL WINAPI ignore_ctrl(DWORD t) { (void)t; return TRUE; }

static int run(void) {
  DWORD rl = GetEnvironmentVariableW(L"AMATSUKA_JS_RUNTIME", rt, BUF);
  if (rl >= BUF) rt[0] = 0;
  if (rl == 0) lstrcpyW(rt, L"node");
  const wchar_t *name, *pre;
  if (rl < BUF && same(rt, L"node")) { name = L"node"; pre = L""; }
  else if (rl < BUF && same(rt, L"bun")) { name = L"bun"; pre = L" --config=NUL --no-env-file"; }
  else if (rl < BUF && same(rt, L"deno")) { name = L"deno"; pre = L" run -A --no-config"; }
  else {
    err(L"AMATSUKA_JS_RUNTIME must be node, bun or deno (got: ", rl < BUF ? rt : L"<too long>",
        L"). Set one of them, or unset it to use node.\r\n");
    return 1;
  }

  /* PATH の絶対パスの要素だけから探す。カレントディレクトリ(利用者のプロジェクト)と
   * 相対の要素(. など)は探さない */
  DWORD pl = GetEnvironmentVariableW(L"PATH", path, BUF);
  if (pl >= BUF) pl = 0;
  int al = 0;
  for (wchar_t *s = path; pl && *s;) {
    wchar_t *e = s;
    while (*e && *e != L';') e++;
    wchar_t *b = s, *t = e;
    if (b < t && *b == L'"') b++;
    if (b < t && t[-1] == L'"') t--;
    int abs = (t - b >= 3 && b[1] == L':' && (b[2] == L'\\' || b[2] == L'/')) ||
              (t - b >= 2 && b[0] == L'\\' && b[1] == L'\\');
    if (abs) {
      if (al) abspath[al++] = L';';
      for (; b < t; b++) abspath[al++] = *b;
    }
    s = *e ? e + 1 : e;
  }
  abspath[al] = 0;
  if (!al || !SearchPathW(abspath, name, L".exe", BUF, exe, NULL)) {
    /* .cmd・.bat のシムは cmd.exe が解釈するので起動しない */
    if (al && (SearchPathW(abspath, name, L".cmd", BUF, shim, NULL) || SearchPathW(abspath, name, L".bat", BUF, shim, NULL))) {
      err(L"", name, L".exe not found in PATH as an .exe. Found only a batch shim, which is not started because cmd.exe would parse the arguments: ");
      err(shim, L"\r\n", L"Add the directory that holds the real ");
      err(name, L".exe to PATH (AMATSUKA_JS_RUNTIME=", rt);
      err(L").\r\n", NULL, NULL);
    } else {
      err(L"", name, L".exe not found in PATH as an .exe (AMATSUKA_JS_RUNTIME=");
      err(rt, L"). Add ", name);
      err(L".exe to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node.\r\n", NULL, NULL);
    }
    return 1;
  }

  DWORD sl = GetModuleFileNameW(NULL, self, BUF);
  if (!sl || sl >= BUF) { err(L"cannot locate the launcher path\r\n", NULL, NULL); return 1; }
  while (sl && self[sl - 1] != L'\\' && self[sl - 1] != L'/') sl--;
  self[sl] = 0;

  /* 引数の末尾は、受け取ったコマンドラインのプログラム名より後をそのまま渡す */
  const wchar_t *tail = GetCommandLineW();
  if (*tail == L'"') { tail++; while (*tail && *tail != L'"') tail++; if (*tail) tail++; }
  else while (*tail && *tail != L' ' && *tail != L'\t') tail++;

  /* Windows のパスは " を含まないので、引用符で囲むだけでよい */
  if (lstrlenW(exe) + lstrlenW(pre) + lstrlenW(self) + lstrlenW(tail) + 64 > BUF) { err(L"command line too long\r\n", NULL, NULL); return 1; }
  const wchar_t *parts[] = {L"\"", exe, L"\"", pre, L" \"", self, L"..\\dist\\server.mjs\"", tail};
  for (int i = 0; i < 8; i++) lstrcatW(cmd, parts[i]);

  /* ランチャーが終わると子孫も終わるよう Job に入れる。
   * CREATE_BREAKAWAY_FROM_JOB を明示した子孫だけが外れられる */
  HANDLE job = CreateJobObjectW(NULL, NULL);
  static JOBOBJECT_EXTENDED_LIMIT_INFORMATION li;
  li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &li, sizeof li);
  SetConsoleCtrlHandler(ignore_ctrl, TRUE);

  static STARTUPINFOW si;
  si.cb = sizeof si;
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
  si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  PROCESS_INFORMATION pi;
  if (!CreateProcessW(exe, cmd, NULL, NULL, TRUE, CREATE_SUSPENDED | CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) {
    DWORD e = GetLastError();
    wchar_t num[16], *q = num + 15;
    *q = 0;
    do *--q = (wchar_t)(L'0' + e % 10); while (e /= 10);
    err(L"cannot start ", exe, L" (error ");
    err(q, L")\r\n", NULL);
    return 1;
  }
  AssignProcessToJobObject(job, pi.hProcess);
  ResumeThread(pi.hThread);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  return (int)code;
}

void __stdcall entry(void) { ExitProcess((UINT)run()); }
