; =============================================================================
; Werden Science offline installer (NSIS shell)
;
; Spec: deliverables/windows-installer-20261227/01-installer-design.md
;       sections 1.2, 2.2, 2.4, 5, 6, 7.2, 8.
;
; Build (NSIS >= 3.08, Unicode; run from this directory):
;
;   makensis /DPRODUCT_VERSION=x.y.z /DPAYLOAD_DIR=<path> [/DSIGN_CMD=...] WerdenScienceSetup.nsi
;
;   PRODUCT_VERSION  Release version, default 0.0.0. A pre-release suffix such as
;                    "0.2.0-rc.1" is allowed; the numeric x.y.z part feeds
;                    VIProductVersion. Override with /DPRODUCT_VERSION_NUMERIC=a.b.c.d
;                    if the version string cannot be parsed.
;   PAYLOAD_DIR      Staged payload built by CI, default ..\build\payload
;                    (relative to this file). Expected layout:
;                      dsh\<official DeepSeek Harness installer>.exe
;                      plugins\*.tgz, plugins\SHA256SUMS, plugins\release-manifest.json
;                      pnpm-store\...            (offline pnpm store tree)
;                      pnpm-cache\...            (offline pnpm registry metadata cache)
;                      scripts\*.ps1, scripts\*.psm1
;                      licenses\*.txt            (must contain LICENSE-WerdenScience.txt)
;                      payload-manifest.json, pins.json
;   SIGN_CMD         Optional signing command. When defined, the installer and the
;                    uninstaller are passed to it as "%1" after compilation
;                    (!finalize / !uninstfinalize). Not defined = unsigned build.
;   OUTFILE          Optional output name, default WerdenScienceSetup-<version>.exe.
;
; Size limit: an NSIS installer (and any single embedded file) must stay under
; 2 GB because of 32-bit offsets. CI enforces a hard cap of 1.8 GB on the
; payload and on the produced exe to keep a margin. The expected size is
; about 400 MB.
;
; Compression (spec 1.2): the official installer, the plugin tgz files and the
; pnpm store are stored uncompressed (SetCompress off). They are already
; compressed, and a solid block would force sequential decompression of the
; whole 300 MB+ stream. Everything else uses non-solid LZMA.
;
; Division of work: this shell only does the single-instance mutex, the x64
; check, payload extraction, running the PowerShell orchestration script,
; showing the result and cleaning the payload. Disk-space checks, hash and
; Authenticode verification, Desktop detection, first launch, CLI plugin
; install, logging and the HKCU uninstall key live in scripts\*.ps1.
; The script's process exit code is the installer's exit code (spec 6.2).
;
; Text encoding: this file is ASCII only. All user-facing Chinese strings are in
; zh-CN.nsh (UTF-8, included with /CHARSET=UTF8).
; =============================================================================

Unicode true
ManifestDPIAware true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"

; ---------------------------------------------------------------------------
; Build parameters
; ---------------------------------------------------------------------------
!ifndef PRODUCT_VERSION
  !define PRODUCT_VERSION "0.0.0"
!endif
!ifndef PAYLOAD_DIR
  !define PAYLOAD_DIR "..\build\payload"
!endif
!ifndef OUTFILE
  !define OUTFILE "WerdenScienceSetup-${PRODUCT_VERSION}.exe"
!endif

!ifndef PRODUCT_VERSION_NUMERIC
  ; "0.2.0-rc.1" -> 0 / 2 / 0. The appended "-" guarantees a terminator.
  !searchparse /noerrors "v${PRODUCT_VERSION}-" "v" VER_MAJOR "." VER_MINOR "." VER_PATCH "-"
  !ifndef VER_MAJOR
    !define VER_MAJOR 0
  !endif
  !ifndef VER_MINOR
    !define VER_MINOR 0
  !endif
  !ifndef VER_PATCH
    !define VER_PATCH 0
  !endif
  !define PRODUCT_VERSION_NUMERIC "${VER_MAJOR}.${VER_MINOR}.${VER_PATCH}.0"
!endif

; ---------------------------------------------------------------------------
; Fixed contract values (spec 6.1, 6.3, 8)
; ---------------------------------------------------------------------------
!define MUTEX_NAME           "Local\WerdenScience.Installer"
!define ERROR_ALREADY_EXISTS 183
!define WS_DATA_REL          "WerdenScience\Installer"      ; under $LOCALAPPDATA
!define UNINSTALLER_NAME     "Uninstall-WerdenScience.exe"
!define INSTALL_SCRIPT       "Install-WerdenScience.ps1"
!define UNINSTALL_SCRIPT     "Uninstall-WerdenScience.ps1"
; Windows PowerShell 5.1 (never pwsh). Used with x64 FS redirection disabled so
; that the 64-bit PowerShell runs and sees the native registry view.
!define POWERSHELL_EXE       "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
!define POWERSHELL_ARGS      "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File"

