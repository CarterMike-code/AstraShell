; Only the explicit, silent in-app path sets the parent PID. Double-clicks and
; package managers using /S alone must not wait for or relaunch AstraShell.
!include "Win\WinNT.nsh"
!include "Win\WinError.nsh"
Var UpdateParent

LangString UpdateFailed ${LANG_ENGLISH} "Update failed. Close AstraShell and check folder permissions and free space."
LangString UpdateFailed ${LANG_SIMPCHINESE} "更新未完成。请关闭 AstraShell 并检查安装目录权限和磁盘空间。"
LangString RestartFailed ${LANG_ENGLISH} "The update was installed. Open AstraShell from its installation folder to restart it."
LangString RestartFailed ${LANG_SIMPCHINESE} "更新已安装，但自动重启失败。请从安装目录打开 AstraShell。"
LangString Recovery ${LANG_ENGLISH} "Choose Yes to open the download folder or No to view the release. Cancel closes this message."
LangString Recovery ${LANG_SIMPCHINESE} "选择“是”打开安装包所在文件夹，选择“否”查看发布页，选择“取消”关闭提示。"

Function UpdateError
  ; Deliberately visible even in silent mode, with user-initiated fallbacks.
  MessageBox MB_YESNOCANCEL|MB_ICONSTOP|MB_DEFBUTTON3 "$0$\r$\n$(Recovery)" IDYES folder IDNO release
  Return
  folder:
    ExecShell "open" "$EXEDIR"
    Return
  release:
    ExecShell "open" "https://github.com/CarterMike-code/AstraShell/releases/tag/v${APP_VERSION}"
FunctionEnd

Function .onInit
  IfSilent 0 done
  ReadEnvStr $UpdateParent "ASTRASHELL_UPDATE_PID"
  StrCmp $UpdateParent "" done
  ReadEnvStr $0 "ASTRASHELL_UPDATE_LOCALE"
  StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
  StrCmp $0 "en-US" 0 +2
    StrCpy $LANGUAGE ${LANG_ENGLISH}
  System::Call 'kernel32::SetEnvironmentVariable(t "ASTRASHELL_UPDATE_PID", p 0)'
  System::Call 'kernel32::SetEnvironmentVariable(t "ASTRASHELL_UPDATE_LOCALE", p 0)'

  ; The parent has completed will-quit. Wait for the executable to be unlocked
  ; before writing any file. A PID that no longer exists is already finished.
  StrCpy $0 $UpdateParent
  System::Call 'kernel32::OpenProcess(i ${SYNCHRONIZE}, i 0, i r0) p.r1 ?e'
  Pop $2
  StrCmp $1 0 0 wait
  StrCmp $2 ${ERROR_INVALID_PARAMETER} done fail
  wait:
    System::Call 'kernel32::WaitForSingleObject(p r1, i 120000) i.r2'
    System::Call 'kernel32::CloseHandle(p r1)'
    StrCmp $2 0 done
  fail:
    StrCpy $0 "$(UpdateFailed)"
    Call UpdateError
    SetErrorLevel 2
    Quit
  done:
    ClearErrors
FunctionEnd

Function .onInstFailed
  StrCmp $UpdateParent "" done
  StrCpy $0 "$(UpdateFailed)"
  Call UpdateError
  done:
FunctionEnd

Function .onInstSuccess
  StrCmp $UpdateParent "" done
  ClearErrors
  Exec '"$INSTDIR\AstraShell.exe"'
  IfErrors 0 done
  StrCpy $0 "$(RestartFailed)"
  Call UpdateError
  done:
FunctionEnd
