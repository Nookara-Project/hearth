; Point Windows' "Uninstall" button at Hearth's own uninstall window (same look as the installer).
; It runs the normal uninstaller underneath, and passes silent calls (updates) straight through to it.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$INSTDIR\resources\Hearth Uninstall.exe" --uninstall'
!macroend