; ---------------------------------------------------------------------------
; Signing hook (default unsigned)
; ---------------------------------------------------------------------------
!ifdef SIGN_CMD
  !finalize '${SIGN_CMD} "%1"' = 0
  !uninstfinalize '${SIGN_CMD} "%1"' = 0
!endif

; ---------------------------------------------------------------------------
; General attributes
; ---------------------------------------------------------------------------
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Werden Science Installer"
RequestExecutionLevel user
SetCompressor lzma
SetDatablockOptimize on
CRCCheck on
AllowSkipFiles off
ShowInstDetails show
ShowUninstDetails show

; ---------------------------------------------------------------------------
; Variables (declared before the page macros that reference them)
; ---------------------------------------------------------------------------
Var MutexHandle
Var RunId
Var PayloadDir
Var LogsDir
Var ExitCode
Var HadPriorInstall
Var FinishTitle
Var FinishText
Var FinishLinkText
Var FinishLinkTarget

; ---------------------------------------------------------------------------
; Pages
; ---------------------------------------------------------------------------
!define MUI_ABORTWARNING
!define MUI_UNABORTWARNING

; Welcome
!define MUI_WELCOMEPAGE_TITLE "$(STR_WELCOME_TITLE)"
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TEXT "$(STR_WELCOME_TEXT)"
!insertmacro MUI_PAGE_WELCOME

; License (Werden Science MIT; DSH MIT and third-party lists are in licenses\)
!define MUI_LICENSEPAGE_TEXT_BOTTOM "$(STR_LICENSE_BOTTOM)"
!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_LICENSEPAGE_CHECKBOX_TEXT "$(STR_LICENSE_CHECKBOX)"
!insertmacro MUI_PAGE_LICENSE "${PAYLOAD_DIR}\licenses\LICENSE-WerdenScience.txt"

; Progress
!insertmacro MUI_PAGE_INSTFILES

; Result (title/text/link are filled at runtime from the exit code)
!define MUI_FINISHPAGE_TITLE "$FinishTitle"
!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_TEXT "$FinishText"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_LINK "$FinishLinkText"
!define MUI_FINISHPAGE_LINK_LOCATION "$FinishLinkTarget"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_PAGE_FINISH

; Uninstaller pages
!define MUI_UNCONFIRMPAGE_TEXT_TOP "$(STR_UN_CONFIRM_TOP)"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "$FinishTitle"
!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_TEXT "$FinishText"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_LINK "$FinishLinkText"
!define MUI_FINISHPAGE_LINK_LOCATION "$FinishLinkTarget"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!insertmacro MUI_UNPAGE_FINISH

; ---------------------------------------------------------------------------
; Language and strings
; ---------------------------------------------------------------------------
!insertmacro MUI_LANGUAGE "SimpChinese"
!include /CHARSET=UTF8 "zh-CN.nsh"

Name "${WS_PRODUCT_NAME}"
BrandingText "${WS_BRANDING}"

; ---------------------------------------------------------------------------
; Version metadata
; ---------------------------------------------------------------------------
VIProductVersion "${PRODUCT_VERSION_NUMERIC}"
VIFileVersion "${PRODUCT_VERSION_NUMERIC}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductName"     "${WS_VI_PRODUCT_NAME}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "CompanyName"     "${WS_VI_COMPANY}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "LegalCopyright"  "${WS_VI_COPYRIGHT}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileDescription" "${WS_VI_DESCRIPTION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileVersion"     "${PRODUCT_VERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductVersion"  "${PRODUCT_VERSION}"

; ---------------------------------------------------------------------------
; Shared macros
; ---------------------------------------------------------------------------

; Single-instance lock shared by installer and uninstaller (spec 6.3).
; The handle is kept open for the life of the process; Windows releases it on exit.
!macro WS_ACQUIRE_MUTEX
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${MUTEX_NAME}") p .r1 ?e'
  Pop $0
  StrCpy $MutexHandle $1
  ${If} $0 = ${ERROR_ALREADY_EXISTS}
  ${OrIf} $1 = 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(STR_ERR_ALREADY_RUNNING)" /SD IDOK
    SetErrorLevel 10
    Quit
  ${EndIf}
!macroend

