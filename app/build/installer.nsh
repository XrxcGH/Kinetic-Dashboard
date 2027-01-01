; electron-builder includes this file in the Windows setup and in the uninstaller it writes.
; A team can have its own files in Kinetic's install folder, so neither of them ever removes that folder as a whole.

!include "getProcessInfo.nsh"
Var pid

; Everything Kinetic installs, except its program, its uninstaller, and the folder itself.  A file that is missing
; here stays behind after an uninstall, and scripts/setup-safety-test.mjs fails on it.
!macro removeKineticFiles DIR
  Delete "${DIR}\chrome_100_percent.pak"
  Delete "${DIR}\chrome_200_percent.pak"
  Delete "${DIR}\d3dcompiler_47.dll"
  Delete "${DIR}\dxcompiler.dll"
  Delete "${DIR}\dxil.dll"
  Delete "${DIR}\electron_wer.dll"
  Delete "${DIR}\ffmpeg.dll"
  Delete "${DIR}\icudtl.dat"
  Delete "${DIR}\libEGL.dll"
  Delete "${DIR}\libGLESv2.dll"
  Delete "${DIR}\LICENSE.electron.txt"
  Delete "${DIR}\LICENSES.chromium.html"
  Delete "${DIR}\resources.pak"
  Delete "${DIR}\snapshot_blob.bin"
  Delete "${DIR}\uninstallerIcon.ico"
  Delete "${DIR}\v8_context_snapshot.bin"
  Delete "${DIR}\vk_swiftshader.dll"
  Delete "${DIR}\vk_swiftshader_icd.json"
  Delete "${DIR}\vulkan-1.dll"
  Delete "${DIR}\locales\*.pak"
  RMDir "${DIR}\locales"
  Delete "${DIR}\resources\app.asar"
  Delete "${DIR}\resources\app-update.yml"
  Delete "${DIR}\resources\elevate.exe"
  RMDir /r "${DIR}\resources\app.asar.unpacked"
  RMDir /r "${DIR}\resources\docs"
  RMDir /r "${DIR}\resources\licenses"
  RMDir /r "${DIR}\resources\robot-lib"
  RMDir /r "${DIR}\resources\simulator"
  RMDir /r "${DIR}\resources\template"
  RMDir "${DIR}\resources"
!macroend

; The setup does the old version's removal itself: uninstallers up to 1.9.39 delete the whole folder, with every
; other file in it.  Without an UninstallString, electron-builder does not run them.
!macro takeOverOldInstall ROOT
  Push $0
  ReadRegStr $0 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $0 != ""
    !insertmacro removeKineticFiles "$0"
    ; In the same folder the program stays until the new one replaces it: the shortcuts are kept only if it is there.
    ${if} $0 != $INSTDIR
      Delete "$0\${APP_EXECUTABLE_FILENAME}"
      Delete "$0\${UNINSTALL_FILENAME}"
      RMDir "$0"
    ${endIf}
    DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY}" UninstallString
    !ifdef UNINSTALL_REGISTRY_KEY_2
      DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    !endif
  ${endIf}
  Pop $0
!macroend

!macro takeOverOldInstalls
  !insertmacro takeOverOldInstall SHELL_CONTEXT
  ; An install for all users also replaces this user's own install, with its entry and shortcuts.
  ${if} $installMode == "all"
    !insertmacro takeOverOldInstall HKCU
    ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R0 != ""
      DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
      DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"
      SetShellVarContext current
      Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend

; $R0 is 0 while Kinetic runs.
!macro findKinetic
  nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid" $R1 /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $R0
!macroend

; Closes a running Kinetic, found by its name.  electron-builder's own check is not used: it skips the elevated copy of
; an install for all users, it comes after the take-over, it also takes a setup file next to the install folder for
; Kinetic, and an apostrophe in the path breaks it.
!macro closeKinetic
  StrCpy $R1 '/FI "USERNAME eq %USERNAME%"'
  ; An install for all users can be open under another account than the one that runs the setup.
  ${if} $installMode == "all"
  ${orIf} ${isForAllUsers}
    StrCpy $R1 ""
  ${endIf}
  ${GetProcessInfo} 0 $pid $1 $2 $3 $4
  ${if} ${isUpdated}
    ; The Kinetic that started the update is closing.
    Sleep 1300
  ${endIf}
  !insertmacro findKinetic
  ${if} $R0 == 0
    ${ifNot} ${isUpdated}
    ${andIf} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDCANCEL`
      SetErrorLevel 2
      Quit
    ${endIf}
    DetailPrint "$(appClosing)"
    StrCpy $R2 ""
    StrCpy $R3 0
    ${do}
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill $R2 /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid" $R1`
      Pop $0
      Sleep 1300
      !insertmacro findKinetic
      ${if} $R0 != 0
        ${break}
      ${endIf}
      StrCpy $R2 "/F"
      IntOp $R3 $R3 + 1
      ${if} $R3 > 3
      ${andIf} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
        SetErrorLevel 2
        Quit
      ${endIf}
    ${loop}
  ${endIf}
!macroend

; The setup has closed Kinetic before this, in the section -takeOverOldInstall.
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    !insertmacro closeKinetic
  !endif
!macroend

; Kinetic gets a folder of its own: a chosen folder that holds other things gets a Kinetic folder inside.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Function useOwnFolder
      Push $0
      Push $1
      check:
        IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" done
        FindFirst $0 $1 "$INSTDIR\*.*"
      next:
        StrCmp $1 "" empty
        StrCmp $1 "." skip
        StrCmp $1 ".." skip
        FindClose $0
        StrCpy $1 $INSTDIR 1 -1
        StrCmp $1 "\" 0 +2
          StrCpy $INSTDIR $INSTDIR -1
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
        Goto check
      skip:
        FindNext $0 $1
        Goto next
      empty:
        FindClose $0
      done:
      Pop $1
      Pop $0
    FunctionEnd

    ; Runs before the install section, in every kind of install.  Nothing is removed before the new folder is known to
    ; be writable and Kinetic is closed.
    Section "-takeOverOldInstall"
      ${if} ${Silent}
      ${andIf} $hasPerMachineInstallation == "1"
        ; The install section starts the elevated copy of this setup.
        ${ifNot} ${UAC_IsAdmin}
          Return
        ${endIf}
        ; What the install section would do after this one.  With both kinds of install, the one for all users stays.
        !insertmacro setInstallModePerAllUsers
        StrCpy $hasPerMachineInstallation "0"
        Call useOwnFolder
      ${endIf}

      ClearErrors
      CreateDirectory "$INSTDIR"
      GetTempFileName $0 "$INSTDIR"
      ${if} ${errors}
        MessageBox MB_OK|MB_ICONSTOP "Kinetic cannot write to $INSTDIR, so nothing was changed. Start the setup again and choose another folder." /SD IDOK
        SetErrorLevel 2
        Quit
      ${endIf}
      Delete $0

      !insertmacro closeKinetic
      !insertmacro takeOverOldInstalls
    SectionEnd
  !endif
!macroend

; The folder chosen with /D or in the registry (a silent setup shows no pages).
!macro customInit
  Call useOwnFolder
!macroend

; The folder chosen on the folder page.  The page shows nothing.
!macro customPageAfterChangeDir
  Page custom useOwnFolder
!macroend

!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro removeKineticFiles "$INSTDIR"
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  RMDir "$INSTDIR"
!macroend
