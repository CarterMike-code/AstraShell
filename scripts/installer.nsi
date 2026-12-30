; AstraShell Windows NSIS Installer Script (per-user install, zero admin required)
; Usage: makensis /DAPP_VERSION=0.3.3 /DSOURCE_DIR="artifacts\0.3.3\AstraShell-win32-x64" /DOUT_FILE="releases\AstraShell-0.3.3-Setup.exe" scripts\installer.nsi

!include "MUI2.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.3.3"
!endif
!ifndef SOURCE_DIR
  !define SOURCE_DIR "..\artifacts\${APP_VERSION}\AstraShell-win32-x64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\releases\AstraShell-${APP_VERSION}-Setup.exe"
!endif

Name "AstraShell ${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\AstraShell"
RequestExecutionLevel user
Unicode true
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "..\assets\app.ico"
!define MUI_UNICON "..\assets\app.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

!include "in-app-update.nsh"

Section "AstraShell Core" SecCore
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*.*"
  ; Updating an unpacked copy must not register an uninstaller for the entire folder.
  StrCmp $UpdateParent "" register
  IfErrors 0 +2
    Abort
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "DisplayIcon"
  StrCmp $0 "$INSTDIR\AstraShell.exe" register done
  register:
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\AstraShell"
  CreateShortcut "$SMPROGRAMS\AstraShell\AstraShell.lnk" "$INSTDIR\AstraShell.exe"
  CreateShortcut "$SMPROGRAMS\AstraShell\Uninstall AstraShell.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\AstraShell.lnk" "$INSTDIR\AstraShell.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "DisplayName" "AstraShell ${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "DisplayIcon" "$INSTDIR\AstraShell.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell" "Publisher" "AstraShell"
  done:
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\AstraShell.lnk"
  RMDir /r "$SMPROGRAMS\AstraShell"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\AstraShell"
SectionEnd