; $RunId = yyyyMMddHHmmss + 4 random hex chars. Clobbers $0-$9.
!macro WS_BUILD_RUN_ID
  System::Call '*(&i2 0, &i2 0, &i2 0, &i2 0, &i2 0, &i2 0, &i2 0, &i2 0) p .r9'
  System::Call 'kernel32::GetLocalTime(p r9)'
  ; SYSTEMTIME: wYear, wMonth, wDayOfWeek, wDay, wHour, wMinute, wSecond, wMilliseconds
  System::Call '*$9(&i2 .r0, &i2 .r1, &i2, &i2 .r2, &i2 .r3, &i2 .r4, &i2 .r5, &i2)'
  System::Free $9
  IntFmt $0 "%04u" $0
  IntFmt $1 "%02u" $1
  IntFmt $2 "%02u" $2
  IntFmt $3 "%02u" $3
  IntFmt $4 "%02u" $4
  IntFmt $5 "%02u" $5
  ; RtlGenRandom; fall back to GetTickCount if it is unavailable.
  StrCpy $6 0
  StrCpy $7 0
  System::Call 'advapi32::SystemFunction036(*i .r6, i 4) i .r7'
  ${If} $7 = 0
    System::Call 'kernel32::GetTickCount() i .r6'
  ${EndIf}
  IntOp $6 $6 & 0xFFFF
  IntFmt $6 "%04x" $6
  StrCpy $RunId "$0$1$2$3$4$5$6"
!macroend

; Removes only the files this installer puts into $INSTDIR, then the folder if
; empty. Never touches DeepSeek Harness, $DSH_HOME, the logs dir or user data.
!macro WS_REMOVE_OWN_FILES
  Delete "$INSTDIR\scripts\*.ps1"
  Delete "$INSTDIR\scripts\*.psm1"
  RMDir "$INSTDIR\scripts"
  Delete "$INSTDIR\licenses\*.txt"
  RMDir "$INSTDIR\licenses"
  Delete "$INSTDIR\${UNINSTALLER_NAME}"
  RMDir "$INSTDIR"
!macroend

; One-line Chinese reason for an exit code (spec 6.2). In: $ExitCode. Out: $R9.
!macro WS_DEFINE_REASON_FN PREFIX
Function ${PREFIX}WsReasonForCode
  ${Switch} $ExitCode
    ${Case} 0
      StrCpy $R9 "$(STR_REASON_0)"
      ${Break}
    ${Case} 1
      StrCpy $R9 "$(STR_REASON_1)"
      ${Break}
    ${Case} 10
      StrCpy $R9 "$(STR_REASON_10)"
      ${Break}
    ${Case} 20
      StrCpy $R9 "$(STR_REASON_20)"
      ${Break}
    ${Case} 21
      StrCpy $R9 "$(STR_REASON_21)"
      ${Break}
    ${Case} 30
      StrCpy $R9 "$(STR_REASON_30)"
      ${Break}
    ${Case} 31
      StrCpy $R9 "$(STR_REASON_31)"
      ${Break}
    ${Case} 40
      StrCpy $R9 "$(STR_REASON_40)"
      ${Break}
    ${Case} 41
      StrCpy $R9 "$(STR_REASON_41)"
      ${Break}
    ${Case} 50
      StrCpy $R9 "$(STR_REASON_50)"
      ${Break}
    ${Case} 51
      StrCpy $R9 "$(STR_REASON_51)"
      ${Break}
    ${Case} 60
      StrCpy $R9 "$(STR_REASON_60)"
      ${Break}
    ${Case} 61
      StrCpy $R9 "$(STR_REASON_61)"
      ${Break}
    ${Case} 62
      StrCpy $R9 "$(STR_REASON_62)"
      ${Break}
    ${Case} 70
      StrCpy $R9 "$(STR_REASON_70)"
      ${Break}
    ${Case} 99
      StrCpy $R9 "$(STR_REASON_99)"
      ${Break}
    ${Default}
      StrCpy $R9 "$(STR_REASON_UNKNOWN)"
  ${EndSwitch}
FunctionEnd
!macroend

!insertmacro WS_DEFINE_REASON_FN ""
!insertmacro WS_DEFINE_REASON_FN "un."

; ---------------------------------------------------------------------------
; Installer
; ---------------------------------------------------------------------------
Function .onInit
  StrCpy $ExitCode 99
  StrCpy $RunId ""
  StrCpy $PayloadDir ""
  StrCpy $LogsDir "$LOCALAPPDATA\${WS_DATA_REL}\logs"

  !insertmacro WS_ACQUIRE_MUTEX

  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(STR_ERR_NOT_X64)" /SD IDOK
    SetErrorLevel 20
    Quit
  ${EndIf}
FunctionEnd

; Deletes this run's payload dir (and the parent payload\ dir if now empty).
; Never deletes logs\ or anything outside payload\<run-id>.
; Unlink pnpm project reparse points first: RMDir /r follows directory symlinks.
Function WsCleanupPayload
  ${If} $RunId != ""
  ${AndIf} $PayloadDir != ""
    SetOutPath "$TEMP"
    DetailPrint "$(STR_CLEANING)"
    ${If} ${FileExists} "$PayloadDir\scripts\Clear-WerdenPayloadLinks.ps1"
      ${DisableX64FSRedirection}
      ExecWait '"${POWERSHELL_EXE}" ${POWERSHELL_ARGS} "$PayloadDir\scripts\Clear-WerdenPayloadLinks.ps1" -PayloadRoot "$PayloadDir"' $0
      ${EnableX64FSRedirection}
      ${If} $0 == 0
        RMDir /r "$PayloadDir"
        RMDir "$LOCALAPPDATA\${WS_DATA_REL}\payload"
      ${Else}
        DetailPrint "payload link cleanup failed; leaving payload in place so RMDir /r cannot follow leftover junctions"
      ${EndIf}
    ${Else}
      DetailPrint "payload link cleanup script missing; leaving payload in place so RMDir /r cannot follow leftover junctions"
    ${EndIf}
    StrCpy $PayloadDir ""
  ${EndIf}
FunctionEnd

Function .onInstFailed
  ; Extraction aborted (for example a write error). The script never ran.
  Call WsCleanupPayload
  SetErrorLevel 99
FunctionEnd

Function .onGUIEnd
  Call WsCleanupPayload
FunctionEnd

Section "-Main" SecMain
  SetDetailsPrint both

  !insertmacro WS_BUILD_RUN_ID
  StrCpy $PayloadDir "$LOCALAPPDATA\${WS_DATA_REL}\payload\$RunId"
  CreateDirectory "$LogsDir"

  ${If} ${FileExists} "$INSTDIR\${UNINSTALLER_NAME}"
    StrCpy $HadPriorInstall 1
  ${Else}
    StrCpy $HadPriorInstall 0
  ${EndIf}

  ; ---- Extract payload ----------------------------------------------------
  DetailPrint "$(STR_EXTRACTING)"
  SetDetailsPrint listonly

  ; Large, already-compressed content: stored without recompression.
  SetCompress off
  SetOutPath "$PayloadDir\dsh"
  File "${PAYLOAD_DIR}\dsh\*.exe"
  SetOutPath "$PayloadDir\plugins"
  File "${PAYLOAD_DIR}\plugins\*.tgz"
  SetOutPath "$PayloadDir\pnpm-store"
  File /r "${PAYLOAD_DIR}\pnpm-store\*"
  SetOutPath "$PayloadDir\pnpm-cache"
  File /r "${PAYLOAD_DIR}\pnpm-cache\*"
  SetCompress auto

  ; Small text content: LZMA (non-solid).
  SetOutPath "$PayloadDir\plugins"
  File "${PAYLOAD_DIR}\plugins\SHA256SUMS"
  File "${PAYLOAD_DIR}\plugins\release-manifest.json"
  SetOutPath "$PayloadDir\scripts"
  File "${PAYLOAD_DIR}\scripts\*.ps1"
  File "${PAYLOAD_DIR}\scripts\*.psm1"
  SetOutPath "$PayloadDir\licenses"
  File "${PAYLOAD_DIR}\licenses\*.txt"
  SetOutPath "$PayloadDir"
  File "${PAYLOAD_DIR}\payload-manifest.json"
  File "${PAYLOAD_DIR}\pins.json"

  SetDetailsPrint both

  ; ---- Our small install dir: scripts + licenses + uninstaller ------------
  ; Copied from the extracted payload so the data is not embedded twice.
  Delete "$INSTDIR\scripts\*.ps1"
  Delete "$INSTDIR\scripts\*.psm1"
  ClearErrors
  CreateDirectory "$INSTDIR\scripts"
  CreateDirectory "$INSTDIR\licenses"
  CopyFiles /SILENT "$PayloadDir\scripts\*.*" "$INSTDIR\scripts"
  CopyFiles /SILENT "$PayloadDir\licenses\*.*" "$INSTDIR\licenses"
  WriteUninstaller "$INSTDIR\${UNINSTALLER_NAME}"

  ${If} ${Errors}
    DetailPrint "$(STR_ERR_INSTDIR_WRITE)"
    StrCpy $ExitCode 99
  ${Else}
    ; ---- Run the orchestration script -----------------------------------
    DetailPrint "$(STR_RUNNING)"
    SetOutPath "$INSTDIR"
    ${DisableX64FSRedirection}
    ClearErrors
    ExecWait '"${POWERSHELL_EXE}" ${POWERSHELL_ARGS} "$PayloadDir\scripts\${INSTALL_SCRIPT}" -PayloadRoot "$PayloadDir" -RunId "$RunId"' $ExitCode
    ${If} ${Errors}
      StrCpy $ExitCode 99
    ${EndIf}
    ${EnableX64FSRedirection}
  ${EndIf}

  ; ---- Cleanup (always) -----------------------------------------------------
  Call WsCleanupPayload

  ; First install that did not get far enough to be usable: leave nothing
  ; behind in our install dir. 70 means the feature works, so keep it.
  ${If} $ExitCode <> 0
  ${AndIf} $ExitCode <> 70
  ${AndIf} $HadPriorInstall = 0
    SetOutPath "$TEMP"
    !insertmacro WS_REMOVE_OWN_FILES
  ${EndIf}

  ; ---- Result page ----------------------------------------------------------
  StrCpy $FinishLinkTarget "$LogsDir"
  ${If} $ExitCode = 0
    StrCpy $FinishTitle "$(STR_FINISH_OK_TITLE)"
    StrCpy $FinishText "$(STR_FINISH_OK_TEXT)"
    StrCpy $FinishLinkText "$(STR_LINK_VIEW_LOG)"
  ${Else}
    Call WsReasonForCode
    StrCpy $FinishTitle "$(STR_FINISH_FAIL_TITLE)"
    StrCpy $FinishText "$R9$\r$\n$\r$\n$(STR_EXIT_CODE_LABEL)$ExitCode$\r$\n$\r$\n$(STR_FAIL_HINT)"
    StrCpy $FinishLinkText "$(STR_LINK_OPEN_LOGS)"
  ${EndIf}
  DetailPrint "$(STR_EXIT_CODE_LABEL)$ExitCode"

  SetErrorLevel $ExitCode
SectionEnd

; ---------------------------------------------------------------------------
; Uninstaller
; ---------------------------------------------------------------------------
Function un.onInit
  StrCpy $ExitCode 99
  StrCpy $LogsDir "$LOCALAPPDATA\${WS_DATA_REL}\logs"
  !insertmacro WS_ACQUIRE_MUTEX
FunctionEnd

Section "Uninstall"
  SetDetailsPrint both
  !insertmacro WS_BUILD_RUN_ID
  CreateDirectory "$LogsDir"

  DetailPrint "$(STR_UN_RUNNING)"
  ${If} ${FileExists} "$INSTDIR\scripts\${UNINSTALL_SCRIPT}"
    SetOutPath "$TEMP"
    ${DisableX64FSRedirection}
    ClearErrors
    ExecWait '"${POWERSHELL_EXE}" ${POWERSHELL_ARGS} "$INSTDIR\scripts\${UNINSTALL_SCRIPT}" -InstallRoot "$INSTDIR" -RunId "$RunId"' $ExitCode
    ${If} ${Errors}
      StrCpy $ExitCode 99
    ${EndIf}
    ${EnableX64FSRedirection}
  ${Else}
    DetailPrint "$(STR_UN_SCRIPT_MISSING)"
    StrCpy $ExitCode 99
  ${EndIf}

  ; Remove our folder only after the script succeeded, so a failed uninstall
  ; can be retried. DeepSeek Harness and $DSH_HOME are never touched here.
  ${If} $ExitCode = 0
    SetOutPath "$TEMP"
    !insertmacro WS_REMOVE_OWN_FILES
    StrCpy $FinishTitle "$(STR_UN_OK_TITLE)"
    StrCpy $FinishText "$(STR_UN_OK_TEXT)"
    StrCpy $FinishLinkText "$(STR_UN_LINK_APPS)"
    StrCpy $FinishLinkTarget "ms-settings:appsfeatures"
  ${Else}
    Call un.WsReasonForCode
    StrCpy $FinishTitle "$(STR_UN_FAIL_TITLE)"
    StrCpy $FinishText "$R9$\r$\n$\r$\n$(STR_EXIT_CODE_LABEL)$ExitCode$\r$\n$\r$\n$(STR_UN_FAIL_HINT)"
    StrCpy $FinishLinkText "$(STR_LINK_OPEN_LOGS)"
    StrCpy $FinishLinkTarget "$LogsDir"
  ${EndIf}
  DetailPrint "$(STR_EXIT_CODE_LABEL)$ExitCode"

  SetErrorLevel $ExitCode
SectionEnd
